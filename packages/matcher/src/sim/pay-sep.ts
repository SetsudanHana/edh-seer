/** THE ONE-PHASE-PER-PAYMENT ASK, ANSWERED EXACTLY AND FAST (sim event-engine unit E2, #2001; owner ruling 2026-12-09). `sepPayable(steps, hold)` answers exactly as `poolPayable(steps.map((x, i) => ({ ...x, phase: i })), hold)` (pay-pool.ts), with no budget and no "undecided": every pip of every payment paid, then `hold.mana` held up. Mana made while paying payment t pays only payment t (CR 106.4, CR 500.5: the pool empties between steps and phases), each source taps at most once in the whole sequence, a tap at t needs the source on t's board and makes one of `variantsOf`, and the hold-up counts the most units a still-untapped source of the hold board can make, as generic. A source with no unit makes nothing anywhere. A colour-mask-0 source makes units of no type: they pay only "any" pips and the hold-up (owner ruling, ec671450), which the matching below keeps because a unit of colours 0 meets no coloured pip.
 *  WHY EACH PIECE IS EXACT.
 *  1. SIMPLE SOURCES. A source is simple when every variant it has on every board makes at most one unit and its hold value is at most one. Whatever it does, it pays at most one pip (or the hold-up) in the whole sequence, at the one payment it taps at; nothing couples it to any other source. So it is a node of a bipartite graph whose other side is every pip of every payment and every held unit, and an edge means "its unit at that pip's payment meets the pip" (OR over its variants' one unit each: a one-unit tap uses one variant, so some variant meets the pip iff the OR does; an "any" pip needs only that a unit exists). The simple sources leave the search state: only the matching decides them. A turn with no multi-unit source is ONE Kuhn matching.
 *  2. THE STATE is (payment t, how many sources of each MULTI class are tapped, the RESIDUAL). Multi sources with the same variants at every payment and the same hold value are interchangeable, so counts suffice. The residual is the earlier pips the multi sources did not pay, which are left to the simple sources; in a matching two pips with the same set of simple neighbours are interchangeable, so the multiset of that set's id is the whole of what the future needs to know. A residual pip with no simple neighbour kills the branch.
 *  3. TRANSITIONS are (S, q). At payment t S is the multiset of multi sources tapped (each at one undominated variant) and q is the count of pips of each mask S pays, the rest going to the residual. Dominance: a variant whose units are covered, unit for unit, by another variant of the same source at the same payment is never needed (the covering variant pays whatever it does). S grows one source at a time and a source is kept only if it raises the maximum number of pips the set pays (its rank): a source that adds no rank adds no payment that another source of S could not make, so dropping it (untapping it) leaves a legal payment, later payments see at least the sources they saw, and the hold-up at least the units it saw; this is the matroid-union argument (the pip-paying sets are a transversal matroid, the independent sets of its union with the simple sources' matching are what the search needs). q is taken MAXIMAL for S (paying one more pip of S never hurts: it shrinks the residual) and every source of S is needed for q (a source with no pip of q to pay is untapped, the same argument). Results are cached per (t, S).
 *  4. THE BOUND. At every state a RELAXED matching asks: can the residual (simple sources only) and every later pip and the hold-up be paid by the simple sources and the untapped multi sources, each of whose units is a node usable on its own at any payment where some variant of it can pay more than that unit's index of the payment's pips at once, with the union of the variant's colours when that variant cannot pay all of its units together? The relaxation only gives a source MORE options than the real one (it drops that a source taps once at one payment, with one variant), so a no is a real no. It only ever cuts a state; it never answers yes.
 *  5. THE SHORTCUT (yes only). When the relaxed matching, read back, gives every untapped multi source only the hold-up, or pips of ONE payment that one of its variants pays together, it is a real payment, and the state answers yes.
 *  6. THE HOLD VALUE reads the unfiltered `variantsOf`, so a source that makes nothing at any payment, or taps only at a payment with no pips, still counts for the hold-up.
 *  No budget: the memo is on the state and the state space is finite. */
import { variantsOf, type PaySource, type PayStep } from "./pay-ledger.js";

/** TEST-ONLY counters. */
export interface SepStats { states?: number; memoHits?: number; kuhn?: number; bounds?: number; boundCuts?: number; transitions?: number; setsTried?: number; multiClasses?: number; simple?: number; shortcuts?: number }
/** TEST-ONLY switches: the answer must not depend on either (the bound only cuts, the shortcut only says yes). */
export interface SepOpts { stats?: SepStats; bound?: boolean; shortcut?: boolean }
type Mask = number | "any";
interface Pip { t: number; mask: Mask; adj: number }   // adj: id of the set of simple sources that can pay it

const coversV = (a: readonly number[], b: readonly number[]): boolean => {   // every unit of b fits a distinct unit of a with a superset of its colours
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
};

export function sepPayable(steps: readonly PayStep[], hold: { board: readonly PaySource[]; mana: number }, opts?: SepOpts): boolean {
  const nb = steps.length, H = Math.max(0, hold.mana), st = opts?.stats, useBound = opts?.bound !== false;
  // SOURCES: per key, the undominated non-empty variants at each payment, and the hold value.
  const byKey = new Map<string, { vars: number[][][]; w: number }>();
  const get = (k: string) => { let r = byKey.get(k); if (!r) { r = { vars: steps.map(() => []), w: 0 }; byKey.set(k, r); } return r; };
  steps.forEach((s, t) => {
    if (s.pips.length === 0) return;                       // a tap at a payment with no pip pays nothing
    for (const x of s.board) {
      const seen = new Map<string, number[]>();
      for (const v of variantsOf(x)) if (v.length > 0) { const sv = [...v].sort((a, b) => a - b); seen.set(sv.join(","), sv); }
      const vs = [...seen.values()];
      get(x.key).vars[t] = vs.filter((v, i) => !vs.some((o, j) => j !== i && coversV(o, v) && !(coversV(v, o) && j > i)));
    }
  });
  if (H > 0) for (const x of hold.board) get(x.key).w = variantsOf(x).reduce((a, v) => Math.max(a, v.length), 0);
  // SIMPLE sources: one node each. reach[t] = -1 (cannot tap there) or the colours of its one unit; reach[nb] >= 0 when it holds one up.
  const simple: Int32Array[] = [];
  const cls = new Map<string, { n: number; vars: number[][][]; w: number; relax: Int32Array[]; maxLen: number }>();
  for (const r of byKey.values()) {
    const maxLen = r.vars.reduce((a, vs) => vs.reduce((b, v) => Math.max(b, v.length), a), 0);
    if (maxLen === 0 && r.w === 0) continue;
    if (maxLen <= 1 && r.w <= 1) {
      const row = new Int32Array(nb + 1).fill(-1);
      r.vars.forEach((vs, t) => { for (const v of vs) row[t] = row[t]! < 0 ? v[0]! : row[t]! | v[0]!; });
      if (r.w === 1) row[nb] = 0;
      simple.push(row);
      continue;
    }
    const sig = JSON.stringify([r.vars, r.w]);
    const c = cls.get(sig);
    if (c) { c.n++; continue; }
    const relax: Int32Array[] = [];
    cls.set(sig, { n: 1, vars: r.vars, w: r.w, relax, maxLen });
  }
  const C = [...cls.values()];
  const NS = simple.length;
  if (st) { st.multiClasses = C.length; st.simple = NS; }
  // PIPS, each with the id of its simple-adjacency set.
  const adjIds = new Map<string, number>();
  const adjOf = (t: number, mask: Mask): number => {
    let key = "";
    for (let s = 0; s < NS; s++) { const r = simple[s]![t]!; if (r >= 0 && (mask === "any" || (r & mask) !== 0)) key += s + ","; }
    let id = adjIds.get(key);
    if (id === undefined) { id = key === "" ? -1 : adjIds.size; adjIds.set(key, id); }
    return id;
  };
  const stepPips: Pip[][] = steps.map((s, t) => s.pips.map((mask) => ({ t, mask, adj: adjOf(t, mask) })));
  const holdPip: Pip = { t: nb, mask: "any", adj: adjOf(nb, "any") };

  // KUHN: can every pip be paid, each by its own node? `simpleOnly` pips (residual) see the first NS nodes only.
  const kuhn = (pips: readonly Pip[], nSimpleOnly: number, extra: readonly Int32Array[], out?: { owner?: Int32Array }): boolean => {
    if (st) st.kuhn = (st.kuhn ?? 0) + 1;
    const N = NS + extra.length;
    if (pips.length > N) return false;
    const owner = new Int32Array(N).fill(-1), tried = new Int32Array(N);
    let stamp = 0;
    const place = (p: number): boolean => {
      const pip = pips[p]!;
      const lim = p < nSimpleOnly ? NS : N;
      for (let u = 0; u < lim; u++) {
        if (tried[u] === stamp) continue;
        const r = (u < NS ? simple[u]! : extra[u - NS]!)[pip.t]!;
        if (r < 0 || (pip.mask !== "any" && (r & pip.mask) === 0)) continue;
        tried[u] = stamp;
        if (owner[u]! < 0 || place(owner[u]!)) { owner[u] = p; return true; }
      }
      return false;
    };
    for (let p = 0; p < pips.length; p++) { stamp++; if (!place(p)) return false; }
    if (out) out.owner = owner;
    return true;
  };
  const anyLast = (a: Pip, b: Pip): number => Number(a.mask === "any") - Number(b.mask === "any");
  const futurePips: Pip[][] = [];   // futurePips[t]: the pips of payments t.., coloured first, then H hold pips
  for (let t = 0; t <= nb; t++) futurePips.push([...stepPips.slice(t).flat().sort(anyLast), ...Array.from({ length: H }, () => holdPip)]);

  // NO MULTI SOURCE: one matching.
  if (C.length === 0) return kuhn(futurePips[0]!, 0, []);

  // THE TRANSITIONS of payment t, lazily, by the multiset of (class, variant) tapped: which pip multisets can those units pay.
  interface Item { ci: number; units: number[] }
  const items: Item[][] = steps.map((_, t) => C.flatMap((c, ci) => c.vars[t]!.map((units) => ({ ci, units }))));
  const types: { mask: Mask; pips: Pip[] }[][] = stepPips.map((ps) => {
    const m = new Map<Mask, Pip[]>();
    for (const p of ps) { const l = m.get(p.mask); if (l) l.push(p); else m.set(p.mask, [p]); }
    return [...m.entries()].map(([mask, pips]) => ({ mask, pips }));
  });
  /** The most pips of the given type counts these units pay. */
  const maxPaid = (t: number, units: readonly number[], q: readonly number[]): number => {
    const ty = types[t]!;
    const masks: Mask[] = [];
    q.forEach((n, i) => { for (let k = 0; k < n; k++) masks.push(ty[i]!.mask); });
    const owner = new Array<number>(units.length).fill(-1);
    const place = (p: number, tried: boolean[]): boolean => {
      const mask = masks[p]!;
      for (let u = 0; u < units.length; u++) {
        if (tried[u] || (mask !== "any" && (units[u]! & mask) === 0)) continue;
        tried[u] = true;
        if (owner[u]! < 0 || place(owner[u]!, tried)) { owner[u] = p; return true; }
      }
      return false;
    };
    let n = 0;
    for (let p = 0; p < masks.length; p++) if (place(p, [])) n++;
    return n;
  };
  // RELAXED nodes of one source of a class (the bound): unit k usable on its own, at any payment t where a variant can pay MORE than k of t's pips at once, and for the hold-up when k < w.
  // A variant all of whose units can pay together keeps its units' own colours (unit k -> node k); one that cannot (it pays c < its length) gives its first c nodes the union of its colours.
  for (const c of C) {
    const full = (t: number): number[] => types[t]!.map((x) => x.pips.length);
    for (let k = 0; k < Math.max(c.maxLen, c.w); k++) {
      const row = new Int32Array(nb + 1).fill(-1);
      c.vars.forEach((vs, t) => {
        for (const v of vs) {
          const cap = maxPaid(t, v, full(t));
          if (k >= cap) continue;
          const m = cap === v.length ? v[k]! : v.reduce((a, b) => a | b, 0);
          row[t] = row[t]! < 0 ? m : row[t]! | m;
        }
      });
      if (k < c.w) row[nb] = 0;
      c.relax.push(row);
    }
  }
  const paysMasks = (units: readonly number[], masks: readonly Mask[]): boolean => {
    if (units.length < masks.length) return false;
    const owner = new Array<number>(units.length).fill(-1);
    const place = (p: number, tried: boolean[]): boolean => {
      const mask = masks[p]!;
      for (let u = 0; u < units.length; u++) { if (tried[u] || (mask !== "any" && (units[u]! & mask) === 0)) continue; tried[u] = true; if (owner[u]! < 0 || place(owner[u]!, tried)) { owner[u] = p; return true; } }
      return false;
    };
    for (let p = 0; p < masks.length; p++) if (!place(p, [])) return false;
    return true;
  };
  interface SetInfo { rank: number; qs: number[][] }
  const setMemo: Map<string, SetInfo>[] = steps.map(() => new Map());
  /** For the tapped multiset `sel` (item indices, non-decreasing) at t: its rank, and the MAXIMAL pip-count vectors it pays for which every source of it is needed. */
  const setInfo = (t: number, sel: readonly number[]): SetInfo => {
    const key = sel.join(",");
    let info = setMemo[t]!.get(key);
    if (info) return info;
    if (st) st.setsTried = (st.setsTried ?? 0) + 1;
    const ty = types[t]!, it = items[t]!;
    const full = ty.map((x) => x.pips.length);
    const unitsOf = (s: readonly number[]): number[] => s.flatMap((i) => it[i]!.units);
    const U = unitsOf(sel);
    const rank = maxPaid(t, U, full);
    const qs: number[][] = [];
    const total = (q: readonly number[]): number => q.reduce((a, b) => a + b, 0);
    const paysAll = (units: readonly number[], q: readonly number[]): boolean => units.length >= total(q) && maxPaid(t, units, q) === total(q);
    const subs = sel.map((_, k) => (k > 0 && sel[k] === sel[k - 1] ? null : unitsOf(sel.filter((_, j) => j !== k))));
    const q = full.map(() => 0);
    const walk = (i: number): void => {
      if (i === ty.length) {
        if (!paysAll(U, q)) return;
        for (let j = 0; j < ty.length; j++) if (q[j]! < full[j]!) { q[j]!++; const more = paysAll(U, q); q[j]!--; if (more) return; }   // not maximal
        for (const s of subs) if (s && paysAll(s, q)) return;                                                                          // a source is not needed
        qs.push(q.slice());
        return;
      }
      for (let n = full[i]!; n >= 0; n--) { q[i] = n; walk(i + 1); }
      q[i] = 0;
    };
    walk(0);
    info = { rank, qs };
    setMemo[t]!.set(key, info);
    return info;
  };

  const memo = new Map<string, boolean>();
  const go = (t: number, tapped: readonly number[], resid: readonly Pip[]): boolean => {
    while (t < nb && stepPips[t]!.length === 0) t++;
    const key = `${t}:${tapped.join(".")}:${resid.map((p) => p.adj).sort((a, b) => a - b).join(".")}`;
    const known = memo.get(key);
    if (known !== undefined) { if (st) st.memoHits = (st.memoHits ?? 0) + 1; return known; }
    if (st) st.states = (st.states ?? 0) + 1;
    let ok: boolean;
    if (t === nb) {
      let need = H;
      for (let ci = 0; ci < C.length && need > 0; ci++) need -= (C[ci]!.n - tapped[ci]!) * C[ci]!.w;
      const pips = resid.slice();
      for (let k = 0; k < need; k++) pips.push(holdPip);
      ok = kuhn(pips, pips.length, []);
    } else {
      ok = true;
      if (useBound) {
        // BOUND (necessary): residual pips by simple sources; every later pip and the hold-up by simple sources or by the untapped multi sources' units, each usable on its own.
        const extra: Int32Array[] = [];
        const members: number[] = [];   // class of each untapped multi source, in node order
        for (let ci = 0; ci < C.length; ci++) for (let k = C[ci]!.n - tapped[ci]!; k > 0; k--) { members.push(ci); for (const row of C[ci]!.relax) extra.push(row); }
        if (st) st.bounds = (st.bounds ?? 0) + 1;
        const all = [...resid, ...futurePips[t]!];
        const out: { owner?: Int32Array } = {};
        ok = kuhn(all, resid.length, extra, out);
        if (!ok && st) st.boundCuts = (st.boundCuts ?? 0) + 1;
        // SHORTCUT (yes only): the relaxed matching is a real payment when every untapped multi source is used by the hold-up only, or at ONE payment by pips one of its variants pays together.
        if (ok && opts?.shortcut !== false) {
          let at = NS, real = true;
          for (const ci of members) {
            const c = C[ci]!;
            let step = -1, held = false, mixed = false;
            const want: Mask[] = [];
            for (let k = 0; k < c.relax.length; k++) { const pi = out.owner![at + k]!; if (pi < 0) continue; const p = all[pi]!; if (p.t === nb) held = true; else { if (step >= 0 && step !== p.t) mixed = true; step = p.t; want.push(p.mask); } }
            at += c.relax.length;
            if (step < 0) continue;
            if (mixed || held || !c.vars[step]!.some((v) => paysMasks(v, want))) { real = false; break; }
          }
          if (real) { if (st) st.shortcuts = (st.shortcuts ?? 0) + 1; memo.set(key, true); return true; }
        }
      }
      if (ok) {
        const ty = types[t]!, it = items[t]!, np = stepPips[t]!.length;
        const sel: number[] = [];
        const next = tapped.slice();
        const tryQs = (info: SetInfo): boolean => {
          for (const q of info.qs) {
            const r2 = resid.slice();
            let dead = false;
            for (let i = 0; i < ty.length && !dead; i++) for (let k = q[i]!; k < ty[i]!.pips.length; k++) { const p = ty[i]!.pips[k]!; if (p.adj < 0) { dead = true; break; } r2.push(p); }
            if (dead) continue;
            if (st) st.transitions = (st.transitions ?? 0) + 1;
            if (go(t + 1, next, r2)) return true;
          }
          return false;
        };
        const grow = (from: number, rank: number): boolean => {
          if (sel.length >= np) return false;
          for (let i = from; i < it.length; i++) {
            const ci = it[i]!.ci;
            if (next[ci]! >= C[ci]!.n) continue;
            sel.push(i);
            const info = setInfo(t, sel);
            if (info.rank > rank) {             // a source that does not raise the rank is never needed
              next[ci]!++;
              const hit = tryQs(info) || grow(i, info.rank);
              next[ci]!--;
              if (hit) { sel.pop(); return true; }
            }
            sel.pop();
          }
          return false;
        };
        ok = tryQs(setInfo(t, [])) || grow(0, 0);
      }
    }
    memo.set(key, ok);
    return ok;
  };
  return go(0, C.map(() => 0), []);
}
