import { describe, expect, test } from "vitest";
import type { ColourCurves } from "@edh-seer/matcher/colour-curves";
import { compareToFrozen, median, shapeViolations } from "./colour-curves-core.js";

const flat = (n: number, v: number): number[] => Array.from({ length: n }, () => v);
const base = [...flat(2, 8), ...flat(13, 10)];
const curves = (over: Partial<ColourCurves["colours"][number]> = {}): ColourCurves => ({
  turns: Array.from({ length: 15 }, (_, i) => i + 1), library: 99, demandAssumption: "", unreadSources: [], sourceNames: [],
  colours: [{
    colour: "G", supplied: 10, online: base, rawOnline: base,
    atLeast: ([1, 2, 3] as const).map((k) => ({ k, noMulligan: flat(15, 0.5 / k), mulligan: flat(15, 0.9 / k) })),
    demand: [], ...over,
  }],
});

describe("compareToFrozen", () => {
  test("agrees: an unfixed worst equals S(turn), supplied equal; the comparisons are counted", () => {
    const r = compareToFrozen(curves(), [{ color: "G", supplied: 10, worst: { turn: 2, available: 8 } }]);
    expect(r.disagreements).toEqual([]);
    expect(r.ran).toEqual({ supplied: 1, unfixed: 1, fixed: 0, lifted: 0 });
  });
  test("an unfixed worst that differs is a disagreement carrying both numbers", () => {
    expect(compareToFrozen(curves(), [{ color: "G", supplied: 10, worst: { turn: 2, available: 7 } }]).disagreements)
      .toEqual([{ check: "worst-unfixed", colour: "G", turn: 2, curves: 8, frozen: 7 }]);
  });
  test("a turn lifted by a source online on an earlier turn is reported as lifted, not a disagreement", () => {
    const lifted = curves({ online: [2, 2, 2, 2, ...flat(11, 2)], rawOnline: [2, 2, 2, 1, ...flat(11, 1)] });
    const r = compareToFrozen(lifted, [{ color: "G", supplied: 10, worst: { turn: 4, available: 1 } }]);
    expect(r.disagreements).toEqual([]);
    expect(r.lifted).toEqual([{ colour: "G", turn: 4, curves: 2, frozen: 1 }]);
    expect(r.ran.lifted).toBe(1);
    expect(r.ran.unfixed).toBe(0);
  });
  test("a fixed worst needs S(turn) <= available only", () => {
    const w = { turn: 2, available: 9, fixedBy: ["Chromatic Lantern"] };
    expect(compareToFrozen(curves(), [{ color: "G", supplied: 10, worst: w }]).disagreements).toEqual([]);
    expect(compareToFrozen(curves(), [{ color: "G", supplied: 10, worst: { ...w, available: 7 } }]).disagreements)
      .toEqual([{ check: "worst-fixed", colour: "G", turn: 2, curves: 8, frozen: 7 }]);
  });
  test("supplied must equal the frozen supplied", () => {
    expect(compareToFrozen(curves(), [{ color: "G", supplied: 11 }]).disagreements).toEqual([{ check: "supplied", colour: "G", curves: 10, frozen: 11 }]);
  });
  test("a missing colour and a worst past turn 15 are skipped and counted", () => {
    const r = compareToFrozen(curves(), [{ color: "X", supplied: 1 }, { color: "G", supplied: 10, worst: { turn: 16, available: 3 } }]);
    expect(r.skipped).toEqual({ missingColour: 1, beyondTurn15: 1 });
    expect(r.disagreements).toEqual([]);
  });
});

describe("shapeViolations", () => {
  test("a clean curve has none and no breaches", () => expect(shapeViolations(curves())).toEqual({ violations: [], lowAboveHigh: 0 }));
  test("S falling, S(15) above supplied, k and t order are named; low above high is a count, not a violation", () => {
    const bad = curves({
      supplied: 5, online: [8, 7, ...flat(13, 8)],
      atLeast: [
        { k: 1, noMulligan: [0.9, ...flat(14, 0.5)], mulligan: flat(15, 0.4) },
        { k: 2, noMulligan: flat(15, 0.6), mulligan: flat(15, 0.9) },
        { k: 3, noMulligan: flat(15, 0.1), mulligan: flat(15, 0.2) },
      ],
    });
    const r = shapeViolations(bad);
    expect(new Set(r.violations.map((v) => v.check))).toEqual(new Set(["online-decreasing", "online-above-supplied", "p-decreasing-in-turn", "p-increasing-in-k"]));
    expect(r.lowAboveHigh).toBe(15);
  });
  test("an absent mulligan end is not read", () => {
    const c = curves({ atLeast: ([1, 2, 3] as const).map((k) => ({ k, noMulligan: flat(15, 0.5 / k) })) });
    expect(shapeViolations(c)).toEqual({ violations: [], lowAboveHigh: 0 });
  });
});

test("median", () => { expect(median([3, 1, 2])).toBe(2); expect(median([1, 2, 3, 4])).toBe(2.5); expect(median([])).toBe(0); });
