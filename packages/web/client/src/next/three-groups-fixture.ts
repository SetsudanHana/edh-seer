import { SAMPLE } from "../fixtures.js";
import type { AnalyzeResponse } from "../types.js";
import type { RecordSource } from "../lib/analysis-lookup.js";

/** A DECK FOR THE THREE-GROUPS TESTS (#1927), shared by the component tests and the banned-word surface. */
const r = (...tags: string[]) => tags.map((tag) => ({ tag, text: "", producer: "", consumer: "" }));
const card = (name: string, extra: object = {}) => ({ ...SAMPLE.report.cards[0]!, name, isCommander: false, ...extra });
const node = (id: string, types: string[], cmc: number) => ({ id, label: id, copies: 1, types, subtypes: [], supertypes: [], colors: [], cmc });
/** Ayara and Altar share 3 tags (one is token), Ayara and Bloodghast share 1 (dies); Ghostly Prison is a tax card with no edges, Wastes a land with none,
 *  Forest x3 a land with none; Sol Ring is unread. */
export const GROUPS_DECK = {
  ...SAMPLE,
  report: {
    ...SAMPLE.report,
    cards: ["Ayara", "Altar", "Bloodghast", "Ghostly Prison", "Wastes", "Forest", "Sol Ring"].map((n) => card(n)),
    quantities: { Forest: 3 },
    axis: [{ tag: "token", weight: 1 }, { tag: "dies:creature", weight: 0.5 }],
    edges: [
      { a: "Ayara", b: "Altar", score: 1, reasons: r("token", "fodder:creature", "sacrifice:creature") },
      { a: "Ayara", b: "Bloodghast", score: 1, reasons: r("dies:creature") },
    ],
  },
  graph: {
    ...SAMPLE.graph,
    nodes: [node("Ayara", ["creature"], 3), node("Altar", ["artifact"], 1), node("Bloodghast", ["creature"], 2), node("Ghostly Prison", ["enchantment"], 3),
      node("Wastes", ["land"], 0), node("Forest", ["land"], 0), node("Sol Ring", ["artifact"], 1)],
  },
} as unknown as AnalyzeResponse;
export const GROUPS_SOURCE: RecordSource = {
  readStateOf: (n) => (n === "sol ring" ? "unread" : "grammar-read"),
  effectKindsOf: (n) => (n === "ghostly prison" ? ["tax"] : []),
};

/** The same deck with each reason naming who gives and who gains, as the engine's do, so the deck map has edges to draw (the reasons above leave both empty). */
export const MAP_DECK = {
  ...GROUPS_DECK,
  report: {
    ...GROUPS_DECK.report,
    edges: GROUPS_DECK.report.edges.map((e) => ({ ...e, reasons: e.reasons.map((x) => ({ ...x, producer: e.a, consumer: e.b, text: `${e.a} ${x.tag} ${e.b}` })) })),
  },
} as unknown as AnalyzeResponse;
