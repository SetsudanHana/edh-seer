/** THE FALSIFIERS OF THE DECK MAP'S DATA, apart from the script (which runs on import) so they can be tested (#1929).
 *  Pure: a deck's report, graph and per-card read state in, the violations and the totals out. The least-read rule is recomputed here from the report's own
 *  reasons by a separate path, never from `orbit-data.ts`'s edges. */
import { isDeepStrictEqual } from "node:util";
import { pickerTags, pinOf, type PlanGraph } from "@edh-seer/matcher/deck-plan";
import { encodePlanPin, planKey, type Plan } from "@edh-seer/matcher/on-plan";
import { defaultFocus, focusView, orbitData, type OrbitData, type OrbitGraph, type OrbitRead, type OrbitReport } from "@edh-seer/matcher/orbit-data";
import { physicalCardsOf, type RecordRead } from "@edh-seer/matcher/record-read";
import { threeGroups } from "@edh-seer/matcher/three-groups";

export interface OrbitTotals { edges: number; grammar: number; model: number; unread: number; onPlan: number; pairs: number; groups: number; cards: number; dropped: number }
export const NO_TOTALS: OrbitTotals = { edges: 0, grammar: 0, model: 0, unread: 0, onPlan: 0, pairs: 0, groups: 0, cards: 0, dropped: 0 };
export const addTotals = (a: OrbitTotals, b: OrbitTotals): OrbitTotals => ({
  edges: a.edges + b.edges, grammar: a.grammar + b.grammar, model: a.model + b.model, unread: a.unread + b.unread, onPlan: a.onPlan + b.onPlan,
  pairs: a.pairs + b.pairs, groups: a.groups + b.groups, cards: a.cards + b.cards, dropped: a.dropped + b.dropped,
});

type Read = (name: string) => RecordRead | undefined;
type Kinds = (name: string) => readonly string[] | undefined;

/** The names that are emblems: the graph holds an `emblem:<name>` node, or a reason flags the end (the fallback). */
function emblemsOf(report: OrbitReport, graph: OrbitGraph): Set<string> {
  const names = new Set<string>();
  for (const n of graph.nodes) if (n.id.startsWith("emblem:")) names.add(n.id.slice("emblem:".length));
  for (const e of report.edges) for (const r of e.reasons) {
    if (r.producerIsEmblem && r.producer !== undefined) names.add(r.producer);
    if (r.consumerIsEmblem && r.consumer !== undefined) names.add(r.consumer);
  }
  return names;
}

/** WHAT THE EDGES SHOULD BE, recomputed from the report alone: per pair (`a\0b`), the edges in `planKey` order, each with its raw tag and its least-read mark. Ids, token
 *  makers and the unread-text test are derived HERE, not taken from `orbit-data.ts`. Also the number of reasons whose end is no node. */
function expectedEdges(report: OrbitReport, graph: OrbitGraph, readStateOf: Read): { pairs: Map<string, { key: string; tag: string; mark: OrbitRead }[]>; dropped: number } {
  const phys = new Map<string, string>();
  for (const c of report.cards) { phys.set(c.name, c.cardName ?? c.name); phys.set(c.cardName ?? c.name, c.cardName ?? c.name); }
  const deckNames = new Set(phys.values());
  const rank = { unread: 0, model: 1, grammar: 2 } as const;
  const stateOf = (id: string): OrbitRead => {
    if (id.startsWith("token:") || id.startsWith("emblem:")) {
      const name = id.slice(id.indexOf(":") + 1);
      const made = (report.tokenNodes ?? []).filter((t) => t.name === name).flatMap((t) => t.madeBy ?? []);
      const makers = [...new Set(made.map((m) => phys.get(m) ?? m))].filter((m) => deckNames.has(m));
      return makers.length === 0 ? "unread" : makers.map(stateOf).sort((x, y) => rank[x] - rank[y])[0]!;
    }
    const s = readStateOf(id);
    return s === "grammar-read" ? "grammar" : s === "model-read" ? "model" : "unread";
  };
  // Must equal engine-model.ts's `unread` (the reason's effect half was not read); inlined on purpose so this check does not share the module's copy.
  const triggersOnly = (text: string): boolean => /\btriggers$/.test(text.trim());
  // An emblem is one the graph has an `emblem:` node for, or a reason flags; that is decided here, from the graph's ids, not by the module's resolution.
  const emblemNames = emblemsOf(report, graph);
  const node = (name: string, token?: boolean, emblem?: boolean) => (emblem || emblemNames.has(name) ? `emblem:${name}` : token ? `token:${name}` : phys.get(name));
  const byKey = new Map<string, { a: string; b: string; key: string; tag: string; mark: OrbitRead }>();
  let dropped = 0;
  for (const e of report.edges) {
    for (const r of e.reasons) {
      const direct = r.producer !== undefined && r.consumer !== undefined;
      const from = direct ? node(r.producer!, r.producerIsToken, r.producerIsEmblem) : phys.get(e.a) ?? `token:${e.a}`;
      const to = direct ? node(r.consumer!, r.consumerIsToken, r.consumerIsEmblem) : phys.get(e.b) ?? `token:${e.b}`;
      if (from === undefined || to === undefined) { dropped++; continue; }
      if (from === to) continue;
      const [a, b] = from < to ? [from, to] : [to, from];
      const ends = [stateOf(a), stateOf(b)];
      const mark: OrbitRead = triggersOnly(r.text) || ends.includes("unread") ? "unread" : ends.includes("model") ? "model" : "grammar";
      const key = planKey(r);
      const k = `${a}\u0000${b}\u0000${key}`;
      const had = byKey.get(k);
      if (had === undefined) byKey.set(k, { a, b, key, tag: r.tag, mark });
      else if (rank[mark] < rank[had.mark]) had.mark = mark;
    }
  }
  const pairs = new Map<string, { key: string; tag: string; mark: OrbitRead }[]>();
  for (const x of byKey.values()) {
    const pk = `${x.a}\u0000${x.b}`;
    (pairs.get(pk) ?? pairs.set(pk, []).get(pk)!).push({ key: x.key, tag: x.tag, mark: x.mark });
  }
  for (const l of pairs.values()) l.sort((x, y) => (x.key < y.key ? -1 : x.key > y.key ? 1 : 0));
  return { pairs, dropped };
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
  const want = expectedEdges(report, graph, readStateOf);
  const t: OrbitTotals = { ...NO_TOTALS, pairs: data.pairs.length, groups: data.groups.length, cards: Object.keys(data.cards).length, dropped: data.dropped.reasons };
  const perCard = new Map<string, { e: number; o: number }>();
  for (const p of data.pairs) {
    const by = { grammar: 0, model: 0, unread: 0 };
    let on = 0;
    for (const e of p.edges) {
      by[e.read]++;
      if (e.onPlan === true) on++;
      if (plan === null && "onPlan" in e) out.push(`${at} ${p.a}|${p.b} ${e.tag}: onPlan present with no plan`);
      if (plan !== null && typeof e.onPlan !== "boolean") out.push(`${at} ${p.a}|${p.b} ${e.tag}: onPlan missing under a plan`);
      if (e.from === e.to) out.push(`${at} ${p.a}|${p.b}: a self edge`);
    }
    const exp = want.pairs.get(`${p.a}\u0000${p.b}`);
    if (!exp) out.push(`${at} ${p.a}|${p.b}: a pair the report's reasons do not give`);
    else if (exp.length !== p.edges.length || exp.some((x, i) => x.tag !== p.edges[i]!.tag)) out.push(`${at} ${p.a}|${p.b}: edges [${p.edges.map((e) => e.tag)}], the report gives [${exp.map((x) => x.tag)}]`);
    else for (const [i, x] of exp.entries()) if (x.mark !== p.edges[i]!.read) out.push(`${at} ${p.a}|${p.b} ${x.tag}: read ${p.edges[i]!.read}, the least-read rule gives ${x.mark}`);
    if (by.grammar + by.model + by.unread !== p.edges.length) out.push(`${at} ${p.a}|${p.b}: marks sum to ${by.grammar + by.model + by.unread}, edges ${p.edges.length}`);
    if (on > p.edges.length) out.push(`${at} ${p.a}|${p.b}: on-plan ${on} > edges ${p.edges.length}`);
    t.edges += p.edges.length; t.grammar += by.grammar; t.model += by.model; t.unread += by.unread; t.onPlan += on;
    for (const id of [p.a, p.b]) { const c = perCard.get(id) ?? perCard.set(id, { e: 0, o: 0 }).get(id)!; c.e += p.edges.length; c.o += on; }
  }
  const have = new Set(data.pairs.map((p) => `${p.a}\u0000${p.b}`));
  for (const k of want.pairs.keys()) if (!have.has(k)) out.push(`${at} ${k.replace("\u0000", "|")}: a pair the report gives and the data lacks`);
  if (want.dropped !== data.dropped.reasons) out.push(`${at}: ${data.dropped.reasons} reasons dropped, the report has ${want.dropped} with an end that is no node`);
  // A name is a token or an emblem, never both; and every token or emblem node is one the graph has.
  const ids = Object.keys(data.cards);
  const graphIds = new Set(graph.nodes.map((n) => n.id));
  const kindsByName = new Map<string, Set<string>>();
  for (const id of ids) {
    const k = id.startsWith("token:") ? "token" : id.startsWith("emblem:") ? "emblem" : undefined;
    if (k === undefined) continue;
    const name = id.slice(id.indexOf(":") + 1);
    (kindsByName.get(name) ?? kindsByName.set(name, new Set()).get(name)!).add(k);
    if (!graphIds.has(id)) out.push(`${at} ${id}: a ${k} node the graph does not have`);
  }
  for (const [name, k] of kindsByName) if (k.size > 1) out.push(`${at} ${name}: both a token: and an emblem: node`);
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
export function orbitCheckVerdict(r: { decks: number; violations: readonly string[]; dropped?: number }): { code: 0 | 1; reasons: string[] } {
  const reasons: string[] = [];
  if (r.violations.length > 0) reasons.push(`${r.violations.length} violations`);
  if (r.decks === 0) reasons.push("no deck was checked");
  if ((r.dropped ?? 0) > 0) reasons.push(`${r.dropped} reasons named a card that is no node and made no edge`);
  return { code: reasons.length > 0 ? 1 : 0, reasons };
}
