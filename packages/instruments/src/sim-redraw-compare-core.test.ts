import { describe, expect, test } from "vitest";
import { binomialBand, binomialQuantile, CELLS, cellsOf, deckZ, evaluate, fingerprint, median, openingMismatches, pairedSE, seRatio, testableCell, zCell, zProp, zWelch, type Cell, type DeckZ, type ResultShape } from "./sim-redraw-compare-core.js";

describe("the z statistics", () => {
  test("pooled two-proportion z, by hand: 50/100 against 60/100", () => {
    // pooled p = .55; se = sqrt(.55 * .45 * (1/100 + 1/100)) = 0.0703562; z = 0.1 / se
    expect(zProp(50, 100, 60, 100)).toBeCloseTo(1.42134, 4);
    expect(zProp(60, 100, 50, 100)).toBeCloseTo(-1.42134, 4);
    expect(zProp(10, 100, 10, 100)).toBe(0);
  });
  test("pooled p of 0 or 1 gives z = 0", () => {
    expect(zProp(0, 2000, 0, 2000)).toBe(0);
    expect(zProp(2000, 2000, 2000, 2000)).toBe(0);
  });
  test("Welch z, by hand: [1,2,3,4] against [3,4,5,6]", () => {
    // sums 10, 18; sums of squares 30, 86; variances (30 - 25) / 3 = (86 - 81) / 3 = 5/3; se = sqrt(5/12 + 5/12) = 0.912871; z = 2 / se
    expect(zWelch(4, 10, 30, 4, 18, 86)).toBeCloseTo(2.19089, 4);
    expect(zWelch(4, 18, 86, 4, 10, 30)).toBeCloseTo(-2.19089, 4);
  });
  test("Welch with no variance: equal means 0; different means are certain, |z| = Infinity, signed", () => {
    expect(zWelch(3, 6, 12, 3, 6, 12)).toBe(0); // [2,2,2] against [2,2,2]
    expect(zWelch(3, 6, 12, 3, 9, 27)).toBe(Infinity); // [2,2,2] against [3,3,3]
    expect(zWelch(3, 9, 27, 3, 6, 12)).toBe(-Infinity);
  });
  test("zCell reads a proportion and the mean cell; mismatched cells throw", () => {
    const a: Cell = { id: "mana>=6@T6", n: 100, k: 50 }, b: Cell = { id: "mana>=6@T6", n: 100, k: 60 };
    expect(zCell(a, b)).toBeCloseTo(1.42134, 4);
    const m1: Cell = { id: "mean-cards@T8", n: 4, sum: 10, sumSq: 30 }, m2: Cell = { id: "mean-cards@T8", n: 4, sum: 18, sumSq: 86 };
    expect(zCell(m1, m2)).toBeCloseTo(2.19089, 4);
    expect(() => zCell(a, m2)).toThrow(/order/);
  });
});

describe("the binomial band", () => {
  test("quantiles", () => {
    expect(binomialQuantile(100, 0.05, 0.99)).toBe(11);
    const [lo, hi] = binomialBand(4432, 0.05);
    expect(lo).toBeGreaterThan(170); expect(lo).toBeLessThan(221);
    expect(hi).toBeGreaterThan(221); expect(hi).toBeLessThan(280);
  });
});

const shape = (k: number): ResultShape => ({
  trials: 2000, manaAt: Array.from({ length: 8 }, () => [...Array(k).fill(7), ...Array(2000 - k).fill(2)]),
  cardsAvailable: Array.from({ length: 8 }, () => [0, 0, 0, 0, 0, 0, 0, 0, 1000, 1000]),
  doNothing: { nothingPayable: Array(8).fill(k), onlyHeldPayable: Array(8).fill(10) },
  heldManaUp: { answer: Array(8).fill(300) },
  landsInHand: { lands: Array.from({ length: 8 }, () => [100, 200, 700, 600, 300, 100]) },
});
describe("cells", () => {
  test("cellsOf reads each headline cell, the mean from the histogram", () => {
    const c = cellsOf(shape(500));
    expect(c.map((x) => x.id)).toEqual(CELLS.map((x) => x.id));
    expect(c.map((x) => x.id)).toEqual(["mana>=6@T6", "mean-cards@T8", "doNothing(a)@T4", "doNothing(a)@T8", "doNothing(b)@T4", "doNothing(b)@T8", "held-mana-up@T8", "lands-in-hand>=2@T5"]);
    expect(c[0]!.k).toBe(500);
    expect(c[1]).toEqual({ id: "mean-cards@T8", n: 2000, sum: 1000 * 8 + 1000 * 9, sumSq: 1000 * 64 + 1000 * 81 });
    expect(c[7]!.k).toBe(1700);
    expect(c[6]!.k).toBe(300);
  });
  test("identical results give z = 0 in every cell, a big shift a big z", () => {
    expect(cellsOf(shape(500)).map((x, i) => zCell(x, cellsOf(shape(500))[i]!)).every((z) => z === 0)).toBe(true);
    expect(zCell(cellsOf(shape(500))[0]!, cellsOf(shape(900))[0]!)).toBeGreaterThan(10);
  });
});

// A seeded standard normal, so the synthetic gates are deterministic.
function normals(seed: number): () => number {
  let a = seed >>> 0;
  const u = (): number => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return (((t ^ (t >>> 14)) >>> 0) + 1) / 4294967297; };
  return () => Math.sqrt(-2 * Math.log(u())) * Math.cos(2 * Math.PI * u());
}
const labels = ["greedy", "holdUp2"].flatMap((a) => CELLS.map((c) => `${a}:${c.id}`));
function synth(opts: { abSd?: number; aaSd?: number; shift?: { col: number; by: number }; decks?: number; seed?: number }): DeckZ[] {
  const g = normals(opts.seed ?? 7);
  return Array.from({ length: opts.decks ?? 277 }, (_, i) => ({
    deck: `d${i}`,
    ab: labels.map((_l, j) => g() * (opts.abSd ?? 1) + (opts.shift && opts.shift.col === j ? opts.shift.by : 0)),
    aa: labels.map(() => g() * (opts.aaSd ?? 1)),
  }));
}
describe("the gate", () => {
  test("no change at all passes every criterion", () => {
    const v = evaluate(synth({}), labels);
    expect(v.bias.length).toBe(16);
    expect(v.biasOk).toBe(true);
    expect(v.excess.ok).toBe(true);
    expect(v.calibration.ok).toBe(true);
    expect(v.verdict).toBe("PASS");
    expect(v.exit).toBe(0);
    expect(v.lines.join("\n")).toMatch(/D1 falsifier/);
  });
  test("a systematic +shift in one cell-arm fails criterion 1 only", () => {
    const v = evaluate(synth({ shift: { col: 3, by: 0.3 } }), labels);
    expect(v.bias[3]!.ok).toBe(false);
    expect(v.bias[3]!.abB).toBeGreaterThan(2.96);
    expect(v.bias.filter((b, j) => j !== 3 && !b.ok)).toEqual([]);
    expect(v.verdict).toBe("FAIL");
    expect(v.exit).toBe(1);
  });
  test("NEW noisier than OLD' with no bias fails criterion 2", () => {
    const v = evaluate(synth({ abSd: 1.3 }), labels);
    expect(v.biasOk).toBe(true);
    expect(v.excess.Z).toBeGreaterThanOrEqual(2.33);
    expect(v.excess.ok).toBe(false);
    expect(v.verdict).toBe("FAIL");
  });
  test("OLD' vs OLD flagging 20% is TEST INVALID, not PASS, whatever else holds", () => {
    const v = evaluate(synth({ aaSd: 1.6 }), labels);
    expect(v.calibration.rate).toBeGreaterThan(0.15);
    expect(v.calibration.ok).toBe(false);
    expect(v.verdict).toBe("TEST INVALID");
    expect(v.exit).toBe(3);
  });
  test("sd(d) = 0 gives Z = 0 when the mean is 0", () => {
    const zs: DeckZ[] = Array.from({ length: 5 }, (_, i) => ({ deck: `d${i}`, ab: labels.map(() => 0), aa: labels.map(() => 0) }));
    expect(evaluate(zs, labels).excess.Z).toBe(0);
  });
  test("dead cells (no spread in either arm) are left out of the calibration's N: 8 of 16 cell-arms dead, the live ones at 5%, passes on the testable N and would fail on all of them", () => {
    const g = normals(11);
    const zs: DeckZ[] = Array.from({ length: 277 }, (_, i) => ({ deck: `d${i}`, ab: labels.map((_l, j) => (j < 8 ? 0 : g())), aa: labels.map((_l, j) => (j < 8 ? 0 : g())), aaTestable: labels.map((_l, j) => j >= 8) }));
    const v = evaluate(zs, labels);
    expect(v.calibration.total).toBe(4432);
    expect(v.calibration.n).toBe(2216);
    expect(v.calibration.ok).toBe(true);
    expect(v.verdict).toBe("PASS");
    // the same flags against the total N sit under the band's floor: counting dead cells as non-flags biases the rate low
    const [lo] = binomialBand(4432, 0.05);
    expect(v.calibration.flags).toBeLessThan(lo);
    // excess and bias do not change: z stays 0 there, B reads it as 0
    expect(v.bias[0]!.aaB).toBe(0);
    expect(evaluate(zs.map((d) => ({ ...d, aaTestable: undefined })), labels).calibration.ok).toBe(false);
  });
  test("testableCell: a pooled p of 0 or 1 is dead; the mean is dead only when both variances are 0", () => {
    expect(testableCell({ id: "mana>=6@T6", n: 100, k: 0 }, { id: "mana>=6@T6", n: 100, k: 0 })).toBe(false);
    expect(testableCell({ id: "mana>=6@T6", n: 100, k: 100 }, { id: "mana>=6@T6", n: 100, k: 100 })).toBe(false);
    expect(testableCell({ id: "mana>=6@T6", n: 100, k: 0 }, { id: "mana>=6@T6", n: 100, k: 1 })).toBe(true);
    const flat: Cell = { id: "mean-cards@T8", n: 3, sum: 6, sumSq: 12 }, flat3: Cell = { id: "mean-cards@T8", n: 3, sum: 9, sumSq: 27 }, wide: Cell = { id: "mean-cards@T8", n: 4, sum: 10, sumSq: 30 };
    expect(testableCell(flat, flat3)).toBe(false); // both constant, means differ: z = Infinity but no spread to calibrate on
    expect(testableCell(flat, wide)).toBe(true);
  });
  test("deckZ lays the cell-arms out arm-major", () => {
    const arm = (k: number): Cell[] => cellsOf(shape(k));
    const z = deckZ("d", [arm(500), arm(500)], [arm(500), arm(500)], [arm(900), arm(500)]);
    expect(z.ab.length).toBe(16);
    expect(z.ab[0]).toBeGreaterThan(10);
    expect(z.ab[8]).toBe(0);
    expect(z.aa.every((x) => x === 0)).toBe(true);
  });
});

describe("the pairing check", () => {
  test("paired SE, median and the ratio", () => {
    expect(pairedSE([1, 2, 3, 4], [1, 1, 1, 1])).toBeCloseTo(Math.sqrt(5 / 3) / 2, 6); // differences 0,1,2,3
    expect(pairedSE([5, 5, 5], [1, 1, 1])).toBe(0);
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 2, 3])).toBe(2.5);
    // perGame differences constant (SE 0), run differences vary: ratio 0
    expect(seRatio([5, 6, 7], [4, 5, 6], [1, 2, 3, 4], [1, 1, 1, 1])).toBe(0);
    expect(seRatio([1, 2, 3, 4], [1, 1, 1, 1], [1, 2, 3, 4], [1, 1, 1, 1])).toBe(1);
  });
});

describe("opening fingerprints", () => {
  test("equal sequences match, a differing game is named", () => {
    expect(fingerprint("a|b")).toBe(fingerprint("a|b"));
    expect(fingerprint("a|b")).not.toBe(fingerprint("b|a"));
    expect(openingMismatches([1, 2, 3], [1, 9, 3])).toEqual([1]);
    expect(openingMismatches([1, 2], [1, 2])).toEqual([]);
  });
});
