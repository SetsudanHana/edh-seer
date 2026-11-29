/** PER-CLAUSE COVERAGE for the grammar census (#1848). Split from the instrument so a test can read a card's text without Mongo. */
import { grammarClauseRecords, segment } from "@edh-seer/tagger";

export interface CoverageCard { name: string; oracleText?: string; keywords?: string[]; typeLine?: string }

/** The clauses of a card (reminder-only lines state nothing and have no record, except a Saga's own reminder line, clause-record.ts). */
export const countedClauses = (text: string, keywords: string[], typeLine: string) =>
  segment(text, keywords, typeLine).filter((c) => !(c.kind === "reminder" && !/^\(As this Saga enters\b/.test(c.text)));

/** CLAUSES READ, PER CLAUSE (#1848 review): `grammarClauseRecords` returns at its first refusal, so the card-level read stops there and a card
 *  whose first line is refused reads "0 of N" though its other lines read. A card the grammar reads completely is all read. For a blocked card
 *  each PRINTED LINE is read on its own (the card's text cut at its newlines, the card's keywords and type line kept) and its clauses counted
 *  by that reading: a clause is read when its line's own reading reached it. The first blocker stays the whole-card reading's.
 *  CEILING: a line is read WITHOUT its neighbours, so a clause whose reading depends on one is counted unread when alone: a modal bullet read
 *  without its "Choose one" header, an "it" / "that creature" back-reference to an earlier line, a Saga chapter without the Saga's lore counters;
 *  and a clause after the first refusal INSIDE its own line is not tried. `aloneUnread` measures the first on the complete cards. */
export function coverageOf(doc: CoverageCard, g: ReturnType<typeof grammarClauseRecords>): { read: number; total: number; aloneUnread: boolean } {
  const keywords = doc.keywords ?? [], typeLine = doc.typeLine ?? "";
  const total = countedClauses(doc.oracleText ?? "", keywords, typeLine).length;
  let read = 0, aloneUnread = false;
  for (const line of (doc.oracleText ?? "").split("\n")) {
    const lineClauses = countedClauses(line, keywords, typeLine);
    if (lineClauses.length === 0) continue;
    const gl = grammarClauseRecords({ name: doc.name, oracleText: line, keywords, typeLine });
    const ids = new Set(lineClauses.map((c) => c.id));
    read += gl.complete ? lineClauses.length : gl.records.filter((r) => ids.has(r.id as number)).length;
    if (!gl.complete) aloneUnread = true;
  }
  // A card whose WHOLE reading is blocked never reads "N of N" (owner 2026-11-29): its blocker depends on another line, so at least one clause is not read in context.
  return g.complete ? { read: total, total, aloneUnread } : { read: Math.min(read, Math.max(total - 1, 0)), total, aloneUnread };
}

