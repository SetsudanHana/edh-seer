/** THE COMMITTED PAYMENT PROCEDURE (E4b, spec 2.7 "committed taps"; used by the stricter commit counter now and by `taps: "committed"` later, so a game with no flagged check is the same game under both). Each payment taps WHOLE sources, chosen at that payment and never taken back; what a tap makes and the payment does not use stays in the pool for the rest of the phase and is gone when the phase changes (CR 106.4, 500.5).
 *  THE PROCEDURE for one payment (`commitStep`): `commitTaps` (pay.ts, least flexible first) on the sources still untapped, with the pool. The HOLD-UP (`holdMana` generic, spent outside our main phase) is whole untapped sources, each making the most it can: if the plain choice leaves too few, the payment is made again with sources reserved for it, first by most units (a Sol Ring is kept up and the lands tapped),
 *  then by most colours (the most flexible kept); if both fail, an exact search over every set of whole sources that covers the hold-up. The payment is refused only if no reserve lets it be paid.
 *  `committedPayable` runs a whole turn's steps (the shape `payCheck` is asked) through it, in order. It is a function of its arguments alone: the one cached turn (`Frame`s) only skips work for the same step fields, hold board and hold-up, and nothing is mutated. THE COST-SET HOLD-UP (H1, spec 2.7 "The hold-up arm"): the hold may instead be `costs`, a non-empty list of costs R. A payment is allowed iff there is a set S of whole untapped hold sources such that S, with an empty pool, pays at least one r of R (`canPayNow`), and the payment pays from the board minus S and the pool. Hold sources not on the payment's board are never tapped by it and are always in S. An empty R is no constraint (the numeric path with 0). Speed changes keep every verdict, held equal to the procedure as it stood at f81f08c8 (`commit-reference.ts`, `commit-fuzz.test.ts`). */
import type { PaySource } from "../pay-ledger.js";
import { poolPayable, type PoolStep } from "../pay-pool.js";
import { hallCheck, poolCounted, poolPayableFast, stableCheck } from "../pay-pool-fast.js";
import { canPayNow, commitTaps, paysAndKeeps, pipsCheck, isEven, unitsMax, type PayPip } from "./pay.js";

const bits = (m: number): number => { let n = 0; for (; m !== 0; m &= m - 1) n++; return n; };
/** The most units one tap of `x` can make (cached per source object, `pay.ts`). */
const unitsOf = unitsMax;

/** Every colour a unit of one tap of `x` can be: its own and its bonus entries' (a superset: a conditional bonus is counted whether or not it applies). */
const coloursOf = (x: PaySource): number => { let m = x.colors; if (x.bonus !== undefined) for (const b of x.bonus) m |= b.colors; return m; };

const sameSource = (a: PaySource, b: PaySource): boolean => {
  if (a.mana !== b.mana || a.colors !== b.colors) return false;
  const p = a.bonus ?? [], q = b.bonus ?? [];
  return p.length === q.length && p.every((x, i) => x.colors === q[i]!.colors && x.ifColourless === q[i]!.ifColourless);
};

export interface CommitResult { /** Keys of the sources tapped by this payment. */ tapped: string[]; /** The pool after it. */ pool: number[] }

/** Pay `pips` from `board` (the untapped sources) and `pool`, keeping `holdMana` units makeable from the untapped sources of `hold` (`board` and `hold` share keys). */
export function commitStep(pips: readonly PayPip[], board: readonly PaySource[], pool: readonly number[], hold: readonly PaySource[], holdMana: number | HoldCosts): CommitResult | null {
  const take = (b: readonly PaySource[]): { tapped: string[]; pool: number[] } | null => {
    const c = commitTaps(pips, b, pool);
    return c === null ? null : { tapped: c.taps.map((i) => b[i]!.key), pool: c.pool };
  };
  const plain = take(board);
  if (typeof holdMana !== "number") return holdMana.length === 0 || plain === null ? plain : commitStepCosts(plain, take, holdMana, pips, board, pool, hold);
  if (holdMana <= 0) return plain;
  const left = (tapped: readonly string[]): number => { let n = 0; for (const x of hold) if (!tapped.includes(x.key)) n += unitsOf(x); return n; };
  // A payment that cannot be made even with nothing reserved cannot be made with something reserved.
  if (plain === null) return null;
  if (left(plain.tapped) >= holdMana) return plain;
  const keep = hold.filter((x) => board.some((y) => y.key === x.key));
  // Hold sources this payment's board does not hold (floating mana is off the hold board, not the other way) are never tapped by it and count toward the hold-up as they stand.
  let off = 0;
  for (const x of hold) if (!keep.includes(x)) off += unitsOf(x);
  const orders: ((a: PaySource, b: PaySource) => number)[] = [
    (a, b) => unitsOf(b) - unitsOf(a) || bits(a.colors) - bits(b.colors) || (a.key < b.key ? -1 : 1),
    (a, b) => bits(b.colors) - bits(a.colors) || unitsOf(b) - unitsOf(a) || (a.key < b.key ? -1 : 1),
  ];
  for (const order of orders) {
    const reserved = new Set<string>();
    let units = off;
    for (const x of keep.slice().sort(order)) { if (units >= holdMana) break; reserved.add(x.key); units += unitsOf(x); }
    const r = take(board.filter((x) => !reserved.has(x.key)));
    if (r !== null && left(r.tapped) >= holdMana) return r;
  }
  // THE EXACT SEARCH, when both orders fail: is there ANY set of whole untapped sources, with units (and the off-board ones) enough for the hold-up, such that the payment still pays from the rest and the pool? The sets are built in board order and stop as soon as they reach the hold-up (every inclusion-minimal set is among them; a bigger one only shrinks the board), identical sources are tried once per position, (a payment that cannot be made even with nothing reserved was refused above).
  // The hold-up is a few units, so the sets are few.
  const sorted = keep.slice().sort((a, b) => a.colors - b.colors || a.mana - b.mana || (a.key < b.key ? -1 : 1));
  const chosen: PaySource[] = [];
  const dfs = (from: number, units: number): CommitResult | null => {
    if (units >= holdMana) {
      const ids = new Set(chosen.map((x) => x.key));
      const r = take(board.filter((x) => !ids.has(x.key)));
      return r !== null && left(r.tapped) >= holdMana ? r : null;
    }
    for (let i = from; i < sorted.length; i++) {
      const x = sorted[i]!;
      // The same source as the one just passed over at this depth gives the same sets.
      if (i > from && sameSource(sorted[i - 1]!, x)) continue;
      chosen.push(x);
      const r = dfs(i + 1, units + unitsOf(x));
      chosen.pop();
      if (r !== null) return r;
    }
    return null;
  };
  return dfs(0, off);
}

/** One cost of a hold. `also` (H2, the mana saved for ramp that waits: `reserveNow`, legacy.ts): a second cost the SAME untapped sources must be able to pay, asked apart and never added to the first, so the two overlap ({1} and {2} need two sources, not three). Absent on every cost but a saving's, and then nothing is asked that was not before. */
export type HoldCost = readonly PayPip[] & { readonly also?: readonly PayPip[] };
/** A hold given as a set of costs (H1): the hold is kept when the untapped whole hold sources can pay at least one of them (and what that one names in `also`). */
export type HoldCosts = readonly HoldCost[];
/** The hold a turn's checks are asked with: a number of generic units, or a cost set. */
export type HoldSpec = { board: readonly PaySource[]; mana: number } | { board: readonly PaySource[]; costs: HoldCosts };

/** THE RESERVE SEARCH (cost-set hold). Is there a set S = (hold sources not on `board`) + T, T a set of hold sources on `board`, that pays some r of `costs` with an empty pool and for which `attempt(keys of T)` is non-null? Exact: refused only if no T exists.
 *  THE ORDER, fixed: T by size, smallest first (0, 1, 2, ...); within a size by position in `hold` (the board's own order), lexicographic on positions; of several identical sources (`sameSource`) at one position only the first is tried. The first T whose attempt succeeds is returned.
 *  Why each cut leaves the answer and the first T as they were (`commit-hold-reference.ts` tries every subset in this order):
 *  - sizes stop at the longest cost (with `also`, at both together): a set that pays r has a subset of at most |r| sources that pays it (each pip takes one unit), and adding sources only shrinks the board the payment is made from;
 *  - a T that pays is never extended: its attempt was made at its own size, and a bigger T leaves the payment a smaller board, so it fails whenever that one did;
 *  - a set that cannot pay is dropped as soon as no choice of the sources after it can supply the units and the colours of any r (`reach`), and a leaf is asked of `canPayNow` only if its units and colours could pay some r (`maybe`): both are necessary conditions, so neither drops a set that pays;
 *  - a T that makes more than `spare` units is dropped: the payment is made from the board less T and the pool, so the units of the board that T leaves, with the pool's, must number the pips, and `spare` is what the board and the pool have beyond them (a source's units are at most `unitsMax`). T is counted by what its sources make on `board`: a source can make more on the hold board, where a spell still to enter has raised its count, and what T loses the payment is only what it makes now;
 *  - T must make the units the cheapest cost lacks, so where no source makes more on the hold board than on `board` it makes as many of the board's (`minLen`); where one does (`grown`), that says nothing of `spare` and is not asked;
 *  - the early no, when the whole hold pays no r; identical sources (on both boards): swapping one for an identical one that comes earlier gives an equal set, found earlier. */
function reserveSearch<T>(costs: HoldCosts, board: readonly PaySource[], hold: readonly PaySource[], spare: number, attempt: (ids: ReadonlySet<string>) => T | null): T | null {
  // SPEED (#1993): a hold that IS the board (the caller's one array: no floating mana, the same sources tapped) is all on it, and no set of keys is made to say so.
  // `now`: the sources of `keep` as `board` lists them.
  let keep: readonly PaySource[], now: readonly PaySource[], off: readonly PaySource[];
  if (hold === board) { keep = now = hold; off = NONE_OFF; }
  else {
    const onBoard = new Map<string, PaySource>();
    for (const x of board) onBoard.set(x.key, x);
    const k: PaySource[] = [], b: PaySource[] = [], o: PaySource[] = [];
    for (const x of hold) { const y = onBoard.get(x.key); if (y === undefined) o.push(x); else { k.push(x); b.push(y); } }
    keep = k; now = b; off = o;
  }
  const pays = (s: readonly PaySource[]): boolean => { for (const r of costs) if (canPayNow(r, s) && (r.also === undefined || canPayNow(r.also, s))) return true; return false; };
  if (!pays(hold)) return null;
  let cap = 0;
  let minLen = Infinity;
  // A cost with an `also` is paid twice over, by at most as many sources as both have pips, and needs at least the units of the longer.
  for (const r of costs) { const n = r.also === undefined ? r.length : r.length + r.also.length, u = r.also !== undefined && r.also.length > r.length ? r.also.length : r.length; if (n > cap) cap = n; if (u < minLen) minLen = u; }
  if (cap > keep.length) cap = keep.length;
  // What a source can make: at most `kU` units, of the colours `kM` (its own and its bonus entries'; a superset, a conditional bonus counted whether or not it applies). `sufM[i]`: every colour the sources from i on can make; `maxU` the most units any one makes.
  const kU = keep.map(unitsMax), kM = keep.map(coloursOf);
  // `nU`: the units it makes on `board`.
  const nU = keep === now ? kU : now.map(unitsMax);
  let grown = false;
  for (let i = 0; i < kU.length; i++) if (kU[i]! > nU[i]!) grown = true;
  let offU = 0, offM = 0, maxU = 0;
  for (const x of off) { offU += unitsMax(x); offM |= coloursOf(x); }
  for (const u of kU) if (u > maxU) maxU = u;
  const sufM: number[] = Array<number>(keep.length + 1).fill(0);
  for (let i = keep.length - 1; i >= 0; i--) sufM[i] = sufM[i + 1]! | kM[i]!;
  /** Could a set with `units` units and colours `um` pay some r, given it may still gain `more` sources whose colours are within `rest`? */
  const could = (units: number, um: number, more: number, rest: number): boolean => {
    const all = um | rest, u = units + more * maxU;
    for (const r of costs) {
      if (r.length > u) continue;
      let fits = true;
      for (const p of r) if (p !== "any" && (all & p) === 0) { fits = false; break; }
      if (fits && r.also !== undefined) { if (r.also.length > u) fits = false; else for (const p of r.also) if (p !== "any" && (all & p) === 0) { fits = false; break; } }
      if (fits) return true;
    }
    return false;
  };
  // Is the set (off-board sources and the positions in `chosen`) one that pays some r? Asked once per set (`paid`; the sets are named by their positions as a number while there are few enough sources).
  const chosen: number[] = [];
  const paid = new Map<number, boolean>();
  const payingNow = (name: number, units: number, um: number): boolean => {
    if (!could(units, um, 0, 0)) return false;
    let v = name >= 0 ? paid.get(name) : undefined;
    if (v === undefined) {
      const set = off.slice();
      for (const c of chosen) set.push(keep[c]!);
      v = pays(set);
      if (name >= 0) paid.set(name, v);
    }
    return v;
  };
  const named = keep.length <= 30;
  // T of `left` more sources, positions from `from` on, after `chosen` (their units `tu` on `board` / `units` on the hold board, colours `um`, name `name` as a number of bits).
  const dfs = (from: number, left: number, tu: number, units: number, um: number, name: number): T | null => {
    if (left === 0) {
      if (!payingNow(named ? name : -1, units, um)) return null;
      return attempt(new Set(chosen.map((c) => keep[c]!.key)));
    }
    for (let i = from; i <= keep.length - left; i++) {
      let seen = false;
      for (let j = from; j < i; j++) if (sameSource(keep[j]!, keep[i]!) && (keep === now || sameSource(now[j]!, now[i]!))) { seen = true; break; }
      if (seen) continue;
      const tu2 = tu + nU[i]!;
      const units2 = units + kU[i]!;
      // T must still make the units the cheapest cost lacks and stay within the spare units: both necessary.
      if (tu2 + (!grown && units2 < minLen ? minLen - units2 : 0) > spare) continue;
      const um2 = um | kM[i]!, name2 = named ? name + (1 << i) : -1;
      if (!could(units2, um2, left - 1, sufM[i + 1]!)) continue;
      chosen.push(i);
      // A set that pays is not extended: its payment was asked at its own size.
      const r = left > 1 && payingNow(name2, units2, um2) ? null : dfs(i + 1, left - 1, tu2, units2, um2, name2);
      chosen.pop();
      if (r !== null) return r;
    }
    return null;
  };
  // Even the cheapest cost needs units the off-board sources lack, more than T may make: no payment pays and leaves it.
  if (!grown && minLen - offU > spare) return null;
  for (let k = 0; k <= cap; k++) { const r = dfs(0, k, 0, offU, offM, 0); if (r !== null) return r; }
  return null;
}

const NONE_OFF: readonly PaySource[] = [];
const NONE_TAPPED: ReadonlySet<string> = new Set<string>();

/** The units the board and the pool have beyond the pips of a payment (`reserveSearch`'s `spare`): a payment made from the board less some sources needs the units left, counted at their most, to number its pips. Negative: no payment. */
const sparePips = (board: readonly PaySource[], pool: readonly number[], pips: readonly PayPip[]): number => { let n = pool.length - pips.length; for (const x of board) n += unitsMax(x); return n; };

/** `commitStep` for a cost-set hold: the plain choice is kept when the hold sources it leaves untapped pay some r; otherwise the reserve search (`reserveSearch`) returns the payment made from the board minus the first T that works. `plain` is non-null here (a payment that cannot be made with nothing reserved cannot be made with something reserved). */
function commitStepCosts(plain: CommitResult, take: (b: readonly PaySource[]) => CommitResult | null, costs: HoldCosts, pips: readonly PayPip[], board: readonly PaySource[], pool: readonly number[], hold: readonly PaySource[]): CommitResult | null {
  const left = hold.filter((x) => !plain.tapped.includes(x.key));
  for (const r of costs) if (canPayNow(r, left) && (r.also === undefined || canPayNow(r.also, left))) return plain;
  if (hold === board && !pipsCheck.on && paysAndKeeps(pips, board, pool, costs) === false) return null;
  return reserveSearch(costs, board, hold, sparePips(board, pool, pips), (ids) => take(board.filter((x) => !ids.has(x.key))));
}

/** EVERY RESULT `commitStep` MAY HAVE under a reserve whose hold board is not known, only what it is at least (`low`) and at most (`high`): the same sources in the same order, each with as many units or more, and perhaps more sources (a hold board as permanents enter). For a bound (`roofOver`): a result too many makes it looser, one too few would make it wrong.
 *  The plain payment is the result where `low` keeps the reserve after it, and may be where `high` does. Else it is the payment made without some set T of the hold sources on `board` (`reserveSearch`: the smallest first, then in the board's order, and the first that pays some cost with what is off the board and leaves the payment paid). Of those sets each that pays on `high` may be the one, up to the first that pays on `low`: every hold between pays with that one, so none after it is reached. Two sources alike on `board` and at both ends are alike between, and the first is tried for both.
 *  `spend`: told of every payment decided. */
export function commitWays(pips: readonly PayPip[], board: readonly PaySource[], pool: readonly number[], low: readonly PaySource[], high: readonly PaySource[], costs: HoldCosts, spend: (n: number) => void): CommitResult[] {
  spend(10);
  const plain = commitStep(pips, board, pool, NONE_OFF, 0);
  if (plain === null) return [];
  if (costs.length === 0) return [plain];
  const pays = (s: readonly PaySource[]): boolean => costs.some((r) => canPayNow(r, s) && (r.also === undefined || canPayNow(r.also, s)));
  const without = (h: readonly PaySource[], keys: readonly string[]): PaySource[] => h.filter((x) => !keys.includes(x.key));
  if (pays(without(low, plain.tapped))) return [plain];
  const out: CommitResult[] = pays(without(high, plain.tapped)) ? [plain] : [];
  const onHigh = new Map(high.map((x) => [x.key, x])), onLow = new Map(low.map((x) => [x.key, x])), onBoard = new Set(board.map((x) => x.key));
  const keep = board.filter((x) => onHigh.has(x.key)), offHigh = high.filter((x) => !onBoard.has(x.key)), offLow = low.filter((x) => !onBoard.has(x.key));
  const alike = keep.map((x, k) => { const h = onHigh.get(x.key)!, l = onLow.get(x.key); for (let j = 0; j < k; j++) { const y = keep[j]!, m = onLow.get(y.key); if (sameSource(x, y) && sameSource(h, onHigh.get(y.key)!) && (l === undefined ? m === undefined : m !== undefined && sameSource(l, m))) return j; } return -1; });
  const cap = Math.min(keep.length, Math.max(...costs.map((r) => r.length + (r.also?.length ?? 0)))), spare = sparePips(board, pool, pips);
  const chosen: number[] = [];
  /** True: a set every hold pays with leaves the payment paid, and the search ends there. */
  const sets = (from: number, more: number, units: number): boolean => {
    if (more === 0) {
      spend(2);
      const keys = chosen.map((k) => keep[k]!.key), set = (h: ReadonlyMap<string, PaySource>, off: readonly PaySource[]): PaySource[] => [...off, ...keys.flatMap((key) => h.get(key) ?? [])];
      if (!pays(set(onHigh, offHigh))) return false;
      spend(10);
      const r = commitStep(pips, without(board, keys), pool, NONE_OFF, 0);
      if (r === null) return false;
      out.push(r);
      return pays(set(onLow, offLow));
    }
    for (let k = from; k <= keep.length - more; k++) {
      if (alike[k]! >= from) continue;
      const u = units + unitsOf(keep[k]!);
      if (u > spare) continue;
      chosen.push(k);
      const end = sets(k + 1, more - 1, u);
      chosen.pop();
      if (end) return true;
    }
    return false;
  };
  for (let n = 1; n <= cap; n++) if (sets(0, n, 0)) break;
  return out;
}

/** THE LAST STEP OF A CHECK, only its verdict (nothing reads the taps after it): is there a set of whole untapped sources, `reserve`, with units (and the off-board ones) enough for the hold-up, such that the payment still pays from the rest and the pool? That is exactly when `commitStep` returns a result: its plain choice, when it leaves the hold-up, is one such set (the sources it leaves untapped), and every other result it returns is one by construction; and when none exists it returns null. So the same sets are tried (the two fixed orders, then every inclusion-minimal set) with `canPayNow` (one search each) in place of `commitTaps` (one search per source of the board). With a cost-set hold the same holds: `commitStep` returns non-null exactly when a T exists for which the payment pays (`reserveSearch`), and so does this. `commit-fuzz.test.ts` holds it equal to `commitStep`. */
export function lastStepPayable(pips: readonly PayPip[], board: readonly PaySource[], pool: readonly number[], hold: readonly PaySource[], holdMana: number | HoldCosts): boolean {
  if (!canPayNow(pips, board, pool)) return false;
  if (typeof holdMana !== "number" && holdMana.length > 0 && hold === board) {
    const both = paysAndKeeps(pips, board, pool, holdMana);
    if (both !== undefined && !pipsCheck.on) return both;
    if (both !== undefined) { const is = reserveSearch(holdMana, board, hold, sparePips(board, pool, pips), (ids) => canPayNow(pips, board.filter((x) => !ids.has(x.key)), pool) ? true : null) === true; if (is !== both) throw new Error(`commit: one count of a payment and its reserve says ${both} and the search ${is}`); return is; }
  }
  if (typeof holdMana !== "number") return holdMana.length === 0 || reserveSearch(holdMana, board, hold, sparePips(board, pool, pips), (ids) => canPayNow(pips, board.filter((x) => !ids.has(x.key)), pool) ? true : null) === true;
  if (holdMana <= 0) return true;
  const keep = hold.filter((x) => board.some((y) => y.key === x.key));
  let off = 0;
  for (const x of hold) if (!keep.includes(x)) off += unitsOf(x);
  if (off >= holdMana) return true;
  let all = off;
  for (const x of keep) all += unitsOf(x);
  if (all < holdMana) return false;
  const orders: ((a: PaySource, b: PaySource) => number)[] = [
    (a, b) => unitsOf(b) - unitsOf(a) || bits(a.colors) - bits(b.colors) || (a.key < b.key ? -1 : 1),
    (a, b) => bits(b.colors) - bits(a.colors) || unitsOf(b) - unitsOf(a) || (a.key < b.key ? -1 : 1),
  ];
  for (const order of orders) {
    const reserved = new Set<string>();
    let units = off;
    for (const x of keep.slice().sort(order)) { if (units >= holdMana) break; reserved.add(x.key); units += unitsOf(x); }
    if (units >= holdMana && canPayNow(pips, board.filter((x) => !reserved.has(x.key)), pool)) return true;
  }
  const sorted = keep.slice().sort((a, b) => a.colors - b.colors || a.mana - b.mana || (a.key < b.key ? -1 : 1));
  const chosen: PaySource[] = [];
  const dfs = (from: number, units: number): boolean => {
    if (units >= holdMana) { const ids = new Set(chosen.map((x) => x.key)); return canPayNow(pips, board.filter((x) => !ids.has(x.key)), pool); }
    for (let i = from; i < sorted.length; i++) {
      const x = sorted[i]!;
      if (i > from && sameSource(sorted[i - 1]!, x)) continue;
      chosen.push(x);
      const r = dfs(i + 1, units + unitsOf(x));
      chosen.pop();
      if (r) return true;
    }
    return false;
  };
  return dfs(0, off);
}

/** THE TAPS A STEP WAS COMMITTED WITH (H1, "held"): the keys it tapped, the pool it left, and what it was decided under (`hold` board and `costs` R_i). A step that carries them is replayed AS THEY WERE, never re-planned under the reserve or the hold board of a later check; the current reserve is judged only on the sources they leave. A step without them (every numeric-hold step) is re-planned by every check, as it always was. */
export interface StepTaps { tapped: readonly string[]; pool: readonly number[]; hold: readonly PaySource[]; costs: HoldCosts }
export type HeldStep = PoolStep & { taps?: StepTaps };
const tapsOf = (st: PoolStep): StepTaps | undefined => (st as HeldStep).taps;

/** A TAP STEP (the "activations run" unit, #1993): the {T} of an ability taps its OWN source, `key`, and pays nothing (CR 107.5: {T} means "tap this permanent", and one already tapped cannot be tapped again to pay). It goes on the turn BEFORE the step that pays the ability's mana, so that step finds the source tapped and the source never pays for its own ability; what a tapped source could have made is not made, and the pool stays as it was.
 *  It is no payment of the source's mana: a floating unit could pay that and leave the source untapped. `board` is the board as it stands; the source must be on it and untapped, else the turn is refused.
 *  THE SHAPE: a step with no pips whose `taps` name one key. No other step has both (`stampStep` of no pips taps nothing), so every reader asks for it only where a step has no pips and a payment does no more work than before. Its `pool` names nothing: the pool a turn's steps leave is the one of the last step WITH pips (`stateOf`, and the order search of `legacy.ts`); its `hold` and `costs` are never read. `poolPayable` does not see the tap, so its "no" is still a "no" (it is asked an easier turn), and a caller under `taps: "hindsight"` or `pay: "ledger"` would not see it at all.
 *  A source that makes no mana is on no board and needs no step: its `Permanent.tapped` is enough. */
export function tapStep(board: readonly PaySource[], key: string): HeldStep { return { board, pips: [], taps: { tapped: [key], pool: [], hold: NO_SOURCES, costs: [] } }; }
/** Can the tap of a tap step (`tapStep`) be made: is its source on the step's board, and untapped? */
const canTap = (st: PoolStep, key: string, tapped: ReadonlySet<string>): boolean => !tapped.has(key) && st.board.some((x) => x.key === key);

/** The state the turn's committed steps leave: the sources tapped and the pool (steps that carry no taps are skipped: the "held" ledger stamps every step). A step with no pips leaves the pool as it was: it paid nothing, and a tap step (`tapStep`) names no pool. */
function stateOf(steps: readonly PoolStep[]): { tapped: Set<string>; pool: number[] } {
  const tapped = new Set<string>();
  let pool: number[] = [];
  for (const st of steps) { const t = tapsOf(st); if (t === undefined) continue; for (const k of t.tapped) tapped.add(k); if (st.pips.length > 0) pool = t.pool.slice(); }
  return { tapped, pool };
}

/** THE MOST PIPS MORE STEPS CAN ASK FOR (#2023): a count, for a caller that wants to refuse a set of further payments without asking for them. CLAIM: let E be steps appended to `steps`, every board of E being sources of `board` (the board as it stands; L2: a scaling source read literally has units that follow the board, so the claim is asked only of a set none of whose permanents can raise one, as it is asked only of a set no gate counts, `legacy.ts trigOver`) and sources born later (keys on no board here, `b` units in all,
 *  each source counted at `unitsMax`), and let the hold be asked on the board `hold` given here, for `h` units (a numeric hold of h; a cost set whose every cost has at least h pips; 0 for none). If `committedPayable([...steps, ...E], hold)` is true, then (pips of E) + h <= `committedHeadroom(steps, board, hold) + b`.
 *  So more than that is a "no" from committed taps, whatever the order of E.
 *  PROOF, from `committedPayableFresh` (a yes of `committedPayable` is a yes of it). Let m be the last step of `steps` that has pips and carries taps (none: m = -1). A step with taps is applied as stamped: after step m the pool is exactly `taps.pool` and the tapped keys are those of the stamped steps up to m,
 *  with whatever the bare steps before m tapped added (more tapped keys only take sources away). Every later step with pips, bare ones of `steps` and all of E, is paid by `commitStep` or `lastStepPayable`: each pip takes ONE unit, from the pool or from a source of that step's board whose key is not tapped yet, and the key is tapped from then on,
 *  so a key is tapped at most once after m, at a step whose board lists it, and makes at most `unitsMax` of the source object that board lists (`commitTaps`; the reserve search rests on the same count, "a source's units are at most `unitsMax`"). A unit not spent stays in the pool or is lost (a phase change empties it: fewer units, never more).
 *  THE HOLD is kept, at the end, by whole sources of the hold board whose keys no step tapped (`lastStepPayable`, and the two closing checks of `committedPayableFresh`): h generic units counted at `unitsMax` of the hold board's objects, or a cost r of the set paid by them from an empty pool (`canPayNow`: one unit a pip, so at least |r| >= h units).
 *  A key is tapped by a payment or left for the hold, never both. Hence (pips of the bare steps after m) + (pips of E) + h <= |pool after m| + b + the sum, over the keys no stamped step tapped that are on a board of a bare step after m, on `board` or on `hold`, of the most units any of those objects makes.
 *  A TAP STEP (`tapStep`), wherever it stands, takes its key off the sum: in a turn that is paid no payment tapped that key before it, none does after it, and the hold does not keep it.
 *  The function returns that sum and the pool, less the bare steps' pips; the caller adds b and takes off h. It is a count only: colours and the order are not read, so it refuses less than the payer does and never more.
 *  `commit-fuzz.test.ts` holds the claim on 20,000 random turns and pins the cases a tighter-looking count would get wrong (the pool a stamped step left, mana born at a later step, a hold source that is on no step's board). */
export function committedHeadroom(steps: readonly PoolStep[], board: readonly PaySource[], hold: readonly PaySource[] = NO_SOURCES): number {
  let m = -1;
  for (let i = steps.length - 1; i >= 0; i--) if (steps[i]!.pips.length > 0 && tapsOf(steps[i]!) !== undefined) { m = i; break; }
  let room = m >= 0 ? tapsOf(steps[m]!)!.pool.length : 0;
  let tapped: Set<string> | null = null;
  for (let i = 0; i <= m; i++) {
    const t = tapsOf(steps[i]!);
    if (t === undefined || t.tapped.length === 0) continue;
    tapped ??= new Set<string>();
    for (const k of t.tapped) tapped.add(k);
  }
  // The boards to count beside `board`: those of the bare steps after m and the hold board, each once, and not `board` itself (the same array lists the same objects).
  let others: (readonly PaySource[])[] | null = null, listed: readonly PaySource[] | null = null;
  for (let i = m + 1; i < steps.length; i++) {
    const st = steps[i]!;
    if (st.pips.length === 0) { const t = tapsOf(st); if (t !== undefined && t.tapped.length > 0) { tapped ??= new Set<string>(); for (const k of t.tapped) tapped.add(k); } continue; }
    room -= st.pips.length;
    if (st.board === board || st.board === listed) continue;
    // SPEED (#1993): a board of the turn before lists mostly what `board` does, and is then counted with it.
    if (listsAll(board, st.board)) listed = st.board;
    else if (others === null || !others.includes(st.board)) (others ??= []).push(st.board);
  }
  if (hold !== board && hold.length > 0 && (others === null || !others.includes(hold))) (others ??= []).push(hold);
  // One board: a key names one source on a board, so each untapped source is counted once.
  // SPEED (#1993): by index, here and in `see`: the lists are walked for every cost asked, and an iterator each time is garbage.
  if (others === null) { for (let i = 0; i < board.length; i++) { const x = board[i]!; if (tapped === null || !tapped.has(x.key)) room += unitsOf(x); } return room; }
  const most = new Map<string, number>();
  const see = (b: readonly PaySource[]): void => { for (let i = 0; i < b.length; i++) { const x = b[i]!; if (tapped !== null && tapped.has(x.key)) continue; const u = unitsOf(x); if ((most.get(x.key) ?? 0) < u) most.set(x.key, u); } };
  see(board);
  for (const b of others) see(b);
  for (const u of most.values()) room += u;
  return room;
}
const NO_SOURCES: readonly PaySource[] = [];
/** Is every source of `part` on `board`, in the same order and with no fewer units there? The most of each is then the one of `board`. A "no" says only that it was not seen so. */
function listsAll(board: readonly PaySource[], part: readonly PaySource[]): boolean {
  if (part.length > board.length) return false;
  for (let k = 0, at = 0; k < part.length; k++, at++) {
    while (at < board.length && board[at]!.key !== part[k]!.key) at++;
    if (at === board.length || unitsOf(part[k]!) > unitsOf(board[at]!)) return false;
  }
  return true;
}

/** THE UNITS OF THAT COUNT (`committedHeadroom`, with its proof), EACH WITH WHAT IT CAN BE (#2120), for a caller that counts by colour: the pool after the last stamped step, and every source no stamped step tapped that is on one of `boards`, on the board of a bare step after it or on `hold`, at the most units and with every colour any of those lists it with. `owed`: the pips of the bare steps, which take a unit each before any more do. */
export function committedUnits(steps: readonly PoolStep[], boards: readonly (readonly PaySource[])[], hold: readonly PaySource[] = NO_SOURCES): { units: { colors: number; n: number }[]; owed: PayPip[] } {
  let m = -1;
  for (let i = steps.length - 1; i >= 0; i--) if (steps[i]!.pips.length > 0 && tapsOf(steps[i]!) !== undefined) { m = i; break; }
  const units = m >= 0 ? tapsOf(steps[m]!)!.pool.map((colors) => ({ colors, n: 1 })) : [], owed: PayPip[] = [], tapped = new Set<string>(), seen = new Set<readonly PaySource[]>([...boards, hold]);
  for (let i = 0; i < steps.length; i++) {
    const st = steps[i]!;
    if (i <= m || st.pips.length === 0) { for (const k of tapsOf(st)?.tapped ?? []) tapped.add(k); continue; }
    owed.push(...st.pips); seen.add(st.board);
  }
  const most = new Map<string, { colors: number; n: number }>();
  for (const b of seen) for (const x of b) {
    if (tapped.has(x.key)) continue;
    const was = most.get(x.key), n = unitsOf(x), colors = coloursOf(x);
    if (was === undefined) most.set(x.key, { colors, n }); else { was.colors |= colors; if (n > was.n) was.n = n; }
  }
  units.push(...most.values());
  return { units, owed };
}
/** The sources the turn's stamped steps tapped and the pool they leave (`stateOf`). */
export function tapsAfter(steps: readonly PoolStep[]): { tapped: string[]; pool: number[] } { const { tapped, pool } = stateOf(steps); return { tapped: [...tapped], pool }; }

/** SPEED (#1993): IS `committedHeadroom(steps, board)` THE ANSWER ITSELF for one more payment of generic mana alone (phase 0), nothing kept back? CLAIM: where this says so and the turn's own `steps` are paid, n generic pips after them can be paid from `board` exactly when n <= the headroom. (More is a "no" always: the count's own proof.)
 *  PROOF. The count is the pool after the last stamped step, less the pips of the bare steps after it, and the most units of every source not tapped by then that is on `board` or on the board of one of those steps. A bare step taps sources of its board, each for all its units: `isEven` and the same units on `board` as there, so each tap moves as many units to the pool as the count has for it, and each pip takes one. So the count is the units of the pool and of the sources of `board` still untapped, for no source of a bare step's board is off `board`. A generic pip takes any unit, and a source tapped for generic mana may be tapped for its most.
 *  Not said, so the check is asked: a step of another phase (the pool is emptied between); a bare step before a stamped one (what it tapped is not counted off); a source gone, changed or uneven on a bare step's board. `commit-fuzz.test.ts` holds the claim on random turns; `legacy.ts askOne` asks the whole check beside it under `memoCheck`. */
export function headroomSure(steps: readonly PoolStep[], board: readonly PaySource[]): boolean {
  let bare = false, last: readonly PaySource[] | null = null;
  for (let i = 0; i < steps.length; i++) {
    const st = steps[i]!;
    if ((st.phase ?? 0) !== 0) return false;
    if (st.pips.length === 0) continue;
    if (tapsOf(st) !== undefined) { if (bare) return false; continue; }
    bare = true;
    if (st.board === last) continue;
    last = st.board;
    // A board is built in one order, and a source is one object while nothing about it changes, so it stands mostly at the place it had, or after it.
    for (let k = 0, at = 0; k < last.length; k++) {
      const x = last[k]!;
      if (!isEven(x)) return false;
      let j = at;
      while (j < board.length && board[j]!.key !== x.key) j++;
      if (j === board.length) { for (j = 0; j < at && board[j]!.key !== x.key; j++); if (j === at) return false; }
      if (board[j] !== x && (!isEven(board[j]!) || unitsOf(board[j]!) !== unitsOf(x))) return false;
      at = j + 1;
    }
  }
  return true;
}

/** COMMIT A PAYMENT: the step paying `pips` from `board` after `steps`, decided under the reserve `costs` on `hold` (the hold board as it stands), carrying the taps it makes. The same choice `committedPayable` would make for it as the last step. A payment the reserve refuses (it was asked and found payable, so this does not happen) is left without taps. */
export function stampStep(steps: readonly PoolStep[], board: readonly PaySource[], pips: readonly PayPip[], hold: readonly PaySource[], costs: HoldCosts): HeldStep {
  const { tapped, pool } = stateOf(steps);
  const r = commitStep(pips, tapped.size === 0 ? board : board.filter((x) => !tapped.has(x.key)), pool, tapped.size === 0 ? hold : hold.filter((x) => !tapped.has(x.key)), costs);
  return r === null ? { board, pips } : { board, pips, taps: { tapped: r.tapped, pool: r.pool, hold, costs } };
}

/** THE VERDICT ON THE LAST STEP OF A CHECK, asked apart (#2027): `steps` all carry their taps (or have no pips), and a step paying `pips` from `board` comes after them, the last of the check, under the hold `costs` on `hold`. True exactly when `committedPayableFresh([...steps, { board, pips }], hold)` is, given the steps before pay: that check applies the stamped steps as they are (the state `stateOf` reads) and asks its last step of `lastStepPayable` on the sources left.
 *  The same verdict as `stampStep(...).taps !== undefined`, for less work (no taps are chosen); `commit-hold-fuzz.test.ts` holds the two, the whole check and the brute-force reference equal, with sources that make more on the hold board than on the step's among them. */
export function lastStepAfter(steps: readonly PoolStep[], board: readonly PaySource[], pips: readonly PayPip[], hold: readonly PaySource[], costs: HoldCosts): boolean {
  const { tapped, pool } = stateOf(steps);
  return lastStepPayable(pips, tapped.size === 0 ? board : board.filter((x) => !tapped.has(x.key)), pool, tapped.size === 0 ? hold : hold.filter((x) => !tapped.has(x.key)), costs.length > 0 ? costs : 0);
}

/** MEMO CHECK: replaying every stamped step under its own R_i, on the hold board it was decided on, from the state the steps before it left, reproduces the taps and the pool it carries. Returns the index of the first step that does not (or that has pips and no taps, or taps a source an earlier step tapped), or -1. */
export function replayStamped(steps: readonly PoolStep[]): number {
  const tapped = new Set<string>();
  let pool: number[] = [];
  for (let i = 0; i < steps.length; i++) {
    const st = steps[i]!, t = tapsOf(st);
    // A held step with pips and no taps is a step every later check would re-plan.
    if (t === undefined) { if (st.pips.length > 0) return i; continue; }
    if (st.pips.length === 0 && t.tapped.length > 0) { for (const k of t.tapped) { if (!canTap(st, k, tapped)) return i; tapped.add(k); } continue; }
    const r = commitStep(st.pips, st.board.filter((x) => !tapped.has(x.key)), pool, t.hold.filter((x) => !tapped.has(x.key)), t.costs);
    if (r === null || r.tapped.length !== t.tapped.length || r.tapped.some((k, j) => k !== t.tapped[j]) || r.pool.length !== t.pool.length || r.pool.some((c, j) => c !== t.pool[j])) return i;
    // A source is tapped once: the stored tap sets of two steps never overlap.
    for (const k of t.tapped) { if (tapped.has(k)) return i; tapped.add(k); }
    pool = t.pool.slice();
  }
  return -1;
}

/** THE TURN'S STATE AFTER ONE STEP, kept so the next check, which asks the same steps and one more, resumes from it instead of replaying the turn. A frame is valid for a step with the same `board`, `pips` and phase (a step's fields are never changed after it is made) and the same hold board and hold-up. */
interface Frame { board: readonly PaySource[]; pips: readonly PayPip[]; taps: StepTaps | undefined; phase: number; /** The phase the state is in after this step. */ tapped: ReadonlySet<string>; pool: readonly number[]; /** False: this step could not be paid, so no later step can be. */ ok: boolean }
let cache: { hb: readonly PaySource[]; hm: number; hc: HoldCosts | null; frames: Frame[] } | null = null;
/** Two cost sets are the same hold when they list the same costs in the same order (a cached frame depends on the costs' content, never their identity). */
const sameCosts = (a: HoldCosts | null, b: HoldCosts | null): boolean => {
  if (a === b) return true;
  if (a === null || b === null || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) { const p = a[i]!, q = b[i]!; if (p.length !== q.length) return false; for (let j = 0; j < p.length; j++) if (p[j] !== q[j]) return false; const pa = p.also, qa = q.also; if (pa !== qa) { if (pa === undefined || qa === undefined || pa.length !== qa.length) return false; for (let j = 0; j < pa.length; j++) if (pa[j] !== qa[j]) return false; } }
  return true;
};
const sameBoard = (a: readonly PaySource[], b: readonly PaySource[]): boolean => { if (a === b) return true; if (a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; };
/** Drop the cached turn (tests, and a caller that wants nothing retained). */
export function releaseCommitted(): void { cache = null; l0b = l0t = l0o = l1b = l1t = l1o = null; }
/** SPEED (#1993): WHAT A BOARD HAS LEFT ONCE THE TURN'S TAPS ARE TAKEN OFF, kept for the last question of each kind (`untapped0`: a step's board, `untapped1`: the hold board). A turn's checks ask the same last step again and again from the same frame (one cost after another on one state), and each made the same array anew.
 *  The key is the board and the tapped set by identity: a board is never changed once built, and a frame's set is only ever read (a tap copies it first), so the two say what the answer reads. With `pipsCheck` on (`memoCheck`) the array is made again at every hit and a difference throws. */
let l0b: readonly PaySource[] | null = null, l0t: ReadonlySet<string> | null = null, l0o: readonly PaySource[] | null = null;
let l1b: readonly PaySource[] | null = null, l1t: ReadonlySet<string> | null = null, l1o: readonly PaySource[] | null = null;
const restCheck = (board: readonly PaySource[], tapped: ReadonlySet<string>, kept: readonly PaySource[]): void => {
  const now = board.filter((x) => !tapped.has(x.key));
  if (now.length !== kept.length || now.some((x, i) => x !== kept[i])) throw new Error("commit: the kept rest of a board is stale: a board or a tapped set was written to after it was asked");
};
const untapped0 = (board: readonly PaySource[], tapped: ReadonlySet<string>): readonly PaySource[] => {
  if (l0b === board && l0t === tapped) { if (pipsCheck.on) restCheck(board, tapped, l0o!); return l0o!; }
  const out = board.filter((x) => !tapped.has(x.key));
  l0b = board; l0t = tapped; l0o = out;
  return out;
};
const untapped1 = (board: readonly PaySource[], tapped: ReadonlySet<string>): readonly PaySource[] => {
  if (l1b === board && l1t === tapped) { if (pipsCheck.on) restCheck(board, tapped, l1o!); return l1o!; }
  const out = board.filter((x) => !tapped.has(x.key));
  l1b = board; l1t = tapped; l1o = out;
  return out;
};

/** The place of the check's last question, or -1: a tap step after the last payment is still to be made, so that payment is not it (every payment chooses its taps). */
const lastPayment = (steps: readonly PoolStep[]): number => {
  for (let i = steps.length - 1; i >= 0; i--) { if (steps[i]!.pips.length > 0) return i; const t = tapsOf(steps[i]!); if (t !== undefined && t.tapped.length > 0) break; }
  return -1;
};
/** SPEED (#1993): ARE THE KEPT FRAMES OF THIS HOLD? With nothing to keep (no cost, no mana) no frame reads the hold board, so any board fits. */
const ofHold = (c: { hb: readonly PaySource[]; hm: number; hc: HoldCosts | null }, hb: readonly PaySource[], hm: number, hc: HoldCosts | null): boolean => c.hm === hm && sameCosts(c.hc, hc) && ((hc === null && hm <= 0) || sameBoard(c.hb, hb));
/** Is the frame the state after this very step? */
const isFrame = (f: Frame, st: PoolStep): boolean => f.board === st.board && f.pips === st.pips && f.taps === tapsOf(st) && f.phase === (st.phase ?? 0);

/** The turn's steps, without the hindsight pre-check (the prefix cache of `Frame`s applies). */
function committedPayableFresh(steps: readonly PoolStep[], hold: HoldSpec, keep = true): boolean {
  const hc: HoldCosts | null = "costs" in hold && hold.costs.length > 0 ? hold.costs : null;
  const hm = "costs" in hold ? 0 : hold.mana;
  const hv: number | HoldCosts = hc !== null ? hc : hm;
  const last = lastPayment(steps);
  let frames: Frame[] = [];
  let k = 0;
  const c = keep ? cache : null;
  if (c !== null && ofHold(c, hold.board, hm, hc)) {
    const f = c.frames;
    // The last payment, still to be chosen, is never read from a frame: it is asked as a last step (`lastStepPayable`), whatever was asked before.
    const m = Math.min(f.length, last >= 0 && tapsOf(steps[last]!) === undefined ? last : steps.length);
    while (k < m && isFrame(f[k]!, steps[k]!)) k++;
    // SPEED (#1993): the kept frames are cut to the shared prefix in place and built on: the cache is this call's from here on (every way out below writes `frames` back), and a probe (`keep` false) never comes here.
    if (f.length !== k) f.length = k;
    frames = f;
  }
  // No set is made for "nothing tapped": the set is only ever read, and copied before a key is added.
  let tapped: ReadonlySet<string> = k > 0 ? frames[k - 1]!.tapped : NONE_TAPPED;
  let pool: readonly number[] = k > 0 ? frames[k - 1]!.pool : [];
  // The phase the state is in: the first step's, until a step of another phase empties the pool.
  let phase = steps.length > 0 ? (steps[0]!.phase ?? 0) : 0;
  if (k > 0) phase = frames[k - 1]!.phase;
  if (k > 0 && !frames[k - 1]!.ok) { if (keep) cache = { hb: hold.board, hm, hc, frames }; return false; }
  let result = true, lastDone = false;
  for (let i = k; i < steps.length; i++) {
    const st = steps[i]!;
    const ph = st.phase ?? 0;
    if (ph !== phase) { pool = []; phase = ph; }
    if (st.pips.length === 0) {
      const tap = tapsOf(st);
      let ok = true;
      if (tap !== undefined && tap.tapped.length > 0) {
        const t = new Set(tapped);
        for (const key of tap.tapped) { if (canTap(st, key, t)) t.add(key); else ok = false; }
        tapped = t;
      }
      frames.push({ board: st.board, pips: st.pips, taps: tap, phase, tapped, pool, ok });
      if (!ok) { result = false; break; }
      continue;
    }
    const fixed = tapsOf(st);
    if (fixed !== undefined) {
      // A COMMITTED STEP keeps its taps (spec 2.7: tapped permanents are state, never re-planned): they and the pool it left are applied as they were, whatever the hold is now.
      if (fixed.tapped.length > 0) { const t = new Set(tapped); for (const key of fixed.tapped) t.add(key); tapped = t; }
      pool = fixed.pool;
      frames.push({ board: st.board, pips: st.pips, taps: fixed, phase, tapped, pool, ok: true });
      continue;
    }
    const board = tapped.size === 0 ? st.board : untapped0(st.board, tapped);
    // SPEED (#1993): the step's board is often the hold board itself (no floating mana), and then what is left of one is what is left of the other: one array, which `reserveSearch` reads as "every hold source is on the board".
    const left = tapped.size === 0 ? hold.board : st.board === hold.board ? board : untapped1(hold.board, tapped);
    if (i === last) { if (!lastStepPayable(st.pips, board, pool, left, hv)) result = false; lastDone = true; break; }
    const r = commitStep(st.pips, board, pool, left, hv);
    if (r === null) { frames.push({ board: st.board, pips: st.pips, taps: tapsOf(st), phase, tapped, pool, ok: false }); result = false; break; }
    if (r.tapped.length > 0) { const t = new Set(tapped); for (const key of r.tapped) t.add(key); tapped = t; }
    pool = r.pool;
    frames.push({ board: st.board, pips: st.pips, taps: tapsOf(st), phase, tapped, pool, ok: true });
  }
  if (keep) cache = { hb: hold.board, hm, hc, frames };
  if (!result) return false;
  // The hold-up after the last step is checked by `lastStepPayable` itself; with no step to pay, the hold-up is asked of the board as it stands.
  if (hc !== null && !lastDone) { const rest = hold.board.filter((x) => !tapped.has(x.key)); if (!hc.some((r) => canPayNow(r, rest) && (r.also === undefined || canPayNow(r.also, rest)))) return false; }
  if (hm > 0 && !lastDone) { let n = 0; for (const x of hold.board) if (!tapped.has(x.key)) n += unitsOf(x); if (n < hm) return false; }
  return true;
}

/** THE HINDSIGHT-NO FAST PATH. Claim: whenever committed taps pay a turn, `poolPayable` (hindsight, CR 106.4: any choice of taps with the pool, the hold-up kept as whole sources) pays it too, so a "no" from `poolPayable` is a "no" here, and it is cheap (about 2% of a game; the committed search is not).
 *  PROOF. Read a committed payment as an assignment and show it is one of the assignments `poolPayable` accepts, rule by rule (pay-pool.ts header): (1) each source is tapped at most once, at a step whose board holds it, and then makes what that board makes of it, a variant of `variantsOf`: committed taps are keyed by `key` and taken only from the step's own board, minus the keys tapped before; the variant is one `variantsFor` gives, the pool's own list.
 *  (2) A unit a tap makes pays one pip of that step or of a LATER step of the SAME phase, never an earlier step or another phase: committed spends the pool only at the steps after the tap, and empties it when a step's phase differs from the previous one (CR 500.5); with contiguous phases that is "later step of the same phase". (3) A unit pays one pip if it shares a colour with the pip, or the pip is generic: `fits` is the pool's own test (`(unit & pip) !== 0`, or "any"). (4) Each source is used one way: tapped, or kept; the hold-up is `hold.mana` generic pips paid by reserved sources, each making the MOST it can (`unitsMax` = the longest variant, the pool's `best`),
 *  a reserved source being on `hold.board`, untapped by every payment: committed checks, at every step and at the end, that the hold-up units of the hold sources it has NOT tapped (by key) number `hold.mana`, and a source it has not tapped is untapped at every payment. A hold source on no step's board (floating mana is off the hold board, the board is not off the hold) is free in both. Units of a reserve are not units of a tap (the hold pips are at step `nb`, which no tap reaches): committed counts them separately, and never spends one on a step. So the committed assignment, with the untapped hold sources as the reserve, is a matching the pool's search could return; the pool is exact, so it says yes.
 *  Where the pool might be STRICTER, and why it is not: a tap at a step with no pips (the pool allows it, committed does not make one: a restriction); a later tap dropped as dominated by an earlier one (only prunes assignments an equal one remains for); the reserve dropped when `hold.mana` is 0 (nothing to reserve); a source seen on several boards (read at the step it is tapped at, as committed does); `overCap` (a "no" given only when the units cannot number the pips, which committed also cannot).
 *  PRECONDITIONS the pool also relies on: a `key` names one source (the fork keys them by kind and index, never twice on a board) and the phases of a turn are contiguous (else `poolPayable` throws; the guard below leaves such a turn to the committed search alone). `commit-fuzz.test.ts` holds committed-yes => pool-yes on 20,000 random turns, and the digests of all 556 deck-arms under taps "committed" are those from before this path. */
const contiguous = (steps: readonly PoolStep[]): boolean => {
  let prev = steps.length > 0 ? (steps[0]!.phase ?? 0) : 0;
  for (let i = 1; i < steps.length; i++) {
    const ph = steps[i]!.phase ?? 0;
    if (ph === prev) continue;
    for (let j = 0; j < i; j++) if ((steps[j]!.phase ?? 0) === ph) return false;
    prev = ph;
  }
  return true;
};
/** The hold the hindsight pre-check is asked: a numeric hold as it is; a cost set as `min |r|` generic units. Committed taps that keep some r untapped keep at least |r| units makeable from whole sources, which is `min |r|` units, so a hindsight "no" on it is a "no" (the proof above, with the reserve being the untapped sources that pay r). */
const poolHold = (hold: HoldSpec): { board: readonly PaySource[]; mana: number } => {
  if (!("costs" in hold)) return hold;
  let m = Infinity;
  for (const r of hold.costs) if (r.length < m) m = r.length;
  return { board: hold.board, mana: m === Infinity ? 0 : m };
};

/** SPEED (#1993): IS THE CHECK ONE QUESTION ABOUT THE LAST STEP? Every step before it keeps its taps (stamped, or a tap step: applied as they were, nothing is searched) and the last is a payment still to be chosen, or one that keeps its taps too (the reserve asked after the turn's steps, `reserveNow`): then the committed check is the replay and `lastStepPayable` alone, which costs less than the hindsight pre-check would spare.
 *  The pre-check only ever gives a "no" the committed check gives too (the proof above), so leaving it out changes no verdict. A turn of one payment is the common case (`payableAtOpen` asks every card of the hand alone).
 *  WITH A CHECK ON (`pipsCheck`, which `memoCheck` turns on, or the pool checker's own `stableCheck` and `hallCheck`) the pre-check is asked all the same (`lastChecked`), so those checks see every question they saw, and a "no" from it where the committed check says yes throws. */
const lastOnly = (steps: readonly PoolStep[]): boolean => {
  const n = steps.length - 1;
  if (n < 0) return false;
  for (let i = 0; i < n; i++) if (tapsOf(steps[i]!) === undefined && steps[i]!.pips.length > 0) return false;
  return true;
};
/** SPEED (#1993): THE SAME WHERE THE STEPS BEFORE THE LAST ARE BARE (the arm that keeps nothing back stamps none) and the kept frames hold the state after them, all but the newest at most (the payment just made was the last question when it was asked, and leaves no frame): one or two payments are chosen, so the pre-check spares nothing. Not with a bare payment before a stamped one, where the pool refuses turns the search accepts (`committedPayableCounted`). */
const resumesAtLast = (steps: readonly PoolStep[], hold: HoldSpec): boolean => {
  const c = cache, n = steps.length - 1;
  if (n < 0 || c === null || c.frames.length < n - 1 || lastPayment(steps) !== n || tapsOf(steps[n]!) !== undefined) return false;
  let bare = false;
  for (let i = 0; i < n; i++) {
    const st = steps[i]!;
    if (i < c.frames.length && !isFrame(c.frames[i]!, st)) return false;
    if (st.pips.length > 0) { if (tapsOf(st) === undefined) bare = true; else if (bare) return false; }
  }
  return ofHold(c, hold.board, "costs" in hold ? 0 : hold.mana, "costs" in hold && hold.costs.length > 0 ? hold.costs : null);
};

/** The committed check from the kept frames. WITH A CHECK ON it is asked again with no frame read, and a difference throws: a frame used for a turn, or a hold, it is not of. */
const fromFrames = (steps: readonly PoolStep[], hold: HoldSpec): boolean => {
  const v = committedPayableFresh(steps, hold);
  if (checksOn() && committedPayableFresh(steps, hold, false) !== v) throw new Error(`commit: the kept frames say ${v} of a turn of ${steps.length} step(s) and the steps from the start say ${!v}`);
  return v;
};
const lastChecked = (steps: readonly PoolStep[], hold: HoldSpec, keep: boolean, counted: boolean): boolean => {
  const pre = !contiguous(steps) || (counted ? poolCounted(steps, poolHold(hold)) !== false : poolPayable(steps, poolHold(hold)));
  const v = keep ? fromFrames(steps, hold) : committedPayableFresh(steps, hold, false);
  if (v && !pre) throw new Error(`commit: the hindsight pre-check refuses a turn of ${steps.length} step(s) whose last payment the committed check makes`);
  return v;
};
const checksOn = (): boolean => pipsCheck.on || stableCheck.on || hallCheck.on;

/** Does a bare step with pips stand before a stamped payment? (A tap step, `tapStep`, is none: the pool does not see it, and its "no" is still one.) */
const bareFirst = (steps: readonly PoolStep[]): boolean => { let bare = false; for (const st of steps) if (st.pips.length > 0) { if (tapsOf(st) === undefined) bare = true; else if (bare) return true; } return false; };
/** THE HINDSIGHT PRE-CHECK, where it costs little (#1993). A turn of more pips than the fast answers hold (thirty-one) is asked of the pool's own search, which tries the taps of every source that makes another number of units on another board: half a second for one question of a hand of forty. There the pre-check is left out, and the committed search behind it gives the "no" (the proof above). Not where a bare step stands before a stamped one: the pool refuses turns there which the search accepts (`committedPayableCounted`).
 *  CEILING: such a turn, of more than thirty-one pips, is refused unasked. It holds a step nothing was tapped for (0 of 40,793 steps of twenty-four decks of the 277, 200 games each, and 1 of 22,852 of a made list of Elves), and what more it could pay is not proven. */
const poolRefuses = (steps: readonly PoolStep[], hold: HoldSpec): boolean => {
  if (!contiguous(steps)) return false;
  const h = poolHold(hold), v = poolPayableFast(steps, h);
  return v === undefined ? bareFirst(steps) : !v;
};

/** Can the turn's `steps` be paid by committed taps in order, with `hold.mana` kept? A function of its arguments alone: the cache only skips work (a frame is used only for the same step fields, hold board and hold-up), and the LAST step is only asked whether it can be paid with the hold-up kept (`lastStepPayable`), since nothing reads the taps after it. */
export function committedPayable(steps: readonly PoolStep[], hold: HoldSpec): boolean {
  if (lastOnly(steps) || resumesAtLast(steps, hold)) return checksOn() ? lastChecked(steps, hold, true, false) : fromFrames(steps, hold);
  if (poolRefuses(steps, hold)) return false;
  return fromFrames(steps, hold);
}

/** `committedPayable` WITH THE HINDSIGHT PRE-CHECK ASKED ONLY WHERE IT IS COUNTED (#2027): the same verdict. The pre-check answers a "no" the committed search gives too (the proof above), so asking it of fewer turns changes no answer; `poolCounted` is the pool's own answer where counting gives it and nothing where only the matching would.
 *  For a deck that reads a scaling tap literally (`legacy.ts`): its sources make different units on the boards of one turn, which the counting checks do not hold, and the matching then cost more than the search it spared. A turn outside that shape (a bare step with pips before a stamped one) is handed to `committedPayable` itself. `commit-hold-fuzz.test.ts` holds the two equal on random turns of both shapes. */
export function committedPayableCounted(steps: readonly PoolStep[], hold: HoldSpec): boolean {
  // The equality is for a turn whose stamped steps come first (each stamped on the steps before it). A bare step with pips BEFORE a stamped one (a held-arm step whose stamp found no taps) is outside it: there the pool refuses turns the search accepts, so the whole check is asked.
  let bare = false;
  for (let i = 0; i < steps.length; i++) {
    const st = steps[i]!;
    if (tapsOf(st) !== undefined) { if (bare) return committedPayable(steps, hold); }
    else if (st.pips.length > 0) bare = true;
  }
  if (lastOnly(steps) || resumesAtLast(steps, hold)) return checksOn() ? lastChecked(steps, hold, true, true) : fromFrames(steps, hold);
  if (contiguous(steps) && poolCounted(steps, poolHold(hold)) === false) return false;
  return fromFrames(steps, hold);
}

/** `committedPayable` that leaves the cached turn as it was: for a side question about the same turn (is this cost payable together with the steps?) that would otherwise throw away the frames the turn's own checks are resumed from. Same verdict. */
export function committedProbe(steps: readonly PoolStep[], hold: HoldSpec): boolean {
  if (lastOnly(steps)) return checksOn() ? lastChecked(steps, hold, false, false) : committedPayableFresh(steps, hold, false);
  if (poolRefuses(steps, hold)) return false;
  return committedPayableFresh(steps, hold, false);
}
