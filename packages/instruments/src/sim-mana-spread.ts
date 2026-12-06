/** FREE (Mongo read-only). THE MANA SPREAD (rebuild unit 4.5b; spec D1 3.2, "reported, not pass/fail"). Per deck, on the cell P(>= 6 mana on turn 6): greedy against hold-up-2, and greedy against the same deck with its accelerants made inert, all through the entry's own call
 *  (`simulateCanonical`: canonical deck, its seed, the no-opponents options with plain spells on). Prints the worst profile spread, the median ramp signal and the share of decks whose spread reaches it. Exit 0 always: it reports, it does not gate.
 *
 *  Usage: npx tsx packages/instruments/src/sim-mana-spread.ts [--set own|pre|both] [--only <deck id substring>] [--trials N] [--workers N]
 *  Defaults: OWN-71 at 20,000 trials, PRE-206 at 2,000 (spec D1 3.2). `--trials` sets both; `--only` and `--trials` shrink a smoke run and are printed. Decks are loaded as `sim-held-mana-up.ts` loads them. */
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { performance } from "node:perf_hooks";
import { connect, loadConfig, mongoLookup, parseDecklistSections } from "@edh-seer/data";
import { parseCommanderBox } from "@edh-seer/data/sections";
import { createPool } from "@edh-seer/data/parallel";
import type { Precon } from "@edh-seer/data/precons";
import { execFileSync } from "node:child_process";
import { createTagsLookup, DERIVE_VERSION } from "@edh-seer/tagger";
import { buildDeckCards } from "@edh-seer/matcher/deck-cards";
import { resolveDeck } from "@edh-seer/matcher/orchestrate";
import { calibrationDecks, preconDecks, type DeckInput } from "./frozen-snapshot-decks.js";
import { OWN_TRIALS, PRE_TRIALS, summariseSpread, type DeckInputs } from "./sim-mana-spread-core.js";
import type { Item, Reply } from "./sim-mana-spread-worker.js";

/** D1 1.1: every result states the DERIVE_VERSION and the commit it was measured on. */
const COMMIT = (() => { try { return execFileSync("git", ["rev-parse", "--short", "HEAD"], { encoding: "utf8" }).trim(); } catch { return "unknown"; } })();

const { values } = parseArgs({ options: { set: { type: "string" }, trials: { type: "string" }, only: { type: "string" }, workers: { type: "string" } }, strict: true });
const which = values.set ?? "both";
if (!["own", "pre", "both"].includes(which)) { console.error("--set is own, pre or both"); process.exit(2); }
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
const sets: { label: string; trials: number; full: number; inputs: DeckInput[] }[] = [];
if (which !== "pre") sets.push({ label: "OWN-71", trials: values.trials ? Number(values.trials) : OWN_TRIALS, full: OWN_TRIALS, inputs: calibrationDecks() });
if (which !== "own") sets.push({ label: "PRE-206", trials: values.trials ? Number(values.trials) : PRE_TRIALS, full: PRE_TRIALS, inputs: preconDecks(precons) });
const loaded: { label: string; trials: number; full: number; decks: DeckInputs[] }[] = [];
for (const s of sets) {
  const decks: DeckInputs[] = [];
  for (const d of s.inputs.filter((d) => values.only === undefined || d.id.includes(values.only))) decks.push(await load(d.id, d.decklist, d.commanders));
  if (decks.length > 0) loaded.push({ label: s.label, trials: s.trials, full: s.full, decks });
}
await store.close();
if (loaded.length === 0) { console.error("no deck matched --only"); process.exit(2); }

for (const s of loaded) {
  const shrunk = s.trials !== s.full || values.only !== undefined;
  console.log(`mana spread ${s.label}: ${s.decks.length} decks resolved; trials ${s.trials}; workers ${workers}; DERIVE_VERSION ${DERIVE_VERSION}; commit ${COMMIT}${shrunk ? "  (NOT the default run)" : ""}`);
  const items: Item[] = s.decks.map((_, deck) => ({ deck, trials: s.trials }));
  const pool = createPool<Item, Reply>(new URL("./sim-mana-spread-worker.ts", import.meta.url), { workers });
  const t0 = performance.now();
  let results: Reply[];
  try {
    await pool.broadcast(s.decks);
    results = await pool.map(items);
  } finally { await pool.close(); }
  for (const line of summariseSpread(s.label, results.map((r) => r.cell)).lines) console.log(line);
  console.log(`  time ${Math.round(performance.now() - t0)} ms`);
}
