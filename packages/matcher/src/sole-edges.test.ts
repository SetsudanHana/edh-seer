import { expect, test } from "vitest";
import { cardCounts, pairTags, type PlanGraph } from "./deck-plan.js";
import { directedLinks, soleEdges, type SoleReport } from "./sole-edges.js";

/** A HAND-BUILT DECK (#1939). Edges name who supplies (`producer`) and who benefits (`consumer`), as the engine's reasons do.
 *    Altar and Seer both sacrifice for Ayara; Ghast alone gives Ayara a dies; Seer's one-time copy to Prison is covered by Altar's repeating one;
 *    Prison is the supplier of "t" to Seer and the consumer of it from Altar (a different side); the Goblin token is made by Krenko and Rabble. */
const R = (tag: string, producer: string, consumer: string, repeatability = "triggered", extra: object = {}) => ({ tag, producer, consumer, repeatability, ...extra });
const report: SoleReport = {
  cards: ["Ayara", "Altar", "Seer", "Ghast", "Prison", "Krenko", "Rabble", "Lonely"].map((name) => ({ name })).concat([{ name: "Lurrus", isCompanion: true } as never]),
  edges: [
    { a: "Altar", b: "Ayara", reasons: [R("sacrifice:creature", "Altar", "Ayara", "activated")] },
    { a: "Seer", b: "Ayara", reasons: [R("sacrifice:creature", "Seer", "Ayara", "activated")] },
    { a: "Ghast", b: "Ayara", reasons: [R("dies:creature", "Ghast", "Ayara")] },
    { a: "Seer", b: "Prison", reasons: [R("copy", "Seer", "Prison", "oneshot")] },
    { a: "Altar", b: "Prison", reasons: [R("copy", "Altar", "Prison", "static"), R("t", "Altar", "Prison", "static")] },
    { a: "Prison", b: "Seer", reasons: [R("t", "Prison", "Seer", "static")] },
    { a: "Goblin", b: "Ayara", reasons: [R("token", "Goblin", "Ayara", "triggered", { producerIsToken: true })] },
    { a: "Ayara", b: "Lurrus", reasons: [R("dies:creature", "Ayara", "Lurrus")] },
  ],
  tokenNodes: [{ name: "Goblin", madeBy: ["Krenko", "Rabble"] }],
};
const keys = (m: ReturnType<typeof soleEdges>, name: string) => (m.get(name) ?? []).map((e) => `${e.partner}:${e.tag}`);

test("two cards giving a partner the same tag cover each other; the partner's side of each card's own link to them is not covered", () => {
  const sole = soleEdges(report);
  expect(keys(sole, "Altar")).toEqual(["Prison:copy", "Prison:t"]);   // Prison is the consumer of Altar's "t", the producer of Seer's: not the same side; Seer's one-time copy does not cover Altar's repeating one
  expect(keys(sole, "Seer")).toEqual(["Prison:t"]);                      // its one-time copy is covered by Altar's; its sacrifice by Altar's
  expect(keys(sole, "Ghast")).toEqual(["Ayara:dies:creature"]);
  // Ayara's own links: nobody else gives Altar, Seer, Ghast or either maker what she does, Lurrus is the companion (not a card in the 100)
  expect(keys(sole, "Ayara")).toEqual(["Altar:sacrifice:creature", "Ghast:dies:creature", "Krenko:token", "Rabble:token", "Seer:sacrifice:creature"]);
});

test("a token two cards make is given by neither alone: the makers cover each other", () => {
  const sole = soleEdges(report);
  expect(keys(sole, "Krenko")).toEqual([]);
  expect(keys(sole, "Rabble")).toEqual([]);
  const alone = soleEdges({ ...report, tokenNodes: [{ name: "Goblin", madeBy: ["Krenko"] }] });
  expect(keys(alone, "Krenko")).toEqual(["Ayara:token"]);
  expect(keys(alone, "Ayara")).toContain("Krenko:token");
});

test("the directed links hold exactly the pairs and tags the Plan table counts", () => {
  const graph: PlanGraph = { nodes: report.cards.map((c) => ({ id: c.name, types: ["creature"], cmc: 1 })) };
  const fromTable = [...pairTags(report).values()].flatMap((p) => [...p.tags].map((t) => `${p.a}|${p.b}|${t}`)).sort();
  const fromLinks = [...new Set(directedLinks(report).map((l) => `${[l.a, l.b].sort().join("|")}|${l.tag}`))].sort();
  expect(fromLinks).toEqual(fromTable);
  // never more than the card's edges
  const counted = cardCounts(report, graph, null).cards;
  const sole = soleEdges(report);
  for (const c of counted) expect(sole.get(c.name)?.length ?? 0, c.name).toBeLessThanOrEqual(c.edges);
});

/** REMOVAL: drop card X from the deck. An edge of X to Y is exactly one Y no longer has, from anyone, on the same side and as often. */
test("removing a card removes exactly the links counted for it, and no others", () => {
  const sole = soleEdges(report);
  const direct = { ...report, tokenNodes: [], edges: report.edges.filter((e) => e.a !== "Goblin") };
  const sole2 = soleEdges(direct);
  for (const x of direct.cards.map((c) => c.name)) {
    const without = directedLinks({ ...direct, cards: direct.cards.filter((c) => c.name !== x), edges: direct.edges.filter((e) => e.a !== x && e.b !== x) });
    const lost = directedLinks(direct).filter((l) => (l.a === x || l.b === x) && !l.uncounted).flatMap((l) => {
      const y = l.a === x ? l.b : l.a;
      const side = (k: { a: string; b: string; producer: string | null }) => (k.producer === null ? "?" : k.producer === y ? "from" : "to");
      const still = without.some((m) => (m.a === y || m.b === y) && m.tag === l.tag && side(m) === side(l) && (!m.oneshot || l.oneshot));
      return still ? [] : [`${y}:${l.tag}`];
    });
    expect([...new Set(lost)].sort(), x).toEqual((sole2.get(x) ?? []).map((e) => `${e.partner}:${e.tag}`).sort());
  }
  expect(sole.size).toBeGreaterThan(0);
});

/** The old rule listed only links that are not a helper's (`isHelperTag`) and that read (`unread`: a sentence ending "triggers"); both stay out of the count. */
test("a helper-tag link and an unread link are not counted, though they still cover", () => {
  const link = (tag: string, text: string, producer: string, consumer: string) => ({ tag, text, producer, consumer, repeatability: "static" });
  const rep: SoleReport = {
    cards: ["A", "B", "C", "D"].map((name) => ({ name })),
    edges: [
      { a: "A", b: "B", reasons: [link("tutor", "A finds B", "A", "B"), link("token", "A makes a token for B", "A", "B")] },
      { a: "C", b: "D", reasons: [link("dies:creature", "when C dies, D triggers", "C", "D"), link("sacrifice:creature", "C sacrifices for D", "C", "D")] },
    ],
  };
  const sole = soleEdges(rep);
  expect(keys(sole, "A")).toEqual(["B:token"]);           // "tutor" is a helper tag
  expect(keys(sole, "B")).toEqual(["A:token"]);
  expect(keys(sole, "C")).toEqual(["D:sacrifice:creature"]); // "... D triggers" is unread
  expect(keys(sole, "D")).toEqual(["C:sacrifice:creature"]);
  // A filtered link still covers: E also finds B, so A's tutor is covered either way; the point is only that the tag is not counted.
  const covering = soleEdges({ ...rep, cards: [...rep.cards, { name: "E" }], edges: [...rep.edges, { a: "E", b: "B", reasons: [link("tutor", "E finds B", "E", "B")] }] });
  expect(keys(covering, "A")).toEqual(["B:token"]);
});
