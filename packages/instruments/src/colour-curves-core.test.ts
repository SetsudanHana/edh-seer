import { describe, expect, test } from "vitest";
import type { ColourCurves } from "@edh-seer/matcher/colour-curves";
import { compareGold, compareToFrozen, fixerGoldViolations, median, shapeViolations } from "./colour-curves-core.js";

const flat = (n: number, v: number): number[] => Array.from({ length: n }, () => v);
const base = [...flat(2, 8), ...flat(13, 10)];
const curves = (over: Partial<ColourCurves["colours"][number]> = {}): ColourCurves => ({
  turns: Array.from({ length: 15 }, (_, i) => i + 1), library: 99, demandAssumption: "", unreadSources: [], sourceNames: [],
  anyManaOnline: flat(15, 10), fixers: [], conditional: [], gold: [], goldNotComputed: [], goldAssumption: "",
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

describe("compareGold", () => {
  const frozen = { colours: ["U", "G"], pips: [1, 1], turn: 2, pJoint: 0.7, pEach: 0.9 };
  const input = (over: Partial<Parameters<typeof compareGold>[0] & object> = {}) => ({
    frozen, oldRecomputed: { pJoint: 0.7, pEach: 0.9 }, diffs: [], module: { pJoint: 0.7, pEach: 0.9 }, moduleSetsPJoint: 0.7, moduleSetsPEach: 0.9, ...over,
  });
  test("no frozen row is not run; equal sets and numbers agree with no category", () => {
    expect(compareGold(undefined).ran).toBe(false);
    expect(compareGold(input())).toEqual({ ran: true, disagreements: [], ignoresGates: false, lifted: false, dropped: [], added: [] });
  });
  test("an old recompute that differs from the frozen row is a disagreement: the instrument misread the old rule", () => {
    const r = compareGold(input({ oldRecomputed: { pJoint: 0.6, pEach: 0.9 } }));
    expect(r.disagreements).toEqual([{ check: "old-recompute-pJoint", key: "U1G1:2", curves: 0.6, frozen: 0.7 }]);
  });
  test("a dropped gated non-fetch source is 'ignores gates'; an added source offline on the due turn is 'lifted'; a group can be both", () => {
    const r = compareGold(input({ diffs: [
      { colour: "B", dropped: [{ name: "Tainted Peak", ignoresGate: true }], added: [] },
      { colour: "R", dropped: [], added: [{ name: "Blackcleave Cliffs", lifted: true }] },
    ] }));
    expect(r.disagreements).toEqual([]);
    expect([r.ignoresGates, r.lifted]).toEqual([true, true]);
    expect(r.dropped).toEqual(["B Tainted Peak"]);
    expect(r.added).toEqual(["R Blackcleave Cliffs"]);
  });
  test("any other dropped or added card is a disagreement, and so is a missing module group or module sets that do not give its pJoint", () => {
    const r = compareGold(input({ diffs: [{ colour: "U", dropped: [{ name: "Odd", ignoresGate: false }], added: [{ name: "Odd2", lifted: false }] }], module: undefined }));
    expect(r.disagreements.map((d) => d.check)).toEqual(["dropped-other", "added-other", "missing-group"]);
    expect(compareGold(input({ moduleSetsPJoint: 0.5 })).disagreements.map((d) => d.check)).toEqual(["module-sets"]);
    // pEach built against the wrong colour index in a group with unequal pips shows here: the module's pEach is not the one its own sets give.
    expect(compareGold(input({ moduleSetsPEach: 0.8 })).disagreements).toEqual([{ check: "module-sets-pEach", key: "U1G1:2", curves: 0.9, frozen: 0.8 }]);
  });
});

describe("fixerGoldViolations", () => {
  test("a clean result has none; a conditional below S and a joint above each are named", () => {
    expect(fixerGoldViolations(curves())).toEqual([]);
    const bad: ColourCurves = { ...curves(), conditional: [{ colour: "G", fixers: ["F"], condition: "with F out", online: flat(15, 1) }],
      gold: [{ colours: ["U", "G"], pips: [1, 1], turn: 2, cards: 1, names: ["X"], pEach: 0.5, pJoint: 0.6 }] };
    expect(fixerGoldViolations(bad).map((v) => v.check)).toEqual([...Array(15).fill("conditional-below-S"), "joint-above-each"]);
  });
});
