/** THE FALSIFIERS OF THE DECK MAP'S DATA, apart from the script (which runs on import) so they can be tested (#1929).
 *  Pure: a deck's report, graph and per-card read state in, the violations and the totals out. The least-read rule is recomputed here from the report's own
 *  reasons by a separate path, never from `orbit-data.ts`'s edges. */
import { isDeepStrictEqual } from "node:util";
import { pickerTags, pinOf, type PlanGraph } from "@edh-seer/matcher/deck-plan";
import { encodePlanPin, planKey, type Plan } from "@edh-seer/matcher/on-plan";
import { defaultFocus, focusView, orbitData, unreadText, type OrbitData, type OrbitGraph, type OrbitRead, type OrbitReport } from "@edh-seer/matcher/orbit-data";
import { physicalCardsOf, type RecordRead } from "@edh-seer/matcher/record-read";
import { threeGroups } from "@edh-seer/matcher/three-groups";

export interface OrbitTotals { edges: number; grammar: number; model: number; unread: number; onPlan: number; pairs: number; groups: number; cards: number }
export const NO_TOTALS: OrbitTotals = { edges: 0, grammar: 0, model: 0, unread: 0, onPlan: 0, pairs: 0, groups: 0, cards: 0 };
export const addTotals = (a: OrbitTotals, b: OrbitTotals): OrbitTotals => ({
  edges: a.edges + b.edges, grammar: a.grammar + b.grammar, model: a.model + b.model, unread: a.unread + b.unread, onPlan: a.onPlan + b.onPlan,
  pairs: a.pairs + b.pairs, groups: a.groups + b.groups, cards: a.cards + b.cards,
});

type Read = (name: string) => RecordRead | undefined;
type Kinds = (name: string) => readonly string[] | undefined;

/** The mark of one edge, recomputed from the report: every reason of this pair and `planKey`, the card states from `readStateOf` (a token's from its makers). */
function expectedMarks(report: OrbitReport, readStateOf: Read): Map<string, OrbitRead> {
  const phys = new Map<string, string>();
  for (const c of report.cards) { phys.set(c.name, c.cardName ?? c.name); phys.set(c.cardName ?? c.name, c.cardName ?? c.name); }
  const rank = { unread: 0, model: 1, grammar: 2 } as const;
  const stateOf = (id: string): OrbitRead => {
    if (id.startsWith("token:") || id.startsWith("emblem:")) {
      const made = (report.tokenNodes ?? []).filter((t) => `token:${t.name}` === id).flatMap((t) => t.madeBy ?? []);
      const makers = [...new Set(made.map((m) => phys.get(m) ?? m))].filter((m) => [...phys.values()].includes(m));
      return makers.length === 0 ? "unread" : makers.map(stateOf).sort((x, y) => rank[x] - rank[y])[0]!;
    }
    const s = readStateOf(id);
    return s === "grammar-read" ? "grammar" : s === "model-read" ? "model" : "unread";
  };
  const out = new Map<string, OrbitRead>();
  const node = (name: string, token?: boolean, emblem?: boolean) => (emblem ? `emblem:${name}` : token ? `token:${name}` : phys.get(name));
  for (const e of report.edges) {
    for (const r of e.reasons) {
      const direct = r.producer !== undefined && r.consumer !== undefined;
      const from = direct ? node(r.producer!, r.producerIsToken, r.producerIsEmblem) : phys.get(e.a) ?? `token:${e.a}`;
      const to = direct ? node(r.consumer!, r.consumerIsToken, r.consumerIsEmblem) : phys.get(e.b) ?? `token:${e.b}`;
      if (from === undefined || to === undefined || from === to) continue;
      const [a, b] = from < to ? [from, to] : [to, from];
      const ends = [stateOf(a), stateOf(b)];
      const mark: OrbitRead = unreadText(r.text) || ends.includes("unread") ? "unread" : ends.includes("model") ? "model" : "grammar";
      const k = `${a}\u0000${b}\u0000${planKey(r)}`;
      const had = out.get(k);
      if (had === undefined || rank[mark] < rank[had]) out.set(k, mark);
    }
  }
  return out;
}

/** One plan's data, checked: G1 (edge level, per pair and deck), the least-read rule, G2, G3, G8, and the order's independence from the input's. */
export function checkOrbit(
  deck: string, label: string, report: OrbitReport, graph: OrbitGraph, plan: Plan | null, readStateOf: Read, effectKindsOf: Kinds,
  /** The builder under test; a test passes a broken one to see the check fail. */
  build: typeof orbitData = orbitData,
): { violations: string[]; totals: OrbitTotals; data: OrbitData } {
  const out: string[] = [];
  const at = `${deck} [${label}]`;
  const data = build({ report, graph, readStateOf, effectKindsOf, plan });
  const marks = expectedMarks(report, readStateOf);
  const t: OrbitTotals = { ...NO_TOTALS, pairs: data.pairs.length, groups: data.groups.length, cards: Object.keys(data.cards).length };
  const perCard = new Map<string, { e: number; o: number }>();
  for (const p of data.pairs) {
    const by = { grammar: 0, model: 0, unread: 0 };
    let on = 0;
    for (const e of p.edges) {
      by[e.read]++;
      if (e.onPlan === true) on++;
      if (plan === null && "onPlan" in e) out.push(`${at} ${p.a}|${p.b} ${e.tag}: onPlan present with no plan`);
      if (plan !== null && typeof e.onPlan !== "boolean") out.push(`${at} ${p.a}|${p.b} ${e.tag}: onPlan missing under a plan`);
      const want = marks.get(`${p.a}\u0000${p.b}\u0000${e.tag}`);
      if (want !== undefined && want !== e.read) out.push(`${at} ${p.a}|${p.b} ${e.tag}: read ${e.read}, the least-read rule gives ${want}`);
      if (e.from === e.to) out.push(`${at} ${p.a}|${p.b}: a self edge`);
    }
    if (by.grammar + by.model + by.unread !== p.edges.length) out.push(`${at} ${p.a}|${p.b}: marks sum to ${by.grammar + by.model + by.unread}, edges ${p.edges.length}`);
    if (on > p.edges.length) out.push(`${at} ${p.a}|${p.b}: on-plan ${on} > edges ${p.edges.length}`);
    t.edges += p.edges.length; t.grammar += by.grammar; t.model += by.model; t.unread += by.unread; t.onPlan += on;
    for (const id of [p.a, p.b]) { const c = perCard.get(id) ?? perCard.set(id, { e: 0, o: 0 }).get(id)!; c.e += p.edges.length; c.o += on; }
  }
  if (t.grammar + t.model + t.unread !== t.edges || t.edges !== data.totals.edges) out.push(`${at}: marks ${t.grammar}+${t.model}+${t.unread}, edges ${t.edges}, totals.edges ${data.totals.edges}`);
  for (const [id, c] of perCard) if (c.o > c.e) out.push(`${at} ${id}: on-plan ${c.o} > edges ${c.e}`);
  if (plan === null ? data.totals.onPlan !== undefined : data.totals.onPlan !== t.onPlan) out.push(`${at}: totals.onPlan ${data.totals.onPlan}, the pairs sum to ${plan === null ? "none" : t.onPlan}`);
  if (t.onPlan > t.edges) out.push(`${at}: on-plan ${t.onPlan} > edges ${t.edges}`);
  if (data.capabilities.plan !== (plan !== null)) out.push(`${at}: capabilities.plan is ${data.capabilities.plan}`);
  if (!isDeepStrictEqual(data.threeGroup, threeGroups(report, graph as PlanGraph, readStateOf, effectKindsOf, plan))) out.push(`${at}: threeGroup differs from three-groups`);

  const names = physicalCardsOf(report).map((c) => c.name);
  const lists = [...data.readShare.grammar, ...data.readShare.model, ...data.readShare.unread];
  if (new Set(lists).size !== lists.length) out.push(`${at}: a card is in more than one read-share list`);
  if (!isDeepStrictEqual([...lists].sort(), [...names].sort())) out.push(`${at}: the read-share lists hold ${lists.length} cards, the deck has ${names.length}`);
  for (const n of names) {
    const s = readStateOf(n);
    const want: OrbitRead = s === "grammar-read" ? "grammar" : s === "model-read" ? "model" : "unread";
    if (!data.readShare[want].includes(n)) out.push(`${at} ${n}: not in the ${want} list`);
  }

  const focus = defaultFocus(data);
  if (focus !== undefined) {
    const v = focusView(data, focus);
    if (!isDeepStrictEqual(v, focusView({ ...data, pairs: [...data.pairs].reverse() }, focus))) out.push(`${at} ${focus}: the focus order depends on the pair order`);
    if (v.onPlan !== undefined && v.onPlan > v.edges) out.push(`${at} ${focus}: on-plan ${v.onPlan} > edges ${v.edges}`);
    if (v.groups.flatMap((g) => g.partners).reduce((n, p) => n + p.edges, 0) !== v.edges) out.push(`${at} ${focus}: partner edges do not sum to the focus's edges`);
  }
  return { violations: out, totals: t, data };
}

/** A deck under the inferred plan, under a one-tag pin of its top axis tag, and under no plan (an empty pin); the totals are the inferred plan's. */
export function checkOrbitDeck(deck: string, report: OrbitReport, graph: OrbitGraph, readStateOf: Read, effectKindsOf: Kinds): { violations: string[]; totals: OrbitTotals } {
  const inferred = checkOrbit(deck, "inferred", report, graph, pinOf(report, "").plan, readStateOf, effectKindsOf);
  const violations = [...inferred.violations];
  const top = pickerTags(report)[0];
  if (top) violations.push(...checkOrbit(deck, `pin ${top.tag}`, report, graph, pinOf(report, `?${encodePlanPin([top.tag])}`).plan, readStateOf, effectKindsOf).violations);
  const none = checkOrbit(deck, "no plan", report, graph, null, readStateOf, effectKindsOf);
  violations.push(...none.violations);
  if (none.totals.edges !== inferred.totals.edges) violations.push(`${deck}: ${none.totals.edges} edges with no plan, ${inferred.totals.edges} under the inferred plan`);
  return { violations, totals: inferred.totals };
}

/** Exit 1 on any violation and on no deck at all (a run that checked nothing proves nothing). */
export function orbitCheckVerdict(r: { decks: number; violations: readonly string[] }): { code: 0 | 1; reasons: string[] } {
  const reasons: string[] = [];
  if (r.violations.length > 0) reasons.push(`${r.violations.length} violations`);
  if (r.decks === 0) reasons.push("no deck was checked");
  return { code: reasons.length > 0 ? 1 : 0, reasons };
}
