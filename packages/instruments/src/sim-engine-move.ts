/** FREE (Mongo read-only). THE G-MOVE INSTRUMENT OF THE MANA POOL (rebuild E2, #2001; spec section 5, game-level attribution, zero tolerance). OWN-71 + PRE-206 + S-FIX, both policy arms (greedy, hold-up 2), T10, 2,000 games, the entry's seed, per-game streams. Every game runs twice, PAIRED:
 *  OLD = `pay: "ledger"`, NEW = `pay: "pool"` (CR 106.4), both with the E2 trace, NEW also with the commit counter. A game MOVED when any per-game record the entry reads differs (mana, cards available, do-nothing codes, held-mana-up, lands-in-hand, never-castable, the hand at every turn).
 *  GATE (exit 1 on fail), item 1 by PROVEN PAYMENTS (Amendment 5; `sim-engine-move-core.ts` header): closure, every differing check proven by a plan the independent replay accepts plus the "no" side, offPhase 0, identity (sha256 of the full NEW result with the trace on and off, plan-on verdict equals plan-off, `memoCheck` clean), and the real-board sample against the explicit-tap reference.
 *  Each deck-arm runs OLD traced, NEW traced, NEW bare and NEW under `memoCheck` (about 2x the cost of the unchecked pair); `--no-memo-check` skips the last and the run says NOT THE GATE.
 *  Reports: per deck x arm the moved share, the flagged shares by kind and the commit counter's share and mean; the headline cells OLD vs NEW with mean plain casts by T10 and the castable-turn share, by deck class; `--json FILE` writes every row; the speed table (NEW, OLD, frozen `simulate`, the product call).
 *
 *  `--mode commit` (E4b task 9): OLD = product pool, hindsight taps; NEW = committed taps; per deck-arm the moved games, the prereg cap (`--caps`), the moved games holding no flagged check, and the headline cells against the prereg directions (`--json`, `--md`). `--mode commit-time`: hindsight vs committed per-game cost. (Every arm with the ledger, hindsight taps, the E2 trace or a commit counter uses no activated ability, `actsPlayed` in `legacy.ts`, so a paired pass compares like with like; the two speed tables time a plain committed call, which does use them.) `--mode commit-count`: the stricter commit counter.
 *
 *
 *  `--mode held` (H1, #1993): OLD = the product's hold-up arm at numeric `holdUp: 2`, NEW = `holdUp: "held"`, both pay "pool" with committed taps, 277 decks, per game; greedy is the control. Gates: greedy OLD = NEW, every moved hold-up game attributed (a turn at or before its first difference whose reserve is not exactly [[any,any]]), no-held-instant decks NEW digest = greedy digest; direction of mean plain casts by deck class (reported, a miss is listed and not an exit). `--json`, `--md`, `--no-time` (skips the speed table on a fixed sample of decks). Exit 1 on a gate miss, after the files are written.
 *
 *  `--mode cast-trigger` (L1, #1993): OLD = `castTriggerMana` off, NEW = on, both arms (greedy, held) through the product call, per game. Gates: decks with no in-scope card identical; every moved game of an in-scope deck has a cast-trigger firing (the engine's `castTriggerTrace`) at or before its first differing turn; direction (mean plain casts by T10 never falls by more than 2 se, reported); speed (`--no-time` skips it: flag off vs on on a fixed sample plus every in-scope deck). `--json`, `--md`.
 *
 *  `--mode scaling` (L2, #1993): OLD = `scalingLiteral` off, NEW = on (cast-trigger mana on in both), both arms (greedy, held) through the product call, per game. Gates: decks holding no literally read scaling source identical per game (G1); every moved game of an in-scope deck has, at or before its first differing turn, a payment TAPPED a read scaling source with units other than the old value (strict), or such a source stood on the battlefield with no traced use (helper only), or was in hand or the command zone (loose; the three counts reported apart) (G2); direction is EITHER (a fall of more than 2 se is reported by name, no gate); speed as cast-trigger (`--no-time` skips it). `--json`, `--md`.
 *
 *  `--mode amounts --prereg FILE --port LOG --dry-pass JSON` (#1993): the option `countedAmounts`, off and on, each greedy and hold-up through the product call's own options, paired by game. It asks R1 to R5c of the frozen rules (`sim-engine-move-amounts-core.ts`; the checks of a game: `sim-engine-move-amounts-run.ts`); exit 1 when one fails, and with no figure written when it is R1, R2 or R3. `LOG` is what `sim-engine-port.ts --no-time --against <the bank of main>` printed on this commit (R6), `JSON` what `--dry --json` wrote on it: a PASS of all decks and games. `--json` holds every row, `--md` the tables. NOTHING IS COMPARED (exit 2) without the frozen rules, by their sha256, without that log and that pass, nor in any run but the whole registered one (`--only`, `--skip`, `--trials`, a dirty tree). R7 (speed) is asked by other tools.
 *  `--parts DIR` keeps each deck's result as it is done (`sim-engine-move-parts.ts`), and the same command again goes on with the decks that are not there; one verdict is given when all are. `--join` plays nothing and gives it from the parts alone. REFUSED (exit 2): a part of another commit, code, size or rules, a deck twice, a deck that is not of the run, and with `--join` a deck that is missing. Nothing but deck names and times is said before the verdict.
 *  `--mode amounts --dry` plays the same games with no rules and works no figure out: the touched cards, how often each check was asked, the faults and whether every moved game is explained, never a figure of one arm against the other nor how many games moved. It may be run on any decks and any number of games.
 *
 *  Usage: npx tsx packages/instruments/src/sim-engine-move.ts [--only <deck id substring>]... [--skip <substring>]... [--trials N] [--workers N] [--json FILE] [--no-time] [--no-memo-check]
 *  `--only` (repeatable; an `--only` run leaves S-FIX out unless it is named), `--skip`, `--trials` shrink the run and are printed. */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { cannotWrite, writeEach } from "./sim-engine-move-output.js";
import { createHash } from "node:crypto";
import { build } from "esbuild";
import { parseArgs } from "node:util";
import { setFlagsFromString } from "node:v8";
import { performance } from "node:perf_hooks";
import { connect, loadConfig, mongoLookup, parseDecklistSections } from "@edh-seer/data";
import { parseCommanderBox } from "@edh-seer/data/sections";
import { createPool } from "@edh-seer/data/parallel";
import type { Precon } from "@edh-seer/data/precons";
import { createTagsLookup, DERIVE_VERSION } from "@edh-seer/tagger";
import { buildDeckCards } from "@edh-seer/matcher/deck-cards";
import { resolveDeck } from "@edh-seer/matcher/orchestrate";
import { manaOutput, playableLines, tapBonusOf } from "@edh-seer/matcher/goldfish";
import { readCastTriggers, readScaling, upkeepManaPersists } from "@edh-seer/matcher/sim-engine-legacy";
import type { DeckCard } from "@edh-seer/matcher/types";
import { calibrationDecks, preconDecks } from "./frozen-snapshot-decks.js";
import { ARMS, PORT_TRIALS, portDeck, provenanceLine, sFix, type PortDeck } from "./sim-engine-port-core.js";
import { commitRowOf, evaluateMove, evaluateTaps, evaluateTimings, tapsMarkdown, timingsMarkdown, type TapsRow, type TimingsRow, summariseCommit, type CommitRow, formatClasses, formatRows, speedLines, type MoveRow, type SpeedRow, evaluateCastTrigger, castMarkdown, evaluateScaling, scalingMarkdown, type ScaleRow, castSpeedLines, type CastRow, type CastSpeedRow, evaluateHeld, heldMarkdown, heldSpeedLines, type HeldRow, type HeldSpeedRow } from "./sim-engine-move-core.js";
import { dryProblem, portProblem, REGISTERED, refusal, reportOf, shortOf, type AmountsDeck } from "./sim-engine-move-amounts-core.js";
import { cardsOf, dropParts, filesOf, readParts, type Stamp, whole } from "./sim-engine-move-parts.js";
import type { Item, Reply } from "./sim-engine-move-worker.js";

const { values } = parseArgs({ options: { trials: { type: "string" }, only: { type: "string", multiple: true }, skip: { type: "string", multiple: true }, workers: { type: "string" }, json: { type: "string" }, "no-time": { type: "boolean" }, "allow-dirty": { type: "boolean" }, "no-memo-check": { type: "boolean" }, mode: { type: "string" }, old: { type: "string" }, fork: { type: "boolean" }, "fork-per-game": { type: "boolean" }, bank: { type: "string" }, "default-taps": { type: "boolean" }, against: { type: "string" }, caps: { type: "string" }, md: { type: "string" }, "e2-json": { type: "string" }, "verify-digest": { type: "boolean" }, prereg: { type: "string" }, port: { type: "string" }, "dry-pass": { type: "string" }, dry: { type: "boolean" }, parts: { type: "string" }, join: { type: "boolean" } }, strict: true });
if (values.parts !== undefined && values.mode !== "amounts" || values.join === true && values.parts === undefined) { console.error("--parts DIR is for --mode amounts, and --join reads the parts of --parts DIR"); process.exit(2); }
const trials = values.trials ? Number(values.trials) : PORT_TRIALS;
const workers = values.workers ? Number(values.workers) : 4;
const skip = values.skip ?? [], only = values.only ?? [];

const commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], { encoding: "utf8" }).trim();
console.log(`sim-engine-move: DERIVE_VERSION ${DERIVE_VERSION}; commit ${commit}`);
const describe = execFileSync("git", ["describe", "--always", "--dirty"], { encoding: "utf8" }).trim();
const sha = (f: string): string => createHash("sha256").update(readFileSync(f)).digest("hex");
console.log(provenanceLine(describe, sha("packages/matcher/src/sim/engine/legacy.ts")));
console.log(`sim/pay-pool.ts sha256 ${sha("packages/matcher/src/sim/pay-pool.ts")}; sim/pay-replay.ts sha256 ${sha("packages/matcher/src/sim/pay-replay.ts")}; sim/pay-reference-board.ts sha256 ${sha("packages/matcher/src/sim/pay-reference-board.ts")}`);
// EVERY MODULE THE SIM READS (`precon-sim-cache.mts`'s own method: esbuild's import graph from sim/entry.ts and sim/held-answers.ts), and the instrument's three files, in one hash.
const graph = await build({ entryPoints: ["packages/matcher/src/sim/entry.ts", "packages/matcher/src/sim/held-answers.ts"], bundle: true, write: false, outdir: "out", metafile: true, platform: "node", format: "esm", logLevel: "silent", absWorkingDir: process.cwd() });
const inputs = Object.keys(graph.metafile.inputs).sort();
const graphHash = createHash("sha256");
for (const f of [...inputs, "packages/matcher/src/sim/pay-reference-board.ts", "packages/instruments/src/sim-engine-move.ts", "packages/instruments/src/sim-engine-move-core.ts", "packages/instruments/src/sim-engine-move-worker.ts", "packages/instruments/src/sim-engine-move-amounts-core.ts", "packages/instruments/src/sim-engine-move-amounts-run.ts", "packages/instruments/src/sim-engine-move-output.ts", "packages/instruments/src/sim-engine-move-parts.ts"]) graphHash.update(f).update("\0").update(readFileSync(f)).update("\0");
const codeSha = graphHash.digest("hex");
console.log(`sim import graph: ${inputs.length} modules + the board-level reference and 7 instrument files, sha256 ${codeSha}`);
const dirty = describe.endsWith("-dirty");
if (dirty && !values["allow-dirty"]) { console.log("G-MOVE E2 gate: REFUSED, the working tree is dirty (the hashes above are not a commit). Commit first, or pass --allow-dirty for a smoke (it will say NOT THE GATE)."); process.exit(2); }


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
const picked = (id: string): boolean => only.length === 0 || only.some((s) => id.includes(s));
const all = [...calibrationDecks(), ...preconDecks(precons)].filter((d) => picked(d.id));
const skipped = all.filter((d) => skip.some((s) => d.id.includes(s))).map((d) => d.id);
// The mode that compares is refused before a deck is loaded.
const rules = values.prereg === undefined ? undefined : sha(values.prereg), amountsShort = shortOf({ realDecks: all.length - skipped.length, trials, only, skip, dirty });
const head = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
/** Why R6 does not hold, by the log given. */
const portWhy = values.mode !== "amounts" ? undefined : portProblem(values.port === undefined ? undefined : readFileSync(values.port, "utf8"), { commit: head, legacy: sha("packages/matcher/src/sim/engine/legacy.ts"), derive: DERIVE_VERSION });
if (values.mode === "amounts") {
  const no = refusal(values.dry === true, rules, amountsShort, portWhy, values.dry === true ? undefined : dryProblem(values["dry-pass"] === undefined ? undefined : readFileSync(values["dry-pass"], "utf8"), { commit: head, code: codeSha, derive: DERIVE_VERSION }));
  if (no !== undefined) { console.log(`--mode amounts: REFUSED, ${no}`); process.exit(2); }
  const closed = cannotWrite([values.json, values.md]);
  if (closed.length > 0) { console.log(`--mode amounts: REFUSED, a file asked for can not be written: ${closed.join("; ")}`); process.exit(2); }
} else if (values.dry === true || values.prereg !== undefined || values.port !== undefined || values["dry-pass"] !== undefined) { console.error("--dry, --prereg, --port and --dry-pass are for --mode amounts"); process.exit(2); }
const store = await connect(loadConfig());
const lookup = mongoLookup(store);
const tagsLookup = createTagsLookup(store.db);
const decks: PortDeck[] = [];
if (picked("S-FIX") && !skip.some((s) => "S-FIX".includes(s))) decks.push(portDeck(sFix(JSON.parse(readFileSync("packages/matcher/src/fixtures/goldfish-cards.json", "utf8")) as DeckCard[])));
for (const d of all) if (!skipped.includes(d.id)) decks.push(await load(d.id, d.decklist, d.commanders));
await store.close();
if (decks.length === 0) { console.error("no deck matched --only"); process.exit(2); }
const shrunk = trials !== PORT_TRIALS || only.length > 0 || skipped.length > 0;
console.log(`move: ${decks.length} decks resolved (${decks.filter((d) => d.id.startsWith("calibration/")).length} OWN, ${decks.filter((d) => d.id.startsWith("precon/")).length} PRE${decks.some((d) => d.id === "S-FIX") ? ", S-FIX" : ""}); trials ${trials}; workers ${workers}${shrunk ? "  (NOT the gate's full run)" : ""}${skipped.length > 0 ? `; skipped ${skipped.length}` : ""}`);

// Deck classes, read off the card list: a source making two or more units (or a tap bonus), and a card whose mana is added at upkeep or the end step.
const offLine = (l: { source: string; trigger?: { event?: string } | null }): boolean => l.source === "trigger" && (l.trigger?.event === "upkeep" || l.trigger?.event === "end-step");
// A line whose card prints "Until end of turn, you don't lose this mana as steps and phases end" is kept by the pool arm (it pays the main phase) and is not in the class.
const classOf = (d: PortDeck): { multi: boolean; off: boolean } => {
  const cards = [...d.commanders, ...d.library];
  return { multi: cards.some((dc) => tapBonusOf(dc) !== undefined || manaOutput(dc, d.library).amount >= 2), off: cards.some((dc) => !upkeepManaPersists(dc.card.oracleText) && playableLines(dc, d.library, true).some((l) => offLine(l as never))) };
};

// The slow decks first, so they do not start last.
// `--mode commit-count` (E4b task 7): the stricter commit counter over every deck-arm on the product path; writes `--json`, compares with `--e2-json` (the E2 gate's rows), exits 1 only on a commitReverse or a digest difference (a deck-arm below E2 is reported, not failed).
if (values.mode === "commit-count") {
  const order0 = decks.map((_, i) => i).sort((a, b) => Number(decks[b]!.id.includes("Eldrazi")) - Number(decks[a]!.id.includes("Eldrazi")) || a - b);
  const items0: Item[] = order0.flatMap((deck) => ARMS.map((_a, arm): Item => ({ deck, arm: arm as 0 | 1, kind: "commit", trials, ...(values["verify-digest"] ? { verify: true } : {}) })));
  setFlagsFromString("--max-old-space-size=2560");
  const pool0 = createPool<Item, Reply>(new URL("./sim-engine-move-worker.ts", import.meta.url), { workers });
  const w0 = performance.now();
  let rep0: Reply[];
  try { await pool0.broadcast(decks); rep0 = await pool0.map(items0); } finally { await pool0.close(); }
  const crows: CommitRow[] = [];
  const digestOf = (x: Extract<Reply, { kind: "commit" }>): { digestEqual?: boolean } => (x.digestEqual === undefined ? {} : { digestEqual: x.digestEqual });
  for (let d = 0; d < decks.length; d++) for (let a = 0; a < ARMS.length; a++) {
    const r = rep0.find((x): x is Extract<Reply, { kind: "commit" }> => x.kind === "commit" && x.deck === d && x.arm === a)!;
    crows.push(commitRowOf(decks[d]!.id, ARMS[a]!.name, { ...r, ...digestOf(r) }));
  }
  const e2rows = values["e2-json"] === undefined ? undefined : (JSON.parse(readFileSync(values["e2-json"], "utf8")) as { rows: { deck: string; arm: string; summary: { commitGames: number } }[] }).rows;
  const sum = summariseCommit(crows, e2rows === undefined ? undefined : new Map(e2rows.map((r) => [`${r.deck}|${r.arm}`, r.summary.commitGames])));
  const pc = (x: number): string => `${(100 * x).toFixed(2)}%`;
  console.log(`commit-count: ${sum.deckArms} deck-arms, ${sum.games} games; flagged ${sum.flaggedGames} (${pc(sum.overallShare)}); median ${pc(sum.median)}, max ${pc(sum.max)}; over 12%: ${sum.over12}, over 4%: ${sum.over4}; commitReverse ${sum.reverseTotal}`);
  console.log("top 10 deck-arms by flagged share:");
  for (const r of sum.top10) console.log(`  ${r.deck.padEnd(46)} ${r.arm.padEnd(7)} ${pc(r.flaggedShare)}  (${r.flaggedGames}/${r.games}; cap ${pc(r.cap)}; differing checks ${r.commitDifferingChecks} of ${r.checks})`);
  console.log(e2rows === undefined ? "no --e2-json: E2 comparison skipped" : `deck-arms with FEWER flagged games than E2's commit counter: ${sum.belowE2.length} (report only: E2's shadow over-refuses, from greedy unit colouring and from counting the hold-up on the board before the cast permanents enter; it is not a lower bound)${sum.belowE2.slice(0, 20).map((x) => `\n  ${x.deck} ${x.arm}: now ${x.now}, E2 ${x.e2}`).join("")}`);
  if (values.json) writeFileSync(values.json, JSON.stringify({ derive: DERIVE_VERSION, describe, trials, rows: crows, summary: sum }, null, 1));
  console.log(`wall ${Math.round(performance.now() - w0)} ms on ${workers} workers; worker time ${(rep0.reduce((n, r) => n + (r.kind === "commit" ? r.ms : 0), 0) / 1000).toFixed(1)} s`);
  const unequal = sum.digestMismatches;
  if (values["verify-digest"]) console.log(`digest with the counter on equals the digest with it off: ${unequal === 0 ? "YES, all deck-arms" : `NO, ${unequal} deck-arm(s)`}`);
  process.exit(sum.reverseTotal === 0 && unequal === 0 ? 0 : 1);
}
// `--mode commit` (E4b task 9): OLD = product pool with hindsight taps, NEW = the same with committed taps, game by game, against the pre-registered caps (`--caps` the commit-count JSON, `rows[].cap`). Writes `--json` and `--md`; exit 1 on any failing deck-arm or direction violation.
if (values.mode === "commit") {
  if (values.caps === undefined) { console.error("--mode commit needs --caps <e4b-commit-count.json>"); process.exit(2); }
  const caps = new Map((JSON.parse(readFileSync(values.caps, "utf8")) as { rows: { deck: string; arm: string; cap: number }[] }).rows.map((r) => [`${r.deck}|${r.arm}`, r.cap]));
  const orderT = decks.map((_, i) => i).sort((a, b) => Number(decks[b]!.id.includes("Eldrazi")) - Number(decks[a]!.id.includes("Eldrazi")) || a - b);
  const itemsT: Item[] = orderT.flatMap((deck) => ARMS.map((_a, arm): Item => ({ deck, arm: arm as 0 | 1, kind: "taps", trials })));
  setFlagsFromString("--max-old-space-size=2560");
  const poolT = createPool<Item, Reply>(new URL("./sim-engine-move-worker.ts", import.meta.url), { workers });
  const wT = performance.now();
  let repT: Reply[];
  try { await poolT.broadcast(decks); repT = await poolT.map(itemsT); } finally { await poolT.close(); }
  const trows: TapsRow[] = [];
  for (let d = 0; d < decks.length; d++) for (let a = 0; a < ARMS.length; a++) {
    const r = repT.find((x): x is Extract<Reply, { kind: "taps" }> => x.kind === "taps" && x.deck === d && x.arm === a)!;
    const id = decks[d]!.id, arm = ARMS[a]!.name;
    trows.push({ deck: id, arm, games: r.games, moved: r.moved, movedShare: r.games === 0 ? 0 : r.moved / r.games, flaggedGames: r.flaggedGames, movedUnflagged: r.movedUnflagged, firstUnflagged: r.firstUnflagged, cap: caps.get(`${id}|${arm}`) ?? null, cellsOld: r.cellsOld, cellsNew: r.cellsNew, extrasOld: r.extrasOld, extrasNew: r.extrasNew, oldMs: r.oldMs, newMs: r.newMs });
  }
  const vT = evaluateTaps(trows);
  const md = tapsMarkdown(vT, commit);
  for (const line of md) console.log(line);
  if (values.json) writeFileSync(values.json, JSON.stringify({ derive: DERIVE_VERSION, describe, trials, caps: values.caps, rows: trows, verdict: { pass: vT.pass, deckArms: vT.deckArms, passing: vT.passing, failing: vT.failing.map((r) => `${r.deck}|${r.arm}`), movedTotal: vT.movedTotal, games: vT.games, movedUnflaggedTotal: vT.movedUnflaggedTotal, overall: vT.overall, violations: vT.violations } }, null, 1));
  if (values.md) writeFileSync(values.md, `${md.join("\n")}\n`);
  console.log(`wall ${Math.round(performance.now() - wT)} ms on ${workers} workers; ${vT.pass ? "PASS" : "FAIL"}${shrunk ? " (NOT the full run)" : ""}`);
  process.exit(vT.pass ? 0 : 1);
}
// `--mode timings-dump` (run on the OLD commit) and `--mode timings --old FILE` (run on the NEW one): E4b task 11, the literal timings. The dump holds, per deck-arm, a short hash of every game's whole record and the headline cells; `timings` runs the same on this commit, compares game by game and counts the moved games that hold no fixer, landfall or tap-bonus permanent (`E2Game.timingCards`). Writes `--json` and `--md`; exit 1 if any moved game holds none.
// It runs with the E2 trace, which plays no activated ability (`actsPlayed`, `legacy.ts`): a change that touches only those reports 0 moved games here.
if (values.mode === "timings-dump" || values.mode === "timings") {
  const orderM = decks.map((_, i) => i).sort((a, b) => Number(decks[b]!.id.includes("Eldrazi")) - Number(decks[a]!.id.includes("Eldrazi")) || a - b);
  const itemsM: Item[] = orderM.flatMap((deck) => ARMS.map((_a, arm): Item => ({ deck, arm: arm as 0 | 1, kind: "timings", trials, ...(values.fork ? { fork: true, ...(values["fork-per-game"] ? { forkPerGame: true } : {}) } : {}) })));
  setFlagsFromString("--max-old-space-size=2560");
  const poolM = createPool<Item, Reply>(new URL("./sim-engine-move-worker.ts", import.meta.url), { workers });
  const wM = performance.now();
  let repM: Reply[];
  try { await poolM.broadcast(decks); repM = await poolM.map(itemsM); } finally { await poolM.close(); }
  const got = new Map<string, Extract<Reply, { kind: "timings" }>>();
  for (const r of repM) if (r.kind === "timings") got.set(`${decks[r.deck]!.id}|${ARMS[r.arm]!.name}`, r);
  if (values.mode === "timings-dump") {
    const rowsD = [...got].map(([k, r]) => ({ key: k, hashes: r.hashes, cells: r.cells, extras: r.extras }));
    writeFileSync(values.json ?? "timings-dump.json", JSON.stringify({ commit, describe, trials, fork: values.fork === true, rows: rowsD }));
    console.log(`dumped ${rowsD.length} deck-arms to ${values.json ?? "timings-dump.json"}`);
    process.exit(0);
  }
  if (values.old === undefined) { console.error("--mode timings needs --old <dump from the old commit>"); process.exit(2); }
  const dump = JSON.parse(readFileSync(values.old, "utf8")) as { commit: string; trials: number; rows: { key: string; hashes: string[]; cells: TimingsRow["cellsOld"]; extras: TimingsRow["extrasOld"] }[] };
  if (((dump as { fork?: boolean }).fork ?? false) !== (values.fork === true)) { console.error("the dump and this run differ in --fork"); process.exit(2); }
  if (dump.trials !== trials) { console.error(`the dump has ${dump.trials} trials, this run ${trials}`); process.exit(2); }
  const oldBy = new Map(dump.rows.map((r) => [r.key, r]));
  const trowsT: TimingsRow[] = [];
  for (const [k, r] of got) {
    const o = oldBy.get(k);
    if (o === undefined) { console.error(`${k} is not in the dump`); process.exit(2); }
    const [deckId, armName] = k.split("|") as [string, string];
    let moved = 0, noCard = 0, withCard = 0;
    const first: number[] = [];
    for (let g = 0; g < trials; g++) {
      if (r.timing[g]! > 0) withCard++;
      if (o.hashes[g] !== r.hashes[g]) { moved++; if (r.timing[g] === 0) { noCard++; if (first.length < 5) first.push(g); } }
    }
    trowsT.push({ deck: deckId, arm: armName, games: trials, moved, movedShare: trials === 0 ? 0 : moved / trials, movedNoTimingCard: noCard, firstNoTimingCard: first, gamesWithTimingCard: withCard, cellsOld: o.cells, cellsNew: r.cells, extrasOld: o.extras, extrasNew: r.extras });
  }
  const vT = evaluateTimings(trowsT);
  const mdT = timingsMarkdown(vT, dump.commit.slice(0, 8), commit);
  if (values.fork) mdT[0] = `${mdT[0]} (THE FORK: pay "ledger", streams "run")`;
  for (const line of mdT) console.log(line);
  if (values.json) writeFileSync(values.json, JSON.stringify({ derive: DERIVE_VERSION, describe, trials, oldCommit: dump.commit, rows: trowsT, verdict: vT }, null, 1));
  if (values.md) writeFileSync(values.md, `${mdT.join("\n")}\n`);
  console.log(`wall ${Math.round(performance.now() - wM)} ms on ${workers} workers`);
  process.exit(vT.movedNoTimingCard === 0 ? 0 : 1);
}
// `--mode commit-digest [--bank FILE | --against FILE]`: the sha256 of every deck-arm's full result under taps "committed" (no trace). Bank them on one commit, compare on another: a speed change that keeps every verdict leaves them all equal. Exit 1 on a difference.
if (values.mode === "commit-digest") {
  const itemsD: Item[] = decks.flatMap((_, deck) => ARMS.map((_a, arm): Item => ({ deck, arm: arm as 0 | 1, kind: "taps-digest", trials, ...(values["default-taps"] ? { defaultTaps: true } : {}) })));
  setFlagsFromString("--max-old-space-size=2560");
  const poolD = createPool<Item, Reply>(new URL("./sim-engine-move-worker.ts", import.meta.url), { workers });
  let repD: Reply[];
  try { await poolD.broadcast(decks); repD = await poolD.map(itemsD); } finally { await poolD.close(); }
  const got: Record<string, string> = {};
  for (const r of repD) if (r.kind === "taps-digest") got[`${decks[r.deck]!.id}|${ARMS[r.arm]!.name}`] = r.sha256;
  if (values.bank) { writeFileSync(values.bank, JSON.stringify({ commit, describe, trials, digests: got }, null, 1)); console.log(`banked ${Object.keys(got).length} committed digests to ${values.bank}`); }
  let diff = 0, missing = 0;
  if (values.against) {
    const bank = (JSON.parse(readFileSync(values.against, "utf8")) as { commit: string; trials: number; digests: Record<string, string> });
    if (bank.trials !== trials) { console.log(`bank has ${bank.trials} trials, this run ${trials}`); process.exit(1); }
    for (const [k, h] of Object.entries(got)) { const b = bank.digests[k]; if (b === undefined) missing++; else if (b !== h) { diff++; if (diff <= 10) console.log(`DIFFERENT ${k}`); } }
    console.log(`committed digests against the bank of ${bank.commit}: same ${Object.keys(got).length - diff - missing}, differing ${diff}, not in the bank ${missing}`);
  }
  process.exit(diff === 0 && missing === 0 ? 0 : 1);
}
// `--mode held` (H1, #1993): see the header. Writes `--json` and `--md` first, then exits 1 on a gate miss.
if (values.mode === "held") {
  const hdecks = decks.map((d, i) => ({ d, i })).filter((x) => x.d.id !== "S-FIX").map((x) => x.i);
  const orderH = hdecks.sort((a, b) => Number(decks[b]!.id.includes("Eldrazi")) - Number(decks[a]!.id.includes("Eldrazi")) || a - b);
  // THE SPEED SAMPLE: every k-th deck of the id-sorted list, at most 8, so the same decks are timed on every run.
  const sorted = [...orderH].sort((a, b) => (decks[a]!.id < decks[b]!.id ? -1 : 1));
  const stride = Math.max(1, Math.ceil(sorted.length / 8));
  const sample = values["no-time"] ? [] : sorted.filter((_, k) => k % stride === 0);
  const itemsH: Item[] = [...orderH.map((deck): Item => ({ deck, arm: 0, kind: "held", trials })), ...sample.map((deck): Item => ({ deck, arm: 0, kind: "held-time", trials }))];
  setFlagsFromString("--max-old-space-size=2560");
  const poolH = createPool<Item, Reply>(new URL("./sim-engine-move-worker.ts", import.meta.url), { workers });
  const wH = performance.now();
  let repH: Reply[];
  try { await poolH.broadcast(decks); repH = await poolH.map(itemsH); } finally { await poolH.close(); }
  const hrows: HeldRow[] = [];
  for (const d of [...orderH].sort((a, b) => a - b)) {
    const r = repH.find((x): x is Extract<Reply, { kind: "held" }> => x.kind === "held" && x.deck === d)!;
    hrows.push({ deck: decks[d]!.id, ...r.row });
  }
  const vH = evaluateHeld(hrows);
  const speedH: HeldSpeedRow[] = repH.filter((r): r is Extract<Reply, { kind: "held-time" }> => r.kind === "held-time").map((r) => ({ id: decks[r.deck]!.id, pair: r.pair, frozenPair: r.frozenPair, held: r.held, hold2: r.hold2 })).sort((a, b) => (a.id < b.id ? -1 : 1));
  const pcH = (x: number): string => `${(100 * x).toFixed(2)}%`;
  console.log(`${"deck".padEnd(46)} cls  cheap  moved    unattr  attributed(empty/cheaper/dearer/cb-cheaper/cb-2/cb-dearer)  casts OLD -> NEW   diff (se)          under-reserved`);
  for (const r of hrows) console.log(`${r.deck.padEnd(46)} ${r.cls.padEnd(4)} ${String(r.cheapest ?? "-").padEnd(5)} ${pcH(r.movedShare).padStart(7)} ${String(r.unattributed).padStart(7)}  ${[r.attributed.empty, r.attributed.cheaper, r.attributed.dearer, r.attributed["colour-bound-cheaper"], r.attributed["colour-bound-2"], r.attributed["colour-bound-dearer"]].join("/").padEnd(36)} ${r.castsOld.toFixed(3)} -> ${r.castsNew.toFixed(3)}  ${(r.castDiff >= 0 ? "+" : "") + r.castDiff.toFixed(4)} (${r.castSe.toFixed(4)})  ${pcH(r.underShare)}`);
  console.log("by class (mean plain casts by T10, hold-up arm, NEW - OLD):");
  for (const c of vH.byClass) console.log(`  class ${c.cls.padEnd(4)} ${String(c.decks).padStart(3)} decks  mean diff ${(c.meanDiff >= 0 ? "+" : "") + c.meanDiff.toFixed(4)}  misses ${c.misses}`);
  for (const line of vH.lines) console.log(line);
  const speedLinesH = speedH.length > 0 ? heldSpeedLines(speedH, trials) : [];
  for (const line of speedLinesH) console.log(line);
  const mdH = heldMarkdown(vH, commit, hrows);
  if (speedLinesH.length > 0) mdH.push("", "## Speed", "", "```", ...speedLinesH, "```");
  if (values.json) writeFileSync(values.json, JSON.stringify({ derive: DERIVE_VERSION, describe, trials, rows: hrows, speed: speedH, verdict: { pass: vH.pass, strict: vH.strict, gates: vH.gates, directionMisses: vH.directionMisses, byClass: vH.byClass } }, null, 1));
  if (values.md) writeFileSync(values.md, `${mdH.join("\n")}\n`);
  console.log(`wall ${Math.round(performance.now() - wH)} ms on ${workers} workers; ${vH.pass ? "PASS" : "MISS"}${shrunk ? " (NOT the full run)" : ""}`);
  process.exit(vH.pass ? 0 : 1);
}
// `--mode cast-trigger` (L1, #1993): see the header. Writes `--json` and `--md` first, then exits 1 on a gate miss.
if (values.mode === "cast-trigger") {
  const cdecks = decks.map((d, i) => ({ d, i })).filter((x) => x.d.id !== "S-FIX").map((x) => x.i);
  const orderC = cdecks.sort((a, b) => Number(decks[b]!.id.includes("Eldrazi")) - Number(decks[a]!.id.includes("Eldrazi")) || a - b);
  // THE SPEED SAMPLE: every k-th deck of the id-sorted list, at most 8, plus the decks that hold an in-scope card (read from the cards), so the same decks are timed on every run.
  const sortedC = [...orderC].sort((a, b) => (decks[a]!.id < decks[b]!.id ? -1 : 1));
  const strideC = Math.max(1, Math.ceil(sortedC.length / 8));
  const scopeC = (i: number): boolean => [...decks[i]!.commanders, ...decks[i]!.library].some((dc) => readCastTriggers(dc).defs.length > 0);
  const sampleC = values["no-time"] ? [] : sortedC.filter((i, k) => k % strideC === 0 || scopeC(i));
  const itemsCT: Item[] = [...orderC.map((deck): Item => ({ deck, arm: 0, kind: "cast-trigger", trials })), ...sampleC.map((deck): Item => ({ deck, arm: 0, kind: "cast-trigger-time", trials }))];
  setFlagsFromString("--max-old-space-size=2560");
  const poolCT = createPool<Item, Reply>(new URL("./sim-engine-move-worker.ts", import.meta.url), { workers });
  const wCT = performance.now();
  let repCT: Reply[];
  try { await poolCT.broadcast(decks); repCT = await poolCT.map(itemsCT); } finally { await poolCT.close(); }
  const crowsCT: CastRow[] = [];
  for (const d of [...orderC].sort((a, b) => a - b)) {
    const r = repCT.find((x): x is Extract<Reply, { kind: "cast-trigger" }> => x.kind === "cast-trigger" && x.deck === d)!;
    for (const row of r.rows) crowsCT.push({ deck: decks[d]!.id, ...row });
  }
  const vCT = evaluateCastTrigger(crowsCT);
  const pcCT = (x: number): string => `${(100 * x).toFixed(2)}%`;
  console.log(`${"deck".padEnd(46)} arm    scope  moved     fired    unattr  casts OLD -> NEW   diff (se)`);
  for (const r of crowsCT.filter((x) => x.inScope || x.moved > 0)) console.log(`${r.deck.padEnd(46)} ${r.arm.padEnd(6)} ${r.inScope ? "in " : "out"}   ${pcCT(r.moved / r.games).padStart(7)} ${String(r.fired).padStart(8)} ${String(r.unattributed).padStart(7)}  ${r.castsOld.toFixed(3)} -> ${r.castsNew.toFixed(3)}  ${(r.castDiff >= 0 ? "+" : "") + r.castDiff.toFixed(4)} (${r.castSe.toFixed(4)})`);
  for (const line of vCT.lines) console.log(line);
  const speedCT: CastSpeedRow[] = repCT.filter((r): r is Extract<Reply, { kind: "cast-trigger-time" }> => r.kind === "cast-trigger-time").map((r) => ({ id: decks[r.deck]!.id, off: r.off, on: r.on, inScope: scopeC(r.deck) })).sort((a, b) => (a.id < b.id ? -1 : 1));
  const speedLinesCT = speedCT.length > 0 ? castSpeedLines(speedCT, trials) : [];
  for (const line of speedLinesCT) console.log(line);
  const mdCT = castMarkdown(vCT, commit, crowsCT);
  if (speedLinesCT.length > 0) mdCT.push("", "## Speed", "", "```", ...speedLinesCT, "```");
  if (values.json) writeFileSync(values.json, JSON.stringify({ derive: DERIVE_VERSION, describe, trials, rows: crowsCT, speed: speedCT, verdict: { pass: vCT.pass, gates: vCT.gates, directionMisses: vCT.directionMisses } }, null, 1));
  if (values.md) writeFileSync(values.md, `${mdCT.join("\n")}\n`);
  console.log(`wall ${Math.round(performance.now() - wCT)} ms on ${workers} workers; ${vCT.pass ? "PASS" : "MISS"}${shrunk ? " (NOT the full run)" : ""}`);
  process.exit(vCT.pass ? 0 : 1);
}
// `--mode scaling` (L2, #1993): see the header. Writes `--json` and `--md` first, then exits 1 on a gate miss.
if (values.mode === "scaling") {
  const sdecks = decks.map((d, i) => ({ d, i })).filter((x) => x.d.id !== "S-FIX").map((x) => x.i);
  const orderS = sdecks.sort((a, b) => Number(decks[b]!.id.includes("Eldrazi")) - Number(decks[a]!.id.includes("Eldrazi")) || a - b);
  const sortedS = [...orderS].sort((a, b) => (decks[a]!.id < decks[b]!.id ? -1 : 1));
  const strideS = Math.max(1, Math.ceil(sortedS.length / 8));
  const scopeS = (i: number): boolean => [...decks[i]!.commanders, ...decks[i]!.library].some((dc) => readScaling(dc, decks[i]!.library).def !== undefined);
  const sampleS = values["no-time"] ? [] : sortedS.filter((i, k) => k % strideS === 0 || scopeS(i));
  const itemsS: Item[] = [...orderS.map((deck): Item => ({ deck, arm: 0, kind: "scaling", trials })), ...sampleS.map((deck): Item => ({ deck, arm: 0, kind: "scaling-time", trials }))];
  setFlagsFromString("--max-old-space-size=2560");
  const poolS = createPool<Item, Reply>(new URL("./sim-engine-move-worker.ts", import.meta.url), { workers });
  const wS = performance.now();
  let repS: Reply[];
  try { await poolS.broadcast(decks); repS = await poolS.map(itemsS); } finally { await poolS.close(); }
  const rowsS: ScaleRow[] = [];
  for (const d of [...orderS].sort((a, b) => a - b)) {
    const r = repS.find((x): x is Extract<Reply, { kind: "scaling" }> => x.kind === "scaling" && x.deck === d)!;
    for (const row of r.rows) rowsS.push({ deck: decks[d]!.id, ...row });
  }
  const vS = evaluateScaling(rowsS);
  const pcS = (x: number): string => `${(100 * x).toFixed(2)}%`;
  console.log(`${"deck".padEnd(46)} arm    scope  moved     paid  strict helper loose unattr  casts OLD -> NEW   diff (se)`);
  for (const r of rowsS.filter((x) => x.inScope || x.moved > 0)) console.log(`${r.deck.padEnd(46)} ${r.arm.padEnd(6)} ${r.inScope ? "in " : "out"}   ${pcS(r.moved / r.games).padStart(7)} ${String(r.paid).padStart(8)} ${String(r.strict).padStart(6)} ${String(r.helperOnly).padStart(6)} ${String(r.loose).padStart(5)} ${String(r.unattributed).padStart(6)}  ${r.castsOld.toFixed(3)} -> ${r.castsNew.toFixed(3)}  ${(r.castDiff >= 0 ? "+" : "") + r.castDiff.toFixed(4)} (${r.castSe.toFixed(4)})`);
  for (const line of vS.lines) console.log(line);
  const speedS: CastSpeedRow[] = repS.filter((r): r is Extract<Reply, { kind: "scaling-time" }> => r.kind === "scaling-time").map((r) => ({ id: decks[r.deck]!.id, off: r.off, on: r.on, inScope: scopeS(r.deck) })).sort((a, b) => (a.id < b.id ? -1 : 1));
  const speedLinesS = speedS.length > 0 ? castSpeedLines(speedS, trials) : [];
  for (const line of speedLinesS) console.log(line);
  const mdS = scalingMarkdown(vS, commit, rowsS);
  if (speedLinesS.length > 0) mdS.push("", "## Speed", "", "```", ...speedLinesS, "```");
  if (values.json) writeFileSync(values.json, JSON.stringify({ derive: DERIVE_VERSION, describe, trials, rows: rowsS, speed: speedS, verdict: { pass: vS.pass, gates: vS.gates, falls: vS.falls } }, null, 1));
  if (values.md) writeFileSync(values.md, `${mdS.join("\n")}\n`);
  console.log(`wall ${Math.round(performance.now() - wS)} ms on ${workers} workers; ${vS.pass ? "PASS" : "MISS"}${shrunk ? " (NOT the full run)" : ""}`);
  process.exit(vS.pass ? 0 : 1);
}
if (values.mode === "amounts") {
  const real = decks.map((_, i) => i).filter((i) => decks[i]!.id !== "S-FIX"), chosen = real.length > 0 ? real : decks.map((_, i) => i), dry = values.dry === true;
  const heavy = (i: number): number => Number(/Eldrazi|EnduringEnchantments/.test(decks[i]!.id));
  // THE PARTS: what is there already is asked for first (another run's part, or one deck twice, joins nothing), and only the decks that are not are played.
  const dirX = values.parts, stampX: Stamp = { commit: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(), code: codeSha, derive: DERIVE_VERSION, trials, measure: !dry, rules: rules ?? "" }, wantX = new Map(chosen.map((i) => [decks[i]!.id, cardsOf(decks[i]!)]));
  const partsX = () => readParts<AmountsDeck>(filesOf(dirX!), wantX, stampX), had = dirX === undefined ? undefined : partsX();
  const no = had === undefined ? undefined : had.problems.length > 0 || values.join === true ? whole(had) : undefined;
  if (no !== undefined) { console.log(`--mode amounts: REFUSED, the parts of ${dirX} make no verdict: ${no}`); process.exit(2); }
  const still = had === undefined ? chosen : chosen.filter((i) => !had.rows.has(decks[i]!.id));
  if (had !== undefined) console.log(`parts: ${had.rows.size} of ${chosen.length} decks are there, ${still.length} to play`);
  const itemsX: Item[] = [...still].sort((a, b) => heavy(b) - heavy(a) || a - b).map((deck): Item => ({ deck, arm: 0, kind: "amounts", trials, measure: !dry, ...(dirX === undefined ? {} : { part: { dir: dirX, stamp: stampX, cards: wantX.get(decks[deck]!.id)! } }) }));
  const wX = performance.now();
  let repX: Reply[] = [];
  if (itemsX.length > 0) {
    setFlagsFromString("--max-old-space-size=2560");
    const poolX = createPool<Item, Reply>(new URL("./sim-engine-move-worker.ts", import.meta.url), { workers });
    try { await poolX.broadcast(decks); repX = await poolX.map(itemsX); } finally { await poolX.close(); }
  }
  let byId = new Map<string, AmountsDeck>(repX.filter((r): r is Extract<Reply, { kind: "amounts" }> => r.kind === "amounts").map(({ kind: _k, ...r }) => [r.deck, r]));
  if (dirX !== undefined) {
    const all = partsX(), why = whole(all);
    if (why !== undefined) { console.log(`--mode amounts: REFUSED, the parts of ${dirX} make no verdict: ${why}`); process.exit(2); }
    byId = all.rows;
  }
  const rowsX: AmountsDeck[] = chosen.map((i) => byId.get(decks[i]!.id)!);
  const { markdown, json, pass } = reportOf({ decks: rowsX, trials, dry, full: real.length === REGISTERED.decks, registered: shortOf({ realDecks: real.length, trials, only, skip, dirty: false }).length === 0, rules, port: portWhy, commit: describe, code: codeSha, derive: DERIVE_VERSION });
  for (const line of markdown) console.log(line);
  if (dirX !== undefined && !dry && "withheld" in json) { dropParts(dirX); console.log(`the parts of ${dirX} are deleted: they hold figures, and the run is not sound`); }
  const lost = writeEach([[values.json, () => JSON.stringify(json, null, 1)], [values.md, () => `${markdown.join("\n")}\n`]]);
  for (const x of lost) console.error(`NOT WRITTEN: ${x}`);
  console.log(`wall ${Math.round(performance.now() - wX)} ms on ${workers} workers; worker time ${(rowsX.reduce((n, r) => n + r.ms, 0) / 1000).toFixed(1)} s; ${pass ? "PASS" : "FAIL"}${dry ? " (a dry run)" : " (of R1 to R6; R7 is not asked here)"}`);
  process.exit(pass && lost.length === 0 ? 0 : 1);
}
// `--mode commit-time`: per-game cost of the product call, hindsight vs committed taps, alternating, over the decks picked (`--only calibration/` = OWN-71, `--only precon/` = PRE-206). Report only.
if (values.mode === "commit-time") {
  const orderC = decks.map((_, i) => i);
  const itemsC: Item[] = orderC.flatMap((deck) => ARMS.map((_a, arm): Item => ({ deck, arm: arm as 0 | 1, kind: "taps-time", trials })));
  setFlagsFromString("--max-old-space-size=2560");
  const poolC = createPool<Item, Reply>(new URL("./sim-engine-move-worker.ts", import.meta.url), { workers });
  let repC: Reply[];
  try { await poolC.broadcast(decks); repC = await poolC.map(itemsC); } finally { await poolC.close(); }
  const tt = repC.filter((r): r is Extract<Reply, { kind: "taps-time" }> => r.kind === "taps-time");
  const hs = tt.reduce((n, r) => n + r.hindsight, 0), cs = tt.reduce((n, r) => n + r.committed, 0), games = tt.length * 2 * trials;
  const ratios = tt.map((r) => r.committed / r.hindsight).sort((a, b) => a - b);
  console.log(`taps time: ${tt.length} deck-arms x ${trials} games x 2 alternating rounds; hindsight ${(hs / games * 1000).toFixed(1)} us/game, committed ${(cs / games * 1000).toFixed(1)} us/game; ratio committed/hindsight ${(cs / hs).toFixed(3)}; per deck-arm ratio median ${ratios[Math.floor(ratios.length / 2)]!.toFixed(3)}, min ${ratios[0]!.toFixed(3)}, max ${ratios[ratios.length - 1]!.toFixed(3)}`);
  process.exit(0);
}
const order = decks.map((_, i) => i).sort((a, b) => Number(decks[b]!.id.includes("Eldrazi")) - Number(decks[a]!.id.includes("Eldrazi")) || a - b);
const kinds = ["game" as const, ...(values["no-time"] ? [] : ["time" as const])];
const items: Item[] = kinds.flatMap((kind) => order.flatMap((deck) => ARMS.map((_a, arm): Item => ({ deck, arm: arm as 0 | 1, kind, trials, ...(values["no-memo-check"] ? { memoCheck: false } : {}) }))));
// THE HEAP CAP (2026-12-08): V8 sizes each worker's heap from the machine, not from the container, and lets garbage build up to it; four workers on the Eldrazi decks (run first) were OOM-killed at 13.6 GB. `resourceLimits` (`heapMb`) did NOT hold it here (a worker capped at 1,024 MB reported 2,085 MB heap used and the full run was killed again at 11.8 GB); the process-wide flag, set before the workers start, does: one Eldrazi precon, 1000 trials, ledger arm with the trace, in a worker: 2,472 MB peak RSS uncapped, 1,299 MB with the flag at 1,024, same time (201 s vs 206 s). 1,536 MB was too little (a worker ran out of heap in the Eldrazi items at 5m48s); 2,560 x 4 workers stays under the container limit the first run was killed at.
setFlagsFromString("--max-old-space-size=2560");
const pool = createPool<Item, Reply>(new URL("./sim-engine-move-worker.ts", import.meta.url), { workers });
const t0 = performance.now();
let replies: Reply[];
try {
  await pool.broadcast(decks);
  replies = await pool.map(items);
} finally { await pool.close(); }
const wall = performance.now() - t0;

const rows: MoveRow[] = [];
for (let d = 0; d < decks.length; d++) for (let a = 0; a < ARMS.length; a++) {
  const r = replies.find((x): x is Extract<Reply, { kind: "game" }> => x.kind === "game" && x.deck === d && x.arm === a)!;
  const c = classOf(decks[d]!);
  rows.push({ deck: decks[d]!.id, arm: ARMS[a]!.name, summary: r.summary, cellsOld: r.cellsOld, cellsNew: r.cellsNew, extrasOld: r.extrasOld, extrasNew: r.extrasNew, hasMultiUnit: c.multi, hasOffPhase: c.off, oldMs: r.oldMs, newMs: r.newMs });
}
for (const line of formatRows(rows)) console.log(line);
console.log("headline cells, OLD (ledger) vs NEW (pool), mean over the decks of each class (casts/game = mean plain spells cast by T10; castable-turn share = priced game-turns with a payable card):");
for (const line of formatClasses(rows)) console.log(line);
const speed: SpeedRow[] = replies.filter((r): r is Extract<Reply, { kind: "time" }> => r.kind === "time").map((r) => ({ id: decks[r.deck]!.id, arm: ARMS[r.arm]!.name, now: r.now, old: r.old, frozen: r.frozen }));
if (speed.length > 0) for (const line of speedLines(speed, trials)) console.log(line);
const v = evaluateMove(rows);
// NOT THE GATE: any run that left decks out, ran fewer games than 2,000, or ran on a dirty tree.
const notGate = [...(only.length > 0 ? [`--only ${only.join(",")}`] : []), ...(skip.length > 0 ? [`--skip ${skip.join(",")}`] : []), ...(trials < PORT_TRIALS ? [`${trials} trials < ${PORT_TRIALS}`] : []), ...(dirty ? ["dirty tree"] : []), ...(values["no-memo-check"] ? ["memoCheck not run"] : [])];
for (const line of v.lines) console.log(notGate.length > 0 && line.startsWith("G-MOVE E2 gate") ? `NOT THE GATE (${notGate.join("; ")}): the items would ${v.pass ? "PASS" : "FAIL"}` : line);
if (values.json) writeFileSync(values.json, JSON.stringify({ derive: DERIVE_VERSION, describe, trials, rows, speed, verdict: v }, null, 1));
const gameRows = replies.filter((r): r is Extract<Reply, { kind: "game" }> => r.kind === "game");
console.log(`replay time ${rows.reduce((n, r) => n + r.summary.replayMs, 0).toFixed(0)} ms over ${rows.reduce((n, r) => n + r.summary.replays, 0)} plans; reference sample ${rows.reduce((n, r) => n + r.summary.ref.ms, 0).toFixed(0)} ms; OLD+NEW traced runs ${(gameRows.reduce((n, r) => n + r.oldMs + r.newMs, 0) / 1000).toFixed(1)} s of worker time`);
console.log(`wall ${Math.round(wall)} ms on ${workers} workers`);
process.exit(v.pass ? 0 : 1);
