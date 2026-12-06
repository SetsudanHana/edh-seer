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

// ---- DO-NOTHING TURNS (rebuild unit 4.4, #1971; spec D1 3.4 F1 and F2) -----------------------------------------------------------------------------------------

export interface DoNothingExact { nothingPayable: number[]; onlyHeldPayable: number[] }

/** THE EXACT PROGRAMME FOR SERIES (a) AND (b) on SYN-V (37 Forest, 62 `Vanilla 3`) and SYN-VA (37 Forest, 10 `Answer 2` held, 52 `Vanilla 3`): P(turn T is a do-nothing turn of series a), and of series b, for T = 1..`turns`. No sampling.
 *
 *  STATE per turn, after the draw: (lands seen `lc`, answers seen `ac`, lands played `lp`, lands in hand `lh`, Vanillas in hand `vh`, answers in hand `ah`). `lc` and `ac` fix what the library still holds (vanillas seen = cards seen - lc - ac); the hand's own counts are apart,
 *  because a card can leave the hand without being seen again (cast, played, discarded, bottomed). One land is played a turn if one is in hand; a Vanilla is payable if `lp - holdUp >= 3` and one is in hand, and then floor((lp - holdUp) / 3) of them are cast, as many as the hand has.
 *  An Answer 2 is HELD and payable from ALL the lands in play (`HELD_PAYS_FROM_RESERVE`, the reserve is held for it): lp >= 2. A turn with no Vanilla payable casts nothing; it is series (a) if no answer is payable either, else (b).
 *
 *  DISCARD TO SEVEN (the preset has it on) is modelled, not proved away: it CAN change the game inside T8. A hand over seven at cleanup (a missed land drop with every other card kept) loses cards in `bottomingIndex`'s order -- a land if five or more lands are in hand, else the costliest nonland: a Vanilla (MV 3) before an Answer (MV 2).
 *  A land discard shortens the later land drops, a Vanilla discard the later casts.
 *
 *  MULLIGAN (`mulligan: true`, SYN-V only), the keep rule enumerated exactly (`keepsHand`: 2-4 lands and a nonland of MV 3 or less, which here means 2-4 lands, a nonland being then present): the first hand is kept on 2-4 lands; else a fresh seven (the first mulligan is free), kept on 2-4 lands;
 *  else a third seven is kept whatever it holds, with one card bottomed by `bottomingIndex`: a land from five or more, else a Vanilla. The bottomed card is the library's last and is never drawn by T8, so the draws come from the cards that are not in the seven: `lc` counts it, the hand does not. */
export function exactDoNothing(o: { holdUp: number; turns: number; answers: boolean; mulligan: boolean }): DoNothingExact {
  const A = o.answers ? 10 : 0, V = DECK - FOREST - A;
  if (o.mulligan && o.answers) throw new Error("exactDoNothing: the mulligan arm is SYN-V only");
  const choose = (n: number, k: number): number => { if (k < 0 || k > n) return 0; let r = 1; for (let i = 1; i <= k; i++) r = r * (n - k + i) / i; return r; };
  type S = [lc: number, ac: number, lp: number, lh: number, vh: number, ah: number];
  let dist = new Map<string, number>();
  const put = (m: Map<string, number>, s: S, p: number): void => { if (p <= 0) return; const k = s.join(","); m.set(k, (m.get(k) ?? 0) + p); };
  const open = (l: number, a: number): number => choose(FOREST, l) * choose(A, a) * choose(V, HAND - l - a) / choose(DECK, HAND);
  if (!o.mulligan) {
    for (let l = 0; l <= HAND; l++) for (let a = 0; a + l <= HAND; a++) put(dist, [l, a, 0, l, HAND - l - a, a], open(l, a));
  } else {
    let keep = 0;
    for (let l = 2; l <= 4; l++) keep += open(l, 0);
    for (let l = 0; l <= HAND; l++) {
      const p = open(l, 0);
      if (l >= 2 && l <= 4) put(dist, [l, 0, 0, l, HAND - l, 0], p * (1 + (1 - keep)));
      // the third seven, kept whatever it holds, one card bottomed: a land from five or more, else a Vanilla
      const third = p * (1 - keep) * (1 - keep);
      if (l >= 5) put(dist, [l, 0, 0, l - 1, HAND - l, 0], third);
      else put(dist, [l, 0, 0, l, HAND - l - 1, 0], third);
    }
  }
  const nothing: number[] = [], onlyHeld: number[] = [];
  for (let T = 1; T <= o.turns; T++) {
    const seenBefore = HAND + T - 1, rem = DECK - seenBefore;
    const next = new Map<string, number>();
    let pa = 0, pb = 0;
    const settle = (s: S, p: number): void => {
      let [lc, ac, lp, lh, vh, ah] = s;
      if (lh > 0) { lh--; lp++; }
      const spend = lp - o.holdUp;
      if (vh > 0 && spend >= 3) vh -= Math.min(Math.floor(spend / 3), vh);
      else if (ah > 0 && lp >= 2) pb += p;
      else pa += p;
      // cleanup: cut to seven in `bottomingIndex`'s order
      while (lh + vh + ah > HAND) { if (lh >= 5) lh--; else if (vh > 0) vh--; else if (ah > 0) ah--; else lh--; }
      put(next, [lc, ac, lp, lh, vh, ah], p);
    };
    for (const [key, p] of dist) {
      const [lc, ac, lp, lh, vh, ah] = key.split(",").map(Number) as S;
      const vc = seenBefore - lc - ac;
      const pL = (FOREST - lc) / rem, pA = (A - ac) / rem, pV = (V - vc) / rem;
      if (pL > 0) settle([lc + 1, ac, lp, lh + 1, vh, ah], p * pL);
      if (pA > 0) settle([lc, ac + 1, lp, lh, vh, ah + 1], p * pA);
      if (pV > 0) settle([lc, ac, lp, lh, vh + 1, ah], p * pV);
    }
    dist = next;
    nothing.push(pa);
    onlyHeld.push(pb);
  }
  return { nothingPayable: nothing, onlyHeldPayable: onlyHeld };
}

/** THE CELLS OVER THE LINE for the do-nothing series: every (T, series) where the sim's share of games (the counts over `trials`) is off the exact one by more than `line`. */
export function doNothingCellsOver(sim: { nothingPayable: readonly number[]; onlyHeldPayable: readonly number[] }, trials: number, exact: DoNothingExact, line: number): string[] {
  const bad: string[] = [];
  for (const [name, got, want] of [["a", sim.nothingPayable, exact.nothingPayable], ["b", sim.onlyHeldPayable, exact.onlyHeldPayable]] as const) {
    for (let T = 1; T <= want.length; T++) {
      const s = (got[T - 1] ?? 0) / trials;
      if (Math.abs(s - want[T - 1]!) > line) bad.push(`T${T} ${name}: sim ${s.toFixed(4)} exact ${want[T - 1]!.toFixed(4)}`);
    }
  }
  return bad;
}
