import { describe, expect, test } from "vitest";
import type { DeckCard } from "@edh-seer/matcher/types";
import { ARMS, dnCheck, identityViolations, summarise, type DeckInputs, type DnReport } from "./sim-do-nothing-core.js";

const card = (name: string, typeLine: string, manaValue: number, manaCost?: string): DeckCard => ({
  card: { name, typeLine, oracleText: "", keywords: [], colors: [], manaValue, ...(manaCost ? { manaCost } : {}), ...(typeLine.startsWith("Basic Land") ? { producedMana: ["G"] } : {}) } as never, tags: null,
});
const many = (n: number, f: (i: number) => DeckCard): DeckCard[] => Array.from({ length: n }, (_, i) => f(i));
const deck: DeckInputs = {
  id: "syn", commanders: [card("Cmd 4", "Legendary Creature — Cat", 4, "{4}")],
  library: [...many(37, (i) => card(`Forest ${i}`, "Basic Land — Forest", 0)), ...many(30, (i) => card(`Vanilla 3 ${i}`, "Sorcery", 3, "{3}")), ...many(32, (i) => card(`Blank 16 ${i}`, "Sorcery", 16, "{16}"))],
};

/** A fabricated run of `n` games and one turn. */
const run = (codes: number[], pay: number[]): Parameters<typeof identityViolations>[0] => {
  const count = (c: number): number => codes.filter((x) => x === c).length;
  return { doNothing: { nothingPayable: [count(1)], onlyHeldPayable: [count(2)], residual: [count(3)], residualCommander: [0] }, doNothingGames: [codes], doNothingPayable: [pay] } as never;
};

describe("identityViolations", () => {
  test("a consistent run has none", () => {
    expect(identityViolations(run([0, 1, 2, 3], [1, 0, 1, 1]), 4, 1).violations).toBe(0);
  });
  test("nothing payable but a play was made", () => {
    const v = identityViolations(run([0, 1], [0, 0]), 2, 1);
    // the game itself, and the aggregate: one do-nothing turn is below 1 - P(any payable) = 2 of 2
    expect(v.violations).toBe(2);
    expect(v.first).toContain("nothing payable but a spell was cast");
  });
  test("something payable in series (a), and nothing payable in (b) or (c)", () => {
    expect(identityViolations(run([1], [1]), 1, 1).first).toContain("something payable but the turn is in series (a)");
    expect(identityViolations(run([2], [0]), 1, 1).first).toContain("series (b)");
    expect(identityViolations(run([3], [0]), 1, 1).first).toContain("series (c)");
  });
  test("a histogram that is not the codes is caught, and so is an unknown code", () => {
    const r = run([1, 1, 2], [0, 0, 1]);
    r.doNothing!.nothingPayable = [1];
    expect(identityViolations(r, 3, 1).first).toContain("are not the codes");
    expect(identityViolations(run([7], [1]), 1, 1).first).toContain("code 7");
  });
  test("a run with no per-game codes is refused", () => {
    expect(() => identityViolations({ doNothing: { nothingPayable: [], onlyHeldPayable: [], residual: [], residualCommander: [] } } as never, 1, 1)).toThrow(/no per-game/);
  });
});

describe("dnCheck on a small deck, both arms, T1-T15", () => {
  test.each(ARMS.map((a) => ({ arm: a })))("$arm.name: no violation, no residual (the plain step casts the payable commander, unit 4.5e), series shares add up", ({ arm }) => {
    const r = dnCheck(deck, arm, 400, 15);
    expect(r.violations).toBe(0);
    expect(r.gameTurns).toBe(6000);
    expect(r.other).toEqual([]);
    for (let T = 0; T < 15; T++) expect(r.a[T]! + r.b[T]! + r.c[T]!).toBeLessThanOrEqual(400);
    // Until unit 4.5e this deck's commander was never cast and every late turn was commander-only residual; now it is cast, so there is none.
    expect(r.c).toEqual(Array(15).fill(0));
    expect(r.commanderOnly).toEqual(Array(15).fill(0));
  });
});

describe("summarise", () => {
  const rep = (over: Partial<DnReport>): DnReport => ({ deck: "d", arm: "greedy", trials: 100, turns: 15, gameTurns: 1500, violations: 0, a: Array(15).fill(10), b: Array(15).fill(20), c: Array(15).fill(30), commanderOnly: Array(15).fill(25), other: [], ...over });
  test("residual split, the context means and the pass verdict", () => {
    const s = summarise([rep({}), rep({ deck: "e", other: [{ turn: 8, card: "Dark Ritual", games: 3 }] })]);
    expect(s.residual).toBe(900);
    expect(s.commanderOnly).toBe(750);
    expect(s.otherResidual).toBe(150);
    expect(s.others).toEqual([{ deck: "e", arm: "greedy", turn: 8, card: "Dark Ritual", games: 3 }]);
    expect(s.context.find((x) => x.turn === 4)).toMatchObject({ a: 0.1, b: 0.2, c: 0.3 });
    expect(s.ok).toBe(true);
    expect(s.lines.join("\n")).toContain("e [greedy] T8 Dark Ritual: 3 game(s)");
  });
  test("any violation fails, and an empty run does not pass", () => {
    expect(summarise([rep({ violations: 1, firstViolation: "x" })]).ok).toBe(false);
    expect(summarise([]).ok).toBe(false);
  });
});
