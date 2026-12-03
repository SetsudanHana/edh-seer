/** THE LOOKUP AN ANALYSIS USED, KEPT BESIDE ITS RESULT (#1923).
 *
 *  `analyzeDeckStatic` makes a fresh `StaticLookup` per analysis and drops it, so the shard records it fetched (each card and its
 *  tags) are gone once the report is returned. The new report needs them to say who read each card; fetching them again would
 *  be a second round trip for data already in memory, and a field on `DeckAnalysis` would change the frozen report.
 *
 *  A WeakMap keyed by the returned response object: nothing is added to it, and the entry goes when the response does. A response
 *  that did not come through `analyzeDeckStatic` (a test fixture) has no entry, and the caller says so rather than guessing. */
import type { CardDoc } from "@edh-seer/data/docs";
import type { CardTags } from "@edh-seer/tagger";

/** The two reads of `StaticLookup` the read share needs, structurally, so a test can pass a plain object. */
export interface RecordSource {
  findByName(normalized: string): Promise<CardDoc | null>;
  findOne(oracleId: string): Promise<CardTags | null>;
}

const lookups = new WeakMap<object, RecordSource>();

export const rememberLookup = (response: object, lookup: RecordSource): void => { lookups.set(response, lookup); };
export const lookupOf = (response: object): RecordSource | null => lookups.get(response) ?? null;
