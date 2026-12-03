/** THE LOOKUP AN ANALYSIS USED, KEPT BESIDE ITS RESULT (#1923).
 *
 *  `analyzeDeckStatic` makes a fresh `StaticLookup` per analysis and drops it, so the shard records it fetched (each card and its
 *  tags) are gone once the report is returned. The new report needs them to say who read each card; fetching them again would
 *  be a second round trip for data already in memory, and a field on `DeckAnalysis` would change the frozen report.
 *
 *  A WeakMap keyed by the returned response object: nothing is added to it, and the entry goes when the response does. A response
 *  that did not come through `analyzeDeckStatic` (a test fixture) has no entry, and the caller says so rather than guessing. */
import type { ReadState } from "@edh-seer/tagger/read-state";

/** The one read of `StaticLookup` the read share needs, structurally, so a test can pass a plain object: the census state build-static wrote on the card's shard entry. */
export interface RecordSource {
  readStateOf(normalized: string): ReadState | undefined;
  /** The effect kind of each of the card's abilities (`StaticLookup.effectKindsOf`), for the three-groups strip's role chips (#1927). Absent on a source that has none. */
  effectKindsOf?(normalized: string): readonly string[] | undefined;
}

const lookups = new WeakMap<object, RecordSource>();

export const rememberLookup = (response: object, lookup: RecordSource): void => { lookups.set(response, lookup); };
export const lookupOf = (response: object): RecordSource | null => lookups.get(response) ?? null;
