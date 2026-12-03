/** THE FALSIFIERS OF THE NEW REPORT'S PLAN TABLE, apart from the script (which runs on import) so they can be tested (#1925).
 *  Pure: a report and its graph in, the violations out. */
import { deckPlan, pinOf, pickerTags, type DeckPlan, type PlanGraph, type PlanReport } from "@edh-seer/matcher/deck-plan";
import { encodePlanPin } from "@edh-seer/matcher/on-plan";

/** One plan's table, checked: on-plan <= edges for every card row and for the deck, and no plan tag carried by more edges than the deck has. */
export function checkPlan(deck: string, label: string, d: DeckPlan): string[] {
  const out: string[] = [];
  for (const c of d.cards) {
    if (c.onPlan !== null && c.onPlan > c.edges) out.push(`${deck} [${label}] ${c.name}: ${c.onPlan} on-plan edges > ${c.edges} edges`);
    if (c.partners > 0 && c.edges < c.partners) out.push(`${deck} [${label}] ${c.name}: ${c.edges} edges < ${c.partners} partners`);
  }
  if (d.totals.onPlan !== null && d.totals.onPlan > d.totals.edges) out.push(`${deck} [${label}] deck: ${d.totals.onPlan} on-plan edges > ${d.totals.edges} edges`);
  for (const t of d.planTags) if (t.edges > d.totals.edges) out.push(`${deck} [${label}] plan tag ${t.tag}: ${t.edges} edges > the deck's ${d.totals.edges}`);
  return out;
}

/** A deck under the inferred plan and under a one-tag pin of its top axis tag (read through the same `?plan=` parse the page uses). A deck with no axis has only the first. */
export function checkDeck(deck: string, report: PlanReport, graph: PlanGraph): { violations: string[]; rows: number; pinned: boolean; unplaced: string[] } {
  const inferred = deckPlan(report, graph, pinOf(report, "").plan);
  const violations = checkPlan(deck, "inferred", inferred);
  const top = pickerTags(report)[0];
  if (!top) return { violations, rows: inferred.cards.length, pinned: false, unplaced: inferred.unplaced };
  const pin = pinOf(report, `?${encodePlanPin([top.tag])}`);
  if (pin.pin?.length !== 1 || pin.pin[0] !== top.tag) violations.push(`${deck}: the pin of ${top.tag} did not read back from its own URL`);
  violations.push(...checkPlan(deck, `pin ${top.tag}`, deckPlan(report, graph, pin.plan)));
  return { violations, rows: inferred.cards.length, pinned: true, unplaced: inferred.unplaced };
}

/** Exit 1 on any violation, on any unplaced card, and on no deck at all (a run that checked nothing proves nothing). */
export function planCheckVerdict(r: { decks: number; violations: readonly string[]; unplaced: readonly string[] }): { code: 0 | 1; reasons: string[] } {
  const reasons: string[] = [];
  if (r.violations.length > 0) reasons.push(`${r.violations.length} violations`);
  // A card the table cannot place (no front-face node) is left out of it; that is never silent, and it is expected to be none.
  if (r.unplaced.length > 0) reasons.push(`${r.unplaced.length} ${r.unplaced.length === 1 ? "card" : "cards"} with no front node, left out of the table`);
  if (r.decks === 0) reasons.push("no deck was checked");
  return { code: reasons.length > 0 ? 1 : 0, reasons };
}
