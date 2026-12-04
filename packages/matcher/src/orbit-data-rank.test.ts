import { describe, expect, it } from "vitest";
import { focusView, type OrbitData, type OrbitPair } from "./orbit-data.js";

/** The two optional fields a source with its own order may set (#1935): `OrbitCard.rank` and `OrbitPair.lead`. The deck adapter sets neither, and its order is unchanged. */
const card = (name: string, extra: object = {}) => ({ name, typeLine: "", isToken: false, isLand: false, isCommander: false, read: "grammar" as const, ...extra });
const pair = (b: string, edges = 1, extra: Partial<OrbitPair> = {}): OrbitPair => ({
  a: "A", b, group: "g", edges: Array.from({ length: edges }, () => ({ from: "A", to: b, tag: "t", text: "x", read: "grammar" as const })), ...extra,
});
const data = (cards: OrbitData["cards"], pairs: OrbitPair[]): OrbitData => ({
  cards, pairs, groups: [{ key: "g", name: "g", hue: "#000", helper: false }], totals: { edges: 0 },
  capabilities: { walk: "navigate", plan: false, deck: false, repeat: false }, dropped: { reasons: 0, examples: [] },
});

describe("rank", () => {
  const cards = { A: card("A"), Z: card("Z", { rank: 1 }), M: card("M", { rank: 2 }), B: card("B", { rank: 3 }) };
  it("orders equal-edge partners by rank, not by name", () => {
    const fv = focusView(data(cards, [pair("B"), pair("M"), pair("Z")]), "A");
    expect(fv.groups[0]!.partners.map((p) => p.id)).toEqual(["Z", "M", "B"]);
  });
  it("edges still come first", () => {
    const fv = focusView(data(cards, [pair("B", 3), pair("M"), pair("Z")]), "A");
    expect(fv.groups[0]!.partners.map((p) => p.id)).toEqual(["B", "Z", "M"]);
  });
  it("without a rank on both it is degree, then name, as before", () => {
    const fv = focusView(data({ A: card("A"), Z: card("Z"), M: card("M"), B: card("B") }, [pair("Z"), pair("M"), pair("B")]), "A");
    expect(fv.groups[0]!.partners.map((p) => p.id)).toEqual(["B", "M", "Z"]);
  });
});

describe("lead", () => {
  it("a leading pair is a partner but adds no edge, no on-plan and no card to the focus's counts", () => {
    const d = data({ A: card("A"), P: card("P"), Q: card("Q") }, [pair("P", 1, { lead: true }), pair("Q", 2)]);
    const fv = focusView(d, "A");
    expect(fv.edges).toBe(2);
    expect(fv.partners).toEqual({ cards: 1, tokens: 0 });
    expect(fv.groups[0]!.partners.map((p) => p.id).sort()).toEqual(["P", "Q"]);
  });
});
