/** THE G-MOVE INSTRUMENT'S PURE HALF (sim event-engine unit E2, #2001; spec section 5 "G-move", game-level attribution, zero tolerance; item 1 as amended by Amendment 5: PROVEN PAYMENTS). No Mongo, no Node import.
 *
 *  Two arms run PAIRED on the same per-game streams and seeds: OLD = `pay: "ledger"`, NEW = `pay: "pool"`, both with the E2 trace (`LegacyOptions.e2Trace`), NEW also with the commit counter. A game MOVED when its fingerprint differs: the per-game record of every counter the entry
 *  reads (mana, cards available, do-nothing codes, held-mana-up, lands-in-hand, never-castable) and the hand at every turn. ITEM 1, per game, zero tolerance:
 *    (a) CLOSURE: a moved game holds at least one DIFFERING CHECK: a check on which the NEW arm's answer differs from the OLD arm's answer on the OLD arm's boards (`E2Game.differing`).
 *    (b) every differing check, in any game of either arm, is PROVEN, or it is unexplained (`E2Game.unexplained`, must be 0): a float (the pool's plan replays as legal in `pay-replay.ts`, which shares no code with the checker, and carries mana between payments; one phase per payment says no), a holdFloat or a keeperHeld (a plan that replays as legal on the board that has the mana, a no on the board without it).
 *    (c) `offPhase` games: 0. (d) INSTRUMENT IDENTITY: the sha256 of the full NEW result (`simResultJson`) is equal with the trace on and off, for every deck-arm; the verdict with the plan output on equals the verdict with it off on every traced check (`planMismatch`, 0); `memoCheck` is clean (trace off).
 *    (e) is the CI's (`pay-replay.test.ts`, `pay-fuzz.test.ts`). (f) REAL-BOARD "NO" SAMPLE: up to 40 distinct agreeing checks on multi-unit boards per deck-arm go to the explicit-tap reference (`pay-reference-board.ts`) with a time limit; decided mismatches are gated at 0, undecided ones counted and reported. */
import { quantile, setOf } from "./sim-engine-port-core.js";
import type { Cell } from "./sim-redraw-compare-core.js";

/** The E2 events of one game (`E2Game` less the trial). */
export interface E2Flag { differing: number; float: number; holdFloat: number; keeperHeld: number; unexplained: number; ledgerOnly: number; offPhase: boolean; planMismatch: number; replays: number; replayMs: number; commitRefused: number; keeperDropped: number; plainTurns: number[]; fastTurns: number[]; castableTurns: number[]; where?: string }

/** A game's per-game record: named columns, each an array over the priced turns (a column of one entry is per game). Compared element by element, in column order. */
export type GameRecord = Record<string, readonly (number | string)[]>;
export interface Moved { /** 1-indexed turn; 0 for a per-game column. */ turn: number; check: string }

/** The first (column, turn) at which two records differ, or undefined when they are equal. Turns are searched first, then the per-game columns, so the earliest turn is reported. */
export function compareRecords(a: GameRecord, b: GameRecord): Moved | undefined {
  const names = [...new Set([...Object.keys(a), ...Object.keys(b)])];
  const len = (r: GameRecord, n: string): number => r[n]?.length ?? 0;
  const turns = Math.max(0, ...names.map((n) => Math.max(len(a, n), len(b, n))));
  for (let t = 0; t < turns; t++) {
    for (const n of names) {
      if (Math.max(len(a, n), len(b, n)) === 1 && turns > 1) continue;
      if (a[n]?.[t] !== b[n]?.[t]) return { turn: t + 1, check: n };
    }
  }
  for (const n of names) if (Math.max(len(a, n), len(b, n)) === 1 && a[n]?.[0] !== b[n]?.[0]) return { turn: 0, check: n };
  return undefined;
}

/** The real-board "no" sample of one deck-arm (item f): checks sent to the explicit-tap reference, how many it decided, the decided ones that disagree with the pool (gated at 0), and the undecided (time limit or too many sources; reported, not gated). */
export interface RefSample { sampled: number; decided: number; mismatches: number; undecided: number; yes: number; no: number; ms: number; first?: string }
/** What each deck-arm's identity runs found (item d): did the NEW result's sha256 differ with the trace on and off, did `memoCheck` throw (its message), and did it differ from the trace-off result. */
export interface Identity { hashDiffers: boolean; memoError?: string; memoRan: boolean }

export interface GameOutcome { game: number; flag: E2Flag; moved?: Moved }
export interface Unexplained { game: number; turn: number; check: string; where?: string }
export interface ArmSummary {
  games: number; moved: number;
  /** Games with a differing check; with a proven float / holdFloat / keeperHeld; with an offPhase card. */
  differingGames: number; floatGames: number; holdFloatGames: number; keeperGames: number; offPhase: number;
  /** The checks proven, by kind, in the NEW arm's trace (the checks, not the games). */
  floatChecks: number; holdFloatChecks: number; keeperChecks: number; differingChecks: number;
  /** (a) Moved games with no differing check (must be 0). */
  movedUnclosed: number;
  /** (b) Differing checks nothing proves, over both arms' traces (must be 0). */
  unexplainedEvents: number;
  /** (d) Traced checks whose verdict moved with the plan output on; deck-arms (0 or 1) whose result hash moved with the trace; deck-arms whose memoCheck threw. */
  planMismatch: number; hashDiff: number; memoFail: number; memoRan: number;
  /** Plans replayed, and the time spent replaying them, over both arms. */
  replays: number; replayMs: number;
  keeperDropped: number;
  commitGames: number; commitSum: number;
  ref: RefSample;
  /** The first unclosed moved games, and the first unexplained event described. */
  firstMoved: Unexplained[]; firstEvent?: string; memoMessage?: string;
}

export const noRef = (): RefSample => ({ sampled: 0, decided: 0, mismatches: 0, undecided: 0, yes: 0, no: 0, ms: 0 });
export function summariseArm(outs: readonly GameOutcome[], keep = 10, identity: Identity = { hashDiffers: false, memoRan: false }, ref: RefSample = noRef()): ArmSummary {
  const s: ArmSummary = { games: outs.length, moved: 0, differingGames: 0, floatGames: 0, holdFloatGames: 0, keeperGames: 0, offPhase: 0, floatChecks: 0, holdFloatChecks: 0, keeperChecks: 0, differingChecks: 0, movedUnclosed: 0, unexplainedEvents: 0, planMismatch: 0, hashDiff: identity.hashDiffers ? 1 : 0, memoFail: identity.memoError !== undefined ? 1 : 0, memoRan: identity.memoRan ? 1 : 0, replays: 0, replayMs: 0, keeperDropped: 0, commitGames: 0, commitSum: 0, ref, firstMoved: [] };
  if (identity.memoError !== undefined) s.memoMessage = identity.memoError;
  for (const o of outs) {
    const f = o.flag;
    if (f.differing > 0) s.differingGames++;
    if (f.float > 0) s.floatGames++;
    if (f.holdFloat > 0) s.holdFloatGames++;
    if (f.keeperHeld > 0) s.keeperGames++;
    if (f.offPhase) s.offPhase++;
    s.floatChecks += f.float; s.holdFloatChecks += f.holdFloat; s.keeperChecks += f.keeperHeld; s.differingChecks += f.differing;
    s.unexplainedEvents += f.unexplained;
    s.planMismatch += f.planMismatch; s.replays += f.replays; s.replayMs += f.replayMs;
    s.keeperDropped += f.keeperDropped;
    if (f.unexplained > 0 && s.firstEvent === undefined) s.firstEvent = f.where ?? `game ${o.game}: ${f.unexplained} unexplained`;
    if (f.commitRefused > 0) { s.commitGames++; s.commitSum += f.commitRefused; }
    if (o.moved === undefined) continue;
    s.moved++;
    if (f.differing === 0) {
      s.movedUnclosed++;
      if (s.firstMoved.length < keep) s.firstMoved.push({ game: o.game, turn: o.moved.turn, check: o.moved.check, ...(f.where !== undefined ? { where: f.where } : {}) });
    }
  }
  return s;
}

/** The headline extras beside the 8 cells: mean plain spells cast per game by the last turn (from the cast histogram), and the share of priced game-turns with something payable (`doNothingPayable`). */
export interface Extras { castsPerGame: number; castableTurnShare: number }
export function extrasOf(plainCastLast: readonly number[], doNothingPayable: readonly (readonly number[])[]): Extras {
  const games = plainCastLast.reduce((a, b) => a + b, 0);
  const casts = plainCastLast.reduce((a, n, k) => a + k * n, 0);
  let on = 0, all = 0;
  for (const row of doNothingPayable) for (const v of row) { on += v; all++; }
  return { castsPerGame: games === 0 ? 0 : casts / games, castableTurnShare: all === 0 ? 0 : on / all };
}

export interface MoveRow {
  deck: string; arm: string; summary: ArmSummary;
  cellsOld: Cell[]; cellsNew: Cell[]; extrasOld: Extras; extrasNew: Extras;
  /** Read off the deck list: it holds a source making two or more units (or a tap bonus), and a card whose mana is added at upkeep or the end step WITHOUT the clause that keeps it past the step (the pool arm drops that line; a persisting card is read as before). */
  hasMultiUnit: boolean; hasOffPhase: boolean;
  oldMs: number; newMs: number;
}

export interface GateItem { id: number; name: string; pass: boolean; detail: string[] }
export interface MoveVerdict { pass: boolean; movedUnclosed: number; unexplainedEvents: number; items: GateItem[]; lines: string[] }

const rateOf = (c: Cell): number => (c.k !== undefined ? c.k / c.n : c.sum! / c.n);
const meanOf = (xs: readonly number[]): number => (xs.length === 0 ? 0 : xs.reduce((a, b) => a + b, 0) / xs.length);
/** NEW - OLD of the cell `id`, one row. */
const dCell = (r: MoveRow, id: string): number => { const i = r.cellsOld.findIndex((c) => c.id === id); return rateOf(r.cellsNew[i]!) - rateOf(r.cellsOld[i]!); };
const dCasts = (r: MoveRow): number => r.extrasNew.castsPerGame - r.extrasOld.castsPerGame;
/** Item 2's per-deck-arm cap on moved games is 12% (owner 2026-12-09, raised from 10%): the full gate on c5acbe77 moved colorless-spellslinger greedy 10.10% and FacelessMenace_C19 hold-up-2 10.30% (overall 1.15%), the moves being CR 106.4 float proven by replayed plans in decks dense in multi-mana colourless sources. The overall cap stays 4%. */
export const MOVED_DECK_ARM_CAP = 0.12, MOVED_TOTAL_CAP = 0.04, CASTS_FLOOR = -0.01, CASTS_DECK_FALL = 0.05, PROPORTION_CAP = 0.01, CARDS_CAP = 0.05;
const f4 = (x: number): string => (x >= 0 ? "+" : "") + x.toFixed(4);

/** THE GATE, items 1-5 of the pre-registration (issue #2001, "G-move pre-registration for E2"; item 6, the falsifiers and SYN-POOL / SYN-FLOAT, is the unit tests'): each item is printed with its numbers and PASS or FAIL, and the gate passes when every item does. `hasOffPhase` is the class of item 3 and 5: the deck holds an upkeep or end-step mana line WITHOUT the persistence clause (the pool arm drops it); a persisting card is read as before and moves nothing. */
export function evaluateMove(rows: readonly MoveRow[], show = 10): MoveVerdict {
  const arms = [...new Set(rows.map((r) => r.arm))];
  const sum = (f: (a: ArmSummary) => number): number => rows.reduce((n, r) => n + f(r.summary), 0);
  const movedUnclosed = sum((a) => a.movedUnclosed), unexplainedEvents = sum((a) => a.unexplainedEvents), offPhaseGames = sum((a) => a.offPhase);
  const moved = sum((a) => a.moved), games = sum((a) => a.games);
  const hashDiff = sum((a) => a.hashDiff), planMismatch = sum((a) => a.planMismatch), memoFail = sum((a) => a.memoFail), memoRan = sum((a) => a.memoRan);
  const refSum = (f: (x: RefSample) => number): number => rows.reduce((n, r) => n + f(r.summary.ref), 0);
  const items: GateItem[] = [];
  // 1. ATTRIBUTION, zero tolerance, by PROVEN PAYMENTS (Amendment 5).
  const d1: string[] = [`deck-arms ${rows.length}; games ${games}; moved ${moved} (${games === 0 ? 0 : (100 * moved / games).toFixed(2)}%)`,
    `(a) closure: moved games holding no differing check: ${movedUnclosed} (must be 0); games with a differing check ${sum((a) => a.differingGames)} (${sum((a) => a.differingChecks)} checks)`,
    `(b) differing checks proven (NEW arm's trace): float ${sum((a) => a.floatChecks)} (${sum((a) => a.floatGames)} games), holdFloat ${sum((a) => a.holdFloatChecks)} (${sum((a) => a.holdFloatGames)} games), keeperHeld ${sum((a) => a.keeperChecks)} (${sum((a) => a.keeperGames)} games); UNEXPLAINED differing checks over both arms: ${unexplainedEvents} (must be 0)`,
    `(c) offPhase games: ${offPhaseGames} (must be 0)`,
    `(d) identity: deck-arms whose NEW result sha256 differs with the trace on and off: ${hashDiff} (must be 0); traced checks whose verdict moved with the plan output on: ${planMismatch} (must be 0); memoCheck run on ${memoRan} of ${rows.length} deck-arms, failed on ${memoFail} (must be 0)`,
    `(e) the replay's mutation, planted-fault and fuzz tests are the CI's (pay-replay.test.ts, pay-fuzz.test.ts)`,
    `(f) real-board sample: ${refSum((x) => x.sampled)} checks sent to the explicit-tap reference (${refSum((x) => x.yes)} yes, ${refSum((x) => x.no)} no), decided ${refSum((x) => x.decided)}, DECIDED MISMATCHES ${refSum((x) => x.mismatches)} (must be 0), undecided ${refSum((x) => x.undecided)} (reported, not gated)`,
    `replays ${sum((a) => a.replays)} taking ${sum((a) => a.replayMs).toFixed(0)} ms in all; floating sources a mana keeper could not split exactly (left off, counted): ${sum((a) => a.keeperDropped)}`];
  let shown = 0;
  for (const r of rows) for (const m of r.summary.firstMoved) if (shown++ < show) d1.push(`  moved game with no differing check: ${r.deck} [${r.arm}] game ${m.game} turn ${m.turn} check ${m.check}`);
  shown = 0;
  for (const r of rows) if (r.summary.firstEvent !== undefined && shown++ < show) d1.push(`  unexplained: ${r.deck} [${r.arm}] ${r.summary.firstEvent}`);
  shown = 0;
  for (const r of rows) if (r.summary.memoMessage !== undefined && shown++ < show) d1.push(`  memoCheck: ${r.deck} [${r.arm}] ${r.summary.memoMessage}`);
  shown = 0;
  for (const r of rows) if (r.summary.ref.first !== undefined && shown++ < show) d1.push(`  reference mismatch: ${r.deck} [${r.arm}] ${r.summary.ref.first}`);
  items.push({ id: 1, name: "attribution by proven payments (closure; every differing check proven; offPhase 0; identity; real-board sample)", pass: movedUnclosed === 0 && unexplainedEvents === 0 && offPhaseGames === 0 && hashDiff === 0 && planMismatch === 0 && memoFail === 0 && refSum((x) => x.mismatches) === 0, detail: d1 });
  // 2. CAP ON MOVED GAMES.
  const share = (r: MoveRow): number => (r.summary.games === 0 ? 0 : r.summary.moved / r.summary.games);
  const worst = rows.reduce((w, r) => (share(r) > share(w) ? r : w), rows[0]!);
  const over = rows.filter((r) => share(r) > MOVED_DECK_ARM_CAP);
  const total = games === 0 ? 0 : moved / games;
  items.push({ id: 2, name: `cap on moved games (<= ${MOVED_DECK_ARM_CAP * 100}% per deck-arm, <= ${MOVED_TOTAL_CAP * 100}% overall)`, pass: over.length === 0 && total <= MOVED_TOTAL_CAP,
    detail: [`overall ${(100 * total).toFixed(2)}%; worst deck-arm ${worst.deck} [${worst.arm}] ${(100 * share(worst)).toFixed(2)}%; deck-arms over the cap: ${over.length}${over.length > 0 ? ` (${over.slice(0, show).map((r) => `${r.deck} [${r.arm}] ${(100 * share(r)).toFixed(2)}%`).join("; ")})` : ""}`] });
  // 3. DIRECTION, decks with no upkeep or end-step mana (the pool-dropped kind), per arm.
  const noOff = rows.filter((r) => !r.hasOffPhase), off = rows.filter((r) => r.hasOffPhase);
  const d3: string[] = [`decks in the class "no upkeep or end-step mana": ${new Set(noOff.map((r) => r.deck)).size}${noOff.length === 0 ? " (vacuous)" : ""}`];
  let p3 = true;
  for (const a of arms) {
    const rs = noOff.filter((r) => r.arm === a);
    if (rs.length === 0) continue;
    const m = meanOf(rs.map(dCasts)), fell = rs.filter((r) => dCasts(r) < -CASTS_DECK_FALL);
    const ok = m >= CASTS_FLOOR - 1e-9 && fell.length === 0;
    if (!ok) p3 = false;
    d3.push(`  [${a}] mean casts NEW-OLD ${f4(m)} (>= ${CASTS_FLOOR}); deck-arms falling more than ${CASTS_DECK_FALL}: ${fell.length}${fell.length > 0 ? ` (${fell.slice(0, show).map((r) => `${r.deck} ${f4(dCasts(r))}`).join("; ")})` : ""}: ${ok ? "ok" : "FAIL"}`);
  }
  items.push({ id: 3, name: "direction, decks with no upkeep or end-step mana", pass: p3, detail: d3 });
  // 4. MAGNITUDE, every headline cell, per arm, mean over decks.
  const ids = rows[0]?.cellsOld.map((c) => c.id) ?? [];
  const d4: string[] = [];
  let p4 = true;
  for (const a of arms) {
    const rs = rows.filter((r) => r.arm === a);
    for (const id of ids) {
      const m = meanOf(rs.map((r) => dCell(r, id))), cap = id === "mean-cards@T8" ? CARDS_CAP : PROPORTION_CAP, ok = Math.abs(m) <= cap + 1e-9;
      if (!ok) p4 = false;
      d4.push(`  [${a}] ${id.padEnd(20)} mean NEW-OLD ${f4(m)} (|d| <= ${cap}): ${ok ? "ok" : "FAIL"}`);
    }
  }
  items.push({ id: 4, name: "magnitude of every headline cell", pass: p4, detail: d4 });
  // 5. UPKEEP OR END-STEP MANA DECKS: down or equal, no magnitude cap, reported per deck.
  const d5: string[] = [`decks in the class "upkeep or end-step mana without the persistence clause": ${new Set(off.map((r) => r.deck)).size}${off.length === 0 ? " (vacuous)" : ""}`];
  let p5 = true;
  for (const a of arms) {
    const rs = off.filter((r) => r.arm === a);
    if (rs.length === 0) continue;
    const mc = meanOf(rs.map(dCasts)), mm = meanOf(rs.map((r) => dCell(r, "mana>=6@T6"))), ok = mc <= 0 && mm <= 0;
    if (!ok) p5 = false;
    d5.push(`  [${a}] mean casts NEW-OLD ${f4(mc)} (<= 0); P(mana>=6@T6) NEW-OLD ${f4(mm)} (<= 0): ${ok ? "ok" : "FAIL"}`);
    for (const r of rs.slice(0, show * 3)) d5.push(`      ${r.deck}: casts ${f4(dCasts(r))}, P(mana>=6@T6) ${f4(dCell(r, "mana>=6@T6"))}`);
  }
  items.push({ id: 5, name: "direction, decks with upkeep or end-step mana (down or equal)", pass: p5, detail: d5 });
  const lines: string[] = [];
  for (const it of items) { lines.push(`item ${it.id} ${it.pass ? "PASS" : "FAIL"}: ${it.name}`); lines.push(...it.detail.map((d) => `  ${d}`)); }
  const pass = items.every((i) => i.pass);
  lines.push(`G-MOVE E2 gate (items 1-5): ${pass ? "PASS" : "FAIL"}`);
  return { pass, movedUnclosed, unexplainedEvents, items, lines };
}

const pct = (k: number, n: number): string => (n === 0 ? "   -  " : `${(100 * k / n).toFixed(2)}%`.padStart(6));
/** One line per deck-arm: the moved share, the flagged share by kind, and the commit counter's share and mean. */
export function formatRows(rows: readonly MoveRow[]): string[] {
  const out = ["deck-arm moved / games with a proven float, offPhase, holdFloat, keeperHeld / commit counter (share of games >= 1, mean count per game); M = has a >= 2-unit source, U = has upkeep or end-step mana",
    `${"deck".padEnd(46)} ${"arm".padEnd(7)} cls  moved   float  offPh  holdF  keepH  commit  mean/game`];
  for (const r of rows) {
    const s = r.summary;
    out.push(`${r.deck.padEnd(46)} ${r.arm.padEnd(7)} ${(r.hasMultiUnit ? "M" : "-") + (r.hasOffPhase ? "U" : "-")}  ${pct(s.moved, s.games)} ${pct(s.floatGames, s.games)} ${pct(s.offPhase, s.games)} ${pct(s.holdFloatGames, s.games)} ${pct(s.keeperGames, s.games)}  ${pct(s.commitGames, s.games)}  ${(s.games === 0 ? 0 : s.commitSum / s.games).toFixed(4)}`);
  }
  return out;
}

/** Per deck class (a deck "has a >= 2-unit source", "has upkeep or end-step mana", neither), the mean over its deck-arms of the headline cells and extras, OLD then NEW. */
export function formatClasses(rows: readonly MoveRow[]): string[] {
  const classes: [string, (r: MoveRow) => boolean][] = [["has >= 2-unit source", (r) => r.hasMultiUnit], ["has upkeep/end-step mana without the persistence clause", (r) => r.hasOffPhase], ["neither", (r) => !r.hasMultiUnit && !r.hasOffPhase], ["all", () => true]];
  const out: string[] = [];
  for (const arm of [...new Set(rows.map((r) => r.arm))]) for (const [name, pick] of classes) {
    const rs = rows.filter((r) => r.arm === arm && pick(r));
    if (rs.length === 0) { out.push(`[${arm}] ${name} (0 decks): vacuous`); continue; }
    const m = (f: (r: MoveRow) => number): number => rs.reduce((a, r) => a + f(r), 0) / rs.length;
    out.push(`[${arm}] ${name} (${rs.length} decks): moved ${(100 * m((r) => r.summary.moved / r.summary.games)).toFixed(2)}%`);
    const ids = rs[0]!.cellsOld.map((c) => c.id);
    ids.forEach((id, i) => out.push(`    ${id.padEnd(22)} OLD ${m((r) => rateOf(r.cellsOld[i]!)).toFixed(4)}  NEW ${m((r) => rateOf(r.cellsNew[i]!)).toFixed(4)}  d ${(m((r) => rateOf(r.cellsNew[i]!)) - m((r) => rateOf(r.cellsOld[i]!))).toFixed(4)}`));
    out.push(`    ${"casts/game T1-T10".padEnd(22)} OLD ${m((r) => r.extrasOld.castsPerGame).toFixed(4)}  NEW ${m((r) => r.extrasNew.castsPerGame).toFixed(4)}  d ${(m((r) => r.extrasNew.castsPerGame) - m((r) => r.extrasOld.castsPerGame)).toFixed(4)}`);
    out.push(`    ${"castable-turn share".padEnd(22)} OLD ${m((r) => r.extrasOld.castableTurnShare).toFixed(4)}  NEW ${m((r) => r.extrasNew.castableTurnShare).toFixed(4)}  d ${(m((r) => r.extrasNew.castableTurnShare) - m((r) => r.extrasOld.castableTurnShare)).toFixed(4)}`);
  }
  return out;
}

/** The speed table: ms per game (call time / trials) over the deck-arms of each set, NEW (pool), OLD (ledger) and the frozen `simulate`, in the product call; `total` is the set's summed call time. */
export interface SpeedRow { id: string; arm: string; now: number; old: number; frozen: number }
export const SPEED_PATHS = ["now", "old", "frozen"] as const;
export function speedLines(rows: readonly SpeedRow[], trials: number): string[] {
  const sets = [...new Set(rows.map((r) => setOf(r.id)))];
  const f = (x: number): string => x.toFixed(3);
  const out = ["ms per T10 game (call time / trials), over the deck-arms of each set; now = pool, old = ledger; total = the set's summed call time", "set      path    n     median     p90        max        total s"];
  for (const set of sets) for (const path of SPEED_PATHS) {
    const ms = rows.filter((r) => setOf(r.id) === set).map((r) => r[path]);
    const per = ms.map((m) => m / trials);
    out.push(`${set.padEnd(8)} ${path.padEnd(7)} ${String(ms.length).padEnd(5)} ${f(quantile(per, 0.5)).padEnd(10)} ${f(quantile(per, 0.9)).padEnd(10)} ${f(Math.max(...per)).padEnd(10)} ${(ms.reduce((a, b) => a + b, 0) / 1000).toFixed(1)}`);
  }
  return out;
}

/** ONE DECK-ARM OF `--mode commit-count` (E4b task 7): the stricter commit counter's games and flags. `cap` is the deck-arm's flagged share plus one percentage point, the move cap the owner ruled (pre-registered before committed taps are built). */
export interface CommitRow { deck: string; arm: string; games: number; flaggedGames: number; flaggedShare: number; checks: number; commitDifferingChecks: number; commitReverse: number; cap: number; /** With `--verify-digest`: the result with the counter on is byte for byte the result with it off; null when not asked. */ digestEqual: boolean | null }
export const commitRowOf = (deck: string, arm: string, r: { games: number; flaggedGames: number; checks: number; commitDifferingChecks: number; commitReverse: number; digestEqual?: boolean }): CommitRow => {
  const flaggedShare = r.games === 0 ? 0 : r.flaggedGames / r.games;
  return { deck, arm, games: r.games, flaggedGames: r.flaggedGames, flaggedShare, checks: r.checks, commitDifferingChecks: r.commitDifferingChecks, commitReverse: r.commitReverse, cap: flaggedShare + 0.01, digestEqual: r.digestEqual ?? null };
};
export interface CommitSummary { deckArms: number; games: number; flaggedGames: number; overallShare: number; median: number; max: number; over12: number; over4: number; reverseTotal: number; digestMismatches: number; top10: CommitRow[]; /** Deck-arms whose flagged games are FEWER than E2's commit counter's. REPORT ONLY: E2's shadow over-refuses (it colours units greedily, a W/R land tapped for {R} before {W}; and on hold-up arms it counts the hold-up on the board before the cast permanents enter), so it is not a lower bound on this counter. */ belowE2: { deck: string; arm: string; now: number; e2: number }[] }
/** `e2` maps "deck|arm" to the E2 gate's `summary.commitGames` for it (games in which E2's counter refused a payment). */
export function summariseCommit(rows: readonly CommitRow[], e2?: ReadonlyMap<string, number>): CommitSummary {
  const shares = rows.map((r) => r.flaggedShare).sort((a, b) => a - b);
  const mid = shares.length === 0 ? 0 : shares.length % 2 === 1 ? shares[(shares.length - 1) / 2]! : (shares[shares.length / 2 - 1]! + shares[shares.length / 2]!) / 2;
  const games = rows.reduce((n, r) => n + r.games, 0), flagged = rows.reduce((n, r) => n + r.flaggedGames, 0);
  const belowE2 = e2 === undefined ? [] : rows.flatMap((r) => { const base = e2.get(`${r.deck}|${r.arm}`); return base !== undefined && r.flaggedGames < base ? [{ deck: r.deck, arm: r.arm, now: r.flaggedGames, e2: base }] : []; });
  return {
    deckArms: rows.length, games, flaggedGames: flagged, overallShare: games === 0 ? 0 : flagged / games, median: mid, max: shares.length === 0 ? 0 : shares[shares.length - 1]!,
    over12: rows.filter((r) => r.flaggedShare > 0.12).length, over4: rows.filter((r) => r.flaggedShare > 0.04).length, reverseTotal: rows.reduce((n, r) => n + r.commitReverse, 0), digestMismatches: rows.filter((r) => r.digestEqual === false).length,
    top10: rows.slice().sort((a, b) => b.flaggedShare - a.flaggedShare || (a.deck < b.deck ? -1 : 1)).slice(0, 10), belowE2,
  };
}

// --- `--mode commit` (E4b task 9): OLD = the product pool with hindsight taps, NEW = the same with committed taps (`taps: "committed"`), game by game, against the pre-registered caps (`e4b-prereg.md`).
/** A moved game that held no flagged check (the OLD run, `commitChecks` on, same game): committed taps changed a game in which no check of the stricter counter differed. Must not exist. */
export interface TapsUnflagged { game: number; turn: number; check: string }
export interface TapsRow {
  deck: string; arm: string; games: number; moved: number; movedShare: number; flaggedGames: number; movedUnflagged: number; firstUnflagged: TapsUnflagged[];
  /** The prereg cap for this deck-arm (`e4b-commit-count.json` `rows[].cap`); null when the JSON has no such row (a failure). */
  cap: number | null; cellsOld: Cell[]; cellsNew: Cell[]; extrasOld: Extras; extrasNew: Extras; oldMs: number; newMs: number;
}
/** The prereg directions, `+` the value may not rise (casts: by more than 0.01), `-` may not fall; the rest are "either" and are reported only. */
export const TAPS_DIRECTIONS: readonly { id: string; rule: "fall-or-stay" | "rise-or-stay" | "casts" | "either" }[] = [
  { id: "casts/game T1-T10", rule: "casts" }, { id: "mana>=6@T6", rule: "fall-or-stay" },
  { id: "doNothing(a)@T4", rule: "rise-or-stay" }, { id: "doNothing(a)@T8", rule: "rise-or-stay" },
  { id: "mean-cards@T8", rule: "either" }, { id: "doNothing(b)@T4", rule: "either" }, { id: "doNothing(b)@T8", rule: "either" }, { id: "held-mana-up@T8", rule: "either" }, { id: "lands-in-hand>=2@T5", rule: "either" },
];
export interface TapsCell { id: string; rule: string; old: number; now: number; delta: number; ok: boolean }
/** The cells of a set of deck-arms pooled (counts summed, the mean of casts over the deck-arms; every deck-arm has the same games), each against its prereg direction. A proportion is compared on the counts, so a tie is exact. */
export function tapsCells(rows: readonly TapsRow[]): TapsCell[] {
  const out: TapsCell[] = [];
  for (const d of TAPS_DIRECTIONS) {
    let old = 0, now = 0, ko = 0, kn = 0;
    if (d.id.startsWith("casts")) { old = rows.reduce((a, r) => a + r.extrasOld.castsPerGame, 0) / Math.max(1, rows.length); now = rows.reduce((a, r) => a + r.extrasNew.castsPerGame, 0) / Math.max(1, rows.length); }
    else {
      let no = 0, nn = 0, so = 0, sn = 0;
      for (const r of rows) { const co = r.cellsOld.find((c) => c.id === d.id), cn = r.cellsNew.find((c) => c.id === d.id); if (co === undefined || cn === undefined) continue; if (co.k !== undefined) { ko += co.k; kn += cn.k!; } no += co.n; nn += cn.n; so += co.k ?? co.sum!; sn += cn.k ?? cn.sum!; }
      old = no === 0 ? 0 : so / no; now = nn === 0 ? 0 : sn / nn;
    }
    const delta = now - old;
    const ok = d.rule === "casts" ? delta <= 0.01 : d.rule === "fall-or-stay" ? (kn <= ko) : d.rule === "rise-or-stay" ? (kn >= ko) : true;
    out.push({ id: d.id, rule: d.rule, old, now, delta, ok });
  }
  return out;
}
export const tapsRowPass = (r: TapsRow): boolean => r.cap !== null && r.movedShare <= r.cap && r.movedUnflagged === 0;
export interface TapsVerdict { pass: boolean; deckArms: number; passing: number; failing: TapsRow[]; movedTotal: number; games: number; movedUnflaggedTotal: number; overall: TapsCell[]; violations: { deck: string; arm: string; cell: TapsCell }[]; worst: TapsRow[] }
export function evaluateTaps(rows: readonly TapsRow[], show = 15): TapsVerdict {
  const failing = rows.filter((r) => !tapsRowPass(r));
  const overall = tapsCells(rows);
  const violations = [...rows.flatMap((r) => tapsCells([r]).filter((c) => !c.ok).map((cell) => ({ deck: r.deck, arm: r.arm, cell }))), ...overall.filter((c) => !c.ok).map((cell) => ({ deck: "ALL", arm: "-", cell }))];
  return {
    pass: failing.length === 0 && violations.length === 0, deckArms: rows.length, passing: rows.length - failing.length, failing, movedTotal: rows.reduce((n, r) => n + r.moved, 0), games: rows.reduce((n, r) => n + r.games, 0),
    movedUnflaggedTotal: rows.reduce((n, r) => n + r.movedUnflagged, 0), overall, violations, worst: rows.slice().sort((a, b) => b.movedShare - a.movedShare || (a.deck < b.deck ? -1 : 1)).slice(0, show),
  };
}
const p2 = (x: number): string => `${(100 * x).toFixed(2)}%`;
/** The move table, markdown: the overall rows, the pass and fail counts, the largest movedShare against the cap, every failure and direction violation. */
export function tapsMarkdown(v: TapsVerdict, commit: string): string[] {
  const out = [`# E4b taps: committed vs hindsight (task 9), commit ${commit}`, "", `OLD = product pool, hindsight taps; NEW = product pool, committed taps. Every game paired (same seed, per-game streams).`, "",
    `deck-arms ${v.deckArms}: PASS ${v.passing}, FAIL ${v.failing.length}. Moved games ${v.movedTotal} of ${v.games} (${p2(v.games === 0 ? 0 : v.movedTotal / v.games)}). Moved games with no flagged check: ${v.movedUnflaggedTotal}. Direction violations: ${v.violations.length}.`, "",
    "## Overall (all deck-arms pooled)", "", "| cell | prereg direction | OLD | NEW | delta | ok |", "|---|---|---|---|---|---|",
    ...v.overall.map((c) => `| ${c.id} | ${c.rule} | ${c.old.toFixed(4)} | ${c.now.toFixed(4)} | ${c.delta >= 0 ? "+" : ""}${c.delta.toFixed(4)} | ${c.ok ? "yes" : "NO"} |`), "",
    `## ${v.worst.length} deck-arms with the largest movedShare`, "", "| deck | arm | moved | movedShare | cap | movedUnflagged | pass |", "|---|---|---|---|---|---|---|",
    ...v.worst.map((r) => `| ${r.deck} | ${r.arm} | ${r.moved}/${r.games} | ${p2(r.movedShare)} | ${r.cap === null ? "none" : p2(r.cap)} | ${r.movedUnflagged} | ${tapsRowPass(r) ? "yes" : "NO"} |`), "",
    "## Failing deck-arms", ""];
  if (v.failing.length === 0) out.push("none"); else for (const r of v.failing) out.push(`- ${r.deck} [${r.arm}]: moved ${p2(r.movedShare)} (cap ${r.cap === null ? "none" : p2(r.cap)}), movedUnflagged ${r.movedUnflagged}${r.firstUnflagged.length > 0 ? `, first: ${r.firstUnflagged.map((u) => `game ${u.game} turn ${u.turn} ${u.check}`).join("; ")}` : ""}`);
  out.push("", "## Direction violations", "");
  if (v.violations.length === 0) out.push("none"); else for (const x of v.violations) out.push(`- ${x.deck} [${x.arm}] ${x.cell.id} (${x.cell.rule}): ${x.cell.old.toFixed(4)} -> ${x.cell.now.toFixed(4)}`);
  return out;
}

// --- `--mode timings` (E4b task 11): OLD = the flip commit's games (dumped by `--mode timings-dump`), NEW = the literal timings, game by game.
export interface TimingsRow { deck: string; arm: string; games: number; moved: number; movedShare: number; /** Moved games in which the NEW run put no fixer, landfall or tap-bonus permanent on the battlefield. */ movedNoTimingCard: number; firstNoTimingCard: number[]; /** Games with at least one such permanent. */ gamesWithTimingCard: number; cellsOld: Cell[]; cellsNew: Cell[]; extrasOld: Extras; extrasNew: Extras }
export interface TimingsVerdict { deckArms: number; games: number; moved: number; deckArmsMoved: number; movedNoTimingCard: number; overall: TapsCell[]; worst: TimingsRow[]; noTimingCardRows: TimingsRow[] }
export function evaluateTimings(rows: readonly TimingsRow[], show = 15): TimingsVerdict {
  const asTaps = rows.map((r) => ({ ...r, flaggedGames: 0, movedUnflagged: 0, firstUnflagged: [], cap: null, oldMs: 0, newMs: 0 }) as unknown as TapsRow);
  // The owner's direction for these is "either": the cells are reported, none is a gate.
  const overall = tapsCells(asTaps).map((c) => ({ ...c, rule: "either", ok: true }));
  return {
    deckArms: rows.length, games: rows.reduce((n, r) => n + r.games, 0), moved: rows.reduce((n, r) => n + r.moved, 0), deckArmsMoved: rows.filter((r) => r.moved > 0).length, movedNoTimingCard: rows.reduce((n, r) => n + r.movedNoTimingCard, 0),
    overall, worst: rows.slice().sort((a, b) => b.movedShare - a.movedShare || (a.deck < b.deck ? -1 : 1)).slice(0, show), noTimingCardRows: rows.filter((r) => r.movedNoTimingCard > 0),
  };
}
export function timingsMarkdown(v: TimingsVerdict, oldCommit: string, newCommit: string): string[] {
  const out = [`# E4b literal timings: OLD ${oldCommit} (the flip) vs NEW ${newCommit} (task 11)`, "", "Both with committed taps, paired by game (same seed, per-game streams). A game is moved when any per-game record differs. Owner direction for these cells: \"either\" (no cap).", "",
    `deck-arms ${v.deckArms}; with at least one moved game: ${v.deckArmsMoved}. Moved games ${v.moved} of ${v.games} (${p2(v.games === 0 ? 0 : v.moved / v.games)}). **Moved games in which the NEW run had no fixer, landfall or tap-bonus permanent: ${v.movedNoTimingCard}.**`, "",
    "## Headline cells, all deck-arms pooled", "", "| cell | OLD | NEW | delta |", "|---|---|---|---|",
    ...v.overall.map((c) => `| ${c.id} | ${c.old.toFixed(4)} | ${c.now.toFixed(4)} | ${c.delta >= 0 ? "+" : ""}${c.delta.toFixed(4)} |`), "",
    `## ${v.worst.length} deck-arms with the largest moved share`, "", "| deck | arm | moved | movedShare | games with a timing card |", "|---|---|---|---|---|",
    ...v.worst.map((r) => `| ${r.deck} | ${r.arm} | ${r.moved}/${r.games} | ${p2(r.movedShare)} | ${r.gamesWithTimingCard} |`), "", "## Moved games with no timing card", ""];
  if (v.noTimingCardRows.length === 0) out.push("none"); else for (const r of v.noTimingCardRows) out.push(`- ${r.deck} [${r.arm}]: ${r.movedNoTimingCard} moved game(s) with none${r.firstNoTimingCard.length > 0 ? ` (first: games ${r.firstNoTimingCard.join(", ")})` : ""}`);
  return out;
}

// --- `--mode held` (H1, #1993): OLD = the product's hold-up arm at the numeric `holdUp: 2`, NEW = `holdUp: "held"` (the reserve is the cheapest held instant in hand the untapped board can pay), both on pay "pool" with committed taps, game by game, against `h1-prereg`.
/** The class of a deck: the cheapest printed mana value ({X} at 1) among its held instants (a card whose front face is an Instant and whose name is in answers or protection), or none. A cost of 0 is its own class and reads as 1 (a rise). */
export type HeldClass = "none" | "0" | "1" | "2" | "3+";
export const heldClassOf = (costs: readonly number[]): HeldClass => {
  if (costs.length === 0) return "none";
  const m = Math.min(...costs);
  return m <= 0 ? "0" : m === 1 ? "1" : m === 2 ? "2" : "3+";
};
export type HeldDirection = "rise" | "fall" | "none";
/** The pre-registered direction of the hold-up arm's mean plain casts, NEW against OLD. No held instant: NEW plays greedy's game (a rise; the digest gate is the sharper test). */
export const directionOf = (c: HeldClass): HeldDirection => (c === "3+" ? "fall" : c === "2" ? "none" : "rise");

export type PayPipLike = number | "any";
/** A reserve with a colour pip is colour-bound, split by the generic size of its cheapest member (fewer than 2, exactly 2, more than 2) so the any2 comparison reads through it. */
export const COLOUR_BOUND = ["colour-bound-cheaper", "colour-bound-2", "colour-bound-dearer"] as const;
export type ColourBoundKind = (typeof COLOUR_BOUND)[number];
export type ReserveKind = "any2" | "empty" | "cheaper" | "dearer" | ColourBoundKind;
/** The three colour-bound counts of a record, added: the total the single `colour-bound` kind used to carry. */
export const colourBoundTotal = (r: Readonly<Record<ColourBoundKind, number>>): number => r["colour-bound-cheaper"] + r["colour-bound-2"] + r["colour-bound-dearer"];
/** What a turn's reserve R is, against the OLD arm's "any 2 generic": exactly [[any, any]] is `any2`; a colour pip anywhere is `colour-bound-cheaper` / `colour-bound-2` / `colour-bound-dearer` by the size of its cheapest member; no member is `empty`; else the generic size of the cheapest member decides `cheaper` or `dearer`. */
export function reserveKind(costs: readonly (readonly PayPipLike[])[]): ReserveKind {
  if (costs.length === 0) return "empty";
  const n = Math.min(...costs.map((c) => c.length));
  if (costs.some((c) => c.some((p) => typeof p === "number"))) return n < 2 ? "colour-bound-cheaper" : n > 2 ? "colour-bound-dearer" : "colour-bound-2";
  return n < 2 ? "cheaper" : n > 2 ? "dearer" : "any2";
}
export interface Attribution { kind: Exclude<ReserveKind, "any2">; turn: number }
/** The first turn at or before the first differing turn (1-indexed; 0 = only a per-game column differs, so every turn) whose reserve is not exactly any2. A turn with no trace (undefined) attributes nothing. */
export function attributeMoved(kinds: readonly (ReserveKind | undefined)[], firstTurn: number): Attribution | null {
  const limit = firstTurn === 0 ? kinds.length : Math.min(firstTurn, kinds.length);
  for (let i = 0; i < limit; i++) { const k = kinds[i]; if (k !== undefined && k !== "any2") return { kind: k, turn: i + 1 }; }
  return null;
}
/** STRICT ATTRIBUTION (reported, not gated; added after the gate was frozen because the registered one is nearly vacuous: turn 1 usually holds no instant, so R is empty and `attributeMoved` finds a turn that may have nothing to do with the difference). The kind of R on the first differing turn itself. Turn 0 (only a per-game column differs) has no such turn: it reads the LAST turn whose R is not any2, or "n/a" when none is. A turn with no trace is "untraced". */
export type StrictKind = ReserveKind | "untraced" | "n/a";
export function strictAttribution(kinds: readonly (ReserveKind | undefined)[], firstTurn: number): { kind: StrictKind; turn: number; turn0: boolean } {
  if (firstTurn > 0) return { kind: kinds[firstTurn - 1] ?? "untraced", turn: firstTurn, turn0: false };
  for (let i = kinds.length - 1; i >= 0; i--) { const k = kinds[i]; if (k !== undefined && k !== "any2") return { kind: k, turn: i + 1, turn0: true }; }
  return { kind: "n/a", turn: 0, turn0: true };
}
/** The paired difference NEW - OLD: mean and standard error (sample variance, n - 1). */
export function pairedStats(old: readonly number[], now: readonly number[]): { n: number; mean: number; se: number } {
  const n = Math.min(old.length, now.length);
  if (n === 0) return { n: 0, mean: 0, se: 0 };
  let sum = 0;
  for (let i = 0; i < n; i++) sum += now[i]! - old[i]!;
  const mean = sum / n;
  let ss = 0;
  for (let i = 0; i < n; i++) ss += (now[i]! - old[i]! - mean) ** 2;
  return { n, mean, se: n < 2 ? 0 : Math.sqrt(ss / (n - 1) / n) };
}
/** THE CHANGE WITHIN THE MOVED GAMES, beside the pooled one (#1993, "cards first": a unit that acts on few cards moves the pooled mean little whatever it does to the games it touches). `old` and `now` are one measure per game, paired by the per-game streams; `moved` says which games differ at all (default: the games whose measure differs).
 *  A game not marked moved whose measure differs is an error of the marks, not a figure. The pooled mean is `share` times the mean within. */
export function movedChange(old: readonly number[], now: readonly number[], moved: readonly boolean[] = old.map((x, i) => x !== now[i])): { games: number; moved: number; share: number; pooled: { mean: number; se: number }; within: { mean: number; se: number } } {
  if (old.length !== now.length || old.length !== moved.length) throw new Error(`movedChange: ${old.length} old games, ${now.length} new, ${moved.length} marks`);
  const at = moved.findIndex((m, i) => !m && old[i] !== now[i]);
  if (at >= 0) throw new Error(`movedChange: game ${at} is not marked moved and its measure went ${old[at]} -> ${now[at]}`);
  const pooled = pairedStats(old, now), within = pairedStats(old.filter((_, i) => moved[i]), now.filter((_, i) => moved[i]));
  return { games: old.length, moved: within.n, share: old.length === 0 ? 0 : within.n / old.length, pooled: { mean: pooled.mean, se: pooled.se }, within: { mean: within.mean, se: within.se } };
}
/** A miss is a move against the class direction by more than 2 standard errors; class 2 has no direction and is reported. */
export function directionVerdict(c: HeldClass, mean: number, se: number): "ok" | "MISS" | "reported" {
  const d = directionOf(c);
  if (d === "none") return "reported";
  return d === "rise" ? (mean < 0 && -mean > 2 * se ? "MISS" : "ok") : (mean > 0 && mean > 2 * se ? "MISS" : "ok");
}

export interface HeldRow {
  deck: string; cls: HeldClass; /** The cheapest printed mana value among the held instants; null with none. */ cheapest: number | null; games: number;
  greedyMoved: number; holdMoved: number; attributed: Record<Exclude<ReserveKind, "any2" | "empty"> | "empty", number>; unattributed: number; firstUnattributed: { trial: number; turn: number }[];
  /** STRICT attribution of the moved hold-up games with a first differing turn (turn > 0): the R kind on that turn. `any2` here is the strict-unattributed count; `untraced` is a turn with no trace. */
  strict: Record<ReserveKind | "untraced", number>; firstStrictUnattributed: { trial: number; turn: number }[];
  /** Moved games whose only difference is a per-game column (turn 0): the last turn whose R is not any2, or n/a. Counted apart from `strict`. */
  strictTurn0: Record<Exclude<ReserveKind, "any2"> | "n/a", number>;
  /** The class is none (no held instant in the deck). */ noHeld: boolean; /** No game of the run had a held instant in hand in any main phase (`firstHeldSeen` all 0): the hold-up arm is greedy's whole game. */ neverHeld?: boolean;
  /** sha256 of the per-game records: hold-up NEW equals greedy NEW. */ digestEqualToGreedy: boolean;
  castsOld: number; castsNew: number; castDiff: number; castSe: number; underShare: number; movedShare: number;
  /** Held-instant names the engine's trace showed that the instrument's reading of the deck does not (must be 0: the class is read as the engine reads). */ namesOutsideClass: number; oldMs: number; newMs: number;
}
export interface HeldGate { id: number; name: string; pass: boolean; detail: string }
export interface StrictTotals { byKind: Record<ReserveKind | "untraced", number>; turn0: Record<Exclude<ReserveKind, "any2"> | "n/a", number>; unattributed: number }
export interface HeldVerdict { pass: boolean; strict: StrictTotals; gates: HeldGate[]; directionMisses: { deck: string; cls: HeldClass; diff: number; se: number }[]; lines: string[]; byClass: { cls: HeldClass; decks: number; meanDiff: number; misses: number }[] }
const UNATTRIBUTED_SHOW = 20;
export function evaluateHeld(rows: readonly HeldRow[]): HeldVerdict {
  const sum = (f: (r: HeldRow) => number): number => rows.reduce((n, r) => n + f(r), 0);
  const greedyMoved = sum((r) => r.greedyMoved), unattributed = sum((r) => r.unattributed), moved = sum((r) => r.holdMoved), games = sum((r) => r.games);
  const badDigest = rows.filter((r) => (r.noHeld || r.neverHeld === true) && !r.digestEqualToGreedy);
  const checked = rows.filter((r) => r.noHeld || r.neverHeld === true).length;
  const gates: HeldGate[] = [
    { id: 1, name: "greedy control: OLD = NEW on every deck", pass: greedyMoved === 0, detail: `${greedyMoved} moved greedy game(s) over ${games} games on ${rows.length} decks` },
    { id: 2, name: "attribution: every moved hold-up game holds a turn (at or before its first difference) whose R is not exactly [[any,any]]", pass: unattributed === 0, detail: `moved ${moved} of ${games}; attributed ${moved - unattributed}; UNATTRIBUTED ${unattributed}` },
    { id: 3, name: "no-held-instant decks: NEW hold-up digest = greedy digest", pass: badDigest.length === 0, detail: `${checked} deck(s) checked (class none or no held instant in any game); ${badDigest.length} differ${badDigest.length > 0 ? `: ${badDigest.slice(0, 10).map((r) => r.deck).join("; ")}` : ""}` },
  ];
  const directionMisses = rows.filter((r) => directionVerdict(r.cls, r.castDiff, r.castSe) === "MISS").map((r) => ({ deck: r.deck, cls: r.cls, diff: r.castDiff, se: r.castSe }));
  const classes: HeldClass[] = ["none", "0", "1", "2", "3+"];
  const byClass = classes.map((cls) => { const rs = rows.filter((r) => r.cls === cls); return { cls, decks: rs.length, meanDiff: rs.length === 0 ? 0 : rs.reduce((n, r) => n + r.castDiff, 0) / rs.length, misses: directionMisses.filter((m) => m.cls === cls).length }; });
  const lines: string[] = [];
  for (const g of gates) lines.push(`gate ${g.id} ${g.pass ? "PASS" : "MISS"}: ${g.name}: ${g.detail}`);
  lines.push(`direction ${directionMisses.length === 0 ? "PASS" : "MISS"}: mean plain casts by T10, hold-up arm NEW vs OLD, against the class direction (a miss is a move against it by more than 2 standard errors): ${directionMisses.length} miss(es) of ${rows.length} decks${directionMisses.length > 0 ? `: ${directionMisses.slice(0, 15).map((m) => `${m.deck} [${m.cls}] ${m.diff >= 0 ? "+" : ""}${m.diff.toFixed(4)} (se ${m.se.toFixed(4)})`).join("; ")}` : ""}`);
  const strict: StrictTotals = { byKind: { any2: 0, empty: 0, cheaper: 0, dearer: 0, "colour-bound-cheaper": 0, "colour-bound-2": 0, "colour-bound-dearer": 0, untraced: 0 }, turn0: { empty: 0, cheaper: 0, dearer: 0, "colour-bound-cheaper": 0, "colour-bound-2": 0, "colour-bound-dearer": 0, "n/a": 0 }, unattributed: 0 };
  for (const r of rows) { for (const k of Object.keys(strict.byKind) as (keyof StrictTotals["byKind"])[]) strict.byKind[k] += r.strict[k]; for (const k of Object.keys(strict.turn0) as (keyof StrictTotals["turn0"])[]) strict.turn0[k] += r.strictTurn0[k]; }
  strict.unattributed = strict.byKind.any2;
  const sk = strict.byKind, s0 = strict.turn0;
  lines.push(`STRICT attribution (reported, not gated): R kind on the first differing turn itself: any2 ${sk.any2} / empty ${sk.empty} / cheaper ${sk.cheaper} / dearer ${sk.dearer} / colour-bound ${colourBoundTotal(sk)} (cheaper ${sk["colour-bound-cheaper"]} / 2 ${sk["colour-bound-2"]} / dearer ${sk["colour-bound-dearer"]}) / untraced ${sk.untraced}; STRICT-UNATTRIBUTED (R == any2 on that turn) ${strict.unattributed}`);
  lines.push(`STRICT turn 0 (only a per-game column differs; the last turn whose R is not any2): empty ${s0.empty} / cheaper ${s0.cheaper} / dearer ${s0.dearer} / colour-bound ${colourBoundTotal(s0)} (cheaper ${s0["colour-bound-cheaper"]} / 2 ${s0["colour-bound-2"]} / dearer ${s0["colour-bound-dearer"]}) / n/a ${s0["n/a"]}`);
  let shownS = 0;
  for (const r of rows) for (const u of r.firstStrictUnattributed) if (shownS++ < UNATTRIBUTED_SHOW) lines.push(`  STRICT-UNATTRIBUTED ${r.deck} trial ${u.trial} first turn ${u.turn}`);
  const outside = sum((r) => r.namesOutsideClass);
  lines.push(`class reading ${outside === 0 ? "PASS" : "MISS"}: held-instant names the engine's trace showed that the instrument's class reading lacks: ${outside}`);
  let shown = 0;
  for (const r of rows) for (const u of r.firstUnattributed) if (shown++ < UNATTRIBUTED_SHOW) lines.push(`  UNATTRIBUTED ${r.deck} trial ${u.trial} first turn ${u.turn}`);
  return { pass: gates.every((g) => g.pass), strict, gates, directionMisses, lines, byClass };
}

const pc = (x: number): string => `${(100 * x).toFixed(2)}%`;
const sg = (x: number): string => (x >= 0 ? "+" : "") + x.toFixed(4);
export function heldMarkdown(v: HeldVerdict, commit: string, rows: readonly HeldRow[] = []): string[] {
  const out = [`# H1 move: OLD hold-up 2 vs NEW "held" (commit ${commit})`, "", "OLD = product pool, committed taps, `holdUp: 2`; NEW = the same with `holdUp: \"held\"`; greedy is the control. Paired per game (same seed, per-game streams).", "", "## Gates", "", ...v.gates.map((g) => `- gate ${g.id} ${g.pass ? "PASS" : "MISS"}: ${g.name}: ${g.detail}`), "",
    "## Direction by class (mean plain casts by T10, hold-up arm, NEW - OLD)", "", "| class | decks | mean diff | direction | misses |", "|---|---|---|---|---|", ...v.byClass.map((c) => `| ${c.cls} | ${c.decks} | ${sg(c.meanDiff)} | ${directionOf(c.cls)} | ${c.misses} |`), "",
    "## Strict attribution (reported, not gated)", "", "The R kind on the first differing turn itself (the registered gate accepts any earlier turn at or before it).", "",
    "| any2 (strict-unattributed) | empty | cheaper | dearer | colour-bound (total) | colour-bound-cheaper | colour-bound-2 | colour-bound-dearer | untraced |", "|---|---|---|---|---|---|---|---|---|", `| ${v.strict.byKind.any2} | ${v.strict.byKind.empty} | ${v.strict.byKind.cheaper} | ${v.strict.byKind.dearer} | ${colourBoundTotal(v.strict.byKind)} | ${v.strict.byKind["colour-bound-cheaper"]} | ${v.strict.byKind["colour-bound-2"]} | ${v.strict.byKind["colour-bound-dearer"]} | ${v.strict.byKind.untraced} |`, "",
    `Turn 0 (only a per-game column differs), the last turn whose R is not any2: empty ${v.strict.turn0.empty}, cheaper ${v.strict.turn0.cheaper}, dearer ${v.strict.turn0.dearer}, colour-bound ${colourBoundTotal(v.strict.turn0)} (cheaper ${v.strict.turn0["colour-bound-cheaper"]}, 2 ${v.strict.turn0["colour-bound-2"]}, dearer ${v.strict.turn0["colour-bound-dearer"]}), n/a ${v.strict.turn0["n/a"]}.`, "",
    ...(rows.some((r) => r.firstStrictUnattributed.length > 0) ? ["Strict-unattributed games (up to 20):", "", ...rows.flatMap((r) => r.firstStrictUnattributed.map((u) => `- ${r.deck} trial ${u.trial} first turn ${u.turn}`)).slice(0, UNATTRIBUTED_SHOW), ""] : []),
    "## Direction misses", ""];
  if (v.directionMisses.length === 0) out.push("none"); else for (const m of v.directionMisses) out.push(`- ${m.deck} [${m.cls}] ${sg(m.diff)} (se ${m.se.toFixed(4)})`);
  if (rows.length > 0) out.push("", "## Per deck", "", "| deck | class | moved | unattributed | empty | cheaper | dearer | colour-bound-cheaper | colour-bound-2 | colour-bound-dearer | casts OLD | casts NEW | diff (se) | under-reserved |", "|---|---|---|---|---|---|---|---|---|---|---|---|---|---|",
    ...rows.map((r) => `| ${r.deck} | ${r.cls} | ${pc(r.movedShare)} | ${r.unattributed} | ${r.attributed.empty} | ${r.attributed.cheaper} | ${r.attributed.dearer} | ${r.attributed["colour-bound-cheaper"]} | ${r.attributed["colour-bound-2"]} | ${r.attributed["colour-bound-dearer"]} | ${r.castsOld.toFixed(3)} | ${r.castsNew.toFixed(3)} | ${sg(r.castDiff)} (${r.castSe.toFixed(4)}) | ${pc(r.underShare)} |`));
  const un = rows.filter((r) => r.unattributed > 0);
  out.push("", "## Unattributed moved games", "");
  if (un.length === 0) out.push("none"); else for (const r of un) out.push(`- ${r.deck}: ${r.unattributed}${r.firstUnattributed.length > 0 ? ` (first: ${r.firstUnattributed.map((u) => `trial ${u.trial} turn ${u.turn}`).join("; ")})` : ""}`);
  return out;
}

/** The held speed table: per sampled deck the product pair call (greedy + held) against the frozen `simulate` pair, and held against hold2, in ms; the ratios per deck and over the sample. */
export interface HeldSpeedRow { id: string; pair: number; frozenPair: number; held: number; hold2: number }
export function heldSpeedLines(rows: readonly HeldSpeedRow[], trials: number): string[] {
  const x = (a: number, b: number): string => `${(b === 0 ? 0 : a / b).toFixed(2)}x`;
  const per = (ms: number): string => (ms / trials).toFixed(3).padStart(8);
  const out = [`ms per T10 game (call time / ${trials}) on ${rows.length} sampled deck(s), same load; pair = product greedy + held, frozen = \`simulate\` greedy + holdUp 2; held vs hold2 = the product call at "held" and at 2`, `${"deck".padEnd(46)} ${"pair".padStart(8)} ${"frozen".padStart(8)} ${"ratio".padStart(7)} ${"held".padStart(8)} ${"hold2".padStart(8)} ${"ratio".padStart(7)}`];
  for (const r of rows) out.push(`${r.id.padEnd(46)} ${per(r.pair)} ${per(r.frozenPair)} ${x(r.pair, r.frozenPair).padStart(7)} ${per(r.held)} ${per(r.hold2)} ${x(r.held, r.hold2).padStart(7)}`);
  const s = (f: (r: HeldSpeedRow) => number): number => rows.reduce((n, r) => n + f(r), 0);
  out.push(`${"TOTAL".padEnd(46)} ${per(s((r) => r.pair))} ${per(s((r) => r.frozenPair))} ${x(s((r) => r.pair), s((r) => r.frozenPair)).padStart(7)} ${per(s((r) => r.held))} ${per(s((r) => r.hold2))} ${x(s((r) => r.held), s((r) => r.hold2)).padStart(7)}`);
  return out;
}

// --- `--mode cast-trigger` (L1, #1993): OLD = `castTriggerMana` off, NEW = on, both arms (greedy, held) through the product call, game by game, against `l1-prereg`.
/** A moved game is ATTRIBUTED when a cast trigger fired, or a card with a cast-trigger line was in hand or the command zone (a trigger the engine considered: a set that may fire is searched in every order, `trigOrdered`, where the flag-off search asks the canonical order alone, so a plan moves with nothing fired; amarant trial 803 turn 8),  at or before its first differing turn (`firstFire`: the first turn a firing was traced, 0 when none; `turn`: the first differing turn, 0 when only a per-game column differs, which any firing explains). */
export const castAttributed = (firstFire: number, turn: number): boolean => firstFire > 0 && (turn === 0 || firstFire <= turn);
export interface CastRow {
  deck: string; arm: "greedy" | "held"; /** The deck holds a card with a cast-trigger line the engine reads. */ inScope: boolean; games: number; moved: number; unattributed: number; firstUnattributed: { trial: number; turn: number }[];
  /** Games in which a cast trigger fired (NEW). */ fired: number; castsOld: number; castsNew: number; castDiff: number; castSe: number; oldMs: number; newMs: number;
}
export interface CastGate { id: number; name: string; pass: boolean; detail: string }
export interface CastVerdict { pass: boolean; gates: CastGate[]; directionMisses: { deck: string; arm: string; diff: number; se: number }[]; lines: string[] }
export function evaluateCastTrigger(rows: readonly CastRow[]): CastVerdict {
  const out = rows.filter((r) => !r.inScope), inn = rows.filter((r) => r.inScope);
  const leaked = out.filter((r) => r.moved > 0);
  const unattributed = inn.reduce((n, r) => n + r.unattributed, 0);
  const gates: CastGate[] = [
    { id: 1, name: "decks with no in-scope card: every per-game record identical, both arms", pass: leaked.length === 0, detail: `${out.length} deck-arms checked; ${leaked.length} moved${leaked.length > 0 ? `: ${leaked.slice(0, 10).map((r) => `${r.deck} [${r.arm}] ${r.moved}`).join("; ")}` : ""}` },
    { id: 2, name: "every moved game of an in-scope deck has a cast-trigger firing, or a card with a cast-trigger line in hand, at or before its first differing turn", pass: unattributed === 0, detail: `${inn.length} deck-arm(s); moved ${inn.reduce((n, r) => n + r.moved, 0)}; UNATTRIBUTED ${unattributed}` },
  ];
  // The direction: more mana, never less. A miss is NEW below OLD by more than 2 standard errors.
  const directionMisses = inn.filter((r) => r.castDiff < 0 && -r.castDiff > 2 * r.castSe).map((r) => ({ deck: r.deck, arm: r.arm, diff: r.castDiff, se: r.castSe }));
  const lines: string[] = [];
  for (const g of gates) lines.push(`gate ${g.id} ${g.pass ? "PASS" : "MISS"}: ${g.name}: ${g.detail}`);
  lines.push(`direction ${directionMisses.length === 0 ? "PASS" : "MISS"}: mean plain casts by T10, NEW vs OLD, on the in-scope decks, both arms (a miss is a fall by more than 2 standard errors): ${directionMisses.length} miss(es) of ${inn.length} deck-arm(s)${directionMisses.length > 0 ? `: ${directionMisses.map((m) => `${m.deck} [${m.arm}] ${m.diff.toFixed(4)} (se ${m.se.toFixed(4)})`).join("; ")}` : ""}`);
  for (const r of inn) for (const u of r.firstUnattributed.slice(0, 5)) lines.push(`  UNATTRIBUTED ${r.deck} [${r.arm}] trial ${u.trial} first turn ${u.turn}`);
  return { pass: gates.every((g) => g.pass), gates, directionMisses, lines };
}
export function castMarkdown(v: CastVerdict, commit: string, rows: readonly CastRow[]): string[] {
  const sgn = (x: number): string => (x >= 0 ? "+" : "") + x.toFixed(4);
  return [`# L1 move: cast-trigger mana off vs on (commit ${commit})`, "", "OLD = the product call, `castTriggerMana` off; NEW = on. Both arms, paired per game (same seed, per-game streams).", "", "## Gates", "", ...v.gates.map((g) => `- gate ${g.id} ${g.pass ? "PASS" : "MISS"}: ${g.name}: ${g.detail}`), "", `Direction misses: ${v.directionMisses.length}`, "",
    "## In-scope decks", "", "| deck | arm | moved | fired | unattributed | casts OLD | casts NEW | diff (se) |", "|---|---|---|---|---|---|---|---|",
    ...rows.filter((r) => r.inScope).map((r) => `| ${r.deck} | ${r.arm} | ${r.moved} / ${r.games} | ${r.fired} | ${r.unattributed} | ${r.castsOld.toFixed(3)} | ${r.castsNew.toFixed(3)} | ${sgn(r.castDiff)} (${r.castSe.toFixed(4)}) |`)];
}
/** The cast-trigger speed table: per sampled deck the product pair call with the flag off and on, ms per game; the ratio per deck and in total. */
export interface CastSpeedRow { id: string; off: number; on: number; inScope: boolean }
export function castSpeedLines(rows: readonly CastSpeedRow[], trials: number): string[] {
  const per = (ms: number): string => (ms / trials).toFixed(3).padStart(8);
  const x = (a: number, b: number): string => `${(b === 0 ? 0 : a / b).toFixed(3)}x`.padStart(8);
  const out = [`ms per T10 game, product pair call (greedy + held), flag off vs on, same load, ${rows.length} deck(s)`, `${"deck".padEnd(46)} ${"off".padStart(8)} ${"on".padStart(8)} ${"on/off".padStart(8)}`];
  for (const r of rows) out.push(`${r.id.padEnd(46)} ${per(r.off)} ${per(r.on)} ${x(r.on, r.off)}${r.inScope ? "  (in scope)" : ""}`);
  const s = (f: (r: CastSpeedRow) => number): number => rows.reduce((n, r) => n + f(r), 0);
  out.push(`${"TOTAL".padEnd(46)} ${per(s((r) => r.off))} ${per(s((r) => r.on))} ${x(s((r) => r.on), s((r) => r.off))}`);
  return out;
}

// --- `--mode scaling` (L2, #1993): OLD = `scalingLiteral` off, NEW = on, both arms (greedy, held) through the product call (cast-trigger mana on in both), game by game, against `l2-prereg`.
/** A moved game is STRICTLY attributed when, at or before its first differing turn, a payment TAPPED a literally read scaling source whose literal units differ from the old value (`firstPay`: the first turn the engine's `scalingTrace` named such a use, kind "pay"; 0 when none). HELPER ONLY when no payment did but a read source stood on the battlefield by then (`firstBoard`: kind "board", where the turn's mana is counted: a permanent that raises the count, or a source a tutor put into play, moves the `mana` column or a later turn with no payment of its own); LOOSELY when such a source was only in hand or in the command zone (`firstSource`: the plan considered it). `turn` 0: only a per-game column differs, which any such payment explains. */
export const scaleAttributed = (first: number, turn: number): boolean => first > 0 && (turn === 0 || first <= turn);
export interface ScaleRow {
  deck: string; arm: "greedy" | "held"; /** The deck holds a card with a scaling line the engine reads literally. */ inScope: boolean; games: number; moved: number;
  /** Moved games with a payment that tapped a differing read source at or before the first differing turn. */ strict: number;
  /** Moved games not strict but with a read source on the battlefield at or before it (no traced use of it). */ helperOnly: number;
  /** Moved games not strictly attributed but with such a source in hand or in the command zone at or before it. */ loose: number;
  unattributed: number; firstUnattributed: { trial: number; turn: number; check: string }[];
  /** Games in which some payment named a differing read source (NEW). */ paid: number; castsOld: number; castsNew: number; castDiff: number; castSe: number; oldMs: number; newMs: number;
}
export interface ScaleVerdict { pass: boolean; gates: CastGate[]; falls: { deck: string; arm: string; diff: number; se: number }[]; lines: string[] }
export function evaluateScaling(rows: readonly ScaleRow[]): ScaleVerdict {
  const out = rows.filter((r) => !r.inScope), inn = rows.filter((r) => r.inScope);
  const leaked = out.filter((r) => r.moved > 0);
  const strict = inn.reduce((n, r) => n + r.strict, 0), helperOnly = inn.reduce((n, r) => n + r.helperOnly, 0), loose = inn.reduce((n, r) => n + r.loose, 0), unattributed = inn.reduce((n, r) => n + r.unattributed, 0);
  const gates: CastGate[] = [
    { id: 1, name: "decks with no literally read scaling source: every per-game record identical, both arms", pass: leaked.length === 0, detail: `${out.length} deck-arms checked; ${leaked.length} moved${leaked.length > 0 ? `: ${leaked.slice(0, 10).map((r) => `${r.deck} [${r.arm}] ${r.moved}`).join("; ")}` : ""}` },
    { id: 2, name: "every moved game of an in-scope deck has, at or before its first differing turn, a payment tapped a read scaling source with differing units (strict), or such a source stood on the battlefield (helper only: no traced use), or was in hand or the command zone (loose)", pass: unattributed === 0, detail: `${inn.length} deck-arm(s); moved ${inn.reduce((n, r) => n + r.moved, 0)}; strict ${strict}; helper-only ${helperOnly}; loose only ${loose}; UNATTRIBUTED ${unattributed}` },
  ];
  // The direction is EITHER (prereg): a fall is reported by name when it exceeds 2 standard errors, it is no gate.
  const falls = inn.filter((r) => r.castDiff < 0 && -r.castDiff > 2 * r.castSe).map((r) => ({ deck: r.deck, arm: r.arm, diff: r.castDiff, se: r.castSe }));
  const lines: string[] = [];
  for (const g of gates) lines.push(`gate ${g.id} ${g.pass ? "PASS" : "MISS"}: ${g.name}: ${g.detail}`);
  const rises = inn.filter((r) => r.castDiff > 0 && r.castDiff > 2 * r.castSe).length;
  lines.push(`direction (reported, no gate): mean plain casts by T10, NEW vs OLD, ${inn.length} in-scope deck-arm(s): ${rises} rise(s) and ${falls.length} fall(s) by more than 2 standard errors${falls.length > 0 ? `: ${falls.map((m) => `${m.deck} [${m.arm}] ${m.diff.toFixed(4)} (se ${m.se.toFixed(4)})`).join("; ")}` : ""}`);
  for (const r of inn) for (const u of r.firstUnattributed.slice(0, 5)) lines.push(`  UNATTRIBUTED ${r.deck} [${r.arm}] trial ${u.trial} first turn ${u.turn} (${u.check})`);
  return { pass: gates.every((g) => g.pass), gates, falls, lines };
}
export function scalingMarkdown(v: ScaleVerdict, commit: string, rows: readonly ScaleRow[]): string[] {
  const sgn = (x: number): string => (x >= 0 ? "+" : "") + x.toFixed(4);
  return [`# L2 move: scaling mana read literally, off vs on (commit ${commit})`, "", "OLD = the product call, `scalingLiteral` off; NEW = on. Both arms, paired per game (same seed, per-game streams).", "", "## Gates", "", ...v.gates.map((g) => `- gate ${g.id} ${g.pass ? "PASS" : "MISS"}: ${g.name}: ${g.detail}`), "", `Falls by more than 2 se: ${v.falls.length}`, "",
    "## In-scope decks", "", "| deck | arm | moved | strict | helper only | loose only | unattributed | casts OLD | casts NEW | diff (se) |", "|---|---|---|---|---|---|---|---|---|---|",
    ...rows.filter((r) => r.inScope).map((r) => `| ${r.deck} | ${r.arm} | ${r.moved} / ${r.games} | ${r.strict} | ${r.helperOnly} | ${r.loose} | ${r.unattributed} | ${r.castsOld.toFixed(3)} | ${r.castsNew.toFixed(3)} | ${sgn(r.castDiff)} (${r.castSe.toFixed(4)}) |`)];
}
