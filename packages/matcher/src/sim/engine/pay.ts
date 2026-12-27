/** COMMITTED TAPS (spec 2.7, E4b; NOT WIRED into `legacy.ts` yet: a later task reads it behind `LegacyOptions.taps`). Two questions the engine asks at every priority, over the board of UNTAPPED sources and the mana pool (CR 106.4):
 *  - `canPayNow(pips, board, pool)`: can these sources, tapped now, plus the pool, pay this cost? EXACT, not a greedy: a source's tap adds its WHOLE output to the pool (CR 605.3b: mana abilities resolve at once), so the answer is a choice of which sources to tap and which colour each unit is, and the units must cover the pips (one unit pays one pip;
 *    a pip is a colour set, `"any"` is generic; a unit of no colour pays generic only).
 *  - `commitTaps(pips, board, pool)`: the sources to tap, LEAST FLEXIBLE FIRST (a source with fewer colours is tapped before one with more, so the flexible ones stay untapped for what comes next), and the pool left over. It never fails when `canPayNow` says yes: it is built on the same exact search.
 *  Units, variants and bonuses are read as the ledger reads them (`variantsOf`, `pay-ledger.ts`): a tap bonus adds a unit per tap, a conditional one only when the tap made {C}. Neither input is mutated.
 *  THE ORDER, and why it is least-flexible-first: sources are tried for removal from the tap set most flexible first (colour count; among equals the one making fewer units, then the later one on the board, so ties tap the earlier source and the one making more); a source stays only if the cost cannot be paid without it, given every narrower source still on offer. So no tapped source has an untapped, strictly narrower one that could take its place (swapping it in would leave a cost unpayable at the moment the wider one was tested, and the set only shrinks after).
 *  SPEED: the search keeps its state in module variables (one thread, no re-entry), allocates nothing per node, dedupes identical sources and identical units at a node, and is cut by a count bound. The per-call allocations are the result and one small copy of the pips and the pool. */
import { variantsOf, type PaySource } from "../pay-ledger.js";
import { keptSupply, type BoardSupply } from "../pay-pool-fast.js";

export type PayPip = number | "any";
export interface Committed { /** Indices into `board` of the sources to tap. */ taps: number[]; /** The pool after the payment: the units the taps added and the pool had, less the ones that paid. */ pool: number[] }

const ANY = -1;
const bitsOf = (m: number): number => { let n = 0; for (; m !== 0; m &= m - 1) n++; return n; };

// The ways one tap comes out, per source object (a board is built once a turn and its sources are asked many times).
const variantCache = new WeakMap<PaySource, number[][]>();
// A unit's spending order: the narrowest first (fewest colours, then the mask), so a generic pip takes the narrowest unit that fits and what is left over is the widest.
const keyOf = (u: number): number => bitsOf(u) * 64 + u;
const maxCache = new WeakMap<PaySource, number>();
const compute = (s: PaySource): number[][] => { const v = variantsOf(s); for (const x of v) x.sort((a, b) => keyOf(a) - keyOf(b)); let m = 0; for (const x of v) if (x.length > m) m = x.length; maxCache.set(s, m); return v; };
// A source with no bonus comes out as `variantsOf` makes it from its mana and colours alone, so it is cached by those two numbers (a board is rebuilt every turn, so a per-object cache misses on every new board; this one is hit for the life of the process). The arrays are shared and never written to by a reader.
const plainVariants: (number[][] | undefined)[] = [], plainMax: number[] = [];
const plainIndex = (s: PaySource): number => (s.bonus === undefined && (s.mana & 255) === s.mana && (s.colors & 63) === s.colors ? s.mana * 64 + s.colors : -1);
// A source WITH a bonus (a tap bonus: Nissa, Forsaken Monument; one to three entries) is cached by its content too, as one number: the length, the mana and colours, then each entry's colours and condition. A longer list keeps the per-object cache.
const bonusEntries = new Map<number, { v: number[][]; m: number }>();
const bonusKey = (s: PaySource): number => {
  const bonus = s.bonus!;
  const n = bonus.length;
  if (n > 3 || (s.mana & 255) !== s.mana || (s.colors & 63) !== s.colors) return -1;
  let k = n * 16384 + s.mana * 64 + s.colors;
  for (let i = 0; i < n; i++) { const b = bonus[i]!; if ((b.colors & 63) !== b.colors) return -1; k = k * 128 + b.colors * 2 + (b.ifColourless ? 1 : 0); }
  return k;
};
const entryOfBonus = (s: PaySource, k: number): { v: number[][]; m: number } => {
  let e = bonusEntries.get(k);
  if (e === undefined) { const v = compute(s); e = { v, m: maxCache.get(s)! }; bonusEntries.set(k, e); }
  return e;
};
export const variantsFor = (s: PaySource): number[][] => {
  const i = plainIndex(s);
  if (i >= 0) { let v = plainVariants[i]; if (v === undefined) { v = compute(s); plainVariants[i] = v; plainMax[i] = maxCache.get(s)!; } return v; }
  if (s.bonus !== undefined) { const k = bonusKey(s); if (k >= 0) return entryOfBonus(s, k).v; }
  let v = variantCache.get(s);
  if (v === undefined) { v = compute(s); variantCache.set(s, v); }
  return v;
};
export const unitsMax = (s: PaySource): number => {
  const i = plainIndex(s);
  if (i >= 0) { const m = plainMax[i]; if (m !== undefined) return m; variantsFor(s); return plainMax[i]!; }
  if (s.bonus !== undefined) { const k = bonusKey(s); if (k >= 0) return entryOfBonus(s, k).m; }
  let m = maxCache.get(s);
  if (m === undefined) { variantsFor(s); m = maxCache.get(s)!; }
  return m;
};

/** Does every way one tap of `s` comes out make the same number of units? (A bonus of a tap for {C} alone: tapped for a colour it makes one less.) */
export const isEven = (s: PaySource): boolean => { if (s.bonus === undefined) return true; const m = unitsMax(s); for (const v of variantsFor(s)) if (v.length !== m) return false; return true; };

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
// The unions of the pips' colour sets (see `coverable`).
let gUnions: number[] = [];
// Per union, how many coloured pips lie inside it.
let gNeeds: number[] = [];

/** Drop the references the search keeps between calls, so a finished call retains neither the board nor the pool. */
function release(): void { gBoard = NO_BOARD; gOn = NO_BYTES; gTapped = NO_BYTES; gAvail = NO_NUMS; gPips = NO_NUMS; gMore = 0; gUnions = NO_NUMS; gNeeds = NO_NUMS; }
const NO_NUMS: number[] = [];
const NO_BOARD: readonly PaySource[] = [];
const NO_BYTES = new Uint8Array(0);

const fits = (pip: number, unit: number): boolean => pip === ANY || (unit & pip) !== 0;

/** Empty a scratch array and keep its storage (`length = 0` gives the storage up, and the next push allocates it again). */
function clear(a: number[]): void { while (a.length > 0) a.pop(); }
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

/** Sort the pips narrowest first (the fewest colours are the hardest to place), generic last.
 *  SPEED (#1993): the sorted pips and their unions are a function of the cost alone, and a cost is one array for a run (a card's, a reserve's), asked many thousands of times: they are kept on the array (`READ_PIPS`), and the search only reads them.
 *  The memo is by IDENTITY, so it rests on a cost array never being written to after it is first asked; `pipsCheck` (on under `memoCheck`) makes them again on every hit and throws on a difference. */
function setPips(pips: readonly PayPip[]): void { const e = readPips(pips); gPips = e.g; gUnions = e.u; gNeeds = e.need; }
interface ReadPips { /** The pips, narrowest first, generic last. */ g: number[]; /** The unions of their colour sets. */ u: number[]; /** Per union, the coloured pips inside it. */ need: number[]; /** This cost and another as one (`bothOf`). */ both?: Map<readonly PayPip[], readonly PayPip[]> }
function readPips(pips: readonly PayPip[]): ReadPips {
  const e = (pips as KeptPips)[READ_PIPS];
  if (e !== undefined && !pipsCheck.on) return e;
  // Narrowest first (insertion sort: a cost has a handful of pips), generic last.
  const g: number[] = [];
  for (let i = 0; i < pips.length; i++) {
    const p = pips[i]!;
    const v = p === "any" ? ANY : p;
    let j = g.length;
    g.push(v);
    while (j > 0 && rankOf(g[j - 1]!) > rankOf(v)) { g[j] = g[j - 1]!; j--; }
    g[j] = v;
  }
  const u: number[] = [];
  for (const m of g) {
    if (m === ANY) continue;
    const n = u.length;
    if (!u.includes(m)) u.push(m);
    for (let i = 0; i < n; i++) { const w = u[i]! | m; if (!u.includes(w)) u.push(w); }
  }
  if (e !== undefined) {
    pipsCheck.checked++;
    if (e.g.length !== g.length || e.u.length !== u.length || e.g.some((x, i) => x !== g[i]) || e.u.some((x, i) => x !== u[i])) throw new Error(`pay: stale pips memo: a cost array was written to after it was asked (kept ${e.g.join(",")}, now ${g.join(",")})`);
    return e;
  }
  const need = u.map((S) => { let n = 0; for (const p of g) if (p !== ANY && (p & ~S) === 0) n++; return n; });
  const made: ReadPips = { g, u, need };
  // On the array itself: a WeakMap did the same at several times the cost per ask. An array that takes no more properties is read each time.
  if (Object.isExtensible(pips)) Object.defineProperty(pips, READ_PIPS, { value: made });
  return made;
}
const READ_PIPS = Symbol("pay.pips");
type KeptPips = readonly PayPip[] & { [READ_PIPS]?: ReadPips };
/** TESTS AND `memoCheck`: every hit of the pips memo is made again and compared (`setPips`). */
export const pipsCheck = { on: false, checked: 0 };
const rankOf = (p: number): number => (p === ANY ? 1 << 20 : bitsOf(p));

/** NECESSARY conditions, cheap, each a reason the search could never succeed (never a cap: a case that passes them is searched to the end, except on a board with no tap bonus, where they are also sufficient: see `search`). Units in all: the pool plus every enabled source's largest output must cover the pips. Hall's condition over the colours: for every set S of colours that is a union of pips' colour sets (any other S is no stronger: the union S' of the pips inside S has the same pips and no more units sharing a colour with it), the pips whose colour set lies inside S can only be paid by units that share a colour with S, and a source can make at most
 *  its largest output of them. */
function coverable(board: readonly PaySource[], on: Uint8Array, pool: readonly number[]): boolean {
  const n = gPips.length;
  let units = pool.length;
  // The enabled sources' largest output and colours, once per call (not once per set of colours).
  let m = 0, sum = 0, bonus = false;
  for (let s = 0; s < board.length; s++) {
    if (on[s] === 0) continue;
    const src = board[s]!;
    const u = unitsMax(src);
    units += u;
    sum += u;
    let colours = src.colors;
    if (src.bonus !== undefined) { bonus = true; for (const b of src.bonus) colours |= b.colors; }
    sU[m] = u; sC[m] = colours; m++;
  }
  gSum = sum;
  gBonus = bonus;
  if (units < n) return false;
  if (gUnions.length === 0) return true;
  for (let si = 0; si < gUnions.length; si++) {
    const S = gUnions[si]!, need = gNeeds[si]!;
    let have = 0;
    for (let i = 0; i < pool.length; i++) if ((pool[i]! & S) !== 0) have++;
    for (let i = 0; i < m && have < need; i++) if ((sC[i]! & S) !== 0) have += sU[i]!;
    if (have < need) return false;
  }
  return true;
}
// Scratch for `coverable` (one thread, no re-entry).
const sU: number[] = [], sC: number[] = [];
// The largest output of every enabled source of the board `coverable` last read (`search` calls it first, on the same board and set).
let gSum = 0;
// Did the enabled sources `coverable` last read include one with a tap bonus (the only source whose tap can come out more than one way)?
let gBonus = false;

function search(board: readonly PaySource[], on: Uint8Array, pool: readonly number[], keepWitness = false): boolean {
  if (!coverable(board, on, pool)) return false;
  // NO SOURCE WITH A BONUS: every tap comes out one way, so the units are fixed (the pool and each source's output, all of one colour set) and the payment is a matching of pips to units that share a colour (generic: any). By Hall's theorem such a matching exists exactly when for every set of pips the units that can pay one of them number as many, and `coverable` has just checked it for every union of the pips' colour sets (the strongest set for each union) and for the total: the search would only find the matching `coverable` has shown to be there. A caller that wants the witness (the taps) still searches.
  if (!keepWitness && !gBonus) return true;
  gBoard = board; gOn = on;
  // The tapped flags: a new array when the caller keeps the witness (`commitTaps`), else one scratch array, cleared.
  if (keepWitness) gTapped = new Uint8Array(board.length);
  else { if (TAPPED.length < board.length) TAPPED = new Uint8Array(board.length * 2); else TAPPED.fill(0, 0, board.length); gTapped = TAPPED; }
  const a = gAvail = AVAIL;
  clear(a);
  for (let i = 0; i < pool.length; i++) a.push(pool[i]!);
  gMore = gSum;
  return rec(0);
}
let TAPPED = new Uint8Array(64);
const AVAIL: number[] = [];
let ON = new Uint8Array(64);

/** What `board` makes, tapped whole, into `out`: one entry a source. */
function readSupply(board: readonly PaySource[], out: BoardSupply): BoardSupply {
  let units = 0, n = 0, bonus = false, ones = true;
  const cols = out.cols, cnts = out.cnts;
  for (let s = 0; s < board.length; s++) {
    const src = board[s]!, u = unitsMax(src);
    units += u;
    if (u > 1) ones = false;
    let colours = src.colors;
    if (src.bonus !== undefined) { bonus = true; ones = false; for (const b of src.bonus) colours |= b.colors; }
    cols[n] = colours; cnts[n] = u; n++;
  }
  out.units = units; out.bonus = bonus; out.ones = ones; out.n = n;
  return out;
}
/** The same for a board that is kept, sources of the same colours as one entry. */
function makeSupply(board: readonly PaySource[]): BoardSupply {
  const all = readSupply(board, SUPPLY), cols: number[] = [], cnts: number[] = [];
  for (let i = 0; i < all.n; i++) { const at = cols.indexOf(all.cols[i]!); if (at < 0) { cols.push(all.cols[i]!); cnts.push(all.cnts[i]!); } else cnts[at]! += all.cnts[i]!; }
  return { units: all.units, bonus: all.bonus, ones: all.ones, n: cols.length, cols, cnts };
}
// Scratch for a board nobody keeps (one thread, no re-entry: it is read before the next one is made).
const SUPPLY: BoardSupply = { units: 0, bonus: false, ones: true, n: 0, cols: [], cnts: [] };
const supplyOf = (board: readonly PaySource[]): BoardSupply => keptSupply(board, makeSupply) ?? readSupply(board, SUPPLY);

/** Can the sources of `board` (all untapped), tapped now, plus `pool` (one colour set per unit) pay `pips`?
 *  SPEED (#1993): the two counts of `coverable` are asked of what the board makes, which is read once of a registered board (`stableBoard`) however many costs are asked of it; only a board with a tap bonus that passes them is searched. */
export function canPayNow(pips: readonly PayPip[], board: readonly PaySource[], pool: readonly number[] = NO_POOL): boolean {
  const n = pips.length;
  if (n === 0) return true;
  return pays(pips, board, pool, supplyOf(board));
}
function pays(pips: readonly PayPip[], board: readonly PaySource[], pool: readonly number[], have: BoardSupply): boolean {
  const n = pips.length;
  if (have.units + pool.length < n) return false;
  const e = readPips(pips), u = e.u;
  // Only generic pips: every unit pays one, so the first count is the answer.
  if (u.length === 0) return true;
  const cols = have.cols, cnts = have.cnts, m = have.n;
  for (let si = 0; si < u.length; si++) {
    const S = u[si]!;
    let left = e.need[si]!;
    for (let i = 0; i < pool.length; i++) if ((pool[i]! & S) !== 0) left--;
    for (let i = 0; i < m && left > 0; i++) if ((cols[i]! & S) !== 0) left -= cnts[i]!;
    if (left > 0) return false;
  }
  if (!have.bonus) return true;
  setPips(pips);
  if (ON.length < board.length) ON = new Uint8Array(board.length * 2);
  const on = ON;
  for (let i = 0; i < board.length; i++) on[i] = 1;
  const ok = search(board, on, pool);
  release();
  return ok;
}
/** CAN `pips` BE PAID AND ONE OF `costs` KEPT, the sources kept being whole ones of the same `board` that the payment leaves (`reserveSearch`'s question, `commit.ts`), as far as one count of both together says (SPEED, #1993)?
 *  False: not both, for no cost: the board and the pool cannot pay the two as one cost, which gives up the rule that a source is wholly the payment's or wholly the reserve's (and lets the pool pay the reserve). True: both, when that rule gives up nothing: every source makes one unit at most, so the units that pay the reserve are whole sources, and the pool is empty. Undefined: this does not say. A cost with an `also` is two costs over one set of sources, which is not asked here. */
export function paysAndKeeps(pips: readonly PayPip[], board: readonly PaySource[], pool: readonly number[], costs: readonly (readonly PayPip[] & { also?: readonly PayPip[] })[]): boolean | undefined {
  for (const r of costs) if (r.also !== undefined) return undefined;
  const have = supplyOf(board);
  for (const r of costs) if (have.units + pool.length >= pips.length + r.length && pays(bothOf(pips, r), board, pool, have)) return have.ones && pool.length === 0 ? true : undefined;
  return false;
}
/** The two costs as one, made once for the pair of arrays (kept beside what is read of the first, on the rule `readPips` rests on). */
export function bothOf(a: readonly PayPip[], b: readonly PayPip[]): readonly PayPip[] {
  if (pipsCheck.on) return [...a, ...b];
  const e = readPips(a);
  let v = (e.both ??= new Map<readonly PayPip[], readonly PayPip[]>()).get(b);
  if (v === undefined) { v = [...a, ...b]; e.both.set(b, v); }
  return v;
}
const NO_POOL: readonly number[] = [];

/** The units of every source in `taps` in the pool, one variant each (the first that lets the cost be paid), and the cost paid from them alone. */
function planWith(taps: readonly number[], i: number, base: number[], board: readonly PaySource[]): boolean {
  if (i === taps.length) { gAvail = base.slice(); return rec(0); }
  for (const v of variantsFor(board[taps[i]!]!)) if (planWith(taps, i + 1, base.concat(v), board)) return true;
  return false;
}

let ON_TAPS = new Uint8Array(64);
const SORT_BITS: number[] = [], SORT_UNITS: number[] = [];
// Per union, the units inside it beyond the pips it must pay (`commitTaps`).
const HAVE: number[] = [];

/** The taps that pay `pips`, least flexible first, and the pool left; `null` when `canPayNow` is false. */
export function commitTaps(pips: readonly PayPip[], board: readonly PaySource[], pool: readonly number[] = NO_POOL): Committed | null {
  setPips(pips);
  if (pips.length === 0) { release(); return { taps: [], pool: pool.slice() }; }
  // The enabled flags are scratch (one thread, no re-entry; nothing keeps them after the call), apart from `canPayNow`'s.
  const n = board.length;
  if (ON_TAPS.length < n) ON_TAPS = new Uint8Array(n * 2);
  const on = ON_TAPS;
  for (let s = 0; s < n; s++) on[s] = 1;
  // With no bonus on the board `coverable` is the whole answer (see `search`), and the search is not run: the loop below tries every source by it.
  if (!coverable(board, on, pool)) { release(); return null; }
  const counting = !gBonus;
  if (!counting && !search(board, on, pool, true)) { release(); return null; }
  // Most flexible first: a source is dropped if the cost is still payable without it; what stays is needed.
  const order: number[] = [];
  for (let s = 0; s < board.length; s++) order.push(s);
  // Ties among equally flexible sources: the one with fewer units is dropped first (the one making more is kept to be tapped), then the later one on the board (the earlier is tapped).
  // The same order as `bitsOf(colors)` descending, `unitsMax` ascending, the later source first: the two numbers are read once per source, not once per comparison.
  const cb = SORT_BITS, cu = SORT_UNITS;
  for (let s = 0; s < n; s++) { const x = board[s]!; cb[s] = bitsOf(x.colors); cu[s] = unitsMax(x); }
  // SPEED (#1993): sorted by insertion (a dozen sources; the order is total, no two sources compare equal, so any sort gives this one order).
  for (let i = 1; i < n; i++) {
    const s = order[i]!;
    let j = i - 1;
    for (; j >= 0; j--) { const a = order[j]!; if ((cb[s]! - cb[a]! || cu[a]! - cu[s]! || s - a) <= 0) break; order[j + 1] = a; }
    order[j + 1] = s;
  }
  // THE WITNESS: the sources the last successful search tapped. A source outside it is never needed (the same plan pays without it, and the search is exact), so it is dropped without a search; only the sources of the witness are tried, and a success gives a new, smaller witness. The kept set is the one the plain loop (one search per source) keeps.
  let witness = gTapped;
  if (counting) {
    // Every source is tried, by the counts `coverable` has just passed: what the sources still on offer make, in all and inside each union of the pips' colours. Dropping a source takes its output from each, so each try is one look at the counts and not a new sum over the board (SPEED, #1993).
    let units = pool.length + gSum;
    const have = HAVE, k = gUnions.length, np = pips.length;
    for (let si = 0; si < k; si++) {
      const S = gUnions[si]!;
      let h = 0;
      for (let i = 0; i < pool.length; i++) if ((pool[i]! & S) !== 0) h++;
      for (let s = 0; s < n; s++) if ((sC[s]! & S) !== 0) h += cu[s]!;
      have[si] = h - gNeeds[si]!;
    }
    for (let j = 0; j < n; j++) {
      const s = order[j]!, u = cu[s]!, c = sC[s]!;
      let ok = units - u >= np;
      for (let si = 0; ok && si < k; si++) if ((c & gUnions[si]!) !== 0 && have[si]! < u) ok = false;
      if (!ok) continue;
      on[s] = 0;
      units -= u;
      for (let si = 0; si < k; si++) if ((c & gUnions[si]!) !== 0) have[si]! -= u;
    }
  } else for (const s of order) {
    on[s] = 0;
    if (witness[s] === 0) continue;
    if (search(board, on, pool, true)) witness = gTapped; else on[s] = 1;
  }
  // The kept set is exactly what the cost needs, so every kept source is tapped. The plan is made with ALL their units already in the pool (not tapped as the search meets a need), so a generic pip spends the narrowest unit of everything made and the widest are left.
  const taps: number[] = [];
  for (let s = 0; s < board.length; s++) if (on[s] === 1) taps.push(s);
  gBoard = board; gOn = NO_BYTES; gTapped = NO_BYTES; gMore = 0;
  // SPEED (#1993): when every tapped source comes out one way (no tap bonus among them) there is one pool to try, written once: the pool `planWith` reaches by joining them one at a time.
  let single = true;
  for (let k = 0; k < taps.length; k++) if (variantsFor(board[taps[k]!]!).length !== 1) { single = false; break; }
  let planned: boolean;
  if (single) {
    const all = pool.slice();
    for (let k = 0; k < taps.length; k++) { const v = variantsFor(board[taps[k]!]!)[0]!; for (let u = 0; u < v.length; u++) all.push(v[u]!); }
    gAvail = all;
    planned = rec(0);
  } else planned = planWith(taps, 0, pool.slice(), board);
  if (!planned) throw new Error("pay: a tap set found payable has no plan");
  // The widest units are left, in the order they would be spent (narrowest first): one canonical leftover whatever the order of the inputs.
  const left = gAvail.slice().sort((a, b) => keyOf(a) - keyOf(b));
  release();
  return { taps, pool: left };
}
