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

/** `heldManaUp` (unit 4.5, spec D1 3.5 F2): P(an answer is in hand AND at least 2 mana is untapped at the end of the turn), the reserve counting for the answer. */
export interface DoNothingExact { nothingPayable: number[]; onlyHeldPayable: number[]; heldManaUp: number[] }

/** THE EXACT PROGRAMME FOR SERIES (a) AND (b) on SYN-V (37 Forest, 62 `Vanilla 3`) and SYN-VA (37 Forest, 10 `Answer 2` held, 52 `Vanilla 3`): P(turn T is a do-nothing turn of series a), and of series b, for T = 1..`turns`. No sampling.
 *
 *  STATE per turn, after the draw: (lands seen `lc`, answers seen `ac`, lands played `lp`, lands in hand `lh`, Vanillas in hand `vh`, answers in hand `ah`). `lc` and `ac` fix what the library still holds (vanillas seen = cards seen - lc - ac); the hand's own counts are apart,
 *  because a card can leave the hand without being seen again (cast, played, discarded, bottomed). One land is played a turn if one is in hand; a Vanilla is payable if `lp - holdUp >= 3` and one is in hand, and then floor((lp - holdUp) / 3) of them are cast, as many as the hand has.
 *  An Answer 2 is HELD and payable from ALL the lands in play (`HELD_PAYS_FROM_RESERVE`, the reserve is held for it): lp >= 2. A turn with no Vanilla payable casts nothing; it is series (a) if no answer is payable either, else (b).
 *  HELD WITH MANA UP (unit 4.5, F2), read at the end of the turn after the cleanup discard: an answer in hand (it is never cast) and lp - 3 * (Vanillas cast) >= 2, the reserve counting for the answer.
 *
 *  DISCARD TO SEVEN (the preset has it on) is modelled, not proved away: it CAN change the game inside T8. A hand over seven at cleanup (a missed land drop with every other card kept) loses cards in `bottomingIndex`'s order -- a land if five or more lands are in hand, else the costliest nonland: a Vanilla (MV 3) before an Answer (MV 2).
 *  A land discard shortens the later land drops, a Vanilla discard the later casts.
 *
 *  MULLIGAN (`mulligan: true`), the keep rule enumerated exactly (`keepsHand`: 2-4 lands and a nonland of MV 3 or less, which here means 2-4 lands, a nonland being then present): the first hand is kept on 2-4 lands; else a fresh seven (the first mulligan is free), kept on 2-4 lands;
 *  else a third seven is kept whatever it holds, with one card bottomed by `bottomingIndex`: a land from five or more, else the costliest nonland, a Vanilla (MV 3) before an Answer (MV 2). The bottomed card is the library's last and is never drawn by T8, so the draws come from the cards that are not in the seven: `lc` and `ac` count it, the hand does not.
 *
 *  `holdUp: "held"` (H1, spec 2.7 and 6.1; the programme of D1 3.4 F2 re-derived). The hold-up is read from THE HAND, not fixed: `Answer 2` is an Instant costing {2} that any Forest pays, and answers are never cast, so the answers IN HAND (`ah`, after the draw, the land drop and every earlier cleanup) are the reserve's only input:
 *  spendable = lp - 2 * [ah >= 1 and lp >= 2]. With an answer in hand and two lands untapped the reserve is {2} (the cheapest payable held instant); with no answer in hand, or fewer than two lands (nothing payable: R is empty, the turn is under-reserved), it is 0 and the arm plays as greedy.
 *  A Vanilla is cast iff `spendable >= 3`, floor(spendable / 3) of them, as many as the hand has; the reserve stays payable after each cast because the casts take 3 lands apiece out of `lp - 2`. History matters: a turn with reserve 0 casts more, which empties the hand, which changes the cleanup's discards (an Answer is cut only once no Vanilla is in hand), which the state tracks. */
export function exactDoNothing(o: { holdUp: number | "held"; turns: number; answers: boolean; mulligan: boolean }): DoNothingExact {
  const A = o.answers ? 10 : 0, V = DECK - FOREST - A;
  const choose = (n: number, k: number): number => { if (k < 0 || k > n) return 0; let r = 1; for (let i = 1; i <= k; i++) r = r * (n - k + i) / i; return r; };
  type S = [lc: number, ac: number, lp: number, lh: number, vh: number, ah: number];
  let dist = new Map<string, number>();
  const put = (m: Map<string, number>, s: S, p: number): void => { if (p <= 0) return; const k = s.join(","); m.set(k, (m.get(k) ?? 0) + p); };
  const open = (l: number, a: number): number => choose(FOREST, l) * choose(A, a) * choose(V, HAND - l - a) / choose(DECK, HAND);
  if (!o.mulligan) {
    for (let l = 0; l <= HAND; l++) for (let a = 0; a + l <= HAND; a++) put(dist, [l, a, 0, l, HAND - l - a, a], open(l, a));
  } else {
    let keep = 0;
    for (let l = 2; l <= 4; l++) for (let a = 0; a + l <= HAND; a++) keep += open(l, a);
    for (let l = 0; l <= HAND; l++) for (let a = 0; a + l <= HAND; a++) {
      const p = open(l, a), v = HAND - l - a;
      if (l >= 2 && l <= 4) put(dist, [l, a, 0, l, v, a], p * (1 + (1 - keep)));
      // the third seven, kept whatever it holds, one card bottomed: a land from five or more, else the costliest nonland (a Vanilla, else an Answer)
      const third = p * (1 - keep) * (1 - keep);
      if (l >= 5) put(dist, [l, a, 0, l - 1, v, a], third);
      else if (v > 0) put(dist, [l, a, 0, l, v - 1, a], third);
      else put(dist, [l, a, 0, l, 0, a - 1], third);
    }
  }
  const nothing: number[] = [], onlyHeld: number[] = [], heldUp: number[] = [];
  for (let T = 1; T <= o.turns; T++) {
    const seenBefore = HAND + T - 1, rem = DECK - seenBefore;
    const next = new Map<string, number>();
    let pa = 0, pb = 0, pu = 0;
    const settle = (s: S, p: number): void => {
      let [lc, ac, lp, lh, vh, ah] = s;
      if (lh > 0) { lh--; lp++; }
      // "held": the reserve is the Answer's {2} while one is in hand and two lands are untapped (otherwise nothing is payable, the reserve is 0)
      const spend = lp - (o.holdUp === "held" ? (ah > 0 && lp >= 2 ? 2 : 0) : o.holdUp);
      let cast = 0;
      if (vh > 0 && spend >= 3) { cast = Math.min(Math.floor(spend / 3), vh); vh -= cast; }
      if (cast === 0) { if (ah > 0 && lp >= 2) pb += p; else pa += p; }
      // cleanup: cut to seven in `bottomingIndex`'s order
      while (lh + vh + ah > HAND) { if (lh >= 5) lh--; else if (vh > 0) vh--; else if (ah > 0) ah--; else lh--; }
      // END OF THE TURN, after cleanup (unit 4.5, F2; CR 514.1): an answer in the hand the cut leaves (never cast) and the lands the Vanillas did not tap, 3 apiece, the reserve counting for the answer.
      if (ah > 0 && lp - 3 * cast >= 2) pu += p;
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
    heldUp.push(pu);
  }
  return { nothingPayable: nothing, onlyHeldPayable: onlyHeld, heldManaUp: heldUp };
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

// ---- INTERACTION HELD WITH MANA UP (rebuild unit 4.5, #1975; spec D1 3.5 F1) ------------------------------------------------------------------------------------------

/** F1's CLOSED FORM, SYN-A (37 Forest, 10 `Answer 2` held, 52 `Blank 16`), mulligan off: H(T) = P(at least one answer AND at least 2 lands among the 7 + T cards seen) for T >= 2, and H(1) = 0, a three-class hypergeometric over 99 cards.
 *
 *  WHY THE SIM'S GAME IS THIS EVENT. (1) Lands in play after T turns = min(T, lands seen): one land is played a turn whenever one is in hand, so by induction played_T = played_(T-1) + [seen_T > played_(T-1)], which is min(T, seen_T) as seen grows by at most one a turn. So lands in play >= 2 at T >= 2 iff 2 lands were seen, and at T = 1 there is one land at most (H(1) = 0).
 *  (2) Nothing is cast but lands: a Blank 16 is never payable and an Answer 2 is held. So an Answer 2 seen is an Answer 2 in hand, and the board holds only Forests, all untapped: an answer is payable iff lands in play >= 2, the reserve counting for it.
 *  (3) DISCARD TO SEVEN cannot touch the event. Lands in hand after the land drop = max(0, seen_t - t), and the hand then holds 7 + t - min(t, seen_t) cards, which exceeds seven only when seen_t < t, when no land is in hand: so no LAND is ever discarded (nor is one played away that was needed). What is discarded is the costliest nonland, a Blank 16 before an Answer 2, and an
 *  Answer 2 only when the hand holds no Blank at all, i.e. when at least 8 nonlands in hand are all answers; then at least 7 answers remain, so "an answer in hand" is untouched. The count is read AFTER the cleanup discard (CR 514.1), and by that argument the discard leaves it as it was,
 *  so H(T) is the same read before or after it (the DP, which models the discard, reads it after). */
export function heldUpClosedForm(turns: number): number[] {
  const A = 10, B = DECK - FOREST - A;
  const choose = (n: number, k: number): number => { if (k < 0 || k > n) return 0; let r = 1; for (let i = 1; i <= k; i++) r = r * (n - k + i) / i; return r; };
  const out: number[] = [];
  for (let T = 1; T <= turns; T++) {
    if (T === 1) { out.push(0); continue; }
    const n = HAND + T;
    let p = 0;
    for (let a = 1; a <= A; a++) for (let l = 2; l <= FOREST; l++) p += choose(A, a) * choose(FOREST, l) * choose(B, n - a - l) / choose(DECK, n);
    out.push(p);
  }
  return out;
}

/** THE CELLS OVER THE LINE for one held-with-mana-up curve: every T where the sim's share of games (`games[T - 1]` over `trials`) is off `exact[T - 1]` by more than `line`. */
export function heldUpCellsOver(games: readonly number[], trials: number, exact: readonly number[], line: number): string[] {
  const bad: string[] = [];
  for (let T = 1; T <= exact.length; T++) {
    const s = (games[T - 1] ?? 0) / trials;
    if (Math.abs(s - exact[T - 1]!) > line) bad.push(`T${T}: sim ${s.toFixed(4)} exact ${exact[T - 1]!.toFixed(4)}`);
  }
  return bad;
}
