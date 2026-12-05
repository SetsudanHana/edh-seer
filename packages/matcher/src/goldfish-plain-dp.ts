/** THE EXACT DYNAMIC PROGRAMME behind `goldfish-plain.test.ts` (a) (rebuild unit 4.2, #1959; spec D1 3.4). No sampling: pure arithmetic over (lands seen, plain spells cast). */
const DECK = 99, FOREST = 37, HAND = 7;
/** P(at least k plain spells cast by T) for T = 1..8, k = 0..: state (lands seen, vanillas cast) per turn, no sampling. Draws are without replacement from 99 cards with 37 Forests,
 *  7 cards plus one per turn including turn 1 (P10); one land a turn if held, so lands in play = min(T, lands seen); then cast min(floor((lands - holdUp) / 3), vanillas in hand). */
export function exactPlain(holdUp: number, turns: number): number[][] {
  // The opening seven: hypergeometric on lands.
  let dist = new Map<string, number>();
  const choose = (n: number, k: number): number => { let r = 1; for (let i = 1; i <= k; i++) r = r * (n - k + i) / i; return r; };
  for (let l = 0; l <= HAND; l++) {
    const p = choose(FOREST, l) * choose(DECK - FOREST, HAND - l) / choose(DECK, HAND);
    if (p > 0) dist.set(`${l},0`, p);
  }
  const out: number[][] = [];
  for (let T = 1; T <= turns; T++) {
    const seenBefore = HAND + T - 1, seenAfter = HAND + T;
    const next = new Map<string, number>();
    const add = (l: number, c: number, p: number): void => {
      const lands = Math.min(T, l);
      const inHand = (seenAfter - l) - c;
      const k = Math.min(Math.floor(Math.max(0, lands - holdUp) / 3), inHand);
      const key = `${l},${c + k}`;
      next.set(key, (next.get(key) ?? 0) + p);
    };
    for (const [key, p] of dist) {
      const [l, c] = key.split(",").map(Number) as [number, number];
      const pLand = (FOREST - l) / (DECK - seenBefore);
      if (pLand > 0) add(l + 1, c, p * pLand);
      if (pLand < 1) add(l, c, p * (1 - pLand));
    }
    dist = next;
    const byCast: number[] = [];
    for (const [key, p] of dist) { const c = Number(key.split(",")[1]); byCast[c] = (byCast[c] ?? 0) + p; }
    const ge: number[] = [];
    for (let k = 0; k < byCast.length; k++) ge[k] = byCast.slice(k).reduce((s, x) => s + (x ?? 0), 0);
    out.push(ge);
  }
  return out;
}


/** P(at least k) from a `plainCast` row. */
export const pAtLeast = (hist: readonly number[], k: number, trials: number): number => hist.slice(k).reduce((s, n) => s + n, 0) / trials;

/** THE CELLS OVER THE LINE: every (T, k >= 1) where the sim's P(at least k plain spells cast by T) is off the exact one by more than `line`. Named `T<t> k<k>`, with both figures. */
export function cellsOver(plainCast: readonly (readonly number[])[], trials: number, exact: readonly (readonly number[])[], line: number): string[] {
  const bad: string[] = [];
  for (let T = 1; T <= exact.length; T++) {
    const row = plainCast[T - 1] ?? [];
    for (let k = 1; k < Math.max(exact[T - 1]!.length, row.length); k++) {
      const e = exact[T - 1]![k] ?? 0, s = pAtLeast(row, k, trials);
      if (Math.abs(s - e) > line) bad.push(`T${T} k${k}: sim ${s.toFixed(4)} exact ${e.toFixed(4)}`);
    }
  }
  return bad;
}
