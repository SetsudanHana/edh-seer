import { describe, expect, test } from "vitest";
import type { ColourCurves } from "@edh-seer/matcher/colour-curves";
import { compareGold, compareToFrozen, fixerGoldViolations, jointAboveEach, median, shapeViolations } from "./colour-curves-core.js";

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
  const g = { colours: ["U", "G"] as ("U" | "G")[] as never, pips: [1, 1], turn: 2, cards: 1, names: ["X"], pEach: 0.9, pJoint: 0.7 };
  const withGold = (over = {}): ColourCurves => ({ ...curves(), colours: ["U", "G"].map((c) => ({ ...curves().colours[0]!, colour: c as "U" | "G" })), gold: [{ ...g, ...over }] });
  const frozen = { colours: ["U", "G"], pips: [1, 1], turn: 2, pJoint: 0.7, pEach: 0.9 };
  test("equal within 1e-9 agrees; no frozen row is not run", () => {
    expect(compareGold(withGold(), frozen)).toEqual({ ran: true, disagreements: [], lifted: [] });
    expect(compareGold(withGold(), undefined).ran).toBe(false);
  });
  test("a differing joint with no lift is a disagreement with both numbers; a missing group too", () => {
    expect(compareGold(withGold({ pJoint: 0.6 }), frozen).disagreements).toEqual([{ check: "pJoint", key: "U1G1:2", curves: 0.6, frozen: 0.7 }]);
    expect(compareGold(withGold(), { ...frozen, turn: 3 }).disagreements[0]!.check).toBe("missing-group");
  });
  test("a differing joint where S(due turn) is above the clock's count is lifted", () => {
    const c = withGold({ pJoint: 0.8 });
    c.colours[0] = { ...c.colours[0]!, online: flat(15, 5), rawOnline: flat(15, 4) };
    const r = compareGold(c, frozen);
    expect(r.disagreements).toEqual([]);
    expect(r.lifted).toEqual([{ key: "U1G1:2", colours: ["U", "G"], curvesPJoint: 0.8, frozenPJoint: 0.7, curvesPEach: 0.9, frozenPEach: 0.9 }]);
  });
});

describe("fixerGoldViolations", () => {
  test("a clean result has none; a conditional below S is named, and a joint above each is counted apart", () => {
    expect(fixerGoldViolations(curves())).toEqual([]);
    const bad: ColourCurves = { ...curves(), conditional: [{ colour: "G", fixers: ["F"], condition: "with F out", online: flat(15, 1) }],
      gold: [{ colours: ["U", "G"], pips: [1, 1], turn: 2, cards: 1, names: ["X"], pEach: 0.5, pJoint: 0.6 }] };
    expect(fixerGoldViolations(bad).map((v) => v.check)).toEqual(Array(15).fill("conditional-below-S"));
    expect(jointAboveEach(bad)).toEqual(["UG:2 0.6 > 0.5"]);
  });
});
