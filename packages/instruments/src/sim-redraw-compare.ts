/** FREE (Mongo read-only). G-REDRAW (rebuild E1b, #1999; spec section 4 "G-redraw"). OWN-71 + PRE-206, both arms, T15, 2,000 trials, the entry's seed: the headline cells of the spec's G-move list under the old stream scheme (`streams: "run"`, one stream for the run) and the new one (`"perGame"`), the new value
 *  against the old value's 95% interval, and the count outside against 5% + the binomial bound. It also checks, on every deck, that the two arms hold the same opening hand and library in every game under the new scheme.
 *  Both schemes run the SAME code (`sim/engine/legacy.ts`); `streams` changes only which generator each draw reads.
 *
 *  Usage: npx tsx packages/instruments/src/sim-redraw-compare.ts [--rule diff|old] [--skip <name>]... [--only <deck id substring>] [--trials N] [--workers N] [--rows]
 *  Exits 1 when the gate's rule (default `diff`; `old` is the spec's literal words and fails by construction, see the core's header) is exceeded or an opening hand differs; `--only`, `--trials` and `--skip` shrink the run and are printed. */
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
import { compareCells, openingMismatches, summarise, type Row } from "./sim-redraw-compare-core.js";
import type { Item, Reply } from "./sim-redraw-compare-worker.js";

const { values } = parseArgs({ options: { trials: { type: "string" }, only: { type: "string" }, skip: { type: "string", multiple: true }, workers: { type: "string" }, rule: { type: "string" }, rows: { type: "boolean" } }, strict: true });
const trials = values.trials ? Number(values.trials) : PORT_TRIALS;
const workers = values.workers ? Number(values.workers) : 4;
const skip = values.skip ?? [];
const rule = values.rule === "old" ? "old" : "diff";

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
console.log(`redraw: ${decks.length} decks resolved (${decks.filter((d) => d.id.startsWith("calibration/")).length} OWN, ${decks.filter((d) => d.id.startsWith("precon/")).length} PRE); trials ${trials}; workers ${workers}; rule ${rule}${shrunk ? "  (NOT the gate's full run)" : ""}${skipped.length > 0 ? `; skipped ${skipped.length}` : ""}`);

// The slow decks first (Eldrazi Incursion's hold-up arm takes ~1,000 s), so they do not start last.
const order = decks.map((_, i) => i).sort((a, b) => Number(decks[b]!.id.includes("Eldrazi")) - Number(decks[a]!.id.includes("Eldrazi")) || a - b);
const items: Item[] = order.flatMap((deck) => ARMS.flatMap((_a, arm) => (["run", "perGame"] as const).map((scheme): Item => ({ deck, arm: arm as 0 | 1, scheme, trials }))));
const pool = createPool<Item, Reply>(new URL("./sim-redraw-compare-worker.ts", import.meta.url), { workers });
const t0 = performance.now();
let replies: Reply[];
try {
  await pool.broadcast(decks);
  replies = await pool.map(items);
} finally { await pool.close(); }
const wall = performance.now() - t0;

const find = (deck: number, arm: number, scheme: "run" | "perGame"): Reply => replies.find((r) => r.deck === deck && r.arm === arm && r.scheme === scheme)!;
const rows: Row[] = [];
let openBad = 0;
for (let d = 0; d < decks.length; d++) {
  for (let a = 0; a < ARMS.length; a++) rows.push(...compareCells(decks[d]!.id, ARMS[a]!.name, find(d, a, "run").cells, find(d, a, "perGame").cells));
  const bad = openingMismatches(find(d, 0, "perGame").opens, find(d, 1, "perGame").opens);
  if (bad.length > 0) { openBad++; console.log(`OPENING DIFFERS ${decks[d]!.id}: ${bad.length} of ${trials} games (first ${bad.slice(0, 5).join(", ")})`); }
  const oldBad = openingMismatches(find(d, 0, "run").opens, find(d, 1, "run").opens).length;
  if (values.rows) console.log(`opening hands equal under perGame: ${bad.length === 0}; unequal under run: ${oldBad} of ${trials}  ${decks[d]!.id}`);
}
if (values.rows) for (const r of rows) console.log(`${r.outOld ? (r.outDiff ? "OUT  " : "out1 ") : (r.outDiff ? "outD " : "in   ")} ${r.deck} [${r.arm}] ${r.cell} old ${r.old.toFixed(4)} [${r.lo.toFixed(4)}, ${r.hi.toFixed(4)}] new ${r.now.toFixed(4)}`);
const s = summarise(rows, rule);
for (const line of s.lines) console.log(line);
console.log(`opening hands: ${decks.length - openBad} of ${decks.length} decks equal across the two arms in every game under perGame`);
console.log(`wall ${Math.round(wall)} ms on ${workers} workers`);
process.exit(s.ok && openBad === 0 ? 0 : 1);
