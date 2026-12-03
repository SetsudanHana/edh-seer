/** THE CARD PAGE'S `read` (#1862), one per card, from the census's own per-card function: `readOfCard` in `@edh-seer/tagger/read-state`.
 *  NODE-ONLY (it imports derive-worker for the stored-vs-grammar comparison): `build-static` calls it, the client never does.
 *  Kept out of `build-static-core.ts` because `static-lookup.ts` (the browser) imports that. */
import { attachMeldResult, meldResultName, type ClauseRecord } from "@edh-seer/tagger";
import { pageReadOf, readOfCard, staleRow, type CardFacts, type CoverageCard, type ReadState } from "@edh-seer/tagger/read-state";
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

/** One card's `read`, and the facts it came from. The doc is copied before the meld result is attached, so the shard's own card document is not touched. */
function readFor(card: PageCardDoc, src: PageReadSources): { read: NonNullable<CardPageRecord["read"]>; facts: CardFacts } {
  const doc = { ...card };
  const meld = meldResultName(doc as never);
  if (meld !== undefined) attachMeldResult(doc, src.byName(meld) as never);
  const answer = src.answers.get(card._id), row = src.rows.get(card._id);
  const r = readOfCard(doc, { ...(answer ? { answer } : {}), ...(row ? { row } : {}) });
  return { read: pageReadOf(r.read, r.facts), facts: r.facts };
}
export const pageReadFor = (card: PageCardDoc, src: PageReadSources): NonNullable<CardPageRecord["read"]> => readFor(card, src).read;

/** THE CENSUS STATE OF ONE CARD, by the same `readFor` the page's `read` uses (so a card entry in a card shard and its page record cannot disagree). */
export const cardReadState = (card: PageCardDoc, src: PageReadSources): ReadState => readFor(card, src).read.state;

/** `read` onto every card entry (#1923): the census state of each entry's card, additive beside `card`/`tags`/`combos`. An entry whose card has no document in `docOf` gets none.
 *  Refuses like `attachPageReads`: a stale derived row throws `StaleReadRowsError` and no entry is written. Returns how many entries got a state, by state. */
export function attachCardReads(
  entries: Iterable<{ card: { _id: string }; read?: ReadState }>,
  docOf: (id: string) => PageCardDoc | undefined,
  src: PageReadSources,
): Record<ReadState, number> {
  const counts: Record<ReadState, number> = { "grammar-read": 0, "model-read": 0, unread: 0 };
  const pending: [{ read?: ReadState }, ReadState][] = [];
  const stale: string[] = [];
  for (const e of entries) {
    const doc = docOf(e.card._id);
    if (!doc) continue;
    const { read, facts } = readFor(doc, src);
    if (staleRow(facts)) stale.push(doc.name);
    pending.push([e, read.state]);
  }
  if (stale.length > 0) throw new StaleReadRowsError(stale);
  for (const [e, state] of pending) { e.read = state; counts[state]++; }
  return counts;
}

/** THE CENSUS'S REFUSAL, ON THE PAGE PATH: a derived row not derived from what the read state reads (`staleRow`) cannot be trusted for `clauseSource`. */
export class StaleReadRowsError extends Error {
  constructor(readonly names: readonly string[]) {
    super(`${names.length} card(s) have a derived row that does not match their stored answer or printed text (stale; run derive-corpus.ts --force): ${names.slice(0, 10).join("; ")}${names.length > 10 ? `; (+${names.length - 10} more)` : ""}`);
    this.name = "StaleReadRowsError";
  }
}

/** Writes `read` onto every page record of the partner build. `index` is the name index (a row's `slug` and `name`); `docOf` the raw card document of a page card by name.
 *  A name with no document or no record is skipped (a record exists for exactly the page cards, so none is in practice). Returns how many records got a `read`. Throws `StaleReadRowsError` (the census's `staleRow` refusal) and writes none. */
export function attachPageReads(
  shards: ReadonlyMap<string, Record<string, CardPageRecord>>,
  index: readonly { name: string; slug: string }[],
  shardOf: (slug: string) => string,
  docOf: (name: string) => PageCardDoc | undefined,
  src: PageReadSources,
): number {
  let n = 0;
  const pending: [CardPageRecord, NonNullable<CardPageRecord["read"]>][] = [];
  const stale: string[] = [];
  for (const e of index) {
    const rec = shards.get(shardOf(e.slug))?.[e.slug];
    const doc = docOf(e.name);
    if (!rec || !doc) continue;
    const { read, facts } = readFor(doc, src);
    if (staleRow(facts)) stale.push(doc.name);
    pending.push([rec, read]);
    n++;
  }
  // Refused before any record is written: a refused build has no half-written reads.
  if (stale.length > 0) throw new StaleReadRowsError(stale);
  for (const [rec, read] of pending) rec.read = read;
  return n;
}
