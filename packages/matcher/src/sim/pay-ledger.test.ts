import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { countsCover, turnPayable, variantsOf, type PaySource, type PayStep } from "./pay-ledger.js";
import { poolPayable } from "./pay-pool.js";

describe("the colour-blind count check", () => {
  test("a 3-unit source and one 1-unit source cannot cover needs 2 and 2 (each source goes whole to one step)", () => {
    expect(countsCover([2, 2], [[3, 3], [1, 1]])).toBe(false);
  });
  test("the same turn through turnPayable is refused", () => {
    const sol = (key: string, mana: number): PaySource => ({ key, mana, colors: 32 });
    const board = [sol("a", 3), sol("b", 1)];
    const steps: PayStep[] = [{ board, pips: ["any", "any"] }, { board, pips: ["any", "any"] }];
    expect(turnPayable(steps, { board, mana: 0 }, { budget: 0, dpMaxStates: 0 })).toBe(false);
  });
  test("a many-colour pip paid by a non-greedy unit choice inside one tap (the DP must keep every maximum cover)", () => {
    // X taps for two units, each {W/U}; Y makes {W}. Pips {W}, {W}, {U}: X must cover the {U} pip and one {W}, Y the other {W}. A cover set that took X's two units for the two {W} pips first would strand the {U}.
    const X: PaySource = { key: "x", mana: 1, colors: 3, bonus: [{ colors: 3, ifColourless: false }] };
    const Y: PaySource = { key: "y", mana: 1, colors: 1 };
    const board = [X, Y];
    const steps: PayStep[] = [{ board, pips: [1, 1, 2] }];
    expect(turnPayable(steps, { board, mana: 0 }, { budget: 0 })).toBe(true);
    expect(turnPayable(steps, { board, mana: 0 }, { budget: 0, dpMaxStates: 0 })).toBe(true);
  });
  test("a feasible split is covered", () => {
    expect(countsCover([2, 2], [[2, 2], [2, 2]])).toBe(true);
    expect(countsCover([3, 1], [[3, 3], [1, 1]])).toBe(true);
  });
  test("a source gives nothing to a step it is not on", () => {
    expect(countsCover([1, 1], [[1, 0], [1, 0]])).toBe(false);
  });
  test("too many states: no verdict is guessed, it is not refused", () => {
    expect(countsCover([50, 50], [[1, 1], [1, 1]], 3)).toBe(true);
  });
});

describe("the captured slow infeasible turn", () => {
  test("is refused within the search budget (was 22.5 s through the class search)", () => {
    const f = JSON.parse(readFileSync(new URL("./__fixtures__/pay-ledger-slow-infeasible.json", import.meta.url), "utf8")) as { steps: PayStep[]; hold: { board: PaySource[]; mana: number } };
    const stats = { relaxations: 0 };
    expect(turnPayable(f.steps, f.hold, { stats })).toBe(false);
    // The work, not the clock: the search stops at its budget (400) and never reaches the unbounded run that took 22.5 s.
    expect(stats.relaxations).toBeLessThanOrEqual(401);
  }, 30_000);
});

describe("the captured slow turn that only colours refuse", () => {
  test("is refused within the search budget (was 269 s through the class search)", () => {
    const f = JSON.parse(readFileSync(new URL("./__fixtures__/pay-ledger-slow-infeasible-colour.json", import.meta.url), "utf8")) as { steps: PayStep[]; hold: { board: PaySource[]; mana: number } };
    const stats = { relaxations: 0 };
    expect(turnPayable(f.steps, f.hold, { stats })).toBe(false);
    expect(stats.relaxations).toBeLessThanOrEqual(401);
  }, 30_000);
});

describe("a source that makes no plain unit has no colourless-conditional variant", () => {
  // The bonus fires only when the tap made a {C}; a source making 0 mana makes none, so it adds nothing.
  const zero: PaySource = { key: "a", mana: 0, colors: 32, bonus: [{ colors: 32, ifColourless: true }] };
  test("variantsOf gives no unit", () => { expect(variantsOf(zero)).toEqual([[]]); });
  test("so neither checker pays {2} with it", () => {
    const steps: PayStep[] = [{ board: [zero], pips: ["any", "any"] }];
    expect(turnPayable(steps, { board: [], mana: 0 })).toBe(false);
    expect(poolPayable(steps, { board: [], mana: 0 })).toBe(false);
    expect(poolPayable([{ board: [zero], pips: ["any"] }], { board: [], mana: 0 })).toBe(false);
  });
});
