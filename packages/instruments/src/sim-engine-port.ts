/** FREE (Mongo read-only). THE G-PORT OF THE ENGINE FORK (rebuild E1, #1997; spec section 4 row E1, section 5). OWN-71 + PRE-206 (and S-FIX), both arms as `sim/entry.ts` runs them: T15, 2,000 trials, the entry's seed, every counter at "perGame". For each the sha256 of the canonical full
 *  result of (a) today's `simulate` with `castPlainSpells`, `xAsOne` and `discardToSeven` on and (b) the fork, in the same process. Prints equal / DIFFER per deck and exits 1 on any difference.
 *
 *  Then the speed table (spec section 5): ms per T15 game, median / p90 / max over the deck-arms of S-FIX, OWN-71 and PRE-206, for `fork` (the equality arm: run streams, ledger pay), `on` (today's options-on `simulate`), `frozen` (every option off, the control) and `product`, the path the product runs (the entry's `simulateCanonical`: pool pay, per-game streams), same process, histograms; and the PRE-206 sweep's time.
 *
 *  Usage: npx tsx packages/instruments/src/sim-engine-port.ts [--skip <name>]... [--only <deck id substring>] [--trials N] [--workers N] [--no-time] [--no-equal]
 *  `--skip` leaves a deck out by id substring (Eldrazi Incursion's hold-up arm takes ~1,052 s: `--skip Eldrazi`, run it alone with `--only Eldrazi`). `--only`, `--trials` and `--skip` shrink the run and are printed; the gate is the default. Per-deck times under `--workers` share the machine. */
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
import type { DeckCard } from "@edh-seer/matcher/types";
import { calibrationDecks, preconDecks } from "./frozen-snapshot-decks.js";
import { ARMS, PORT_TRIALS, formatTimeTable, portDeck, provenanceLine, sFix, summarisePort, timeTable, type EqualResult, type PortDeck, type TimeRow } from "./sim-engine-port-core.js";
import type { Item, Reply } from "./sim-engine-port-worker.js";

const { values } = parseArgs({ options: { trials: { type: "string" }, only: { type: "string" }, skip: { type: "string", multiple: true }, workers: { type: "string" }, "no-time": { type: "boolean" }, "no-equal": { type: "boolean" } }, strict: true });
const trials = values.trials ? Number(values.trials) : PORT_TRIALS;
const workers = values.workers ? Number(values.workers) : 4;
const skip = values.skip ?? [];

const commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], { encoding: "utf8" }).trim();
console.log(`sim-engine-port: DERIVE_VERSION ${DERIVE_VERSION}; commit ${commit}`);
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
if (values.only === undefined) decks.push(portDeck(sFix(JSON.parse(readFileSync("packages/matcher/src/fixtures/goldfish-cards.json", "utf8")) as DeckCard[])));
for (const d of all) if (!skipped.includes(d.id)) decks.push(await load(d.id, d.decklist, d.commanders));
await store.close();
if (decks.length === 0) { console.error("no deck matched --only"); process.exit(2); }
const shrunk = trials !== PORT_TRIALS || values.only !== undefined || skipped.length > 0;
console.log(`port: ${decks.length} decks resolved (${decks.filter((d) => d.id.startsWith("calibration/")).length} OWN, ${decks.filter((d) => d.id.startsWith("precon/")).length} PRE${decks[0]!.id === "S-FIX" ? ", S-FIX" : ""}); trials ${trials}; workers ${workers}${shrunk ? "  (NOT the gate's full run)" : ""}${skipped.length > 0 ? `; skipped ${skipped.length}` : ""}`);

const kinds = [...(values["no-equal"] ? [] : ["equal" as const]), ...(values["no-time"] ? [] : ["time" as const])];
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
const equalReplies = replies.filter((r): r is Extract<Reply, { kind: "equal" }> => r.kind === "equal");
if (equalReplies.length > 0) {
  const results: EqualResult[] = decks.map((d, i) => {
    const arms = equalReplies.filter((r) => r.deck === i).map((r) => r.result);
    return { id: d.id, equal: arms.every((a) => a.on === a.fork), arms };
  });
  const s = summarisePort(results, skipped.length > 8 ? [`${skipped.length} decks (--skip ${skip.join(", ")})`] : skipped);
  for (const line of s.lines) console.log(line);
  ok = s.ok;
}
const timeReplies = replies.filter((r): r is Extract<Reply, { kind: "time" }> => r.kind === "time");
if (timeReplies.length > 0) {
  const rows: TimeRow[] = timeReplies.map((r) => ({ id: decks[r.deck]!.id, arm: r.arm, fork: r.fork, on: r.on, frozen: r.frozen, product: r.product }));
  for (const line of formatTimeTable(timeTable(rows, trials))) console.log(line);
}
console.log(`wall ${Math.round(wall)} ms on ${workers} workers; ${ok ? "PORT: EQUAL" : "PORT: DIFFERENT"}`);
process.exit(ok ? 0 : 1);
