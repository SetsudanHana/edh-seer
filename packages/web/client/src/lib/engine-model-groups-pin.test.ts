import { describe, expect, test } from "vitest";
import { groupName, selectGroups } from "@edh-seer/matcher/link-groups";
import { buildEngineModel } from "./engine-model.js";
import type { CardGraph, DeckReport } from "../types.js";

/** THE GROUP RULE EXISTS TWICE (#1929): `buildEngineModel`'s loop (the current report) and `selectGroups` (the new report's orbit data). The current report's loop is
 *  not rewired, so this pins the two to each other: an edit to either side fails here. */
type Spec = { tag: string; links: number; oneshot?: number };
function build(specs: Spec[]) {
  const names = new Set<string>();
  const edges: unknown[] = [];
  const seen: { tag: string; oneshot: boolean }[] = [];
  for (const { tag, links, oneshot = 0 } of specs) {
    for (let i = 0; i < links; i++) {
      const producer = `${tag}-p${i}`, consumer = `${tag}-c${i}`;
      names.add(producer); names.add(consumer);
      const r = { tag, text: `${producer} ${tag} ${consumer}`, producer, consumer, repeatability: i < oneshot ? "oneshot" : "triggered" };
      edges.push({ a: producer, b: consumer, score: 1, reasons: [r] });
      seen.push({ tag, oneshot: i < oneshot });
    }
  }
  const report = { commanders: [], cards: [...names].map((name) => ({ name, score: 1 })), edges } as unknown as DeckReport;
  const graph = {
    nodes: [...names].map((n) => ({ id: n, label: n, copies: 1, types: ["creature"], subtypes: [], supertypes: [], colors: [], cmc: 2, roles: [] })),
    edges: [], undirectedReasons: 0, offDeckReasons: 0,
  } as unknown as CardGraph;
  const shared = selectGroups(seen).map((g) => ({ tag: g.tag, name: groupName(g.tag), helper: g.helper, hue: g.hue })).sort((x, y) => Number(x.helper) - Number(y.helper));
  const model = buildEngineModel(report, graph).groups.map((g) => ({ tag: g.tag, name: g.name, helper: g.helper, hue: g.hue }));
  return { model, shared };
}

describe("the current map's groups equal selectGroups over the same links", () => {
  test("seven deck tags (one cut by the cap) and six helper tags (two cut by the cap), with ties and oneshots", () => {
    const { model, shared } = build([
      { tag: "dies:creature", links: 9 }, { tag: "cast:creature", links: 9 }, { tag: "enters:creature", links: 8, oneshot: 3 }, { tag: "draw", links: 7 },
      { tag: "gain-life", links: 7, oneshot: 7 }, { tag: "fodder:goblin", links: 6 }, { tag: "sacrifice:creature", links: 6 }, { tag: "lonely", links: 5 },
      { tag: "tutor", links: 10 }, { tag: "prowess", links: 9 }, { tag: "ramp-target:land", links: 8 }, { tag: "recursion-target:creature", links: 7 },
      { tag: "static:cost-reduction", links: 6 }, { tag: "static:type-grant", links: 6, oneshot: 6 },
    ]);
    expect(shared.filter((g) => !g.helper)).toHaveLength(6);
    expect(shared.filter((g) => g.helper)).toHaveLength(4);
    expect(model).toEqual(shared);
  });
  test("a small deck: one group, the rest under the minimum", () => {
    const { model, shared } = build([{ tag: "draw", links: 6 }, { tag: "dies:creature", links: 5 }]);
    expect(shared).toHaveLength(1);
    expect(model).toEqual(shared);
  });
  test("no group at all", () => {
    const { model, shared } = build([{ tag: "draw", links: 3 }]);
    expect(shared).toEqual([]);
    expect(model).toEqual([]);
  });
});
