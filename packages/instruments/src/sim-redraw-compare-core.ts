/** G-REDRAW'S PURE HALF (rebuild E1b, #1999; spec section 4, "G-redraw"). No Mongo, no Node import.
 *
 *  E1b gives every game its own random streams, so every figure of every deck is drawn again. This reads the headline cells of the spec's G-move list under the old scheme (`streams: "run"`: one stream for the run) and the new one (`"perGame"`), per deck and arm, and asks of each cell whether the new value
 *  falls outside the old value's 95% interval. The old interval is Wilson's for a proportion and the order-statistic interval for a median (distribution-free: the median lies between the order statistics of rank n/2 -/+ 1.96 sqrt(n)/2 with probability about 95%).
 *
 *  THE GATE AS THE SPEC WORDS IT: the count of (deck, arm, cell) outside may not pass `allowed` = the 99% upper quantile of Binomial(N, 0.05) (so "5% + the binomial bound"). Rule `old` is that, literally. NOTE what it tests: the new value is itself a draw of the same size, so even when the
 *  two schemes agree the new value falls outside the OLD value's interval about 16.6% of the time (the difference of two draws has sqrt(2) times the spread of one). Rule `diff` widens the test to that: outside when |new - old| passes 1.96 sqrt(v_old + v_new); it is about 5% under no change. Both are printed. */

export const Z95 = 1.959964;

/** The 9 headline cells, in print order. `turn` is 1-indexed. */
export const CELLS = [
  { id: "mana>=6@T6", kind: "prop", turn: 6 },
  { id: "median-cards@T8", kind: "median", turn: 8 },
  { id: "doNothing(a)@T4", kind: "prop", turn: 4 },
  { id: "doNothing(a)@T8", kind: "prop", turn: 8 },
  { id: "doNothing(b)@T4", kind: "prop", turn: 4 },
  { id: "doNothing(b)@T8", kind: "prop", turn: 8 },
  { id: "held-mana-up@T8", kind: "prop", turn: 8 },
  { id: "lands-in-hand>=2@T5", kind: "prop", turn: 5 },
] as const;
export type CellId = (typeof CELLS)[number]["id"];

/** What a cell reads from a result: a count of games out of `n` (a proportion) or a histogram (`hist[k]` games with value k) for a median. */
export interface Cell { id: CellId; n: number; k?: number; hist?: number[] }
export interface ResultShape {
  trials: number;
  manaAt: number[][];
  cardsAvailable?: number[][];
  doNothing?: { nothingPayable: number[]; onlyHeldPayable: number[] };
  heldManaUp?: { answer: number[] };
  landsInHand?: { lands: number[][] };
}

const sum = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0);

/** The headline cells of one result (the histogram counters of the entry's product call). */
export function cellsOf(r: ResultShape): Cell[] {
  const n = r.trials;
  const need = <T>(v: T | undefined, what: string): T => { if (v === undefined) throw new Error(`result has no ${what}`); return v; };
  const dn = need(r.doNothing, "doNothing"), hm = need(r.heldManaUp, "heldManaUp"), li = need(r.landsInHand, "landsInHand"), ca = need(r.cardsAvailable, "cardsAvailable");
  return [
    { id: "mana>=6@T6", n, k: r.manaAt[5]!.filter((m) => m >= 6).length },
    { id: "median-cards@T8", n, hist: ca[7]! },
    { id: "doNothing(a)@T4", n, k: dn.nothingPayable[3]! },
    { id: "doNothing(a)@T8", n, k: dn.nothingPayable[7]! },
    { id: "doNothing(b)@T4", n, k: dn.onlyHeldPayable[3]! },
    { id: "doNothing(b)@T8", n, k: dn.onlyHeldPayable[7]! },
    { id: "held-mana-up@T8", n, k: hm.answer[7]! },
    { id: "lands-in-hand>=2@T5", n, k: sum(li.lands[4]!.slice(2)) },
  ];
}

/** Wilson's score interval for k of n. */
export function wilson(k: number, n: number, z = Z95): [number, number] {
  if (n <= 0) return [0, 1];
  const p = k / n, z2 = z * z, d = 1 + z2 / n;
  const c = (p + z2 / (2 * n)) / d, h = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / d;
  return [k === 0 ? 0 : Math.max(0, c - h), k === n ? 1 : Math.min(1, c + h)];
}

/** The value at 1-indexed rank `r` (clamped) of the sorted sample a histogram stands for. */
export function rankValue(hist: readonly number[], r: number): number {
  let acc = 0;
  const total = sum(hist);
  const want = Math.min(Math.max(1, r), total);
  for (let v = 0; v < hist.length; v++) { acc += hist[v]!; if (acc >= want) return v; }
  return hist.length - 1;
}
/** The sample median of a histogram (the mean of the two middle values for an even count). */
export function medianOf(hist: readonly number[]): number {
  const n = sum(hist);
  return (rankValue(hist, Math.floor((n + 1) / 2)) + rankValue(hist, Math.floor(n / 2) + 1)) / 2;
}
/** The distribution-free 95% interval of the median: the values at ranks n/2 -/+ z sqrt(n)/2. */
export function medianInterval(hist: readonly number[], z = Z95): [number, number] {
  const n = sum(hist), h = (z * Math.sqrt(n)) / 2;
  return [rankValue(hist, Math.floor(n / 2 - h)), rankValue(hist, Math.ceil(n / 2 + h) + 1)];
}

/** log n! by summation (n is the number of comparisons, a few thousand). */
const logFact = (n: number): number => { let s = 0; for (let i = 2; i <= n; i++) s += Math.log(i); return s; };
/** The smallest m with P(X > m) <= 1 - q for X ~ Binomial(n, p): the count a run may not pass. */
export function binomialUpper(n: number, p: number, q = 0.99): number {
  const lf = logFact(n);
  let cdf = 0;
  for (let m = 0; m <= n; m++) {
    cdf += Math.exp(lf - logFact(m) - logFact(n - m) + m * Math.log(p) + (n - m) * Math.log(1 - p));
    if (cdf >= q) return m;
  }
  return n;
}

export interface Row {
  deck: string; arm: string; cell: CellId; old: number; now: number; lo: number; hi: number;
  /** Outside the old value's own 95% interval (rule `old`). */
  outOld: boolean;
  /** Outside by the two-draw test (rule `diff`); a median has no variance here, so it is outside when the new value is outside the old interval WIDENED by sqrt(2) around the old median. */
  outDiff: boolean;
}

const valueOf = (c: Cell): number => (c.hist ? medianOf(c.hist) : c.k! / c.n);

export function compareCells(deck: string, arm: string, old: readonly Cell[], now: readonly Cell[]): Row[] {
  return old.map((o, i) => {
    const w = now[i]!;
    if (o.id !== w.id) throw new Error(`cell order differs: ${o.id} against ${w.id}`);
    const ov = valueOf(o), nv = valueOf(w);
    if (o.hist) {
      const [lo, hi] = medianInterval(o.hist);
      const halfLo = ov - lo, halfHi = hi - ov;
      return { deck, arm, cell: o.id, old: ov, now: nv, lo, hi, outOld: nv < lo || nv > hi, outDiff: nv < ov - Math.SQRT2 * halfLo || nv > ov + Math.SQRT2 * halfHi };
    }
    const [lo, hi] = wilson(o.k!, o.n);
    const vo = (ov * (1 - ov)) / o.n, vn = (nv * (1 - nv)) / w.n;
    const sd = Math.sqrt(vo + vn);
    // Both draws at 0 or 1 (a deterministic cell): no spread, no difference to see unless they differ.
    return { deck, arm, cell: o.id, old: ov, now: nv, lo, hi, outOld: nv < lo || nv > hi, outDiff: sd === 0 ? nv !== ov : Math.abs(nv - ov) > Z95 * sd };
  });
}

export interface Summary { ok: boolean; lines: string[]; n: number; allowed: number; outOld: number; outDiff: number }
/** The gate: `rule` picks which count may not pass the allowance. `worst` decks are listed by their count outside under the gate's rule. */
export function summarise(rows: readonly Row[], rule: "old" | "diff", q = 0.99, worst = 10): Summary {
  const n = rows.length;
  const out = (r: Row): boolean => (rule === "old" ? r.outOld : r.outDiff);
  const outOld = rows.filter((r) => r.outOld).length, outDiff = rows.filter((r) => r.outDiff).length;
  const allowed = binomialUpper(n, 0.05, q);
  const lines: string[] = [];
  lines.push(`comparisons ${n} (deck x arm x cell); allowed ${allowed} = the ${Math.round(q * 100)}% upper quantile of Binomial(${n}, 0.05) (mean ${(n * 0.05).toFixed(1)})`);
  lines.push(`outside the OLD value's 95% interval (rule old, the spec's words): ${outOld} (${((100 * outOld) / n).toFixed(1)}%)`);
  lines.push(`outside by the two-draw test (rule diff, ~5% expected under no change): ${outDiff} (${((100 * outDiff) / n).toFixed(1)}%)`);
  const cells = [...new Set(rows.map((r) => r.cell))];
  for (const c of cells) {
    const rs = rows.filter((r) => r.cell === c);
    lines.push(`  ${c.padEnd(22)} old-rule ${String(rs.filter((r) => r.outOld).length).padStart(4)}/${rs.length}  diff-rule ${String(rs.filter((r) => r.outDiff).length).padStart(4)}/${rs.length}`);
  }
  const byDeck = new Map<string, number>();
  for (const r of rows) if (out(r)) byDeck.set(`${r.deck}`, (byDeck.get(`${r.deck}`) ?? 0) + 1);
  const ranked = [...byDeck].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, worst);
  lines.push(`worst decks by cells outside under rule ${rule} (of ${cells.length * 2} per deck):`);
  for (const [d, k] of ranked) lines.push(`  ${String(k).padStart(2)}  ${d}`);
  const ok = (rule === "old" ? outOld : outDiff) <= allowed;
  lines.push(`G-REDRAW (rule ${rule}): ${ok ? "WITHIN" : "EXCEEDED"} (${rule === "old" ? outOld : outDiff} against ${allowed})`);
  return { ok, lines, n, allowed, outOld, outDiff };
}

/** FNV-1a 32 over a string's UTF-16 units: a short fingerprint of one game's opening hand and library. */
export function fingerprint(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}
/** Games (0-indexed) whose opening fingerprints differ between two arms. */
export function openingMismatches(a: readonly number[], b: readonly number[]): number[] {
  const bad: number[] = [];
  for (let i = 0; i < Math.max(a.length, b.length); i++) if (a[i] !== b[i]) bad.push(i);
  return bad;
}
