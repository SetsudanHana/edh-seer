import { describe, expect, test } from "vitest";
import { pCanPayByTurn, pCanPayByTurnMany } from "./mulligan.js";

/** Class tables by bitmask over the colours: index m is the library cards whose membership is m, class 0 the cards of none of them. */
const TWO = [71, 2, 21, 5];
const THREE = [99 - 31, 6, 7, 8, 3, 4, 3, 0].map((n, i) => (i === 7 ? 2 : n)).map((n, i, a) => (i === 0 ? 99 - a.slice(1).reduce((x, y) => x + y, 0) : n));

describe("pCanPayByTurnMany walks the hands once and prices several need vectors", () => {
  test("a one-element need list equals pCanPayByTurn exactly", () => {
    for (const turn of [1, 3, 6]) for (const need of [[1, 1], [2, 1], [1, 0], [0, 2]]) {
      expect(pCanPayByTurnMany(TWO, [need], turn)).toEqual([pCanPayByTurn(TWO, need, turn)]);
    }
  });

  test("each need vector equals pCanPayByTurn within 1e-12: the joint and each colour alone, 2 and 3 colours, turns 3, 5, 6", () => {
    const alone = (pips: number[]): number[][] => pips.map((p, i) => pips.map((q, j) => (j === i ? q : 0)));
    for (const turn of [3, 5, 6]) {
      for (const [table, pips] of [[TWO, [1, 1]], [TWO, [2, 1]], [THREE, [1, 1, 1]], [THREE, [1, 2, 2]]] as const) {
        const needs = [[...pips], ...alone([...pips])];
        const many = pCanPayByTurnMany(table, needs, turn);
        expect(many).toHaveLength(needs.length);
        needs.forEach((need, k) => expect(Math.abs(many[k]! - pCanPayByTurn(table, need, turn))).toBeLessThan(1e-12));
      }
    }
  }, 300000);

  test("no need vectors, no probabilities", () => {
    expect(pCanPayByTurnMany(TWO, [], 3)).toEqual([]);
  });
});
