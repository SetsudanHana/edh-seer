/** FREE (Mongo read-only). THE G-PORT'S DIGEST GATE AND SPEED TABLE (rebuild E1, #1997, reworked in D, #1993; spec section 4 rows E1 and D, section 5). OWN-71 + PRE-206 (and S-FIX), both arms as `sim/entry.ts` runs them: T10, 2,000 trials, the entry's seed, every counter at "perGame". For each deck-arm two sha256 digests of the canonical full result: the product's call (`simulateCanonical`) and the fork's old arm (`streams: "run"`, `pay: "ledger"`, still the reference of `sim-redraw-compare` and `sim-engine-move`).
 *  `--bank <file>` writes the digests (JSON: the commit, the settings, then `digests[deck id][arm]`). `--against <file>` compares and exits 1 on any difference, naming the deck-arm. With neither it prints the digests.
 *
 *  Then the speed table (spec section 5): ms per T10 game, median / p90 / max over the deck-arms of S-FIX, OWN-71 and PRE-206, for `fork` (run streams, ledger pay), `frozen` (every option off, the control) and `product`, the path the product runs (the entry's `simulateCanonical`: pool pay, per-game streams), same process, histograms; and the PRE-206 sweep's time.
 *
 *  Usage: npx tsx packages/instruments/src/sim-engine-port.ts [--bank <file> | --against <file>] [--skip <name>]... [--only <deck id substring>] [--trials N] [--workers N] [--no-time] [--no-digest]
 *  `--skip` leaves a deck out by id substring (Eldrazi Incursion's hold-up arm takes ~1,052 s: `--skip Eldrazi`, run it alone with `--only Eldrazi`). `--only`, `--trials` and `--skip` shrink the run and are printed; the gate is the default. A bank written by a shrunk run holds only the decks it ran; `--against` compares the deck-arms it runs, prints "SAME (subset)" and does not fail on the rest; a full run fails if any deck-arm of the bank was not run. Per-deck times under `--workers` share the machine. */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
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
import type { DeckCard } from "@edh-seer/matcher/types";
import { calibrationDecks, preconDecks } from "./frozen-snapshot-decks.js";
import { ARMS, PORT_TRIALS, PORT_TURNS, compareBank, formatTimeTable, makeBank, portDeck, provenanceLine, sFix, timeTable, type Bank, type PortDeck, type TimeRow } from "./sim-engine-port-core.js";
import type { Item, Reply } from "./sim-engine-port-worker.js";
import { codeLine, codeOf, filesRun } from "./sim-cycling-compare-code.js";

const { values } = parseArgs({ options: { trials: { type: "string" }, only: { type: "string" }, skip: { type: "string", multiple: true }, workers: { type: "string" }, "no-time": { type: "boolean" }, "no-digest": { type: "boolean" }, bank: { type: "string" }, against: { type: "string" } }, strict: true });
const trials = values.trials ? Number(values.trials) : PORT_TRIALS;
const workers = values.workers ? Number(values.workers) : 4;
const skip = values.skip ?? [];
if (values["no-digest"] && (values.bank !== undefined || values.against !== undefined)) { console.error("--no-digest leaves nothing to bank or compare"); process.exit(2); }
const against = values.against === undefined ? undefined : (JSON.parse(readFileSync(values.against, "utf8")) as Bank);

const commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], { encoding: "utf8" }).trim();
console.log(`sim-engine-port: DERIVE_VERSION ${DERIVE_VERSION}; commit ${commit}`);
const describe = execFileSync("git", ["describe", "--always", "--dirty"], { encoding: "utf8" }).trim();
const legacySha256 = createHash("sha256").update(readFileSync("packages/matcher/src/sim/engine/legacy.ts")).digest("hex");
console.log(provenanceLine(describe, legacySha256));
const files = await filesRun();
console.log(codeLine(files, codeOf(files)));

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
if (values.only === undefined) decks.push(portDeck(sFix(JSON.parse(readFileSync("packages/matcher/src/fixtures/goldfish-cards.json", "utf8")) as DeckCard[])));
for (const d of all) if (!skipped.includes(d.id)) decks.push(await load(d.id, d.decklist, d.commanders));
await store.close();
if (decks.length === 0) { console.error("no deck matched --only"); process.exit(2); }
const shrunk = trials !== PORT_TRIALS || values.only !== undefined || skipped.length > 0;
console.log(`port: ${decks.length} decks resolved (${decks.filter((d) => d.id.startsWith("calibration/")).length} OWN, ${decks.filter((d) => d.id.startsWith("precon/")).length} PRE${decks[0]!.id === "S-FIX" ? ", S-FIX" : ""}); trials ${trials}; workers ${workers}${shrunk ? "  (NOT the gate's full run)" : ""}${skipped.length > 0 ? `; skipped ${skipped.length}` : ""}`);

const kinds = [...(values["no-digest"] ? [] : ["digest" as const]), ...(values["no-time"] ? [] : ["time" as const])];
const items: Item[] = kinds.flatMap((kind) => decks.flatMap((_, deck) => ARMS.map((_a, arm): Item => ({ deck, arm: arm as 0 | 1, kind, trials }))));
const pool = createPool<Item, Reply>(new URL("./sim-engine-port-worker.ts", import.meta.url), { workers });
const t0 = performance.now();
let replies: Reply[];
try {
  await pool.broadcast(decks);
  replies = await pool.map(items);
} finally { await pool.close(); }
const wall = performance.now() - t0;

let ok = true;
const rows = replies.filter((r): r is Extract<Reply, { kind: "digest" }> => r.kind === "digest").map((r) => r.row);
if (rows.length > 0) {
  if (against !== undefined) {
    const s = compareBank(rows, against, trials, PORT_TURNS, shrunk);
    for (const line of s.lines) console.log(line);
    ok = s.ok;
  } else for (const r of rows) console.log(`digest  ${r.id} [${r.arm}] product ${r.sha256} fork ${r.forkSha256}`);
  // `--bank` with `--against`: compare and write in one run (the flip, E4b task 10: the new bank is written from the run that is compared with the old one).
  if (values.bank !== undefined) {
    const bank = makeBank(rows, { commit: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(), describe, legacySha256, trials, turns: PORT_TURNS });
    writeFileSync(values.bank, `${JSON.stringify(bank, null, 1)}\n`);
    console.log(`banked ${rows.length} deck-arms to ${values.bank}`);
  }
}
const timeReplies = replies.filter((r): r is Extract<Reply, { kind: "time" }> => r.kind === "time");
if (timeReplies.length > 0) {
  const timeRows: TimeRow[] = timeReplies.map((r) => ({ id: decks[r.deck]!.id, arm: r.arm, fork: r.fork, frozen: r.frozen, product: r.product }));
  for (const line of formatTimeTable(timeTable(timeRows, trials))) console.log(line);
}
console.log(`wall ${Math.round(wall)} ms on ${workers} workers; ${against === undefined ? "PORT: no comparison" : !ok ? "PORT: DIFFERENT" : shrunk ? "SAME (subset)" : "PORT: SAME"}`);
process.exit(ok ? 0 : 1);
