import { expect, test } from "vitest";
import { deckPlan, knownPlanTags, pairTags, pickerTags, pinOf, sortCards, SORT_KEYS, type PlanGraph, type PlanReport } from "./deck-plan.js";
import { planFromTags } from "./on-plan.js";

/** A HAND-BUILT DECK (#1925). Physical cards:
 *    Ayara (creature, 3)  Altar (artifact, 1)  Fell the Profane // Fell Mire (instant 4 // land)  Bloodghast (creature, 2)
 *    Viscera Seer (creature, 1)  Lonely Sliver (creature, 5, no edges)  Forest x3 (land)  Lurrus (the companion).
 *  Edges are FACE-level, as `report.edges` has them (a=`Fell the Profane` front, `Fell Mire` back). */
const FELL = "Fell the Profane // Fell Mire";
const r = (...tags: string[]) => tags.map((tag) => ({ tag }));
const report: PlanReport = {
  cards: [
    { name: "Ayara" }, { name: "Altar" },
    { name: "Fell the Profane", cardName: FELL }, { name: "Fell Mire", cardName: FELL },
    { name: "Bloodghast" }, { name: "Viscera Seer" }, { name: "Lonely Sliver" }, { name: "Forest" },
    { name: "Lurrus", isCompanion: true },
  ],
  quantities: { Forest: 3 },
  axis: [
    { tag: "dies:creature", weight: 0.5 }, { tag: "sacrifice:creature", weight: 1 }, { tag: "token", weight: 0.2 },
    { tag: "enters:land", weight: 0.1 }, { tag: "graveyard-recursion:any", weight: 0.05 }, { tag: "zero", weight: 0 },
  ],
  edges: [
    { a: "Ayara", b: "Altar", reasons: r("fodder:creature", "sacrifice:creature") },
    { a: "Altar", b: "Ayara", reasons: r("sacrifice:creature") },                 // the other direction: the same tag, once
    { a: "Ayara", b: "Fell the Profane", reasons: r("dies:creature", "dies:creature") },
    { a: "Ayara", b: "Fell Mire", reasons: r("enters:land") },                    // the second face of the same card: joins the pair
    { a: "Fell the Profane", b: "Fell Mire", reasons: r("enters:land", "dies:creature") }, // two faces of one card: not an edge
    { a: "Fell Mire", b: "Bloodghast", reasons: r("enters:land") },
    { a: "Ayara", b: "Lurrus", reasons: r("sacrifice:creature", "dies:creature") }, // the companion: nobody's
    { a: "Ayara", b: "Forest", reasons: r("token") },                              // a land is a partner though it is no row
    { a: "Bloodghast", b: "Viscera Seer", reasons: r("dies:creature", "token") },
  ],
};
const node = (id: string, types: string[], cmc: number, extra: object = {}) => ({ id, types, cmc, ...extra });
const graph: PlanGraph = {
  nodes: [
    node("Ayara", ["creature"], 3), node("Altar", ["artifact"], 1),
    node(FELL, ["instant"], 4, { cardName: FELL }), node(`face:1:${FELL}`, ["land"], 4, { cardName: FELL, face: 1 }),
    node("Bloodghast", ["creature"], 2), node("Viscera Seer", ["creature"], 1), node("Lonely Sliver", ["creature"], 5),
    node("Forest", ["land"], 0), node("Lurrus", ["creature"], 3), node("token:Goblin", ["creature"], 0, { isToken: true }),
  ],
};

const by = (rows: { name: string }[]) => Object.fromEntries(rows.map((x) => [x.name, x]));

test("a pair's tags are the union over both directions and every face; a same-card edge and the companion are not counted", () => {
  const pairs = [...pairTags(report).values()].map((p) => `${p.a} | ${p.b}: ${[...p.tags].sort().join(",")}`).sort();
  expect(pairs).toEqual([
    `Altar | Ayara: fodder:creature,sacrifice:creature`,
    `Ayara | Bloodghast`.replace("Bloodghast", FELL) + ": dies:creature,enters:land",
    `Ayara | Forest: token`,
    `Bloodghast | ${FELL}: enters:land`,
    `Bloodghast | Viscera Seer: dies:creature,token`,
  ].sort());
});

test("under the inferred plan every row and the deck totals are the hand-counted numbers", () => {
  const plan = pinOf(report, "").plan!;
  const d = deckPlan(report, graph, plan);
  expect(d.unplaced).toEqual([]);
  expect(by(d.cards)).toEqual({
    Ayara: { name: "Ayara", copies: 1, edges: 5, onPlan: 3, partners: 3, manaValue: 3 },
    Altar: { name: "Altar", copies: 1, edges: 2, onPlan: 2, partners: 1, manaValue: 1 },
    [FELL]: { name: FELL, copies: 1, edges: 3, onPlan: 1, partners: 2, manaValue: 4 },
    Bloodghast: { name: "Bloodghast", copies: 1, edges: 3, onPlan: 1, partners: 2, manaValue: 2 },
    "Viscera Seer": { name: "Viscera Seer", copies: 1, edges: 2, onPlan: 1, partners: 1, manaValue: 1 },
    "Lonely Sliver": { name: "Lonely Sliver", copies: 1, edges: 0, onPlan: 0, partners: 0, manaValue: 5 },
  });
  expect(d.cards.some((c) => c.name === "Forest" || c.name === "Lurrus")).toBe(false);
  expect(d.totals).toEqual({ pairs: 5, edges: 8, onPlan: 4 });
  // fodder:creature reads both parents (sacrifice:creature, dies:creature), so it is carried by each.
  expect(d.planTags).toEqual([
    { tag: "sacrifice:creature", weight: 1, percent: 100, edges: 2 },
    { tag: "dies:creature", weight: 0.5, percent: 50, edges: 3 },
  ]);
  for (const c of d.cards) expect(c.onPlan!).toBeLessThanOrEqual(c.edges);
  expect(d.totals.onPlan!).toBeLessThanOrEqual(d.totals.edges);
});

test("a pin replaces the inferred plan; a pinned tag with no edge gives 0, and an empty pin is no plan", () => {
  const token = deckPlan(report, graph, planFromTags(["token"]));
  expect(by(token.cards)["Ayara"]).toMatchObject({ edges: 5, onPlan: 1 });
  expect(by(token.cards)["Bloodghast"]).toMatchObject({ edges: 3, onPlan: 1 });
  expect(token.totals).toEqual({ pairs: 5, edges: 8, onPlan: 2 });

  const none = pinOf(report, "?plan=graveyard-recursion%3Aany");
  expect(none.pin).toEqual(["graveyard-recursion:any"]);
  const zero = deckPlan(report, graph, none.plan);
  expect(zero.cards.map((c) => c.onPlan)).toEqual(zero.cards.map(() => 0));
  expect(zero.totals.onPlan).toBe(0);
  expect(zero.totals.edges).toBe(8);

  const empty = pinOf(report, "?plan=");
  expect(empty.pin).toEqual([]);
  expect(empty.plan).toBeNull();
  const d = deckPlan(report, graph, empty.plan);
  expect(d.cards.map((c) => c.onPlan)).toEqual(d.cards.map(() => null));
  expect(d.totals.onPlan).toBeNull();
  expect(by(d.cards)["Ayara"]).toMatchObject({ edges: 5, partners: 3 });
  // plan-tag rows do not depend on the active plan
  expect(d.planTags).toEqual(deckPlan(report, graph, planFromTags(["token"])).planTags);
});

test("no pin at all is the inferred plan; unknown tags are listed and ignored; known tags are the axis (above 0) and the edge tags", () => {
  expect(pinOf(report, "").pin).toBeNull();
  const p = pinOf(report, "?plan=token,nope,zero");
  expect(p.pin).toEqual(["token"]);
  expect(p.unknown).toEqual(["nope", "zero"]);
  const known = knownPlanTags(report);
  expect(known.has("fodder:creature")).toBe(true);
  expect(known.has("graveyard-recursion:any")).toBe(true);
  expect(known.has("zero")).toBe(false);
  expect(pickerTags(report).map((t) => t.tag)).toEqual(["sacrifice:creature", "dies:creature", "token", "enters:land", "graveyard-recursion:any"]);
});

test("the companion's edges count toward nobody, and a card with no front node is listed, not guessed", () => {
  const d = deckPlan(report, { nodes: graph.nodes.filter((n) => n.id !== "Altar") }, planFromTags(["sacrifice:creature"]));
  expect(d.unplaced).toEqual(["Altar"]);
  expect(by(d.cards)["Ayara"]).toMatchObject({ edges: 5, partners: 3 });   // still 3 partners: the Altar is a partner though it is no row
  expect(by(d.cards)["Altar"]).toBeUndefined();
});

const orderOf = (rows: ReturnType<typeof sortCards>) => rows.map((c) => c.name);
test("each sort key gives the hand-ordered list, and a shuffled input sorts identically", () => {
  const rows = deckPlan(report, graph, pinOf(report, "").plan).cards;
  const want = {
    edges: ["Ayara", "Bloodghast", FELL, "Altar", "Viscera Seer", "Lonely Sliver"],
    "on-plan": ["Ayara", "Altar", "Bloodghast", FELL, "Viscera Seer", "Lonely Sliver"],
    name: ["Altar", "Ayara", "Bloodghast", FELL, "Lonely Sliver", "Viscera Seer"],
    "mana-value": ["Altar", "Viscera Seer", "Bloodghast", "Ayara", FELL, "Lonely Sliver"],
  } as const;
  expect(SORT_KEYS).toEqual(Object.keys(want));
  for (const key of SORT_KEYS) {
    expect(orderOf(sortCards(rows, key)), key).toEqual(want[key]);
    for (let seed = 1; seed <= 20; seed++) {
      const shuffled = [...rows];
      let s = seed;
      for (let i = shuffled.length - 1; i > 0; i--) { s = (s * 48271) % 2147483647; const j = s % (i + 1); [shuffled[i], shuffled[j]] = [shuffled[j]!, shuffled[i]!]; }
      expect(orderOf(sortCards(shuffled, key)), `${key} seed ${seed}`).toEqual(want[key]);
    }
  }
});

/** TOKEN-BORNE RELATIONS (#1925): since faces-as-nodes the direct maker -> payoff edge is dropped on purpose; the relation lives on maker -> token and
 *  token -> payoff. As `redundancy-static.ts` reads it, a token node's edge to a deck card C gives every maker M != C of that token the edge's tags on (M, C). */
const imp = (tag: string, extra: object = {}) => ({ tag, ...extra });
const tokenReport: PlanReport = {
  cards: [{ name: "Maker One" }, { name: "Maker Two" }, { name: "Payoff" }, { name: "Both" }, { name: "Comp", isCompanion: true }],
  axis: [{ tag: "create-token:goblin", weight: 1 }, { tag: "scales:creature", weight: 0.5 }],
  tokenNodes: [
    { name: "Goblin", madeBy: ["Maker One", "Maker Two", "Both", "Comp"] },
    { name: "Imp", madeBy: ["Maker One"] },
  ],
  edges: [
    { a: "Maker One", b: "Goblin", reasons: [imp("creates:goblin")] },                                                  // maker -> token: the maker is a maker, skipped
    { a: "Goblin", b: "Payoff", reasons: [imp("enters:creature", { impliedProducer: true }), imp("create-token:goblin", { impliedProducer: true, producerIsToken: true })] },
    { a: "Goblin", b: "Both", reasons: [imp("enters:creature", { producerIsToken: true })] },                           // a maker that is also the payoff: skipped
    { a: "Goblin", b: "Imp", reasons: [imp("enters:creature", { producerIsToken: true })] },                           // token <-> token: skipped
    { a: "Imp", b: "Payoff", reasons: [imp("scales:creature", { scaling: "per-graveyard" }), imp("only-implied", { impliedProducer: true })] },
    { a: "Goblin", b: "Comp", reasons: [imp("enters:creature", { producerIsToken: true })] },                          // the companion: nobody's
  ],
};
const tokenGraph: PlanGraph = { nodes: ["Maker One", "Maker Two", "Payoff", "Both"].map((id) => ({ id, types: ["creature"], cmc: 1 })) };

test("a payoff's token edge credits the pair (maker, payoff) with the payoff's tags; makers are not linked to each other", () => {
  const pairs = [...pairTags(tokenReport).values()].map((p) => `${p.a} | ${p.b}: ${[...p.tags].sort().join(",")}`).sort();
  expect(pairs).toEqual([
    "Both | Payoff: create-token:goblin",
    "Maker One | Payoff: create-token:goblin,scales:creature~gy",
    "Maker Two | Payoff: create-token:goblin",
  ]);
  // "Both" makes the Goblin and is also its payoff: its own token edge is skipped, so it has no `enters:creature` pair with the other makers; it still reaches Payoff as a maker.
  // "only-implied" never counts, and no two makers share a pair.
});

test("token-credited edges reach the card rows and the plan row that was carried by none", () => {
  const d = deckPlan(tokenReport, tokenGraph, null);
  const rows = by(d.cards) as unknown as Record<string, { edges: number; partners: number }>;
  expect(rows["Payoff"]).toMatchObject({ edges: 4, partners: 3 });
  expect(rows["Maker One"]).toMatchObject({ edges: 2, partners: 1 });
  expect(rows["Both"]).toMatchObject({ edges: 1, partners: 1 });
  expect(d.planTags.find((t) => t.tag === "create-token:goblin")!.edges).toBe(3);
});

test("the tags a pin may name are the reasons' own tags, not the `~gy` spelling of the matrix", () => {
  const known = knownPlanTags(tokenReport);
  expect(known.has("scales:creature")).toBe(true);
  expect(known.has("scales:creature~gy")).toBe(false);
  expect(known.has("only-implied")).toBe(false);
  expect(pinOf(tokenReport, "?plan=scales:creature~gy").unknown).toEqual(["scales:creature~gy"]);
});
