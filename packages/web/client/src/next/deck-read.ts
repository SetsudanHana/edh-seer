/** THE DECK'S CARDS BY WHO READ THEM (#1923): the record mapping of `@edh-seer/matcher/record-read` applied to the resolved deck, from the
 *  records the analysis's own `StaticLookup` already holds. No fetch happens here. */
import { normalizeName } from "@edh-seer/data/names";
import { physicalCardsOf, readOfRecord, type RecordRead } from "@edh-seer/matcher/record-read";
import type { RecordSource } from "../lib/analysis-lookup.js";

export interface ReadEntry { name: string; copies: number }
export interface DeckRead {
  /** Cards (copies counted) in each state; the three sum to the resolved deck's cards, a two-faced card once. */
  counts: Record<RecordRead, number>;
  /** The physical cards in each state: disjoint, and one entry per name. */
  names: Record<RecordRead, ReadEntry[]>;
}

export const READ_STATES: readonly RecordRead[] = ["grammar-read", "model-read", "unread"];

export async function deckReadOf(
  report: { cards: readonly { name: string; cardName?: string; isCompanion?: boolean }[]; quantities?: Readonly<Record<string, number>> },
  source: RecordSource,
): Promise<DeckRead> {
  const out: DeckRead = { counts: { "grammar-read": 0, "model-read": 0, unread: 0 }, names: { "grammar-read": [], "model-read": [], unread: [] } };
  for (const card of physicalCardsOf(report)) {
    const doc = await source.findByName(normalizeName(card.name));
    // A card the lookup never held has no record to read, which is the same answer as a record with no tags.
    const state = readOfRecord({ tags: doc ? await source.findOne(doc._id) : null });
    out.counts[state] += card.copies;
    out.names[state].push({ name: card.name, copies: card.copies });
  }
  return out;
}
