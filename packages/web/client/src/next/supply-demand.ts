/** SUPPLY AND DEMAND OF THE NEW REPORT (#1939): who makes and who wants each resource the deck's cards ask for, from the census `deckMath.demand` is cut from.
 *  Counts and names only. The census is `@edh-seer/matcher/supply-demand-names`, over the cards the analysis's own lookup still holds; this adds the words
 *  (`demandSentence`, the leaf the current report words the same keys with) and the order. Nothing here reads `available` or compares the two counts. */
import { demandSentence } from "../lib/demand-sentence.js";
import { demandedRows, resourceRowsOf, type DeckSource } from "@edh-seer/matcher/supply-demand-names";
import type { DeckReport } from "@edh-seer/engine";
import type { RecordSource } from "../lib/analysis-lookup.js";

export interface SupplyDemandRow {
  key: string;
  label: string;
  /** One entry per copy in the deck (a card in two copies is named twice), so a count and its names cannot disagree. */
  producers: string[];
  consumers: string[];
  /** The key needs no particular card (`ResourceRow.selfSupplied`: a self trigger, a phase, an opponent's routine action, a deck-level cast): no producer count is shown, and it counts as none when sorting. */
  selfSupplied: boolean;
  /** Consumers whose every trigger on this key is about themselves (`ResourceRow.ownOnly`): counted, and marked in the name list. */
  ownOnly: string[];
}
/** The producers a row shows and sorts by: none for a self-supplied row. */
export const shownProducers = (r: Pick<SupplyDemandRow, "producers" | "selfSupplied">): number => (r.selfSupplied ? 0 : r.producers.length);

/** The rows in display order: the more cards on a row (producers plus consumers) first, then by label, then by key: a total order. */
export function sortRows(rows: readonly SupplyDemandRow[]): SupplyDemandRow[] {
  return [...rows].sort((a, b) =>
    shownProducers(b) + b.consumers.length - (shownProducers(a) + a.consumers.length)
    || (a.label < b.label ? -1 : a.label > b.label ? 1 : 0)
    || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

/** A source that can give a card's tags, not only its read state (`StaticLookup` can; a fixture's plain object may not). */
export const canGiveTags = (source: RecordSource | null): source is RecordSource & DeckSource =>
  !!source && typeof (source as Partial<DeckSource>).findByName === "function" && typeof (source as Partial<DeckSource>).findOne === "function";

type ReportInput = Pick<DeckReport, "cards"> & { quantities?: DeckReport["quantities"]; state?: DeckReport["state"] };

/** Every key some card asks for (`demandedRows`), labelled and in order, and the physical cards they name. `missing`: cards the source could not find. */
export async function supplyDemandOf(report: ReportInput, source: DeckSource): Promise<{ rows: SupplyDemandRow[]; names: Set<string>; missing: string[]; incomplete: boolean }> {
  const { rows: census, missing, incomplete } = await resourceRowsOf(report as never, source);
  const rows = demandedRows(census)
    .map((r) => ({ ...r, label: demandSentence(r.key) }));
  const names = new Set(rows.flatMap((r) => [...r.producers, ...r.consumers]));
  return { rows: sortRows(rows), names, missing, incomplete };
}
