import { expect, it } from "vitest";
import type { PlanGraph } from "@edh-seer/matcher/deck-plan";
import { orbitData, type OrbitReport } from "@edh-seer/matcher/orbit-data";
import { addTotals, checkOrbit, checkOrbitDeck, NO_TOTALS, orbitCheckVerdict } from "./orbit-data-check-core.js";

const reason = (from: string, to: string, tag: string, text: string) => ({ tag, text, producer: from, consumer: to });
const report: OrbitReport = {
  commanders: ["A"],
  cards: [{ name: "A" }, { name: "B" }, { name: "C" }, { name: "Comp", isCompanion: true }],
  axis: [{ tag: "token", weight: 1 }],
  edges: [
    { a: "A", b: "B", reasons: [reason("A", "B", "token", "A makes a token for B"), reason("A", "B", "dies:creature", "when A dies, B triggers")] },
    { a: "B", b: "C", reasons: [reason("B", "C", "token", "B makes a token for C")] },
    { a: "Comp", b: "A", reasons: [reason("Comp", "A", "token", "Comp x A")] },
  ],
};
const graph: PlanGraph = { nodes: ["A", "B", "C", "Comp"].map((id) => ({ id, types: ["creature"], cmc: 1 })) };
const state = (n: string) => (n === "B" ? "model-read" as const : "grammar-read" as const);
const kinds = () => [] as string[];

it("a sound deck has no violation under the inferred plan, a pin and no plan, and its totals are hand-counted", () => {
  const r = checkOrbitDeck("d", report, graph, state, kinds);
  expect(r.violations).toEqual([]);
  // A-B: token (model: B is model-read) and dies (unread); B-C: token (model); Comp-A: token (grammar). Plan token: 3 on-plan.
  expect(r.totals).toEqual({ edges: 4, grammar: 1, model: 2, unread: 1, onPlan: 3, pairs: 3, groups: 0, cards: 4 });
});

it("totals add up across decks", () => {
  const t = checkOrbitDeck("d", report, graph, state, kinds).totals;
  expect(addTotals(addTotals(NO_TOTALS, t), t).edges).toBe(8);
});

it("with no plan there is no on-plan figure", () => {
  const r = checkOrbit("d", "no plan", report, graph, null, state, kinds);
  expect(r.violations).toEqual([]);
  expect(r.data.totals.onPlan).toBeUndefined();
});

it("a builder that ignores the least-read rule, or leaks on-plan with no plan, is caught", () => {
  const allGrammar: typeof orbitData = (i) => { const d = orbitData(i); return { ...d, pairs: d.pairs.map((p) => ({ ...p, edges: p.edges.map((e) => ({ ...e, read: "grammar" as const })) })) }; };
  const bad = checkOrbit("d", "x", report, graph, null, state, kinds, allGrammar);
  expect(bad.violations.some((v) => v.includes("least-read rule"))).toBe(true);
  const leaky: typeof orbitData = (i) => { const d = orbitData(i); return { ...d, pairs: d.pairs.map((p) => ({ ...p, edges: p.edges.map((e) => ({ ...e, onPlan: true })) })) }; };
  expect(checkOrbit("d", "x", report, graph, null, state, kinds, leaky).violations.some((v) => v.includes("no plan"))).toBe(true);
  const overlap: typeof orbitData = (i) => { const d = orbitData(i); return { ...d, readShare: { ...d.readShare, grammar: [...d.readShare.grammar, "B"] } }; };
  expect(checkOrbit("d", "x", report, graph, null, state, kinds, overlap).violations.some((v) => v.includes("more than one"))).toBe(true);
});

it("the verdict fails on a violation and on no decks, and passes otherwise", () => {
  expect(orbitCheckVerdict({ decks: 3, violations: [] }).code).toBe(0);
  expect(orbitCheckVerdict({ decks: 3, violations: ["x"] }).code).toBe(1);
  expect(orbitCheckVerdict({ decks: 0, violations: [] }).code).toBe(1);
});

it("an edge with an unread end is unread, and the recompute agrees with the module", () => {
  const r = checkOrbit("d", "x", report, graph, null, (n) => (n === "C" ? "unread" : state(n)), kinds);
  expect(r.violations).toEqual([]);
  expect(r.data.pairs.find((p) => p.a === "B" && p.b === "C")!.edges[0]!.read).toBe("unread");
});
