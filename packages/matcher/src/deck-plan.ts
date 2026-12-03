/** THE DECK'S PLAN AND HOW EACH CARD'S EDGES LINE UP WITH IT (#1925): the pure computation behind the new report's Plan section.
 *  Counts only; nothing here is a score, and an on-plan count is never multiplied or blended into an edge count or into a sort key
 *  that also holds one. A LEAF of `on-plan.ts` and `record-read.ts`, so the browser and an instrument can both take it.
 *
 *  AN EDGE is one distinct reason tag (`planKey` spelling) between a pair of PHYSICAL cards, both directions together: the wording the
 *  card and commander pages use ("verified edges" are a pair's distinct tags). `report.edges` and `report.cards` name FACES (`cardName ?? name`
 *  is the physical card), so a pair's tag set is the union over every face of X joined to any face of Y. An edge between two faces of one card
 *  is not counted. The COMPANION is outside the 100: it is no row, and its edges count toward nobody's numbers. */
import { ON_PLAN_MIN, parsePlanPin, planFromTags, planKey, reportPlan, tagSummary, type Plan } from "./on-plan.js";
import { physicalCardsOf } from "./record-read.js";

export interface PlanReport {
  cards: readonly { name: string; cardName?: string; isCompanion?: boolean }[];
  edges: readonly { a: string; b: string; reasons: readonly { tag: string; scaling?: string | undefined }[] }[];
  axis?: readonly { tag: string; weight: number }[] | undefined;
  quantities?: Readonly<Record<string, number>> | undefined;
}
/** The graph nodes, as `WireGraphNode` has them. A node's `types` and `cmc` are the FACE's own, and a front face (or a single-faced card) has no `face`. */
export interface PlanGraph {
  nodes: readonly { id: string; cardName?: string; face?: number; isToken?: boolean; types: readonly string[]; cmc: number }[];
}

export type SortKey = "edges" | "on-plan" | "name" | "mana-value";
export const SORT_KEYS: readonly SortKey[] = ["edges", "on-plan", "name", "mana-value"];

export interface CardPlanRow {
  name: string;
  copies: number;
  /** Σ over its partners of the pair's distinct tags. */
  edges: number;
  /** The same sum over the on-plan tags; `null` when no plan is active (an empty pin), which is not zero. */
  onPlan: number | null;
  /** Distinct physical partners with at least one edge. */
  partners: number;
  /** The front face's mana value. */
  manaValue: number;
}
export interface PlanTagRow {
  tag: string;
  weight: number;
  /** A whole percentage of the strongest axis tag. */
  percent: number;
  /** The deck's edges (pair, tag) carrying this tag: on-plan under a plan of this tag alone. */
  edges: number;
}
export interface DeckPlan {
  /** Deck order; `sortCards` orders them. */
  cards: CardPlanRow[];
  planTags: PlanTagRow[];
  totals: { pairs: number; edges: number; onPlan: number | null };
  /** Cards with no front-face node in the graph: their type and mana value are unknown, so they are not rows. */
  unplaced: string[];
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const SEP = "\u0000";
/** `tagSummary` needs a plan; with none the edge counts are the same and the on-plan count is dropped to `null` by the caller. */
const NO_PLAN: Plan = new Map();

/** Each physical pair's distinct tags (`planKey`), companion and same-card pairs left out. Keyed `a␀b` with a < b. */
export function pairTags(report: PlanReport): Map<string, { a: string; b: string; tags: Set<string> }> {
  const physical = new Map<string, string>();
  const companions = new Set<string>();
  for (const c of report.cards) {
    const p = c.cardName ?? c.name;
    physical.set(c.name, p);
    if (c.isCompanion) companions.add(p);
  }
  const out = new Map<string, { a: string; b: string; tags: Set<string> }>();
  for (const e of report.edges) {
    const pa = physical.get(e.a), pb = physical.get(e.b);
    if (pa === undefined || pb === undefined || pa === pb || companions.has(pa) || companions.has(pb)) continue;
    const [a, b] = pa < pb ? [pa, pb] : [pb, pa];
    const key = `${a}${SEP}${b}`;
    let pair = out.get(key);
    if (!pair) out.set(key, pair = { a, b, tags: new Set() });
    for (const r of e.reasons) pair.tags.add(planKey(r));
  }
  return out;
}

/** The tags a `?plan=` may name: every axis tag at any weight above 0, and every tag on any deck edge. */
export function knownPlanTags(report: PlanReport): Set<string> {
  const known = new Set<string>();
  for (const a of report.axis ?? []) if (a.weight > 0) known.add(a.tag);
  for (const e of report.edges) for (const r of e.reasons) known.add(planKey(r));
  return known;
}

/** What the picker offers: every axis tag with weight above 0, strongest first. */
export function pickerTags(report: PlanReport): { tag: string; weight: number }[] {
  return (report.axis ?? []).filter((a) => a.weight > 0).map((a) => ({ tag: a.tag, weight: a.weight }))
    .sort((x, y) => y.weight - x.weight || cmp(x.tag, y.tag));
}

/** The pin out of a query string, against this deck's known tags, and the plan it makes (`null` for an empty pin). */
export function pinOf(report: PlanReport, search: string): { pin: string[] | null; unknown: string[]; plan: Plan | null } {
  const known = knownPlanTags(report);
  const { pin, unknown } = parsePlanPin(search, (t) => known.has(t));
  return { pin, unknown, plan: reportPlan(report.axis ?? [], pin) };
}

/** The deck's plan tags and its card rows under `plan` (`null` = no plan: the on-plan numbers are `null`). */
export function deckPlan(report: PlanReport, graph: PlanGraph, plan: Plan | null): DeckPlan {
  const pairs = pairTags(report);
  const partnersOf = new Map<string, Map<string, Set<string>>>();
  const link = (x: string, y: string, tags: Set<string>) => {
    let m = partnersOf.get(x);
    if (!m) partnersOf.set(x, m = new Map());
    m.set(y, tags);
  };
  let edges = 0, onPlan = 0;
  for (const { a, b, tags } of pairs.values()) {
    link(a, b, tags); link(b, a, tags);
    const s = tagSummary(tags, plan ?? NO_PLAN);
    edges += s.edges;
    onPlan += s.onPlan;
  }

  const front = new Map<string, { types: readonly string[]; cmc: number }>();
  for (const n of graph.nodes) if (n.face === undefined && !n.isToken) front.set(n.cardName ?? n.id, n);
  const cards: CardPlanRow[] = [], unplaced: string[] = [];
  for (const { name, copies } of physicalCardsOf(report)) {
    const node = front.get(name);
    if (!node) { unplaced.push(name); continue; }
    if (node.types.includes("land")) continue;
    let e = 0, o = 0;
    const partners = partnersOf.get(name);
    for (const tags of partners?.values() ?? []) {
      const s = tagSummary(tags, plan ?? NO_PLAN);
      e += s.edges;
      o += s.onPlan;
    }
    cards.push({ name, copies, edges: e, onPlan: plan ? o : null, partners: partners?.size ?? 0, manaValue: node.cmc });
  }

  const axis = (report.axis ?? []).filter((a) => a.weight >= ON_PLAN_MIN);
  const strongest = Math.max(0, ...(report.axis ?? []).map((a) => a.weight));
  const planTags: PlanTagRow[] = axis.map((a) => {
    const alone = planFromTags([a.tag]);
    let n = 0;
    for (const { tags } of pairs.values()) for (const key of tags) if (tagSummary([key], alone).onPlan === 1) n++;
    return { tag: a.tag, weight: a.weight, percent: Math.round((a.weight / strongest) * 100), edges: n };
  }).sort((x, y) => y.weight - x.weight || cmp(x.tag, y.tag));

  return { cards, planTags, totals: { pairs: pairs.size, edges, onPlan: plan ? onPlan : null }, unplaced };
}

/** The rows in `key` order, a TOTAL order (names are unique), so an input in any order sorts the same. Never a blend of edges and on-plan. */
export function sortCards(rows: readonly CardPlanRow[], key: SortKey): CardPlanRow[] {
  const on = (r: CardPlanRow) => r.onPlan ?? 0;
  const by: Record<SortKey, (x: CardPlanRow, y: CardPlanRow) => number> = {
    edges: (x, y) => y.edges - x.edges || on(y) - on(x) || y.partners - x.partners || cmp(x.name, y.name),
    "on-plan": (x, y) => on(y) - on(x) || y.edges - x.edges || y.partners - x.partners || cmp(x.name, y.name),
    name: (x, y) => cmp(x.name, y.name),
    "mana-value": (x, y) => x.manaValue - y.manaValue || cmp(x.name, y.name),
  };
  return [...rows].sort(by[key]);
}
