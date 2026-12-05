import { describe, expect, test } from "vitest";
import type { ColourCurves } from "@edh-seer/matcher/colour-curves";
import { compareToFrozen, median, shapeViolations } from "./colour-curves-core.js";

const flat = (n: number, v: number): number[] => Array.from({ length: n }, () => v);
const curves = (over: Partial<ColourCurves["colours"][number]> = {}): ColourCurves => ({
  turns: Array.from({ length: 15 }, (_, i) => i + 1), library: 99, demandAssumption: "", unreadSources: [], modelReadSources: [],
  colours: [{
    colour: "G", supplied: 10, online: [...flat(2, 8), ...flat(13, 10)],
    atLeast: ([1, 2, 3] as const).map((k) => ({ k, noMulligan: flat(15, 0.5 / k), mulligan: flat(15, 0.9 / k) })),
    demand: [], ...over,
  }],
});

describe("compareToFrozen", () => {
  test("agrees: an unfixed worst equals S(turn), supplied equal", () => {
    expect(compareToFrozen(curves(), [{ color: "G", supplied: 10, worst: { turn: 2, available: 8 } }])).toEqual([]);
  });
  test("an unfixed worst that differs is a disagreement carrying both numbers", () => {
    expect(compareToFrozen(curves(), [{ color: "G", supplied: 10, worst: { turn: 2, available: 7 } }]))
      .toEqual([{ check: "worst-unfixed", colour: "G", turn: 2, curves: 8, frozen: 7 }]);
  });
  test("a fixed worst needs S(turn) <= available only", () => {
    const w = { turn: 2, available: 9, fixedBy: ["Chromatic Lantern"] };
    expect(compareToFrozen(curves(), [{ color: "G", supplied: 10, worst: w }])).toEqual([]);
    expect(compareToFrozen(curves(), [{ color: "G", supplied: 10, worst: { ...w, available: 7 } }]))
      .toEqual([{ check: "worst-fixed", colour: "G", turn: 2, curves: 8, frozen: 7 }]);
  });
  test("supplied must equal the frozen supplied", () => {
    expect(compareToFrozen(curves(), [{ color: "G", supplied: 11 }])).toEqual([{ check: "supplied", colour: "G", curves: 10, frozen: 11 }]);
  });
});

describe("shapeViolations", () => {
  test("a clean curve has none", () => expect(shapeViolations(curves())).toEqual([]));
  test("S falling, S(15) above supplied, k and t order and low above high are all named", () => {
    const bad = curves({
      supplied: 5, online: [8, 7, ...flat(13, 8)],
      atLeast: [
        { k: 1, noMulligan: [0.9, ...flat(14, 0.5)], mulligan: flat(15, 0.4) },
        { k: 2, noMulligan: flat(15, 0.6), mulligan: flat(15, 0.9) },
        { k: 3, noMulligan: flat(15, 0.1), mulligan: flat(15, 0.2) },
      ],
    });
    const kinds = new Set(shapeViolations(bad).map((v) => v.check));
    expect(kinds).toEqual(new Set(["online-decreasing", "online-above-supplied", "p-decreasing-in-turn", "p-increasing-in-k", "low-above-high"]));
  });
});

test("median", () => { expect(median([3, 1, 2])).toBe(2); expect(median([1, 2, 3, 4])).toBe(2.5); expect(median([])).toBe(0); });
