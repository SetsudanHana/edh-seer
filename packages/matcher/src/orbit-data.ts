/** THE DATA THE NEW REPORT'S DECK MAP READS (#1929): nodes, pairs with their edges, groups, and the numbers beside them. Pure and counts-only: nothing
 *  here ranks by a card's judged strength or a pair's, and an on-plan count is never multiplied, blended or put in a sort key with an edge count.
 *  The map's renderer is a separate piece; this is its input and the adapter that builds it from a deck.
 *
 *  NODES. The physical deck cards (a two-faced card once; the companion too, because the map relates it) and the token nodes the report has. A node's id is
 *  the physical name, and `token:<name>` / `emblem:<name>` for a token / an emblem (the wire graph's own scheme: a token may share a name with a real card).
 *  An edge between two faces of one card is dropped.
 *
 *  AN EDGE is one distinct reason tag (`planKey` spelling, as `deck-plan.ts` counts them) between two nodes, both directions together. Several reasons with the
 *  same tag on one pair are one edge; its text and direction are the first reason's in (from, to, text) order, and its read mark is the least-read of them.
 *
 *  READ MARK of an edge, one of three, least-read first: `unread` when a reason's text ends in "triggers" (its effect half was not read: `unread` in the current
 *  map's `engine-model.ts`) or when either end is unread; else `model` when either end is model-read; else `grammar`. A card's read state is the per-card state the read share uses; a token
 *  takes the least-read of its makers (none: unread).
 *
 *  REPEAT CLASS is the reason's own `repeatability`, which the REPORT's reasons carry and the wire graph's edges do not (the wire edge keeps tags and sentences
 *  only). An edge takes the most repeating class among its reasons; no reason saying one leaves it absent: it is never guessed.
 *
 *  GROUPS are the current map's rule (`link-groups.ts`) over the same directed, sentence-deduplicated links, without anything score-based. A pair's group is the
 *  first of `groups` (deck groups before helpers, each in rank order) that one of its edges' tags names, else "other". */
import { type PlanGraph, type PlanReport } from "./deck-plan.js";
import { planKey, tagSummary, type Plan } from "./on-plan.js";
import { physicalCardsOf, type RecordRead } from "./record-read.js";
import { groupName, selectGroups } from "./link-groups.js";
import { threeGroups, type ThreeGroups } from "./three-groups.js";

export type OrbitRead = "grammar" | "model" | "unread";
export type OrbitRepeat = "static" | "triggered" | "activated" | "oneshot";
export const OTHER_GROUP = "other";

/** The reason fields the map reads. */
export interface OrbitReason {
  tag: string; text: string; scaling?: string | undefined; repeatability?: string | undefined;
  producer?: string | undefined; consumer?: string | undefined;
  producerIsToken?: boolean | undefined; consumerIsToken?: boolean | undefined; producerIsEmblem?: boolean | undefined; consumerIsEmblem?: boolean | undefined;
  impliedProducer?: boolean | undefined;
}
export interface OrbitReport extends PlanReport {
  commanders?: readonly string[] | undefined;
  edges: readonly { a: string; b: string; reasons: readonly OrbitReason[] }[];
}
export interface OrbitGraph {
  nodes: readonly { id: string; cardName?: string; face?: number; isToken?: boolean; types: readonly string[]; cmc: number; typeLine?: string; artCrop?: string }[];
}
export interface OrbitInput {
  report: OrbitReport;
  graph: OrbitGraph;
  /** The census state of one physical card by name, or undefined when its record has none. */
  readStateOf: (name: string) => RecordRead | undefined;
  /** The effect kinds of the card's abilities, as `threeGroups` takes them. */
  effectKindsOf: (name: string) => readonly string[] | undefined;
  /** The plan in force; null = none (then no edge carries `onPlan`). */
  plan: Plan | null;
}

/** `image`: the WHOLE card's picture, where only that may be shown (a hosted page's cards: an art crop would owe its artist a credit); a deck's cards carry `art` and no `image`. */
export interface OrbitCard { name: string; typeLine: string; art?: string; image?: string;
  /** A SOURCE'S OWN TIE-BREAK POSITION (a hosted page's name-index position, which encodes "degree, then name"): where both partners carry one, `focusView` orders them by it in place of degree and name. The deck adapter never sets it. */
  rank?: number; isToken: boolean; isLand: boolean; isCommander: boolean; read: OrbitRead }
/** `lead`: the edge is a PAIRING the page draws (a commander's picked partner), not a verified edge: drawn, and in no edge, on-plan or card count. The deck adapter never sets it. */
export interface OrbitEdge { from: string; to: string; tag: string; text: string; read: OrbitRead; lead?: true; repeat?: OrbitRepeat; onPlan?: boolean }
/** `unseen`: verified edges between the two that this source holds no sentence for, so no read mark either (a hosted card page's row says how many reasons the pair has but carries one
 *  sentence). They count in every edge total and in the pair's width; they are not in `edges`, and no mark count includes them. The deck adapter never sets it. */
export interface OrbitPair { a: string; b: string; group: string; edges: OrbitEdge[]; unseen?: number }
/** The pair's verified edges: the shown ones that are not a pairing, and the unseen ones. */
export const verifiedEdges = (p: OrbitPair): number => p.edges.filter((e) => e.lead !== true).length + (p.unseen ?? 0);
export interface OrbitGroup { key: string; name: string; hue: string; helper: boolean }
export interface OrbitData {
  cards: Record<string, OrbitCard>;
  pairs: OrbitPair[];
  groups: OrbitGroup[];
  /** `withheld`: verified pairs the source holds beyond the ones it lists ("N more verified"); written by the hosted adapter only. */
  totals: { edges: number; onPlan?: number; withheld?: number };
  /** The deck's three groups and read share: present on a deck's data (`DeckOrbitData`), absent on a hosted page's, which has no deck. */
  threeGroup?: ThreeGroups;
  readShare?: { grammar: string[]; model: string[]; unread: string[] };
  /** `walk`: a second tap moves the middle card in place, or goes to the card's own page. `deck`: the data is a deck (two-steps lists, read share). `repeat`: its edges carry a repeat class. */
  capabilities: { walk: "navigate" | "in-place"; plan: boolean; deck: boolean; repeat: boolean };
  /** REASONS THAT NAMED A CARD THAT IS NOT A NODE (neither a deck card nor a flagged token or emblem), so they made no edge. Counted, never silent: the number should be 0. */
  dropped: { reasons: number; examples: string[] };
}
/** What the deck adapter returns: `OrbitData` with the deck's parts present. */
export type DeckOrbitData = OrbitData & { threeGroup: ThreeGroups; readShare: { grammar: string[]; model: string[]; unread: string[] } };

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const SEP = "\u0000";
/** Least read first. */
const READ_RANK: Record<OrbitRead, number> = { unread: 0, model: 1, grammar: 2 };
const leastRead = (xs: readonly OrbitRead[]): OrbitRead => xs.reduce((m, x) => (READ_RANK[x] < READ_RANK[m] ? x : m), "grammar" as OrbitRead);
const readOf = (s: RecordRead | undefined): OrbitRead => (s === "grammar-read" ? "grammar" : s === "model-read" ? "model" : "unread");
/** Most repeating first, as the current map orders its classes. */
const REPEAT_RANK: Record<OrbitRepeat, number> = { static: 0, triggered: 1, activated: 2, oneshot: 3 };
const isRepeat = (r: string | undefined): r is OrbitRepeat => r === "static" || r === "triggered" || r === "activated" || r === "oneshot";
/** The current map's reading of a missing class, used only to RANK groups (as it does): an absent or unknown class is a repeating one. An edge never takes it. */
const rankRepeat = (r: string | undefined): OrbitRepeat => (r === "static" || r === "activated" || r === "oneshot" ? r : "triggered");
/** The reason's effect half was not read (the current map's test). */
export const unreadText = (text: string): boolean => /\btriggers$/.test(text.trim());

interface Resolved { from: string; to: string; tag: string; key: string; text: string; scaling: string | undefined; repeat: string | undefined }

export function orbitData(input: OrbitInput): DeckOrbitData {
  const { report, graph, readStateOf, effectKindsOf, plan } = input;

  // NODES
  const physical = new Map<string, string>();
  for (const c of report.cards) { physical.set(c.name, c.cardName ?? c.name); physical.set(c.cardName ?? c.name, c.cardName ?? c.name); }
  const deckNames = [...new Set(physical.values())];
  const deck = new Set(deckNames);
  const commanders = new Set(report.commanders ?? []);
  const front = new Map<string, OrbitGraph["nodes"][number]>();
  const byId = new Map<string, OrbitGraph["nodes"][number]>();
  for (const n of graph.nodes) { byId.set(n.id, n); if (n.face === undefined && !n.isToken) front.set(n.cardName ?? n.id, n); }

  const cards: Record<string, OrbitCard> = {};
  for (const name of deckNames) {
    const n = front.get(name);
    cards[name] = {
      name, typeLine: n?.typeLine ?? "", ...(n?.artCrop !== undefined ? { art: n.artCrop } : {}), isToken: false,
      isLand: n?.types.includes("land") ?? false, isCommander: commanders.has(name), read: readOf(readStateOf(name)),
    };
  }
  // Two token nodes can share a name (two "Construct" tokens from different makers): they are one node here, its makers the union.
  const makersOf = new Map<string, string[]>();
  for (const t of report.tokenNodes ?? []) {
    const have = makersOf.get(t.name) ?? makersOf.set(t.name, []).get(t.name)!;
    for (const m of (t.madeBy ?? []).map((x) => physical.get(x) ?? x)) if (deck.has(m) && !have.includes(m)) have.push(m);
  }
  const addToken = (id: string, name: string, emblem: boolean): void => {
    if (cards[id]) return;
    const makers = makersOf.get(name) ?? [];
    const n = byId.get(id);
    cards[id] = {
      name, typeLine: n?.typeLine ?? (emblem ? "Emblem" : "Token"), ...(n?.artCrop !== undefined ? { art: n.artCrop } : {}), isToken: true, isLand: false, isCommander: false,
      read: makers.length === 0 ? "unread" : leastRead(makers.map((m) => cards[m]!.read)),
    };
  };
  // An emblem is in `tokenNodes` like a token, but its edges name it with `producerIsEmblem` / `consumerIsEmblem`: it is the `emblem:` node, made by its makers, and
  // never also a `token:` node of the same name.
  const emblems = new Set<string>();
  // The graph is the primary source (`graph-projection` ids an emblem `emblem:<name>`); a reason's flag is the fallback.
  for (const n of graph.nodes) if (n.id.startsWith("emblem:")) emblems.add(n.id.slice("emblem:".length));
  for (const e of report.edges) for (const r of e.reasons) {
    if (r.producerIsEmblem && r.producer !== undefined) emblems.add(r.producer);
    if (r.consumerIsEmblem && r.consumer !== undefined) emblems.add(r.consumer);
  }
  for (const t of report.tokenNodes ?? []) addToken(emblems.has(t.name) ? `emblem:${t.name}` : `token:${t.name}`, t.name, emblems.has(t.name));

  const idOf = (name: string, isToken: boolean | undefined, isEmblem: boolean | undefined): string | undefined => {
    if (isEmblem) { addToken(`emblem:${name}`, name, true); return `emblem:${name}`; }
    if (isToken) { addToken(`token:${name}`, name, false); return `token:${name}`; }
    return physical.get(name);
  };
  const fallbackId = (name: string): string => physical.get(name) ?? (addToken(`token:${name}`, name, false), `token:${name}`);

  // REASONS, resolved to node ids; and the directed links the groups are ranked on (from, to, tag, sentence)
  const resolved: Resolved[] = [];
  const dropped: OrbitData["dropped"] = { reasons: 0, examples: [] };
  for (const e of report.edges) {
    for (const r of e.reasons) {
      const from = r.producer !== undefined && r.consumer !== undefined ? idOf(r.producer, r.producerIsToken, r.producerIsEmblem) : fallbackId(e.a);
      const to = r.producer !== undefined && r.consumer !== undefined ? idOf(r.consumer, r.consumerIsToken, r.consumerIsEmblem) : fallbackId(e.b);
      if (from === undefined || to === undefined) {
        dropped.reasons++;
        if (dropped.examples.length < 5) dropped.examples.push(`${r.producer ?? e.a} -> ${r.consumer ?? e.b} (${r.tag})`);
        continue;
      }
      if (from === to) continue;
      resolved.push({ from, to, tag: r.tag, key: planKey(r), text: r.text, scaling: r.scaling, repeat: r.repeatability });
    }
  }
  const seenLink = new Set<string>();
  const links: { tag: string; oneshot: boolean }[] = [];
  for (const r of resolved) {
    const k = `${r.from}${SEP}${r.to}${SEP}${r.tag}${SEP}${r.text}`;
    if (seenLink.has(k)) continue;
    seenLink.add(k);
    links.push({ tag: r.tag, oneshot: rankRepeat(r.repeat) === "oneshot" });
  }
  const groups: OrbitGroup[] = selectGroups(links).map((g) => ({ key: g.tag, name: groupName(g.tag), hue: g.hue, helper: g.helper }))
    .sort((x, y) => Number(x.helper) - Number(y.helper));
  const groupRank = new Map(groups.map((g, i) => [g.key, i] as const));

  // PAIRS and EDGES
  const byPair = new Map<string, { a: string; b: string; byKey: Map<string, Resolved[]> }>();
  for (const r of resolved) {
    const [a, b] = r.from < r.to ? [r.from, r.to] : [r.to, r.from];
    const pk = `${a}${SEP}${b}`;
    let p = byPair.get(pk);
    if (!p) byPair.set(pk, p = { a, b, byKey: new Map() });
    (p.byKey.get(r.key) ?? p.byKey.set(r.key, []).get(r.key)!).push(r);
  }
  const pairs: OrbitPair[] = [];
  let edgeTotal = 0, onPlanTotal = 0;
  for (const p of [...byPair.values()].sort((x, y) => cmp(x.a, y.a) || cmp(x.b, y.b))) {
    const edges: OrbitEdge[] = [];
    for (const [key, rs] of [...p.byKey.entries()].sort(([x], [y]) => cmp(x, y))) {
      const sorted = [...rs].sort((x, y) => cmp(x.from, y.from) || cmp(x.to, y.to) || cmp(x.text, y.text));
      const first = sorted[0]!;
      // An end that is unread makes the edge unread, as does an unread effect half; else a model-read end makes it model.
      const endMarks = [cards[p.a]!.read, cards[p.b]!.read];
      const ends: OrbitRead = endMarks.includes("unread") ? "unread" : endMarks.includes("model") ? "model" : "grammar";
      const marks = sorted.map((r): OrbitRead => (unreadText(r.text) ? "unread" : ends));
      const classes = sorted.map((r) => r.repeat).filter(isRepeat);
      const repeat = classes.length === 0 ? undefined : classes.reduce((m, c) => (REPEAT_RANK[c] < REPEAT_RANK[m] ? c : m));
      const edge: OrbitEdge = { from: first.from, to: first.to, tag: first.tag, text: first.text, read: leastRead(marks) };
      if (repeat !== undefined) edge.repeat = repeat;
      if (plan !== null) { edge.onPlan = tagSummary([key], plan).onPlan === 1; if (edge.onPlan) onPlanTotal++; }
      edges.push(edge);
    }
    edgeTotal += edges.length;
    const tags = new Set(edges.map((e) => e.tag));
    const best = [...tags].filter((t) => groupRank.has(t)).sort((x, y) => groupRank.get(x)! - groupRank.get(y)!)[0];
    pairs.push({ a: p.a, b: p.b, group: best ?? OTHER_GROUP, edges });
  }

  // READ SHARE: the physical cards of the deck (the companion is outside the hundred), by name
  const share: OrbitData["readShare"] = { grammar: [], model: [], unread: [] };
  for (const { name } of physicalCardsOf(report)) share[cards[name]!.read].push(name);
  for (const l of Object.values(share)) l.sort(cmp);

  return {
    cards, pairs, groups,
    totals: { edges: edgeTotal, ...(plan !== null ? { onPlan: onPlanTotal } : {}) },
    threeGroup: threeGroups(report, graph as PlanGraph, readStateOf, effectKindsOf, plan),
    readShare: share,
    capabilities: { walk: "in-place", plan: plan !== null, deck: true, repeat: true },
    dropped,
  };
}

export interface FocusPartner {
  id: string; edges: number; onPlan?: number;
  /** The fewest deck pairs carrying any of this pair's tags: the rarer the link, the lower. */
  specificity: number;
  /** The partner's own partner count. */
  degree: number;
}
export interface FocusView {
  id: string;
  /** The focus's own edges, summed over its pairs; `onPlan` the same over the on-plan ones (absent with no plan). */
  edges: number;
  onPlan?: number;
  partners: { cards: number; tokens: number };
  /** The groups the focus's pairs fall in, in `data.groups` order and "other" last; empty ones left out. */
  groups: { key: string; partners: FocusPartner[] }[];
}

/** THE PARTNERS AROUND ONE CARD, per group. Within a group: edges with the focus, descending; then specificity, ascending; then degree, descending; then
 *  name (then id): a total order, independent of the input's. Never a card's or a pair's strength. */
export function focusView(data: OrbitData, focusId: string): FocusView {
  const degree = new Map<string, number>();
  const carrying = new Map<string, number>();
  for (const p of data.pairs) {
    for (const id of [p.a, p.b]) degree.set(id, (degree.get(id) ?? 0) + 1);
    for (const t of new Set(p.edges.map((e) => e.tag))) carrying.set(t, (carrying.get(t) ?? 0) + 1);
  }
  const hasPlan = data.totals.onPlan !== undefined;
  const byGroup = new Map<string, FocusPartner[]>();
  let edges = 0, onPlan = 0, cardsN = 0, tokensN = 0;
  for (const p of data.pairs) {
    if (p.a !== focusId && p.b !== focusId) continue;
    const id = p.a === focusId ? p.b : p.a;
    const verified = verifiedEdges(p);
    const on = p.edges.filter((e) => e.lead !== true && e.onPlan === true).length;
    edges += verified;
    onPlan += on;
    // A pair whose only edge is the pairing the page draws is a partner on the map, and no card the counts name.
    if (verified === 0) { /* drawn, not counted */ } else if (data.cards[id]?.isToken) tokensN++; else cardsN++;
    const row: FocusPartner = {
      id, edges: verified, ...(hasPlan ? { onPlan: on } : {}),
      specificity: Math.min(...p.edges.map((e) => carrying.get(e.tag)!)), degree: degree.get(id) ?? 0,
    };
    (byGroup.get(p.group) ?? byGroup.set(p.group, []).get(p.group)!).push(row);
  }
  const nameOf = (id: string) => data.cards[id]?.name ?? id;
  // A source's own rank (both partners carrying one) stands in for degree and name; a partner with none follows those that have one, so the order stays total.
  const rankOf = (id: string) => data.cards[id]?.rank ?? Infinity;
  const order = (x: FocusPartner, y: FocusPartner) =>
    y.edges - x.edges || x.specificity - y.specificity || (rankOf(x.id) === rankOf(y.id) ? 0 : rankOf(x.id) < rankOf(y.id) ? -1 : 1)
    || y.degree - x.degree || cmp(nameOf(x.id), nameOf(y.id)) || cmp(x.id, y.id);
  const keys = [...data.groups.map((g) => g.key), OTHER_GROUP];
  return {
    id: focusId, edges, ...(hasPlan ? { onPlan } : {}), partners: { cards: cardsN, tokens: tokensN },
    groups: keys.filter((k) => byGroup.has(k)).map((key) => ({ key, partners: byGroup.get(key)!.sort(order) })),
  };
}

/** WHERE THE MAP STARTS: the commander (the lowest name of several), else the card with the most edges, then the name; `undefined` for a deck of no cards. */
export function defaultFocus(data: OrbitData): string | undefined {
  const real = Object.entries(data.cards).filter(([, c]) => !c.isToken);
  const commander = real.filter(([, c]) => c.isCommander).map(([id]) => id).sort(cmp)[0];
  if (commander !== undefined) return commander;
  const edges = new Map<string, number>();
  for (const p of data.pairs) for (const id of [p.a, p.b]) edges.set(id, (edges.get(id) ?? 0) + p.edges.length);
  return real.map(([id]) => id).sort((x, y) => (edges.get(y) ?? 0) - (edges.get(x) ?? 0) || cmp(x, y))[0];
}
