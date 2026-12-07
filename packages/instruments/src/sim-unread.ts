/** FREE (Mongo read-only). THE UNREAD-SEMANTICS FALSIFIER (rebuild unit 4.5d, #1982; spec D1 P16, section 3). An unread card (`DeckCard.tags` null) is vanilla under the no-opponents preset.
 *
 *  1. SYN-U, the D1 gate: 36 read Forests, an unread `Land -- Forest`, an unread Sol Ring with its printed text and 61 Vanilla 3, 2,000 trials, through the entry's own call. FAIL (exit 1) if the Sol Ring adds mana in any game or the unread land fails to tap, in any game-turn T1-T8.
 *  2. OWN-71 + PRE-206, both arms (greedy, hold-up-2): the unread cards and unread lands each deck holds, and the change the unread semantics make to P(at least 6 mana on T6), the entry's run against the same run with the unread cards read as printed (same seed).
 *  Prints DERIVE_VERSION and the commit.
 *
 *  Usage: npx tsx packages/instruments/src/sim-unread.ts [--only <deck id substring>] [--trials N] [--workers N] [--no-syn]
 *  `--only`, `--trials` and `--no-syn` shrink a smoke run and are printed; the gate is the default (2,000 trials, SYN-U included). */
import { execFileSync } from "node:child_process";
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
import { DERIVE_VERSION } from "@edh-seer/tagger";
import { ARMS, SYN_TRIALS, summariseUnread, synCheck, synOk, type DeckInputs } from "./sim-unread-core.js";
import type { Item, Reply } from "./sim-unread-worker.js";

const { values } = parseArgs({ options: { trials: { type: "string" }, only: { type: "string" }, workers: { type: "string" }, "no-syn": { type: "boolean" } }, strict: true });
const fullTrials = SYN_TRIALS;
const trials = values.trials ? Number(values.trials) : fullTrials;
const workers = values.workers ? Number(values.workers) : 4;

const commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], { encoding: "utf8" }).trim();
console.log(`sim-unread: DERIVE_VERSION ${DERIVE_VERSION}; commit ${commit}`);

// THE D1 GATE.
let synPass = true;
if (!values["no-syn"]) {
  const syn = synCheck(SYN_TRIALS);
  synPass = synOk(syn);
  console.log(`SYN-U: ${syn.trials} trials, ${syn.gameTurns} game-turns; the board made more mana than lands played in ${syn.extraMana}, less in ${syn.shortMana}; the unread land was on the battlefield in ${syn.onBoard} game-turns, not one mana in ${syn.notOneMana}, no {G} in ${syn.notGreen}${syn.first ? `; first: ${syn.first}` : ""}`);
  console.log(synPass ? "SYN-U: PASS" : "SYN-U: FAIL");
}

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
const shrunk = trials !== fullTrials || values.only !== undefined || values["no-syn"] === true;
console.log(`unread: ${decks.length} decks resolved; trials ${trials}; workers ${workers}${shrunk ? "  (NOT the gate's full run)" : ""}`);

const items: Item[] = decks.flatMap((_, deck) => ARMS.map((_a, arm): Item => ({ deck, arm: arm as 0 | 1, trials })));
const pool = createPool<Item, Reply>(new URL("./sim-unread-worker.ts", import.meta.url), { workers });
const t0 = performance.now();
let results: Reply[];
try {
  await pool.broadcast(decks);
  results = await pool.map(items);
} finally { await pool.close(); }
const ms = performance.now() - t0;

const s = summariseUnread(results.map((r) => r.report));
for (const line of s.lines) console.log(line);
console.log(`T6, ${trials} trials; time ${Math.round(ms)} ms`);
process.exit(synPass ? 0 : 1);
