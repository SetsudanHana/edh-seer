/** THE THREE-WAY READ STATE OF ONE STATIC CARD RECORD, and the physical cards of a report: the two pure halves of the new report's
 *  deck-wide read share (#1923). A LEAF: it imports nothing at runtime, so the browser and an instrument can both take it.
 *
 *  This is the shard record's own reading (`tags` null = underived, otherwise `tags.clauseSource`), the one `build-search.mts` already
 *  uses for its `read` column. It is NOT the census's `readOfCard`, which also compares the stored answer with the printed text; the
 *  agreement instrument (`deck-read-agreement.ts`) counts where the two differ. */
import type { ReadState } from "@edh-seer/tagger/read-state";

/** The same union as the census's `ReadState`, imported type-only so no node code rides along. */
export type RecordRead = ReadState;

/** `tags` is typed loosely on purpose: `clauseSource` is stored on the derived row and shipped in the shard, but is not a declared field of `CardTags`. */
export function readOfRecord(rec: { tags?: object | null }): RecordRead {
  const source = (rec.tags as { clauseSource?: string } | null | undefined)?.clauseSource;
  return source === "grammar" ? "grammar-read" : source === "model" ? "model-read" : "unread";
}

interface ReportCards {
  cards: readonly { name: string; cardName?: string; isCompanion?: boolean }[];
  quantities?: Readonly<Record<string, number>>;
}

/** THE DECK'S CARDS AS PHYSICAL CARDS, one per name, with their copies. A report row is a FACE (`name`), so a two-faced card has two rows
 *  and is one card: `cardName ?? name` is the physical name, and `quantities` (keyed by it) carries the copies of a repeated card. The
 *  companion is outside the 100 and is not counted. Tokens are not report cards, so they never appear. */
export function physicalCardsOf(report: ReportCards): { name: string; copies: number }[] {
  const seen = new Set<string>();
  const out: { name: string; copies: number }[] = [];
  for (const row of report.cards) {
    if (row.isCompanion) continue;
    const name = row.cardName ?? row.name;
    if (seen.has(name)) continue;
    seen.add(name);
    out.push({ name, copies: report.quantities?.[name] ?? 1 });
  }
  return out;
}
