/** THE PURE PARTS OF THE SUGGESTIONS FALSIFIER (#1919): the checks F1, F2 and F3 make over what `suggest` returns, given the counts a brute-force recompute produced.
 *  No Mongo, no engine: `suggestions-falsifier.ts` feeds it, `suggestions-falsifier-core.test.ts` pins it. */
import { byTieBreak } from "@edh-seer/matcher/card-commanders";
import type { GroupId } from "@edh-seer/matcher/commander-roles";
import { SUGGEST_CAP, type SuggestGroup } from "@edh-seer/matcher/suggestions";

/** The least lift F2 accepts, the rank F3 reads, and the factor over the no-signal rate it must beat (owner rulings, #1919). */
export const F2_BAR = 1.3;
export const F3_RANK = 10;
export const F3_FACTOR = 2;
export const SAMPLE_DECKS = 20;
export const SAMPLE_SEED = 1919;
/** F3 re-infers the plan per plant, ~2.3 s each: the default run reads this many plants per set, seeded (a SAMPLE; `--plants all` is the evidence run). */
export const PLANT_SAMPLE = 300;

/** mulberry32: a seeded generator, so a sample is the same on every machine. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** THE FIXED SAMPLE: `n` of `items` by a seeded Fisher-Yates over the items in the order given (the caller sorts), returned in that same order. */
export function seededSample<T>(items: readonly T[], n: number, seed: number): T[] {
  const rnd = mulberry32(seed);
  const idx = items.map((_, i) => i);
  for (let i = idx.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [idx[i], idx[j]] = [idx[j]!, idx[i]!]; }
  return idx.slice(0, Math.min(n, items.length)).sort((a, b) => a - b).map((i) => items[i]!);
}

/** What a brute-force recompute says of one card: e, p and the tags (for the specificity tie-break). */
export interface Truth { e: number; p: number; tags: readonly string[] }

/** What F1 needs to know to judge a shown candidate: the deck, and the rule's eligibility, stated again here and not read from `suggest`. */
export interface F1Context {
  truth: (pos: number) => Truth;
  deck: ReadonlySet<number>;
  commanders: ReadonlySet<number>;
  eligible: (pos: number) => boolean;
  jobsOf: (pos: number) => readonly GroupId[];
  specificity: (tag: string) => number;
}

const tied = (pos: number, t: Truth, ctx: F1Context) => ({ pos, edges: t.e, spec: t.tags.reduce((m, x) => Math.max(m, ctx.specificity(x)), 0) });
/** F1, EXACTNESS: every violation of the rule among the SHOWN rows (deck rows and the first-5 candidates of every group). Empty is a pass.
 *  The rule is "cards with an edge to the commander": a deck row set exactly equal to the deck's cards of the job; candidates that are eligible, of the job, not in the deck and have e >= 1
 *  by brute force; the shown counts equal to the recomputed ones; the order non-increasing in (p, e), then the key, then the tie-break. `sharesKeyOk` says whether a listed `sharesKey` is
 *  right given the deck's cards of the job (the caller owns the keys); `null` skips that check. */
export function exactnessViolations(groups: readonly SuggestGroup[], ctx: F1Context, sharesKeyOk: ((job: GroupId, pos: number, deckOfJob: readonly number[], shown: boolean) => boolean) | null = null, expectedTotals: ReadonlyMap<GroupId, number> | null = null): string[] {
  const out: string[] = [];
  // THE SET OF JOB GROUPS is exactly the union of the jobs of the deck's cards, on every deck: a dropped or an extra group is a violation.
  const wantJobs = new Set<GroupId>([...ctx.deck].flatMap((pos) => ctx.jobsOf(pos)));
  const haveJobs = new Set(groups.map((g) => g.job));
  for (const j of wantJobs) if (!haveJobs.has(j)) out.push(`${j}: job group is missing`);
  for (const j of haveJobs) if (!wantJobs.has(j)) out.push(`${j}: job group is not a job of any deck card`);
  if (haveJobs.size !== groups.length) out.push("a job group is listed twice");
  for (const g of groups) {
    const at = `${g.job}`;
    // THE DECK ROWS ARE EXACTLY THE DECK'S CARDS OF THE JOB: a dropped or an extra row is a violation.
    const wantDeck = [...ctx.deck].filter((pos) => ctx.jobsOf(pos).includes(g.job));
    const haveDeck = new Set(g.deck.map((r) => r[0]));
    for (const pos of wantDeck) if (!haveDeck.has(pos)) out.push(`${at}: deck card ${pos} of this job is not a deck row`);
    for (const pos of haveDeck) if (!wantDeck.includes(pos)) out.push(`${at}: deck row ${pos} is not a deck card of this job`);
    if (g.deck.length !== haveDeck.size) out.push(`${at}: a deck row is listed twice`);
    for (const [pos, e, p] of g.deck) {
      const t = ctx.truth(pos);
      if (e !== t.e || p !== t.p) out.push(`${at}: deck row ${pos} shows e/p ${e}/${p}, recomputed ${t.e}/${t.p}`);
      if (p > e) out.push(`${at}: deck row ${pos} has p ${p} > e ${e}`);
    }
    if (g.candidates.length > SUGGEST_CAP) out.push(`${at}: ${g.candidates.length} candidates shown, cap ${SUGGEST_CAP}`);
    if (g.total < g.candidates.length) out.push(`${at}: total ${g.total} below the ${g.candidates.length} shown`);
    const wantTotal = expectedTotals?.get(g.job);
    if (wantTotal !== undefined && g.total !== wantTotal) out.push(`${at}: total ${g.total}, brute force ${wantTotal}`);
    const orderOf = (rows: readonly { 0: number }[], what: string, sharesAt?: (i: number) => boolean): void => {
      for (let i = 1; i < rows.length; i++) {
        const a = rows[i - 1]![0], b = rows[i]![0];
        const ta = ctx.truth(a), tb = ctx.truth(b);
        const wrong = ta.p < tb.p ? "p" : ta.p === tb.p && ta.e < tb.e ? "e"
          : ta.p === tb.p && ta.e === tb.e && sharesAt && !sharesAt(i - 1) && sharesAt(i) ? "key"
          : ta.p === tb.p && ta.e === tb.e && (!sharesAt || sharesAt(i - 1) === sharesAt(i)) && byTieBreak(tied(a, ta, ctx), tied(b, tb, ctx)) > 0 ? "tie-break" : null;
        if (wrong) out.push(`${at}: ${what} ${a} before ${b} breaks the order at ${wrong}`);
      }
    };
    orderOf(g.deck, "deck row");
    orderOf(g.candidates, "candidate", (i) => g.candidates[i]![3]);
    const seen = new Set<number>();
    for (const [pos, e, p, shares] of g.candidates) {
      const t = ctx.truth(pos);
      if (seen.has(pos)) out.push(`${at}: candidate ${pos} is listed twice`);
      seen.add(pos);
      if (e !== t.e || p !== t.p) out.push(`${at}: candidate ${pos} shows e/p ${e}/${p}, recomputed ${t.e}/${t.p}`);
      if (p > e) out.push(`${at}: candidate ${pos} has p ${p} > e ${e}`);
      if (t.e < 1) out.push(`${at}: candidate ${pos} has no edge`);
      if (ctx.deck.has(pos) || ctx.commanders.has(pos)) out.push(`${at}: candidate ${pos} is in the deck`);
      if (!ctx.eligible(pos)) out.push(`${at}: candidate ${pos} is not identity-legal, read and commander-legal`);
      if (!ctx.jobsOf(pos).includes(g.job)) out.push(`${at}: candidate ${pos} has not this job`);
      if (sharesKeyOk && !sharesKeyOk(g.job, pos, wantDeck, shares)) out.push(`${at}: candidate ${pos} sharesKey ${shares} is wrong`);
    }
  }
  return out;
}

/** F1, COMPLETENESS: the cards that satisfy the rule per brute force (every eligible edged same-job card outside the deck) (`expected`, by job) against the uncapped list. Returns the missing and the extra, as strings. */
export function completeness(expected: ReadonlyMap<GroupId, ReadonlySet<number>>, all: readonly SuggestGroup[]): { missing: string[]; extra: string[] } {
  const missing: string[] = [], extra: string[] = [];
  const listed = new Map(all.map((g) => [g.job, new Set(g.candidates.map((c) => c[0]))] as const));
  for (const [job, want] of expected) {
    const have = listed.get(job) ?? new Set<number>();
    for (const p of want) if (!have.has(p)) missing.push(`${job}: ${p}`);
    for (const p of have) if (!want.has(p)) extra.push(`${job}: ${p}`);
  }
  for (const [job, have] of listed) if (!expected.has(job)) for (const p of have) extra.push(`${job}: ${p}`);
  return { missing, extra };
}

/** F2, INFORMATION: the share of in-deck role cards with p >= 1 over the share of outside role cards with p >= 1. `null` when either share has no denominator or the outside share is 0. */
export const lift = (inDeck: { hit: number; n: number }, outside: { hit: number; n: number }): number | null =>
  inDeck.n === 0 || outside.n === 0 || outside.hit === 0 ? null : (inDeck.hit / inDeck.n) / (outside.hit / outside.n);

/** F3, PLANT RECOVERY. One plant: Y's displayed rank in its group (1-based, `null` if Y is not listed) and the group's uncapped candidate count. */
export interface Plant { rank: number | null; pool: number }
export interface PlantResult { plants: number; found: number; found5: number; share5: number; share: number; noSignal: number; bar: number; pass: boolean }
export function plantResult(plants: readonly Plant[]): PlantResult {
  const found = plants.filter((p) => p.rank !== null && p.rank <= F3_RANK).length;
  const found5 = plants.filter((p) => p.rank !== null && p.rank <= SUGGEST_CAP).length;
  const noSignal = plants.length === 0 ? 0 : plants.reduce((s, p) => s + Math.min(1, F3_RANK / Math.max(1, p.pool)), 0) / plants.length;
  const share = plants.length === 0 ? 0 : found / plants.length;
  const bar = F3_FACTOR * noSignal;
  return { plants: plants.length, found, found5, share5: plants.length === 0 ? 0 : found5 / plants.length, share, noSignal, bar, pass: plants.length > 0 && share >= bar };
}
