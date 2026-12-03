import { useMemo } from "react";
import { useLocation } from "react-router";
import { pinOf } from "@edh-seer/matcher/deck-plan";
import type { PlanReport } from "@edh-seer/matcher/deck-plan";

/** THE PLAN IN FORCE, read from `?plan=` the one way every section of the new report reads it (#1925, #1927): the pin (`null` = none, so the inferred axis
 *  applies), the tags it names that this deck does not know, and the plan they make (`null` for an empty pin). `search` is the router's, which is only
 *  ever written through the router. */
export function usePlanPin(report: PlanReport): { search: string; pin: string[] | null; unknown: string[]; plan: ReturnType<typeof pinOf>["plan"] } {
  const { search } = useLocation();
  const read = useMemo(() => pinOf(report, search), [report, search]);
  return { search, ...read };
}
