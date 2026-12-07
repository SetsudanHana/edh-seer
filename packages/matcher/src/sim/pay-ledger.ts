/** THE TURN'S LEDGER (rebuild unit 4.2, owner ruling 2026-12-05): CAN EVERY PAYMENT OF A TURN BE MADE, IN ORDER, FROM THE MANA THAT EXISTED WHEN IT WAS MADE? Pure and exact; fuzzed against `pay-reference.ts`, the naive
 *  step-by-step model of the same rules (`pay-fuzz.test.ts`).
 *
 *  THE MODEL (the owner's). A payment is a STEP. At each step the player taps untapped sources that exist then; each tap puts the source's whole output in the pool, and what the cost leaves floats nowhere (CR 106.4: the pool
 *  empties at the end of every step). So a source is tapped for ONE step of the turn, or for the hold-up, or not at all, and what it makes is what the board made of it AT THAT STEP: the caller hands in, for every step, the
 *  board as it stood when that step was paid (`PayStep.board`), so a source a step made is not on the boards before it, a bonus permanent is on a source's tap only if it was on the board then, and a gate holds at a step if
 *  the permanents were there at that step. The hold-up is `hold.mana` generic mana that sources left untapped after every payment can still make, on `hold.board`.
 *
 *  THE ANSWER is one assignment of sources to steps. A source that makes one unit and no bonus is exactly a unit of a bipartite matching (a pip may take it iff it is on that step's board and its colours fit). A source that
 *  makes several units at some step (Sol Ring, a land with a tap bonus) must give them all to ONE step, so those sources are assigned a step each, by a search over interchangeable classes that cuts a branch the moment its relaxation (every unplaced unit usable alone) fails, with the rest decided by one
 *  matching (Kuhn's augmenting paths). No limit on the sources tied: the search is not exponential in them where the relaxation decides. A work budget bounds the search: past 400 relaxations it stops, and an EXACT DP (`exactDp`: sources one by one, state = coloured pips still open + generic owed per step, dead states cut by what the sources to come can give; decides outright under 300,000 states, dropping every state a neighbour that owes one unit less dominates) and a colour-blind count check (`countsCover`: no assignment of whole sources covers the pips) decide instead, the unbounded search being the last resort. The DP's dominance cut (`pruneDominated`) is what keeps its states under the cap on the hold-up turns of that deck: one infeasible hold-up turn (`__fixtures__/pay-ledger-slow-infeasible-holdup.json`, 20 sources, 7 steps) overflowed the cap, fell to the unbounded search and took 424 s; with the cut the DP decides it in ~1 s. Measured on the precon `EldraziIncursion_M3C` (16 sources on every board, 11 multi-unit): the unbudgeted search alone took 22.5 s on one infeasible turn and 269 s on another (`__fixtures__/`, both now under 0.3 s), and the deck's 2,000-trial arms went from ~570 s to ~27 s each; the gate's 400-trial run from 190 s to 151 s. A tap bonus that fires only on a tap that made {C} (`PayBonus.ifColourless`) makes the tap a choice of two variants: one {C} mana and the bonus, or no {C} and no bonus. */

/** The sixth bit of a colour mask: colourless (`goldfish.ts`'s `COLORLESS`; a test pins them equal). */
export const PAY_COLORLESS = 32;

/** One extra mana a tap replacement adds when a source is tapped: of `colors`, and (`ifColourless`) only if the tap made at least one {C}. */
export interface PayBonus { colors: number; ifColourless: boolean }

/** A source on a board: what it makes when tapped there. `key` names the physical source across boards. */
export interface PaySource { key: string; mana: number; colors: number; bonus?: readonly PayBonus[] }

/** A payment: the board as it stood when it was paid, and what it cost (a colour set, or `"any"` for generic). */
export interface PayStep { board: readonly PaySource[]; pips: readonly (number | "any")[] }

/** The ways one tap of `s` can come out, each as the colour sets of its units. */
function variantsOf(s: PaySource): number[][] {
  const stat = (s.bonus ?? []).filter((b) => !b.ifColourless).map((b) => b.colors);
  const cond = (s.bonus ?? []).filter((b) => b.ifColourless).map((b) => b.colors);
  const plain = (c: number): number[] => Array.from({ length: s.mana }, () => c);
  if (cond.length === 0 || (s.colors & PAY_COLORLESS) === 0) return [[...plain(s.colors), ...stat]];
  const out: number[][] = [[PAY_COLORLESS, ...plain(s.colors).slice(1), ...stat, ...cond]];
  const rest = s.colors & ~PAY_COLORLESS;
  if (rest !== 0) out.push([...plain(rest), ...stat]);
  return out;
}

/** A NECESSARY condition, colours ignored: every source goes whole to ONE step (or is unused) and gives at most `caps[source][step]` units there; can every step's `need` be met? A small DP over sources whose state is the
 *  remaining need per step. Returns false only when no assignment covers the needs (so the turn is certainly not payable); true when one does, or when the state space is too big to decide (never a guess for false). */
export function countsCover(need: readonly number[], caps: readonly (readonly number[])[], maxStates = 200_000): boolean {
  const n = need.length;
  const radix = need.map((x) => x + 1);
  let space = 1;
  for (const r of radix) { space *= r; if (space > Number.MAX_SAFE_INTEGER / 2) return true; }
  const stride: number[] = [];
  { let m = 1; for (let i = 0; i < n; i++) { stride.push(m); m *= radix[i]!; } }
  let states = new Set<number>([need.reduce((a, x, i) => a + x * stride[i]!, 0)]);
  for (const cap of caps) {
    const next = new Set(states);
    for (const st of states) {
      for (let i = 0; i < n; i++) {
        const c = cap[i] ?? 0;
        if (c <= 0) continue;
        const rem = Math.floor(st / stride[i]!) % radix[i]!;
        if (rem === 0) continue;
        next.add(st - (rem - Math.max(0, rem - c)) * stride[i]!);
      }
    }
    states = next;
    if (states.has(0)) return true;
    if (states.size > maxStates) return true;
  }
  return states.has(0);
}

/** THE EXACT DP, for turns whose coloured pips are few: every source goes whole to one step (a variant of it), and its units cover coloured pips first (a base of the transversal matroid: covering a coloured pip is never worse than
 *  spending the unit on a generic one) and the rest generic. State = the coloured pips still open + the generic still owed per step (clamped at 0). Decides the turn exactly where the state space stays under `maxStates`; returns undefined
 *  (no verdict) where it does not or the turn is too wide to encode. */
function exactDp(nb: number, pips: readonly Pip[], sources: readonly (readonly (number[][] | null)[])[], maxStates: number, pruneFrom: number): boolean | undefined {
  const col: Pip[] = [];
  const generic = new Array<number>(nb + 1).fill(0);
  for (const p of pips) { if (p.mask === "any") generic[p.at]!++; else col.push(p); }
  const K = col.length;
  if (K > 20) return undefined;
  const stepMask = new Array<number>(nb + 1).fill(0);
  col.forEach((p, j) => { stepMask[p.at]! |= 1 << j; });
  const radix = generic.map((g) => g + 1);
  let gspace = 1;
  for (const r of radix) gspace *= r;
  if (gspace * (1 << K) > 1_000_000_000_000_000) return undefined;
  const encode = (cm: number, g: readonly number[]): number => { let gi = 0; for (let i = nb; i >= 0; i--) gi = gi * radix[i]! + g[i]!; return cm * gspace + gi; };
  const cache = new Map<string, { clear: number; left: number }[] | undefined>();
  const covers = (s: number, units: readonly number[], rem: number): { clear: number; left: number }[] | undefined => {
    const ck = `${s}|${units.join(",")}|${rem}`;
    if (cache.has(ck)) return cache.get(ck);
    const bits: number[] = [];
    for (let j = 0; j < K; j++) if (rem & (1 << j)) bits.push(j);
    if (bits.length > 14) { cache.set(ck, undefined); return undefined; }
    const matchable = (sub: number[]): boolean => {
      const owner = new Array<number>(units.length).fill(-1);
      const place = (pi: number, tried: boolean[]): boolean => {
        for (let u = 0; u < units.length; u++) {
          if (tried[u] || ((units[u]! & (col[sub[pi]!]!.mask as number)) === 0)) continue;
          tried[u] = true;
          if (owner[u]! < 0 || place(owner[u]!, tried)) { owner[u] = pi; return true; }
        }
        return false;
      };
      for (let pi = 0; pi < sub.length; pi++) if (!place(pi, [])) return false;
      return true;
    };
    let best = 0;
    const found: number[] = [];
    for (let m = 0; m < 1 << bits.length; m++) {
      const sub: number[] = [];
      let bm = 0;
      for (let b = 0; b < bits.length; b++) if (m & (1 << b)) { sub.push(bits[b]!); bm |= 1 << bits[b]!; }
      if (sub.length < best || sub.length > units.length) continue;
      if (!matchable(sub)) continue;
      if (sub.length > best) { best = sub.length; found.length = 0; }
      found.push(bm);
    }
    const out = found.map((clear) => ({ clear, left: units.length - best }));
    cache.set(ck, out);
    return out;
  };
  const decode = (st: number): { cm: number; g: number[] } => {
    const cm = Math.floor(st / gspace);
    let gi = st - cm * gspace;
    const g: number[] = [];
    for (let i = 0; i <= nb; i++) { g.push(gi % radix[i]!); gi = Math.floor(gi / radix[i]!); }
    return { cm, g };
  };
  // What the sources still to come can give at most (colour-blind): per step, and in all. A state needing more than that is dead.
  const capOf = (src: readonly (number[][] | null)[], s: number): number => (src[s] ?? []).reduce((a, u) => Math.max(a, u.length), 0);
  const sufStep: number[][] = Array.from({ length: sources.length + 1 }, () => new Array<number>(nb + 1).fill(0));
  const sufAll = new Array<number>(sources.length + 1).fill(0);
  for (let i = sources.length - 1; i >= 0; i--) {
    for (let s = 0; s <= nb; s++) sufStep[i]![s] = sufStep[i + 1]![s]! + capOf(sources[i]!, s);
    sufAll[i] = sufAll[i + 1]! + Math.max(0, ...Array.from({ length: nb + 1 }, (_, s) => capOf(sources[i]!, s)));
  }
  const popcount = (x: number): number => { let c = 0; for (; x; x &= x - 1) c++; return c; };
  const alive = (cm: number, g: readonly number[], idx: number): boolean => {
    let total = 0;
    for (let s = 0; s <= nb; s++) { const need = popcount(cm & stepMask[s]!) + g[s]!; if (need > sufStep[idx]![s]!) return false; total += need; }
    return total <= sufAll[idx]!;
  };
  /** DOMINANCE (exact): a state that owes no more than another, in every step and in every coloured pip, can finish whenever the other can, so the other is dropped. Only states with a neighbour in the set that owes one unit (or one pip) less are dropped (a lookup each, not a pairwise comparison): any subset of the dominated states is sound, and the neighbours are most of them. */
  const colStride = gspace;
  const genStride: number[] = [];
  { let m = 1; for (let i = 0; i <= nb; i++) { genStride.push(m); m *= radix[i]!; } }
  const pruneDominated = (set: ReadonlySet<number>): Set<number> => {
    const out = new Set<number>();
    for (const st of set) {
      const cm = Math.floor(st / gspace);
      let gi = st - cm * gspace;
      let dominated = false;
      for (let i = 0; i <= nb && !dominated; i++) {
        const gv = Math.floor(gi / genStride[i]!) % radix[i]!;
        if (gv > 0 && set.has(st - genStride[i]!)) dominated = true;
      }
      for (let j = 0; j < K && !dominated; j++) if ((cm & (1 << j)) !== 0 && set.has(st - colStride * (1 << j))) dominated = true;
      if (!dominated) out.add(st);
    }
    return out;
  };
  let states = new Set<number>([encode((1 << K) - 1, generic)]);
  let idx = 0;
  for (const src of sources) {
    idx++;
    const next = new Set<number>();
    for (const st of states) { const { cm, g } = decode(st); if (alive(cm, g, idx)) next.add(st); }
    for (const st of states) {
      const { cm, g } = decode(st);
      for (let s = 0; s <= nb; s++) {
        const vs = src[s];
        if (!vs || ((stepMask[s]! & cm) === 0 && g[s] === 0)) continue;
        for (const units of vs) {
          const cv = covers(s, units, cm & stepMask[s]!);
          if (cv === undefined) return undefined;
          for (const { clear, left } of cv) {
            const g2 = g.slice();
            g2[s] = Math.max(0, g[s]! - left);
            if (alive(cm & ~clear, g2, idx)) next.add(encode(cm & ~clear, g2));
          }
        }
      }
    }
    states = next.size > pruneFrom ? pruneDominated(next) : next;
    if (states.has(0)) return true;
    if (states.size > maxStates) return undefined;
  }
  return states.has(0);
}

interface Unit { maskAt: Int32Array }
interface Pip { mask: number | "any"; at: number }

/** TEST-ONLY knobs (the sim never passes them): the search's work budget, the DP's state cap, a counter of the relaxations the search ran, and of the turns that fell through to the unbounded last-resort search (the work a regression would show in). Defaults are the production values. */
export interface PayOpts { budget?: number; dpMaxStates?: number; dpPruneFrom?: number; stats?: { relaxations: number; lastResort?: number } }

export function turnPayable(steps: readonly PayStep[], hold: { board: readonly PaySource[]; mana: number }, opts?: PayOpts): boolean {
  const nb = steps.length;
  const boards: readonly (readonly PaySource[])[] = [...steps.map((s) => s.board), hold.board];
  const pips: Pip[] = [];
  steps.forEach((s, at) => { for (const mask of s.pips) pips.push({ mask, at }); });
  for (let k = 0; k < hold.mana; k++) pips.push({ mask: "any", at: nb });
  if (pips.length === 0) return true;

  const mkUnit = (): Unit => ({ maskAt: new Int32Array(nb + 1).fill(-1) });
  const matches = (units: readonly Unit[]): boolean => {
    if (units.length < pips.length) return false;
    const owner = new Int32Array(units.length).fill(-1);
    const place = (p: number, tried: Uint8Array): boolean => {
      const pip = pips[p]!;
      for (let u = 0; u < units.length; u++) {
        if (tried[u]) continue;
        const m = units[u]!.maskAt[pip.at]!;
        if (m < 0) continue;
        if (pip.mask !== "any" && (m & pip.mask) === 0) continue;
        tried[u] = 1;
        if (owner[u]! < 0 || place(owner[u]!, tried)) { owner[u] = p; return true; }
      }
      return false;
    };
    for (let p = 0; p < pips.length; p++) if (!place(p, new Uint8Array(units.length))) return false;
    return true;
  };

  // THE COMMON TURN: every source makes one mana and carries no bonus on every board it is on, so each is one unit of one matching and nothing needs assigning.
  if (boards.every((b) => b.every((s) => s.mana === 1 && (s.bonus === undefined || s.bonus.length === 0)))) {
    const byKey = new Map<string, Unit>();
    boards.forEach((b, i) => { for (const s of b) { let u = byKey.get(s.key); if (!u) { u = mkUnit(); byKey.set(s.key, u); } u.maskAt[i] = s.colors; } });
    return matches([...byKey.values()]);
  }

  // Per key, the variants at each board (null where the source is not there).
  const keys: string[] = [];
  const seen = new Set<string>();
  for (const b of boards) for (const s of b) if (!seen.has(s.key)) { seen.add(s.key); keys.push(s.key); }
  const at = new Map<string, (number[][] | null)[]>();
  for (const k of keys) at.set(k, boards.map(() => null));
  boards.forEach((b, i) => { for (const s of b) if (s.mana > 0 || (s.bonus?.length ?? 0) > 0) at.get(s.key)![i] = variantsOf(s); });
  // The hold-up wants the most a source can make, so it gets the variant with the most units.
  for (const k of keys) { const v = at.get(k)![nb]; if (v) at.get(k)![nb] = [v.reduce((a, b) => (b.length > a.length ? b : a))]; }

  const single = (v: (number[][] | null)[]): boolean => v.every((x) => x === null || (x.length === 1 && x[0]!.length === 1));
  const singles: string[] = [];
  const multis: string[] = [];
  for (const k of keys) (single(at.get(k)!) ? singles : multis).push(k);

  const singleUnits: Unit[] = singles.map((k) => {
    const u = mkUnit();
    at.get(k)!.forEach((v, i) => { if (v) u.maskAt[i] = v[0]![0]!; });
    return u;
  });

  if (multis.length === 0) return matches(singleUnits);

  // THE ASSIGNMENT: interchangeable many-unit sources (the same variants on every board) form a class; each class is split among (step, variant) options and "unused", by a search that tries every split but cuts a branch the
  // moment its RELAXATION fails. The relaxation: the sources not yet placed make each of their units usable on its own, at any step they could still go to (one unit still pays one pip at most). Looser than the truth, so a
  // failing relaxation is a failing branch; and with it the search is not exponential in the number of tied sources, only in the splits the relaxation cannot rule out (a failing turn is ruled out near the root).
  const classes = new Map<string, string[]>();
  for (const k of multis) { const sig = JSON.stringify(at.get(k)); (classes.get(sig) ?? classes.set(sig, []).get(sig)!).push(k); }
  const pipsAt = new Array<number>(nb + 1).fill(0);
  for (const p of pips) pipsAt[p.at]!++;
  const list = [...classes.values()].map((ks) => {
    const v = at.get(ks[0]!)!;
    const options: { step: number; units: number[] }[] = [];
    v.forEach((vs, step) => { if (vs && pipsAt[step]! > 0) for (const units of vs) options.push({ step, units }); });
    return { n: ks.length, options };
  });
  /** `n` sources of a class, each unit of each usable at any of the options from `from` on. */
  const relaxedOf = (ci: number, from: number, n: number, into: Unit[]): void => {
    const { options } = list[ci]!;
    const width = options.slice(from).reduce((a, o) => Math.max(a, o.units.length), 0);
    for (let j = 0; j < n; j++) for (let k = 0; k < width; k++) {
      const u = mkUnit();
      for (let oi = from; oi < options.length; oi++) { const o = options[oi]!; if (k < o.units.length) u.maskAt[o.step] = u.maskAt[o.step]! < 0 ? o.units[k]! : u.maskAt[o.step]! | o.units[k]!; }
      into.push(u);
    }
  };
  const used = new Array<number>(nb + 1).fill(0);
  const chosen: Unit[] = [];
  // A WORK BUDGET: a turn the relaxation does not rule out near the root can cost minutes (one took 269 s), so the search gives up after `budget` relaxations and the exact DP and the count check decide instead.
  let budget = opts?.budget ?? 400;
  let blown = false;
  const loose = (ci: number, from: number, left: number): boolean => {
    if (opts?.stats && !blown) opts.stats.relaxations++;
    if (--budget < 0) blown = true;
    const units: Unit[] = [...singleUnits, ...chosen];
    if (ci < list.length) relaxedOf(ci, from, left, units);
    for (let cj = ci + 1; cj < list.length; cj++) relaxedOf(cj, 0, list[cj]!.n, units);
    return matches(units);
  };
  const dist = (ci: number): boolean => {
    if (ci === list.length) return matches([...singleUnits, ...chosen]);
    const { n, options } = list[ci]!;
    const go = (oi: number, left: number): boolean => {
      if (!loose(ci, oi, left) || blown) return false;
      if (oi === options.length) return dist(ci + 1);
      const o = options[oi]!;
      for (let c = Math.min(left, pipsAt[o.step]! - used[o.step]!); c >= 0; c--) {
        used[o.step]! += c;
        const mark = chosen.length;
        for (let j = 0; j < c; j++) for (const m of o.units) { const u = mkUnit(); u.maskAt[o.step] = m; chosen.push(u); }
        const ok = go(oi + 1, left - c);
        chosen.length = mark;
        used[o.step]! -= c;
        if (ok) return true;
      }
      return false;
    };
    return go(0, n);
  };
  const first = dist(0);
  if (!blown) return first;
  const need0 = new Array<number>(nb + 1).fill(0);
  for (const p of pips) need0[p.at]!++;
  const verdict = exactDp(nb, pips, keys.map((k) => at.get(k)!.map((v, i) => (need0[i]! > 0 ? v : null))), opts?.dpMaxStates ?? 300_000, opts?.dpPruneFrom ?? 2_000);
  if (verdict !== undefined) return verdict;
  {
    const need = need0;
    const caps = keys.map((k) => at.get(k)!.map((v, i) => (v && need[i]! > 0 ? v.reduce((a, x) => Math.max(a, x.length), 0) : 0)));
    if (!countsCover(need, caps)) return false;
  }
  if (opts?.stats) opts.stats.lastResort = (opts.stats.lastResort ?? 0) + 1;
  budget = Infinity;
  blown = false;
  return dist(0);
}

/** A cost as pips: each coloured pip its colour set, the rest generic. */
export const payPips = (total: number, pipMasks: readonly number[]): (number | "any")[] => [
  ...pipMasks,
  ...Array.from({ length: Math.max(0, total - pipMasks.length) }, () => "any" as const),
];
