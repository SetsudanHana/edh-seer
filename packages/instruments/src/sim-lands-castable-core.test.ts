import { describe, expect, test } from "vitest";
import type { DeckCard } from "@edh-seer/matcher/types";
import { ARMS, landsViolations, lcCheck, neverViolations, summarise, type DeckInputs } from "./sim-lands-castable-core.js";
import { TURNS as HORIZON } from "./sim-lands-castable-core.js";

const card = (name: string, typeLine: string, manaValue: number, manaCost?: string): DeckCard => ({
  card: { name, typeLine, oracleText: "", keywords: [], colors: [], manaValue, ...(manaCost ? { manaCost } : {}), ...(typeLine.startsWith("Basic Land") ? { producedMana: ["G"] } : {}) } as never, tags: null,
});
const many = (n: number, f: (i: number) => DeckCard): DeckCard[] => Array.from({ length: n }, (_, i) => f(i));
const deck: DeckInputs = {
  id: "syn", commanders: [card("Cmd 4", "Legendary Creature — Cat", 4, "{4}")],
  library: [...many(37, (i) => card(`Forest ${i}`, "Basic Land — Forest", 0)), ...many(30, (i) => card(`Vanilla 3 ${i}`, "Sorcery", 3, "{3}")), ...many(32, (i) => card(`Blank 16 ${i}`, "Sorcery", 16, "{16}"))],
};

/** A fabricated run of `n` games and one turn; each game is [lands, castable, activations, seen, played, discarded, code, payable]. */
type Game = [number, number, number, number, number, number, number, number];
const run = (games: Game[]): Parameters<typeof landsViolations>[0] => {
  const col = (i: number): number[] => games.map((g) => g[i]!);
  const hist = (xs: number[]): number[] => { const h: number[] = []; for (const x of xs) h[x] = (h[x] ?? 0) + 1; return Array.from(h, (n) => n ?? 0); };
  const joint: number[][] = [];
  for (const g of games) ((joint[g[0]] ??= [])[g[1]] = ((joint[g[0]] ??= [])[g[1]] ?? 0) + 1);
  return {
    landsInHand: { lands: [hist(col(0))], castable: [hist(col(1))], joint: [joint.map((r) => Array.from(r ?? [], (n) => n ?? 0))] },
    landsInHandGames: { lands: [col(0)], castable: [col(1)], activations: [col(2)], seen: [col(3)], played: [col(4)], discarded: [col(5)] },
    doNothing: { nothingPayable: [games.filter((g) => g[6] === 1).length], onlyHeldPayable: [0], residual: [0], residualCommander: [0] },
    doNothingGames: [col(6)], doNothingPayable: [col(7)],
  } as never;
};
const ok: Game[] = [[2, 3, 0, 3, 1, 0, 0, 1], [0, 0, 0, 1, 1, 0, 1, 0], [1, 0, 1, 2, 1, 0, 0, 1]];

describe("landsViolations", () => {
  test("a consistent run has none, and the C(T) = 0 games are named: series (a), or an activation payable", () => {
    const v = landsViolations(run(ok), 3, 1);
    expect(v.violations).toBe(0);
    expect([v.cZero[0], v.seriesA[0], v.activationOnly[0]]).toEqual([2, 1, 1]);
  });
  test("a play with no payable card or activation is a violation (a ritual cast counts in C(T))", () => {
    expect(landsViolations(run([[1, 0, 0, 2, 1, 0, 0, 1]]), 1, 1).first).toContain("a play (a ritual cast counts in C(T))");
  });
  test("conservation: lands seen not in hand + played + discarded", () => {
    const v = landsViolations(run([[2, 3, 0, 4, 1, 0, 0, 1]]), 1, 1);
    expect(v.violations).toBe(1);
    expect(v.first).toContain("lands seen 4 is not in hand 2 + played 1 + discarded 0");
  });
  test("series (a) with a payable card, and with a payable activation", () => {
    expect(landsViolations(run([[1, 1, 0, 2, 1, 0, 1, 0]]), 1, 1).first).toContain("series (a) with 1 payable card");
    expect(landsViolations(run([[1, 0, 2, 2, 1, 0, 1, 0]]), 1, 1).first).toContain("series (a) with 0 payable card(s) and 2 payable activation");
  });
  test("no payable card or activation, yet not series (a) and no play", () => {
    expect(landsViolations(run([[1, 0, 0, 2, 1, 0, 2, 1]]), 1, 1).first).toContain("series (b)");
    expect(landsViolations(run([[1, 0, 0, 2, 1, 0, 3, 1]]), 1, 1).first).toContain("series (c)");
  });
  test("a histogram that is not the per-game values', and the wrong number of games", () => {
    const r = run(ok);
    r.landsInHand!.lands[0] = [3];
    expect(landsViolations(r, 3, 1).first).toContain("lands histogram");
    expect(landsViolations(run(ok), 5, 1).first).toContain("not 5 long");
  });
});

describe("neverViolations", () => {
  const nc = (o: Partial<NonNullable<Parameters<typeof neverViolations>[0]["neverCastable"]>>) => ({ neverCastable: { names: ["A", "B"], seen: [3, 2], never: [1, 0], perDeck: [2, 1], ...o }, neverCastableGames: [0, 1, 0] }) as never;
  test("consistent counts have none", () => expect(neverViolations(nc({}), 3).violations).toBe(0));
  test("a card never payable in more games than saw it, and a distribution that does not add up", () => {
    expect(neverViolations(nc({ never: [4, 0], perDeck: [2, 1] }), 3).first).toContain("A: never 4 of seen 3");
    expect(neverViolations(nc({ perDeck: [1, 1] }), 3).first).toContain("sum to the trials");
  });
});

describe("lcCheck on a small deck, through the entry's own call", () => {
  test.each(ARMS)("$name: no violation in 100 games to T8, and the summary reads it", (arm) => {
    const rep = lcCheck(deck, arm, 100, 8);
    expect(rep.violations, rep.firstViolation).toBe(0);
    expect(rep.cZero).toHaveLength(8);
    expect(rep.cZero.map((n, i) => n - rep.seriesA[i]! - rep.activationOnly[i]!)).toEqual(Array(8).fill(0));
    const s = summarise([rep]);
    expect(s.ok).toBe(true);
    expect(s.lines.join("\n")).toContain("violations: 0");
  }, 60_000);
  test("a violation turns the summary red", () => {
    const rep = lcCheck(deck, ARMS[0], 20, 3);
    expect(summarise([{ ...rep, violations: 1, firstViolation: "x" }]).ok).toBe(false);
    expect(summarise([]).ok).toBe(false);
  });
});

/** #2034, owner ruling 2026-12-15 "Everything to T10": this check runs the product horizon. */
test("sim-lands-castable runs T1-T10", () => { expect(HORIZON).toBe(10); });
