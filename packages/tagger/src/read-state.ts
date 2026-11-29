/** THE PER-CARD READ STATE (#1848 census, #1862 card pages), moved out of the instruments package so the engine can import it (nothing in matcher may import @edh-seer/instruments).
 *  The census (packages/instruments/src/grammar-census-core.ts) and `build-static` both call `readOfCard`: one implementation. Originally the PURE CORE of the whole-corpus grammar census (#1848): which cards are READ, by what, and what stops the rest.
 *
 *  THE DENOMINATOR is every card in the `cards` collection that `derive-corpus` derives (`deriveScopeFilter`: commander-legal,
 *  commander-banned (#1849) and upcoming spoilers). Every other card is counted by class in `excluded`, never silently dropped:
 *    - token       a token is not in `cards` (its own `tokens` collection); counted from there, never in the denominator
 *    - sticker     a Stickers card (`isStickerCard`): dropped from the whole engine (owner 2026-10-02/14), not in `cards` any more
 *    - not-legal   not commander-legal and not an upcoming spoiler (schemes, planes, vanguards, conspiracies, Attractions, silver
 *                  border and the like), broken down by kind: the same reason
 *    The states below sum to the denominator and to nothing else.
 *
 *  READ STATE, exactly one per card (`readStateOf`), first rule that holds:
 *    grammar-read  1. the grammar reads the card completely and no stored answer matches its printed text (the grammar-only pass of
 *                     derive-corpus: no clause doc, or one bought for text the card no longer prints)
 *                  2. a stored answer matches and the stored derived row says `clauseSource: "grammar"` (the card-by-card switch took it)
 *                  3. a stored answer matches, the grammar reads the card completely and derives the same abilities (`deriveDiff` null):
 *                     the issue's "grammar-complete and deriving the same as stored" -- counted apart as `sameAsStored`, because
 *                     derive-corpus keeps the stored answer for it (mana differs) so its row still says model
 *    model-read    a stored answer matches the printed text and none of the rules above holds: the abilities derive from bought clauses
 *    unread        neither: no clause record at all (and the grammar is blocked), or only a record bought for text the card no longer
 *                  prints (`stale-answer`) and the grammar is blocked. A card with NO CLAUSE RECORD is therefore counted, as unread.
 *
 *  COVERAGE is the GRAMMAR's, for every card whatever its state: clauses read / clauses total, and the blocker of the first clause it
 *  did not read (`kind` and a phrase SHAPE: the phrase lowercased, the card's name as `~`, numbers as `N`, mana as `{}`, six words).
 *
 *  Compared with the search build's `read` column (packages/web/scripts/build-search.mts, #1796): that column is the derived row's
 *  `clauseSource` as stored (grammar / model), `unread` = a row with null tags, `no-record` = a name-index row with no shard record. The
 *  census agrees on grammar vs model by source for every card whose stored answer matches its text, and DIFFERS in three stated ways:
 *  rule 3 (a model row the grammar reads identically is grammar-read here), `stale-answer` (a model row built from superseded text is
 *  unread here), and the population (the build's is the name index, this one is the derive scope). The census is the authority. */

import { grammarClauseRecords } from "./grammar/clause-record.js";
import { segment } from "./segment.js";
import { segmentHash } from "./clause-store.js";
import { deriveInputOf } from "./derive-input.js";
import { deriveCardTags } from "./derive/derive.js";
import { deriveDiff } from "./grammar/derive-diff.js";
import { carryStoredAmounts } from "./derive-worker.js";
import type { Ability } from "./schema.js";
import type { ClauseRecord } from "./canonicalize.js";

export type ReadState = "grammar-read" | "model-read" | "unread";
export type ReadReason = "grammar-only" | "switched" | "same-as-stored" | "bought" | "stale-answer" | "no-record";

/** The facts about one card the rule needs, all plain data (the instrument gathers them; a card page can too). */
export interface CardFacts {
  name: string;
  /** A clause doc exists for the card. */
  hasAnswer: boolean;
  /** ...and its segmentHash equals the hash of the card's printed text (a mismatch is an erratum: the answer is for old text). */
  answerMatchesText: boolean;
  /** The derived row's `clauseSource`, when the card has one. */
  rowSource?: "grammar" | "model";
  /** The hashes `staleRow` compares: the derived row's, the stored answer's, the printed text's. */
  rowHash?: string;
  answerHash?: string;
  textHash?: string;
  /** `grammarClauseRecords(card).complete`. */
  grammarComplete: boolean;
  /** How the stored answer compares with the grammar's reading, when both exist: `deriveDiff` null is "same". */
  vsModel?: { same: true } | { same: false; key: string };
  clausesRead: number;
  clausesTotal: number;
  blocker?: { kind: "trigger" | "action"; phrase?: string };
}

export interface CardRead {
  readState: ReadState;
  reason: ReadReason;
  clausesRead: number;
  clausesTotal: number;
  /** Only when the grammar left a clause unread: its kind and phrase shape. */
  blocker?: { kind: "trigger" | "action"; shape: string };
}

/** The first six words of a phrase, the card's name as `~`, digits as `N`, mana symbols as `{}`. */
export function phraseShape(phrase: string | undefined, cardName: string): string {
  if (!phrase) return "(none)";
  let s = phrase.toLowerCase();
  const name = cardName.toLowerCase();
  if (name) s = s.split(name).join("~");
  s = s.replace(/\{[^{}]*\}/g, "{}").replace(/\d+/g, "N").replace(/\s+/g, " ").trim();
  return s.split(" ").slice(0, 6).join(" ");
}

/** The card-page contract: one card in, `{ readState, clausesRead, clausesTotal, blocker? }` out (plus the `reason` the rule fired on). */
export function readStateOf(f: CardFacts): CardRead {
  const base = { clausesRead: f.clausesRead, clausesTotal: f.clausesTotal, ...(f.blocker ? { blocker: { kind: f.blocker.kind, shape: phraseShape(f.blocker.phrase, f.name) } } : {}) };
  if (f.grammarComplete && !f.answerMatchesText && f.rowSource === "grammar") return { readState: "grammar-read", reason: "grammar-only", ...base };
  if (f.answerMatchesText && f.rowSource === "grammar") return { readState: "grammar-read", reason: "switched", ...base };
  if (f.answerMatchesText && f.grammarComplete && f.vsModel?.same === true) return { readState: "grammar-read", reason: "same-as-stored", ...base };
  if (f.answerMatchesText) return { readState: "model-read", reason: "bought", ...base };
  return { readState: "unread", reason: f.hasAnswer ? "stale-answer" : "no-record", ...base };
}

/** A derived row that was not derived from what the census reads, so its `clauseSource` cannot be trusted: a grammar row from other text, a model row from
 *  an answer it does not carry, or a MODEL row for a card the grammar now reads completely though its answer is stale (derive-corpus would have switched it
 *  to the grammar: the row predates the last derive). The instrument refuses a corpus that holds one. */
export function staleRow(f: CardFacts): boolean {
  if (f.rowSource === undefined) return false;
  if (f.rowHash !== (f.rowSource === "grammar" ? f.textHash : f.answerHash)) return true;
  return f.rowSource === "model" && f.grammarComplete && !f.answerMatchesText;
}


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


/** The stored facts about a card that `readOfCard` needs: its clause doc (bought answer) and its derived row, either may be absent. */
export interface StoredRead {
  answer?: { segmentHash: string; canonical: ClauseRecord[] };
  row?: { clauseSource?: "grammar" | "model"; segmentHash?: string };
}

/** ONE CARD IN, EVERYTHING THE READ STATE NEEDS OUT: gathers the facts (grammar reading, coverage, stored-vs-grammar comparison) and applies `readStateOf`.
 *  The census and `build-static` both call this. `doc` must already carry its meld result (`attachMeldResult`) where it has one. */
export function readOfCard(doc: CoverageCard & { _id: string }, stored: StoredRead): { facts: CardFacts; read: CardRead; vs?: { same: true } | { same: false; key: string }; aloneUnread: boolean } {
  const textHash = segmentHash(doc.oracleText ?? "", doc.typeLine ?? "", doc.keywords ?? []);
  const { answer, row } = stored;
  const matches = answer !== undefined && answer.segmentHash === textHash;
  const g = grammarClauseRecords(doc as never);
  const cov = coverageOf(doc, g);
  let vs: { same: true } | { same: false; key: string } | undefined;
  if (matches && g.complete && row?.clauseSource === "model") {
    // The switch's own comparison (derive-worker `deriveRow`): the stored answer against the grammar's reading with the stored amounts carried.
    const { key } = storedVersusGrammar(doc, answer.canonical, g);
    vs = key === null ? { same: true } : { same: false, key };
  }
  const facts: CardFacts = {
    name: doc.name, hasAnswer: answer !== undefined, answerMatchesText: matches, ...(row?.clauseSource ? { rowSource: row.clauseSource } : {}),
    ...(row?.segmentHash !== undefined ? { rowHash: row.segmentHash } : {}), ...(answer ? { answerHash: answer.segmentHash } : {}), textHash,
    grammarComplete: g.complete, ...(vs ? { vsModel: vs } : {}), clausesRead: cov.read, clausesTotal: cov.total,
    ...(g.blocker ? { blocker: { kind: g.blocker.kind, ...(g.blocker.phrase !== undefined ? { phrase: g.blocker.phrase } : {}) } } : {}),
  };
  return { facts, read: readStateOf(facts), ...(vs ? { vs } : {}), aloneUnread: g.complete && cov.aloneUnread };
}

/** The wire shape of a card page's `read` (`CardPageRecord.read`): the census's contract, the blocker phrase being its SHAPE.
 *  A blocker the grammar refused WITHOUT a phrase ships without one: the census's "(none)" is a placeholder for its table, not a value for a page. */
export function pageReadOf(r: CardRead, facts: Pick<CardFacts, "blocker">): { state: ReadState; clausesRead: number; clausesTotal: number; blocker?: { kind: "trigger" | "action"; phrase?: string } } {
  return {
    state: r.readState, clausesRead: r.clausesRead, clausesTotal: r.clausesTotal,
    ...(r.blocker ? { blocker: { kind: r.blocker.kind, ...(facts.blocker?.phrase !== undefined ? { phrase: r.blocker.shape } : {}) } } : {}),
  };
}
