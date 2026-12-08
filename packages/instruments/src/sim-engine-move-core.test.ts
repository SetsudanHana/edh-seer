import { describe, expect, test } from "vitest";
import { compareRecords, evaluateMove, explained, extrasOf, formatClasses, formatRows, speedLines, summariseArm, type E2Flag, type GameOutcome, type MoveRow } from "./sim-engine-move-core.js";

const flag = (o: Partial<E2Flag> = {}): E2Flag => ({ split: 0, splitWitnessed: 0, unexplained: 0, ledgerOnly: 0, offPhase: false, holdFloat: 0, commitRefused: 0, ...o });
const cell = (id: "mana>=6@T6", k: number) => ({ id, n: 100, k });
const row = (outs: GameOutcome[], over: Partial<MoveRow> = {}): MoveRow => ({
  deck: "precon/X", arm: "greedy", summary: summariseArm(outs), cellsOld: [cell("mana>=6@T6", 50)], cellsNew: [cell("mana>=6@T6", 55)],
  extrasOld: { castsPerGame: 3, castableTurnShare: 0.5 }, extrasNew: { castsPerGame: 3.5, castableTurnShare: 0.6 }, hasMultiUnit: true, hasOffPhase: false, oldMs: 1, newMs: 1, ...over,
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

describe("the gate", () => {
  test("a moved game with an explained event passes; each kind explains", () => {
    for (const f of [flag({ split: 1, splitWitnessed: 1 }), flag({ offPhase: true }), flag({ holdFloat: 2 })]) {
      expect(explained(f)).toBe(true);
      const v = evaluateMove([row([{ game: 0, flag: f, moved: { turn: 3, check: "mana" } }, { game: 1, flag: flag() }])]);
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
