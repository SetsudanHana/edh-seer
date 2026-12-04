/** SUPPLY AND DEMAND OF THE NEW REPORT (#1939): who makes and who wants each resource the deck's cards ask for, from the census `deckMath.demand` is cut from.
 *  Counts and names only. The census is `@edh-seer/matcher/supply-demand-names`, over the cards the analysis's own lookup still holds; this adds the words
 *  (`demandSentence`, the leaf the current report words the same keys with) and the order. Nothing here reads `available` or compares the two counts. */
import { demandSentence } from "../lib/demand-sentence.js";
import { resourceRowsOf, type DeckSource } from "@edh-seer/matcher/supply-demand-names";
import type { DeckReport } from "@edh-seer/engine";
import type { RecordSource } from "../lib/analysis-lookup.js";

export interface SupplyDemandRow {
  key: string;
  label: string;
  /** One entry per copy in the deck (a card in two copies is named twice), so a count and its names cannot disagree. */
  producers: string[];
  consumers: string[];
}

/** The rows in display order: the more cards on a row (producers plus consumers) first, then by label, then by key: a total order. */
export function sortRows(rows: readonly SupplyDemandRow[]): SupplyDemandRow[] {
  return [...rows].sort((a, b) =>
    b.producers.length + b.consumers.length - (a.producers.length + a.consumers.length)
    || (a.label < b.label ? -1 : a.label > b.label ? 1 : 0)
    || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

/** A source that can give a card's tags, not only its read state (`StaticLookup` can; a fixture's plain object may not). */
export const canGiveTags = (source: RecordSource | null): source is RecordSource & DeckSource =>
  !!source && typeof (source as Partial<DeckSource>).findByName === "function" && typeof (source as Partial<DeckSource>).findOne === "function";

type ReportInput = Pick<DeckReport, "cards"> & { quantities?: DeckReport["quantities"]; state?: DeckReport["state"] };

/** Every key with a producer or a consumer, labelled and in order, and the physical cards they name. `missing`: cards the source could not find. */
export async function supplyDemandOf(report: ReportInput, source: DeckSource): Promise<{ rows: SupplyDemandRow[]; names: Set<string>; missing: string[] }> {
  const { rows: census, missing } = await resourceRowsOf(report as never, source);
  const rows = census
    .filter((r) => r.producers.length + r.consumers.length > 0)
    .map((r) => ({ ...r, label: demandSentence(r.key) }));
  const names = new Set(rows.flatMap((r) => [...r.producers, ...r.consumers]));
  return { rows: sortRows(rows), names, missing };
}
