/** THE CARD PAGE'S `read` (#1862), one per card, from the census's own per-card function: `readOfCard` in `@edh-seer/tagger/read-state`.
 *  NODE-ONLY (it imports derive-worker for the stored-vs-grammar comparison): `build-static` calls it, the client never does.
 *  Kept out of `build-static-core.ts` because `static-lookup.ts` (the browser) imports that. */
import { attachMeldResult, meldResultName, type ClauseRecord } from "@edh-seer/tagger";
import { pageReadOf, readOfCard, type CoverageCard } from "@edh-seer/tagger/read-state";
import type { CardPageRecord } from "./partners-core.js";

export type PageCardDoc = CoverageCard & { _id: string };
export interface PageReadSources {
  /** `cardClauses` documents (tokens left out) by oracle id: the bought answer. */
  answers: ReadonlyMap<string, { segmentHash: string; canonical: ClauseRecord[] }>;
  /** `cardTagsDerived` rows (tokens left out) by oracle id. */
  rows: ReadonlyMap<string, { clauseSource?: "grammar" | "model"; segmentHash?: string }>;
  /** The card a meld card melds into, by name (derive-corpus attaches it before reading). */
  byName: (name: string) => unknown;
}

/** One card's `read`. The doc is copied before the meld result is attached, so the shard's own card document is not touched. */
export function pageReadFor(card: PageCardDoc, src: PageReadSources): NonNullable<CardPageRecord["read"]> {
  const doc = { ...card };
  const meld = meldResultName(doc as never);
  if (meld !== undefined) attachMeldResult(doc, src.byName(meld) as never);
  const answer = src.answers.get(card._id), row = src.rows.get(card._id);
  return pageReadOf(readOfCard(doc, { ...(answer ? { answer } : {}), ...(row ? { row } : {}) }).read);
}

/** Writes `read` onto every page record of the partner build. `index` is the name index (a row's `slug` and `name`); `docOf` the raw card document of a page card by name.
 *  A name with no document or no record is skipped (a record exists for exactly the page cards, so none is in practice). Returns how many records got a `read`. */
export function attachPageReads(
  shards: ReadonlyMap<string, Record<string, CardPageRecord>>,
  index: readonly { name: string; slug: string }[],
  shardOf: (slug: string) => string,
  docOf: (name: string) => PageCardDoc | undefined,
  src: PageReadSources,
): number {
  let n = 0;
  for (const e of index) {
    const rec = shards.get(shardOf(e.slug))?.[e.slug];
    const doc = docOf(e.name);
    if (!rec || !doc) continue;
    rec.read = pageReadFor(doc, src);
    n++;
  }
  return n;
}
