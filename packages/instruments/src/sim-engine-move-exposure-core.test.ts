import { describe, expect, test } from "vitest";
import { EXPOSURE_CAVEATS, ExposureTracker, exposureRow, kindSetsOf, percentile, summariseExposure, touchedCards, exposureMarkdown, preregDraft, offClassOf, onClassOf, effectsTable, effectsMarkdown, type ExposureRow } from "./sim-engine-move-exposure-core.js";

const ch = (name: string, reasons: ("lost" | "class" | "mark" | "gained")[], commander = false) => ({ name, reasons, commander });
const noLands: string[] = [];

describe("exposure of a touched card (E5b T6)", () => {
  test("a card drawn on T3 is exposed at T4, T8 and T10 and not before", () => {
    const t = new ExposureTracker(kindSetsOf(touchedCards([ch("Elder", ["lost"])], [])));
    for (let turn = 1; turn <= 10; turn++) t.observe(0, turn, new Set(turn >= 3 ? ["Island", "Elder"] : ["Island"]), noLands);
    expect(t.first.any[0]).toBe(3);
    const row = exposureRow("d", "greedy", 1, t, []);
    expect([row.exposedT4, row.exposedT8, row.exposedT10]).toEqual([1, 1, 1]);
    const early = new ExposureTracker(kindSetsOf(touchedCards([ch("Elder", ["lost"])], [])));
    for (let turn = 1; turn <= 10; turn++) early.observe(0, turn, new Set(turn >= 5 ? ["Elder"] : []), noLands);
    const r2 = exposureRow("d", "greedy", 1, early, []);
    expect([r2.exposedT4, r2.exposedT8, r2.exposedT10]).toEqual([0, 1, 1]);
    const late = new ExposureTracker(kindSetsOf(touchedCards([ch("Elder", ["lost"])], [])));
    for (let turn = 1; turn <= 10; turn++) late.observe(0, turn, new Set(turn >= 9 ? ["Elder"] : []), noLands);
    const r3 = exposureRow("d", "greedy", 1, late, []);
    expect([r3.exposedT4, r3.exposedT8, r3.exposedT10]).toEqual([0, 0, 1]);
  });
  test("a land of the battlefield counts as seen", () => {
    const t = new ExposureTracker(kindSetsOf(touchedCards([ch("Temple", ["gained"])], [])));
    t.observe(0, 2, new Set<string>(), ["Temple"]);
    expect(t.first.any[0]).toBe(2); expect(t.first.gained[0]).toBe(2); expect(t.first.lost[0]).toBeUndefined();
  });
  test("the commander counts from turn 1, in every game", () => {
    const t = new ExposureTracker(kindSetsOf(touchedCards([], [{ name: "Cmd", commander: true }])));
    for (const g of [0, 1, 2]) t.observe(g, 1, new Set<string>(), noLands);
    expect([0, 1, 2].map((g) => t.first.any[g])).toEqual([1, 1, 1]);
  });
  test("a deck with no touched card has 0 exposure", () => {
    const t = new ExposureTracker(kindSetsOf(touchedCards([], [])));
    for (let turn = 1; turn <= 10; turn++) t.observe(0, turn, new Set(["Anything"]), ["Forest"]);
    const row = exposureRow("d", "held", 5, t, []);
    expect([row.exposedT4, row.exposedT8, row.exposedT10, row.byKind.lost, row.byKind.gained, row.byKind.classMark]).toEqual([0, 0, 0, 0, 0, 0]);
    expect(row.touchedCards).toEqual([]);
    expect(row.commanderTouched).toBe(false);
    expect(exposureRow("d", "held", 1, new ExposureTracker(kindSetsOf(touchedCards([], [{ name: "Cmd", commander: true }]))), touchedCards([], [{ name: "Cmd", commander: true }])).commanderTouched).toBe(true);
  });
  test("touched = changed or run; kinds are split as the helper reports them, class and mark together", () => {
    const touched = touchedCards([ch("A", ["lost"]), ch("B", ["class", "mark"]), ch("C", ["gained", "lost"])], [{ name: "C", commander: false }, { name: "R", commander: false }]);
    expect(touched.map((x) => x.name)).toEqual(["A", "B", "C", "R"]);
    const s = kindSetsOf(touched);
    expect([...s.lost.names].sort()).toEqual(["A", "C"]); expect([...s.gained.names]).toEqual(["C"]); expect([...s.classMark.names]).toEqual(["B"]);
    expect([...s.any.names].sort()).toEqual(["A", "B", "C", "R"]);
  });
  test("a kind counts only games that see a card of that kind", () => {
    const t = new ExposureTracker(kindSetsOf(touchedCards([ch("A", ["lost"]), ch("G", ["gained"])], [])));
    t.observe(0, 2, new Set(["A"]), noLands); t.observe(1, 6, new Set(["G"]), noLands); t.observe(2, 3, new Set(["Z"]), noLands);
    const row = exposureRow("d", "greedy", 3, t, []);
    expect(row.exposedT10).toBe(2); expect(row.exposedT4).toBe(1); expect(row.byKind).toEqual({ lost: 1, gained: 1, classMark: 0 });
  });
});

describe("summary", () => {
  const row = (deck: string, arm: "greedy" | "held", games: number, t10: number, touched: string[] = ["x"]): ExposureRow => ({ deck, arm, games, exposedT4: 0, exposedT8: t10, exposedT10: t10, byKind: { lost: t10, gained: 0, classMark: 0 }, touchedCards: touched, changedCount: touched.length, ranCount: 0, commanderTouched: false });
  test("percentile is nearest rank", () => { expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.9)).toBe(9); expect(percentile([5], 0.9)).toBe(5); });
  test("median, p90, max, pooled, and the zero-touched decks", () => {
    const rows = [row("a", "greedy", 100, 10), row("a", "held", 100, 20), row("b", "greedy", 100, 0, []), row("b", "held", 100, 0, []), row("c", "greedy", 100, 50)];
    const s = summariseExposure(rows);
    expect(s.deckArms).toBe(5); expect(s.max).toBeCloseTo(0.5); expect(s.median).toBeCloseTo(0.1); expect(s.p90).toBeCloseTo(0.5);
    expect(s.pooledT10).toBeCloseTo(80 / 500); expect(s.zeroTouchedDecks).toEqual(["b"]);
    expect(exposureMarkdown(s, "abc1234", rows, 2000).join("\n")).toMatch(/flag-OFF arm only.*NOT THE GATE/s);
    const md = exposureMarkdown(s, "abc1234", rows, 2000).join("\n");
    expect(EXPOSURE_CAVEATS.length).toBeGreaterThan(0);
    for (const c of EXPOSURE_CAVEATS) expect(md).toContain(c);
    expect(md).toMatch(/OBSERVE LAG/); expect(md).toMatch(/moved games are a subset of the exposed games/);
  });
});

describe("the prereg generator (E5b T6b)", () => {
  const r = (deck: string, arm: "greedy" | "held", games: number, x: number): ExposureRow => ({ deck, arm, games, exposedT4: 0, exposedT8: 0, exposedT10: x, byKind: { lost: 0, gained: 0, classMark: 0 }, touchedCards: [], changedCount: 0, ranCount: 0, commanderTouched: false });
  test("each cap is its T10 share plus the margin in points, rounded, and capped at 1; capTotal is the pooled share plus the margin", () => {
    const d = preregDraft([r("a", "greedy", 1000, 100), r("a", "held", 1000, 995), r("b", "greedy", 1000, 0), r("b", "held", 1000, 1000)], 1, "abc", 1000);
    expect(d.capByDeckArm).toEqual({ "a|greedy": 0.11, "a|held": 1, "b|greedy": 0.01, "b|held": 1 });
    expect(d.capTotal).toBeCloseTo((2095 / 4000) + 0.01, 9);
    expect(d.cells).toEqual({});
    expect(d.exposure).toEqual({ commit: "abc", margin: 1, trials: 1000, decks: 2, source: "clauses-exposure" });
  });
  test("a float-noisy sum does not tip up (0.07 + 0.01 is 0.08), and a cap is rounded UP at 6 decimals, never below the true share", () => {
    expect(preregDraft([r("a", "greedy", 100, 7)], 1, "c", 100).capByDeckArm["a|greedy"]).toBe(0.08);
    const c = preregDraft([r("a", "greedy", 3, 1)], 0, "c", 3).capByDeckArm["a|greedy"]!;
    expect(c).toBe(0.333334); expect(c).toBeGreaterThanOrEqual(1 / 3);
    expect(preregDraft([r("a", "greedy", 3, 2)], 0, "c", 3).capTotal).toBe(0.666667);
  });
});

describe("the effect table (E5b T6b, static)", () => {
  const step = (op: string, extra: object = {}) => ({ op, ...extra });
  test("onClassOf reads the compiled clauses' steps; a card the plan does not run is none", () => {
    expect(onClassOf([{ kind: "spell", steps: [step("draw"), step("discard")] }])).toBe("draw");
    expect(onClassOf([{ kind: "spell", steps: [step("search", { to: "hand", object: { types: ["creature"] } })] }])).toBe("tutor");
    expect(onClassOf([{ kind: "spell", steps: [step("search", { to: "battlefield", object: { types: ["land"] } })] }])).toBe("land-to-hand/ramp search");
    expect(onClassOf([{ kind: "triggered", steps: [step("add-mana")] }])).toBe("mana");
    expect(onClassOf([{ kind: "triggered", steps: [step("gain-life")] }])).toBe("life");
    expect(onClassOf([{ kind: "triggered", steps: [step("add-counter")] }])).toBe("other");
    expect(onClassOf([])).toBe("none");
  });
  test("offClassOf: the draw extractor, the land-to-hand extractor, another extractor (lost), else none", () => {
    expect(offClassOf({ draws: true, landToHand: false, lost: true })).toBe("draw");
    expect(offClassOf({ draws: false, landToHand: true, lost: true })).toBe("land-to-hand/ramp search");
    expect(offClassOf({ draws: false, landToHand: false, lost: true })).toBe("tutor");
    expect(offClassOf({ draws: false, landToHand: false, lost: false })).toBe("none");
  });
  test("the table groups by transition with distinct cards, deck slots and the top cards, and the md says it is static", () => {
    const e = [
      { deck: "d1", card: "Relic", off: "draw" as const, on: "none" as const, copies: 1 },
      { deck: "d2", card: "Relic", off: "draw" as const, on: "none" as const, copies: 1 },
      { deck: "d1", card: "Cultivate", off: "none" as const, on: "land-to-hand/ramp search" as const, copies: 1 },
    ];
    const t = effectsTable(e);
    const dn = t.find((x) => x.off === "draw" && x.on === "none")!;
    expect([dn.cards, dn.slots, dn.decks, dn.top]).toEqual([1, 2, 2, [{ name: "Relic", decks: 2 }]]);
    expect(t.length).toBe(2);
    const md = effectsMarkdown(t, "abc").join("\n");
    expect(md).toContain("draw | none"); expect(md).toContain("no game outcome");
  });
});
