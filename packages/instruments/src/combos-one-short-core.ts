/** The arithmetic of `combos-one-short-check.ts`, apart from Mongo so a test can reach it (#1943). */
import type { Excluded } from "@edh-seer/matcher/combos-one-short";

export interface DeckRow {
  id: string; completeEqual: boolean; complete: number; reportCombos: number; duplicates: number; listed: number; groups: number; excluded: Excluded; ms: number; requests: number; completeRequests: number;
}

export function median(xs: readonly number[]): number {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

const keyOf = (c: { cards: readonly string[]; result: string }): string => `${[...c.cards].sort().join("|")}::${c.result}`;
/** The same combos, the same number of times, in the same order (the report's order is part of the claim). */
export function sameCombos(a: readonly { cards: readonly string[]; result: string }[], b: readonly { cards: readonly string[]; result: string }[]): boolean {
  return a.length === b.length && a.every((c, i) => keyOf(c) === keyOf(b[i]!));
}

/** Each combo once, the first row of it kept, order kept. */
export function distinct<T extends { cards: readonly string[]; result: string }>(xs: readonly T[]): T[] {
  const seen = new Set<string>();
  return xs.filter((c) => { const k = keyOf(c); if (seen.has(k)) return false; seen.add(k); return true; });
}
