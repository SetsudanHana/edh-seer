/** FREE (Mongo read-only). THE LANDS-IN-HAND FALSIFIERS (rebuild unit 4.5c, #1979; spec D1 3.7 F2 and F3). OWN-71 + PRE-206, both arms (greedy, hold-up-2), T1-T15, through the entry's own call (`simulateCanonical`), with the lands-in-hand, do-nothing and never-castable counters all on.
 *
 *  F2 in every game-turn: lands seen = lands in hand + lands played + lands discarded. F3: series (a) of the do-nothing counter holds exactly when no card (a ritual that pays for a spell counts) and no activation is payable (a recorded correction of D1 3.7 F3's literal form). Zero tolerance: exit 1 on any violation.
 *  Prints P(C(T) = 0) split into series (a) and turns with a payable activation, the mean L(T) and C(T) at T4 and T8, and the mean count of seen cards a game ends never payable.
 *
 *  Usage: npx tsx packages/instruments/src/sim-lands-castable.ts [--only <deck id substring>] [--trials N] [--workers N]
 *  `--only` and `--trials` shrink a smoke run and are printed; the gate is the default (2,000 trials). Decks are loaded as `sim-frozen-equality.ts` loads them. */
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { performance } from "node:perf_hooks";
import { connect, loadConfig, mongoLookup, parseDecklistSections } from "@edh-seer/data";
import { parseCommanderBox } from "@edh-seer/data/sections";
import { createPool } from "@edh-seer/data/parallel";
import type { Precon } from "@edh-seer/data/precons";
import { createTagsLookup } from "@edh-seer/tagger";
import { buildDeckCards } from "@edh-seer/matcher/deck-cards";
import { resolveDeck } from "@edh-seer/matcher/orchestrate";
import { calibrationDecks, preconDecks } from "./frozen-snapshot-decks.js";
import { ARMS, TRIALS, TURNS, summarise, type DeckInputs } from "./sim-lands-castable-core.js";
import type { Item, Reply } from "./sim-lands-castable-worker.js";

const { values } = parseArgs({ options: { trials: { type: "string" }, only: { type: "string" }, workers: { type: "string" } }, strict: true });
const fullTrials = TRIALS;
const trials = values.trials ? Number(values.trials) : fullTrials;
const workers = values.workers ? Number(values.workers) : 4;

const store = await connect(loadConfig());
const lookup = mongoLookup(store);
const tagsLookup = createTagsLookup(store.db);

async function load(id: string, decklist: string, commanderBox?: string): Promise<DeckInputs> {
  const sections = parseDecklistSections(decklist);
  const commanderNames = commanderBox?.trim() ? parseCommanderBox(commanderBox) : sections.commanders;
  const r = await resolveDeck(commanderNames, sections.deck, lookup, []);
  if (r.missing.length > 0) throw new Error(`${id}: ${r.missing.length} card(s) did not resolve: ${r.missing.slice(0, 5).join(", ")}`);
  const cmd = new Set(r.commanderResolved);
  const cards = await buildDeckCards(r.cards, lookup, tagsLookup);
  return { id, commanders: cards.filter((dc) => cmd.has(dc.card.name)), library: cards.filter((dc) => !cmd.has(dc.card.name)) };
}

const precons = JSON.parse(readFileSync("packages/data/precons.json", "utf8")) as Precon[];
const inputs = [...calibrationDecks(), ...preconDecks(precons)].filter((d) => values.only === undefined || d.id.includes(values.only));
const decks: DeckInputs[] = [];
for (const d of inputs) decks.push(await load(d.id, d.decklist, d.commanders));
await store.close();
if (decks.length === 0) { console.error("no deck matched --only"); process.exit(2); }
const shrunk = trials !== fullTrials || values.only !== undefined;
console.log(`lands-castable: ${decks.length} decks resolved; trials ${trials}; workers ${workers}${shrunk ? "  (NOT the gate's full run)" : ""}`);

const items: Item[] = decks.flatMap((_, deck) => ARMS.map((_a, arm): Item => ({ deck, arm: arm as 0 | 1, trials })));
const pool = createPool<Item, Reply>(new URL("./sim-lands-castable-worker.ts", import.meta.url), { workers });
const t0 = performance.now();
let results: Reply[];
try {
  await pool.broadcast(decks);
  results = await pool.map(items);
} finally { await pool.close(); }
const ms = performance.now() - t0;

const s = summarise(results.map((r) => r.report));
for (const line of s.lines) console.log(line);
console.log(`T1-T${TURNS}, ${trials} trials; time ${Math.round(ms)} ms`);
console.log(s.ok ? "F2, F3: PASS" : "F2, F3: FAIL");
process.exit(s.ok ? 0 : 1);
