import { expect, it } from "vitest";
import { deckPlan, type PlanGraph, type PlanReport } from "@edh-seer/matcher/deck-plan";
import { planFromTags } from "@edh-seer/matcher/on-plan";
import { checkDeck, checkPlan, planCheckVerdict } from "./plan-table-check-core.js";

const report: PlanReport = {
  cards: [{ name: "A" }, { name: "B" }, { name: "C" }],
  axis: [{ tag: "sacrifice:creature", weight: 1 }, { tag: "token", weight: 0.4 }],
  edges: [
    { a: "A", b: "B", reasons: [{ tag: "fodder:creature" }, { tag: "token" }] },
    { a: "B", b: "C", reasons: [{ tag: "dies:creature" }] },
  ],
};
const graph: PlanGraph = { nodes: ["A", "B", "C"].map((id) => ({ id, types: ["creature"], cmc: 1 })) };

it("a sound deck has no violation under the inferred plan or the one-tag pin", () => {
  const r = checkDeck("d", report, graph);
  expect(r).toEqual({ violations: [], rows: 3, pinned: true, unplaced: [] });
});

it("a table whose on-plan count exceeds its edges, or whose deck total does, is named", () => {
  const d = deckPlan(report, graph, planFromTags(["token"]));
  expect(checkPlan("d", "x", d)).toEqual([]);
  const bad = { ...d, cards: d.cards.map((c) => (c.name === "A" ? { ...c, onPlan: c.edges + 1 } : c)), totals: { ...d.totals, onPlan: d.totals.edges + 1 } };
  expect(checkPlan("d", "x", bad)).toEqual([
    "d [x] A: 3 on-plan edges > 2 edges",
    "d [x] deck: 4 on-plan edges > 3 edges",
  ]);
});

it("the verdict fails on a violation and on no decks, and passes otherwise", () => {
  expect(planCheckVerdict({ decks: 3, violations: [], unplaced: [] }).code).toBe(0);
  expect(planCheckVerdict({ decks: 3, violations: ["x"], unplaced: [] }).code).toBe(1);
  expect(planCheckVerdict({ decks: 0, violations: [], unplaced: [] }).code).toBe(1);
});

it("a card with no front node is reported by name, never silently left out of the table", () => {
  const r = checkDeck("d", report, { nodes: graph.nodes.filter((n) => n.id !== "B") });
  expect(r.unplaced).toEqual(["B"]);
  expect(r.rows).toBe(2);
});

it("the verdict fails on an unplaced card", () => {
  const v = planCheckVerdict({ decks: 3, violations: [], unplaced: ["d: B"] });
  expect(v.code).toBe(1);
  expect(v.reasons.join(" ")).toMatch(/1 cards? with no front node/);
  expect(planCheckVerdict({ decks: 3, violations: [], unplaced: [] }).code).toBe(0);
});
