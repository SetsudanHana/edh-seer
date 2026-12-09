/** THE EXPLICIT-TAP REFERENCE AT THE LEVEL THE ENGINE ASKS ITS QUESTION (sim event-engine unit E2, Amendment 5 of #2001, item (f)): the boards of each payment and of the hold-up, as `PoolStep`s carry them, and the same question as `pay-pool.ts`, answered by the naive step-by-step model of `pay-reference.ts` (each source tapped into an explicit pool at some payment, the pool emptied between phases, each mana paying one pip) with NO matching.
 *  It shares no code with `pay-pool.ts` / `pay-ledger.ts` / `pay-reference.ts` (the types are written out again; the engine's `PaySource` and `PoolStep` fit them structurally) and is PINNED to `pay-reference.ts` by the fuzz (`pay-fuzz.test.ts`): on every random turn it answers as `referencePayable` does. It is exponential, so it takes a time limit and may answer `undefined` (undecided).
 *  `refNaive`: every subset of the untapped sources at every payment, memoised on (payment, tapped set, pool). `refSym`: the same search with sources that have the SAME row on every board interchangeable, so the state is how many of each class are tapped (the real boards hold many identical lands).
 *  CR 106.4: "Each player's mana pool empties at the end of each step and phase" and CR 500.5. */
export interface Src { key: string; mana: number; colors: number; bonus?: readonly { colors: number; ifColourless: boolean }[] }
export interface Step { board: readonly Src[]; pips: readonly (number | "any")[]; phase?: number }
const BITS = [1, 2, 4, 8, 16, 32];
const bitsOf = (m: number): number[] => BITS.map((b, i) => ((m & b) !== 0 ? i : -1)).filter((i) => i >= 0);
class Over extends Error {}
/** Seven pool slots: the six colours, then units of NO type (a source whose colour mask is 0; owner 2026-12-09), which pay generic pips only. */
const Z = (): number[] => [0, 0, 0, 0, 0, 0, 0];
const k6 = (v: number[]): string => v.join(",");
/** Every pool one tap can add: each of `mana` units one colour of the mask; a static bonus adds one unit of its colours; a colourless-conditional bonus adds one only if a unit of the tap is {C}. */
function tapOutcomes(s: Src): number[][] {
  const cols = bitsOf(s.colors).length === 0 ? [6] : bitsOf(s.colors);
  const out = new Map<string, number[]>();
  const stat = (s.bonus ?? []).filter((b) => !b.ifColourless), cond = (s.bonus ?? []).filter((b) => b.ifColourless);
  const plain: number[][] = [];
  const rec = (left: number, from: number, v: number[]): void => { if (left === 0) { plain.push([...v]); return; } for (let c = from; c < cols.length; c++) { v[cols[c]!]!++; rec(left - 1, c, v); v[cols[c]!]!--; } };
  rec(Math.max(0, s.mana), 0, Z());
  for (const p of plain) {
    const fires = [...stat, ...(p[5]! > 0 ? cond : [])];
    const add = (i: number, v: number[]): void => { if (i === fires.length) { out.set(k6(v), [...v]); return; } for (const c of bitsOf(fires[i]!.colors)) { v[c]!++; add(i + 1, v); v[c]!--; } };
    add(0, [...p]);
  }
  return [...out.values()];
}
const maxUnits = (s: Src): number => tapOutcomes(s).reduce((a, v) => Math.max(a, v.reduce((x, y) => x + y, 0)), 0);
function leftovers(pips: readonly (number | "any")[], pool: number[]): number[][] {
  const out = new Map<string, number[]>();
  const col = pips.filter((p): p is number => p !== "any"), gen = pips.length - col.length;
  const left = [...pool];
  const generic = (n: number, from: number): void => { if (n === 0) { out.set(k6(left), [...left]); return; } for (let at = from; at < 7; at++) { if (left[at]! <= 0) continue; left[at]!--; generic(n - 1, at); left[at]!++; } };
  const go = (i: number): void => { if (i === col.length) { generic(gen, 0); return; } for (const at of bitsOf(col[i]!)) { if (left[at]! <= 0) continue; left[at]!--; go(i + 1); left[at]!++; } };
  go(0);
  return [...out.values()];
}
const sumPools = (a: number[][], b: number[][]): number[][] => { const m = new Map<string, number[]>(); for (const x of a) for (const y of b) { const v = x.map((n, i) => n + y[i]!); m.set(k6(v), v); } return [...m.values()]; };

export function refNaive(steps: readonly Step[], hold: { board: readonly Src[]; mana: number }, budget: number, wallMs = 1000): { ok: boolean | undefined; ops: number } {
  const keys: string[] = []; const idx = new Map<string, number>();
  for (const b of [...steps.map((s) => s.board), hold.board]) for (const x of b) if (!idx.has(x.key)) { idx.set(x.key, keys.length); keys.push(x.key); }
  if (keys.length > 30) return { ok: undefined, ops: 0 };
  let ops = 0; const deadline = performance.now() + wallMs; const memo = new Map<string, boolean>();
  const outc = new Map<Src, number[][]>(); const oc = (s: Src): number[][] => { let o = outc.get(s); if (!o) { o = tapOutcomes(s); outc.set(s, o); } return o; };
  const go = (i: number, mask: number, pool: number[]): boolean => {
    const key = `${i}:${mask}:${k6(pool)}`; const known = memo.get(key); if (known !== undefined) return known;
    let ok = false;
    if (i === steps.length) ok = hold.board.filter((x) => (mask & (1 << idx.get(x.key)!)) === 0).reduce((n, x) => n + maxUnits(x), 0) >= hold.mana;
    else {
      const carried = i > 0 && (steps[i - 1]!.phase ?? 0) !== (steps[i]!.phase ?? 0) ? Z() : pool;
      const avail = steps[i]!.board.filter((x) => (mask & (1 << idx.get(x.key)!)) === 0 && (x.mana > 0 || (x.bonus?.length ?? 0) > 0));
      for (let sub = 0; sub < 2 ** avail.length && !ok; sub++) {
        if (++ops > budget || (ops % 512 === 0 && performance.now() > deadline)) throw new Over();
        let m = mask; let pools: number[][] = [Z()];
        avail.forEach((x, bit) => { if (sub & (1 << bit)) { m |= 1 << idx.get(x.key)!; pools = sumPools(pools, oc(x)); } });
        for (const added of pools) {
          ops++;
          const now = carried.map((n, t) => n + added[t]!);
          for (const rest of leftovers(steps[i]!.pips, now)) { if (++ops > budget) throw new Over(); if (go(i + 1, m, rest)) { ok = true; break; } }
          if (ok) break;
        }
      }
    }
    memo.set(key, ok); return ok;
  };
  try { return { ok: go(0, 0, Z()), ops }; } catch (e) { if (e instanceof Over) return { ok: undefined, ops }; throw e; }
}

/** The same explicit search; sources with the same row on EVERY board (same presence, amount, colours and bonus on each step board and on the hold board) are interchangeable, so the state is how many of each class are tapped. */
export function refSym(steps: readonly Step[], hold: { board: readonly Src[]; mana: number }, budget: number, wallMs = 1000): { ok: boolean | undefined; ops: number; classes: number } {
  const boards = [...steps.map((s) => s.board), hold.board];
  const rows = new Map<string, (Src | null)[]>();
  boards.forEach((b, bi) => { for (const x of b) { let r = rows.get(x.key); if (!r) { r = boards.map(() => null); rows.set(x.key, r); } r[bi] = x; } });
  const cls = new Map<string, { n: number; row: (Src | null)[] }>();
  for (const r of rows.values()) { const sig = JSON.stringify(r.map((x) => (x ? [x.mana, x.colors, x.bonus ?? []] : null))); const c = cls.get(sig); if (c) c.n++; else cls.set(sig, { n: 1, row: r }); }
  const C = [...cls.values()];
  let ops = 0; const deadline = performance.now() + wallMs; const memo = new Map<string, boolean>();
  const outc = new Map<Src, number[][]>(); const oc = (s: Src): number[][] => { let o = outc.get(s); if (!o) { o = tapOutcomes(s); outc.set(s, o); } return o; };
  const multi = new Map<string, number[][]>();
  const tapsOf = (s: Src, c: number, id: string): number[][] => { const k = `${id}:${c}`; let v = multi.get(k); if (!v) { v = [Z()]; for (let j = 0; j < c; j++) v = sumPools(v, oc(s)); multi.set(k, v); } return v; };
  const go = (i: number, tapped: number[], pool: number[]): boolean => {
    const key = `${i}:${tapped.join(".")}:${k6(pool)}`; const known = memo.get(key); if (known !== undefined) return known;
    let ok = false;
    if (i === steps.length) ok = C.reduce((n, c, ci) => n + (c.row[steps.length] ? (c.n - tapped[ci]!) * maxUnits(c.row[steps.length]!) : 0), 0) >= hold.mana;
    else {
      const carried = i > 0 && (steps[i - 1]!.phase ?? 0) !== (steps[i]!.phase ?? 0) ? Z() : pool;
      const pick = (ci: number, t: number[], pools: number[][]): boolean => {
        if (++ops > budget || (ops % 512 === 0 && performance.now() > deadline)) throw new Over();
        if (ci === C.length) {
          for (const added of pools) { ops++; const now = carried.map((n, k) => n + added[k]!); for (const rest of leftovers(steps[i]!.pips, now)) { if (++ops > budget) throw new Over(); if (go(i + 1, t, rest)) return true; } }
          return false;
        }
        const s = C[ci]!.row[i];
        const free = s && (s.mana > 0 || (s.bonus?.length ?? 0) > 0) ? C[ci]!.n - tapped[ci]! : 0;
        for (let c = 0; c <= free; c++) { const t2 = c === 0 ? t : t.map((x, k) => (k === ci ? x + c : x)); if (pick(ci + 1, t2, c === 0 ? pools : sumPools(pools, tapsOf(s!, c, `${ci}@${i}`)))) return true; }
        return false;
      };
      ok = pick(0, tapped, [Z()]);
    }
    memo.set(key, ok); return ok;
  };
  try { return { ok: go(0, C.map(() => 0), Z()), ops, classes: C.length }; } catch (e) { if (e instanceof Over) return { ok: undefined, ops, classes: C.length }; throw e; }
}
