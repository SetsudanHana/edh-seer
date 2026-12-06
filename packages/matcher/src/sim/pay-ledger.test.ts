import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { countsCover, turnPayable, type PaySource, type PayStep } from "./pay-ledger.js";

describe("the colour-blind count check", () => {
  test("a 3-unit source and one 1-unit source cannot cover needs 2 and 2 (each source goes whole to one step)", () => {
    expect(countsCover([2, 2], [[3, 3], [1, 1]])).toBe(false);
  });
  test("the same turn through turnPayable is refused", () => {
    const sol = (key: string, mana: number): PaySource => ({ key, mana, colors: 32 });
    const board = [sol("a", 3), sol("b", 1)];
    const steps: PayStep[] = [{ board, pips: ["any", "any"] }, { board, pips: ["any", "any"] }];
    expect(turnPayable(steps, { board, mana: 0 })).toBe(false);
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
  test("is refused at once (was 22.5 s through the class search)", () => {
    const f = JSON.parse(readFileSync(new URL("./__fixtures__/pay-ledger-slow-infeasible.json", import.meta.url), "utf8")) as { steps: PayStep[]; hold: { board: PaySource[]; mana: number } };
    const t = performance.now();
    expect(turnPayable(f.steps, f.hold)).toBe(false);
    expect(performance.now() - t).toBeLessThan(500);
  }, 8_000);
});

describe("the captured slow turn that only colours refuse", () => {
  test("is refused in well under a second (was 269 s through the class search)", () => {
    const f = JSON.parse(readFileSync(new URL("./__fixtures__/pay-ledger-slow-infeasible-colour.json", import.meta.url), "utf8")) as { steps: PayStep[]; hold: { board: PaySource[]; mana: number } };
    const t = performance.now();
    expect(turnPayable(f.steps, f.hold)).toBe(false);
    expect(performance.now() - t).toBeLessThan(1500);
  }, 8_000);
});
