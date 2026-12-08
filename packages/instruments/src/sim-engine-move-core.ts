/** THE G-MOVE INSTRUMENT'S PURE HALF (sim event-engine unit E2, #2001; spec section 5 "G-move", game-level attribution, zero tolerance). No Mongo, no Node import.
 *
 *  Two arms run PAIRED on the same per-game streams and seeds: OLD = `pay: "ledger"`, NEW = `pay: "pool"`, both with the E2 trace (`LegacyOptions.e2Trace`), NEW also with the commit counter. A game MOVED when its fingerprint differs: the per-game record of every counter the entry
 *  reads (mana, cards available, do-nothing codes, held-mana-up, lands-in-hand, never-castable) and the hand at every turn. The gate: EVERY MOVED GAME HOLDS AN EXPLAINED E2 EVENT, one of
 *    - `splitWitnessed`: a payment check the pool passed and the ledger did not, that CAN float (a step board, with a later step in the same phase, holding a source that makes two or more units or carries a bonus, or a source a later board has and the earlier lacks) AND whose one-phase-per-step answer is the ledger's;
 *    - `offPhase`: the hand held a card whose mana is added at the beginning of upkeep or the end step (read as no mana under the pool);
 *    - `keeperHeld`: a held-mana-up ask whose verdict on the board a mana keeper (Omnath, Leyline Tyrant, ...) kept floating mana on differs from its verdict on the stripped board the ledger arm has;
 *    - `holdFloat`: a hold board lost a floating source (landfall, refund, ritual, loyalty or main-phase trigger mana) where the hold-up asked for mana.
 *  A moved game with none of them is UNEXPLAINED and fails the gate. So does any UNEXPLAINED EVENT (a split nothing explains, a ledger-only verdict) in any game, moved or not: it means the pool answered differently from the ledger where nothing could float, or where the phase grouping is not the cause. */
import { quantile, setOf } from "./sim-engine-port-core.js";
import type { Cell } from "./sim-redraw-compare-core.js";

/** The E2 events of one game (`E2Game` less the trial). */
export interface E2Flag { split: number; splitWitnessed: number; unexplained: number; ledgerOnly: number; offPhase: boolean; holdFloat: number; commitRefused: number; keeperDropped: number; keeperHeld: number; plainTurns: number[]; fastTurns: number[]; castableTurns: number[]; where?: string }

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

/** The games whose record differs between two runs of the same games (the traced NEW run and the untraced one: the trace must change nothing). */
export function countDiffering(a: readonly GameRecord[], b: readonly GameRecord[]): number {
  let n = a.length === b.length ? 0 : Math.abs(a.length - b.length);
  for (let g = 0; g < Math.min(a.length, b.length); g++) if (compareRecords(a[g]!, b[g]!) !== undefined) n++;
  return n;
}

/** Does a game's trace hold an event that explains a moved game? (`commitRefused` is a report-only counter, not an E2 payment event.) */
export const explained = (f: E2Flag): boolean => f.splitWitnessed > 0 || f.offPhase || f.holdFloat > 0 || f.keeperHeld > 0;

export interface GameOutcome { game: number; flag: E2Flag; moved?: Moved }
export interface Unexplained { game: number; turn: number; check: string; where?: string }
export interface ArmSummary {
  games: number; moved: number;
  /** Games with the kind of event (a game may have several). */
  split: number; offPhase: number; holdFloat: number; flagged: number;
  /** Moved games that hold an explained event; moved games that hold none (the gate wants 0). */
  movedExplained: number; movedUnexplained: number;
  /** Events nothing explains, over all games (a split nothing explains, a ledger-only verdict): the gate wants 0. */
  unexplainedEvents: number;
  /** Games whose NEW record differs between the traced run and an untraced run (the trace must change nothing); floating sources a keeper could not split exactly. */
  traceDiff: number; keeperDropped: number;
  /** Games with a `keeperHeld` event, and the moved games whose ONLY explanation is it (no witnessed split, offPhase or holdFloat). */
  keeperGames: number; movedKeeperOnly: number;
  commitGames: number; commitSum: number;
  /** The first unexplained moved games, and the first unexplained event described. */
  firstMoved: Unexplained[]; firstEvent?: string;
}

export function summariseArm(outs: readonly GameOutcome[], keep = 10, traceDiff = 0): ArmSummary {
  const s: ArmSummary = { games: outs.length, moved: 0, split: 0, offPhase: 0, holdFloat: 0, flagged: 0, movedExplained: 0, movedUnexplained: 0, unexplainedEvents: 0, traceDiff: 0, keeperDropped: 0, keeperGames: 0, movedKeeperOnly: 0, commitGames: 0, commitSum: 0, firstMoved: [] };
  s.traceDiff = traceDiff;
  for (const o of outs) {
    const f = o.flag;
    if (f.splitWitnessed > 0) s.split++;
    if (f.offPhase) s.offPhase++;
    if (f.holdFloat > 0) s.holdFloat++;
    if (explained(f)) s.flagged++;
    s.unexplainedEvents += f.unexplained;
    s.keeperDropped += f.keeperDropped;
    if (f.keeperHeld > 0) s.keeperGames++;
    if (f.unexplained > 0 && s.firstEvent === undefined) s.firstEvent = f.where ?? `game ${o.game}: ${f.unexplained} unexplained`;
    if (f.commitRefused > 0) { s.commitGames++; s.commitSum += f.commitRefused; }
    if (o.moved === undefined) continue;
    s.moved++;
    if (f.keeperHeld > 0 && f.splitWitnessed === 0 && !f.offPhase && f.holdFloat === 0) s.movedKeeperOnly++;
    if (explained(f)) s.movedExplained++;
    else {
      s.movedUnexplained++;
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
export interface MoveVerdict { pass: boolean; movedUnexplained: number; unexplainedEvents: number; items: GateItem[]; lines: string[] }

const rateOf = (c: Cell): number => (c.k !== undefined ? c.k / c.n : c.sum! / c.n);
const meanOf = (xs: readonly number[]): number => (xs.length === 0 ? 0 : xs.reduce((a, b) => a + b, 0) / xs.length);
/** NEW - OLD of the cell `id`, one row. */
const dCell = (r: MoveRow, id: string): number => { const i = r.cellsOld.findIndex((c) => c.id === id); return rateOf(r.cellsNew[i]!) - rateOf(r.cellsOld[i]!); };
const dCasts = (r: MoveRow): number => r.extrasNew.castsPerGame - r.extrasOld.castsPerGame;
export const MOVED_DECK_ARM_CAP = 0.10, MOVED_TOTAL_CAP = 0.04, CASTS_FLOOR = -0.01, CASTS_DECK_FALL = 0.05, PROPORTION_CAP = 0.01, CARDS_CAP = 0.05;
const f4 = (x: number): string => (x >= 0 ? "+" : "") + x.toFixed(4);

/** THE GATE, items 1-5 of the pre-registration (issue #2001, "G-move pre-registration for E2"; item 6, the falsifiers and SYN-POOL / SYN-FLOAT, is the unit tests'): each item is printed with its numbers and PASS or FAIL, and the gate passes when every item does. `hasOffPhase` is the class of item 3 and 5: the deck holds an upkeep or end-step mana line WITHOUT the persistence clause (the pool arm drops it); a persisting card is read as before and moves nothing. */
export function evaluateMove(rows: readonly MoveRow[], show = 10): MoveVerdict {
  const arms = [...new Set(rows.map((r) => r.arm))];
  const movedUnexplained = rows.reduce((n, r) => n + r.summary.movedUnexplained, 0);
  const unexplainedEvents = rows.reduce((n, r) => n + r.summary.unexplainedEvents, 0);
  const traceDiff = rows.reduce((n, r) => n + r.summary.traceDiff, 0), keeperDropped = rows.reduce((n, r) => n + r.summary.keeperDropped, 0);
  const moved = rows.reduce((n, r) => n + r.summary.moved, 0), games = rows.reduce((n, r) => n + r.summary.games, 0);
  const items: GateItem[] = [];
  // 1. ATTRIBUTION, zero tolerance.
  const d1: string[] = [`deck-arms ${rows.length}; games ${games}; moved ${moved} (${games === 0 ? 0 : (100 * moved / games).toFixed(2)}%); moved with an explained event ${moved - movedUnexplained}`,
    `UNEXPLAINED moved games: ${movedUnexplained} (must be 0); unexplained events (a split with no witness, a ledger-only verdict, a pool-true check that cannot float or whose one-phase-per-step answer is not the ledger's): ${unexplainedEvents} (must be 0)`];
  d1.push(`games whose record differs with the trace on and off: ${traceDiff} (must be 0); floating sources a mana keeper could not split exactly (left off, counted): ${keeperDropped}`);
  let shown = 0;
  for (const r of rows) for (const m of r.summary.firstMoved) if (shown++ < show) d1.push(`  unexplained move: ${r.deck} [${r.arm}] game ${m.game} turn ${m.turn} check ${m.check}${m.where ? `; ${m.where}` : ""}`);
  shown = 0;
  for (const r of rows) if (r.summary.firstEvent !== undefined && shown++ < show) d1.push(`  unexplained event: ${r.deck} [${r.arm}] ${r.summary.firstEvent}`);
  items.push({ id: 1, name: "attribution (every moved game holds an explained E2 event; no unexplained event)", pass: movedUnexplained === 0 && unexplainedEvents === 0 && traceDiff === 0, detail: d1 });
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
  return { pass, movedUnexplained, unexplainedEvents, items, lines };
}

const pct = (k: number, n: number): string => (n === 0 ? "   -  " : `${(100 * k / n).toFixed(2)}%`.padStart(6));
/** One line per deck-arm: the moved share, the flagged share by kind, and the commit counter's share and mean. */
export function formatRows(rows: readonly MoveRow[]): string[] {
  const out = ["deck-arm moved / flagged by kind (split-with-witness, offPhase, holdFloat, keeperHeld) / moved games explained ONLY by keeperHeld / commit counter (share of games >= 1, mean count per game); M = has a >= 2-unit source, U = has upkeep or end-step mana",
    `${"deck".padEnd(46)} ${"arm".padEnd(7)} cls  moved   split  offPh  holdF  keepH  keepOnly  commit  mean/game`];
  for (const r of rows) {
    const s = r.summary;
    out.push(`${r.deck.padEnd(46)} ${r.arm.padEnd(7)} ${(r.hasMultiUnit ? "M" : "-") + (r.hasOffPhase ? "U" : "-")}  ${pct(s.moved, s.games)} ${pct(s.split, s.games)} ${pct(s.offPhase, s.games)} ${pct(s.holdFloat, s.games)} ${pct(s.keeperGames, s.games)} ${String(s.movedKeeperOnly).padStart(8)}  ${pct(s.commitGames, s.games)}  ${(s.games === 0 ? 0 : s.commitSum / s.games).toFixed(4)}`);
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
    out.push(`    ${"casts/game T1-T15".padEnd(22)} OLD ${m((r) => r.extrasOld.castsPerGame).toFixed(4)}  NEW ${m((r) => r.extrasNew.castsPerGame).toFixed(4)}  d ${(m((r) => r.extrasNew.castsPerGame) - m((r) => r.extrasOld.castsPerGame)).toFixed(4)}`);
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
  const out = ["ms per T15 game (call time / trials), over the deck-arms of each set; now = pool, old = ledger; total = the set's summed call time", "set      path    n     median     p90        max        total s"];
  for (const set of sets) for (const path of SPEED_PATHS) {
    const ms = rows.filter((r) => setOf(r.id) === set).map((r) => r[path]);
    const per = ms.map((m) => m / trials);
    out.push(`${set.padEnd(8)} ${path.padEnd(7)} ${String(ms.length).padEnd(5)} ${f(quantile(per, 0.5)).padEnd(10)} ${f(quantile(per, 0.9)).padEnd(10)} ${f(Math.max(...per)).padEnd(10)} ${(ms.reduce((a, b) => a + b, 0) / 1000).toFixed(1)}`);
  }
  return out;
}
