/** THE PURE HALF OF `on-plan-rank.ts` (#1908): the per-card E and P counts, Spearman, the two gates and the summary. No Mongo, no fs. */
import { type ImpactWeights, type Reason } from "@edh-seer/engine";
import { cardStrength, type CardLink } from "@edh-seer/matcher/card-strength";
import { commanderPlan, isOnPlan, pairSummary, planKey, tagSummary, type Plan } from "@edh-seer/matcher/on-plan";

/** One non-commander card of a deck with at least one edge. `E`: distinct (partner, tag) pairs over its edges. `P`: the same, restricted to the on-plan ones.
 *  `score`: `CardSynergy.score`, the report's card score. `strength`: the swap strength (`cardStrength`). */
export interface CardRow { deck: string; card: string; E: number; P: number; score: number; strength: number }

interface ReportLike {
  cards: { name: string; cardName?: string; isCommander: boolean; score: number }[];
  edges: { a: string; b: string; reasons: Reason[] }[];
}

/** A reason touching a token node. `analyze` keeps token edges in `report.edges` (for the graph) and drops them from `cardEdges`, the array every
 *  card-level figure reads (archetypes, the census, `allReasons`); a token named like a real card is another node. So E and P read the edges `cardEdges`
 *  holds: a reason either of whose sides is a token is not the card's, and a token PARTNER is not a partner (`cardEdges` is neither-side-a-token).
 *  Note: the score also credits a card through a token (the two-hop census, re-stamped onto the real cards at its ends); that
 *  credit is not in `report.edges`, so E and P do not see it. */
const touchesToken = (r: Reason): boolean => r.producerIsToken === true || r.consumerIsToken === true;

/** E, P, score and strength of every non-commander card with an edge, and the pairs whose `onPlan` came out over their `edges` (a bug, never data). */
export function cardRows(deck: string, report: ReportLike, plan: Plan, weights: ImpactWeights): { rows: CardRow[]; pairViolations: string[] } {
  const seen = new Map<string, { all: Set<string>; on: Set<string> }>();
  const links = new Map<string, Map<string, CardLink>>();
  const commanders = new Set(report.cards.filter((c) => c.isCommander).map((c) => c.name));
  const pairViolations: string[] = [];
  const at = (name: string) => seen.get(name) ?? seen.set(name, { all: new Set(), on: new Set() }).get(name)!;
  // Reasons name the PHYSICAL card ("A // B"); an edge and a row name the face.
  const physical = new Map(report.cards.map((c) => [c.name, c.cardName ?? c.name] as const));
  for (const edge of report.edges) {
    const e = { ...edge, reasons: edge.reasons.filter((r) => !touchesToken(r)) };
    if (e.reasons.length === 0) continue;
    const s = pairSummary(e.reasons, plan);
    if (s.onPlan > s.edges) pairViolations.push(`${deck}: ${e.a} / ${e.b}: onPlan ${s.onPlan} > edges ${s.edges}`);
    for (const [me, other] of [[e.a, e.b], [e.b, e.a]] as const) {
      const rec = at(me);
      for (const r of e.reasons) {
        const key = `${other}\u0000${planKey(r)}`;
        rec.all.add(key);
        if (isOnPlan(r, plan)) rec.on.add(key);
      }
      const l = links.get(me) ?? links.set(me, new Map()).get(me)!;
      const link = l.get(other) ?? l.set(other, { feeds: [], fedBy: [], commander: commanders.has(other) }).get(other)!;
      // A link that exists only because a card enters or is cast is true of every creature in every deck: a swap's strength counts only what a card's text does (suggest-static.ts).
      const mine = physical.get(me) ?? me;
      for (const r of e.reasons) {
        if (r.impliedProducer) continue;
        if (r.producer === mine || r.producer === me) link.feeds.push(r);
        if (r.consumer === mine || r.consumer === me) link.fedBy.push(r);
      }
    }
  }
  const axis = new Map(plan);
  const rows: CardRow[] = [];
  for (const c of report.cards) {
    if (c.isCommander) continue;
    const rec = seen.get(c.name);
    if (!rec || rec.all.size === 0) continue;
    rows.push({ deck, card: c.name, E: rec.all.size, P: rec.on.size, score: c.score, strength: cardStrength([...(links.get(c.name)?.values() ?? [])], weights, axis).strength });
  }
  return { rows, pairViolations };
}

/** Ranks from 1, ties averaged. */
export function ranks(xs: readonly number[]): number[] {
  const order = xs.map((v, i) => [v, i] as const).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const out = new Array<number>(xs.length);
  for (let i = 0; i < order.length;) {
    let j = i;
    while (j + 1 < order.length && order[j + 1]![0] === order[i]![0]) j++;
    for (let k = i; k <= j; k++) out[order[k]![1]] = (i + j) / 2 + 1;
    i = j + 1;
  }
  return out;
}

/** Spearman: Pearson on average ranks. `null` (undefined) for n < 3 or a side with no spread. */
export function spearman(xs: readonly number[], ys: readonly number[]): number | null {
  const n = xs.length;
  if (n < 3 || ys.length !== n) return null;
  const a = ranks(xs), b = ranks(ys);
  const ma = a.reduce((s, v) => s + v, 0) / n, mb = b.reduce((s, v) => s + v, 0) / n;
  let sab = 0, saa = 0, sbb = 0;
  for (let i = 0; i < n; i++) { sab += (a[i]! - ma) * (b[i]! - mb); saa += (a[i]! - ma) ** 2; sbb += (b[i]! - mb) ** 2; }
  return saa === 0 || sbb === 0 ? null : sab / Math.sqrt(saa * sbb);
}

/** Linear interpolation between order statistics; `sorted` ascending, non-empty. */
export function quantile(sorted: readonly number[], q: number): number {
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos), hi = Math.ceil(pos);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
}

export interface DeckRow {
  deck: string; n: number;
  rhoP: number | null; rhoE: number | null;
  /** The second column: rho(P, swap strength). */
  rhoStrength: number | null;
  /** Sum P / Sum E. */
  share: number; sumP: number; sumE: number;
  /** Cards with P = 0. */
  zeroP: number;
}

export function deckRow(deck: string, rows: readonly CardRow[]): DeckRow {
  const P = rows.map((r) => r.P), E = rows.map((r) => r.E), S = rows.map((r) => r.score);
  const sumP = P.reduce((s, v) => s + v, 0), sumE = E.reduce((s, v) => s + v, 0);
  return {
    deck, n: rows.length, rhoP: spearman(P, S), rhoE: spearman(E, S), rhoStrength: spearman(P, rows.map((r) => r.strength)),
    share: sumE === 0 ? 0 : sumP / sumE, sumP, sumE, zeroP: rows.filter((r) => r.P === 0).length,
  };
}

export const RHO_MIN = 0.3;
export const SHARE_MIN = 0.1;
export type DeckClass = "pass" | "narrow plan" | "below 0.3, share >= 10%" | "undefined";

/** F-b is a LISTING, never a failure (owner 2026-12-02: rho < 0.3 is listed for one look, never fails; Strategy B is meant to differ from the score). Below 0.3 with share < 10% is a "narrow plan"; with share >= 10% it is listed as such; an undefined rho is "undefined". */
export function classifyDeck(d: DeckRow): DeckClass {
  if (d.rhoP === null) return "undefined";
  if (d.rhoP >= RHO_MIN) return "pass";
  return d.share >= SHARE_MIN ? "below 0.3, share >= 10%" : "narrow plan";
}

/** F-a over a deck's cards and pairs: P > E for any card, or `onPlan > edges` for any pair. */
export function checkFa(rows: readonly CardRow[], pairViolations: readonly string[]): string[] {
  return [...rows.filter((r) => r.P > r.E).map((r) => `${r.deck}: ${r.card}: P ${r.P} > E ${r.E}`), ...pairViolations];
}

/** F-a over matrix cells: `groups` are one commander's (F, R, how many cards carry them) in tag strings; the plan is the commander's own `planTags`. */
export function checkMatrixCells(commander: string, planTags: readonly string[], groups: readonly { f: readonly string[]; r: readonly string[]; n: number }[]): { cells: number; violations: string[] } {
  const plan = commanderPlan([planTags]);
  let cells = 0;
  const violations: string[] = [];
  for (const g of groups) {
    cells += g.n;
    const s = tagSummary([...g.f, ...g.r], plan);
    if (s.onPlan > s.edges) violations.push(`${commander}: F ${g.f.join("|")} R ${g.r.join("|")} x${g.n}: onPlan ${s.onPlan} > edges ${s.edges}`);
  }
  return { cells, violations };
}

export interface Mover { deck: string; card: string; gap: number; rankP: number; rankScore: number; P: number; score: number }

/** The `top` largest |rank(P) - rank(score)| over all decks (ranks within a deck, ties averaged), ties by deck then card name. */
export function movers(rows: readonly CardRow[], top: number): Mover[] {
  const byDeck = new Map<string, CardRow[]>();
  for (const r of rows) (byDeck.get(r.deck) ?? byDeck.set(r.deck, []).get(r.deck)!).push(r);
  const all: Mover[] = [];
  for (const [deck, rs] of byDeck) {
    const rp = ranks(rs.map((r) => r.P)), rs2 = ranks(rs.map((r) => r.score));
    rs.forEach((r, i) => all.push({ deck, card: r.card, gap: Math.abs(rp[i]! - rs2[i]!), rankP: rp[i]!, rankScore: rs2[i]!, P: r.P, score: r.score }));
  }
  const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  return all.sort((a, b) => b.gap - a.gap || cmp(a.deck, b.deck) || cmp(a.card, b.card)).slice(0, top);
}

export interface Summary { decks: number; defined: number; undefined: number; median: number; p10: number; min: number; medianE: number; medianShare: number }

/** Median, 10th percentile (linear) and minimum of rho(P, score) over the decks where it is defined; median rho(E, score) and median share likewise. */
export function summarise(ds: readonly DeckRow[]): Summary {
  const sortedOf = (xs: (number | null)[]) => xs.filter((x): x is number => x !== null).sort((a, b) => a - b);
  const p = sortedOf(ds.map((d) => d.rhoP)), e = sortedOf(ds.map((d) => d.rhoE)), s = sortedOf(ds.map((d) => d.share));
  const q = (xs: number[], x: number) => (xs.length === 0 ? NaN : quantile(xs, x));
  return { decks: ds.length, defined: p.length, undefined: ds.length - p.length, median: q(p, 0.5), p10: q(p, 0.1), min: p[0] ?? NaN, medianE: q(e, 0.5), medianShare: q(s, 0.5) };
}
