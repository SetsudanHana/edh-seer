import { normalizeName } from "@edh-seer/data/names";
import { orbitData, type DeckOrbitData } from "@edh-seer/matcher/orbit-data";
import { pinOf } from "@edh-seer/matcher/deck-plan";
import type { Plan } from "@edh-seer/matcher/on-plan";
import type { AnalyzeResponse } from "../types.js";
import type { RecordSource } from "./analysis-lookup.js";

/** `OrbitData` for a deck, built the one way the new report and the precon pages both build it (no React, so `build-precons` runs it in node): the analysis's report and graph,
 *  each card's read state and effect kinds from the lookup that analysis used, and the plan given. */
export function orbitDataOf(data: AnalyzeResponse, source: RecordSource | null, plan: Plan | null): DeckOrbitData {
  return orbitData({
    report: data.report, graph: data.graph, plan,
    readStateOf: (n) => source?.readStateOf(normalizeName(n)),
    effectKindsOf: (n) => (source?.effectKindsOf ? source.effectKindsOf(normalizeName(n)) : []),
  });
}

/** The same with the plan the report infers when nothing is pinned (`?plan=` empty), which is the plan a page with no pin opens on. */
export const unpinnedOrbitData = (data: AnalyzeResponse, source: RecordSource | null): DeckOrbitData => orbitDataOf(data, source, pinOf(data.report, "").plan);
