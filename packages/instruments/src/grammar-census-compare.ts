/** The census's own comparison of a stored model answer with the grammar's reading of the same card (derive-worker `deriveRow`'s switch test):
 *  both derived the way derive-corpus derives them (stored amounts carried onto the grammar's records), then `deriveDiff`. One definition,
 *  used by the census and by the grammar judging sheet (#1856), so the sheet's 2,285 comparable cards ARE the census's. */
import { deriveCardTags, deriveDiff, deriveInputOf, type Ability, type ClauseRecord } from "@edh-seer/tagger";
import { carryStoredAmounts } from "@edh-seer/tagger/derive-worker";

const derivedOptions = { foldGrantTwins: false, collapseZoneSearches: false } as const;

/** `g` is `grammarClauseRecords(doc)` for a card it reads completely; `answer` the stored clause records matching the printed text. */
export function storedVersusGrammar(
  doc: { _id: string; name: string },
  answer: readonly ClauseRecord[],
  g: { records: ClauseRecord[]; readings?: unknown },
): { stored: Ability[]; grammar: Ability[]; key: string | null } {
  const stored = deriveCardTags(deriveInputOf(doc as never, doc._id, doc.name, answer as never), derivedOptions).abilities;
  const grammar = deriveCardTags(deriveInputOf(doc as never, doc._id, doc.name, carryStoredAmounts(g.records, answer as never), undefined, g.readings as never), derivedOptions).abilities;
  return { stored, grammar, key: deriveDiff(stored, grammar) };
}
