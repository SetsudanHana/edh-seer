/** MANA PER TURN, the summary of one run (rebuild unit 4.5b; spec D1 3.2). `manaAt[t - 1]` is one sample per trial: the mana the board could tap on turn t before the profile spends it.
 *
 *  Per turn: P(mana >= m) for m = 0..the most mana any game made that turn (so the row ends where the data ends and carries no cap of its own), and the p25 / median / p75 of the samples (`quantiles`, the report's own). The shares are EXACT (a count over the trials); the
 *  counts are kept so a presentation step can round WITHOUT going through a float (`wholePercent`). Rounding is that step, never this one. */
import { quantiles } from "../goldfish.js";

export interface ManaTurn {
  turn: number;
  trials: number;
  /** `atLeastCount[m]` = games that made at least m mana; index 0 is every game. Length is max seen + 1. */
  atLeastCount: number[];
  /** `atLeast[m]` = `atLeastCount[m] / trials`, exact. */
  atLeast: number[];
  /** The most mana any game made on this turn. */
  max: number;
  p25: number; median: number; p75: number;
}

/** One run's mana per turn, T1..T`manaAt.length`. */
export function manaPerTurn(manaAt: readonly (readonly number[])[]): ManaTurn[] {
  return manaAt.map((col, i) => {
    const n = col.length;
    let max = 0;
    for (const v of col) if (v > max) max = v;
    // A histogram by whole mana (a sample is a count of mana, so an integer), then its tail sums.
    const hist = new Array<number>(max + 1).fill(0);
    for (const v of col) hist[Math.max(0, Math.floor(v))]!++;
    const atLeastCount = new Array<number>(max + 1).fill(0);
    let tail = 0;
    for (let m = max; m >= 0; m--) { tail += hist[m]!; atLeastCount[m] = tail; }
    const q = quantiles(col);
    return { turn: i + 1, trials: n, atLeastCount, atLeast: atLeastCount.map((c) => (n === 0 ? 0 : c / n)), max, p25: q.p25, median: q.median, p75: q.p75 };
  });
}

/** A share as whole percents, half up, from the COUNT and the trials in integers: 28.5 % is 29, whatever the float of 0.285 * 100 is. PRESENTATION ONLY. */
export function wholePercent(count: number, trials: number): number {
  if (trials <= 0) return 0;
  return Math.floor((200 * count + trials) / (2 * trials));
}

/** One turn's row in whole percents, for a page. */
export function wholePercents(t: ManaTurn): number[] { return t.atLeastCount.map((c) => wholePercent(c, t.trials)); }

/** P(mana >= m) at turn `turn` (1-based) from the summary: 0 above the most seen, exact. */
export function shareAtLeast(rows: readonly ManaTurn[], m: number, turn: number): number {
  const r = rows[turn - 1];
  if (!r) return 0;
  return m <= 0 ? (r.trials === 0 ? 0 : 1) : m > r.max ? 0 : r.atLeast[m]!;
}
