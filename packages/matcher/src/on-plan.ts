import { reasonAxisWeight } from "./axis.js";

/** ON-PLAN (#1908): an interaction (a verified reason between two cards) is ON-PLAN when its tag serves the deck's plan. An ATTRIBUTE shown
 *  beside the edge count. NEVER multiplied into the count, into a sort key that also holds the count, or into any score.
 *
 *  Pure, and light on purpose: the commander and card pages import it, so it takes the plan as DATA (theme tags the build stored, the report's axis)
 *  and imports only `axis.ts`. The weights are `reasonAxisWeight`'s, so it inherits three behaviours: a relation family reads its parent theme
 *  (`RELATION_PARENTS`), a graveyard-counting `scales:` reads the graveyard themes, and `ramp-target` / `land-condition` / `prowess` stay at 0
 *  (`ZERO_ON_PURPOSE`). The report's own edge weights are a separate module and are not read here. */

/** The least weight at which a reason counts as on-plan (owner ruling). This module's own constant: the report's and the cut list's hold the same value, and neither is this. */
export const ON_PLAN_MIN = 0.25;

/** A plan: tag -> weight. */
export type Plan = ReadonlyMap<string, number>;
/** What a reason needs to be weighed: its tag, and its scaling (a graveyard count reads other themes). */
export interface PlanReason { tag: string; scaling?: string | undefined }

export const onPlanWeight = (r: PlanReason, plan: Plan): number => reasonAxisWeight(r, plan);
export const isOnPlan = (r: PlanReason, plan: Plan): boolean => onPlanWeight(r, plan) >= ON_PLAN_MIN;

const GY = "~gy";
/** A reason's tag as the matrix writes it: a graveyard-scaling `scales:` reason is told from the board-scaling one (`reasonTag` in matrix-oracle.ts, kept equal by a test). */
export const planKey = (r: PlanReason): string => (r.scaling === "per-graveyard" && r.tag.startsWith("scales:") ? `${r.tag}${GY}` : r.tag);
const reasonOfKey = (key: string): PlanReason => (key.endsWith(GY) && key.startsWith("scales:") ? { tag: key.slice(0, -GY.length), scaling: "per-graveyard" } : { tag: key });

/** One pair of cards. `edges`: the distinct tags over both directions (plus the meld). `onPlan`: those of them that are on-plan, so `onPlan <= edges` by construction.
 *  `onPlanWeight`: the strongest weight among the pair's reasons. */
export interface PairSummary { edges: number; onPlan: number; onPlanWeight: number }

/** A pair from its tags in the matrix's spelling (`planKey`): the matrix cells, which hold strings and not reasons. */
export function tagSummary(keys: Iterable<string>, plan: Plan): PairSummary {
  let edges = 0, onPlan = 0, best = 0;
  for (const key of new Set(keys)) {
    edges++;
    const w = onPlanWeight(reasonOfKey(key), plan);
    if (w >= ON_PLAN_MIN) onPlan++;
    if (w > best) best = w;
  }
  return { edges, onPlan, onPlanWeight: best };
}

/** A pair from its reasons (both directions and the meld, flat). */
export const pairSummary = (reasons: readonly PlanReason[], plan: Plan): PairSummary => tagSummary(reasons.map(planKey), plan);

/** Every tag at weight 1. */
export const planFromTags = (tags: Iterable<string>): Plan => new Map([...tags].map((t) => [t, 1] as const));

/** THE REPORT'S PLAN. No pin: the inferred axis as inferred. A pin: exactly the pinned tags at 1, the inferred axis DROPPED, not blended. An empty pin is no plan (`null`). */
export function reportPlan(axis: readonly { tag: string; weight: number }[], pin: readonly string[] | null): Plan | null {
  if (pin === null) return new Map(axis.map((a) => [a.tag, a.weight] as const));
  return pin.length === 0 ? null : planFromTags(pin);
}

/** A COMMANDER PAGE'S PLAN: the commander's own theme tags (`planTags` on its record), at 1 each; `?with=` is the union of both commanders' lists.
 *
 *  CEILING: the own-theme families a deck weighs by its own statistic (`OWN_THEME_FAMILIES`: tutor, copies, doubles ...) have no weight without a deck. On a
 *  commander or card page a reason from one of them is never on-plan: no commander's theme tags include one (`axisThemeTags` yields no relation tags;
 *  0 of 3,791 commanders carry one in `commanderPlanTags`, measured 2026-12-02). */
export const commanderPlan = (themeTagLists: readonly (readonly string[])[]): Plan => planFromTags(themeTagLists.flat());

/** A CARD PAGE'S PLAN: the named commander's (and `with`'s), as on its own page; `undefined` with no `?commander=`, and then the column is absent, not zero. */
export const cardPagePlan = (themeTagLists: readonly (readonly string[])[] | undefined): Plan | null =>
  themeTagLists === undefined ? null : commanderPlan(themeTagLists);

/** `plan=<tag>,<tag>`, each tag `encodeURIComponent`-encoded (three pair tags hold a comma). */
export const encodePlanPin = (tags: readonly string[]): string => `plan=${tags.map(encodeURIComponent).join(",")}`;

/** THE PIN OUT OF A QUERY STRING. The RAW value is split on the literal comma BEFORE each tag is decoded: a `URLSearchParams` would decode `%2C` first
 *  and split a tag in two. `pin` is `null` with no `plan=` at all, `[]` for an empty `plan=` (no plan). An unknown tag (`known` says no), or one that
 *  does not decode, is ignored and returned in `unknown` for the page to show. Duplicates keep their first place. */
export function parsePlanPin(search: string, known: (tag: string) => boolean): { pin: string[] | null; unknown: string[] } {
  const part = search.replace(/^\?/, "").split("&").find((p) => p === "plan" || p.startsWith("plan="));
  if (part === undefined) return { pin: null, unknown: [] };
  const pin: string[] = [];
  const unknown: string[] = [];
  for (const raw of part.slice("plan=".length).split(",")) {
    if (raw === "") continue;
    let tag: string;
    try { tag = decodeURIComponent(raw); } catch { if (!unknown.includes(raw)) unknown.push(raw); continue; }
    if (!known(tag)) { if (!unknown.includes(tag)) unknown.push(tag); continue; }
    if (!pin.includes(tag)) pin.push(tag);
  }
  return { pin, unknown };
}
