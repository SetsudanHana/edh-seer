/** FREE (Mongo read-only). THE CARDS-AVAILABLE FALSIFIERS (rebuild unit 4.3, #1968; spec D1 3.1). OWN-71 + PRE-206, both arms (greedy, hold-up), through the entry's own call (`simulateCanonical`: canonical deck, its seed, the no-opponents options).
 *
 *  --f1  every mover (library and commanders) swapped for its vanilla, T1-T10, 2,000 trials: the cards available at T are 7 + T - b in every game and turn. Prints the game-turn mismatches and the time; exit 1 on any.
 *  --f2  each card with a draw or tutor swapped for a vanilla of the same cost and type at the same index, same seed, 2,000 trials, T8: delta = mean(swapped) - mean(original), SE from the per-game differences. Cells are every deck x card x arm,
 *        the bound is the one-sided Bonferroni quantile at family 5% recomputed from the cell count. Prints the cell count, the bound, the top ten cells by z and the failures; exit 1 on any cell with delta > 0 and z >= bound.
 *
 *  Usage: npx tsx packages/instruments/src/sim-cards-available.ts --f1|--f2 [--only <deck id substring>] [--trials N] [--workers N]
 *  The full F2 is about 13 million games: run it in the background. `--only` and `--trials` shrink a smoke run and are printed; the gate is the default. Decks are loaded as `sim-frozen-equality.ts` loads them. */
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
import { ARMS, F1_TRIALS, F1_TURNS, F2_TRIALS, summariseF2, type DeckInputs, type F2Cell } from "./sim-cards-available-core.js";
import type { Item, Reply } from "./sim-cards-available-worker.js";

const { values } = parseArgs({ options: { f1: { type: "boolean" }, f2: { type: "boolean" }, trials: { type: "string" }, only: { type: "string" }, workers: { type: "string" } }, strict: true });
if (values.f1 === values.f2) { console.error("name exactly one of --f1, --f2"); process.exit(2); }
const mode = values.f1 ? "f1" : "f2";
const fullTrials = mode === "f1" ? F1_TRIALS : F2_TRIALS;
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
console.log(`${mode}: ${decks.length} decks resolved; trials ${trials}; workers ${workers}${shrunk ? "  (NOT the gate's full run)" : ""}`);

const items: Item[] = decks.flatMap((_, deck) => ARMS.map((_a, arm): Item => ({ mode, deck, arm: arm as 0 | 1, trials })));
const pool = createPool<Item, Reply>(new URL("./sim-cards-available-worker.ts", import.meta.url), { workers });
const t0 = performance.now();
let results: Reply[];
try {
  await pool.broadcast(decks);
  results = await pool.map(items);
} finally { await pool.close(); }
const ms = performance.now() - t0;

if (mode === "f1") {
  let bad = 0, gameTurns = 0;
  results.forEach((r, i) => {
    const f = r.f1!;
    gameTurns += f.gameTurns;
    if (f.mismatches > 0) { bad += f.mismatches; console.log(`MISMATCH ${decks[items[i]!.deck]!.id} [${ARMS[items[i]!.arm].name}]: ${f.mismatches} of ${f.gameTurns}; first ${f.firstMismatch}`); }
  });
  console.log(`F1: ${items.length} deck-arms, T1-T${F1_TURNS}, ${gameTurns} game-turns checked; mismatches: ${bad}; time ${Math.round(ms)} ms`);
  console.log(bad === 0 ? "F1: PASS" : "F1: FAIL");
  process.exit(bad === 0 ? 0 : 1);
} else {
  const cells: F2Cell[] = results.flatMap((r) => r.f2!);
  const s = summariseF2(cells);
  for (const line of s.lines) console.log(line);
  console.log(`time ${Math.round(ms)} ms`);
  console.log(s.ok ? "F2: PASS" : "F2: FAIL");
  process.exit(s.ok ? 0 : 1);
}
