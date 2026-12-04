/** THE EDGES ONLY ONE CARD GIVES (#1939): for a card X and a partner Y, X's edge to Y (one distinct tag on the pair, the unit of the Plan table's
 *  Edges column) counts when no other card of the deck gives Y the same thing. Counts and names only; no score is read or made.
 *
 *  THE RULE is the covering test of the old report's "links no other card gives" (`CutRow.loses` in `engine-model.ts`), restated over `report.edges`:
 *  a link of X to Y is COVERED when another physical card Q (not X, not Y) has a link with Y of the same tag, Y on the same side of it (Y supplies it
 *  in both, or Y benefits in both), and as often (a one-time link covers only a one-time link; a repeating one covers either). An edge counts when some
 *  link of it is uncovered, so a card's count is never more than its edges. A link with no named producer is its own side: it covers only another such.
 *  As in the old rule, a helper's link (`isHelperTag`) and an unread one (text ending "triggers") are never counted, and still cover.
 *
 *  TWO DEFINITIONS OF THE NEW REPORT'S EDGE MODEL, not departures: the unit is an edge (a tag of a pair, as `deck-plan` counts), not a sentence, so there is
 *  no de-duplication by text; and a token's relations are folded onto its makers (`pairTags`' reading: a payoff's edge to a token is an edge to each of the
 *  token's other makers), so a token two cards make is given by neither alone and a token is never a partner. */
import { isHelperTag } from "./link-groups.js";
import { planKey } from "./on-plan.js";
import type { PlanReport } from "./deck-plan.js";

type Reason = {
  tag: string; scaling?: string | undefined; impliedProducer?: boolean | undefined; producerIsToken?: boolean | undefined;
  producer?: string | undefined; consumer?: string | undefined; repeatability?: string | undefined; text?: string | undefined;
};
export interface SoleReport extends Omit<PlanReport, "edges"> {
  edges: readonly { a: string; b: string; reasons: readonly Reason[] }[];
}

/** One tag between two physical cards, with who supplies it (`null`: the reason names no producer) and whether it happens once. */
export interface DirectedLink { a: string; b: string; tag: string; producer: string | null; oneshot: boolean;
  /** The old list left out these links: a helper's tag (`isHelperTag`) and one that reads as "... triggers" (`unread`). They still cover; they are not counted. */
  uncounted: boolean }
export interface SoleEdge { partner: string; tag: string }

/** The links `pairTags` builds its pairs from, with their direction and repeat kept. The traversal is `pairTags`'; a test holds the two equal. */
export function directedLinks(report: SoleReport): DirectedLink[] {
  const physical = new Map<string, string>();
  const companionFaces = new Set<string>();
  for (const c of report.cards) {
    if (c.isCompanion) companionFaces.add(c.name);
    else physical.set(c.name, c.cardName ?? c.name);
  }
  const deck = new Set(physical.values());
  const makersOf = new Map((report.tokenNodes ?? []).filter((t) => !physical.has(t.name) && !companionFaces.has(t.name))
    .map((t) => [t.name, (t.madeBy ?? []).map((m) => physical.get(m) ?? m).filter((m) => deck.has(m))] as const));
  const out: DirectedLink[] = [];
  /** `producerOf`: the physical card that supplies this reason, from its named producer. */
  const add = (x: string, y: string, reasons: readonly Reason[], producerOf: (r: Reason) => string | null) => {
    if (x === y) return;
    for (const r of reasons) out.push({ a: x, b: y, tag: planKey(r), producer: producerOf(r), oneshot: r.repeatability === "oneshot", uncounted: isHelperTag(r.tag) || /\btriggers$/.test((r.text ?? "").trim()) });
  };
  for (const e of report.edges) {
    const pa = physical.get(e.a), pb = physical.get(e.b);
    if (pa !== undefined && pb !== undefined) {
      add(pa, pb, e.reasons, (r) => {
        const p = r.producer === undefined ? undefined : physical.get(r.producer);
        return p === pa || p === pb ? p : null;
      });
      continue;
    }
    const card = pa ?? pb, token = pa !== undefined ? e.b : pb !== undefined ? e.a : undefined;
    const makers = token === undefined ? undefined : makersOf.get(token);
    if (card === undefined || !makers || makers.includes(card)) continue;
    const counted = e.reasons.filter((r) => !r.impliedProducer || r.producerIsToken);
    for (const m of makers) {
      add(m, card, counted, (r) => (r.producer === undefined || r.consumer === undefined ? null : r.producer === token ? m : r.consumer === token ? card : null));
    }
  }
  return out;
}

/** Each card's edges nobody else gives its partner, by physical card name; a card with none has no entry. Sorted by partner, then tag. */
export function soleEdges(report: SoleReport): Map<string, SoleEdge[]> {
  const links = directedLinks(report);
  const byCard = new Map<string, DirectedLink[]>();
  for (const l of links) for (const c of [l.a, l.b]) (byCard.get(c) ?? byCard.set(c, []).get(c)!).push(l);
  /** Which side of the link the partner is on. */
  const side = (l: DirectedLink, y: string): string => (l.producer === null ? "?" : l.producer === y ? "from" : "to");
  const out = new Map<string, SoleEdge[]>();
  for (const [x, own] of byCard) {
    const found = new Map<string, SoleEdge>();
    for (const l of own) {
      if (l.uncounted) continue;
      const y = l.a === x ? l.b : l.a;
      const covered = (byCard.get(y) ?? []).some((m) => {
        const q = m.a === y ? m.b : m.a;
        return q !== x && q !== y && m.tag === l.tag && side(m, y) === side(l, y) && (!m.oneshot || l.oneshot);
      });
      if (!covered) found.set(`${y}\u0000${l.tag}`, { partner: y, tag: l.tag });
    }
    if (found.size) out.set(x, [...found.values()].sort((p, q) => (p.partner < q.partner ? -1 : p.partner > q.partner ? 1 : p.tag < q.tag ? -1 : p.tag > q.tag ? 1 : 0)));
  }
  return out;
}
