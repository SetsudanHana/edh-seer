import { expect, test } from "vitest";
import { histogramMedian, preconSimView, bandText } from "./precon-sim.js";
import { SIM_FIXTURE } from "./precon-sim-fixture.js";
import { quantiles } from "@edh-seer/matcher/goldfish";

const cell = (arm: "greedy" | "holdUp", id: string, turn?: number): string => preconSimView(SIM_FIXTURE).rows.find((r) => r.id === id && (turn === undefined || r.turn === turn))![arm];

test("the headline cells, for both arms: the turns the brief names", () => {
  const v = preconSimView(SIM_FIXTURE);
  expect(v.rows.map((r) => `${r.id}@${r.turn}`)).toEqual(["mana-6@6", "cards@8", "nothing-4@4", "nothing-8@8", "held-answer@8", "held-protection@8", "lands-2@5", "payable@8"]);
  expect([cell("greedy", "mana-6"), cell("holdUp", "mana-6")]).toEqual(["57%", "50%"]);
  expect([cell("greedy", "cards"), cell("holdUp", "cards")]).toEqual(["14", "13"]);
  expect([cell("greedy", "nothing-4"), cell("holdUp", "nothing-8")]).toEqual(["25%", "25%"]);
  expect([cell("greedy", "held-answer"), cell("holdUp", "held-answer")]).toEqual(["20%", "50%"]);
  expect([cell("greedy", "held-protection"), cell("holdUp", "held-protection")]).toEqual([">99%", "<1%"]);
  expect([cell("greedy", "lands-2"), cell("holdUp", "lands-2")]).toEqual(["60%", "60%"]);
  expect([cell("greedy", "payable"), cell("holdUp", "payable")]).toEqual(["70% to under 75%", "65% to under 70%"]);
});

test("the histogram median is the report's own rule (the sorted sample's value at floor(n / 2))", () => {
  for (const hist of [[0, 3, 4], [5], [1, 1], [2, 0, 3, 1], [0, 0, 7, 0, 1]]) {
    const sample = hist.flatMap((c, k) => new Array<number>(c).fill(k));
    expect(histogramMedian(hist)).toBe(quantiles(sample).median);
  }
});

test("the shares go through the mana figure's rounding: 29 and not 28 for 570 of 2,000", () => {
  const sim = structuredClone(SIM_FIXTURE);
  sim.arms.greedy.mana.atLeast[5]![6] = 570;
  expect(preconSimView(sim).rows[0]!.greedy).toBe("29%");
});

test("the unhandled abilities carry their classes, and the card-level row is a card, not an ability", () => {
  const v = preconSimView(SIM_FIXTURE);
  expect(v.notRun).toBe("Not run: 3 abilities the engine reads but does not use in these games (1 benefit, 1 drawback, 1 unknown), and 1 that waits for an opponent's action. 1 card has triggers or text the tagger could not read.");
  expect(v.unread).toBe("1 card is unread and played as plain cards with no abilities (one with a required extra cost stays in hand): Odd Card.");
});

test("a deck with nothing unhandled prints no 'Not run' line", () => {
  const sim = { ...structuredClone(SIM_FIXTURE), read: { unread: [], landsByType: [], unhandled: [], needsOpponents: [] } };
  const v = preconSimView(sim);
  expect([v.notRun, v.unread]).toEqual([null, "Every card in the deck was read."]);
});

test("a short run omits the cells past its last turn rather than inventing them", () => {
  const sim = { ...structuredClone(SIM_FIXTURE), turns: 5 };
  expect(preconSimView(sim).rows.map((r) => r.id)).toEqual(["nothing-4", "lands-2"]);
});

test("the band text", () => { expect([bandText(0), bandText(13), bandText(20)]).toEqual(["0% to under 5%", "65% to under 70%", "100%"]); });
