import { describe, expect, test } from "vitest";
import { compareRecords, countDiffering, evaluateMove, explained, extrasOf, formatClasses, formatRows, speedLines, summariseArm, type E2Flag, type GameOutcome, type MoveRow } from "./sim-engine-move-core.js";

const flag = (o: Partial<E2Flag> = {}): E2Flag => ({ split: 0, splitWitnessed: 0, unexplained: 0, ledgerOnly: 0, offPhase: false, holdFloat: 0, commitRefused: 0, keeperDropped: 0, keeperHeld: 0, plainTurns: [], fastTurns: [], castableTurns: [], ...o });
const cell = (id: "mana>=6@T6", k: number) => ({ id, n: 100, k });
const row = (outs: GameOutcome[], over: Partial<MoveRow> = {}): MoveRow => ({
  deck: "precon/X", arm: "greedy", summary: summariseArm(outs), cellsOld: [cell("mana>=6@T6", 50)], cellsNew: [cell("mana>=6@T6", 50)],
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

const withTrace = (k: number): MoveRow => row(Array.from({ length: 100 }, (_, i) => ({ game: i, flag: flag() })), { summary: summariseArm(Array.from({ length: 100 }, (_, i) => ({ game: i, flag: flag() })), 10, k) });
const quiet = (n: number, from = 100): GameOutcome[] => Array.from({ length: n }, (_, i) => ({ game: from + i, flag: flag() }));

describe("the traced-versus-untraced check", () => {
  const rec = (n: number, mana = 1) => ({ hand: [n, n + 1], mana: [mana, 2], neverCastable: [0] });
  test("counts the games whose record differs, in any column and any turn, and a missing game", () => {
    const a = [rec(1), rec(2), rec(3), rec(4)];
    expect(countDiffering(a, [rec(1), rec(2), rec(3), rec(4)])).toBe(0);
    expect(countDiffering(a, [rec(1), rec(2, 9), rec(3), rec(4)])).toBe(1);
    expect(countDiffering(a, [rec(9), rec(2, 9), rec(3), rec(4)])).toBe(2);
    expect(countDiffering(a, [rec(1), rec(2), rec(3)])).toBe(1);
  });
});

describe("the keeperHeld kind", () => {
  test("a moved game whose only explanation is keeperHeld is counted apart; one with a witnessed split too is not", () => {
    const s = summariseArm([
      { game: 0, flag: flag({ keeperHeld: 1 }), moved: { turn: 2, check: "doNothing" } },
      { game: 1, flag: flag({ keeperHeld: 1, splitWitnessed: 1, split: 1 }), moved: { turn: 2, check: "mana" } },
      { game: 2, flag: flag({ keeperHeld: 2 }) }, { game: 3, flag: flag() },
    ]);
    expect(s).toMatchObject({ keeperGames: 3, moved: 2, movedKeeperOnly: 1, movedUnexplained: 0 });
    expect(explained(flag({ keeperHeld: 1 }))).toBe(true);
    expect(formatRows([row([], { summary: s })]).join("\n")).toMatch(/keepOnly/);
  });
});

describe("the gate", () => {
  test("a moved game with an explained event passes; each kind explains", () => {
    for (const f of [flag({ split: 1, splitWitnessed: 1 }), flag({ offPhase: true }), flag({ holdFloat: 2 })]) {
      expect(explained(f)).toBe(true);
      const v = evaluateMove([row([{ game: 0, flag: f, moved: { turn: 3, check: "mana" } }, ...quiet(99)])]);
      expect(v.pass).toBe(true);
      expect(v.movedUnexplained).toBe(0);
    }
  });
  test("an UNEXPLAINED move fails, and is printed with its deck, arm, game, turn and check", () => {
    const v = evaluateMove([row([{ game: 7, flag: flag(), moved: { turn: 4, check: "doNothing" } }])]);
    expect(v.pass).toBe(false);
    expect(v.movedUnexplained).toBe(1);
    expect(v.lines.join("\n")).toMatch(/unexplained move: precon\/X \[greedy\] game 7 turn 4 check doNothing/);
    expect(v.lines.join("\n")).toMatch(/FAIL/);
  });
  test("a split with no witness is not an explanation: the move fails, and so does the event even when the game did not move", () => {
    const f = flag({ split: 1, unexplained: 1, where: "T2: 2 steps" });
    expect(explained(f)).toBe(false);
    expect(evaluateMove([row([{ game: 0, flag: f, moved: { turn: 2, check: "mana" } }])]).pass).toBe(false);
    const v = evaluateMove([row([{ game: 0, flag: f }])]);
    expect(v.pass).toBe(false);
    expect(v.unexplainedEvents).toBe(1);
    expect(v.lines.join("\n")).toMatch(/unexplained event: .*T2: 2 steps/);
  });
  test("a game whose record differs with the trace on and off fails item 1 even when nothing moved", () => {
    const r = withTrace(3);
    expect(evaluateMove([r]).items[0]!.pass).toBe(false);
    expect(evaluateMove([r]).lines.join("\n")).toMatch(/with the trace on and off: 3/);
    expect(evaluateMove([withTrace(0)]).items[0]!.pass).toBe(true);
  });
  test("the commit counter alone explains nothing", () => {
    expect(explained(flag({ commitRefused: 3 }))).toBe(false);
    expect(evaluateMove([row([{ game: 0, flag: flag({ commitRefused: 3 }), moved: { turn: 1, check: "hand" } }])]).pass).toBe(false);
  });
  test("no moved games passes; only the first ten unexplained moves are kept", () => {
    expect(evaluateMove([row([{ game: 0, flag: flag() }])]).pass).toBe(true);
    const many = Array.from({ length: 30 }, (_, i): GameOutcome => ({ game: i, flag: flag(), moved: { turn: 1, check: "hand" } }));
    const s = summariseArm(many);
    expect(s.movedUnexplained).toBe(30);
    expect(s.firstMoved).toHaveLength(10);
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
  test("item 2: a deck-arm over 10% fails; so does an overall share over 4%", () => {
    const moved = (k: number, n: number): GameOutcome[] => Array.from({ length: n }, (_, i) => ({ game: i, flag: flag({ offPhase: true }), ...(i < k ? { moved: { turn: 1, check: "hand" } } : {}) }));
    expect(item([row(moved(11, 100))], 2).pass).toBe(false);
    expect(item([row(moved(10, 100))], 2).pass).toBe(false); // 10% overall > 4%
    expect(item([row(moved(10, 100)), ...Array.from({ length: 9 }, () => row(moved(0, 100)))], 2).pass).toBe(true); // 1% overall, 10% on the one deck-arm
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
    { game: 0, flag: flag({ split: 1, splitWitnessed: 1, commitRefused: 2 }), moved: { turn: 1, check: "hand" } },
    { game: 1, flag: flag({ offPhase: true, holdFloat: 1 }) },
    { game: 2, flag: flag() }, { game: 3, flag: flag({ commitRefused: 1 }) },
  ];
  test("shares by kind and the commit counter's share and mean", () => {
    const s = summariseArm(outs);
    expect(s).toMatchObject({ games: 4, moved: 1, split: 1, offPhase: 1, holdFloat: 1, flagged: 2, movedExplained: 1, movedUnexplained: 0, commitGames: 2, commitSum: 3 });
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
