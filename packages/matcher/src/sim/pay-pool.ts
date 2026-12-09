/** THE TURN'S PAYMENTS UNDER THE MANA POOL (sim event-engine unit E2; owner ruling 2026-12-07, "follow rule 106.4, drop the exact ledger"; spec section 2.7). CAN EVERY PAYMENT OF A TURN BE MADE, AND THE HOLD-UP KEPT? Pure and EXACT.
 *  Fuzzed against `pay-reference.ts`, the naive step-by-step model with explicit taps and an explicit pool (`pay-fuzz.test.ts`). It retires `pay-ledger.ts` from the fork: the ledger gave a source's whole output to ONE payment
 *  and needed a search with a work budget; this checker has neither.
 *
 *  CR 106.4: "When an effect instructs a player to add mana, that mana goes into a player's mana pool. From there, it can be used to pay costs immediately, or it can stay in the player's mana pool as unspent mana. Each player's
 *  mana pool empties at the end of each step and phase, and the player is said to lose this mana." CR 500.5: "As a step or phase ends, ... any unspent mana left in a player's mana pool empties."
 *
 *  THE RULE. A turn's payments are steps P1..Pk, each with the board as it stood when it was paid (`PayStep.board`, as in the ledger) and the phase it was made in (`PoolStep.phase`, default 0). Each source is used in ONE of three ways:
 *    (a) unused;
 *    (b) RESERVED WHOLE for the hold-up: it is spent outside our main phase, so the source is untapped by every payment and is on `hold.board`; the hold-up is `hold.mana` generic, each reserved source making the most it can there;
 *    (c) TAPPED ONCE, at some payment Pt whose board holds it. It makes what that board makes of it, bonus included (`variantsOf`: a tap whose bonus fires only on {C} is a choice of two variants).
 *  The units a tap at Pt makes go to the pool. Each pays ONE pip, of Pt or of any LATER payment in the SAME phase: never an earlier payment, never another phase (the pool empties there). So Sol Ring tapped for {C}{C} pays two {1} spells.
 *  The turn is payable iff some choice of ways covers every pip (colours as in the ledger) and the hold-up.
 *
 *  THE ALGORITHM. A source is one of three shapes, by the options it has (a tap at each step it is on a board of, per variant, and the reserve):
 *    - ONE OPTION: its units are independent nodes of a bipartite matching (unit - pip), a node reaching the pips its option reaches.
 *    - EVERY OPTION MAKES AT MOST ONE UNIT (a plain land: tap, or reserve): the source is ONE node reaching the union of what its options reach (a unit pays one pip, so one node says it).
 *    - ELSE (an option makes two or more units AND there is a second option: a reserve-or-tap choice of a Sol Ring, a tap at two moments of a source a bonus permanent doubles): the choice of option is a real choice, because the units of an option
 *      go together.
 *  A tap at a LATER step of the same phase is dropped when an earlier tap of the same phase makes at least as much (it reaches more pips); the reserve is dropped when the hold-up is 0; a tap with no pip at or after it in its phase is dropped.
 *  What is left is a matching, plus the choices of the third shape. Sources of the third shape with the same options are INTERCHANGEABLE, so a class of n of them with m options has C(n+m-1, m-1) splits, and the search is over the product of
 *  the classes' splits, depth first, a split cut when the RELAXATION fails (every undecided source's units each usable on their own by any option: looser than the truth, so a failing relaxation is a failing branch). Matching: Kuhn's augmenting paths.
 *  THE PLAN (`PoolOpts.plan`, Amendment 5 of #2001): the payment itself can be returned (each source unused, reserved for the hold-up, or tapped at a payment with the units it made, each unit naming the pip it pays), read off the final matching. The verdict is the same with it on or off (`pay-fuzz.test.ts`), and `pay-replay.ts` checks a plan against CR 106.4 sharing no code with this file.
 *  BOUND: one matching when no source has the third shape (every turn without a reserve, and every turn whose multi-unit sources have one option); otherwise at most the product over classes of C(n+m-1, m-1) matchings, each O(pips * edges). `stats.matchings`
 *  counts them. No budget, no fallback: the relaxation only prunes, it never decides a branch true. */
import { PAY_COLORLESS, variantsOf, type PaySource, type PayStep } from "./pay-ledger.js";
import { poolPayableFast } from "./pay-pool-fast.js";

/** A payment and the phase it is made in (default 0: the turn's main phase). The pool empties between phases (CR 500.5). */
export interface PoolStep extends PayStep { phase?: number }

/** `stats`: TEST-ONLY, counts the matchings the search ran (a memo hit is none). `memo`: remember each matching's answer by the multiset of its extra units within one call (default on; EXACT, since the answer depends only on that multiset; a test pins on and off equal). */
/** One unit of mana a tap makes: its colour (one bit), and the pip it pays (`pip` indexes `PoolStep.pips` of payment `step`; for the hold-up, `step` is the step count). */
export interface PlanUnit { colour: number; step: number; pip: number }
/** THE PAYMENT the checker found for a payable turn: each tapped source with the payment it was tapped at and the units it made (each paying one pip of that payment or a later one of its phase), and the sources reserved whole for the hold-up. A source in neither list is unused. */
export interface Plan { taps: { key: string; at: number; units: PlanUnit[] }[]; reserve: string[] }
/** `plan`: pass `{}`; when the turn is payable `out` is set to the payment found (the verdict is the same with it on or off; a test pins that). `fault`: TEST-ONLY, plants a solver fault so a test can show the replay refuses its wrong "yes" (1: colour-blind matching; 2: mana reaching an EARLIER payment; 3: mana crossing a phase). */
export interface PoolOpts { plan?: { out?: Plan }; fault?: 1 | 2 | 3; stats?: { matchings: number }; memo?: boolean; /** The one-unit fast path (default on; exact, pinned equal to off by a test). */ fast?: boolean }

interface Option { /** The step it taps at, or -1 for the reserve. */ at: number; units: readonly number[] }
interface Pip { mask: number | "any"; at: number; i: number }

/** Can `b`'s units each take a distinct unit of `a` whose colours cover it? Then tapping as `a` is never worse than as `b`, at the same moment or later. */
function covers(a: readonly number[], b: readonly number[]): boolean {
  if (b.length > a.length) return false;
  const owner = new Array<number>(a.length).fill(-1);
  const place = (k: number, tried: boolean[]): boolean => {
    for (let u = 0; u < a.length; u++) {
      if (tried[u] || (a[u]! & b[k]!) !== b[k]!) continue;
      tried[u] = true;
      if (owner[u]! < 0 || place(owner[u]!, tried)) { owner[u] = k; return true; }
    }
    return false;
  };
  for (let k = 0; k < b.length; k++) if (!place(k, [])) return false;
  return true;
}

/** Does a matching cover every pip? `units[u][j]` is -1 where unit u cannot pay a pip of step j (j = the step count: the hold-up), else the colours it has there. Kuhn's augmenting paths from the pips. */
function kuhn(units: readonly Int32Array[], pips: readonly Pip[], ownerOut?: { owner?: Int32Array }, blind = false): boolean {
  if (units.length < pips.length) return false;
  const owner = new Int32Array(units.length).fill(-1);
  const tried = new Int32Array(units.length);
  let stamp = 0;
  const place = (p: number): boolean => {
    const pip = pips[p]!;
    for (let u = 0; u < units.length; u++) {
      if (tried[u] === stamp) continue;
      const r = units[u]![pip.at]!;
      if (r < 0 || (!blind && pip.mask !== "any" && (r & pip.mask) === 0)) continue;
      tried[u] = stamp;
      if (owner[u]! < 0 || place(owner[u]!)) { owner[u] = p; return true; }
    }
    return false;
  };
  for (let p = 0; p < pips.length; p++) { stamp++; if (!place(p)) return false; }
  if (ownerOut) ownerOut.owner = owner;
  return true;
}

/** THE CHECK. A plain question (no plan, no planted fault, no stats, no test switch) is answered by `pay-pool-fast.ts`, the same rule on integers (#2004; fuzzed equal to the search below, `pay-pool-fast.test.ts`); everything else, and a turn the fast encoding does not hold, by `poolPayableSearch`. */
export function poolPayable(steps: readonly PoolStep[], hold: { board: readonly PaySource[]; mana: number }, opts?: PoolOpts): boolean {
  if (opts === undefined) { const v = poolPayableFast(steps, hold); if (v !== undefined) return v; }
  return poolPayableSearch(steps, hold, opts);
}

/** The checker as the header describes it: the reference of the fast path, and the only one that returns a plan, plants a fault or counts its matchings. */
export function poolPayableSearch(steps: readonly PoolStep[], hold: { board: readonly PaySource[]; mana: number }, opts?: PoolOpts): boolean {
  const nb = steps.length;
  const fault = opts?.fault ?? 0;
  const phaseOf = steps.map((s) => s.phase ?? 0);
  // CONTRACT: the steps of one phase are CONSECUTIVE (phases run 0,0,1,1 and never 0,1,0): a phase is a stretch of the turn, and a later step of the same number would read the pool of the stretch before it. The fork never gives otherwise (every step is in phase 0 but the held card's, which is last, phase 1); this
  // asserts it, in O(steps), rather than quietly pooling across a gap.
  for (let j = 2; j < nb; j++) for (let i = 0; i < j - 1; i++) if (phaseOf[i] === phaseOf[j] && phaseOf[i + 1] !== phaseOf[j]) throw new Error(`poolPayable: phase ${phaseOf[j]} is not contiguous (steps ${i} and ${j})`);
  const pips: Pip[] = [];
  steps.forEach((s, at) => { s.pips.forEach((mask, i) => pips.push({ mask, at, i })); });
  for (let k = 0; k < hold.mana; k++) pips.push({ mask: "any", at: nb, i: k });
  if (pips.length === 0) { if (opts?.plan) opts.plan.out = { taps: [], reserve: [] }; return true; }
  // Coloured pips first: the fewest candidates, so the augmenting paths are short.
  pips.sort((a, b) => Number(a.mask === "any") - Number(b.mask === "any"));
  const low = (m: number): number => m & -m;
  /** Read the payment off a matching. `cands(u)`: the taps unit u may stand for, as (step, colours). */
  const emit = (owner: Int32Array, keyOfUnit: (u: number) => string, cands: (u: number) => { at: number; mask: number }[]): void => {
    const taps = new Map<string, { key: string; at: number; units: PlanUnit[] }>();
    const reserve = new Set<string>();
    for (let u = 0; u < owner.length; u++) {
      if (owner[u]! < 0) continue;
      const pip = pips[owner[u]!]!;
      const key = keyOfUnit(u);
      if (pip.at === nb) { reserve.add(key); continue; }
      const c = cands(u).filter((o) => o.at >= 0 && (fault >= 2 || (o.at <= pip.at && phaseOf[o.at] === phaseOf[pip.at])) && (fault === 1 || (pip.mask === "any" || (o.mask & pip.mask) !== 0))).sort((a, b) => b.at - a.at);
      const prev = taps.get(key);
      const o = (prev ? c.find((x) => x.at === prev.at) : c[0]) ?? { at: -9, mask: 0 };
      const t = prev ?? { key, at: o.at, units: [] };
      t.units.push({ colour: low(pip.mask === "any" || (o.mask & pip.mask) === 0 ? o.mask : o.mask & pip.mask), step: pip.at, pip: pip.i });
      taps.set(key, t);
    }
    opts!.plan!.out = { taps: [...taps.values()], reserve: [...reserve] };
  };
  /** `useful[t]`: some pip is at step t or after it in t's phase, so a tap at t can pay something. */
  const useful: boolean[] = steps.map((_, t) => pips.some((p) => p.at >= t && p.at < nb && phaseOf[p.at] === phaseOf[t]));

  // THE COMMON TURN, a FAST PATH: every source on every board makes one unit and carries no bonus. Each is then ONE node, the same node the general path builds for a source whose every option makes at most one unit: it reaches step j when a board at or before j in j's phase holds it (colours: the union over those boards), and the hold-up
  // when the hold board holds it. No options, no dominance, no classes; one matching. Exact by construction (it is the general path's own node) and pinned equal to it by a fuzz (`fast: false` is the general path).
  if (opts?.fast !== false && steps.every((s) => s.board.every((x) => x.mana === 1 && (x.bonus === undefined || x.bonus.length === 0))) && hold.board.every((x) => x.mana === 1 && (x.bonus === undefined || x.bonus.length === 0))) {
    const rows = new Map<string, Int32Array>();
    const rowOf = (key: string): Int32Array => { let r = rows.get(key); if (r === undefined) { r = new Int32Array(nb + 1).fill(-1); rows.set(key, r); } return r; };
    for (let t = 0; t < nb; t++) {
      for (const x of steps[t]!.board) {
        const r = rowOf(x.key);
        for (let j = fault === 2 ? 0 : t; j < nb && (fault === 3 || phaseOf[j] === phaseOf[t]); j++) r[j] = r[j]! < 0 ? x.colors : r[j]! | x.colors;
      }
    }
    if (hold.mana > 0) for (const x of hold.board) rowOf(x.key)[nb] = PAY_COLORLESS;
    if (opts?.stats) opts.stats.matchings++;
    if (!opts?.plan) return kuhn([...rows.values()], pips, undefined, fault === 1);
    const oo: { owner?: Int32Array } = {};
    const keysF = [...rows.keys()];
    if (!kuhn([...rows.values()], pips, oo, fault === 1)) return false;
    emit(oo.owner!, (u) => keysF[u]!, (u) => steps.flatMap((s, t) => s.board.filter((x) => x.key === keysF[u]).map((x) => ({ at: t, mask: x.colors }))));
    return true;
  }

  // THE OPTIONS OF EVERY SOURCE.
  const optionsOf = new Map<string, Option[]>();
  const optsFor = (key: string): Option[] => { let o = optionsOf.get(key); if (!o) { o = []; optionsOf.set(key, o); } return o; };
  steps.forEach((s, t) => {
    if (!useful[t]) return;
    for (const src of s.board) {
      if (src.mana <= 0 && (src.bonus?.length ?? 0) === 0) continue;
      const o = optsFor(src.key);
      for (const v of variantsOf(src)) {
        if (v.length === 0) continue;
        // An earlier tap of the same phase that makes at least as much reaches every pip this one does.
        if (o.some((x) => x.at >= 0 && phaseOf[x.at] === phaseOf[t] && covers(x.units, v))) continue;
        o.push({ at: t, units: v });
      }
    }
  });
  if (hold.mana > 0) {
    for (const src of hold.board) {
      if (src.mana <= 0 && (src.bonus?.length ?? 0) === 0) continue;
      // The hold-up wants the most a source can make, so it gets the variant with the most units; generic, so the colours do not matter.
      const best = variantsOf(src).reduce((a, b) => (b.length > a ? b.length : a), 0);
      if (best > 0) optsFor(src.key).push({ at: -1, units: new Array<number>(best).fill(0) });
    }
  }

  // THE NODES. `reach[u*(nb+1)+j]`: -1 where the unit cannot pay a pip of step j (j = nb: the hold-up), else the colours it has there.
  const W = nb + 1;
  const fixed: Int32Array[] = [];
  const blank = (): Int32Array => new Int32Array(W).fill(-1);
  const addOption = (row: Int32Array, o: Option, k: number): void => {
    const m = o.units[k]!;
    if (o.at < 0) { row[nb] = row[nb]! < 0 ? PAY_COLORLESS : row[nb]!; return; }
    for (let j = fault === 2 ? 0 : o.at; j < nb; j++) if (fault === 3 || phaseOf[j] === phaseOf[o.at]) row[j] = row[j]! < 0 ? m : row[j]! | m;
  };
  const metaOf = new Map<Int32Array, { key: string; options: readonly Option[]; k: number }>();
  const rowOf = (o: Option, k: number, key = ""): Int32Array => { const r = blank(); addOption(r, o, k); metaOf.set(r, { key, options: [o], k }); return r; };
  const classes = new Map<string, { n: number; options: Option[]; keys: string[] }>();
  for (const [srcKey, options] of optionsOf) {
    if (options.length === 0) continue;
    if (options.length === 1) { for (let k = 0; k < options[0]!.units.length; k++) fixed.push(rowOf(options[0]!, k, srcKey)); continue; }
    if (options.every((o) => o.units.length <= 1)) { const r = blank(); for (const o of options) addOption(r, o, 0); metaOf.set(r, { key: srcKey, options, k: 0 }); fixed.push(r); continue; }
    const sig = JSON.stringify(options);
    const c = classes.get(sig);
    if (c) { c.n++; c.keys.push(srcKey); } else classes.set(sig, { n: 1, options, keys: [srcKey] });
  }

  const matchings = opts?.stats;
  // THE MEMO: the same multiset of units is reached by different splits (two classes whose options make the same rows), and the answer depends on the multiset alone. Measured on Eldrazi Incursion (hold-up-2, 2,000 trials): 45% of the matchings were repeats, and the worst call fell from 70,499 matchings to 11,592.
  const memo = opts?.memo === false ? undefined : new Map<string, boolean>();
  const rowKey = new WeakMap<Int32Array, string>();
  const keyOf = (r: Int32Array): string => { let k = rowKey.get(r); if (k === undefined) { k = r.join(","); rowKey.set(r, k); } return k; };
  /** Does a matching cover every pip, the units being `fixed` and `extra`? */
  const matches = (extra: readonly Int32Array[]): boolean => {
    if (memo === undefined) return matches0(extra);
    const k = extra.map(keyOf).sort().join("|");
    let v = memo.get(k);
    if (v === undefined) { v = matches0(extra); memo.set(k, v); }
    return v;
  };
  const matches0 = (extra: readonly Int32Array[]): boolean => {
    if (matchings) matchings.matchings++;
    return kuhn(extra.length === 0 ? fixed : fixed.concat(extra as Int32Array[]), pips, undefined, fault === 1);
  };
  const list = [...classes.values()];
  const finish = (extra: readonly Int32Array[]): boolean => {
    if (!matches(extra)) return false;
    if (opts?.plan) {
      const all = extra.length === 0 ? fixed : fixed.concat(extra as Int32Array[]);
      const oo: { owner?: Int32Array } = {};
      if (!kuhn(all, pips, oo, fault === 1)) throw new Error("plan: the memo said yes and the matching no");
      emit(oo.owner!, (u) => metaOf.get(all[u]!)!.key, (u) => { const m = metaOf.get(all[u]!)!; return m.options.map((o) => ({ at: o.at, mask: o.at < 0 ? 0 : o.units[m.k]! })); });
    }
    return true;
  };
  if (list.length === 0) return finish([]);

  /** The units of `n` undecided sources of class `ci`, each unit usable on its own by any option that has it. */
  const relaxed = (ci: number, n: number, into: Int32Array[]): void => {
    const { options } = list[ci]!;
    const width = options.reduce((a, o) => Math.max(a, o.units.length), 0);
    for (let j = 0; j < n; j++) for (let k = 0; k < width; k++) {
      const r = blank();
      for (const o of options) if (k < o.units.length) addOption(r, o, k);
      into.push(r);
    }
  };
  const chosen: Int32Array[] = [];
  /** The relaxation of the classes from `ci` on, `left` sources of class `ci` among them. */
  const loose = (ci: number, left: number): boolean => {
    const extra = chosen.slice();
    if (ci < list.length) relaxed(ci, left, extra);
    for (let cj = ci + 1; cj < list.length; cj++) relaxed(cj, list[cj]!.n, extra);
    return matches(extra);
  };
  const dist = (ci: number): boolean => {
    if (ci === list.length) return finish(chosen);
    const { n, options, keys } = list[ci]!;
    const go = (oi: number, left: number): boolean => {
      if (oi === options.length - 1) {
        // The last option takes what is left.
        const mark = chosen.length;
        const o = options[oi]!;
        for (let j = 0; j < left; j++) for (let k = 0; k < o.units.length; k++) chosen.push(rowOf(o, k, keys[n - left + j]!));
        const ok = (ci + 1 < list.length ? loose(ci + 1, list[ci + 1]!.n) : true) && dist(ci + 1);
        chosen.length = mark;
        return ok;
      }
      const o = options[oi]!;
      for (let c = left; c >= 0; c--) {
        const mark = chosen.length;
        for (let j = 0; j < c; j++) for (let k = 0; k < o.units.length; k++) chosen.push(rowOf(o, k, keys[n - left + j]!));
        // Cut when even the loosest reading of the sources not yet placed fails.
        const ok = loose(ci, left - c) && go(oi + 1, left - c);
        chosen.length = mark;
        if (ok) return true;
      }
      return false;
    };
    return go(0, n);
  };
  return loose(0, list[0]!.n) && dist(0);
}
