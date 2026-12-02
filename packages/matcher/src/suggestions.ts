/** DECK SUGGESTIONS, THE CORE (#1919): "cards that fit this deck's commander better than a card you play for the same job", a pure function over the commander x card matrix.
 *
 *  A LEAF, like `commander-roles.ts` and `card-commanders.ts`: it imports only those two (and a type from `matrix-store.ts`), so the build, the browser and the instruments take it as a
 *  value. No Mongo, no engine call. Its input is source-agnostic: the commander row's cells as `readRows` returns them (per asked commander, the cell's F and R tags, or `null`), keyed by
 *  name-index position, with the plan, the specificity and the same-job key handed in as functions.
 *
 *  THE RULE (owner rulings, #1919).
 *   - SAME JOB: the job groups of the commander page (`jobsOfCard` in commander-roles.ts: role parents, interaction split by kind, burn and stax out). A multi-role card is in each.
 *   - e(X): the distinct reason tags of X's cell, F and R together, summed over the commanders asked (a pair: both halves). p(X): how many of those tags `onPlan` accepts. p <= e.
 *   - X FITS BETTER THAN DECK CARD Y when they share a job, e(X) >= e(Y), p(X) >= p(Y), and one is strictly greater. One count higher and one lower claims nothing.
 *   - A DECK CARD WITH 0 EDGES IS NEVER COMPARED (owner 2026-12-02: Sol Ring, Cultivate, signets). It is listed as a deck row, but no candidate beats it and it is not in "more than N of
 *     your M <job> cards": M (`SuggestGroup.m`) is the job's deck cards with e >= 1. A job whose deck cards ALL have 0 edges makes no "better" claim (`claim: "fits"`): it lists the
 *     eligible candidates (e >= 1, same filters, same order, same cap and total) as "cards with an edge to your commander", with no `beats`.
 *   - A CANDIDATE is not in the deck (nor a commander), is inside the identity, is read, is commander-legal (a Game Changer is kept and flagged, never filtered) and has e >= 1.
 *     In a `better` group it is LISTED only against an edged deck card it beats: a candidate that beats none has no claim to make, so it is not in the list and not in the total.
 *   - ONE GROUP PER JOB THE DECK HOLDS: the deck's cards for it (position, e, p, and nothing else) and the candidates, each with the deck cards it beats.
 *   - THE ORDER, candidates and deck rows alike: p descending, e descending, shares a full same-job key with a deck card it beats (yes first; deck rows have none), then `byTieBreak`
 *     (specificity, then name-index position). Total over distinct positions, so the output never depends on input order. The deck rows are never sorted lowest-first.
 *   - THE CAP: the first `SUGGEST_CAP` candidates plus the uncapped total (`suggestAll` is the uncapped list, for the instruments). */
import { byTieBreak } from "./card-commanders.js";
import { JOB_ORDER, jobsOfCard, type GroupId, type KindKey, type RoleCard } from "./commander-roles.js";
import type { CellParts } from "./matrix-store.js";

/** How many candidates a job group lists. */
export const SUGGEST_CAP = 5;

/** What the rule reads of a name-index entry: `RoleCard` (identity, roles `r`) plus read state, commander legality and the Game Changer flag. */
export interface SuggestCard extends RoleCard {
  /** False for a card the engine read nothing on (`read.state === "unread"`). */
  read: boolean;
  /** Commander-legal (`commanderPlayable`): not banned, not `not_legal`. */
  legal: boolean;
  gameChanger?: boolean | undefined;
}

export interface SuggestInputs {
  /** The name index, by position. */
  index: readonly SuggestCard[];
  /** The commanders' cells by card position: one entry per asked commander in the order asked, `null` where that commander has no cell for the card (`readRows`' `RowCell.parts`). */
  rows: ReadonlyMap<number, readonly (CellParts | null)[]>;
  /** The deck's cards (positions), commanders not included. Duplicates are one card. */
  deck: readonly number[];
  /** The commanders' positions: never a candidate. */
  commanders: readonly number[];
  /** The deck's colour identity (`actualIdentity`'s answer). */
  identity: readonly string[];
  /** Position -> the interaction kinds the card has (`kindsOfRecords` / `kindsOfFile`). */
  kinds: ReadonlyMap<number, readonly KindKey[]>;
  /** Is this reason tag on the deck's plan (`isOnPlan` over `reportPlan(axis, null)`)? Called on tags as `readRows` spells them. */
  onPlan: (tag: string) => boolean;
  /** One tag's specificity (`tagSpecificity(code, tagCells)`, the commander page's tie-break). A cell's is the most specific of its tags. */
  specificity: (tag: string) => number;
  /** Optional: the full same-job keys of a card in a job (`groupKey`; a card with several leaf roles in the job has one per role, role-qualified by the caller), empty for none. Two cards
   *  share a key when ANY of their keys is equal. Only a shown fact and step 3 of the order, never a gate. */
  sameKey?: ((pos: number, job: GroupId) => readonly string[]) | undefined;
}

/** `[position, e, p]`. */
export type SuggestRow = [pos: number, e: number, p: number];
/** `[position, e, p, deck cards beaten (positions, in deck-row order), shares a key with one of them, Game Changer]`. */
export type SuggestCandidate = [pos: number, e: number, p: number, beats: number[], sharesKey: boolean, gameChanger: boolean];
export interface SuggestGroup {
  job: GroupId;
  /** `better`: candidates beat at least one edged deck card. `fits`: every deck card of the job has 0 edges, so nothing is compared; candidates are the job's edged cards. */
  claim: "better" | "fits";
  /** M: the job's deck cards with e >= 1, the denominator of "more than N of your M". */
  m: number;
  deck: SuggestRow[];
  /** Every candidate that beats a deck card; `candidates` is the first `SUGGEST_CAP` of them (`suggestAll`: all of them). */
  total: number;
  candidates: SuggestCandidate[];
}

interface Counts { pos: number; e: number; p: number; edges: number; spec: number }

/** One card's counts from its cells. A card with no cell has e = p = 0. */
function countsOf(pos: number, parts: readonly (CellParts | null)[] | undefined, inp: SuggestInputs): Counts {
  let e = 0, p = 0, spec = 0;
  for (const part of parts ?? []) {
    if (!part) continue;
    for (const tag of new Set([...part.f, ...part.r])) {
      e++;
      if (inp.onPlan(tag)) p++;
      spec = Math.max(spec, inp.specificity(tag));
    }
  }
  return { pos, e, p, edges: e, spec };
}

/** p descending, then e descending. The first two steps of the order; `byTieBreak` (edges, spec, pos) is step 4. */
const byCounts = (a: Counts, b: Counts): number => b.p - a.p || b.e - a.e;

const within = (card: readonly string[], identity: ReadonlySet<string>): boolean => card.every((c) => identity.has(c));

/** THE SUGGESTIONS, UNCAPPED: every job group of the deck with every candidate that beats a deck card. */
export function suggestAll(inp: SuggestInputs): SuggestGroup[] {
  const inside = new Set(inp.identity);
  const deck = new Set(inp.deck);
  const commanders = new Set(inp.commanders);
  const countOf = new Map<number, Counts>();
  const counts = (pos: number): Counts => {
    let c = countOf.get(pos);
    if (!c) { c = countsOf(pos, inp.rows.get(pos), inp); countOf.set(pos, c); }
    return c;
  };
  const jobsAt = (pos: number): GroupId[] => { const c = inp.index[pos]; return c ? jobsOfCard(c, inp.kinds.get(pos)) : []; };

  // The deck's cards per job, and the eligible candidates per job. A candidate has e >= 1, so it has a cell: only the rows are visited.
  const deckBy = new Map<GroupId, Counts[]>();
  for (const pos of deck) for (const job of jobsAt(pos)) { const l = deckBy.get(job); if (l) l.push(counts(pos)); else deckBy.set(job, [counts(pos)]); }
  const candBy = new Map<GroupId, Counts[]>();
  for (const pos of inp.rows.keys()) {
    const card = inp.index[pos];
    if (!card || deck.has(pos) || commanders.has(pos) || !card.read || !card.legal || !within(card.identity, inside)) continue;
    const c = counts(pos);
    if (c.e < 1) continue;
    for (const job of jobsAt(pos)) if (deckBy.has(job)) { const l = candBy.get(job); if (l) l.push(c); else candBy.set(job, [c]); }
  }

  const out: SuggestGroup[] = [];
  for (const job of JOB_ORDER) {
    const mine = deckBy.get(job);
    if (!mine) continue;
    const deckRows = [...mine].sort((a, b) => byCounts(a, b) || byTieBreak(a, b));
    const rank = new Map(deckRows.map((r, i) => [r.pos, i] as const));
    const edged = deckRows.filter((y) => y.e >= 1);
    const claim = edged.length > 0 ? "better" : "fits";
    const listed: { c: Counts; beats: Counts[]; shares: boolean }[] = [];
    for (const c of candBy.get(job) ?? []) {
      if (claim === "fits") { listed.push({ c, beats: [], shares: false }); continue; }
      const beats = edged.filter((y) => c.e >= y.e && c.p >= y.p && (c.e > y.e || c.p > y.p));
      if (beats.length === 0) continue;
      const keys = inp.sameKey?.(c.pos, job) ?? [];
      listed.push({ c, beats, shares: keys.length > 0 && beats.some((y) => inp.sameKey!(y.pos, job).some((k) => keys.includes(k))) });
    }
    listed.sort((a, b) => byCounts(a.c, b.c) || Number(b.shares) - Number(a.shares) || byTieBreak(a.c, b.c));
    out.push({
      job, claim, m: edged.length,
      deck: deckRows.map((r): SuggestRow => [r.pos, r.e, r.p]),
      total: listed.length,
      candidates: listed.map(({ c, beats, shares }): SuggestCandidate => [c.pos, c.e, c.p, beats.map((y) => y.pos).sort((x, y) => rank.get(x)! - rank.get(y)!), shares, inp.index[c.pos]!.gameChanger === true]),
    });
  }
  return out;
}

/** THE SUGGESTIONS AS SHIPPED: `suggestAll` with each group's candidates cut to the first `SUGGEST_CAP`; `total` stays the uncapped count. */
export const suggest = (inp: SuggestInputs): SuggestGroup[] => suggestAll(inp).map((g) => ({ ...g, candidates: g.candidates.slice(0, SUGGEST_CAP) }));

/** THE ROWS FROM `readRows`' ANSWER: its cells are keyed by card name; the suggestions read them by position. A name the index does not hold is dropped (`readRows` never yields one). */
export function rowsByPosition(rows: readonly { card: string; parts: readonly (CellParts | null)[] }[], index: readonly { name: string }[]): Map<number, readonly (CellParts | null)[]> {
  const at = new Map(index.map((c, i) => [c.name, i] as const));
  const out = new Map<number, readonly (CellParts | null)[]>();
  for (const r of rows) { const p = at.get(r.card); if (p !== undefined) out.set(p, r.parts); }
  return out;
}
