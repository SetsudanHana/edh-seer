/** FREE (Mongo read-only). THE UNITS-READ SHARE RATCHET (CF1 task 4, #1993). How much of the card form is READ: the share of units whose residue check (`Unit.read.complete`, tagger `derive/residue.ts`) found nothing unread. Over the whole derived
 *  corpus, and over the sim instruments' 277 decks (OWN-71 + PRE-206, the distinct tagged cards of each), split by `clauseSource`, with the reason histogram. The snapshot is `packages/instruments/units-read.json`, stamped with DERIVE_VERSION.
 *  Exit 1 when the deck or corpus share FALLS, and exit 1 when it RISES (or any count moves) and is not banked, as `engine-handled.ts` does. `--bank` rewrites the snapshot. A separate file from `engine-handled.json`: that one moves with
 *  the engine units, this one with the CF steps.
 *
 *  Usage: npx tsx packages/instruments/src/units-read.ts [--bank] */
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { connect, loadConfig, mongoLookup, parseDecklistSections } from "@edh-seer/data";
import { parseCommanderBox } from "@edh-seer/data/sections";
import type { Precon } from "@edh-seer/data/precons";
import { createTagsLookup, DERIVE_VERSION } from "@edh-seer/tagger";
import { buildDeckCards } from "@edh-seer/matcher/deck-cards";
import { resolveDeck } from "@edh-seer/matcher/orchestrate";
import { calibrationDecks, preconDecks } from "./frozen-snapshot-decks.js";
import { addReasons, addRow, compareToSnapshot, emptyCounts, emptyPopulation, share, snapshotProblems, sortedKeys, type ReadSnapshot, type RowLike } from "./units-read-core.js";

const SNAPSHOT = "packages/instruments/units-read.json";
const { values } = parseArgs({ options: { bank: { type: "boolean", default: false } }, strict: true });

const store = await connect(loadConfig());
const lookup = mongoLookup(store);
const tagsLookup = createTagsLookup(store.db);

// the whole corpus: every derived row once
const corpus = emptyPopulation();
const reasonsCorpus: Record<string, number> = {};
for await (const row of store.db.collection("cardTagsDerived").find({}, { projection: { clauseSource: 1, units: 1 } })) { addRow(corpus, row as RowLike); addReasons(reasonsCorpus, row as RowLike); }

// the 277 decks
const precons = JSON.parse(readFileSync("packages/data/precons.json", "utf8")) as Precon[];
const inputs = [...calibrationDecks(), ...preconDecks(precons)];
const decks = emptyPopulation();
const reasonsDecks: Record<string, number> = {};
const perDeck: ReadSnapshot["perDeck"] = {};
for (const d of inputs) {
  const sections = parseDecklistSections(d.decklist);
  const commanderNames = d.commanders?.trim() ? parseCommanderBox(d.commanders) : sections.commanders;
  const r = await resolveDeck(commanderNames, sections.deck, lookup, []);
  if (r.missing.length > 0) throw new Error(`${d.id}: ${r.missing.length} card(s) did not resolve: ${r.missing.slice(0, 5).join(", ")}`);
  const cards = await buildDeckCards(r.cards, lookup, tagsLookup);
  const seen = new Set<string>();
  const mine = emptyCounts();
  for (const dc of cards) {
    if (dc.tags === null || seen.has(dc.card.name)) continue;
    seen.add(dc.card.name);
    const row = dc.tags as unknown as RowLike;
    addRow(decks, row); addReasons(reasonsDecks, row);
    const one = emptyPopulation(); addRow(one, row);
    mine.cards += one.all.cards; mine.cardsComplete += one.all.cardsComplete; mine.units += one.all.units; mine.complete += one.all.complete;
  }
  perDeck[d.id] = mine;
}
await store.close();

const now: ReadSnapshot = { format: 1, deriveVersion: DERIVE_VERSION, corpus, decks, perDeck, reasons: { corpus: sortedKeys(reasonsCorpus), decks: sortedKeys(reasonsDecks) } };
const bad = snapshotProblems(now);
if (bad.length > 0) { console.error(bad.join("\n")); process.exit(1); }
const pct = (x: number): string => `${(100 * x).toFixed(2)}%`;
for (const [name, p] of [["corpus", corpus], ["277 decks", decks]] as const) {
  console.log(`units-read: DERIVE_VERSION ${DERIVE_VERSION}; ${name}: ${p.all.units} units, read ${p.all.complete} (${pct(share(p.all))}); cards complete ${p.all.cardsComplete}/${p.all.cards}`);
  for (const s of ["grammar", "model"] as const) console.log(`  ${s}: ${p[s].units} units, read ${p[s].complete} (${pct(share(p[s]))}); cards complete ${p[s].cardsComplete}/${p[s].cards}`);
}
console.log("top reasons (units, 277 decks):", Object.entries(reasonsDecks).sort((a, b) => b[1] - a[1]).slice(0, 15).map(([k, v]) => `${k} ${v}`).join("; "));

if (values.bank) {
  writeFileSync(SNAPSHOT, `${JSON.stringify(now, null, 1)}\n`);
  console.log(`banked ${SNAPSHOT}`);
} else {
  const v = compareToSnapshot(now, JSON.parse(readFileSync(SNAPSHOT, "utf8")) as ReadSnapshot);
  console.log(`units-read: ${v.message}`);
  if (v.exit !== 0) process.exit(1);
}
