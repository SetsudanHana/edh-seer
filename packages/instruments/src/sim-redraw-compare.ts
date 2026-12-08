/** FREE (Mongo read-only). G-REDRAW r2 (rebuild E1b, #1999; owner ruling 2026-12-08, an A/A gate). OWN-71 + PRE-206, both policy arms, T15, 2,000 trials; three arms per deck and policy arm: OLD (`streams: "run"`, seed S), OLD' (`"run"`, seed S': pure reseed noise) and NEW (`"perGame"`, seed S).
 *  Eight headline cells, a z for NEW against OLD and OLD' against OLD per deck x arm x cell, and the gate of the core's header: no bias, no excess over the reseed, the reseed's flag rate inside the binomial band. Also reported, not gated: the SE of greedy-minus-hold-up under both schemes
 *  (the pairing E1b exists for), and that the two policy arms hold the same opening hand and library in every game under the new scheme. Both schemes run the SAME code (`sim/engine/legacy.ts`); `streams` changes only which generator each draw reads.
 *
 *  Usage: npx tsx packages/instruments/src/sim-redraw-compare.ts [--skip <name>]... [--only <deck id substring>] [--trials N] [--workers N] [--salt TAG] [--salt2 TAG] [--rows]
 *  Seeds are `seedOfText(deck text + "\n#" + salt)`; the defaults are the pre-registered S and S'. Exit 0 PASS, 1 FAIL (or an opening hand differs), 3 TEST INVALID (the reseed's flag rate is outside the band). `--only`, `--trials`, `--skip` shrink the run and are printed. */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { parseArgs } from "node:util";
import { performance } from "node:perf_hooks";
import { connect, loadConfig, mongoLookup, parseDecklistSections } from "@edh-seer/data";
import { parseCommanderBox } from "@edh-seer/data/sections";
import { createPool } from "@edh-seer/data/parallel";
import type { Precon } from "@edh-seer/data/precons";
import { createTagsLookup, DERIVE_VERSION } from "@edh-seer/tagger";
import { buildDeckCards } from "@edh-seer/matcher/deck-cards";
import { resolveDeck } from "@edh-seer/matcher/orchestrate";
import { calibrationDecks, preconDecks } from "./frozen-snapshot-decks.js";
import { ARMS, PORT_TRIALS, portDeck, provenanceLine, type PortDeck } from "./sim-engine-port-core.js";
import { deckZ, evaluate, median, openingMismatches, seRatio, CELLS, type DeckZ } from "./sim-redraw-compare-core.js";
import type { Item, Reply, Role } from "./sim-redraw-compare-worker.js";

const { values } = parseArgs({ options: { trials: { type: "string" }, only: { type: "string" }, skip: { type: "string", multiple: true }, workers: { type: "string" }, salt: { type: "string" }, salt2: { type: "string" }, rows: { type: "boolean" } }, strict: true });
const trials = values.trials ? Number(values.trials) : PORT_TRIALS;
const workers = values.workers ? Number(values.workers) : 4;
const skip = values.skip ?? [];
const salt = values.salt ?? "e1b-confirm-S"; // the pre-registered seeds (2026-12-08)
const salt2 = values.salt2 ?? "e1b-confirm-S2";

const commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], { encoding: "utf8" }).trim();
console.log(`sim-redraw-compare: DERIVE_VERSION ${DERIVE_VERSION}; commit ${commit}`);
const describe = execFileSync("git", ["describe", "--always", "--dirty"], { encoding: "utf8" }).trim();
console.log(provenanceLine(describe, createHash("sha256").update(readFileSync("packages/matcher/src/sim/engine/legacy.ts")).digest("hex")));

const store = await connect(loadConfig());
const lookup = mongoLookup(store);
const tagsLookup = createTagsLookup(store.db);

async function load(id: string, decklist: string, commanderBox?: string): Promise<PortDeck> {
  const sections = parseDecklistSections(decklist);
  const commanderNames = commanderBox?.trim() ? parseCommanderBox(commanderBox) : sections.commanders;
  const r = await resolveDeck(commanderNames, sections.deck, lookup, []);
  if (r.missing.length > 0) throw new Error(`${id}: ${r.missing.length} card(s) did not resolve: ${r.missing.slice(0, 5).join(", ")}`);
  const cmd = new Set(r.commanderResolved);
  const cards = await buildDeckCards(r.cards, lookup, tagsLookup);
  return portDeck({ id, commanders: cards.filter((dc) => cmd.has(dc.card.name)), library: cards.filter((dc) => !cmd.has(dc.card.name)) });
}

const precons = JSON.parse(readFileSync("packages/data/precons.json", "utf8")) as Precon[];
const all = [...calibrationDecks(), ...preconDecks(precons)].filter((d) => values.only === undefined || d.id.includes(values.only));
const skipped = all.filter((d) => skip.some((s) => d.id.includes(s))).map((d) => d.id);
const decks: PortDeck[] = [];
for (const d of all) if (!skipped.includes(d.id)) decks.push(await load(d.id, d.decklist, d.commanders));
await store.close();
if (decks.length === 0) { console.error("no deck matched --only"); process.exit(2); }
const shrunk = trials !== PORT_TRIALS || values.only !== undefined || skipped.length > 0;
console.log(`redraw: ${decks.length} decks resolved (${decks.filter((d) => d.id.startsWith("calibration/")).length} OWN, ${decks.filter((d) => d.id.startsWith("precon/")).length} PRE); trials ${trials}; workers ${workers}; salt S "${salt}", salt S' "${salt2}"${shrunk ? "  (NOT the gate's full run)" : ""}${skipped.length > 0 ? `; skipped ${skipped.length}` : ""}`);

// The slow decks first (Eldrazi Incursion's hold-up arm takes ~1,000 s), so they do not start last.
const order = decks.map((_, i) => i).sort((a, b) => Number(decks[b]!.id.includes("Eldrazi")) - Number(decks[a]!.id.includes("Eldrazi")) || a - b);
const roles: { role: Role; tag: string }[] = [{ role: "old", tag: salt }, { role: "oldPrime", tag: salt2 }, { role: "new", tag: salt }];
const items: Item[] = order.flatMap((deck) => ARMS.flatMap((_a, arm) => roles.map((r): Item => ({ deck, arm: arm as 0 | 1, role: r.role, tag: r.tag, trials }))));
const pool = createPool<Item, Reply>(new URL("./sim-redraw-compare-worker.ts", import.meta.url), { workers });
const t0 = performance.now();
let replies: Reply[];
try {
  await pool.broadcast(decks);
  replies = await pool.map(items);
} finally { await pool.close(); }
const wall = performance.now() - t0;

const find = (deck: number, arm: number, role: Role): Reply => replies.find((r) => r.deck === deck && r.arm === arm && r.role === role)!;
const labels = ARMS.flatMap((a) => CELLS.map((c) => `${a.name}:${c.id}`));
const zs: DeckZ[] = [];
const ratio6: number[] = [], ratioCards: number[] = [];
let openBad = 0;
for (let d = 0; d < decks.length; d++) {
  const cellsOf = (role: Role) => ARMS.map((_a, a) => find(d, a, role).cells);
  zs.push(deckZ(decks[d]!.id, cellsOf("old"), cellsOf("oldPrime"), cellsOf("new")));
  // The pairing check: per-game paired differences greedy - holdUp under each scheme (run: the OLD arms, perGame: the NEW arms).
  ratio6.push(seRatio(find(d, 0, "new").mana6, find(d, 1, "new").mana6, find(d, 0, "old").mana6, find(d, 1, "old").mana6));
  ratioCards.push(seRatio(find(d, 0, "new").cards8, find(d, 1, "new").cards8, find(d, 0, "old").cards8, find(d, 1, "old").cards8));
  const bad = openingMismatches(find(d, 0, "new").opens, find(d, 1, "new").opens);
  if (bad.length > 0) { openBad++; console.log(`OPENING DIFFERS ${decks[d]!.id}: ${bad.length} of ${trials} games (first ${bad.slice(0, 5).join(", ")})`); }
  const oldBad = openingMismatches(find(d, 0, "old").opens, find(d, 1, "old").opens).length;
  if (values.rows) console.log(`opening hands equal under perGame: ${bad.length === 0}; unequal under run: ${oldBad} of ${trials}  ${decks[d]!.id}`);
}
if (values.rows) for (const z of zs) console.log(`${z.deck}: z(NEW) ${z.ab.map((x) => x.toFixed(2)).join(" ")} | z(OLD') ${z.aa.map((x) => x.toFixed(2)).join(" ")}`);
const v = evaluate(zs, labels);
for (const line of v.lines) console.log(line);
console.log(`pairing check (not gated): median over ${decks.length} decks of SE_perGame / SE_run of (greedy - holdUp), paired per game in both schemes: mana>=6@T6 ${median(ratio6).toFixed(3)}; mean-cards@T8 ${median(ratioCards).toFixed(3)}`);
console.log(`opening hands: ${decks.length - openBad} of ${decks.length} decks equal across the two arms in every game under perGame`);
console.log(`wall ${Math.round(wall)} ms on ${workers} workers`);
process.exit(v.exit === 3 ? 3 : v.exit === 0 && openBad === 0 ? 0 : 1);
