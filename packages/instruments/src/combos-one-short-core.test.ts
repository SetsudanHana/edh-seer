import { expect, test } from "vitest";
import { distinct, median, sameCombos } from "./combos-one-short-core.js";

test("median of an odd, an even and an empty list", () => {
  expect(median([3, 1, 2])).toBe(2);
  expect(median([4, 1, 2, 3])).toBe(2.5);
  expect(median([])).toBe(0);
});

test("sameCombos compares card sets and results, in order, with multiplicity", () => {
  const a = { cards: ["B", "A"], result: "x" }, b = { cards: ["A", "B"], result: "x" }, c = { cards: ["A", "B"], result: "y" };
  expect(sameCombos([a], [b])).toBe(true);
  expect(sameCombos([a], [c])).toBe(false);
  expect(sameCombos([a, a], [b])).toBe(false);
  expect(sameCombos([a, c], [c, a])).toBe(false);
});

test("distinct keeps the first row of each combo, in order", () => {
  const a = { cards: ["B", "A"], result: "x" }, b = { cards: ["A", "B"], result: "x" }, c = { cards: ["C"], result: "x" };
  expect(distinct([a, c, b])).toEqual([a, c]);
});
