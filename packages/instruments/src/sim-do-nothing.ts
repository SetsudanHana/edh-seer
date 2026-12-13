/** FREE (Mongo read-only). THE DO-NOTHING FALSIFIER (rebuild unit 4.4, #1971; spec D1 3.4 F3). OWN-71 + PRE-206, both arms (greedy, hold-up), T1-T15, through the entry's own call (`simulateCanonical`).
 *
 *  Checks in every game-turn: nothing payable means the turn is do-nothing; the codes are exclusive; a + b + c is the do-nothing count; and do-nothing(T) >= 1 - P(any payable at T). Zero tolerance: exit 1 on any violation.
 *  Prints the residual split into commander-only and OTHER, every OTHER residual by deck, turn and card (a policy gap: nothing here fixes it), and the mean share of series (a), (b) and (c) at T4 and T8 as context.
 *
 *  `--identity` (H1; spec 6.1, D1 3.4 F1 re-derived) runs the OTHER check instead: per deck, the greedy arm and the hold-up arm (`holdUp: "held"`) with every per-game counter on, the two per-game records EQUAL on every turn before the first turn a held instant is in hand, zero
 *  tolerance (`holdIdentityViolations`); a deck with no held instant has its whole record compared. Exit 1 on any difference.
 *
 *  Usage: npx tsx packages/instruments/src/sim-do-nothing.ts [--only <deck id substring>] [--trials N] [--workers N] [--identity [--cast-trigger] [--scaling]]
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
import { ARMS, TRIALS, TURNS, summarise, summariseIdentity, type DeckInputs } from "./sim-do-nothing-core.js";
import type { Item, Reply } from "./sim-do-nothing-worker.js";

const { values } = parseArgs({ options: { trials: { type: "string" }, only: { type: "string" }, workers: { type: "string" }, identity: { type: "boolean", default: false }, "cast-trigger": { type: "boolean", default: false }, scaling: { type: "boolean", default: false } }, strict: true });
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
console.log(`do-nothing: ${decks.length} decks resolved; trials ${trials}; workers ${workers}${shrunk ? "  (NOT the gate's full run)" : ""}`);

const items: Item[] = values.identity ? decks.map((_, deck): Item => ({ deck, arm: 0, trials, identity: true, ...(values["cast-trigger"] ? { castTrigger: true as const } : {}), ...(values.scaling ? { scaling: true as const } : {}) })) : decks.flatMap((_, deck) => ARMS.map((_a, arm): Item => ({ deck, arm: arm as 0 | 1, trials })));
const pool = createPool<Item, Reply>(new URL("./sim-do-nothing-worker.ts", import.meta.url), { workers });
const t0 = performance.now();
let results: Reply[];
try {
  await pool.broadcast(decks);
  results = await pool.map(items);
} finally { await pool.close(); }
const ms = performance.now() - t0;

if (values.identity) {
  const id = summariseIdentity(results.map((r) => r.identity!));
  for (const line of id.lines) console.log(line);
  console.log(`T1-T${TURNS}, ${trials} trials; time ${Math.round(ms)} ms`);
  console.log(id.ok ? "identity: PASS" : "identity: FAIL");
  process.exit(id.ok ? 0 : 1);
}
const s = summarise(results.map((r) => r.report!));
for (const line of s.lines) console.log(line);
console.log(`T1-T${TURNS}, ${trials} trials; time ${Math.round(ms)} ms`);
console.log(s.ok ? "F3: PASS" : "F3: FAIL");
process.exit(s.ok ? 0 : 1);
