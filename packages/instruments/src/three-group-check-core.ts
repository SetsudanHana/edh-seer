/** THE FALSIFIERS OF THE NEW REPORT'S THREE-GROUPS STRIP, apart from the script (which runs on import) so they can be tested (#1927).
 *  Pure: a report, its graph and the per-card read state and effect kinds in, the violations and the totals out. */
import { deckPlan, pinOf, pickerTags, type PlanGraph, type PlanReport } from "@edh-seer/matcher/deck-plan";
import { encodePlanPin, type Plan } from "@edh-seer/matcher/on-plan";
import { physicalCardsOf, type RecordRead } from "@edh-seer/matcher/record-read";
import { threeGroups } from "@edh-seer/matcher/three-groups";

export interface GroupTotals { cards: number; unread: number; noState: number; noKinds: number; role: number; read: number }
export const NO_TOTALS: GroupTotals = { cards: 0, unread: 0, noState: 0, noKinds: 0, role: 0, read: 0 };
export const addTotals = (a: GroupTotals, b: GroupTotals): GroupTotals => ({
  cards: a.cards + b.cards, unread: a.unread + b.unread, noState: a.noState + b.noState, noKinds: a.noKinds + b.noKinds, role: a.role + b.role, read: a.read + b.read,
});

/** One plan's partition, checked: disjoint, summing to the deck's copies, the bins summing to the read cards, and every non-land card's numbers the Plan table's. */
export function checkGroups(
  deck: string, label: string, report: PlanReport, graph: PlanGraph, plan: Plan | null,
  readStateOf: (name: string) => RecordRead | undefined, effectKindsOf: (name: string) => readonly string[] | undefined,
): { violations: string[]; totals: GroupTotals } {
  const out: string[] = [];
  const g = threeGroups(report, graph, readStateOf, effectKindsOf, plan);
  const at = `${deck} [${label}]`;
  const expected = physicalCardsOf(report).reduce((n, c) => n + c.copies, 0);
  const names = [...g.unread.cards, ...g.role.cards, ...g.read.cards].map((c) => c.name);
  if (new Set(names).size !== names.length) out.push(`${at}: a card is in more than one group`);
  if (names.length !== g.all.length) out.push(`${at}: ${names.length} cards in the groups, ${g.all.length} in the deck`);
  const parts = g.unread.count + g.role.count + g.read.count;
  if (parts !== expected || g.total !== expected) out.push(`${at}: groups sum to ${parts} (total ${g.total}), the deck has ${expected} cards`);
  const bins = g.read.bins.reduce((n, b) => n + b.count, 0);
  if (bins !== g.read.count) out.push(`${at}: bins sum to ${bins}, the Read cards are ${g.read.count}`);
  for (const b of g.read.bins) if (b.onPlan !== null && g.hasPlan === false) out.push(`${at}: a hollow bar with no plan`);
  for (const row of deckPlan(report, graph, plan).cards) {
    const c = g.all.find((x) => x.name === row.name);
    if (!c) out.push(`${at} ${row.name}: in the Plan table, not in the groups`);
    else if (c.edges !== row.edges || c.onPlan !== row.onPlan) out.push(`${at} ${row.name}: ${c.edges}/${c.onPlan} edges/on-plan, the Plan table has ${row.edges}/${row.onPlan}`);
  }
  return { violations: out, totals: { cards: g.total, unread: g.unread.count, noState: g.unread.noState, noKinds: g.unread.noKinds, role: g.role.count, read: g.read.count } };
}

/** A deck under the inferred plan, under a one-tag pin of its top axis tag, and under no plan (an empty pin); the totals are the inferred plan's (the groups do not depend on the plan). */
export function checkDeck(
  deck: string, report: PlanReport, graph: PlanGraph,
  readStateOf: (name: string) => RecordRead | undefined, effectKindsOf: (name: string) => readonly string[] | undefined,
): { violations: string[]; totals: GroupTotals } {
  const inferred = checkGroups(deck, "inferred", report, graph, pinOf(report, "").plan, readStateOf, effectKindsOf);
  const violations = [...inferred.violations];
  const top = pickerTags(report)[0];
  if (top) violations.push(...checkGroups(deck, `pin ${top.tag}`, report, graph, pinOf(report, `?${encodePlanPin([top.tag])}`).plan, readStateOf, effectKindsOf).violations);
  violations.push(...checkGroups(deck, "no plan", report, graph, null, readStateOf, effectKindsOf).violations);
  return { violations, totals: inferred.totals };
}

/** Exit 1 on any violation and on no deck at all (a run that checked nothing proves nothing). */
export function groupCheckVerdict(r: { decks: number; violations: readonly string[] }): { code: 0 | 1; reasons: string[] } {
  const reasons: string[] = [];
  if (r.violations.length > 0) reasons.push(`${r.violations.length} violations`);
  if (r.decks === 0) reasons.push("no deck was checked");
  return { code: reasons.length > 0 ? 1 : 0, reasons };
}
