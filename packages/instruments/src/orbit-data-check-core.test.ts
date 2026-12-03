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
  expect(r.totals).toEqual({ edges: 4, grammar: 1, model: 2, unread: 1, onPlan: 3, pairs: 3, groups: 0, cards: 4, dropped: 0 });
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

it("a builder that drops an edge or a whole pair is caught", () => {
  const dropEdge: typeof orbitData = (i) => { const d = orbitData(i); return { ...d, pairs: d.pairs.map((p, n) => (n === 0 ? { ...p, edges: p.edges.slice(1) } : p)) }; };
  expect(checkOrbit("d", "x", report, graph, null, state, kinds, dropEdge).violations.some((v) => v.includes("the report gives"))).toBe(true);
  const dropPair: typeof orbitData = (i) => { const d = orbitData(i); return { ...d, pairs: d.pairs.slice(1) }; };
  expect(checkOrbit("d", "x", report, graph, null, state, kinds, dropPair).violations.some((v) => v.includes("the data lacks"))).toBe(true);
});

it("a scales:* graveyard edge is checked under its planKey", () => {
  const r: OrbitReport = { ...report, edges: [{ a: "A", b: "B", reasons: [
    { ...reason("A", "B", "scales:x", "A counts B"), scaling: "per-graveyard" }, { ...reason("A", "B", "scales:x", "A counts B on board"), scaling: "per-permanent" }] }] };
  const out = checkOrbit("d", "x", r, graph, null, state, kinds);
  expect(out.violations).toEqual([]);
  expect(out.data.pairs[0]!.edges).toHaveLength(2);
});

it("a reason naming a card that is no node is counted, and fails the verdict", () => {
  const r: OrbitReport = { ...report, edges: [...report.edges, { a: "A", b: "Ghost", reasons: [reason("A", "Ghost", "token", "A makes Ghost")] }] };
  const out = checkOrbit("d", "x", r, graph, null, state, kinds);
  expect(out.violations).toEqual([]);
  expect(out.totals.dropped).toBe(1);
  expect(out.data.dropped.examples).toEqual(["A -> Ghost (token)"]);
  expect(orbitCheckVerdict({ decks: 1, violations: [], dropped: 1 }).code).toBe(1);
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

it("an emblem takes its planeswalker's read state in the module and in the recompute alike", () => {
  const r: OrbitReport = { ...report, tokenNodes: [{ name: "B Emblem", madeBy: ["B"] }], edges: [
    { a: "B", b: "B Emblem", reasons: [{ ...reason("B", "B Emblem", "creates:emblem", "B gives you an emblem"), consumerIsToken: true, consumerIsEmblem: true }] },
    { a: "B Emblem", b: "A", reasons: [{ ...reason("B Emblem", "A", "token", "the emblem helps A"), producerIsToken: true, producerIsEmblem: true }] }] };
  const out = checkOrbit("d", "x", r, { nodes: [...graph.nodes, { id: "emblem:B Emblem", types: ["emblem"], cmc: 0 }] }, null, state, kinds);
  expect(out.violations).toEqual([]);
  expect(out.data.cards["emblem:B Emblem"]!.read).toBe("model");
  expect(out.totals.model).toBe(2);
});

it("an emblem no reason names is the emblem: node alone, and a builder that adds a token: twin or a node the graph lacks is caught", () => {
  const r: OrbitReport = { ...report, tokenNodes: [{ name: "Walker Emblem", madeBy: ["B"] }] };
  const g: PlanGraph = { nodes: [...graph.nodes, { id: "emblem:Walker Emblem", types: ["emblem"], cmc: 0 }] };
  expect(checkOrbit("d", "x", r, g, null, state, kinds).violations).toEqual([]);
  const twin: typeof orbitData = (i) => { const d = orbitData(i); return { ...d, cards: { ...d.cards, "token:Walker Emblem": { ...d.cards["emblem:Walker Emblem"]! } } }; };
  const bad = checkOrbit("d", "x", r, g, null, state, kinds, twin).violations;
  expect(bad.some((v) => v.includes("both a token: and an emblem: node"))).toBe(true);
  expect(bad.some((v) => v.includes("token:Walker Emblem") && v.includes("the graph does not have"))).toBe(true);
  // the same emblem with no graph node: the module has nothing to name it from, so the node it builds is a token the graph lacks
  const noGraph = checkOrbit("d", "x", r, graph, null, state, kinds).violations;
  expect(noGraph.some((v) => v.includes("token:Walker Emblem") && v.includes("the graph does not have"))).toBe(true);
});
