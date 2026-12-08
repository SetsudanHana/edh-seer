/** THE G-MOVE INSTRUMENT'S PURE HALF (sim event-engine unit E2, #2001; spec section 5 "G-move", game-level attribution, zero tolerance). No Mongo, no Node import.
 *
 *  Two arms run PAIRED on the same per-game streams and seeds: OLD = `pay: "ledger"`, NEW = `pay: "pool"`, both with the E2 trace (`LegacyOptions.e2Trace`), NEW also with the commit counter. A game MOVED when its fingerprint differs: the per-game record of every counter the entry
 *  reads (mana, cards available, do-nothing codes, held-mana-up, lands-in-hand, never-castable) and the hand at every turn. The gate: EVERY MOVED GAME HOLDS AN EXPLAINED E2 EVENT, one of
 *    - `splitWitnessed`: a payment check the pool passed and the ledger did not, whose steps or hold boards hold a source that makes two or more units or carries a bonus (a MECHANISM, not the verdict difference itself);
 *    - `offPhase`: the hand held a card whose mana is added at the beginning of upkeep or the end step (read as no mana under the pool);
 *    - `holdFloat`: a hold board lost a floating source (landfall, refund, ritual, loyalty or main-phase trigger mana) where the hold-up asked for mana.
 *  A moved game with none of them is UNEXPLAINED and fails the gate. So does any UNEXPLAINED EVENT (a split with no witness, a ledger-only verdict) in any game, moved or not: it means the pool answered wrongly or differently from the ledger on a turn where only one-unit sources were involved. */
import { quantile, setOf } from "./sim-engine-port-core.js";
import type { Cell } from "./sim-redraw-compare-core.js";

/** The E2 events of one game (`E2Game` less the trial). */
export interface E2Flag { split: number; splitWitnessed: number; unexplained: number; ledgerOnly: number; offPhase: boolean; holdFloat: number; commitRefused: number; where?: string }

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

/** Does a game's trace hold an event that explains a moved game? (`commitRefused` is a report-only counter, not an E2 payment event.) */
export const explained = (f: E2Flag): boolean => f.splitWitnessed > 0 || f.offPhase || f.holdFloat > 0;

export interface GameOutcome { game: number; flag: E2Flag; moved?: Moved }
export interface Unexplained { game: number; turn: number; check: string; where?: string }
export interface ArmSummary {
  games: number; moved: number;
  /** Games with the kind of event (a game may have several). */
  split: number; offPhase: number; holdFloat: number; flagged: number;
  /** Moved games that hold an explained event; moved games that hold none (the gate wants 0). */
  movedExplained: number; movedUnexplained: number;
  /** Events nothing explains, over all games (a split with no witness, a ledger-only verdict): the gate wants 0. */
  unexplainedEvents: number;
  commitGames: number; commitSum: number;
  /** The first unexplained moved games, and the first unexplained event described. */
  firstMoved: Unexplained[]; firstEvent?: string;
}

export function summariseArm(outs: readonly GameOutcome[], keep = 10): ArmSummary {
  const s: ArmSummary = { games: outs.length, moved: 0, split: 0, offPhase: 0, holdFloat: 0, flagged: 0, movedExplained: 0, movedUnexplained: 0, unexplainedEvents: 0, commitGames: 0, commitSum: 0, firstMoved: [] };
  for (const o of outs) {
    const f = o.flag;
    if (f.splitWitnessed > 0) s.split++;
    if (f.offPhase) s.offPhase++;
    if (f.holdFloat > 0) s.holdFloat++;
    if (explained(f)) s.flagged++;
    s.unexplainedEvents += f.unexplained;
    if (f.unexplained > 0 && s.firstEvent === undefined) s.firstEvent = f.where ?? `game ${o.game}: ${f.unexplained} unexplained`;
    if (f.commitRefused > 0) { s.commitGames++; s.commitSum += f.commitRefused; }
    if (o.moved === undefined) continue;
    s.moved++;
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
  /** Read off the deck list: it holds a source making two or more units (or a tap bonus), and a card whose mana is added at upkeep or the end step. */
  hasMultiUnit: boolean; hasOffPhase: boolean;
  oldMs: number; newMs: number;
}

export interface MoveVerdict { pass: boolean; movedUnexplained: number; unexplainedEvents: number; lines: string[] }

/** THE GATE: every moved game explained, and no unexplained event anywhere. An unexplained move fails. */
export function evaluateMove(rows: readonly MoveRow[], show = 10): MoveVerdict {
  const movedUnexplained = rows.reduce((n, r) => n + r.summary.movedUnexplained, 0);
  const unexplainedEvents = rows.reduce((n, r) => n + r.summary.unexplainedEvents, 0);
  const moved = rows.reduce((n, r) => n + r.summary.moved, 0), games = rows.reduce((n, r) => n + r.summary.games, 0);
  const pass = movedUnexplained === 0 && unexplainedEvents === 0;
  const lines: string[] = [];
  lines.push(`deck-arms ${rows.length}; games ${games}; moved ${moved} (${games === 0 ? 0 : (100 * moved / games).toFixed(2)}%); moved with an explained event ${moved - movedUnexplained}`);
  lines.push(`UNEXPLAINED moved games: ${movedUnexplained} (must be 0); unexplained events (a split with no witness, a ledger-only verdict): ${unexplainedEvents} (must be 0)`);
  let shown = 0;
  for (const r of rows) for (const m of r.summary.firstMoved) if (shown++ < show) lines.push(`  unexplained move: ${r.deck} [${r.arm}] game ${m.game} turn ${m.turn} check ${m.check}${m.where ? `; ${m.where}` : ""}`);
  shown = 0;
  for (const r of rows) if (r.summary.firstEvent !== undefined && shown++ < show) lines.push(`  unexplained event: ${r.deck} [${r.arm}] ${r.summary.firstEvent}`);
  lines.push(`G-MOVE E2 gate: ${pass ? "PASS" : "FAIL"}`);
  return { pass, movedUnexplained, unexplainedEvents, lines };
}

const pct = (k: number, n: number): string => (n === 0 ? "   -  " : `${(100 * k / n).toFixed(2)}%`.padStart(6));
/** One line per deck-arm: the moved share, the flagged share by kind, and the commit counter's share and mean. */
export function formatRows(rows: readonly MoveRow[]): string[] {
  const out = ["deck-arm moved / flagged by kind (split-with-witness, offPhase, holdFloat) / commit counter (share of games >= 1, mean count per game); M = has a >= 2-unit source, U = has upkeep or end-step mana",
    `${"deck".padEnd(46)} ${"arm".padEnd(7)} cls  moved   split  offPh  holdF  commit  mean/game`];
  for (const r of rows) {
    const s = r.summary;
    out.push(`${r.deck.padEnd(46)} ${r.arm.padEnd(7)} ${(r.hasMultiUnit ? "M" : "-") + (r.hasOffPhase ? "U" : "-")}  ${pct(s.moved, s.games)} ${pct(s.split, s.games)} ${pct(s.offPhase, s.games)} ${pct(s.holdFloat, s.games)} ${pct(s.commitGames, s.games)}  ${(s.games === 0 ? 0 : s.commitSum / s.games).toFixed(4)}`);
  }
  return out;
}

const rateOf = (c: Cell): number => (c.k !== undefined ? c.k / c.n : c.sum! / c.n);
/** Per deck class (a deck "has a >= 2-unit source", "has upkeep or end-step mana", neither), the mean over its deck-arms of the headline cells and extras, OLD then NEW. */
export function formatClasses(rows: readonly MoveRow[]): string[] {
  const classes: [string, (r: MoveRow) => boolean][] = [["has >= 2-unit source", (r) => r.hasMultiUnit], ["has upkeep/end-step mana", (r) => r.hasOffPhase], ["neither", (r) => !r.hasMultiUnit && !r.hasOffPhase], ["all", () => true]];
  const out: string[] = [];
  for (const arm of [...new Set(rows.map((r) => r.arm))]) for (const [name, pick] of classes) {
    const rs = rows.filter((r) => r.arm === arm && pick(r));
    if (rs.length === 0) continue;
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
