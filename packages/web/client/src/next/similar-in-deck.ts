/** SIMILAR IN THIS DECK, THE NUMBERS (#1941): which deck cards do similar work as which, from `inDeckRedundancy` (the drawer's `findRedundancy`, in-deck hits only),
 *  and each card's edge count, the number the Plan table shows (`cardCounts`). Counts and names only. */
import type { DeckReport } from "@edh-seer/engine";
import { cardCounts } from "@edh-seer/matcher/deck-plan";
import type { RedundancyRow } from "@edh-seer/matcher/redundancy-static";
import type { AnalyzeResponse } from "../types.js";
import { canGiveTags } from "./supply-demand.js";
import type { RecordSource } from "../lib/analysis-lookup.js";

/** The tier headings. Same, close and output are the card drawer's words; the drawer's outcome heading ("Damage instead of life loss, or the reverse") fails the ban list, so this section words it plainly. */
export const TIER_LABEL: Record<"same" | "close" | "output" | "outcome", string> = {
  same: "Same effect", close: "Close variants", output: "Same result, different trigger", outcome: "Same result by damage or life loss",
};

export interface SimilarInDeckRow { name: string; hits: readonly RedundancyRow[]; edges: number }
export interface SimilarInDeck {
  /** Cards with at least one in-deck hit: most hits first, then most edges, then name. */
  rows: SimilarInDeckRow[];
  /** Cards that were read and have no in-deck hit. */
  none: number;
  /** Cards the lookup holds no record of, and cards it holds with no tags (unread): said apart, and never counted as having no similar card. */
  notFound: string[];
  noReading: string[];
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** The rows from the hits of each readable card and the edges of every card. Pure. */
export function similarRowsOf(
  hits: ReadonlyMap<string, readonly RedundancyRow[]>,
  edges: ReadonlyMap<string, number>,
  cards: readonly string[],
  absent: { notFound?: readonly string[]; noReading?: readonly string[] } = {},
): SimilarInDeck {
  const rows: SimilarInDeckRow[] = [];
  const notFound: string[] = [], noReading: string[] = [];
  const lost = new Set(absent.notFound), unread = new Set(absent.noReading);
  let none = 0;
  for (const name of cards) {
    const h = hits.get(name);
    if (lost.has(name)) notFound.push(name);
    else if (unread.has(name) || !h) noReading.push(name);
    else if (h.length === 0) none++;
    else rows.push({ name, hits: h, edges: edges.get(name) ?? 0 });
  }
  rows.sort((a, b) => b.hits.length - a.hits.length || b.edges - a.edges || cmp(a.name, b.name));
  return { rows, none, notFound, noReading };
}

/** The whole section's data for one analysis, from the tags the analysis's own lookup holds. The engine loads on the first call, as the drawer's does. */
export async function similarInDeckOf(data: AnalyzeResponse, source: RecordSource | null): Promise<SimilarInDeck | null> {
  if (!canGiveTags(source)) return null;
  const { inDeckRedundancy } = await import("@edh-seer/matcher/redundancy-static");
  const report: DeckReport = data.report;
  const { hits, notFound, noReading } = await inDeckRedundancy({ report, commanderColorIdentity: data.commanderColorIdentity, lookup: source });
  const counted = cardCounts(report, data.graph, null).cards;
  return similarRowsOf(hits, new Map(counted.map((c) => [c.name, c.edges] as const)), counted.map((c) => c.name), { notFound, noReading });
}
