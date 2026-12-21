/** TEST SUPPORT ONLY: the committed-taps procedure exactly as it stood at f81f08c8 (`pay.ts` commitTaps with its search, `commit.ts` commitStep and committedPayable), before the verdict-identical speed changes (witness skipping in the removal loop, Hall pre-check over unions of pips only, per-source unit cache, prefix cache, last step by canPayNow). `commit-fuzz.test.ts` holds the optimised `committedPayable` equal to `referenceCommittedPayable` on random boards and step sequences. Not imported by any product code.
 *  A TAP STEP (an ability's {T}, `tapStep`, #1993) was added since, read by its own words: the source it names is on the step's board and untapped, or the turn fails; then it is tapped and the pool is as it was. */
import { variantsOf, type PaySource } from "../pay-ledger.js";
import type { PoolStep } from "../pay-pool.js";

type PayPip = number | "any";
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

const NO_POOL: readonly number[] = [];

/** The units of every source in `taps` in the pool, one variant each (the first that lets the cost be paid), and the cost paid from them alone. */
function planWith(taps: readonly number[], i: number, base: number[], board: readonly PaySource[]): boolean {
  if (i === taps.length) { gAvail = base.slice(); return rec(0); }
  for (const v of variantsFor(board[taps[i]!]!)) if (planWith(taps, i + 1, base.concat(v), board)) return true;
  return false;
}

/** The taps that pay `pips`, least flexible first, and the pool left; `null` when `canPayNow` is false. */
export function referenceCommitTaps(pips: readonly PayPip[], board: readonly PaySource[], pool: readonly number[] = NO_POOL): Committed | null {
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


const bits = (m: number): number => { let n = 0; for (; m !== 0; m &= m - 1) n++; return n; };
/** The most units one tap of `x` can make. */
const unitsOf = (x: PaySource): number => { let m = 0; for (const v of variantsOf(x)) if (v.length > m) m = v.length; return m; };

const sameSource = (a: PaySource, b: PaySource): boolean => {
  if (a.mana !== b.mana || a.colors !== b.colors) return false;
  const p = a.bonus ?? [], q = b.bonus ?? [];
  return p.length === q.length && p.every((x, i) => x.colors === q[i]!.colors && x.ifColourless === q[i]!.ifColourless);
};

interface CommitResult { /** Keys of the sources tapped by this payment. */ tapped: string[]; /** The pool after it. */ pool: number[] }

/** Pay `pips` from `board` (the untapped sources) and `pool`, keeping `holdMana` units makeable from the untapped sources of `hold` (`board` and `hold` share keys). */
function refCommitStep(pips: readonly PayPip[], board: readonly PaySource[], pool: readonly number[], hold: readonly PaySource[], holdMana: number): CommitResult | null {
  const take = (b: readonly PaySource[]): { tapped: string[]; pool: number[] } | null => {
    const c = referenceCommitTaps(pips, b, pool);
    return c === null ? null : { tapped: c.taps.map((i) => b[i]!.key), pool: c.pool };
  };
  const plain = take(board);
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

/** The tap of a step with no pips, if it makes one: false when the source is not on its board or is tapped already. */
export function referenceTap(st: PoolStep & { taps?: { tapped: readonly string[] } }, tapped: Set<string>): boolean {
  for (const k of st.taps?.tapped ?? []) {
    if (tapped.has(k) || !st.board.some((x) => x.key === k)) return false;
    tapped.add(k);
  }
  return true;
}

/** Can the turn's `steps` be paid by committed taps in order, with `hold.mana` kept? */
export function referenceCommittedPayable(steps: readonly PoolStep[], hold: { board: readonly PaySource[]; mana: number }): boolean {
  const tapped = new Set<string>();
  let pool: number[] = [];
  let phase = steps.length > 0 ? (steps[0]!.phase ?? 0) : 0;
  for (const st of steps) {
    const ph = st.phase ?? 0;
    if (ph !== phase) { pool = []; phase = ph; }
    if (st.pips.length === 0) { if (!referenceTap(st, tapped)) return false; continue; }
    const board = st.board.filter((x) => !tapped.has(x.key));
    const r = refCommitStep(st.pips, board, pool, hold.board.filter((x) => !tapped.has(x.key)), hold.mana);
    if (r === null) return false;
    for (const k of r.tapped) tapped.add(k);
    pool = r.pool;
  }
  if (hold.mana > 0) { let n = 0; for (const x of hold.board) if (!tapped.has(x.key)) n += unitsOf(x); if (n < hold.mana) return false; }
  return true;
}
