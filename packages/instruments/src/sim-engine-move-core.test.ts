import { describe, expect, test } from "vitest";
import { scaleAttributed, evaluateScaling, scalingMarkdown, type ScaleRow, castAttributed, castMarkdown, castSpeedLines, evaluateCastTrigger, type CastRow, attributeMoved, strictAttribution, directionOf, directionVerdict, evaluateHeld, heldClassOf, heldMarkdown, heldSpeedLines, pairedStats, reserveKind, colourBoundTotal, type HeldRow, evaluateTimings, timingsMarkdown, type TimingsRow, evaluateTaps, tapsMarkdown, type TapsRow, commitRowOf, summariseCommit, compareRecords, evaluateMove, extrasOf, formatClasses, formatRows, speedLines, summariseArm, type ArmSummary, type E2Flag, type GameOutcome, type Identity, type MoveRow, type RefSample } from "./sim-engine-move-core.js";

const flag = (o: Partial<E2Flag> = {}): E2Flag => ({ differing: 0, float: 0, holdFloat: 0, keeperHeld: 0, unexplained: 0, ledgerOnly: 0, offPhase: false, planMismatch: 0, replays: 0, replayMs: 0, commitRefused: 0, keeperDropped: 0, plainTurns: [], fastTurns: [], castableTurns: [], ...o });
const proven = (kind: "float" | "holdFloat" | "keeperHeld" = "float"): E2Flag => flag({ differing: 1, [kind]: 1 });
const cell = (id: "mana>=6@T6", k: number) => ({ id, n: 100, k });
const row = (outs: GameOutcome[], over: Partial<MoveRow> = {}): MoveRow => ({
  deck: "precon/X", arm: "greedy", summary: summariseArm(outs, 10, { hashDiffers: false, memoRan: true }), cellsOld: [cell("mana>=6@T6", 50)], cellsNew: [cell("mana>=6@T6", 50)],
  extrasOld: { castsPerGame: 3, castableTurnShare: 0.5 }, extrasNew: { castsPerGame: 3, castableTurnShare: 0.5 }, hasMultiUnit: true, hasOffPhase: false, oldMs: 1, newMs: 1, ...over,
});

describe("compareRecords", () => {
  test("equal records: undefined; the first differing turn and column otherwise", () => {
    const a = { hand: ["a", "b", "c"], mana: [1, 2, 3], never: [0] };
    expect(compareRecords(a, { ...a })).toBeUndefined();
    expect(compareRecords(a, { ...a, mana: [1, 2, 4] })).toEqual({ turn: 3, check: "mana" });
    expect(compareRecords(a, { ...a, hand: ["a", "x", "c"], mana: [1, 9, 3] })).toEqual({ turn: 2, check: "hand" });
    expect(compareRecords(a, { ...a, never: [1] })).toEqual({ turn: 0, check: "never" });
  });
});

const quiet = (n: number, from = 100): GameOutcome[] => Array.from({ length: n }, (_, i) => ({ game: from + i, flag: flag() }));
const sumOf = (outs: GameOutcome[], identity: Partial<Identity> = {}, ref?: RefSample): ArmSummary => summariseArm(outs, 10, { hashDiffers: false, memoRan: true, ...identity }, ref);
const rowWith = (summary: ArmSummary): MoveRow => row([], { summary });
const itemOne = (summary: ArmSummary) => evaluateMove([rowWith(summary)]).items[0]!;

describe("item 1 by proven payments (Amendment 5)", () => {
  test("(a) a moved game holding a proven differing check passes, whatever the kind; a moved game holding none fails and is printed with deck, arm, game, turn and check", () => {
    for (const k of ["float", "holdFloat", "keeperHeld"] as const) {
      const v = evaluateMove([row([{ game: 0, flag: proven(k), moved: { turn: 3, check: "mana" } }, ...quiet(99)])]);
      expect(v.pass).toBe(true);
      expect(v.movedUnclosed).toBe(0);
    }
    const v = evaluateMove([row([{ game: 7, flag: flag(), moved: { turn: 4, check: "doNothing" } }])]);
    expect(v.pass).toBe(false);
    expect(v.movedUnclosed).toBe(1);
    expect(v.lines.join("\n")).toMatch(/moved game with no differing check: precon\/X \[greedy\] game 7 turn 4 check doNothing/);
  });
  test("an offPhase game fails (c) even when its move is closed by a differing check", () => {
    const v = evaluateMove([row([{ game: 0, flag: flag({ differing: 1, float: 1, offPhase: true }), moved: { turn: 2, check: "mana" } }, ...quiet(99)])]);
    expect(v.pass).toBe(false);
    expect(v.lines.join("\n")).toMatch(/\(c\) offPhase games: 1/);
  });
  test("(b) an unexplained differing check fails whether or not the game moved, and prints its description", () => {
    const f = flag({ differing: 1, unexplained: 1, ledgerOnly: 1, where: "T2: 2 steps, a yes whose plan does not replay" });
    expect(evaluateMove([row([{ game: 0, flag: f }])]).pass).toBe(false);
    const v = evaluateMove([row([{ game: 0, flag: f }])]);
    expect(v.unexplainedEvents).toBe(1);
    expect(v.lines.join("\n")).toMatch(/unexplained: .*T2: 2 steps/);
  });
  test("(d) a result hash that moves with the trace, a plan output that moves a verdict, a memoCheck failure each fail; a clean run passes", () => {
    const outs = quiet(10, 0);
    expect(itemOne(sumOf(outs)).pass).toBe(true);
    expect(itemOne(sumOf(outs, { hashDiffers: true })).pass).toBe(false);
    expect(itemOne(sumOf(outs, { memoError: "stale asked memo hit" })).pass).toBe(false);
    expect(itemOne(sumOf([{ game: 0, flag: flag({ planMismatch: 2 }) }])).pass).toBe(false);
    expect(evaluateMove([rowWith(sumOf(outs, { hashDiffers: true }))]).lines.join("\n")).toMatch(/trace on and off: 1/);
    expect(evaluateMove([rowWith(sumOf(outs, { memoError: "stale asked memo hit" }))]).lines.join("\n")).toMatch(/memoCheck: precon\/X \[greedy\] stale asked memo hit/);
  });
  test("(f) a decided mismatch with the explicit-tap reference fails and is printed; undecided ones are reported and do not fail", () => {
    const outs = quiet(10, 0);
    const ok: RefSample = { sampled: 40, decided: 31, mismatches: 0, undecided: 9, yes: 20, no: 11, ms: 1234 };
    expect(itemOne(sumOf(outs, {}, ok)).pass).toBe(true);
    expect(evaluateMove([rowWith(sumOf(outs, {}, ok))]).lines.join("\n")).toMatch(/DECIDED MISMATCHES 0 \(must be 0\), undecided 9/);
    const bad: RefSample = { ...ok, mismatches: 1, first: "pool true, reference false: T3 ..." };
    expect(itemOne(sumOf(outs, {}, bad)).pass).toBe(false);
    expect(evaluateMove([rowWith(sumOf(outs, {}, bad))]).lines.join("\n")).toMatch(/reference mismatch: precon\/X \[greedy\] pool true, reference false/);
  });
  test("the commit counter alone explains nothing", () => {
    expect(evaluateMove([row([{ game: 0, flag: flag({ commitRefused: 3 }), moved: { turn: 1, check: "hand" } }])]).pass).toBe(false);
  });
  test("no moved games passes; only the first ten unclosed moves are kept; the proven checks are counted by kind", () => {
    expect(evaluateMove([row([{ game: 0, flag: flag() }])]).pass).toBe(true);
    const many = Array.from({ length: 30 }, (_, i): GameOutcome => ({ game: i, flag: flag(), moved: { turn: 1, check: "hand" } }));
    const s = summariseArm(many);
    expect(s.movedUnclosed).toBe(30);
    expect(s.firstMoved).toHaveLength(10);
    const k = summariseArm([{ game: 0, flag: flag({ differing: 3, float: 2, holdFloat: 1 }) }, { game: 1, flag: flag({ differing: 1, keeperHeld: 1, replays: 4, replayMs: 2.5 }) }]);
    expect(k).toMatchObject({ differingChecks: 4, floatChecks: 2, holdFloatChecks: 1, keeperChecks: 1, floatGames: 1, holdFloatGames: 1, keeperGames: 1, replays: 4, replayMs: 2.5 });
  });
});

const NEUTRAL: GameOutcome[] = [{ game: 0, flag: flag(), moved: undefined }, ...Array.from({ length: 99 }, (_, i) => ({ game: i + 1, flag: flag() }))];
const withCells = (over: Partial<MoveRow>): MoveRow => row(NEUTRAL, over);
const item = (rows: MoveRow[], id: number) => evaluateMove(rows).items.find((x) => x.id === id)!;

describe("pre-registration items 2-5", () => {
  test("a neutral deck-arm passes every item", () => {
    const v = evaluateMove([withCells({})]);
    expect(v.items.map((i) => i.pass)).toEqual([true, true, true, true, true]);
    expect(v.lines.join("\n")).toMatch(/item 1 PASS/);
  });
  test("item 2: a deck-arm over 12% fails; so does an overall share over 4%", () => {
    const moved = (k: number, n: number): GameOutcome[] => Array.from({ length: n }, (_, i) => ({ game: i, flag: flag({ differing: 1, float: 1 }), ...(i < k ? { moved: { turn: 1, check: "hand" } } : {}) }));
    expect(item([row(moved(11, 100))], 2).pass).toBe(false);
    expect(item([row(moved(10, 100))], 2).pass).toBe(false); // 10% overall > 4%
    expect(item([row(moved(12, 100)), ...Array.from({ length: 9 }, () => row(moved(0, 100)))], 2).pass).toBe(true); // 1.2% overall, 12% on the one deck-arm
    expect(item([row(moved(13, 100)), ...Array.from({ length: 9 }, () => row(moved(0, 100)))], 2).pass).toBe(false); // 13% on the one deck-arm
    expect(item([row(moved(11, 100)), ...Array.from({ length: 9 }, () => row(moved(0, 100)))], 2).name).toMatch(/<= 12% per deck-arm/);
    expect(item([row(moved(4, 100))], 2).pass).toBe(true);
    expect(item([row(moved(5, 100))], 2).pass).toBe(false);
  });
  test("item 3: mean casts NEW-OLD below -0.01 fails, as does any deck-arm falling more than 0.05; a deck with upkeep mana is not in the class", () => {
    const casts = (d: number, o: Partial<MoveRow> = {}) => withCells({ extrasNew: { castsPerGame: 3 + d, castableTurnShare: 0.5 }, ...o });
    expect(item([casts(-0.005)], 3).pass).toBe(true);
    expect(item([casts(-0.02)], 3).pass).toBe(false);
    expect(item([casts(0.5), casts(-0.06)], 3).pass, "the mean is fine, one deck-arm fell more than 0.05").toBe(false);
    expect(item([casts(-0.5, { hasOffPhase: true })], 3).detail.join("\n")).toMatch(/vacuous/);
    expect(item([casts(-0.5, { hasOffPhase: true })], 3).pass).toBe(true);
  });
  test("item 4: |d| <= 0.01 on a proportion cell and 0.05 on mean-cards, per arm, mean over decks", () => {
    const cellsAt = (k: number, id: "mana>=6@T6" | "mean-cards@T8" = "mana>=6@T6") => (id === "mana>=6@T6" ? [{ id, n: 100, k }] : [{ id, n: 100, sum: k, sumSq: 0 }]);
    const r = (k: number, id: "mana>=6@T6" | "mean-cards@T8" = "mana>=6@T6") => withCells({ cellsOld: cellsAt(50, id), cellsNew: cellsAt(k, id) });
    expect(item([r(51)], 4).pass).toBe(true);
    expect(item([r(52)], 4).pass).toBe(false);
    expect(item([r(45)], 4).pass).toBe(false);
    expect(item([r(55, "mean-cards@T8")], 4).pass, "0.05 cards is the cap").toBe(true);
    expect(item([r(56, "mean-cards@T8")], 4).pass).toBe(false);
  });
  test("item 5: decks with upkeep or end-step mana must go down or equal on casts and P(mana>=6@T6); an increase fails", () => {
    const off = (dCast: number, dMana: number) => withCells({ hasOffPhase: true, extrasNew: { castsPerGame: 3 + dCast, castableTurnShare: 0.5 }, cellsNew: [cell("mana>=6@T6", 50 + dMana)] });
    expect(item([off(-0.3, -3)], 5).pass).toBe(true);
    expect(item([off(0, 0)], 5).pass).toBe(true);
    expect(item([off(0.1, 0)], 5).pass).toBe(false);
    expect(item([off(0, 1)], 5).pass).toBe(false);
    expect(item([withCells({})], 5).detail.join("\n")).toMatch(/vacuous/);
  });
});

describe("the report", () => {
  const outs: GameOutcome[] = [
    { game: 0, flag: flag({ differing: 1, float: 1, commitRefused: 2 }), moved: { turn: 1, check: "hand" } },
    { game: 1, flag: flag({ differing: 1, holdFloat: 1 }) },
    { game: 2, flag: flag() }, { game: 3, flag: flag({ commitRefused: 1 }) },
  ];
  test("shares by kind and the commit counter's share and mean", () => {
    const s = summariseArm(outs);
    expect(s).toMatchObject({ games: 4, moved: 1, differingGames: 2, floatGames: 1, holdFloatGames: 1, movedUnclosed: 0, unexplainedEvents: 0, commitGames: 2, commitSum: 3 });
    const text = formatRows([row(outs)]).join("\n");
    expect(text).toContain("25.00%");
    expect(text).toContain("0.7500");
  });
  test("class means and the extras", () => {
    expect(formatClasses([row(outs), row(outs, { deck: "precon/Y", hasMultiUnit: false })]).join("\n")).toMatch(/\[greedy\] has >= 2-unit source \(1 decks\)/);
    expect(extrasOf([2, 2], [[1, 0], [1, 1]])).toEqual({ castsPerGame: 0.5, castableTurnShare: 0.75 });
  });
  test("the speed table: median, p90 and max ms per game per set and path", () => {
    const lines = speedLines([{ id: "S-FIX", arm: "greedy", now: 2000, old: 1000, frozen: 500 }, { id: "precon/A", arm: "greedy", now: 4000, old: 2000, frozen: 1000 }], 1000);
    const cols = (prefix: string): string[] => lines.find((l) => l.startsWith(prefix))!.split(" ").filter((x) => x !== "");
    expect(cols("S-FIX    now").slice(2, 3)).toEqual(["1"]);
    expect(cols("S-FIX    now")[3]).toBe("2.000");
    expect(cols("PRE-206  old")[3]).toBe("2.000");
  });
});

describe("summariseCommit (E4b task 7)", () => {
  const rows = [commitRowOf("a", "greedy", { games: 100, flaggedGames: 20, checks: 500, commitDifferingChecks: 30, commitReverse: 0 }), commitRowOf("b", "greedy", { games: 100, flaggedGames: 2, checks: 500, commitDifferingChecks: 2, commitReverse: 0 }), commitRowOf("c", "holdUp2", { games: 100, flaggedGames: 6, checks: 500, commitDifferingChecks: 6, commitReverse: 0 })];
  test("the cap is the flagged share plus one point; the summary counts the deck-arms over 12% and over 4%", () => {
    expect(rows[0]!.cap).toBeCloseTo(0.21, 10);
    const s = summariseCommit(rows);
    expect(s.overallShare).toBeCloseTo(28 / 300, 10);
    expect(s.median).toBeCloseTo(0.06, 10);
    expect(s.max).toBeCloseTo(0.2, 10);
    expect([s.over12, s.over4, s.reverseTotal]).toEqual([1, 2, 0]);
    expect(s.top10.map((r) => r.deck)).toEqual(["a", "c", "b"]);
  });
  test("a digest difference is counted per deck-arm; the below-E2 list is data, not a verdict", () => {
    const r = [commitRowOf("a", "greedy", { games: 10, flaggedGames: 1, checks: 5, commitDifferingChecks: 1, commitReverse: 0, digestEqual: true }), commitRowOf("b", "greedy", { games: 10, flaggedGames: 1, checks: 5, commitDifferingChecks: 1, commitReverse: 0, digestEqual: false }), commitRowOf("c", "greedy", { games: 10, flaggedGames: 1, checks: 5, commitDifferingChecks: 1, commitReverse: 0 })];
    expect(r.map((x) => x.digestEqual)).toEqual([true, false, null]);
    expect(summariseCommit(r).digestMismatches).toBe(1);
  });
  test("a deck-arm with fewer flagged games than E2's commit games is reported", () => {
    const s = summariseCommit(rows, new Map([["a|greedy", 20], ["b|greedy", 3], ["c|holdUp2", 6]]));
    expect(s.belowE2).toEqual([{ deck: "b", arm: "greedy", now: 2, e2: 3 }]);
  });
});

describe("--mode commit: the prereg caps and directions", () => {
  const mana = (k: number) => ({ id: "mana>=6@T6" as const, n: 100, k });
  const dn = (k: number) => ({ id: "doNothing(a)@T4" as const, n: 100, k });
  const tr = (o: Partial<TapsRow> = {}): TapsRow => ({ deck: "precon/X", arm: "greedy", games: 100, moved: 3, movedShare: 0.03, flaggedGames: 10, movedUnflagged: 0, firstUnflagged: [], cap: 0.11, cellsOld: [mana(50), dn(10)], cellsNew: [mana(49), dn(11)], extrasOld: { castsPerGame: 3, castableTurnShare: 0.5 }, extrasNew: { castsPerGame: 2.99, castableTurnShare: 0.5 }, oldMs: 1, newMs: 1, ...o });
  test("inside the cap, no unflagged moved game, directions held: pass", () => {
    const v = evaluateTaps([tr()]);
    expect(v.pass).toBe(true);
    expect(v.passing).toBe(1);
  });
  test("a moved share over the cap, a moved game with no flagged check, and a deck-arm with no cap each fail", () => {
    expect(evaluateTaps([tr({ movedShare: 0.12 })]).failing).toHaveLength(1);
    expect(evaluateTaps([tr({ movedUnflagged: 1, firstUnflagged: [{ game: 4, turn: 2, check: "mana" }] })]).pass).toBe(false);
    expect(evaluateTaps([tr({ cap: null })]).pass).toBe(false);
    expect(tapsMarkdown(evaluateTaps([tr({ movedUnflagged: 1, firstUnflagged: [{ game: 4, turn: 2, check: "mana" }] })]), "abc").join("\n")).toMatch(/game 4 turn 2 mana/);
  });
  test("directions: casts may rise by 0.01 at most, P(mana>=6@T6) may not rise, do-nothing (a) may not fall; each is named with its deck-arm", () => {
    const names = (r: TapsRow): string[] => evaluateTaps([r]).violations.filter((x) => x.deck !== "ALL").map((x) => x.cell.id);
    expect(names(tr({ extrasNew: { castsPerGame: 3.02, castableTurnShare: 0.5 } }))).toEqual(["casts/game T1-T10"]);
    expect(names(tr({ cellsNew: [mana(51), dn(11)] }))).toEqual(["mana>=6@T6"]);
    expect(names(tr({ cellsNew: [mana(49), dn(9)] }))).toEqual(["doNothing(a)@T4"]);
    expect(evaluateTaps([tr({ cellsNew: [mana(51), dn(9)] })]).pass).toBe(false);
  });
});

describe("--mode timings: moved games against the permanents that carry a timing", () => {
  const cellsOf2 = (k: number) => [{ id: "mana>=6@T6" as const, n: 100, k }];
  const tr = (o: Partial<TimingsRow> = {}): TimingsRow => ({ deck: "precon/X", arm: "greedy", games: 100, moved: 4, movedShare: 0.04, movedNoTimingCard: 0, firstNoTimingCard: [], gamesWithTimingCard: 30, cellsOld: cellsOf2(50), cellsNew: cellsOf2(52), extrasOld: { castsPerGame: 3, castableTurnShare: 0.5 }, extrasNew: { castsPerGame: 3.1, castableTurnShare: 0.5 }, ...o });
  test("moved games with a timing card are reported, the cells are 'either' (none is a violation), and a moved game with none is counted and named", () => {
    const v = evaluateTimings([tr(), tr({ deck: "precon/Y", moved: 0, movedShare: 0 })]);
    expect(v.moved).toBe(4);
    expect(v.deckArmsMoved).toBe(1);
    expect(v.movedNoTimingCard).toBe(0);
    expect(v.overall.every((c) => c.ok)).toBe(true);
    const bad = evaluateTimings([tr({ movedNoTimingCard: 2, firstNoTimingCard: [7, 9] })]);
    expect(bad.movedNoTimingCard).toBe(2);
    expect(timingsMarkdown(bad, "aaa", "bbb").join("\n")).toMatch(/precon\/X \[greedy\]: 2 moved game\(s\) with none \(first: games 7, 9\)/);
  });
});

describe("H1 held move: classification", () => {
  test("the class is the cheapest printed mana value among the held instants", () => {
    expect(heldClassOf([])).toBe("none");
    expect(heldClassOf([3, 5])).toBe("3+");
    expect(heldClassOf([4, 2, 7])).toBe("2");
    expect(heldClassOf([2, 1, 6])).toBe("1");
    expect(heldClassOf([0, 4])).toBe("0");
    expect(heldClassOf([9])).toBe("3+");
  });
  test("the directions: none and 0/1 rise, 2 none, 3+ fall", () => {
    expect([directionOf("none"), directionOf("0"), directionOf("1"), directionOf("2"), directionOf("3+")]).toEqual(["rise", "rise", "rise", "none", "fall"]);
  });
  test("reserveKind: exactly [[any,any]] is any2, every other R is a named kind", () => {
    expect(reserveKind([["any", "any"]])).toBe("any2");
    expect(reserveKind([])).toBe("empty");
    expect(reserveKind([["any"]])).toBe("cheaper");
    expect(reserveKind([[]])).toBe("cheaper");
    expect(reserveKind([["any", "any", "any"]])).toBe("dearer");
    expect(reserveKind([["any", 2]])).toBe("colour-bound-2");
    expect(reserveKind([["any", "any"], [4, "any"]])).toBe("colour-bound-2");
    expect(reserveKind([[1, 1]])).toBe("colour-bound-2");
    expect(reserveKind([[1]])).toBe("colour-bound-cheaper");
    expect(reserveKind([[1, "any", "any"]])).toBe("colour-bound-dearer");
    expect(reserveKind([[1, "any", "any"], [2]])).toBe("colour-bound-cheaper");
    expect(colourBoundTotal({ "colour-bound-cheaper": 1, "colour-bound-2": 2, "colour-bound-dearer": 4 })).toBe(7);
  });
});

describe("H1 held move: attribution", () => {
  test("a moved game is attributed to the first turn at or before the first difference whose R is not any2", () => {
    expect(attributeMoved(["any2", "any2", "empty", "dearer"], 3)).toEqual({ kind: "empty", turn: 3 });
    expect(attributeMoved(["any2", "cheaper", "empty"], 3)).toEqual({ kind: "cheaper", turn: 2 });
    expect(attributeMoved(["any2", "any2", "empty"], 2)).toBeNull();
    expect(attributeMoved(["any2", "any2", "any2"], 3)).toBeNull();
  });
  test("a difference in a per-game column (turn 0) reads the whole horizon; a turn with no trace attributes nothing", () => {
    expect(attributeMoved(["any2", "any2", "colour-bound-2"], 0)).toEqual({ kind: "colour-bound-2", turn: 3 });
    expect(attributeMoved([undefined, undefined, "empty"], 2)).toBeNull();
  });
});

describe("H1 held move: direction", () => {
  test("pairedStats: mean and standard error of the paired difference", () => {
    const s = pairedStats([1, 2, 3, 4], [2, 2, 5, 5]);
    expect(s.n).toBe(4);
    expect(s.mean).toBeCloseTo(1, 12);
    expect(s.se).toBeCloseTo(Math.sqrt(2 / 3) / 2, 12);
    expect(pairedStats([1, 1], [1, 1])).toEqual({ n: 2, mean: 0, se: 0 });
  });
  test("a miss is a move against direction by more than 2 standard errors", () => {
    expect(directionVerdict("1", -0.5, 0.2)).toBe("MISS");
    expect(directionVerdict("1", -0.3, 0.2)).toBe("ok");
    expect(directionVerdict("1", 0.9, 0.2)).toBe("ok");
    expect(directionVerdict("3+", 0.5, 0.2)).toBe("MISS");
    expect(directionVerdict("3+", 0.3, 0.2)).toBe("ok");
    expect(directionVerdict("3+", -2, 0.2)).toBe("ok");
    expect(directionVerdict("2", -5, 0.1)).toBe("reported");
    expect(directionVerdict("none", -0.1, 0)).toBe("MISS");
    expect(directionVerdict("none", 0, 0)).toBe("ok");
  });
});

const hrow = (o: Partial<HeldRow> = {}): HeldRow => ({
  deck: "precon/X", cls: "1", cheapest: 1, games: 100, greedyMoved: 0, holdMoved: 10, attributed: { empty: 6, cheaper: 4, dearer: 0, "colour-bound-cheaper": 0, "colour-bound-2": 0, "colour-bound-dearer": 0 }, unattributed: 0, firstUnattributed: [], strict: { any2: 0, empty: 0, cheaper: 0, dearer: 0, "colour-bound-cheaper": 0, "colour-bound-2": 0, "colour-bound-dearer": 0, untraced: 0 }, firstStrictUnattributed: [], strictTurn0: { empty: 0, cheaper: 0, dearer: 0, "colour-bound-cheaper": 0, "colour-bound-2": 0, "colour-bound-dearer": 0, "n/a": 0 },
  noHeld: false, digestEqualToGreedy: false, castsOld: 3, castsNew: 3.2, castDiff: 0.2, castSe: 0.05, underShare: 0.1, movedShare: 0.1, namesOutsideClass: 0, oldMs: 1, newMs: 1, ...o,
});

describe("H1 held move: the gates", () => {
  test("a clean run passes all three gates", () => {
    const v = evaluateHeld([hrow(), hrow({ deck: "precon/Y", cls: "none", cheapest: null, noHeld: true, digestEqualToGreedy: true, holdMoved: 0, movedShare: 0, attributed: { empty: 0, cheaper: 0, dearer: 0, "colour-bound-cheaper": 0, "colour-bound-2": 0, "colour-bound-dearer": 0 } })]);
    expect(v.pass).toBe(true);
    expect(v.lines.filter((l) => /^gate/.test(l)).every((l) => l.includes("PASS"))).toBe(true);
  });
  test("a greedy moved game, an unattributed game and a no-held digest difference each fail their own gate", () => {
    const g1 = evaluateHeld([hrow({ greedyMoved: 1 })]);
    expect(g1.pass).toBe(false);
    expect(g1.gates.map((g) => g.pass)).toEqual([false, true, true]);
    const g2 = evaluateHeld([hrow({ unattributed: 2, firstUnattributed: [{ trial: 4, turn: 3 }, { trial: 9, turn: 5 }] })]);
    expect(g2.gates.map((g) => g.pass)).toEqual([true, false, true]);
    expect(g2.lines.some((l) => l.includes("precon/X") && l.includes("trial 4"))).toBe(true);
    const g3 = evaluateHeld([hrow({ cls: "none", cheapest: null, noHeld: true, digestEqualToGreedy: false })]);
    expect(g3.gates.map((g) => g.pass)).toEqual([true, true, false]);
  });
  test("the unattributed list shows 20 at most, over all decks", () => {
    const many = Array.from({ length: 30 }, (_, i) => ({ trial: i, turn: 1 }));
    const v = evaluateHeld([hrow({ unattributed: 30, firstUnattributed: many.slice(0, 20) }), hrow({ deck: "precon/Z", unattributed: 30, firstUnattributed: many.slice(0, 20) })]);
    expect(v.lines.filter((l) => l.startsWith("  UNATTRIBUTED")).length).toBe(20);
  });
  test("a direction miss is reported and is not a gate", () => {
    const v = evaluateHeld([hrow({ cls: "3+", cheapest: 3, castDiff: 0.5, castSe: 0.1 })]);
    expect(v.directionMisses.map((m) => m.deck)).toEqual(["precon/X"]);
    expect(v.pass).toBe(true);
    expect(v.lines.some((l) => l.includes("MISS") && l.includes("direction"))).toBe(true);
    expect(heldMarkdown(v, "abc").join("\n")).toContain("precon/X");
  });
  test("a deck with held instants none of which was ever drawn is held to the digest too", () => {
    const v = evaluateHeld([hrow({ cls: "2", cheapest: 2, neverHeld: true, digestEqualToGreedy: false })]);
    expect(v.gates[2]!.pass).toBe(false);
  });
});

describe("H1 held move: the speed table", () => {
  test("pair vs frozen pair and held vs hold2, per deck and in total", () => {
    const lines = heldSpeedLines([{ id: "precon/A", pair: 200, frozenPair: 100, held: 120, hold2: 100 }, { id: "precon/B", pair: 400, frozenPair: 100, held: 250, hold2: 200 }], 100);
    expect(lines.join("\n")).toContain("2.00x");
    expect(lines.join("\n")).toContain("precon/B");
    expect(lines.join("\n")).toContain("1.25x");
  });
});

describe("H1 held move: strict attribution (reported, not gated)", () => {
  test("the kind of R on the first differing turn itself", () => {
    expect(strictAttribution(["empty", "empty", "any2", "dearer"], 3)).toEqual({ kind: "any2", turn: 3, turn0: false });
    expect(strictAttribution(["empty", "any2", "dearer"], 3)).toEqual({ kind: "dearer", turn: 3, turn0: false });
    expect(strictAttribution(["empty"], 3)).toEqual({ kind: "untraced", turn: 3, turn0: false });
  });
  test("turn 0 reads the last turn whose R is not any2, or n/a", () => {
    expect(strictAttribution(["empty", "cheaper", "any2"], 0)).toEqual({ kind: "cheaper", turn: 2, turn0: true });
    expect(strictAttribution(["any2", undefined, "any2"], 0)).toEqual({ kind: "n/a", turn: 0, turn0: true });
  });
  test("evaluateHeld totals it, lists the strict-unattributed, and does not gate on it", () => {
    const v = evaluateHeld([hrow({ strict: { any2: 3, empty: 5, cheaper: 1, dearer: 0, "colour-bound-cheaper": 0, "colour-bound-2": 1, "colour-bound-dearer": 0, untraced: 0 }, firstStrictUnattributed: [{ trial: 7, turn: 4 }], strictTurn0: { empty: 0, cheaper: 0, dearer: 0, "colour-bound-cheaper": 0, "colour-bound-2": 0, "colour-bound-dearer": 0, "n/a": 2 } })]);
    expect(v.strict.unattributed).toBe(3);
    expect(v.strict.turn0["n/a"]).toBe(2);
    expect(v.pass).toBe(true);
    expect(v.lines.some((l) => l.startsWith("  STRICT-UNATTRIBUTED precon/X trial 7 first turn 4"))).toBe(true);
    expect(v.lines.some((l) => l.includes("colour-bound 1 (cheaper 0 / 2 1 / dearer 0)"))).toBe(true);
    expect(heldMarkdown(v, "abc").join("\n")).toContain("Strict attribution");
  });
});

describe("L1 cast-trigger move", () => {
  const row = (over: Partial<CastRow> = {}): CastRow => ({ deck: "calibration/x", arm: "greedy", inScope: true, games: 100, moved: 10, unattributed: 0, firstUnattributed: [], fired: 40, castsOld: 8, castsNew: 9, castDiff: 1, castSe: 0.1, oldMs: 1, newMs: 1, ...over });
  test("a game is attributed by a firing at or before its first differing turn; turn 0 (a per-game column) by any firing", () => {
    expect(castAttributed(3, 3)).toBe(true);
    expect(castAttributed(3, 4)).toBe(true);
    expect(castAttributed(4, 3)).toBe(false);
    expect(castAttributed(0, 3)).toBe(false);
    expect(castAttributed(5, 0)).toBe(true);
    expect(castAttributed(0, 0)).toBe(false);
  });
  test("a moved out-of-scope deck, an unattributed in-scope game and a fall by more than 2 se each fail their own item", () => {
    expect(evaluateCastTrigger([row(), row({ inScope: false, moved: 0, castDiff: 0 })]).pass).toBe(true);
    const leak = evaluateCastTrigger([row({ inScope: false, moved: 1 })]);
    expect(leak.gates[0]!.pass).toBe(false);
    expect(leak.pass).toBe(false);
    const un = evaluateCastTrigger([row({ unattributed: 2, firstUnattributed: [{ trial: 4, turn: 2 }] })]);
    expect(un.gates[1]!.pass).toBe(false);
    expect(un.lines.join("\n")).toContain("UNATTRIBUTED calibration/x [greedy] trial 4");
    const fall = evaluateCastTrigger([row({ castDiff: -0.5, castSe: 0.1 })]);
    expect(fall.pass).toBe(true);
    expect(fall.directionMisses).toHaveLength(1);
    expect(evaluateCastTrigger([row({ castDiff: -0.1, castSe: 0.1 })]).directionMisses).toHaveLength(0);
  });
  test("the markdown names the in-scope decks and the speed table its ratio", () => {
    const rows = [row(), row({ deck: "precon/y", inScope: false, moved: 0 })];
    const md = castMarkdown(evaluateCastTrigger(rows), "abc", rows).join("\n");
    expect(md).toContain("calibration/x");
    expect(md).not.toContain("| precon/y");
    expect(castSpeedLines([{ id: "precon/y", off: 100, on: 110, inScope: false }], 100).join("\n")).toContain("1.100x");
  });
});

describe("L2 scaling move", () => {
  const row = (over: Partial<ScaleRow> = {}): ScaleRow => ({ deck: "calibration/x", arm: "greedy", inScope: true, games: 100, moved: 10, strict: 7, helperOnly: 1, loose: 2, unattributed: 0, firstUnattributed: [], paid: 40, castsOld: 8, castsNew: 9, castDiff: 1, castSe: 0.1, oldMs: 1, newMs: 1, ...over });
  test("a game is attributed by a payment at or before its first differing turn; turn 0 (a per-game column) by any", () => {
    expect(scaleAttributed(3, 3)).toBe(true);
    expect(scaleAttributed(3, 4)).toBe(true);
    expect(scaleAttributed(4, 3)).toBe(false);
    expect(scaleAttributed(0, 3)).toBe(false);
    expect(scaleAttributed(5, 0)).toBe(true);
  });
  test("the markdown names the helper-only class: a read source on the battlefield and no payment that tapped it", () => {
    const md = scalingMarkdown(evaluateScaling([row()]), "abc", [row()]).join("\n");
    expect(md).toContain("helper only");
  });
  test("a moved out-of-scope deck and an unattributed game each fail their gate; a fall is reported by name and gates nothing", () => {
    expect(evaluateScaling([row(), row({ inScope: false, moved: 0 })]).pass).toBe(true);
    const leak = evaluateScaling([row({ inScope: false, moved: 1 })]);
    expect(leak.gates[0]!.pass).toBe(false);
    const un = evaluateScaling([row({ unattributed: 2, firstUnattributed: [{ trial: 4, turn: 2, check: "hand" }] })]);
    expect(un.gates[1]!.pass).toBe(false);
    expect(un.lines.join("\n")).toContain("UNATTRIBUTED calibration/x [greedy] trial 4 first turn 2 (hand)");
    const fall = evaluateScaling([row({ castDiff: -0.5, castSe: 0.1 })]);
    expect(fall.pass).toBe(true);
    expect(fall.falls).toHaveLength(1);
    expect(fall.lines.join("\n")).toContain("calibration/x [greedy] -0.5000");
    expect(evaluateScaling([row({ castDiff: -0.1, castSe: 0.1 })]).falls).toHaveLength(0);
  });
  test("the gate-2 detail counts strict and loose separately; the markdown lists the in-scope decks only", () => {
    const rows = [row(), row({ deck: "precon/y", inScope: false, moved: 0 })];
    const v = evaluateScaling(rows);
    expect(v.gates[1]!.detail).toContain("strict 7; helper-only 1; loose only 2");
    const md = scalingMarkdown(v, "abc", rows).join("\n");
    expect(md).toContain("calibration/x");
    expect(md).not.toContain("| precon/y");
  });
});
