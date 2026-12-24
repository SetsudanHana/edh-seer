import type { SimJson } from "@edh-seer/matcher/sim-entry";
import { manaPerTurn, wholePercent } from "@edh-seer/matcher/sim-mana-per-turn";

/** THE MANA FIGURE'S MODEL (rebuild unit 4.6, spec D1 row 3.2 and the pair rule P19). From a pair of simulation runs (greedy and hold-up, one seed), per turn:
 *  P(at least m mana) for m = 1..maxMana, and the median with quartiles of the mana the board could tap (`manaAt`), for BOTH arms.
 *
 *  ROUNDING: whole percents only, half up, from the integer COUNT of games (`wholePercent` of unit 4.5b, never a float: 570 of 2,000 is 29, not 28). The counts come from `manaPerTurn` (4.5b), the one summary of a run.
 *  The median and quartiles are whole mana (the sorted trial's value, `quantiles`' own index rule), never interpolated.
 *
 *  THE PAIR IS ONE VALUE. `ManaPair` has both arms as required fields and `manaPairOf` throws when either is missing, when the arms disagree on the trial count or turn count,
 *  or when an arm has no trials: a figure with one arm is not buildable. */
export interface ManaCell {
  /** Games (of `trials`) that made at least m mana. */
  count: number;
  /** Whole percent, from the count. 0 can still mean a few games (see `count`). */
  pct: number;
  /** The unrounded share, for the CI. */
  p: number;
}
export interface ManaTurn {
  turn: number;
  /** P(at least m) for m = 1..maxMana: index 0 is m = 1. */
  atLeast: ManaCell[];
  median: number; p25: number; p75: number;
}
export interface ManaArm { trials: number; turns: ManaTurn[] }
export type ArmName = "greedy" | "holdUp";
/** Both arms are required; there is no optional field and no constructor that takes one. */
/** E5c: how much of the deck's text the figures could not run. Whole clauses (one per printed ability), counted from the sim result's `unhandled` and `needsOpponents`; absent when the sim ran without the build's verdicts. */
export interface UnhandledShare { /** Rows at clause >= 0: printed abilities. */ readonly unhandled: number; readonly needsOpponents: number; /** DISTINCT CARDS holding a card-level row (clause -1: unread triggers or text), not rows and not abilities. */ readonly cardLevel: number }
export interface ManaPair { readonly seed: number; readonly unhandledShare?: UnhandledShare; readonly maxMana: number; readonly greedy: ManaArm; readonly holdUp: ManaArm }

/** One cell from the integer COUNT of games: the one place a share becomes whole percents (`wholePercent`), for the mana figure and for the precon page's sim table (unit 4.8b), so the two agree. */
export function manaCellOf(count: number, trials: number): ManaCell { return { count, p: trials > 0 ? count / trials : 0, pct: wholePercent(count, trials) }; }

/** A whole percent, except at the ends: a share of at least one game that rounds to 0 reads "<1%" and one short of every game that rounds to 100 reads ">99%", so "0%" means no game and "100%" means every game. */
export const shareText = (c: ManaCell, trials: number): string => (c.pct === 0 && c.count > 0 ? "<1%" : c.pct === 100 && c.count < trials ? ">99%" : `${c.pct}%`);

/** WHAT THE SIMULATED PLAYER DOES WITH A CARD THE ENGINE CANNOT PLAY WHOLE, OR THAT COSTS MORE THAN MANA (#1993), one text for the mana figure and the precon page's table. */
export const SIM_PLAY_NOTE = "When only part of a card can be simulated, that part is still played, as long as leaving out the rest cannot make the card look better than it is. Required extra costs are paid by discarding, by sacrificing a creature or artifact of mana value 2 or less, or with life while you stay at 10 or more (the life a fetch land costs is not counted). A land is sacrificed for a spell only when that spell brings back at least as many. A card stays in hand while its extra cost cannot be paid, or for the whole game if the simulation cannot handle that cost. A mana rock that can be sacrificed to draw a card, such as Mind Stone, is given up only when no nonland card is left in hand.";

/** The 95% half-width in z of a binomial proportion. */
export const Z95 = 1.96;
/** The largest m a figure has a column for. A figure this wide fits a page; a column per mana up to the most any game made would not. The last column is P(at least 10), CUMULATIVE: it holds every game with 10 or more, so nothing above 10 is dropped, it is only not split out.
 *  The page says so ("10+ means 10 or more"). The table ends at the largest m some game reached in either arm, so the last column is never one nobody made. */
export const MAX_MANA_SHOWN = 10;

function armOf(run: Pick<SimJson, "manaAt">, maxMana: number): ManaArm {
  const rows = manaPerTurn(run.manaAt);
  const trials = rows[0]?.trials ?? 0;
  if (rows.length === 0 || trials === 0) throw new Error("a mana arm needs at least one turn and one trial");
  const turns = rows.map((r, i): ManaTurn => {
    if (r.trials !== trials) throw new Error(`turn ${i + 1} has ${r.trials} samples, turn 1 has ${trials}`);
    const atLeast = Array.from({ length: maxMana }, (_, k): ManaCell => manaCellOf(r.atLeastCount[k + 1] ?? 0, trials));
    return { turn: r.turn, atLeast, median: r.median, p25: r.p25, p75: r.p75 };
  });
  return { trials, turns };
}

/** The largest mana any trial of either arm reached, capped at `MAX_MANA_SHOWN`: the figure shows m up to it. */
function maxManaOf(runs: readonly Pick<SimJson, "manaAt">[]): number {
  let top = 1;
  for (const r of runs) for (const col of r.manaAt) for (const v of col) if (v > top) top = v;
  return Math.min(MAX_MANA_SHOWN, Math.floor(top));
}

/** Builds the pair, or throws. Both arms are required by the type; the runtime check is for JSON that lost one. The two arguments are the pair's two runs: `SimPairResult.greedy` and `.holdUp`. */
export function manaPairOf(pair: { seed: number; greedy: Pick<SimJson, "manaAt"> & { unhandled?: readonly { clause: number; card: string }[]; needsOpponents?: readonly unknown[] }; holdUp: Pick<SimJson, "manaAt"> }): ManaPair {
  const { greedy, holdUp } = pair;
  if (!greedy || !holdUp) throw new Error("a mana figure is a pair: greedy and hold-up together, never one arm");
  const maxMana = maxManaOf([greedy, holdUp]);
  const g = armOf(greedy, maxMana), h = armOf(holdUp, maxMana);
  if (g.trials !== h.trials || g.turns.length !== h.turns.length) throw new Error("the two arms must have the same trial count and turn count");
  const share = greedy.unhandled && greedy.needsOpponents ? { unhandledShare: { unhandled: greedy.unhandled.filter((u) => u.clause >= 0).length, cardLevel: new Set(greedy.unhandled.filter((u) => u.clause < 0).map((u) => u.card)).size, needsOpponents: greedy.needsOpponents.length } } : {};
  return { seed: pair.seed, ...share, maxMana, greedy: g, holdUp: h };
}

/** The 95% half-width, in probability, of P(at least m) at a cell: 1.96 times the binomial standard error at the trial count.
 *  The larger of the two arms' standard errors, so the test is not eased by whichever arm sits near 0 or 1. */
export function halfWidth(pair: ManaPair, turn: number, m: number): number {
  const n = pair.greedy.trials;
  const var1 = (a: ManaArm): number => { const p = a.turns[turn - 1]!.atLeast[m - 1]!.p; return p * (1 - p); };
  return Z95 * Math.sqrt(Math.max(var1(pair.greedy), var1(pair.holdUp)) / n);
}

/** The signed gap greedy minus hold-up at a cell, in probability. */
export function armGap(pair: ManaPair, turn: number, m: number): number {
  return pair.greedy.turns[turn - 1]!.atLeast[m - 1]!.p - pair.holdUp.turns[turn - 1]!.atLeast[m - 1]!.p;
}

/** Do the arms differ by more than the CI at this cell? (turn and m are 1-based.) */
export function armsDiffer(pair: ManaPair, turn: number, m: number): boolean {
  return Math.abs(armGap(pair, turn, m)) > halfWidth(pair, turn, m);
}

/** The cell where the gap exceeds its CI by the most (gap minus half-width), or null if no cell does. */
export function widestDifference(pair: ManaPair): { turn: number; m: number; gapPp: number; halfWidthPp: number } | null {
  let best: { turn: number; m: number; gapPp: number; halfWidthPp: number; excess: number } | null = null;
  for (const t of pair.greedy.turns) for (let m = 1; m <= pair.maxMana; m++) {
    const gap = Math.abs(armGap(pair, t.turn, m)), hw = halfWidth(pair, t.turn, m);
    if (gap > hw && (best === null || gap - hw > best.excess)) best = { turn: t.turn, m, gapPp: 100 * gap, halfWidthPp: 100 * hw, excess: gap - hw };
  }
  return best && { turn: best.turn, m: best.m, gapPp: best.gapPp, halfWidthPp: best.halfWidthPp };
}
