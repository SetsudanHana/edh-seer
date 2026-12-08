import { describe, expect, test } from "vitest";
import { binomialUpper, cellsOf, compareCells, fingerprint, medianInterval, medianOf, openingMismatches, summarise, wilson, type Cell, type ResultShape } from "./sim-redraw-compare-core.js";

describe("intervals", () => {
  test("Wilson at the textbook point and at the edges", () => {
    const [lo, hi] = wilson(50, 100);
    expect(lo).toBeCloseTo(0.4038, 3); expect(hi).toBeCloseTo(0.5962, 3);
    expect(wilson(0, 2000)[0]).toBe(0);
    expect(wilson(0, 2000)[1]).toBeCloseTo(0.0019, 3);
    expect(wilson(2000, 2000)[1]).toBe(1);
  });
  test("the median of a histogram and its order-statistic interval", () => {
    expect(medianOf([0, 0, 0, 2000])).toBe(3);
    expect(medianOf([0, 1, 1])).toBe(1.5);
    const h = [0, 0, 500, 500, 500, 500]; // n = 2000, ranks 956 and 1045 are 3 and 4
    expect(medianOf(h)).toBe(3.5);
    expect(medianInterval(h)).toEqual([3, 4]);
  });
  test("the binomial allowance", () => {
    expect(binomialUpper(100, 0.05)).toBe(11);
    expect(binomialUpper(4986, 0.05)).toBeGreaterThan(249);
    expect(binomialUpper(4986, 0.05)).toBeLessThan(300);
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
  test("cellsOf reads each headline cell", () => {
    const c = cellsOf(shape(500));
    expect(c.map((x) => x.id)).toEqual(["mana>=6@T6", "median-cards@T8", "doNothing(a)@T4", "doNothing(a)@T8", "doNothing(b)@T4", "doNothing(b)@T8", "held-mana-up@T8", "lands-in-hand>=2@T5"]);
    expect(c[0]!.k).toBe(500);
    expect(c[7]!.k).toBe(1700);
    expect(c[6]!.k).toBe(300);
  });
  test("an identical result is outside nothing; a big shift is outside under both rules", () => {
    const same = compareCells("d", "greedy", cellsOf(shape(500)), cellsOf(shape(500)));
    expect(same.every((r) => !r.outOld && !r.outDiff)).toBe(true);
    const moved = compareCells("d", "greedy", cellsOf(shape(500)), cellsOf(shape(900)));
    expect(moved[0]!.outOld && moved[0]!.outDiff).toBe(true);
  });
  test("a shift inside the old interval's reach is not outside; the two-draw rule is the laxer for a shift just past it", () => {
    const o: Cell[] = [{ id: "mana>=6@T6", n: 2000, k: 1000 }], n: Cell[] = [{ id: "mana>=6@T6", n: 2000, k: 1050 }];
    const [r] = compareCells("d", "a", o, n);
    expect(r!.outOld).toBe(true); // 0.525 is past Wilson's 0.522 ...
    expect(r!.outDiff).toBe(false); // ... but 50 games is under 1.96 sqrt(2) sd of the difference
  });
});

describe("the gate", () => {
  test("within and exceeded", () => {
    const mk = (nOut: number) => Array.from({ length: 200 }, (_, i) => ({ deck: `d${i % 10}`, arm: "greedy", cell: "mana>=6@T6" as const, old: 0.1, now: 0.2, lo: 0.09, hi: 0.11, outOld: i < nOut, outDiff: false }));
    expect(summarise(mk(10), "old").ok).toBe(true);
    const s = summarise(mk(60), "old");
    expect(s.ok).toBe(false);
    expect(s.lines.at(-1)).toMatch(/EXCEEDED/);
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
