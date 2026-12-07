import { describe, expect, test } from "vitest";
import { wholePercent } from "@edh-seer/matcher/sim-mana-per-turn";
import { armGap, armsDiffer, halfWidth, manaPairOf, widestDifference, Z95 } from "./mana-pair.js";

/** A run with `manaAt` columns only: the model reads nothing else. */
const run = (...cols: number[][]) => ({ manaAt: cols });
const rep = (v: number, n: number): number[] => Array.from({ length: n }, () => v);

describe("mana pair model", () => {
  test("P(at least m) in whole percents, median and quartiles in whole mana", () => {
    const col = [...rep(1, 3), ...rep(2, 3), 3, 4, 5, 6, 7, 8, 9, 10].slice(0, 12); // 12 samples: 1,1,1,2,2,2,3,4,5,6,7,8
    const pair = manaPairOf({ seed: 7, greedy: run(col), holdUp2: run(col) });
    const t = pair.greedy.turns[0]!;
    expect(pair.maxMana).toBe(8);
    expect(t.atLeast[0]!.pct).toBe(100);
    expect(t.atLeast[1]!.pct).toBe(75); // 9 of 12
    expect(t.atLeast[7]!.pct).toBe(8); // 1 of 12 = 8.33 -> 8
    expect(t).toMatchObject({ p25: 2, median: 3, p75: 6 });
    expect(Object.values(t.atLeast).every((c) => Number.isInteger(c.pct))).toBe(true);
    expect(t.atLeast[7]!.count).toBe(1);
  });
  test("rounding: halves go up", () => {
    const col = [...rep(2, 1), ...rep(1, 7)]; // P(>=2) = 1/8 = 12.5 -> 13
    expect(manaPairOf({ seed: 1, greedy: run(col), holdUp2: run(col) }).greedy.turns[0]!.atLeast[1]!.pct).toBe(13);
  });
  test("rounding is from the integer count, half up: 570 of 2,000 is 29, not 28", () => {
    const col = [...rep(2, 570), ...rep(1, 1430)];
    expect(manaPairOf({ seed: 1, greedy: run(col), holdUp2: run(col) }).greedy.turns[0]!.atLeast[1]!.pct).toBe(29);
    for (const [c, want] of [[290, 15], [570, 29], [1130, 57], [1150, 58]] as const) {
      const k = [...rep(2, c), ...rep(1, 2000 - c)];
      expect(manaPairOf({ seed: 1, greedy: run(k), holdUp2: run(k) }).greedy.turns[0]!.atLeast[1]!.pct, `${c}/2000`).toBe(want);
    }
  });
  test("the model agrees with 4.5b's wholePercent for every count at 400, 1,000 and 2,000 trials", () => {
    for (const n of [400, 1000, 2000]) for (let c = 1; c <= n; c++) {
      const k = [...rep(2, c), ...rep(1, n - c)];
      const cell = manaPairOf({ seed: 1, greedy: run(k), holdUp2: run(k) }).greedy.turns[0]!.atLeast[1]!;
      expect(cell.count).toBe(c);
      if (cell.pct !== wholePercent(c, n)) throw new Error(`${c}/${n}: ${cell.pct} vs ${wholePercent(c, n)}`);
    }
  });
  test("a pair cannot be built from one arm", () => {
    const col = [1, 2, 3];
    // @ts-expect-error both arms are required by the type
    const noHold = () => manaPairOf({ seed: 1, greedy: run(col) });
    // @ts-expect-error both arms are required by the type
    const noGreedy = () => manaPairOf({ seed: 1, holdUp2: run(col) });
    expect(noHold).toThrow(/never one arm/);
    expect(noGreedy).toThrow(/never one arm/);
    expect(() => manaPairOf({ seed: 1, greedy: run(col), holdUp2: null as never })).toThrow(/never one arm/);
  });
  test("arms with different trial counts or no trials are refused", () => {
    expect(() => manaPairOf({ seed: 1, greedy: run([1, 2]), holdUp2: run([1, 2, 3]) })).toThrow(/same trial count/);
    expect(() => manaPairOf({ seed: 1, greedy: run([]), holdUp2: run([]) })).toThrow(/at least one/);
  });
  test("the CI is 1.96 binomial standard errors at the trial count", () => {
    const n = 400;
    const g = [...rep(2, 200), ...rep(1, 200)], h = rep(1, n);
    const pair = manaPairOf({ seed: 1, greedy: run(g), holdUp2: run(h) });
    expect(halfWidth(pair, 1, 2)).toBeCloseTo(Z95 * Math.sqrt(0.25 / n), 12);
    expect(armGap(pair, 1, 2)).toBeCloseTo(0.5, 12);
    expect(armsDiffer(pair, 1, 2)).toBe(true);
  });
  test("a gap inside the CI is not a difference; a gap just outside it is", () => {
    const n = 1000, hw = Z95 * Math.sqrt(0.25 / n); // 3.1 pp at p = 0.5
    const mk = (k: number): number[] => [...rep(2, k), ...rep(1, n - k)];
    const within = manaPairOf({ seed: 1, greedy: run(mk(500)), holdUp2: run(mk(500 - 20)) });
    const beyond = manaPairOf({ seed: 1, greedy: run(mk(500)), holdUp2: run(mk(500 - 40)) });
    expect(hw).toBeGreaterThan(0.02);
    expect(armsDiffer(within, 1, 2)).toBe(false);
    expect(armsDiffer(beyond, 1, 2)).toBe(true);
    expect(widestDifference(within)).toBeNull();
    expect(widestDifference(beyond)).toMatchObject({ turn: 1, m: 2 });
  });
});
