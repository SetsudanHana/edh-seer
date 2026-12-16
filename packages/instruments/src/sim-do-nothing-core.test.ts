import { describe, expect, test } from "vitest";
import type { DeckCard } from "@edh-seer/matcher/types";
import { simulateCanonical } from "@edh-seer/matcher/sim-entry";

const simulateCanonicalFor = (d: { commanders: DeckCard[]; library: DeckCard[] }, h: 0 | "held", t: number, n: number, held: { answers: ReadonlySet<string>; protection: ReadonlySet<string> }) =>
  simulateCanonical(d.commanders, d.library, { trials: t, turns: n, holdUp: h, answers: held.answers, protection: held.protection, doNothing: "perGame", cardsAvailable: "perGame", heldManaUp: "perGame", landsInHand: "perGame" }).result;
import { ARMS, dnCheck, identityRun, identityViolations, summarise, summariseIdentity, type DeckInputs, type DnReport } from "./sim-do-nothing-core.js";
import { TURNS as HORIZON } from "./sim-do-nothing-core.js";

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

describe("dnCheck on a small deck, both arms, T1-T10", () => {
  test.each(ARMS.map((a) => ({ arm: a })))("$arm.name: no violation, no residual (the plain step casts the payable commander, unit 4.5e), series shares add up", ({ arm }) => {
    const r = dnCheck(deck, arm, 400, 10);
    expect(r.violations).toBe(0);
    expect(r.gameTurns).toBe(4000);
    expect(r.other).toEqual([]);
    for (let T = 0; T < 10; T++) expect(r.a[T]! + r.b[T]! + r.c[T]!).toBeLessThanOrEqual(400);
    // Until unit 4.5e this deck's commander was never cast and every late turn was commander-only residual; now it is cast, so there is none.
    expect(r.c).toEqual(Array(10).fill(0));
    expect(r.commanderOnly).toEqual(Array(10).fill(0));
  });
});

describe("summarise", () => {
  const rep = (over: Partial<DnReport>): DnReport => ({ deck: "d", arm: "greedy", trials: 100, turns: 10, gameTurns: 1000, violations: 0, a: Array(10).fill(10), b: Array(10).fill(20), c: Array(10).fill(30), commanderOnly: Array(10).fill(25), other: [], ...over });
  test("residual split, the context means and the pass verdict", () => {
    const s = summarise([rep({}), rep({ deck: "e", other: [{ turn: 8, card: "Dark Ritual", games: 3 }] })]);
    expect(s.residual).toBe(600);
    expect(s.commanderOnly).toBe(500);
    expect(s.otherResidual).toBe(100);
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

describe("identityRun: the per-game identity of greedy and hold-up before the first held instant (H1)", () => {
  test("a deck with no held instant: the whole record of every game is compared and equal", () => {
    const row = identityRun(deck, 300, 10);
    expect(row.violations).toBe(0);
    expect(row.wholeRecordGames).toBe(300);
    expect(row.compared).toBeGreaterThan(300 * 10 * 8);
    expect(row.underReserved).toEqual(Array(10).fill(0));
    expect(summariseIdentity([row]).ok).toBe(true);
  });
  test("a deck with held instants: games are equal up to their first held turn, and the verdict fails if the hold-up arm's record is changed before it", () => {
    const removal = { abilities: [{ kind: "on-cast", effect: { kind: "" }, emits: [{ verb: "leaves", subject: { control: "opp", token: null, type: "creature", scope: "target" } }], repeats: "once" }] };
    const withAnswers: DeckInputs = { id: "ans", commanders: [], library: [...many(37, (i) => card(`Forest ${i}`, "Basic Land — Forest", 0)), ...many(10, (i) => ({ ...card(`Answer 2 ${i}`, "Instant", 2, "{2}"), tags: removal as never, card: { ...card(`Answer 2 ${i}`, "Instant", 2, "{2}").card, oracleText: "Exile target creature." } })), ...many(52, (i) => card(`Vanilla 3 ${i}`, "Sorcery", 3, "{3}"))] };
    const row = identityRun(withAnswers, 400, 10);
    expect(row.violations).toBe(0);
    expect(row.wholeRecordGames).toBeLessThan(100);
    expect(row.firstHeld.reduce((a, b) => a + b, 0) + row.wholeRecordGames).toBe(400);
    // a run whose hold-up arm lost a mana point on turn 1 of a game that holds no instant until later is caught
    const tampered = identityRun(withAnswers, 400, 10, (d, h, t, n) => {
      const r = simulateCanonicalFor(d, h, t, n, { answers: new Set(d.library.filter((c) => c.card.name.startsWith("Answer")).map((c) => c.card.name)), protection: new Set<string>() });
      if (h === "held") { const k = r.firstHeldTurn!.findIndex((f) => f > 2); r.manaAt[0]![k]!++; }
      return r;
    });
    expect(tampered.violations).toBe(1);
    expect(summariseIdentity([tampered]).ok).toBe(false);
  });
  test("an empty run does not pass", () => { expect(summariseIdentity([]).ok).toBe(false); });
});

/** #2034, owner ruling 2026-12-15 "Everything to T10": this check runs the product horizon. */
test("sim-do-nothing runs T1-T10", () => { expect(HORIZON).toBe(10); });
