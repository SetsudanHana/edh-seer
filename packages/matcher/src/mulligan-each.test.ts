import { describe, expect, test } from "vitest";
import { pCanPayByTurn, pCanPayByTurnEach } from "./mulligan.js";

/** Class tables by bitmask over the colours: index m is the library cards whose membership is m, class 0 the cards of none of them. */
const TWO = [71, 2, 21, 5];
const THREE = [66, 6, 7, 8, 3, 4, 3, 2];

describe("pCanPayByTurnEach: the joint and each colour alone, one walk of the hands", () => {
  const alone = (pips: readonly number[], i: number): number[] => pips.map((q, j) => (j === i ? q : 0));

  test("the joint is exactly pCanPayByTurn, and each colour alone is within 1e-12 of pCanPayByTurn with the other pips at 0: 2 and 3 colours, turns 3, 5, 6", () => {
    for (const turn of [3, 5, 6]) {
      for (const [table, pips] of [[TWO, [1, 1]], [TWO, [2, 1]], [THREE, [1, 1, 1]], [THREE, [1, 2, 2]]] as const) {
        const r = pCanPayByTurnEach(table, pips, turn);
        expect(r.joint).toEqual(pCanPayByTurn(table, pips, turn));
        expect(r.each).toHaveLength(pips.length);
        pips.forEach((_, i) => expect(Math.abs(r.each[i]! - pCanPayByTurn(table, alone(pips, i), turn))).toBeLessThan(1e-12));
      }
    }
  }, 300000);

  test("a one-colour table: joint and each alone are the same number", () => {
    const r = pCanPayByTurnEach([79, 20], [2], 4);
    expect(r.joint).toEqual(pCanPayByTurn([79, 20], [2], 4));
    expect(Math.abs(r.each[0]! - r.joint)).toBeLessThan(1e-12);
  });
});
