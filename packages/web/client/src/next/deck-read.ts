/** THE DECK'S CARDS BY WHO READ THEM (#1923): the record mapping of `@edh-seer/matcher/record-read` applied to the resolved deck, from the
 *  records the analysis's own `StaticLookup` already holds. No fetch happens here. */
import { normalizeName } from "@edh-seer/data/names";
import { physicalCardsOf, type RecordRead } from "@edh-seer/matcher/record-read";
import type { RecordSource } from "../lib/analysis-lookup.js";

export interface ReadEntry { name: string; copies: number }
export interface DeckRead {
  /** Cards (copies counted) in each state; the three plus `missing` sum to the resolved deck's cards, a two-faced card once. */
  counts: Record<RecordRead, number>;
  /** The physical cards in each state: disjoint, and one entry per name. */
  names: Record<RecordRead, ReadEntry[]>;
  /** Cards whose shard entry carries no `read` (an artifact built before the field): in none of the three, never guessed from `clauseSource`. */
  missing: ReadEntry[];
}

export const READ_STATES: readonly RecordRead[] = ["grammar-read", "model-read", "unread"];

export function deckReadOf(
  report: { cards: readonly { name: string; cardName?: string; isCompanion?: boolean }[]; quantities?: Readonly<Record<string, number>> },
  source: RecordSource,
  /** Only these physical cards (by name), for a section whose figures rest on a subset of the deck (#1925). Absent: the whole deck. */
  only?: ReadonlySet<string>,
): DeckRead {
  const out: DeckRead = { counts: { "grammar-read": 0, "model-read": 0, unread: 0 }, names: { "grammar-read": [], "model-read": [], unread: [] }, missing: [] };
  for (const card of physicalCardsOf(report)) {
    if (only && !only.has(card.name)) continue;
    const state = source.readStateOf(normalizeName(card.name));
    if (!state) { out.missing.push(card); continue; }
    out.counts[state] += card.copies;
    out.names[state].push(card);
  }
  return out;
}
