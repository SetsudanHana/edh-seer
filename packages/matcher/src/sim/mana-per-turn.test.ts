import { describe, expect, test } from "vitest";
import { pAtLeastMana, quantiles } from "../goldfish.js";
import { manaPerTurn, shareAtLeast, wholePercent, wholePercents } from "./mana-per-turn.js";

describe("manaPerTurn", () => {
  const manaAt = [[0, 1, 1, 1], [1, 2, 2, 5], []];
  const rows = manaPerTurn(manaAt);
  test("P(>= m) runs from 0 to the most seen, exactly, and equals the report's pAtLeastMana", () => {
    expect(rows[0]!.atLeast).toEqual([1, 0.75]);
    expect(rows[1]!.atLeast).toEqual([1, 1, 0.75, 0.25, 0.25, 0.25]);
    expect(rows[1]!.max).toBe(5);
    for (let t = 1; t <= 2; t++) for (let m = 0; m <= 6; m++) expect(shareAtLeast(rows, m, t)).toBe(pAtLeastMana({ manaAt } as never, m, t));
  });
  test("quartiles are the report's own, and an empty turn is all zeros", () => {
    expect([rows[1]!.p25, rows[1]!.median, rows[1]!.p75]).toEqual([quantiles(manaAt[1]!).p25, quantiles(manaAt[1]!).median, quantiles(manaAt[1]!).p75]);
    expect(rows[2]).toMatchObject({ trials: 0, atLeast: [0], max: 0, median: 0 });
  });
  test("rounding is a separate step: the shares stay exact, a half rounds up from the count", () => {
    expect(rows[0]!.atLeast[1]).toBe(0.75);
    expect(wholePercent(285, 1000)).toBe(29);
    expect(wholePercent(1, 3)).toBe(33);
    expect(wholePercent(2, 3)).toBe(67);
    expect(wholePercents(rows[1]!)).toEqual([100, 100, 75, 25, 25, 25]);
  });
});
