/** COMMITTED TAPS (spec 2.7, E4b; NOT WIRED into `legacy.ts` yet: a later task reads it behind `LegacyOptions.taps`). Two questions the engine asks at every priority, over the board of UNTAPPED sources and the mana pool (CR 106.4):
 *  - `canPayNow(pips, board, pool)`: can these sources, tapped now, plus the pool, pay this cost? EXACT, not a greedy: a source's tap adds its WHOLE output to the pool (CR 605.3b: mana abilities resolve at once), so the answer is a choice of which sources to tap and which colour each unit is, and the units must cover the pips (one unit pays one pip;
 *    a pip is a colour set, `"any"` is generic; a unit of no colour pays generic only).
 *  - `commitTaps(pips, board, pool)`: the sources to tap, LEAST FLEXIBLE FIRST (a source with fewer colours is tapped before one with more, so the flexible ones stay untapped for what comes next), and the pool left over. It never fails when `canPayNow` says yes: it is built on the same exact search.
 *  Units, variants and bonuses are read as the ledger reads them (`variantsOf`, `pay-ledger.ts`): a tap bonus adds a unit per tap, a conditional one only when the tap made {C}. Neither input is mutated.
 *  THE ORDER, and why it is least-flexible-first: sources are tried for removal from the tap set most flexible first (colour count; among equals the one making fewer units, then the later one on the board, so ties tap the earlier source and the one making more); a source stays only if the cost cannot be paid without it, given every narrower source still on offer. So no tapped source has an untapped, strictly narrower one that could take its place (swapping it in would leave a cost unpayable at the moment the wider one was tested, and the set only shrinks after).
 *  SPEED: the search keeps its state in module variables (one thread, no re-entry), allocates nothing per node, dedupes identical sources and identical units at a node, and is cut by a count bound. The per-call allocations are the result and one small copy of the pips and the pool. */
import { variantsOf, type PaySource } from "../pay-ledger.js";

export type PayPip = number | "any";
export interface Committed { /** Indices into `board` of the sources to tap. */ taps: number[]; /** The pool after the payment: the units the taps added and the pool had, less the ones that paid. */ pool: number[] }

const ANY = -1;
const bitsOf = (m: number): number => { let n = 0; for (; m !== 0; m &= m - 1) n++; return n; };

// The ways one tap comes out, per source object (a board is built once a turn and its sources are asked many times).
const variantCache = new WeakMap<PaySource, number[][]>();
// A unit's spending order: the narrowest first (fewest colours, then the mask), so a generic pip takes the narrowest unit that fits and what is left over is the widest.
const keyOf = (u: number): number => bitsOf(u) * 64 + u;
const variantsFor = (s: PaySource): number[][] => { let v = variantCache.get(s); if (v === undefined) { v = variantsOf(s); for (const x of v) x.sort((a, b) => keyOf(a) - keyOf(b)); variantCache.set(s, v); } return v; };
const unitsMax = (s: PaySource): number => { let m = 0; for (const v of variantsFor(s)) if (v.length > m) m = v.length; return m; };

function same(a: PaySource, b: PaySource): boolean {
  if (a === b) return true;
  if (a.mana !== b.mana || a.colors !== b.colors) return false;
  const p = a.bonus, q = b.bonus;
  const n = p === undefined ? 0 : p.length;
  if (n !== (q === undefined ? 0 : q.length)) return false;
  for (let i = 0; i < n; i++) if (p![i]!.colors !== q![i]!.colors || p![i]!.ifColourless !== q![i]!.ifColourless) return false;
  return true;
}

// THE SEARCH'S STATE.
let gPips: number[] = [];
let gBoard: readonly PaySource[] = [];
let gOn: Uint8Array = new Uint8Array(0);
let gTapped: Uint8Array = new Uint8Array(0);
let gAvail: number[] = [];
let gMore = 0;

/** Drop the references the search keeps between calls, so a finished call retains neither the board nor the pool. */
function release(): void { gBoard = NO_BOARD; gOn = NO_BYTES; gTapped = NO_BYTES; gAvail = []; gPips = []; gMore = 0; }
const NO_BOARD: readonly PaySource[] = [];
const NO_BYTES = new Uint8Array(0);

const fits = (pip: number, unit: number): boolean => pip === ANY || (unit & pip) !== 0;

function removeAt(a: number[], i: number): number { const u = a[i]!; const last = a.length - 1; a[i] = a[last]!; a.pop(); return u; }
function putBack(a: number[], i: number, u: number): void { if (i === a.length) a.push(u); else { a.push(a[i]!); a[i] = u; } }

function rec(k: number): boolean {
  const n = gPips.length;
  if (k === n) return true;
  if (n - k > gAvail.length + gMore) return false;
  const pip = gPips[k]!;
  // A unit already in the pool or made by a source already tapped, the narrowest that fits first (so the leftover is the widest), one try per distinct unit.
  let prev = -1;
  for (;;) {
    let at = -1, best = 1 << 30;
    for (let i = 0; i < gAvail.length; i++) {
      const u = gAvail[i]!;
      if (!fits(pip, u)) continue;
      const key = keyOf(u);
      if (key > prev && key < best) { best = key; at = i; }
    }
    if (at < 0) break;
    prev = best;
    const u = removeAt(gAvail, at);
    if (rec(k + 1)) return true;
    putBack(gAvail, at, u);
  }
  // A source tapped now: its whole output joins the pool, one of its units pays this pip.
  for (let s = 0; s < gBoard.length; s++) {
    if (gOn[s] !== 1 || gTapped[s] === 1) continue;
    let dup = false;
    for (let t = 0; t < s; t++) if (gOn[t] === 1 && gTapped[t] === 0 && same(gBoard[t]!, gBoard[s]!)) { dup = true; break; }
    if (dup) continue;
    const src = gBoard[s]!;
    const max = unitsMax(src);
    for (const v of variantsFor(src)) {
      for (let q = 0; q < v.length; q++) {
        const u = v[q]!;
        if (!fits(pip, u)) continue;
        let dupU = false;
        for (let r = 0; r < q; r++) if (v[r] === u) { dupU = true; break; }
        if (dupU) continue;
        gTapped[s] = 1; gMore -= max;
        const was = gAvail.length;
        for (let r = 0; r < v.length; r++) if (r !== q) gAvail.push(v[r]!);
        if (rec(k + 1)) return true;
        gAvail.length = was;
        gTapped[s] = 0; gMore += max;
      }
    }
  }
  return false;
}

/** Sort the pips narrowest first (the fewest colours are the hardest to place), generic last. */
function setPips(pips: readonly PayPip[]): void {
  gPips = pips.map((p) => (p === "any" ? ANY : p));
  gPips.sort((a, b) => (a === ANY ? 1 : b === ANY ? -1 : bitsOf(a) - bitsOf(b)));
}

/** NECESSARY conditions, cheap, each a reason the search could never succeed (never a cap: a case that passes them is searched to the end). Units in all: the pool plus every enabled source's largest output must cover the pips. Hall's condition over the colours: for every set S of colours, the pips whose colour set lies inside S can only be paid by units that share a colour with S, and a source can make at most
 *  its largest output of them. */
function coverable(board: readonly PaySource[], on: Uint8Array, pool: readonly number[]): boolean {
  const n = gPips.length;
  let units = pool.length;
  for (let s = 0; s < board.length; s++) if (on[s] === 1) units += unitsMax(board[s]!);
  if (units < n) return false;
  let coloured = 0;
  for (let i = 0; i < n; i++) if (gPips[i] !== ANY) coloured++;
  if (coloured === 0) return true;
  for (let S = 1; S < 64; S++) {
    let need = 0;
    for (let i = 0; i < n; i++) { const m = gPips[i]!; if (m !== ANY && (m & ~S) === 0) need++; }
    if (need === 0) continue;
    let have = 0;
    for (let i = 0; i < pool.length; i++) if ((pool[i]! & S) !== 0) have++;
    for (let s = 0; s < board.length && have < need; s++) {
      if (on[s] === 0) continue;
      const src = board[s]!;
      let colours = src.colors;
      if (src.bonus !== undefined) for (const b of src.bonus) colours |= b.colors;
      if ((colours & S) !== 0) have += unitsMax(src);
    }
    if (have < need) return false;
  }
  return true;
}

function search(board: readonly PaySource[], on: Uint8Array, pool: readonly number[]): boolean {
  if (!coverable(board, on, pool)) return false;
  gBoard = board; gOn = on;
  gTapped = new Uint8Array(board.length);
  gAvail = pool.slice();
  gMore = 0;
  for (let s = 0; s < board.length; s++) if (on[s] === 1) gMore += unitsMax(board[s]!);
  return rec(0);
}

/** Can the sources of `board` (all untapped), tapped now, plus `pool` (one colour set per unit) pay `pips`? */
export function canPayNow(pips: readonly PayPip[], board: readonly PaySource[], pool: readonly number[] = NO_POOL): boolean {
  if (pips.length === 0) return true;
  setPips(pips);
  const on = new Uint8Array(board.length).fill(1);
  const ok = search(board, on, pool);
  release();
  return ok;
}
const NO_POOL: readonly number[] = [];

/** The units of every source in `taps` in the pool, one variant each (the first that lets the cost be paid), and the cost paid from them alone. */
function planWith(taps: readonly number[], i: number, base: number[], board: readonly PaySource[]): boolean {
  if (i === taps.length) { gAvail = base.slice(); return rec(0); }
  for (const v of variantsFor(board[taps[i]!]!)) if (planWith(taps, i + 1, base.concat(v), board)) return true;
  return false;
}

/** The taps that pay `pips`, least flexible first, and the pool left; `null` when `canPayNow` is false. */
export function commitTaps(pips: readonly PayPip[], board: readonly PaySource[], pool: readonly number[] = NO_POOL): Committed | null {
  setPips(pips);
  const on = new Uint8Array(board.length).fill(1);
  if (pips.length === 0) return { taps: [], pool: pool.slice() };
  if (!search(board, on, pool)) { release(); return null; }
  // Most flexible first: a source is dropped if the cost is still payable without it; what stays is needed.
  const order: number[] = [];
  for (let s = 0; s < board.length; s++) order.push(s);
  // Ties among equally flexible sources: the one with fewer units is dropped first (the one making more is kept to be tapped), then the later one on the board (the earlier is tapped).
  order.sort((a, b) => bitsOf(board[b]!.colors) - bitsOf(board[a]!.colors) || unitsMax(board[a]!) - unitsMax(board[b]!) || b - a);
  for (const s of order) {
    on[s] = 0;
    if (!search(board, on, pool)) on[s] = 1;
  }
  // The kept set is exactly what the cost needs, so every kept source is tapped. The plan is made with ALL their units already in the pool (not tapped as the search meets a need), so a generic pip spends the narrowest unit of everything made and the widest are left.
  const taps: number[] = [];
  for (let s = 0; s < board.length; s++) if (on[s] === 1) taps.push(s);
  gBoard = board; gOn = NO_BYTES; gTapped = NO_BYTES; gMore = 0;
  if (!planWith(taps, 0, pool.slice(), board)) throw new Error("pay: a tap set found payable has no plan");
  // The widest units are left, in the order they would be spent (narrowest first): one canonical leftover whatever the order of the inputs.
  const left = gAvail.slice().sort((a, b) => keyOf(a) - keyOf(b));
  release();
  return { taps, pool: left };
}
