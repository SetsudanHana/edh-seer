import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { orbitData, focusView, defaultFocus, type OrbitData, type OrbitReport, type OrbitGraph, type OrbitInput } from "./orbit-data.js";
import { threeGroups } from "./three-groups.js";
import { pairTags, type PlanGraph } from "./deck-plan.js";
import { planFromTags } from "./on-plan.js";
import { physicalCardsOf, type RecordRead } from "./record-read.js";
import { MIN_GROUP_LINKS, groupName } from "./link-groups.js";

type R = { tag: string; text: string; producer?: string; consumer?: string; producerIsToken?: boolean; consumerIsToken?: boolean; producerIsEmblem?: boolean; consumerIsEmblem?: boolean; repeatability?: string; scaling?: string };
const rs = (from: string, to: string, tag: string, text = `${from} ${tag} ${to}`, extra: Partial<R> = {}): R => ({ tag, text, producer: from, consumer: to, ...extra });
const edge = (a: string, b: string, ...reasons: R[]) => ({ a, b, reasons });
const node = (id: string, extra: object = {}) => ({ id, types: ["creature"], cmc: 1, typeLine: "Creature", ...extra });

const STATE: Record<string, RecordRead> = { Model1: "model-read", Unread1: "unread" };
const readStateOf = (n: string): RecordRead | undefined => (n === "Nostate" ? undefined : STATE[n] ?? "grammar-read");
const effectKindsOf = (n: string): readonly string[] | undefined => (n === "Tax" ? ["tax"] : []);

function fixture(over: Partial<OrbitReport> = {}, planTags: string[] | null = ["token"]): OrbitInput {
  const report: OrbitReport = {
    commanders: ["Cmdr"],
    cards: [{ name: "Cmdr" }, { name: "Gram1" }, { name: "Model1" }, { name: "Unread1" }, { name: "Front" , cardName: "Front // Back" }, { name: "Back", cardName: "Front // Back" },
      { name: "Tax" }, { name: "Forest" }, { name: "Comp", isCompanion: true }],
    quantities: { Forest: 3 },
    tokenNodes: [{ name: "Goblin", madeBy: ["Gram1", "Model1"] }, { name: "Orphan" }],
    axis: [{ tag: "token", weight: 1 }],
    edges: [
      // model + grammar pair: one grammar-read edge, one model edge: the pair is model.
      edge("Gram1", "Model1", rs("Gram1", "Model1", "token", "Gram1 makes a token for Model1"), rs("Gram1", "Model1", "dies:creature", "when Gram1 dies, Model1 triggers")),
      // two reasons share a tag on one pair: one edge, the unread one wins
      edge("Cmdr", "Gram1", rs("Cmdr", "Gram1", "token", "z later text"), rs("Gram1", "Cmdr", "token", "a first text, Cmdr triggers")),
      // faces: front and back of one card are one node; their own edge is dropped
      edge("Front", "Back", rs("Front // Back", "Front // Back", "token")),
      edge("Back", "Cmdr", rs("Front // Back", "Cmdr", "dies:creature")),
      // companion is a node
      edge("Comp", "Cmdr", rs("Comp", "Cmdr", "token", "Comp x Cmdr", { repeatability: "static" })),
      // a token node
      edge("Gram1", "Goblin", rs("Gram1", "Goblin", "token", "Gram1 makes Goblin", { consumerIsToken: true, repeatability: "oneshot" })),
      edge("Goblin", "Cmdr", rs("Goblin", "Cmdr", "dies:creature", "Goblin dies", { producerIsToken: true, repeatability: "triggered" })),
      edge("Orphan", "Cmdr", rs("Orphan", "Cmdr", "dies:creature", "Orphan dies", { producerIsToken: true })),
    ],
    ...over,
  };
  const graph: OrbitGraph = { nodes: [node("Cmdr", { typeLine: "Legendary Creature", artCrop: "art" }), node("Gram1"), node("Model1"), node("Unread1"), node("Front // Back", { cardName: "Front // Back" }),
    node("face:1:Back", { cardName: "Front // Back", face: 1 }), node("Tax", { types: ["enchantment"] }), node("Forest", { types: ["land"], typeLine: "Basic Land" }), node("Comp")] };
  return { report, graph, readStateOf, effectKindsOf, plan: planTags === null ? null : planFromTags(planTags) };
}
const reverse = <T,>(a: readonly T[]): T[] => [...a].reverse();

describe("nodes and edges", () => {
  const d = orbitData(fixture());
  it("faces are one node, the companion and the tokens are nodes, ids are physical names", () => {
    expect(Object.keys(d.cards).sort()).toEqual(["Cmdr", "Comp", "Forest", "Front // Back", "Gram1", "Model1", "Tax", "Unread1", "token:Goblin", "token:Orphan"]);
    expect(d.cards["Cmdr"]).toMatchObject({ name: "Cmdr", isCommander: true, isToken: false, isLand: false, art: "art" });
    expect(d.cards["Forest"]!.isLand).toBe(true);
    expect(d.cards["token:Goblin"]).toMatchObject({ name: "Goblin", isToken: true });
  });
  it("an edge between two faces of one card is dropped; the faces' other edges land on the one node", () => {
    expect(d.pairs.some((p) => p.a === p.b)).toBe(false);
    const p = d.pairs.find((x) => x.a === "Cmdr" && x.b === "Front // Back")!;
    expect(p.edges.map((e) => e.tag)).toEqual(["dies:creature"]);
    expect(d.pairs.flatMap((x) => x.edges).some((e) => e.from === e.to)).toBe(false);
  });
  it("the companion is a node with its edge", () => {
    expect(d.pairs.find((p) => p.a === "Cmdr" && p.b === "Comp")!.edges).toHaveLength(1);
    expect(d.cards["Comp"]).toBeDefined();
  });
  it("several reasons with one tag on one pair are one edge, the first text in sorted order, either direction", () => {
    const p = d.pairs.find((x) => x.a === "Cmdr" && x.b === "Gram1")!;
    expect(p.edges).toHaveLength(1);
    expect(p.edges[0]).toMatchObject({ from: "Cmdr", to: "Gram1", text: "z later text" });
  });
  it("totals.edges is the sum over pairs", () => {
    expect(d.totals.edges).toBe(d.pairs.reduce((n, p) => n + p.edges.length, 0));
  });
});

describe("read marks (G1, least-read)", () => {
  const d = orbitData(fixture());
  const mark = (a: string, b: string, tag: string) => d.pairs.find((p) => p.a === a && p.b === b)!.edges.find((e) => e.tag === tag)!.read;
  it("a model-read end gives a model edge, grammar ends a grammar edge", () => {
    expect(mark("Gram1", "Model1", "token")).toBe("model");
    expect(mark("Cmdr", "Comp", "token")).toBe("grammar");
  });
  it("a reason whose text ends in triggers is unread whatever the cards", () => {
    expect(mark("Gram1", "Model1", "dies:creature")).toBe("unread");
  });
  it("an edge with an unread end is unread: an unread card, a token with unread makers, a token with none", () => {
    const f = fixture();
    f.report = { ...f.report, edges: [...f.report.edges, edge("Unread1", "Cmdr", rs("Unread1", "Cmdr", "token", "Unread1 feeds Cmdr"))] };
    const u = orbitData(f);
    expect(u.pairs.find((p) => p.a === "Cmdr" && p.b === "Unread1")!.edges[0]!.read).toBe("unread");
    expect(mark("Cmdr", "token:Orphan", "dies:creature")).toBe("unread");
    const g = fixture();
    g.report = { ...g.report, tokenNodes: [{ name: "Goblin", madeBy: ["Unread1"] }] };
    expect(orbitData(g).pairs.find((p) => p.a === "Cmdr" && p.b === "token:Goblin")!.edges[0]!.read).toBe("unread");
  });
  it("the least-read of several reasons on one edge is its mark", () => {
    expect(mark("Cmdr", "Gram1", "token")).toBe("unread");
  });
  it("a pair with a model edge and a grammar edge has no grammar mark of its own: the edges are listed, the model edge is model", () => {
    const p = d.pairs.find((x) => x.a === "Gram1" && x.b === "Model1")!;
    expect(p.edges.map((e) => e.read).sort()).toEqual(["model", "unread"]);
  });
  it("a token takes the least-read state of its makers, and none is unread", () => {
    expect(d.cards["token:Goblin"]!.read).toBe("model");
    expect(d.cards["token:Orphan"]!.read).toBe("unread");
    expect(d.cards["Model1"]!.read).toBe("model");
    expect(d.cards["Nostate"]).toBeUndefined();
  });
  it("two token nodes of one name are one node whose makers are the union", () => {
    const f = fixture();
    f.report = { ...f.report, tokenNodes: [{ name: "Goblin", madeBy: ["Gram1"] }, { name: "Goblin", madeBy: ["Model1"] }] };
    expect(orbitData(f).cards["token:Goblin"]!.read).toBe("model");
  });
  it("a token edge with a model-read maker is model-read", () => {
    expect(mark("Gram1", "token:Goblin", "token")).toBe("model");
  });
  it("G1: grammar + model + unread = edges at every pair and the deck", () => {
    let all = 0;
    for (const p of d.pairs) { const n = p.edges.filter((e) => e.read === "grammar").length + p.edges.filter((e) => e.read === "model").length + p.edges.filter((e) => e.read === "unread").length; expect(n).toBe(p.edges.length); all += n; }
    expect(all).toBe(d.totals.edges);
  });
  it("a card with no read state is unread", () => {
    const f = fixture();
    f.report = { ...f.report, cards: [...f.report.cards, { name: "Nostate" }] };
    expect(orbitData(f).cards["Nostate"]!.read).toBe("unread");
  });
});

describe("an emblem is made by its planeswalker, as a token by its makers", () => {
  const withEmblem = (state: (n: string) => RecordRead | undefined = readStateOf, makers: string[] | null = ["Model1"]) => {
    const f = fixture();
    f.report = { ...f.report, tokenNodes: [{ name: "Walker Emblem", ...(makers ? { madeBy: makers } : {}) }],
      edges: [edge("Model1", "Walker Emblem", { ...rs("Model1", "Walker Emblem", "creates:emblem", "Model1 gives you an emblem"), consumerIsToken: true, consumerIsEmblem: true }),
        edge("Walker Emblem", "Gram1", { ...rs("Walker Emblem", "Gram1", "token", "emblem helps Gram1"), producerIsToken: true, producerIsEmblem: true })] };
    return orbitData({ ...f, readStateOf: state });
  };
  it("takes its makers' least-read state, is one node under the emblem: id, and its edges follow", () => {
    const d = withEmblem();
    expect(d.cards["emblem:Walker Emblem"]).toMatchObject({ isToken: true, read: "model" });
    expect(d.cards["token:Walker Emblem"]).toBeUndefined();
    // no phantom: the deck's cards plus the one emblem, and no other token (the fixture's own token nodes are replaced)
    expect(Object.keys(d.cards).filter((id) => id.includes("Emblem"))).toEqual(["emblem:Walker Emblem"]);
    expect(Object.keys(d.cards)).toHaveLength(new Set(["Cmdr", "Gram1", "Model1", "Unread1", "Front // Back", "Tax", "Forest", "Comp"]).size + 1);
    expect(d.pairs.find((p) => p.a === "Gram1" && p.b === "emblem:Walker Emblem")!.edges[0]!.read).toBe("model");
  });
  it("an emblem no reason names is still the emblem: node, from the graph, with the graph's type line", () => {
    const f = fixture();
    f.report = { ...f.report, tokenNodes: [{ name: "Walker Emblem", madeBy: ["Model1"] }], edges: [] };
    f.graph = { nodes: [...f.graph.nodes, { id: "emblem:Walker Emblem", isToken: true, types: ["emblem"], cmc: 0, typeLine: "Emblem — Walker" }] };
    const d = orbitData({ ...f, readStateOf });
    expect(d.cards["emblem:Walker Emblem"]).toMatchObject({ typeLine: "Emblem — Walker", isToken: true, read: "model" });
    expect(d.cards["token:Walker Emblem"]).toBeUndefined();
  });
  it("with no maker it is unread, and so are its edges", () => {
    const d = withEmblem(readStateOf, null);
    expect(d.cards["emblem:Walker Emblem"]!.read).toBe("unread");
    expect(d.pairs.find((p) => p.a === "Gram1" && p.b === "emblem:Walker Emblem")!.edges[0]!.read).toBe("unread");
  });
});

describe("repeat class", () => {
  const d = orbitData(fixture());
  it("comes from the reason's repeatability, the most repeating one of an edge, and is absent when none says", () => {
    const e = (a: string, b: string, tag: string) => d.pairs.find((p) => p.a === a && p.b === b)!.edges.find((x) => x.tag === tag)!;
    expect(e("Cmdr", "Comp", "token").repeat).toBe("static");
    expect(e("Gram1", "token:Goblin", "token").repeat).toBe("oneshot");
    expect("repeat" in e("Gram1", "Model1", "token")).toBe(false);
    expect("repeat" in e("Cmdr", "token:Orphan", "dies:creature")).toBe(false);
  });
});

describe("on-plan (G2)", () => {
  it("is absent, not false, when there is no plan, everywhere", () => {
    const d = orbitData(fixture({}, null));
    expect(d.totals.onPlan).toBeUndefined();
    expect(d.capabilities.plan).toBe(false);
    for (const p of d.pairs) for (const e of p.edges) expect("onPlan" in e).toBe(false);
  });
  it("is present and at most the edges for every pair, every card and the deck", () => {
    const d = orbitData(fixture());
    expect(d.capabilities.plan).toBe(true);
    let on = 0;
    const perCard = new Map<string, { e: number; o: number }>();
    for (const p of d.pairs) {
      const o = p.edges.filter((e) => e.onPlan === true).length;
      expect(o).toBeLessThanOrEqual(p.edges.length);
      expect(p.edges.every((e) => typeof e.onPlan === "boolean")).toBe(true);
      on += o;
      for (const id of [p.a, p.b]) { const c = perCard.get(id) ?? perCard.set(id, { e: 0, o: 0 }).get(id)!; c.e += p.edges.length; c.o += o; }
    }
    for (const c of perCard.values()) expect(c.o).toBeLessThanOrEqual(c.e);
    expect(d.totals.onPlan).toBe(on);
    expect(on).toBeGreaterThan(0);
    expect(on).toBeLessThan(d.totals.edges);
    for (const p of d.pairs) for (const e of p.edges) expect(e.onPlan).toBe(e.tag === "token");
  });
});

describe("groups", () => {
  const manyLinks = (tags: string[], n: number) => tags.flatMap((t) => Array.from({ length: n }, (_, i) => edge(`${t}-p${i}`, `${t}-q${i}`, rs(`${t}-p${i}`, `${t}-q${i}`, t))));
  const big = (tags: string[], n = MIN_GROUP_LINKS) => {
    const names = tags.flatMap((t) => Array.from({ length: n }, (_, i) => [`${t}-p${i}`, `${t}-q${i}`])).flat();
    return fixture({ cards: names.map((name) => ({ name })), edges: manyLinks(tags, n), quantities: {}, tokenNodes: [] });
  };
  it("seven tags with six links each make six deck groups, ranked by repeating links, then links, then tag", () => {
    const tags = ["dies:creature", "cast:creature", "enters:creature", "draw", "gain-life", "fodder:goblin", "sacrifice:creature"];
    const d = orbitData(big(tags));
    expect(d.groups).toHaveLength(6);
    expect(d.groups.map((g) => g.key)).toEqual([...tags].sort().slice(0, 6));
    expect(d.groups.every((g) => !g.helper)).toBe(true);
    expect(d.groups[0]!.hue).toBe("#1c8db7");
    expect(d.groups[0]!.name).toBe(groupName(d.groups[0]!.key));
  });
  it("five tags under six links make no group", () => {
    expect(orbitData(big(["draw"], MIN_GROUP_LINKS - 1)).groups).toEqual([]);
  });
  it("helper tags are capped at four, after the deck groups, in the helper hue", () => {
    const helpers = ["tutor", "prowess", "ramp-target:land", "recursion-target:creature", "static:cost-reduction"];
    const d = orbitData(big([...helpers, "draw"]));
    expect(d.groups.filter((g) => g.helper)).toHaveLength(4);
    expect(d.groups.map((g) => g.helper)).toEqual([false, true, true, true, true]);
    expect(d.groups.filter((g) => g.helper).every((g) => g.hue === "#6b5f7d")).toBe(true);
  });
  it("more repeating links ranks first", () => {
    const f = big(["draw", "gain-life"]);
    f.report = { ...f.report, edges: f.report.edges.map((e) => (e.reasons[0]!.tag === "gain-life" ? { ...e, reasons: e.reasons.map((r) => ({ ...r, repeatability: "oneshot" })) } : e)) };
    expect(orbitData(f).groups.map((g) => g.key)).toEqual(["draw", "gain-life"]);
  });
  it("a pair's group is the highest-ranked group among its edges' tags, else other", () => {
    const f = big(["draw", "gain-life"]);
    f.report = { ...f.report, cards: [...f.report.cards, { name: "X" }, { name: "Y" }, { name: "Z" }],
      edges: [...f.report.edges, edge("X", "Y", rs("X", "Y", "gain-life"), rs("X", "Y", "draw")), edge("X", "Z", rs("X", "Z", "lonely"))] };
    const d = orbitData(f);
    expect(d.groups.map((g) => g.key)).toEqual(["draw", "gain-life"]);
    expect(d.pairs.find((p) => p.a === "X" && p.b === "Y")!.group).toBe("draw");
    expect(d.pairs.find((p) => p.a === "X" && p.b === "Z")!.group).toBe("other");
  });
});

describe("focusView", () => {
  // A hand-built deck map, so every tie-break is exercised on its own. Group g holds P1..P6 (and T, a token); `h` is a second group.
  const card = (name: string, isToken = false) => ({ name, typeLine: "", isToken, isLand: false, isCommander: false, read: "grammar" as const });
  const e = (tag: string, onPlan?: boolean) => ({ from: "Hub", to: "x", tag, text: "", read: "grammar" as const, ...(onPlan === undefined ? {} : { onPlan }) });
  const pair = (b: string, group: string, tags: string[], onPlan?: boolean) => ({ a: "Hub", b, group, edges: tags.map((t) => e(t, onPlan)) });
  const mk = (): OrbitData => ({
    cards: Object.fromEntries([card("Hub"), ...["P1", "P2", "P3", "P4", "P5", "P6", "Q1", "Q2", "Q3", "Z", "Other"].map((n) => card(n)), { ...card("T", true) }].map((c) => [c.name, c])),
    groups: [{ key: "g", name: "G", hue: "", helper: false }, { key: "h", name: "H", hue: "", helper: false }],
    pairs: [
      pair("P1", "g", ["common", "rare1"]), pair("P2", "g", ["common", "rare2"]),   // 2 edges each; specificity decides? no: rare1 in 1 pair, rare2 in 1 pair: degree decides
      pair("P3", "g", ["common"]), pair("P4", "g", ["rare1"]),                       // 1 edge: P4's tag is shared with P1 only (2 pairs), common is in 4 pairs
      pair("P5", "g", ["common"]), pair("P6", "g", ["common"]),                      // equal on all three but name... P5 degree 4 beats P6
      pair("Z", "h", ["zed"]), pair("T", "g", ["tok"]),
      pair("Other", "other", ["common"]),
      ...["Q1", "Q2", "Q3"].map((q) => ({ a: "P5", b: q, group: "other", edges: [e("q")] })),
      { a: "P2", b: "Q1", group: "other", edges: [e("q")] },
    ],
    totals: { edges: 0 }, threeGroup: {} as never, readShare: { grammar: [], model: [], unread: [] },
    capabilities: { walk: "in-place", plan: false, deck: true, repeat: true }, dropped: { reasons: 0, examples: [] },
  });
  const ids = (d: OrbitData, g: string) => focusView(d, "Hub").groups.find((x) => x.key === g)!.partners.map((p) => p.id);

  it("orders by edge count, then rarer link, then degree, then name, group by group", () => {
    const d = mk();
    // edges: P1,P2 (2) first. rare1 sits on 2 pairs (P1, P4), rare2 on 1 (P2): P2's rarest tag is rarer, so P2 before P1.
    // 1 edge: T's `tok` (1 pair) is rarest; P4's `rare1` (2 pairs); then `common` (7 pairs): P5 (degree 5) > P3, P6 (degree 1) by name.
    expect(ids(d, "g")).toEqual(["P2", "P1", "T", "P4", "P5", "P3", "P6"]);
    expect(ids(d, "h")).toEqual(["Z"]);
    expect(ids(d, "other")).toEqual(["Other"]);
  });
  it("a tie on edges, specificity and degree falls to the name, whatever the input order", () => {
    const d = mk();
    const flipped: OrbitData = { ...d, pairs: reverse(d.pairs) };
    expect(focusView(flipped, "Hub")).toEqual(focusView(d, "Hub"));
    expect(ids(d, "g").slice(-2)).toEqual(["P3", "P6"]);
  });
  it("groups come in group order, other last, empty ones left out", () => {
    expect(focusView(mk(), "Hub").groups.map((g) => g.key)).toEqual(["g", "h", "other"]);
  });
  it("gives the focus's own totals, partners split into cards and tokens", () => {
    const v = focusView(mk(), "Hub");
    expect(v.edges).toBe(2 + 2 + 1 + 1 + 1 + 1 + 1 + 1 + 1);
    expect(v.partners).toEqual({ cards: 8, tokens: 1 });
    expect("onPlan" in v).toBe(false);
  });
  it("on-plan is the sum of the on-plan edges and at most edges, per partner and for the focus", () => {
    const d = mk();
    d.totals = { edges: 0, onPlan: 0 };
    d.pairs = d.pairs.map((p, i) => ({ ...p, edges: p.edges.map((x, j) => ({ ...x, onPlan: j === 0 && i % 2 === 0 })) }));
    const v = focusView(d, "Hub");
    for (const p of v.groups.flatMap((g) => g.partners)) expect(p.onPlan!).toBeLessThanOrEqual(p.edges);
    expect(v.onPlan!).toBeLessThanOrEqual(v.edges);
    expect(v.onPlan).toBe(d.pairs.filter((p, i) => p.a === "Hub" && i % 2 === 0).length);
  });
  it("an unknown focus is an empty view", () => {
    expect(focusView(mk(), "Nobody")).toMatchObject({ edges: 0, groups: [] });
  });
  it("built from a deck, the order does not depend on the input order", () => {
    const f = fixture();
    const g: OrbitInput = { ...f, report: { ...f.report, cards: reverse(f.report.cards), edges: reverse(f.report.edges).map((x) => ({ ...x, a: x.b, b: x.a, reasons: reverse(x.reasons) })) } };
    const a = orbitData(f), b = orbitData(g);
    expect({ ...b, threeGroup: 0 }).toEqual({ ...a, threeGroup: 0 });
    expect(focusView(b, "Cmdr")).toEqual(focusView(a, "Cmdr"));
  });
});

describe("defaultFocus", () => {
  it("is the commander, the lowest name of several", () => {
    const f = fixture();
    expect(defaultFocus(orbitData(f))).toBe("Cmdr");
    const g = fixture({ commanders: ["Model1", "Gram1"] });
    expect(defaultFocus(orbitData(g))).toBe("Gram1");
  });
  it("without a commander it is the card with the most edges, then the name", () => {
    const d = orbitData(fixture({ commanders: [] }));
    expect(defaultFocus(d)).toBe("Cmdr");
    const e = orbitData(fixture({ commanders: [], edges: [edge("B", "A", rs("B", "A", "t")), edge("C", "D", rs("C", "D", "t"))], cards: ["A", "B", "C", "D"].map((name) => ({ name })), tokenNodes: [], quantities: {} }));
    expect(defaultFocus(e)).toBe("A");
  });
  it("is undefined for an empty deck", () => {
    expect(defaultFocus(orbitData(fixture({ cards: [], edges: [], tokenNodes: [], commanders: [] })))).toBeUndefined();
  });
});

describe("threeGroup and readShare", () => {
  it("G3: threeGroup is the three-groups module's output, unchanged", () => {
    const f = fixture();
    const d = orbitData(f);
    expect(d.threeGroup).toEqual(threeGroups(f.report, f.graph as PlanGraph, f.readStateOf, f.effectKindsOf, f.plan));
  });
  it("G8: readShare is disjoint and covers every physical card, and not the companion or a token", () => {
    const f = fixture();
    const d = orbitData(f);
    const all = [...d.readShare.grammar, ...d.readShare.model, ...d.readShare.unread];
    expect(new Set(all).size).toBe(all.length);
    expect([...all].sort()).toEqual(physicalCardsOf(f.report).map((c) => c.name).sort());
    expect(d.readShare.model).toEqual(["Model1"]);
    expect(d.readShare.unread).toEqual(["Unread1"]);
  });
  it("capabilities", () => {
    expect(orbitData(fixture()).capabilities).toEqual({ walk: "in-place", plan: true, deck: true, repeat: true });
  });
});

describe("consistency with the plan table's pair tags", () => {
  it("every direct card-card edge's tag is among pairTags' tags for that pair", () => {
    const f = fixture();
    const d = orbitData(f);
    const pt = pairTags(f.report);
    for (const p of d.pairs) {
      if (p.a.startsWith("token:") || p.b.startsWith("token:") || p.a === "Comp" || p.b === "Comp") continue;
      const t = pt.get(`${p.a}\u0000${p.b}`);
      expect(t, `${p.a}/${p.b}`).toBeDefined();
      for (const e of p.edges) expect(t!.raw.has(e.tag)).toBe(true);
    }
  });
});

describe("purity", () => {
  const stripped = (file: string) => readFileSync(new URL(file, import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
  const src = stripped("./orbit-data.ts");
  it("imports none of the judging layer", () => {
    const specs = [...src.matchAll(/\bfrom\s*["']([^"']+)["']/g)].map((m) => m[1]!);
    expect(specs.length).toBeGreaterThan(0);
    for (const banned of ["engine-model", "orbit-model", "cut-list", "suggest-static", "findings", "verdict", "score-band"]) {
      expect(specs.filter((s) => s.includes(banned)), banned).toEqual([]);
    }
  });
  it("reads neither a card's score nor a pair's strength, in any spelling, here or in link-groups", () => {
    for (const code of [src, stripped("./link-groups.ts")]) {
      expect(code).not.toMatch(/\bscore\b/);
      expect(code).not.toMatch(/pairStrength/);
    }
  });
  it("the scan itself sees the spellings it must", () => {
    for (const bad of ["c.score", "c['score']", "const { score } = c", "pairStrength(p)"]) expect(`${bad}`).toMatch(/\bscore\b|pairStrength/);
    expect("// a score\n/* score */".replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "")).not.toMatch(/\bscore\b/);
  });
});
