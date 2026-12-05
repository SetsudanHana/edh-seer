import { expect, test } from "vitest";
import { checkDeck, distributionOf, summaryLine } from "./bracket-facts-core.js";

const bracket = (o: Partial<{ gameChangers: string[]; infiniteCombos: number; cheapCombos: { cards: string[]; result: string; manaValue: number }[] }> = {}) =>
  ({ band: "3" as const, gameChangers: [], infiniteCombos: 0, cheapCombos: [], reasons: [], ...o });
const cheap = { cards: ["A", "B"], result: "Infinite mana", manaValue: 3 };

test("a deck whose counts match report.bracket has no problem, and its counts are read off the combos", () => {
  const { problems, counts } = checkDeck("d", {
    combos: [{ cards: ["A", "B"], result: "Infinite mana" }, { cards: ["A", "B", "C"], result: "Infinite life" }, { cards: ["A", "C"], result: "Gain life" }],
    bracket: bracket({ gameChangers: ["X"], infiniteCombos: 2, cheapCombos: [cheap] }),
  });
  expect(problems).toEqual([]);
  expect(counts).toEqual({ id: "d", gameChangers: 1, infinite: 2, twoCard: 1, cheap: 1 });
});

test("a differing infinite count, a cheap combo outside the two-card set, and a differing cheap count are each reported", () => {
  const combos = [{ cards: ["A", "B", "C"], result: "Infinite mana" }];
  const out = checkDeck("d", { combos, bracket: bracket({ infiniteCombos: 2, cheapCombos: [cheap] }) }).problems;
  expect(out.some((p) => /infinite combos: section 1, report.bracket 2/.test(p))).toBe(true);
  expect(out.some((p) => /not in the two-card set/.test(p))).toBe(true);
  expect(out.some((p) => /cheap two-card combos: section 1/.test(p))).toBe(false);
  const fewer = checkDeck("d", { combos: [{ cards: ["A", "B"], result: "Infinite mana" }], bracket: bracket({ infiniteCombos: 1 }) });
  expect(fewer.problems).toEqual([]);
  const names = checkDeck("d", { combos: [], bracket: bracket({ gameChangers: ["Q"] }) });
  expect(names.problems).toEqual([]);
});

test("a report with no bracket is a problem, not a crash", () => {
  expect(checkDeck("d", { combos: [], bracket: undefined }).problems).toEqual(["d: report.bracket is absent"]);
});

test("the distribution and the summary line", () => {
  expect(distributionOf([0, 0, 3, 1, 0])).toEqual({ decks: 2, median: 0, max: 3 });
  expect(distributionOf([])).toEqual({ decks: 0, median: 0, max: 0 });
  const line = summaryLine(2, [], [{ id: "a", gameChangers: 2, infinite: 1, twoCard: 1, cheap: 1 }, { id: "b", gameChangers: 0, infinite: 0, twoCard: 0, cheap: 0 }]);
  expect(line).toBe("bracket-facts-check: 2 decks, 0 disagreements with report.bracket; Game Changers 1 decks hold some (median 2, max 2); infinite combos 1 decks hold some (median 1, max 1); two-card 1 decks hold some (median 1, max 1); cheap two-card 1 decks hold some (median 1, max 1)");
});
