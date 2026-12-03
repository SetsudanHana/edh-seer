import { expect, test } from "vitest";
import { cardCounts, deckPlan, type PlanGraph, type PlanReport } from "./deck-plan.js";
import { planFromTags } from "./on-plan.js";
import { binOf, BINS, threeGroups, ROLE_ORDER } from "./three-groups.js";

/** A HAND-BUILT DECK (#1927). A card named `U_*` is unread (a partner that only supplies edges to the card it is named for). `Tax*` cards have a tax ability.
 *    UnreadTax (tax, unread)   Tax0 (tax, no edges)   Tax2 (tax, 2 edges)   Plain0 (no edges)   Wastes (land, no edges)   Fetch (land, 1 edge to a landfall card)
 *    Fell the Profane // Fell Mire (two faces, no edges)   Forest x5   Lurrus (companion)   NoState (no read state)   E1 E3 E5 E6 E10 E11 (that many edges each) */
const FELL = "Fell the Profane // Fell Mire";
const PLAN_TAGS = ["token", "dies:creature", "sacrifice:creature"];
const tags = (n: number, onPlan = 0) => Array.from({ length: n }, (_, i) => ({ tag: i < onPlan ? PLAN_TAGS[i]! : `x${i}` }));
const EDGE_CARDS: [string, number, number][] = [["E1", 1, 1], ["E3", 3, 1], ["E5", 5, 0], ["E6", 6, 2], ["E10", 10, 3], ["E11", 11, 1], ["Tax2", 2, 2], ["Fetch", 1, 1]];
const names = ["UnreadTax", "Tax0", "Plain0", "Wastes", "Fell the Profane", "Fell Mire", "Forest", "Lurrus", "NoState", ...EDGE_CARDS.flatMap(([n]) => [n, `U_${n}`])];
const report: PlanReport = {
  cards: names.map((name) => ({ name, ...(name === "Fell the Profane" || name === "Fell Mire" ? { cardName: FELL } : {}), ...(name === "Lurrus" ? { isCompanion: true } : {}) })),
  quantities: { Forest: 5 },
  axis: [{ tag: "token", weight: 1 }],
  edges: [
    ...EDGE_CARDS.map(([n, k, on]) => ({ a: n, b: `U_${n}`, reasons: tags(k, on) })),
    { a: "Lurrus", b: "Plain0", reasons: tags(4) },                                    // the companion's edges are nobody's
  ],
};
const node = (id: string, types: string[], extra: object = {}) => ({ id, types, cmc: 1, ...extra });
const graph: PlanGraph = {
  nodes: names.filter((n) => n !== "Fell Mire" && n !== "Fell the Profane").map((n) => node(n, ["Wastes", "Forest", "Fetch", "U_Fetch"].includes(n) ? ["land"] : ["creature"]))
    .concat([node(FELL, ["instant"], { cardName: FELL }), node(`face:1:${FELL}`, ["land"], { cardName: FELL, face: 1 })]),
};
const readStateOf = (n: string) => (n === "NoState" ? undefined : n === "UnreadTax" || n.startsWith("U_") ? "unread" as const : "grammar-read" as const);
const effectKindsOf = (n: string) => (n.includes("Tax") ? ["tax"] : n === "Plain0" ? ["ramp"] : []);
const plan = planFromTags(PLAN_TAGS);
const g = threeGroups(report, graph, readStateOf, effectKindsOf, plan);
const copiesOf = (es: { copies: number }[]) => es.reduce((n, e) => n + e.copies, 0);
const nameSet = (es: { name: string }[]) => es.map((e) => e.name);
const bin = (id: string) => g.read.bins.find((b) => b.id === id)!;

test("an unread tax card is Unread; a tax card with no edges is Role by design with the chip tax; with 2 edges it is a Read card in bin 2", () => {
  expect(nameSet(g.unread.cards)).toContain("UnreadTax");
  expect(nameSet(g.role.cards)).toContain("Tax0");
  expect(g.role.roles.find((r) => r.role === "tax")!.cards.map((c) => c.name)).toEqual(["Tax0"]);
  expect(nameSet(bin("2").cards)).toContain("Tax2");
  expect(nameSet(g.role.cards)).not.toContain("Tax2");
});

test("a read card with no edges and no role is in bin 0, even with a non-role ability kind", () => {
  expect(nameSet(bin("0").cards).sort()).toEqual(["Plain0", FELL].sort());
});

test("a land with no edges is Role by design (land); a land with a partner is a Read card", () => {
  expect(g.role.roles.find((r) => r.role === "land")!.cards.map((c) => c.name).sort()).toEqual(["Forest", "Wastes"]);
  expect(nameSet(bin("1").cards)).toContain("Fetch");
});

test("a two-faced card is counted once, a basic land counts its copies, the companion is outside", () => {
  expect(g.all.filter((c) => c.name === FELL)).toHaveLength(1);
  expect(g.role.roles.find((r) => r.role === "land")!.count).toBe(6);
  expect(g.role.cards.find((c) => c.name === "Forest")!.copies).toBe(5);
  expect(g.all.map((c) => c.name)).not.toContain("Lurrus");
});

test("a card with no read state is Unread and counted apart", () => {
  expect(nameSet(g.unread.cards)).toContain("NoState");
  expect(g.unread.noState).toBe(1);
  expect(nameSet(g.unread.noStateCards)).toEqual(["NoState"]);
});

test("the groups are disjoint, sum to the deck's copies, and the bins sum to the Read cards", () => {
  const lists = [g.unread.cards, g.role.cards, g.read.cards].map(nameSet);
  expect(new Set(lists.flat()).size).toBe(lists.flat().length);
  expect(g.unread.count + g.role.count + g.read.count).toBe(g.total);
  const physical = physicalCopies();
  expect(g.total).toBe(physical);
  expect(g.unread.count).toBe(copiesOf(g.unread.cards));
  expect(g.role.count).toBe(copiesOf(g.role.cards));
  expect(g.read.count).toBe(copiesOf(g.read.cards));
  expect(g.read.bins.reduce((n, b) => n + b.count, 0)).toBe(g.read.count);
  expect(g.read.bins.map((b) => b.id)).toEqual(["0", "1", "2", "3-5", "6-10", "11+"]);
});
function physicalCopies(): number {
  return names.length - 2 /* Fell Mire, Lurrus */ + 4 /* Forest x5 */;
}

test("every boundary lands in its bin: 2 | 3, 5 | 6, 10 | 11", () => {
  expect([0, 1, 2, 3, 5, 6, 10, 11, 99].map(binOf)).toEqual(["0", "1", "2", "3-5", "3-5", "6-10", "6-10", "11+", "11+"]);
  expect(BINS).toHaveLength(6);
  const at = (n: string) => g.read.bins.find((b) => b.cards.some((c) => c.name === n))!.id;
  expect([at("E1"), at("Tax2"), at("E3"), at("E5"), at("E6"), at("E10"), at("E11")]).toEqual(["1", "2", "3-5", "3-5", "6-10", "6-10", "11+"]);
});

test("the hollow bar is the cards whose on-plan count falls in the bin, and no card's hollow bin is above its solid bin", () => {
  expect(g.hasPlan).toBe(true);
  // Read cards (edges, on-plan): Plain0 0,0  Fell 0,0  E1 1,1  Fetch 1,1  Tax2 2,2  E3 3,1  E5 5,0  E6 6,2  E10 10,3  E11 11,1.
  expect(g.read.bins.map((b) => b.count)).toEqual([2, 2, 1, 2, 2, 1]);
  expect(g.read.bins.map((b) => b.onPlan)).toEqual([3, 4, 2, 1, 0, 0]);
  const order = BINS.map((b) => b.id);
  for (const c of g.read.cards) expect(order.indexOf(binOf(c.onPlan!)), c.name).toBeLessThanOrEqual(order.indexOf(binOf(c.edges)));
  expect(g.read.bins.find((b) => b.id === "3-5")!.onPlanCards.map((c) => c.name)).toEqual(["E10"]);
});

test("with an empty pin there is no plan and no hollow bar", () => {
  const none = threeGroups(report, graph, readStateOf, effectKindsOf, null);
  expect(none.hasPlan).toBe(false);
  expect(none.read.bins.map((b) => b.onPlan)).toEqual([null, null, null, null, null, null]);
  expect(none.read.bins.map((b) => b.count)).toEqual(g.read.bins.map((b) => b.count));
});

test("every card's edges and on-plan are its Plan table row, for the non-lands", () => {
  const d = deckPlan(report, graph, plan);
  expect(d.cards.length).toBeGreaterThan(5);
  for (const row of d.cards) {
    const c = g.all.find((x) => x.name === row.name)!;
    expect([c.edges, c.onPlan, c.copies], row.name).toEqual([row.edges, row.onPlan, row.copies]);
  }
  expect(cardCounts(report, graph, plan).cards.map((c) => c.name)).toContain("Forest");
});

test("the role chips are the land and the engine's role kinds, in a fixed order", () => {
  expect(ROLE_ORDER).toEqual(["land", "tax", "win-game", "extra-turn", "extra-phase"]);
  expect(g.role.roles.map((r) => r.role)).toEqual(["land", "tax"]);
});

test("a card whose ability kinds are unknown and that has no edges is Unread, counted apart; with edges it is a Read card; a land with no edges stays a role (#1927)", () => {
  const unknown = (n: string) => (n === "Tax0" || n === "Tax2" || n === "Wastes" ? undefined : effectKindsOf(n));
  const u = threeGroups(report, graph, readStateOf, unknown, plan);
  expect(nameSet(u.unread.cards)).toContain("Tax0");
  expect(u.unread.noKinds).toBe(1);
  expect(nameSet(u.unread.noKindsCards)).toEqual(["Tax0"]);
  expect(nameSet(u.read.bins.find((b) => b.id === "2")!.cards)).toContain("Tax2");
  expect(u.role.roles.find((r) => r.role === "land")!.cards.map((c) => c.name).sort()).toEqual(["Forest", "Wastes"]);
  const lists = [u.unread.cards, u.role.cards, u.read.cards].map(nameSet);
  expect(new Set(lists.flat()).size).toBe(lists.flat().length);
  expect(u.unread.count + u.role.count + u.read.count).toBe(u.total);
  expect(u.total).toBe(g.total);
});
