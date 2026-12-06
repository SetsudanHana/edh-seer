/** THE N16 EXACT DPs (moved verbatim out of `goldfish-dp.test.ts` so the mana-per-turn falsifiers (rebuild unit 4.5b, spec D1 3.2 F3) read the SAME programme, not a copy). Their policy and cost notes are in that file's header. Test support only: the DPs use `Math.log`/`Math.exp`, outside the sim's import graph. */
export type Key = string;
export const DECK = 99, HAND = 7;

/** The state is (lands seen, lands played, ramp seen, ramp online) — everything else is recoverable:
 *  cards seen is `7 + turn`, lands in hand is `seen - played`, ramp in hand is `seen - online`, and
 *  the filler count is the remainder. That is the collapse N17 records for the land dimension, plus
 *  one pair for the ramp category. */
/** Exact P(mana >= m) per turn for a deck of `lands` untapped lands and `ramp` two-mana accelerants,
 *  everything else filler. `delay` is 0 for a rock (pays the turn it lands) and 1 for a dork. */
export function exactCurve(lands: number, ramp: number, delay: 0 | 1, turns: number): number[][] {
  const filler = DECK - lands - ramp;
  // Probability of drawing each category next, given what has been seen.
  let dist = new Map<Key, number>();
  // The opening seven, as a hypergeometric over three categories.
  const logFact: number[] = [0];
  for (let i = 1; i <= DECK; i++) logFact[i] = logFact[i - 1] + Math.log(i);
  const choose = (n: number, k: number): number =>
    k < 0 || k > n ? 0 : Math.exp(logFact[n] - logFact[k] - logFact[n - k]);
  for (let l = 0; l <= Math.min(lands, HAND); l++) {
    for (let r = 0; r + l <= HAND && r <= ramp; r++) {
      const f = HAND - l - r;
      if (f < 0 || f > filler) continue;
      const p = (choose(lands, l) * choose(ramp, r) * choose(filler, f)) / choose(DECK, HAND);
      if (p > 0) dist.set(`${l}|0|${r}|0`, (dist.get(`${l}|0|${r}|0`) ?? 0) + p);
    }
  }

  const out: number[][] = [];
  for (let turn = 1; turn <= turns; turn++) {
    // Rule 1: draw one card, INCLUDING on turn one.
    const drawn = new Map<Key, number>();
    for (const [k, p] of dist) {
      const [ls, lp, rs, ro] = k.split("|").map(Number);
      const seen = HAND + turn - 1;
      const left = DECK - seen;
      const pl = (lands - ls) / left, pr = (ramp - rs) / left, pf = (filler - (seen - ls - rs)) / left;
      const add = (key: Key, q: number) => { if (q > 0) drawn.set(key, (drawn.get(key) ?? 0) + p * q); };
      add(`${ls + 1}|${lp}|${rs}|${ro}`, pl);
      add(`${ls}|${lp}|${rs + 1}|${ro}`, pr);
      add(`${ls}|${lp}|${rs}|${ro}`, pf);
    }

    // Rules 2-4, deterministic given the state.
    const next = new Map<Key, number>();
    const mana = new Map<number, number>();
    for (const [k, p] of drawn) {
      let [ls, lp, rs, ro] = k.split("|").map(Number);
      if (ls - lp > 0) lp++;                               // rule 2: one land per turn
      let pool = lp + ro;                                  // what the board makes right now
      let online = ro;                                     // ramp that already pays
      while (rs - online > 0 && pool >= 2) {                // rule 3: greedy, cheapest first
        pool -= 2;
        online++;
        if (delay === 0) pool += 1;                        // rule 4: a rock pays the turn it lands
      }
      const made = lp + (delay === 0 ? online : ro);       // a dork waits a turn
      mana.set(made, (mana.get(made) ?? 0) + p);
      next.set(`${ls}|${lp}|${rs}|${online}`, (next.get(`${ls}|${lp}|${rs}|${online}`) ?? 0) + p);
    }
    dist = next;
    const row: number[] = [];
    for (let m = 0; m <= 20; m++) {
      let q = 0;
      for (const [made, p] of mana) if (made >= m) q += p;
      row.push(q);
    }
    out.push(row);
  }
  return out;
}

/** THE CASE THAT WOULD HAVE CAUGHT N15. A fetch searches a land out of the library and every fetch
 *  says "then shuffle", so the residual library is EXCHANGEABLE — which is exactly what makes a
 *  counts-only DP correct here. Removing the earliest land in draw order instead leaves a residual
 *  that is not exchangeable, so the simulator and this function disagree, which is the disagreement
 *  the ramp arm had no instrument to see. */
export function exactFetchCurve(lands: number, fetches: number, turns: number): number[][] {
  const filler = DECK - lands - fetches;
  const logFact: number[] = [0];
  for (let i = 1; i <= DECK; i++) logFact[i] = logFact[i - 1] + Math.log(i);
  const choose = (n: number, k: number): number =>
    k < 0 || k > n ? 0 : Math.exp(logFact[n] - logFact[k] - logFact[n - k]);

  let dist = new Map<Key, number>();
  for (let l = 0; l <= Math.min(lands, HAND); l++) {
    for (let r = 0; r + l <= HAND && r <= fetches; r++) {
      const f = HAND - l - r;
      if (f < 0 || f > filler) continue;
      const p = (choose(lands, l) * choose(fetches, r) * choose(filler, f)) / choose(DECK, HAND);
      if (p > 0) dist.set(`${l}|0|${r}|0`, (dist.get(`${l}|0|${r}|0`) ?? 0) + p);
    }
  }

  const out: number[][] = [];
  for (let turn = 1; turn <= turns; turn++) {
    const drawn = new Map<Key, number>();
    for (const [k, p] of dist) {
      const [ls, lp, fs, fc] = k.split("|").map(Number);
      const seen = HAND + turn - 1;
      // A FETCH TOOK A LAND OUT OF THE LIBRARY, so both the deck size and the land count shrink.
      const left = DECK - seen - fc;
      if (left <= 0) { drawn.set(k, (drawn.get(k) ?? 0) + p); continue; }
      const landsLeft = lands - ls - fc;
      const fetchLeft = fetches - fs;
      const pl = landsLeft / left, pf = fetchLeft / left, px = (left - landsLeft - fetchLeft) / left;
      const add = (key: Key, q: number) => { if (q > 0) drawn.set(key, (drawn.get(key) ?? 0) + p * q); };
      add(`${ls + 1}|${lp}|${fs}|${fc}`, pl);
      add(`${ls}|${lp}|${fs + 1}|${fc}`, pf);
      add(`${ls}|${lp}|${fs}|${fc}`, px);
    }

    const next = new Map<Key, number>();
    const mana = new Map<number, number>();
    for (const [k, p] of drawn) {
      let [ls, lp, fs, fc] = k.split("|").map(Number);
      if (ls - lp > 0) lp++;
      let pool = lp + fc;
      let cast = fc;
      while (fs - cast > 0 && pool >= 2) { pool -= 2; cast++; pool += 1; }  // the fetched land is untapped
      const made = lp + cast;
      mana.set(made, (mana.get(made) ?? 0) + p);
      next.set(`${ls}|${lp}|${fs}|${cast}`, (next.get(`${ls}|${lp}|${fs}|${cast}`) ?? 0) + p);
    }
    dist = next;
    const row: number[] = [];
    for (let m = 0; m <= 20; m++) {
      let q = 0;
      for (const [made, p] of mana) if (made >= m) q += p;
      row.push(q);
    }
    out.push(row);
  }
  return out;
}

