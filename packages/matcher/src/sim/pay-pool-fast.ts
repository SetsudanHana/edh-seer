/** THE POOL CHECKER, FAST (#2004): the SAME question `pay-pool.ts` answers and the SAME answer, on integers. `poolPayable` calls it for every plain check (no plan, no planted fault, no stats) and keeps its own search as the reference
 *  (`poolPayableSearch`), which `pay-pool-fast.test.ts` fuzzes this file against. It decides nothing by itself that the reference does not: the options of every source are built by the reference's own rules (a tap per useful step and variant, a later tap of the
 *  same phase dropped when an earlier one covers it, the reserve when a hold-up is asked), the three shapes are the reference's (one option: independent units; every option at most one unit: one node; else a class of interchangeable sources and a real choice),
 *  and the choice is searched in the reference's order with the reference's relaxation. No budget, no cap that decides: a turn it cannot encode (more than 31 pips, a key twice on one board) returns `undefined` and the reference answers.
 *
 *  WHAT IS DIFFERENT IS THE REPRESENTATION. A pip is a bit (coloured pips first); a unit of mana is the SET OF PIPS it may pay, one integer: the pips at or after its tap in the tap's phase (`from[t]`) that take its colour (`accept(colour)`), or the hold-up's pips for a reserved source.
 *  The reference's row of colours per step says exactly that set (a pip at step j takes the unit iff the row has, at j, a colour of the pip's), so a matching exists here iff it exists there. Kuhn's augmenting paths run on those integers.
 *
 *  AMORTISED: A BOARD IS COMPILED ONCE. What a board contributes (each source's interned key, its tap variants, the most it can reserve) does not depend on the question, so a caller that keeps a board unchanged registers it (`stableBoard`) and every later check reads the compiled form;
 *  an unregistered board is compiled for the call. THE INVARIANT: a registered board array and its sources are never changed afterwards. `stableCheck.on` (tests) recompiles on every hit and throws if the stored form differs. */
import { variantsOf, type PaySource } from "./pay-ledger.js";

/** One board, compiled: per source its interned key, its tap variants and the most it reserves. */
interface Compiled {
  gen: number;
  n: number;
  ids: Int32Array;
  /** The one variant of a source with no bonus and a whole, positive amount (a shared array per (amount, colours)); null otherwise. */
  plain: (readonly number[] | null)[];
  /** Every non-empty variant of any other source that makes something (`variantsOf`); null for a plain source and for one that makes nothing. */
  variants: (readonly (readonly number[])[] | null)[];
  /** The most units one tap makes (the hold-up's reading). */
  best: Int32Array;
  /** A key appears twice on the board: the reference answers. */
  dup: boolean;
  /** The counting tables of the one-board check (`hallAnswer`), made when first asked. */
  hall?: Hall;
}

/** UNITS BY COLOUR, COUNTED: `cols[i]` a colour set some unit of the group has, `cnts[i]` how many units have it, `n` all of them. */
interface Group { cols: number[]; cnts: number[]; n: number }
/** A board against one hold board: the units that only pay (`pay`), the single units of a source the hold board also has (`both`: pay a pip or be reserved), the units of sources only the hold board has (`nR`), and the sources that are on both and are a real choice (`multi`: `m` units of colour `c` tapped, or `b` reserved). */
interface Pair { hc: Compiled; pay: Group; both: Group; nR: number; multi: { m: number; c: number; b: number }[] }
/** `simple`: every source that makes mana is plain (one variant, whole units of one colour set); `all` every unit of the board. */
interface Hall { simple: boolean; all: Group; pairs: Pair[] }

/** TEST HOOK: when `on`, every hit of a registered board is checked against a fresh compile (it throws on a difference); `checked` counts the hits. Off in every product call. */
export const stableCheck = { on: false, checked: 0 };
/** TEST HOOK: when `on`, every answer the counting check gives (`hallAnswer`) is asked of the matching too, and a difference throws; `checked` counts them. Off in every product call. */
export const hallCheck = { on: false, checked: 0 };

let gen = 1;
const keyIds = new Map<string, number>();
const MAX_KEYS = 1 << 18;
/** Where a registered board carries its compiled form: on the array itself (a symbol, so no listing, copy or JSON of the board shows it). A WeakMap did the same at several times the cost per check. */
const COMPILED = Symbol("pool.compiled");
type Registered = readonly PaySource[] & { [COMPILED]?: Compiled };

// Scratch, indexed by interned key id (grown with the key table).
let srcStamp = new Int32Array(256);
let srcLocal = new Int32Array(256);
let stamp = 0;
const nextStamp = (): number => {
  if (stamp >= 0x7ffffff0) { srcStamp.fill(0); accStamp.fill(0); stamp = 0; }
  return ++stamp;
};
// The compile's own marks (a key twice on one board), apart from a call's: a board is compiled in the middle of a call.
let dupStamp = new Int32Array(256);
let dupSeq = 0;
const idOf = (key: string): number => {
  let id = keyIds.get(key);
  if (id === undefined) {
    if (keyIds.size >= MAX_KEYS) { keyIds.clear(); gen++; srcStamp.fill(0); dupStamp.fill(0); }
    id = keyIds.size;
    keyIds.set(key, id);
    if (id >= srcStamp.length) {
      const a = new Int32Array(srcStamp.length * 2); a.set(srcStamp); srcStamp = a;
      const b = new Int32Array(srcLocal.length * 2); b.set(srcLocal); srcLocal = b;
      const d = new Int32Array(dupStamp.length * 2); d.set(dupStamp); dupStamp = d;
    }
  }
  return id;
};

const plainCache = new Map<number, readonly number[]>();
const plainUnits = (mana: number, colors: number): readonly number[] => {
  const k = mana * 64 + colors;
  let u = plainCache.get(k);
  if (u === undefined) { u = new Array<number>(mana).fill(colors); plainCache.set(k, u); }
  return u;
};

function compile(board: readonly PaySource[]): Compiled {
  const n = board.length;
  const g = gen;
  const ids = new Int32Array(n);
  const plain: (readonly number[] | null)[] = new Array<readonly number[] | null>(n);
  const variants: (readonly (readonly number[])[] | null)[] = new Array<readonly (readonly number[])[] | null>(n);
  const best = new Int32Array(n);
  let dup = false;
  for (let i = 0; i < n; i++) {
    const s = board[i]!;
    ids[i] = idOf(s.key);
    plain[i] = null; variants[i] = null;
    const nBonus = s.bonus === undefined ? 0 : s.bonus.length;
    if (s.mana <= 0 && nBonus === 0) continue;
    if (nBonus === 0 && Number.isInteger(s.mana) && s.mana <= 64 && Number.isInteger(s.colors) && s.colors >= 0 && s.colors < 64) { plain[i] = plainUnits(s.mana, s.colors); best[i] = s.mana; continue; }
    const vs = variantsOf(s).filter((v) => v.length > 0);
    let b = 0;
    for (const v of vs) if (v.length > b) b = v.length;
    best[i] = b;
    if (vs.length > 0) variants[i] = vs;
  }
  // The key table was reset under this compile (more keys than it holds): its ids are of two generations, so it is done again (once: a board has far fewer keys than the table).
  if (g !== gen) return compile(board);
  if (dupSeq >= 0x7ffffff0) { dupStamp.fill(0); dupSeq = 0; }
  const st = ++dupSeq;
  for (let i = 0; i < n; i++) { if (dupStamp[ids[i]!] === st) { dup = true; break; } dupStamp[ids[i]!] = st; }
  return { gen: g, n, ids, plain, variants, best, dup };
}

const sameCompiled = (a: Compiled, b: Compiled): boolean => {
  if (a.n !== b.n || a.dup !== b.dup) return false;
  for (let i = 0; i < a.n; i++) {
    if (a.ids[i] !== b.ids[i] || a.best[i] !== b.best[i] || a.plain[i] !== b.plain[i]) return false;
    if (JSON.stringify(a.variants[i]) !== JSON.stringify(b.variants[i])) return false;
  }
  return true;
};

/** Register a board that will not change again (the array and its sources): its compiled form is kept and every later check of it reads that. Returns the board. */
export function stableBoard<T extends readonly PaySource[]>(board: T): T {
  const b = board as Registered;
  if (b[COMPILED] === undefined && Object.isExtensible(board)) b[COMPILED] = compile(board);
  return board;
}

function compiledOf(board: readonly PaySource[]): Compiled {
  let c = (board as Registered)[COMPILED];
  if (c === undefined) return compile(board);
  if (c.gen !== gen) { c = compile(board); (board as Registered)[COMPILED] = c; return c; }
  if (stableCheck.on) {
    stableCheck.checked++;
    if (!sameCompiled(c, compile(board))) throw new Error("pay-pool-fast: a registered board changed after it was registered");
  }
  return c;
}

/** Can `b`'s units each take a distinct unit of `a` whose colours cover it? (`pay-pool.ts`'s `covers`, the same matching.) */
function covers(a: readonly number[], b: readonly number[]): boolean {
  if (a === b) return true;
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

// THE MATCHING'S SCRATCH: `UM[u]` the pips unit u may pay; Kuhn's owner and visit stamps per unit.
let UM = new Int32Array(64);
let kOwner = new Int32Array(64);
let kTried = new Int32Array(64);
let kStamp = 0;
let kN = 0;
const growUnits = (n: number): void => {
  if (n <= UM.length) return;
  let m = UM.length;
  while (m < n) m *= 2;
  const a = new Int32Array(m); a.set(UM); UM = a;
  kOwner = new Int32Array(m);
  kTried = new Int32Array(m);
  kStamp = 0;
};
function place(p: number): boolean {
  const bit = 1 << p;
  for (let u = 0; u < kN; u++) {
    if ((UM[u]! & bit) === 0 || kTried[u] === kStamp) continue;
    kTried[u] = kStamp;
    const o = kOwner[u]!;
    if (o < 0 || place(o)) { kOwner[u] = p; return true; }
  }
  return false;
}
/** Does a matching of the first `n` units cover the pips 0..P-1? */
function kuhn(n: number, P: number): boolean {
  if (n < P) return false;
  kN = n;
  for (let u = 0; u < n; u++) kOwner[u] = -1;
  if (kStamp >= 0x7ffffff0) { kTried.fill(0); kStamp = 0; }
  for (let p = 0; p < P; p++) { kStamp++; if (!place(p)) return false; }
  return true;
}

// Per-call scratch: the sources met (local index), their options as linked lists, the pips.
let sHead: number[] = [], sTail: number[] = [], sCount: number[] = [], sMulti: boolean[] = [], sReserve: number[] = [], sLastPhase: number[] = [];
let sLastUnits: (readonly number[] | null)[] = [];
let oAt: number[] = [], oNext: number[] = [];
let oUnits: (readonly number[])[] = [];
const pipMask: number[] = [];
const stepBits: number[] = [];
const from: number[] = [];
const phase: number[] = [];
const acc = new Int32Array(64);
let accStamp = new Int32Array(64);
let anyMask = 0, nColoured = 0;
function accept(c: number): number {
  const cached = c >= 0 && c < 64;
  if (cached && accStamp[c] === stamp) return acc[c]!;
  let m = anyMask;
  for (let i = 0; i < nColoured; i++) if ((pipMask[i]! & c) !== 0) m |= 1 << i;
  if (cached) { acc[c] = m; accStamp[c] = stamp; }
  return m;
}

interface Cls { n: number; /** Per option, the pips each of its units may pay. */ opts: number[][]; /** Per unit position, the pips any option's unit there may pay (the relaxation). */ relax: number[] }

/** The pool's answer (see `poolPayable`), or `undefined` when this encoding does not hold the turn and the reference must answer. The counting check answers the turns it holds (`hallAnswer`); the matching answers the rest. */
export function poolPayableFast(steps: readonly { board: readonly PaySource[]; pips: readonly (number | "any")[]; phase?: number }[], hold: { board: readonly PaySource[]; mana: number }): boolean | undefined {
  const h = hallAnswer(steps, hold);
  if (h === undefined) return matchAnswer(steps, hold);
  if (hallCheck.on) {
    hallCheck.checked++;
    const m = matchAnswer(steps, hold);
    if (m !== undefined && m !== h) throw new Error(`pay-pool-fast: the counting check says ${h} and the matching ${m}`);
  }
  return h;
}

const newGroup = (): Group => ({ cols: [], cnts: [], n: 0 });
const NONE: Group = newGroup();
const addUnits = (g: Group, colour: number, k: number): void => {
  g.n += k;
  const at = g.cols.indexOf(colour);
  if (at < 0) { g.cols.push(colour); g.cnts.push(k); } else g.cnts[at]! += k;
};
/** The units of `g` whose colours meet `X` (0..63). */
const meet = (g: Group, X: number): number => {
  let v = 0;
  const cols = g.cols;
  for (let i = 0; i < cols.length; i++) if ((cols[i]! & X) !== 0) v += g.cnts[i]!;
  return v;
};
function hallOf(c: Compiled): Hall {
  const all = newGroup();
  let simple = true;
  for (let i = 0; i < c.n; i++) {
    if (c.variants[i] !== null) simple = false;
    const u = c.plain[i];
    if (u != null && u.length > 0) addUnits(all, u[0]!, u.length);
  }
  return { simple, all, pairs: [] };
}
function pairOf(c: Compiled, h: Hall, hc: Compiled): Pair {
  for (let i = 0; i < h.pairs.length; i++) if (h.pairs[i]!.hc === hc) return h.pairs[i]!;
  const p: Pair = { hc, pay: newGroup(), both: newGroup(), nR: 0, multi: [] };
  const self = hc === c;
  let seen = 0;
  for (let i = 0; i < c.n; i++) {
    const id = c.ids[i]!;
    let b = 0;
    if (self) b = c.best[i]!;
    else for (let j = 0; j < hc.n; j++) if (hc.ids[j] === id) { seen++; b = hc.best[j]!; break; }
    const u = c.plain[i];
    const m = u == null ? 0 : u.length;
    if (m === 0) { if (b > 0) p.nR += b; continue; }
    if (b <= 0) addUnits(p.pay, u![0]!, m);
    else if (m === 1 && b === 1) addUnits(p.both, u![0]!, 1);
    else p.multi.push({ m, c: u![0]!, b });
  }
  // A source only the hold board has (no key is twice on a board, so `seen` counts the shared ones).
  if (!self && seen < hc.n) for (let j = 0; j < hc.n; j++) { if (hc.best[j]! <= 0) continue; const id = hc.ids[j]!; let on = false; for (let i = 0; i < c.n; i++) if (c.ids[i] === id) { on = true; break; } if (!on) p.nR += hc.best[j]!; }
  if (h.pairs.length >= 4) h.pairs.length = 0;
  h.pairs.push(p);
  return p;
}
/** A registered board's compiled form of this generation, or undefined (an unregistered board is the matching's). */
function registeredOf(board: readonly PaySource[]): Compiled | undefined {
  const c = (board as Registered)[COMPILED];
  if (c === undefined || c.gen !== gen) return undefined;
  if (stableCheck.on) {
    stableCheck.checked++;
    if (!sameCompiled(c, compile(board))) throw new Error("pay-pool-fast: a registered board changed after it was registered");
    if (c.gen !== gen) return undefined;
  }
  return c;
}
// The call's pips, for the counting check: the distinct coloured masks and how many pips have each.
const hMask = [0, 0, 0, 0];
const hCnt = [0, 0, 0, 0];
/** THE COUNTING CHECK (Hall's theorem), for the commonest turn: one phase, every step that still has a pip to pay on ONE registered board whose sources are all plain. Then every unit of the board is tapped at the first step and may pay any pip its colours allow, so only COUNTS matter:
 *  a set of pips is payable iff every subset A of them has at least |A| units that can pay one of A. What can pay A depends only on the union X of A's coloured masks, on whether A holds a generic pip (any paying unit) and on whether it holds a hold-up pip (any unit of a source the hold board has),
 *  so the subsets to ask are few: per union X of the distinct coloured masks (and the empty one), the coloured pips inside X alone, and those with all the hold-up; and, when there is a generic pip, everything. A source on both boards that makes two units or more, or reserves more than it pays, is a real choice
 *  (tapped, or reserved whole): every assignment of those is asked (at most 4 such sources; more, and the matching answers). `undefined`: not this shape. */
function hallAnswer(steps: readonly { board: readonly PaySource[]; pips: readonly (number | "any")[]; phase?: number }[], hold: { board: readonly PaySource[]; mana: number }): boolean | undefined {
  const nb = steps.length;
  if (nb === 0) return undefined;
  const ph0 = steps[0]!.phase ?? 0;
  let last = -1, D = 0, nCol = 0, g = 0;
  for (let t = 0; t < nb; t++) {
    const st = steps[t]!;
    if ((st.phase ?? 0) !== ph0) return undefined;
    const ps = st.pips;
    if (ps.length > 0) last = t;
    for (let i = 0; i < ps.length; i++) {
      const m = ps[i]!;
      if (typeof m !== "number") { g++; continue; }
      nCol++;
      let j = 0;
      while (j < D && hMask[j] !== m) j++;
      if (j < D) hCnt[j]!++;
      else { if (D === 4 || !(m >= 0 && m < 64) || !Number.isInteger(m)) return undefined; hMask[D] = m; hCnt[D] = 1; D++; }
    }
  }
  const hm = hold.mana;
  if (hm > 0 && !Number.isInteger(hm)) return undefined;
  const H = hm > 0 ? hm : 0;
  const total = nCol + g + H;
  if (last < 0 || total > 31) return undefined;
  const board = steps[0]!.board;
  for (let t = 1; t <= last; t++) if (steps[t]!.board !== board) return undefined;
  const c = registeredOf(board);
  if (c === undefined || c.dup) return undefined;
  const h = (c.hall ??= hallOf(c));
  if (!h.simple) return undefined;
  if (H === 0) return counted(h.all, NONE, 0, nCol, g, 0, D, 0);
  const hc = hold.board === board ? c : registeredOf(hold.board);
  if (hc === undefined || hc.dup || hc.gen !== c.gen) return undefined;
  const p = pairOf(c, h, hc);
  const k = p.multi.length;
  if (k === 0) return counted(p.pay, p.both, p.nR, nCol, g, H, D, 0);
  if (k > 4) return undefined;
  // Every assignment of the sources that are a real choice: bit i set, source i is tapped (its units only pay); clear, it is reserved whole.
  for (let a = (1 << k) - 1; a >= 0; a--) {
    let nR = p.nR, extra = 0;
    for (let i = 0; i < k; i++) { const s = p.multi[i]!; if ((a >> i) & 1) extra += s.m; else nR += s.b; }
    if (counted(p.pay, p.both, nR, nCol, g, H, D, extra, p.multi, a)) return true;
  }
  return false;
}
/** Hall's condition for one assignment: `pay` the units that only pay (plus the tapped sources of `multi`, `extra` units in all), `both` the units that pay or are reserved, `nR` the units only the hold-up can use. */
function counted(pay: Group, both: Group, nR: number, nCol: number, g: number, H: number, D: number, extra: number, multi?: readonly { m: number; c: number; b: number }[], a = 0): boolean {
  const nBoth = both.n;
  const nAll = pay.n + extra + nBoth;
  if (g > 0) { if (nCol + g > nAll) return false; if (H > 0 && nCol + g + H > nAll + nR) return false; }
  for (let s = (1 << D) - 1; s >= 0; s--) {
    let X = 0;
    for (let j = 0; j < D; j++) if ((s >> j) & 1) X |= hMask[j]!;
    let need = 0;
    for (let j = 0; j < D; j++) if ((hMask[j]! & ~X) === 0) need += hCnt[j]!;
    let pays = meet(pay, X);
    if (extra > 0) for (let i = 0; i < multi!.length; i++) if (((a >> i) & 1) !== 0 && (multi![i]!.c & X) !== 0) pays += multi![i]!.m;
    if (need > pays + (nBoth === 0 ? 0 : meet(both, X))) return false;
    if (H > 0 && need + H > pays + nBoth + nR) return false;
  }
  return true;
}

function matchAnswer(steps: readonly { board: readonly PaySource[]; pips: readonly (number | "any")[]; phase?: number }[], hold: { board: readonly PaySource[]; mana: number }): boolean | undefined {
  const nb = steps.length;
  let onePhase = true;
  for (let t = 0; t < nb; t++) { const ph = steps[t]!.phase ?? 0; phase[t] = ph; if (ph !== phase[0]) onePhase = false; }
  // CONTRACT (as the reference): the steps of one phase are consecutive.
  if (!onePhase) for (let j = 2; j < nb; j++) for (let i = 0; i < j - 1; i++) if (phase[i] === phase[j] && phase[i + 1] !== phase[j]) throw new Error(`poolPayable: phase ${phase[j]} is not contiguous (steps ${i} and ${j})`);
  // THE PIPS, coloured first.
  let P = 0;
  let total = hold.mana > 0 ? Math.ceil(hold.mana) : 0;
  for (let t = 0; t < nb; t++) { const ps = steps[t]!.pips; total += ps.length; for (let i = 0; i < ps.length; i++) if (typeof ps[i] === "number") P++; }
  nColoured = P;
  if (total === 0) return true;
  if (total > 31) return undefined;
  const st = nextStamp();
  const gen0 = gen;
  let c = 0, g = nColoured;
  anyMask = 0;
  for (let t = 0; t < nb; t++) {
    const ps = steps[t]!.pips;
    let bits = 0;
    for (let i = 0; i < ps.length; i++) {
      const m = ps[i]!;
      if (typeof m === "number") { pipMask[c] = m; bits |= 1 << c; c++; } else { bits |= 1 << g; anyMask |= 1 << g; g++; }
    }
    stepBits[t] = bits;
  }
  let holdMask = 0;
  for (let k = 0; k < hold.mana; k++) { holdMask |= 1 << g; g++; }
  P = g;
  if (onePhase) { let m = 0; for (let t = nb - 1; t >= 0; t--) { m |= stepBits[t]!; from[t] = m; } }
  else for (let t = 0; t < nb; t++) { let m = 0; for (let j = t; j < nb; j++) if (phase[j] === phase[t]) m |= stepBits[j]!; from[t] = m; }

  // THE OPTIONS OF EVERY SOURCE.
  let nS = 0, nO = 0;
  let prev: Compiled | undefined;
  let prevPhase = 0;
  let lastBoard: readonly PaySource[] | undefined;
  let lastCompiled: Compiled | undefined;
  for (let t = 0; t < nb; t++) {
    if (from[t] === 0) continue;
    const board = steps[t]!.board;
    const cb = board === lastBoard ? lastCompiled! : compiledOf(board);
    lastBoard = board; lastCompiled = cb;
    if (cb.dup) return undefined;
    const ph = phase[t]!;
    // The same board as the last useful step of this phase: every tap of it is covered by the tap there.
    if (cb === prev && ph === prevPhase) continue;
    prev = cb; prevPhase = ph;
    const { n, ids, plain, variants } = cb;
    for (let i = 0; i < n; i++) {
      const units = plain[i] as readonly number[] | null;
      const vs = variants[i] as readonly (readonly number[])[] | null;
      if (units === null && vs === null) continue;
      const id = ids[i]!;
      let li: number;
      if (srcStamp[id] === st) li = srcLocal[id]!;
      else { li = nS++; srcStamp[id] = st; srcLocal[id] = li; sHead[li] = -1; sTail[li] = -1; sCount[li] = 0; sMulti[li] = false; sReserve[li] = 0; sLastUnits[li] = null; sLastPhase[li] = 0; }
      const nv = units !== null ? 1 : vs!.length;
      for (let vi = 0; vi < nv; vi++) {
        const v = units !== null ? units : vs![vi]!;
        // An earlier tap of the same phase that makes at least as much reaches every pip this one does.
        if (sLastUnits[li] === v && sLastPhase[li] === ph) continue;
        let dominated = false;
        for (let o = sHead[li]!; o >= 0; o = oNext[o]!) if (phase[oAt[o]!] === ph && covers(oUnits[o]!, v)) { dominated = true; break; }
        if (dominated) continue;
        const o = nO++;
        oAt[o] = t; oUnits[o] = v; oNext[o] = -1;
        if (sTail[li]! < 0) sHead[li] = o; else oNext[sTail[li]!] = o;
        sTail[li] = o;
        sCount[li]!++;
        if (v.length > 1) sMulti[li] = true;
        sLastUnits[li] = v; sLastPhase[li] = ph;
      }
    }
  }
  if (hold.mana > 0) {
    const cb = hold.board === lastBoard ? lastCompiled! : compiledOf(hold.board);
    if (cb.dup) return undefined;
    const { n, ids, best } = cb;
    for (let i = 0; i < n; i++) {
      const b = best[i]!;
      if (b <= 0) continue;
      const id = ids[i]!;
      let li: number;
      if (srcStamp[id] === st) li = srcLocal[id]!;
      else { li = nS++; srcStamp[id] = st; srcLocal[id] = li; sHead[li] = -1; sTail[li] = -1; sCount[li] = 0; sMulti[li] = false; sReserve[li] = 0; sLastUnits[li] = null; sLastPhase[li] = 0; }
      sReserve[li] = b;
      sCount[li]!++;
      if (b > 1) sMulti[li] = true;
    }
  }

  // The key table was reset under this call: the ids read before it are of another generation, so the reference answers.
  if (gen !== gen0) return undefined;
  // THE NODES: the fixed units first, then the classes.
  let nU = 0;
  let classes: Cls[] | undefined;
  let nMulti = 0, firstMulti = -1;
  const laterMulti: number[] = [];
  for (let li = 0; li < nS; li++) {
    const count = sCount[li]!;
    if (count === 0) continue;
    const res = sReserve[li]!;
    if (count === 1) {
      if (res > 0) { growUnits(nU + res); for (let k = 0; k < res; k++) UM[nU++] = holdMask; }
      else {
        const o = sHead[li]!;
        const units = oUnits[o]!, f = from[oAt[o]!]!;
        growUnits(nU + units.length);
        for (let k = 0; k < units.length; k++) UM[nU++] = f & accept(units[k]!);
      }
      continue;
    }
    if (!sMulti[li]) {
      let m = res > 0 ? holdMask : 0;
      for (let o = sHead[li]!; o >= 0; o = oNext[o]!) m |= from[oAt[o]!]! & accept(oUnits[o]![0]!);
      growUnits(nU + 1);
      UM[nU++] = m;
      continue;
    }
    // A source with a real choice (an option of two or more units, and a second option): its class is made below.
    if (nMulti++ === 0) firstMulti = li; else laterMulti.push(li);
  }
  if (nMulti === 0) return kuhn(nU, P);
  // THE CLASSES: sources with the same options are interchangeable. One such source is its own class and needs no signature.
  const classOf = (li: number): Cls => {
    const res = sReserve[li]!;
    const opts: number[][] = [];
    for (let o = sHead[li]!; o >= 0; o = oNext[o]!) { const f = from[oAt[o]!]!; opts.push(oUnits[o]!.map((u) => f & accept(u))); }
    if (res > 0) opts.push(new Array<number>(res).fill(holdMask));
    const relax: number[] = [];
    for (const o of opts) for (let k = 0; k < o.length; k++) relax[k] = (relax[k] ?? 0) | o[k]!;
    return { n: 1, opts, relax };
  };
  if (nMulti === 1) classes = [classOf(firstMulti)];
  else {
    const sigOf = (li: number): string => {
      let sig = "";
      for (let o = sHead[li]!; o >= 0; o = oNext[o]!) sig += `${oAt[o]}:${oUnits[o]!.join(".")}|`;
      return sReserve[li]! > 0 ? `${sig}r${sReserve[li]}` : sig;
    };
    const bySig = new Map<string, Cls>();
    classes = [];
    for (let k = 0; k < nMulti; k++) {
      const li = k === 0 ? firstMulti : laterMulti[k - 1]!;
      const sig = sigOf(li);
      const known = bySig.get(sig);
      if (known !== undefined) { known.n++; continue; }
      const cls = classOf(li);
      bySig.set(sig, cls);
      classes.push(cls);
    }
  }

  // THE CHOICE: each class split among its options, depth first, in the reference's order; a split is cut when its relaxation fails (every undecided source's units each usable on their own by any option: looser than the truth).
  const list = classes;
  let sources = 0, widest = 0;
  for (const cl of list) { sources += cl.n; widest += cl.n * cl.relax.length; }
  growUnits(nU + widest);
  const nFixed = nU;
  let nChosen = nU;
  // A YES, FIRST: every source of every class tapped at its first option (no reserve among them) is one of the splits, so if its matching covers the pips the turn is payable and nothing is searched. A no here decides nothing.
  {
    let n = nFixed;
    for (const cl of list) { const o = cl.opts[0]!; for (let j = 0; j < cl.n; j++) for (let k = 0; k < o.length; k++) UM[n++] = o[k]!; }
    if (kuhn(n, P)) return true;
  }
  // The answer depends only on the multiset of the extra units (the reference's memo): kept when the search can repeat itself (two classes or more: one class never reaches the same multiset twice), and only once it has run long enough to.
  const memoOn = list.length >= 2 && sources >= 4;
  let memo: Map<string, boolean> | undefined;
  let asked = 0;
  const matches = (n: number): boolean => {
    if (memo === undefined) { if (!memoOn || ++asked <= 12) return kuhn(n, P); memo = new Map<string, boolean>(); }
    const key = Array.from(UM.subarray(nFixed, n)).sort((a, b) => a - b).join(",");
    let v = memo.get(key);
    if (v === undefined) { v = kuhn(n, P); memo.set(key, v); }
    return v;
  };
  const loose = (ci: number, left: number): boolean => {
    let n = nChosen;
    for (let cj = ci; cj < list.length; cj++) {
      const cl = list[cj]!;
      const cnt = cj === ci ? left : cl.n;
      for (let j = 0; j < cnt; j++) for (let k = 0; k < cl.relax.length; k++) UM[n++] = cl.relax[k]!;
    }
    return matches(n);
  };
  const dist = (ci: number): boolean => {
    if (ci === list.length) return matches(nChosen);
    const { n, opts } = list[ci]!;
    const go = (oi: number, left: number): boolean => {
      const o = opts[oi]!;
      const mark = nChosen;
      if (oi === opts.length - 1) {
        // The last option takes what is left.
        for (let j = 0; j < left; j++) for (let k = 0; k < o.length; k++) UM[nChosen++] = o[k]!;
        const ok = (ci + 1 < list.length ? loose(ci + 1, list[ci + 1]!.n) : true) && dist(ci + 1);
        nChosen = mark;
        return ok;
      }
      for (let cnt = left; cnt >= 0; cnt--) {
        for (let j = 0; j < cnt; j++) for (let k = 0; k < o.length; k++) UM[nChosen++] = o[k]!;
        const ok = loose(ci, left - cnt) && go(oi + 1, left - cnt);
        nChosen = mark;
        if (ok) return true;
      }
      return false;
    };
    return go(0, n);
  };
  return loose(0, list[0]!.n) && dist(0);
}
