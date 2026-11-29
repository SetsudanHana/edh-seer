/** PURE CORE of the whole-corpus grammar census (#1848): which cards are READ, by what, and what stops the rest.
 *
 *  THE DENOMINATOR is every card in the `cards` collection that `derive-corpus` derives (`deriveScopeFilter`: commander-legal,
 *  commander-banned (#1849) and upcoming spoilers). Every other card is counted by class in `excluded`, never silently dropped:
 *    - token       a token is not in `cards` (its own `tokens` collection); counted from there, never in the denominator
 *    - sticker     a Stickers card (`isStickerCard`): dropped from the whole engine (owner 2026-10-02/14), not in `cards` any more
 *    - banned      none any more: derive-corpus derives commander-banned cards (#1849), so they are in the denominator with a read state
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
  s = s.replace(/\{[^}]*\}/g, "{}").replace(/\d+/g, "N").replace(/\s+/g, " ").trim();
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

export type ScopeClass = "in" | "sticker" | "banned" | "not-legal";

export interface ScopeFacts { sticker: boolean; commander?: string; upcoming: boolean }
/** Which class a `cards` document falls in. Mirrors `deriveScopeFilter` (legal, banned, or upcoming) and `isStickerCard`. */
export function scopeOf(f: ScopeFacts): ScopeClass {
  if (f.sticker) return "sticker";
  // #1849: a commander-banned card is derived too (it has a page), so it is in the denominator; "banned" stays a class only so the output shape holds.
  if (f.commander === "legal" || f.commander === "banned" || f.upcoming) return "in";
  return "not-legal";
}

/** The kind of a not-legal card, from its type line and layout, for the excluded breakdown. */
export function notLegalKind(typeLine: string | undefined, layout: string | undefined): string {
  const t = typeLine ?? "";
  if (/\bAttraction\b/.test(t)) return "attraction";
  if (/\bScheme\b/.test(t) || layout === "scheme") return "scheme";
  if (/^(?:Plane|Phenomenon)\b|\bPlane\b/.test(t) || layout === "planar") return "plane/phenomenon";
  if (/\bVanguard\b/.test(t) || layout === "vanguard") return "vanguard";
  if (/\bConspiracy\b/.test(t)) return "conspiracy";
  if (/\bEmblem\b/.test(t)) return "emblem";
  return "other";
}

/** A `cards` document as the partition sees it: its scope facts, its kind, and whether derive-corpus derived it anyway (a clause doc or a derived row). */
export interface PopCard { id: string; name: string; scope: ScopeFacts; typeLine?: string; layout?: string; derived: boolean }

export interface Population {
  /** Ids of the denominator, in input order. */
  inScope: string[];
  /** Excluded and NOT derived: banned, not-legal, sticker. */
  excluded: Record<"banned" | "not-legal" | "sticker", number>;
  bannedNames: string[];
  notLegalKinds: Record<string, number>;
  /** Out of scope (banned or not commander-legal) yet derived: derive-corpus's clause-doc loop is unscoped (derive-corpus.ts), so a bought answer derives
   *  whatever the card's legality. A class of its own, in none of the others, so the classes still partition `cards`. */
  derivedOutside: { id: string; name: string; scope: "banned" | "not-legal" }[];
}

/** Class every card once. `inScope.length + the excluded counts + derivedOutside.length` is `cards.length`. */
export function partitionPopulation(cards: readonly PopCard[]): Population {
  const out: Population = { inScope: [], excluded: { banned: 0, "not-legal": 0, sticker: 0 }, bannedNames: [], notLegalKinds: {}, derivedOutside: [] };
  for (const c of cards) {
    const scope = scopeOf(c.scope);
    if (scope === "in") { out.inScope.push(c.id); continue; }
    if (scope !== "sticker" && c.derived) { out.derivedOutside.push({ id: c.id, name: c.name, scope }); continue; }
    out.excluded[scope]++;
    if (scope === "banned") out.bannedNames.push(c.name);
    if (scope === "not-legal") { const k = notLegalKind(c.typeLine, c.layout); out.notLegalKinds[k] = (out.notLegalKinds[k] ?? 0) + 1; }
  }
  out.bannedNames.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return out;
}

/** Derived rows by oracle id, TOKEN ROWS LEFT OUT: a token has its own derived row (`isToken`), is not a `cards` document, and must be neither a census
 *  row nor a verb carrier. The instrument also asks Mongo for non-token rows only; this is the check that does not depend on that query. */
export function indexRows<T extends { oracleId: string; isToken?: boolean }>(rows: readonly T[]): Map<string, T> {
  return new Map(rows.filter((r) => r.isToken !== true).map((r) => [r.oracleId, r] as const));
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const sortedKeys = <T>(o: Record<string, T>): Record<string, T> => Object.fromEntries(Object.keys(o).sort(cmp).map((k) => [k, o[k]!]));

/** `vs`: how the stored answer compares with the grammar's reading, for a card that has both. */
export interface CensusRow { name: string; read: CardRead; verbs: string[]; vs?: { same: true } | { same: false; key: string } }

export interface BlockerRow { key: string; kind: string; shape: string; cards: number; examples: string[] }
export interface DiffGroup { cards: number; label?: string; examples: string[] }

export interface Census {
  states: Record<ReadState, number>;
  reasons: Record<string, number>;
  /** Clauses the grammar read / clauses printed, over every card in the denominator. */
  coverage: { clausesRead: number; clausesTotal: number; cardsFullyRead: number; cardsPartlyRead: number; cardsNoneRead: number };
  /** Cards whose stored answer matches their text and that the grammar reads completely: how the two compare. */
  vsModel: { comparable: number; same: number; differ: number; groups: Record<string, DiffGroup> };
  blockers: BlockerRow[];
  verbCarriers: Record<string, Record<ReadState, number>>;
}

export const CARRIER_VERBS = ["gains-control", "phases-out", "prevented"] as const;
const EXAMPLES = 5;

/** Fold per-card rows into the census. The three states sum to `rows.length` by construction; `sumsTo` asserts it. */
export function summarise(rows: readonly CensusRow[], labels: Record<string, string> = {}): Census {
  const states: Record<ReadState, number> = { "grammar-read": 0, "model-read": 0, unread: 0 };
  const reasons: Record<string, number> = {};
  let clausesRead = 0, clausesTotal = 0, full = 0, part = 0, none = 0;
  const blockers = new Map<string, { kind: string; shape: string; names: string[] }>();
  const groups = new Map<string, string[]>();
  let comparable = 0, same = 0;
  const verbCarriers: Record<string, Record<ReadState, number>> = Object.fromEntries(CARRIER_VERBS.map((v) => [v, { "grammar-read": 0, "model-read": 0, unread: 0 }]));
  for (const r of rows) {
    states[r.read.readState]++;
    reasons[`${r.read.readState}:${r.read.reason}`] = (reasons[`${r.read.readState}:${r.read.reason}`] ?? 0) + 1;
    clausesRead += r.read.clausesRead; clausesTotal += r.read.clausesTotal;
    if (r.read.clausesRead === r.read.clausesTotal) full++; else if (r.read.clausesRead === 0) none++; else part++;
    if (r.read.blocker) {
      const key = `${r.read.blocker.kind}: ${r.read.blocker.shape}`;
      const b = blockers.get(key) ?? blockers.set(key, { kind: r.read.blocker.kind, shape: r.read.blocker.shape, names: [] }).get(key)!;
      b.names.push(r.name);
    }
    if (r.vs !== undefined) {
      comparable++;
      if (r.vs.same) same++;
      else (groups.get(r.vs.key) ?? groups.set(r.vs.key, []).get(r.vs.key)!).push(r.name);
    }
    for (const v of CARRIER_VERBS) if (r.verbs.includes(v)) verbCarriers[v]![r.read.readState]++;
  }
  const gOut: Record<string, DiffGroup> = {};
  for (const [k, v] of [...groups].sort((a, b) => b[1].length - a[1].length || cmp(a[0], b[0]))) gOut[k] = { cards: v.length, ...(labels[k] ? { label: labels[k] } : {}), examples: [...v].sort(cmp).slice(0, EXAMPLES) };
  return {
    states, reasons: sortedKeys(reasons),
    coverage: { clausesRead, clausesTotal, cardsFullyRead: full, cardsPartlyRead: part, cardsNoneRead: none },
    vsModel: { comparable, same, differ: comparable - same, groups: gOut },
    blockers: [...blockers].map(([key, b]) => ({ key, kind: b.kind, shape: b.shape, cards: b.names.length, examples: [...b.names].sort(cmp).slice(0, EXAMPLES) }))
      .sort((a, b) => b.cards - a.cards || cmp(a.key, b.key)),
    verbCarriers,
  };
}

/** The three states always sum to the denominator; false means a bug in the fold, never in the corpus. */
export const sumsTo = (c: Census, denominator: number): boolean => c.states["grammar-read"] + c.states["model-read"] + c.states.unread === denominator;

/** The output file: stable key order, no timestamp, one trailing newline. */
export function serialise(value: unknown): string {
  const canon = (v: unknown): unknown => Array.isArray(v) ? v.map(canon) : v !== null && typeof v === "object" ? Object.fromEntries(Object.keys(v as object).sort(cmp).map((k) => [k, canon((v as Record<string, unknown>)[k])])) : v;
  return `${JSON.stringify(canon(value), null, 1)}\n`;
}

/** One card per line: `[name, state, reason, read, total, blocker key or null]`, sorted by name (a name is unique per oracle id in `cards`). */
export function serialiseCards(rows: readonly CensusRow[]): string {
  const lines = [...rows].sort((a, b) => cmp(a.name, b.name)).map((r) => JSON.stringify([r.name, r.read.readState, r.read.reason, r.read.clausesRead, r.read.clausesTotal, r.read.blocker ? `${r.read.blocker.kind}: ${r.read.blocker.shape}` : null]));
  return `[\n${lines.join(",\n")}\n]\n`;
}
