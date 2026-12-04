/** FREE (Mongo read-only). THE COMBOS SECTION'S CHECK OVER THE FROZEN-SNAPSHOT DECKS (#1943): 71 calibration decks and 206 precons, each analysed as the snapshot does
 *  (`analyzeDecklist` over a `StaticLookup`, as the browser runs it), then the section's lines computed from a `StaticLookup` served the way `build-static` would write its shards.
 *
 *  For each deck it reports: whether the section's complete list equals `report.combos` (same cards and result, same count); the one-short lines listed and the
 *  lines left out per reason; and the section's own time and shard requests (the requests `comboLinesOf` makes after the deck's cards were fetched).
 *
 *  The shards are built in memory from Mongo by the build's own rules (`resolveKeyOwners`, tied keys settled by `findOne`, combos filed under `anchorOf`), served through a
 *  fetch stand-in, so a request here is a request the browser would make.
 *
 *  Usage: npx tsx packages/instruments/src/combos-one-short-check.ts [--only <deck id substring>] [--json <path>] */
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { performance } from "node:perf_hooks";
import { normalizeName } from "@edh-seer/data/names";
import type { CardDoc, ComboDoc } from "@edh-seer/data/docs";
import { analyzeDecklist } from "@edh-seer/matcher/orchestrate";
import { StaticLookup } from "@edh-seer/matcher/static-lookup";
import { anchorOf, resolveKeyOwners, shardOf } from "@edh-seer/matcher/build-static-core";
import { comboCompleteOf, comboDeckNamesOf, comboOneAwayOf } from "@edh-seer/matcher/combos-one-short";
import { calibrationDecks, preconDecks, type DeckInput } from "./frozen-snapshot-decks.js";
import { distinct, median, sameCombos, type DeckRow } from "./combos-one-short-core.js";

const { values } = parseArgs({ options: { only: { type: "string" }, json: { type: "string" } }, strict: true });
const { connect, loadConfig } = await import("@edh-seer/data");
const { createTagsLookup } = await import("@edh-seer/tagger");
const { loadTokenTags } = await import("@edh-seer/matcher");

const store = await connect(loadConfig());
const precons = JSON.parse(readFileSync("packages/data/precons.json", "utf8"));
// Two decks the review found the section and `report.combos` disagreeing on: a back face named like a standalone card, and a companion (the browser path drops its combos).
const reproDecks: DeckInput[] = [
  { id: "repro-face-name", decklist: "1 Approach of the Second Sun\n1 Emeritus of Woe\n1 Island\n1 Swamp", commanders: "Sheoldred, the Apocalypse" },
  { id: "repro-companion", decklist: "1 Grim Monolith\n1 Island\n1 Mountain\n\nCompanion\n1 Zirda, the Dawnwaker", commanders: "Niv-Mizzet, Parun" },
];
const decks: DeckInput[] = [...calibrationDecks(), ...preconDecks(precons), ...reproDecks].filter((d) => !values.only || d.id.includes(values.only));

// The shards, as build-static files them: a key's owner by `resolveKeyOwners`, its combos by `anchorOf`.
type Slim = Pick<CardDoc, "_id" | "name" | "searchNames" | "colorIdentity" | "legalities" | "upcoming">;
const cards = await store.cards.find({}).toArray() as unknown as Slim[];
const combos = (await store.combos.find().toArray()).map((c) => ({ _id: String(c._id), cards: c.cards, result: c.result, ...(c.requires?.length ? { requires: c.requires } : {}) }) as ComboDoc);
const byAnchor = new Map<string, ComboDoc[]>();
for (const c of combos) { const a = anchorOf(c.cards); (byAnchor.get(a) ?? byAnchor.set(a, []).get(a)!).push(c); }
const entryOf = (card: Slim) => ({ card, tags: null, combos: byAnchor.get(card.name) ?? [] });
const owners = resolveKeyOwners(cards, normalizeName);
const shards = new Map<string, Record<string, ReturnType<typeof entryOf>>>();
const put = (key: string, card: Slim) => { const s = shardOf(key); (shards.get(s) ?? shards.set(s, {}).get(s)!)[key] = entryOf(card); };
for (const [key, owner] of owners.owners) {
  if (owners.tied.has(key)) continue;
  put(key, owner);
}
for (const [key, claimants] of owners.tied) {
  const winner = await store.cards.findOne({ searchNames: key, _id: { $in: claimants.map((c) => c._id) } }) as unknown as Slim | null;
  if (winner) put(key, winner);
}

let requests = 0;
const fetchImpl = (async (input: string | URL | Request) => {
  const path = new URL(String(input)).pathname;
  const m = /^\/cards\/([^/]+)\.json$/.exec(path);
  if (!m) return new Response("not found", { status: 404 });
  requests++;
  const file = shards.get(m[1]!);
  return file ? new Response(JSON.stringify(file)) : new Response("not found", { status: 404 });
}) as typeof fetch;

const tagsLookup = createTagsLookup(store.db), tokenTags = await loadTokenTags(store.db);

const rows: DeckRow[] = [];
for (const deck of decks) {
  // The analysis runs as the browser's does: a `StaticLookup` prefetched with the list's names, over the shard stand-in. Its `report.combos` is what the page holds.
  let lk!: StaticLookup;
  const data = await analyzeDecklist(deck.decklist, deck.commanders, async (names) => {
    lk = new StaticLookup("http://static.local", fetchImpl);
    await lk.prefetch(names);
    return { lookup: lk, tagsLookup, tokenTags, tokenArt: async () => new Map<string, string>() };
  });
  const before = requests;
  const t0 = performance.now();
  // As the page runs it: the complete list first (no fetch), then, on the button, the one-away read.
  const names = comboDeckNamesOf(data.report);
  const first = await comboCompleteOf(lk, names);
  const completeRequests = requests - before;
  const away = await comboOneAwayOf(lk, first.candidates, names, data.commanderColorIdentity ?? []);
  const lines = { complete: first.complete, duplicates: first.duplicates, ...away };
  const ms = performance.now() - t0;
  const reportRows = data.report.combos.length;
  rows.push({
    id: deck.id, completeEqual: sameCombos(lines.complete, distinct(data.report.combos)) && reportRows - lines.complete.length === lines.duplicates,
    complete: lines.complete.length, reportCombos: reportRows, duplicates: lines.duplicates,
    listed: lines.oneShort.reduce((n, g) => n + g.lines.length, 0), groups: lines.oneShort.length, excluded: lines.excluded, ms, requests: requests - before, completeRequests,
  });
  if (rows.length % 40 === 0) console.error(`${rows.length}/${decks.length} decks`);
}
await store.close();

const sum = (f: (r: DeckRow) => number) => rows.reduce((n, r) => n + f(r), 0);
const unequal = rows.filter((r) => !r.completeEqual);
for (const r of unequal) console.log(`DIFFERS ${r.id}: section ${r.complete} (+${r.duplicates} duplicate rows), report.combos ${r.reportCombos}`);
console.log(
  `combos-one-short: ${rows.length} decks, distinct complete != distinct report.combos on ${unequal.length}; complete ${sum((r) => r.complete)} distinct (report.combos rows ${sum((r) => r.reportCombos)}, of which ${sum((r) => r.duplicates)} repeat a combo on ${rows.filter((r) => r.duplicates > 0).length} decks); ` +
  `one-short listed ${sum((r) => r.listed)} (median ${median(rows.map((r) => r.listed))}/deck) in ${sum((r) => r.groups)} groups; ` +
  `excluded offIdentity ${sum((r) => r.excluded.offIdentity)} (median ${median(rows.map((r) => r.excluded.offIdentity))}), banned ${sum((r) => r.excluded.banned)} (median ${median(rows.map((r) => r.excluded.banned))}), ` +
  `notLegal ${sum((r) => r.excluded.notLegal)} (median ${median(rows.map((r) => r.excluded.notLegal))}), notChecked ${sum((r) => r.excluded.notChecked)} (median ${median(rows.map((r) => r.excluded.notChecked))}); ` +
  `section time median ${median(rows.map((r) => r.ms)).toFixed(1)} ms, max ${Math.max(...rows.map((r) => r.ms)).toFixed(1)} ms; shard requests median ${median(rows.map((r) => r.requests))}/deck, max ${Math.max(...rows.map((r) => r.requests))}, total ${sum((r) => r.requests)}`,
);
console.log(`combos-one-short click path: requests before the click ${sum((r) => r.completeRequests)} total (max ${Math.max(...rows.map((r) => r.completeRequests))}/deck); on the click median ${median(rows.map((r) => r.requests - r.completeRequests))}/deck, max ${Math.max(...rows.map((r) => r.requests - r.completeRequests))}, total ${sum((r) => r.requests - r.completeRequests)}; decks with a one-away list to open ${rows.filter((r) => r.listed > 0).length}/${rows.length}`);
if (values.json) writeFileSync(values.json, JSON.stringify(rows, null, 1));
process.exit(unequal.length > 0 ? 1 : 0);
