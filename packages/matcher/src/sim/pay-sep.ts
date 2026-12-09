/** THE ONE-PHASE-PER-PAYMENT ASK, ANSWERED EXACTLY AND CHEAPLY (sim event-engine unit E2, #2001; owner ruling 2026-12-09). `sepPayable(steps, hold)` means `poolPayable(steps.map((x, i) => ({ ...x, phase: i })), hold)` and nothing else: every pip of every payment paid, then `hold.mana` held up, where mana made
 *  while paying payment t can pay ONLY payment t (CR 106.4, CR 500.5: the pool empties between steps and phases), each source taps at most once in the whole sequence, a tap at t needs the source on t's board and makes one of `variantsOf`, and the hold-up counts the most units a still-untapped source of the hold board can make, as generic
 *  (read off `pay-pool.ts`: a source with no unit makes nothing anywhere; the hold-up is asked only when `hold.mana > 0`).
 *  WHY NOT `poolPayable`: with every payment its own phase the sources have options at many payments and its search over distributions of source classes explodes (one Eldrazi board, 7 payments and 16 sources: over 400 s and 5 GB). The product never asks this; only the E2 gate's float proof does.
 *  THE ALGORITHM. Nothing is carried, so the state between payments is only WHICH SOURCES ARE TAPPED. Sources with the same row on every board (and the hold board) are interchangeable (as `refSym` has them), so the state is how many of each class are tapped. At payment t the transition is a set of untapped sources, each with a variant, whose units pay t's pips
 *  (a bipartite matching, a unit paying a pip when their colours meet or the pip is "any"). Only MINIMAL sets are tried: a set is dropped when taking out one source still pays t. EXACT: take any legal payment and untap every source none of whose units pays a pip; the tapped set shrinks, so every later payment has at least the sources it had and the hold-up at least the units it had; repeating
 *  gives a minimal set at each payment (and a minimal set has at most as many sources as t has pips). Memoised on (t, tapped counts); no budget. */
import { variantsOf, type PaySource, type PayStep } from "./pay-ledger.js";

export interface SepOpts { /** TEST-ONLY: counts the states searched. */ stats?: { states: number } }

export function sepPayable(steps: readonly PayStep[], hold: { board: readonly PaySource[]; mana: number }, opts?: SepOpts): boolean {
  const nb = steps.length;
  const boards = [...steps.map((s) => s.board), hold.board];
  // CLASSES: sources with the same row on every board.
  const rows = new Map<string, (PaySource | null)[]>();
  boards.forEach((b, bi) => { for (const x of b) { let r = rows.get(x.key); if (!r) { r = boards.map(() => null); rows.set(x.key, r); } r[bi] = x; } });
  const cls = new Map<string, { n: number; row: (PaySource | null)[] }>();
  for (const r of rows.values()) {
    // With no hold-up the hold board's row is never read, so it does not split a class.
    const sig = JSON.stringify(r.map((x, bi) => (x && (bi < nb || hold.mana > 0) ? [x.mana, x.colors, x.bonus ?? []] : x ? 1 : null)));
    const c = cls.get(sig);
    if (c) c.n++; else cls.set(sig, { n: 1, row: r });
  }
  const C = [...cls.values()];
  // The distinct non-empty variants of each class at each payment; the most units it can make for the hold-up.
  const variants: number[][][][] = C.map((c) => c.row.slice(0, nb).map((x) => {
    if (!x) return [];
    const seen = new Map<string, number[]>();
    for (const v of variantsOf(x)) if (v.length > 0) seen.set([...v].sort((a, b) => a - b).join(","), v);
    return [...seen.values()];
  }));
  const holdBest: number[] = C.map((c) => { const x = c.row[nb]; return x && hold.mana > 0 ? variantsOf(x).reduce((a, v) => Math.max(a, v.length), 0) : 0; });
  const allowed = (t: number, units: readonly number[]): boolean => units.length >= steps[t]!.pips.length;

  // Can these units pay these pips (each unit one pip)? Memoised on (t, sorted units).
  const payMemo = new Map<string, boolean>();
  const pays = (t: number, units: readonly number[]): boolean => {
    const pips = steps[t]!.pips;
    if (units.length < pips.length) return false;
    if (pips.length === 0) return true;
    const key = `${t}|${units.slice().sort((a, b) => a - b).join(",")}`;
    let v = payMemo.get(key);
    if (v === undefined) {
      const owner = new Array<number>(units.length).fill(-1);
      const place = (p: number, tried: boolean[]): boolean => {
        const mask = pips[p]!;
        for (let u = 0; u < units.length; u++) {
          if (tried[u] || (mask !== "any" && (units[u]! & mask) === 0)) continue;
          tried[u] = true;
          if (owner[u]! < 0 || place(owner[u]!, tried)) { owner[u] = p; return true; }
        }
        return false;
      };
      v = true;
      for (let p = 0; p < pips.length && v; p++) v = place(p, []);
      payMemo.set(key, v);
    }
    return v;
  };

  const memo = new Map<string, boolean>();
  const go = (t: number, tapped: readonly number[]): boolean => {
    if (t === nb) {
      if (hold.mana <= 0) return true;
      let sum = 0;
      for (let ci = 0; ci < C.length; ci++) sum += (C[ci]!.n - tapped[ci]!) * holdBest[ci]!;
      return sum >= hold.mana;
    }
    const key = `${t}:${tapped.join(".")}`;
    const known = memo.get(key);
    if (known !== undefined) return known;
    if (opts?.stats) opts.stats.states++;
    const need = steps[t]!.pips.length;
    let ok = false;
    if (need === 0) ok = go(t + 1, tapped);
    else {
      // Picks: the units of each tapped source, with the class it came from.
      const picked: { ci: number; units: number[] }[] = [];
      const finish = (): boolean => {
        const flat = picked.flatMap((p) => p.units);
        if (!allowed(t, flat) || !pays(t, flat)) return false;
        // Minimal: no single source can be left out.
        for (let k = 0; k < picked.length; k++) if (pays(t, picked.flatMap((p, j) => (j === k ? [] : p.units)))) return false;
        const next = tapped.slice();
        for (const p of picked) next[p.ci] = next[p.ci]! + 1;
        return go(t + 1, next);
      };
      // Choose, class by class, how many sources of it tap each variant.
      const pick = (ci: number, vi: number, left: number): boolean => {
        if (ci === C.length) return finish();
        const vs = variants[ci]![t]!;
        if (vi >= vs.length) return pick(ci + 1, 0, left);
        const free = C[ci]!.n - tapped[ci]! - picked.filter((p) => p.ci === ci).length;
        // Take c sources at variant vi (c = 0 .. min(free, left)); the last variant of the class takes what the others left.
        for (let c = 0; c <= Math.min(free, left); c++) {
          for (let j = 0; j < c; j++) picked.push({ ci, units: vs[vi]! });
          const hit = pick(ci, vi + 1, left - c);
          picked.length -= c;
          if (hit) return true;
        }
        return false;
      };
      ok = pick(0, 0, need);
    }
    memo.set(key, ok);
    return ok;
  };
  return go(0, C.map(() => 0));
}
