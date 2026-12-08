/** G-REDRAW'S PURE HALF, r2 (rebuild E1b, #1999; owner ruling 2026-12-08, "G-redraw is an A/A gate"). No Mongo, no Node import.
 *
 *  E1b gives every game its own random streams, so every figure of every deck is drawn again. Three arms per deck and policy arm: OLD (`streams: "run"`, seed S), OLD' (`"run"`, seed S': pure reseed noise, the A/A arm) and NEW (`"perGame"`, seed S). Each of the 8 headline cells gets a
 *  two-sample z for NEW against OLD and for OLD' against OLD (pooled two-proportion for a proportion, Welch for the mean). The gate, all of which must hold: (1) no bias per cell-arm, (2) no excess of flagged cells over the reseed's, paired over decks, (3) the reseed's own flag rate inside
 *  the binomial band (else the TEST is broken: "TEST INVALID", never PASS), (4) every D1 falsifier passes (not computed here). The older rules (new outside the old value's 95% interval; the two-draw rule) were rejected by the owner and are gone. */

/** The 8 headline cells, in print order. `turn` is 1-indexed. `mean-cards@T8` replaced the median (integer medians could never fire). */
export const CELLS = [
  { id: "mana>=6@T6", kind: "prop", turn: 6 },
  { id: "mean-cards@T8", kind: "mean", turn: 8 },
  { id: "doNothing(a)@T4", kind: "prop", turn: 4 },
  { id: "doNothing(a)@T8", kind: "prop", turn: 8 },
  { id: "doNothing(b)@T4", kind: "prop", turn: 4 },
  { id: "doNothing(b)@T8", kind: "prop", turn: 8 },
  { id: "held-mana-up@T8", kind: "prop", turn: 8 },
  { id: "lands-in-hand>=2@T5", kind: "prop", turn: 5 },
] as const;
export type CellId = (typeof CELLS)[number]["id"];

/** What a cell reads from a result: a count `k` of `n` games (a proportion), or for the mean the games' `sum` and `sumSq` of the value. */
export interface Cell { id: CellId; n: number; k?: number; sum?: number; sumSq?: number }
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
  const hist = ca[7]!;
  let s1 = 0, s2 = 0;
  for (let v = 0; v < hist.length; v++) { s1 += v * hist[v]!; s2 += v * v * hist[v]!; }
  return [
    { id: "mana>=6@T6", n, k: r.manaAt[5]!.filter((m) => m >= 6).length },
    { id: "mean-cards@T8", n: sum(hist), sum: s1, sumSq: s2 },
    { id: "doNothing(a)@T4", n, k: dn.nothingPayable[3]! },
    { id: "doNothing(a)@T8", n, k: dn.nothingPayable[7]! },
    { id: "doNothing(b)@T4", n, k: dn.onlyHeldPayable[3]! },
    { id: "doNothing(b)@T8", n, k: dn.onlyHeldPayable[7]! },
    { id: "held-mana-up@T8", n, k: hm.answer[7]! },
    { id: "lands-in-hand>=2@T5", n, k: sum(li.lands[4]!.slice(2)) },
  ];
}

/** Pooled two-proportion z of (k2/n2) - (k1/n1); 0 when the pooled p is 0 or 1 (no spread, no difference). */
export function zProp(k1: number, n1: number, k2: number, n2: number): number {
  const p = (k1 + k2) / (n1 + n2);
  if (p <= 0 || p >= 1) return 0;
  return (k2 / n2 - k1 / n1) / Math.sqrt(p * (1 - p) * (1 / n1 + 1 / n2));
}
/** Welch z of mean2 - mean1 from n, sum and sum of squares (sample variances, n - 1). Both variances 0: 0 when the means are equal, else the difference is certain and |z| is Infinity (signed). */
export function zWelch(n1: number, s1: number, q1: number, n2: number, s2: number, q2: number): number {
  const m1 = s1 / n1, m2 = s2 / n2;
  const v1 = Math.max(0, (q1 - (s1 * s1) / n1) / (n1 - 1)), v2 = Math.max(0, (q2 - (s2 * s2) / n2) / (n2 - 1));
  const se2 = v1 / n1 + v2 / n2;
  // Integer sums make the zero-variance case exact; a rounding residue below 1e-12 of the mean square counts as zero.
  if (se2 <= 1e-12 * Math.max(1, m1 * m1, m2 * m2) / Math.max(n1, n2)) return m1 === m2 ? 0 : m2 > m1 ? Infinity : -Infinity;
  return (m2 - m1) / Math.sqrt(se2);
}
/** Does the comparison carry information about the test? A proportion: the pooled p strictly between 0 and 1. The mean: some arm has variance above 0. Where neither arm varies, z is 0 by definition and counting it as a non-flag would bias the A/A flag rate low (owner-delegated, 2026-12-08). */
export function testableCell(old: Cell, now: Cell): boolean {
  if (old.k !== undefined) { const p = (old.k + now.k!) / (old.n + now.n); return p > 0 && p < 1; }
  const v = (n: number, s1: number, q: number): number => Math.max(0, (q - (s1 * s1) / n) / (n - 1));
  return v(old.n, old.sum!, old.sumSq!) > 0 || v(now.n, now.sum!, now.sumSq!) > 0;
}
/** z of `now` against `old` for one cell: positive when `now` is the larger. */
export function zCell(old: Cell, now: Cell): number {
  if (old.id !== now.id) throw new Error(`cell order differs: ${old.id} against ${now.id}`);
  if (old.k !== undefined) return zProp(old.k, old.n, now.k!, now.n);
  return zWelch(old.n, old.sum!, old.sumSq!, now.n, now.sum!, now.sumSq!);
}

/** log n! by summation (n is the number of comparisons, a few thousand). */
const logFact = (n: number): number => { let s = 0; for (let i = 2; i <= n; i++) s += Math.log(i); return s; };
/** The smallest m with P(X <= m) >= q for X ~ Binomial(n, p). */
export function binomialQuantile(n: number, p: number, q: number): number {
  const lf = logFact(n);
  let cdf = 0;
  for (let m = 0; m <= n; m++) {
    cdf += Math.exp(lf - logFact(m) - logFact(n - m) + m * Math.log(p) + (n - m) * Math.log(1 - p));
    if (cdf >= q) return m;
  }
  return n;
}
/** The two-sided band holding `level` of Binomial(n, p): [quantile (1-level)/2, quantile (1+level)/2]. */
export function binomialBand(n: number, p: number, level = 0.99): [number, number] {
  return [binomialQuantile(n, p, (1 - level) / 2), binomialQuantile(n, p, (1 + level) / 2)];
}

export const Z_FLAG = 1.959964;
export const BIAS_LIMIT = 2.96; // two-sided 5% / 16 cell-arms
export const EXCESS_Z = 2.33; // one-sided 1%

/** One deck's z per cell-arm (arm-major, `CELLS` order inside an arm): NEW against OLD, and OLD' against OLD. */
export interface DeckZ { deck: string; ab: number[]; aa: number[]; /** Per cell-arm: is the OLD'-vs-OLD comparison testable (`testableCell`)? Absent: all are. */ aaTestable?: boolean[] }
/** Build a deck's z rows from its arms: `old[a]`, `oldPrime[a]`, `now[a]` are the cells of policy arm a. */
export function deckZ(deck: string, old: readonly (readonly Cell[])[], oldPrime: readonly (readonly Cell[])[], now: readonly (readonly Cell[])[]): DeckZ {
  const ab: number[] = [], aa: number[] = [], aaTestable: boolean[] = [];
  for (let a = 0; a < old.length; a++) for (let i = 0; i < old[a]!.length; i++) { ab.push(zCell(old[a]![i]!, now[a]![i]!)); aa.push(zCell(old[a]![i]!, oldPrime[a]![i]!)); aaTestable.push(testableCell(old[a]![i]!, oldPrime[a]![i]!)); }
  return { deck, ab, aa, aaTestable };
}

const flagged = (zs: readonly number[]): number => zs.filter((z) => Math.abs(z) > Z_FLAG).length;
const mean = (xs: readonly number[]): number => sum(xs) / xs.length;
const sd = (xs: readonly number[]): number => { const m = mean(xs); return Math.sqrt(sum(xs.map((x) => (x - m) ** 2)) / (xs.length - 1)); };

export interface BiasRow { label: string; abB: number; aaB: number; abFlags: number; aaFlags: number; ok: boolean }
export interface Verdict {
  verdict: "PASS" | "FAIL" | "TEST INVALID"; exit: 0 | 1 | 3;
  decks: number; bias: BiasRow[]; biasOk: boolean;
  excess: { meanD: number; sdD: number; Z: number; ok: boolean; kAB: number; kAA: number };
  /** `n` is the TESTABLE comparisons (the band's N and the rate's denominator); `total` all of them. */
  calibration: { flags: number; n: number; total: number; rate: number; lo: number; hi: number; ok: boolean };
  worst: { deck: string; d: number; kAB: number; kAA: number }[];
  lines: string[];
}

/** The gate. `labels` names the cell-arms in the order of the z rows. A failed calibration is TEST INVALID whatever the others say (the test itself is broken); otherwise FAIL when bias or excess fails. */
export function evaluate(zs: readonly DeckZ[], labels: readonly string[], worst = 10): Verdict {
  const n = zs.length, cols = labels.length;
  const col = (key: "ab" | "aa", j: number): number[] => zs.map((d) => d[key][j]!);
  const B = (xs: number[]): number => mean(xs) * Math.sqrt(n);
  const bias: BiasRow[] = labels.map((label, j) => {
    const abB = B(col("ab", j)), aaB = B(col("aa", j));
    return { label, abB, aaB, abFlags: flagged(col("ab", j)), aaFlags: flagged(col("aa", j)), ok: Math.abs(abB) <= BIAS_LIMIT };
  });
  const biasOk = bias.every((b) => b.ok);
  const kAB = zs.map((d) => flagged(d.ab)), kAA = zs.map((d) => flagged(d.aa));
  const ds = kAB.map((v, i) => v - kAA[i]!);
  const meanD = mean(ds), sdD = n > 1 ? sd(ds) : 0;
  const Z = sdD === 0 ? (meanD === 0 ? 0 : meanD > 0 ? Infinity : -Infinity) : meanD / (sdD / Math.sqrt(n));
  const excess = { meanD, sdD, Z, ok: !(Z >= EXCESS_Z), kAB: sum(kAB), kAA: sum(kAA) };
  // CALIBRATION IS OVER TESTABLE COMPARISONS ONLY (`testableCell`). The excess criterion's per-deck counts only count flags, and an untestable comparison never flags, so they are unchanged by the exclusion; B keeps z = 0 there, as ruled.
  const total = n * cols, N = sum(zs.map((d) => (d.aaTestable ?? d.aa.map(() => true)).filter(Boolean).length)), flags = sum(kAA);
  const [lo, hi] = N > 0 ? binomialBand(N, 0.05) : [0, 0];
  const calibration = { flags, n: N, total, rate: N > 0 ? flags / N : 0, lo, hi, ok: N > 0 && flags >= lo && flags <= hi };
  const ranked = zs.map((d, i) => ({ deck: d.deck, d: ds[i]!, kAB: kAB[i]!, kAA: kAA[i]! })).sort((a, b) => b.d - a.d || b.kAB - a.kAB || (a.deck < b.deck ? -1 : 1)).slice(0, worst);
  const verdict = !calibration.ok ? "TEST INVALID" : biasOk && excess.ok ? "PASS" : "FAIL";
  const f = (x: number, w = 7): string => (Number.isFinite(x) ? x.toFixed(2) : String(x)).padStart(w);
  const pf = (ok: boolean): string => (ok ? "PASS" : "FAIL");
  const lines: string[] = [];
  lines.push(`decks ${n}; cell-arms ${cols}; comparisons per scheme ${total}`);
  lines.push(`per cell-arm: B = mean z over decks x sqrt(${n}) (limit +/-${BIAS_LIMIT}); flags = decks with |z| > ${Z_FLAG}`);
  lines.push(`  ${"cell-arm".padEnd(30)} B(NEW)  B(OLD')  flagsAB flagsAA`);
  for (const b of bias) lines.push(`  ${b.label.padEnd(30)} ${f(b.abB)} ${f(b.aaB, 8)}  ${String(b.abFlags).padStart(6)} ${String(b.aaFlags).padStart(6)}   ${pf(b.ok)}`);
  lines.push(`1. no bias (|B(NEW)| <= ${BIAS_LIMIT} for all ${cols} cell-arms; B(OLD') is context, not gated): ${pf(biasOk)}`);
  lines.push(`2. no excess: flagged cells NEW ${excess.kAB} against OLD' ${excess.kAA}; d = k_AB - k_AA per deck, mean ${meanD.toFixed(3)}, sd ${sdD.toFixed(3)}, Z = ${f(Z, 0).trim()} (FAIL if >= ${EXCESS_Z}): ${pf(excess.ok)}`);
  lines.push(`3. calibration: OLD' vs OLD flags ${flags} of ${N} TESTABLE comparisons (${(100 * calibration.rate).toFixed(2)}%; ${total} in all, ${total - N} untestable: no spread in either arm); 99% band of Binomial(${N}, 0.05) = [${lo}, ${hi}]: ${calibration.ok ? "PASS" : "FAIL (TEST INVALID)"}`);
  lines.push("4. every D1 falsifier passes: NOT COMPUTED HERE (run the D1 falsifier suite)");
  lines.push(`worst decks by d = k_AB - k_AA (of ${cols} cells):`);
  for (const w of ranked) lines.push(`  d ${String(w.d).padStart(3)}  (NEW ${String(w.kAB).padStart(2)}, OLD' ${String(w.kAA).padStart(2)})  ${w.deck}`);
  lines.push(`G-REDRAW r2: ${verdict}`);
  return { verdict, exit: verdict === "PASS" ? 0 : verdict === "FAIL" ? 1 : 3, decks: n, bias, biasOk, excess, calibration, worst: ranked, lines };
}

/** Standard error of the mean paired difference a - b over games (sd of the differences / sqrt(n)). */
export function pairedSE(a: readonly number[], b: readonly number[]): number {
  const n = Math.min(a.length, b.length);
  if (n < 2) return 0;
  return sd(Array.from({ length: n }, (_, i) => a[i]! - b[i]!)) / Math.sqrt(n);
}
export function median(xs: readonly number[]): number {
  const s = [...xs].sort((a, b) => a - b), m = s.length >> 1;
  return s.length === 0 ? NaN : s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}
/** SE_perGame / SE_run of greedy minus hold-up for one quantity, per deck (0 / 0 is 1; x / 0 is Infinity); the pairing E1b exists for. */
export function seRatio(perGameGreedy: readonly number[], perGameHold: readonly number[], runGreedy: readonly number[], runHold: readonly number[]): number {
  const a = pairedSE(perGameGreedy, perGameHold), b = pairedSE(runGreedy, runHold);
  return b === 0 ? (a === 0 ? 1 : Infinity) : a / b;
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
