import { expect, it } from "vitest";
import type { PlanGraph, PlanReport } from "@edh-seer/matcher/deck-plan";
import { addTotals, checkDeck, checkGroups, groupCheckVerdict, NO_TOTALS } from "./three-group-check-core.js";

const report: PlanReport = {
  cards: [{ name: "A" }, { name: "B" }, { name: "Tax" }, { name: "Forest" }, { name: "New" }, { name: "Comp", isCompanion: true }],
  quantities: { Forest: 4 },
  axis: [{ tag: "token", weight: 1 }],
  edges: [{ a: "A", b: "B", reasons: [{ tag: "token" }, { tag: "dies:creature" }] }],
};
const graph: PlanGraph = { nodes: ["A", "B", "Tax", "Forest", "New", "Comp"].map((id) => ({ id, types: id === "Forest" ? ["land"] : ["creature"], cmc: 1 })) };
const state = (n: string) => (n === "B" ? "unread" as const : n === "New" ? undefined : "grammar-read" as const);
const kinds = (n: string) => (n === "Tax" ? ["tax"] : []);
const unknownKinds = (n: string) => (n === "Tax" ? undefined : kinds(n));

it("a sound deck has no violation under the inferred plan, a pin and no plan, and its totals are hand-counted", () => {
  const r = checkDeck("d", report, graph, state, kinds);
  expect(r.violations).toEqual([]);
  // 8 cards: B unread + New no state = 2 unread (1 of them no state); Tax and Forest x4 role = 5; A is the only Read card.
  expect(r.totals).toEqual({ cards: 8, unread: 2, noState: 1, noKinds: 0, role: 5, read: 1 });
});

it("totals add up across decks", () => {
  const t = checkDeck("d", report, graph, state, kinds).totals;
  expect(addTotals(addTotals(NO_TOTALS, t), t)).toEqual({ cards: 16, unread: 4, noState: 2, noKinds: 0, role: 10, read: 2 });
});

it("the groups do not depend on the plan: their totals are the same with no plan", () => {
  expect(checkGroups("d", "no plan", report, graph, null, state, kinds).totals).toEqual(checkDeck("d", report, graph, state, kinds).totals);
});

it("the verdict fails on a violation and on no decks, and passes otherwise", () => {
  expect(groupCheckVerdict({ decks: 3, violations: [] }).code).toBe(0);
  expect(groupCheckVerdict({ decks: 3, violations: ["x"] }).code).toBe(1);
  expect(groupCheckVerdict({ decks: 0, violations: [] }).code).toBe(1);
});

it("a card with unknown ability kinds and no edges is Unread and counted in noKinds, and the partition still sums", () => {
  const r = checkDeck("d", report, graph, state, unknownKinds);
  expect(r.violations).toEqual([]);
  expect(r.totals).toEqual({ cards: 8, unread: 3, noState: 1, noKinds: 1, role: 4, read: 1 });
});
