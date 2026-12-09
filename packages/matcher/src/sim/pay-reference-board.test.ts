import { describe, expect, test } from "vitest";
import { refNaive, refSym, type Src } from "./pay-reference-board.js";

// A source whose colour mask is 0 makes `mana` units of NO type (owner 2026-12-09): they pay generic pips and the hold-up, never a coloured pip.
const s = (key: string, mana: number, colors: number): Src => ({ key, mana, colors });
describe("units of no type on the board reference", () => {
  const a: Src[] = [s("l0", 1, 2), s("l1", 1, 0), s("l2", 1, 2), s("r0", 2, 32)];
  const b: Src[] = [s("l0", 1, 32), s("l1", 1, 32), s("l2", 1, 32), s("l4", 1, 32), s("l3", 1, 0), s("r0", 2, 32)];
  const cases: [string, Src[], (number | "any")[]][] = [["(a)", a, [2, "any", "any", "any", "any"]], ["(b)", b, Array.from({ length: 7 }, () => "any" as const)]];
  for (const [name, board, pips] of cases) {
    test(`${name} is payable`, () => {
      expect(refSym([{ board, pips }], { board, mana: 0 }, 1e6, 5000).ok).toBe(true);
      expect(refNaive([{ board, pips }], { board, mana: 0 }, 1e6, 5000).ok).toBe(true);
    });
  }
  test("a coloured pip only the mask-0 source could pay is not payable", () => {
    const board = [s("m", 1, 0)];
    expect(refSym([{ board, pips: [2] }], { board, mana: 0 }, 1e5).ok).toBe(false);
    expect(refNaive([{ board, pips: [2] }], { board, mana: 0 }, 1e5).ok).toBe(false);
  });
  test("the hold-up counts a no-type unit", () => {
    const board = [s("m", 1, 0)];
    expect(refSym([], { board, mana: 1 }, 1e5).ok).toBe(true);
    expect(refNaive([], { board, mana: 1 }, 1e5).ok).toBe(true);
  });
});
