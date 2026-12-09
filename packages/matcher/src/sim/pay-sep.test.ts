import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { poolPayable } from "./pay-pool.js";
import { sepPayable } from "./pay-sep.js";
import { refSym } from "./pay-reference-board.js";
import { randomTurn, rng, toPool } from "./pay-fuzz-gen.js";
import { turnPayable, type PaySource, type PayStep } from "./pay-ledger.js";

// `sepPayable` is `poolPayable` with every payment in its own phase, answered by a DP over the tapped set instead of the pool's search over distributions (which explodes on real boards).
const W = 1, U = 2, B = 4, G = 16, C = 32;
const src = (key: string, colors: number, mana = 1, bonus?: PaySource["bonus"]): PaySource => ({ key, mana, colors, ...(bonus ? { bonus } : {}) });
const sepAsPool = (steps: readonly PayStep[], hold: { board: readonly PaySource[]; mana: number }): boolean => poolPayable(steps.map((x, i) => ({ ...x, phase: i })), hold);

describe("sepPayable: hand cases", () => {
  test("a Sol Ring tapped for {C}{C} pays two {1} spells in one phase (pool yes) but not in two phases (sep no)", () => {
    const ring = src("ring", C, 2);
    const steps: PayStep[] = [{ board: [ring], pips: ["any"] }, { board: [ring], pips: ["any"] }];
    expect(poolPayable(steps, { board: [], mana: 0 })).toBe(true);
    expect(sepPayable(steps, { board: [], mana: 0 })).toBe(false);
  });
  test("carrying is not needed: one {1} each from two lands, and a ring paying one two-pip step", () => {
    const a = src("a", G), b = src("b", G), ring = src("ring", C, 2);
    expect(sepPayable([{ board: [a, b], pips: ["any"] }, { board: [a, b], pips: [G] }], { board: [], mana: 0 })).toBe(true);
    expect(sepPayable([{ board: [ring], pips: ["any", "any"] }], { board: [], mana: 0 })).toBe(true);
  });
  test("a source on only the later board cannot pay the earlier step", () => {
    const a = src("a", G);
    expect(sepPayable([{ board: [], pips: ["any"] }, { board: [a], pips: ["any"] }], { board: [], mana: 0 })).toBe(false);
    expect(sepPayable([{ board: [a], pips: ["any"] }, { board: [], pips: [] }], { board: [], mana: 0 })).toBe(true);
  });
  test("the hold-up counts untapped hold-board sources at their best variant, and a tapped source is gone", () => {
    const ring = src("ring", C, 2), a = src("a", G);
    expect(sepPayable([{ board: [a], pips: [G] }], { board: [ring], mana: 2 })).toBe(true);
    expect(sepPayable([{ board: [ring], pips: ["any"] }], { board: [ring], mana: 1 })).toBe(false);
    expect(sepPayable([{ board: [a], pips: [G] }], { board: [a], mana: 1 })).toBe(false);
  });
  test("a tap bonus makes a unit: a colourless-conditional bonus fires only on {C}", () => {
    const l = src("l", C | W, 1, [{ colors: U, ifColourless: true }]);
    expect(sepPayable([{ board: [l], pips: [W, U] }], { board: [], mana: 0 })).toBe(false);
    expect(sepPayable([{ board: [l], pips: [C, U] }], { board: [], mana: 0 })).toBe(true);
    expect(sepPayable([{ board: [l], pips: [B] }], { board: [], mana: 0 })).toBe(false);
  });
});

describe("sepPayable: the captured Eldrazi input", () => {
  const input = JSON.parse(readFileSync(new URL("./__fixtures__/pay-sep-eldrazi.json", import.meta.url), "utf8")) as { steps: PayStep[]; hold: { board: PaySource[]; mana: number } };
  test("answers within 2 s, and as the independent explicit-tap reference does (or the reference cannot decide)", () => {
    const t0 = performance.now();
    const v = sepPayable(input.steps, input.hold);
    expect(performance.now() - t0).toBeLessThan(2000);
    const ref = refSym(input.steps.map((s, i) => ({ ...s, phase: i })), input.hold, 5_000_000, 60_000);
    console.log(`sep-eldrazi: sep=${v} refSym=${ref.ok} ops=${ref.ops} classes=${ref.classes}`);
    if (ref.ok !== undefined) expect(v).toBe(ref.ok);
    // refSym cannot decide it (5M ops, undecided: 8 classes, 7 payments), so it is pinned against the ledger (`pay-ledger.ts`), which pay-fuzz.test.ts pins equal to the pool with a phase per payment; it answers NO here in about 0.3 s (401 relaxations), the answer a hand count supports: the total units fit (31 for 24 pips) but the colours do not.
    expect(v).toBe(false);
    expect(turnPayable(input.steps, input.hold)).toBe(false);
  }, 120_000);
});

describe("sepPayable: equals the pool with a phase per payment", () => {
  test("2,400 random turns (bonuses, multi-unit sources, any pips, hold-ups, sources missing from boards)", () => {
    const r = rng(0x5E9);
    let yes = 0, no = 0, multi = 0, hold = 0, any = 0;
    const bad: string[] = [];
    for (let i = 0; i < 2400; i++) {
      const l = toPool(randomTurn(r, i % 2 === 1));
      const a = sepPayable(l.steps, l.hold), b = sepAsPool(l.steps, l.hold);
      if (a) yes++; else no++;
      if (l.steps.some((s) => s.board.some((x) => x.mana >= 2 || (x.bonus?.length ?? 0) > 0))) multi++;
      if (l.hold.mana > 0) hold++;
      if (l.steps.some((s) => s.pips.includes("any"))) any++;
      if (a !== b) bad.push(JSON.stringify({ a, b, steps: l.steps, hold: l.hold }));
    }
    console.log(`sep fuzz: ${yes} yes, ${no} no, ${multi} multi-unit, ${hold} hold-up, ${any} any`);
    expect(bad.slice(0, 2)).toEqual([]);
    expect(yes).toBeGreaterThan(300);
    expect(no).toBeGreaterThan(300);
    expect(multi).toBeGreaterThan(300);
    expect(hold).toBeGreaterThan(300);
  }, 300_000);
});
