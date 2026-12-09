import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { poolPayable } from "./pay-pool.js";
import { sepPayable, type SepStats } from "./pay-sep.js";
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

const ELDRAZI_STATES = 1608;
describe("sepPayable: the captured Eldrazi input", () => {
  const input = JSON.parse(readFileSync(new URL("./__fixtures__/pay-sep-eldrazi.json", import.meta.url), "utf8")) as { steps: PayStep[]; hold: { board: PaySource[]; mana: number } };
  test("answers within 2 s, and as the independent explicit-tap reference does (or the reference cannot decide)", () => {
    const t0 = performance.now();
    const stats: SepStats = {};
    const v = sepPayable(input.steps, input.hold, { stats });
    expect(performance.now() - t0).toBeLessThan(2000);
    const ref = refSym(input.steps.map((s, i) => ({ ...s, phase: i })), input.hold, 5_000_000, 60_000);
    console.log(`sep-eldrazi: sep=${v} refSym=${ref.ok} ops=${ref.ops} classes=${ref.classes}`);
    if (ref.ok !== undefined) expect(v).toBe(ref.ok);
    // refSym cannot decide it (5M ops, undecided: 8 classes, 7 payments), so it is pinned against the ledger (`pay-ledger.ts`), which pay-fuzz.test.ts pins equal to the pool with a phase per payment; it answers NO here in about 0.3 s (401 relaxations), the answer a hand count supports: the total units fit (31 for 24 pips) but the colours do not.
    expect(v).toBe(false);
    expect(turnPayable(input.steps, input.hold)).toBe(false);
    // The searched states, pinned: a drift means the bound, the shortcut or the transitions changed.
    expect(stats.states).toBe(ELDRAZI_STATES);
  }, 120_000);
});

/** The reviewers' stress boards: n sources (every third makes two units, every seventh has a colourless-conditional bonus), k payments each missing a few sources, `base`+t%3 coloured pips and `extraAny` "any" pips, and a hold-up. */
const mk = (k: string, m: number, c: number, b?: PaySource["bonus"]): PaySource => ({ key: k, mana: m, colors: c, ...(b ? { bonus: b } : {}) });
const COLS = [1, 2, 4, 8, 16, 32, 3, 5, 12, 48];
function stress(n: number, k: number, hold = 2, extraAny = 2, base = 2): { steps: PayStep[]; hold: { board: PaySource[]; mana: number } } {
  const board: PaySource[] = [];
  for (let i = 0; i < n; i++) board.push(mk("s" + i, 1 + (i % 3 === 0 ? 1 : 0), COLS[i % COLS.length]!, i % 7 === 0 ? [{ colors: 32, ifColourless: true }] : undefined));
  const steps: PayStep[] = Array.from({ length: k }, (_, t) => ({
    board: board.filter((_, i) => (i + t) % 11 !== 0),
    pips: [...Array.from({ length: base + (t % 3) }, (_, j) => COLS[(t + j) % 6]!), ...Array.from({ length: extraAny }, () => "any" as const)],
  }));
  return { steps, hold: { board, mana: hold } };
}

describe("sepPayable: the exact DP's structure", () => {
  test("a turn with no multi-unit source is ONE Kuhn matching and no search state", () => {
    const a = src("a", G), b = src("b", G | U), c = src("c", C);
    const stats: SepStats = {};
    expect(sepPayable([{ board: [a, b, c], pips: [G, "any"] }, { board: [a, b, c], pips: [U] }], { board: [], mana: 0 }, { stats })).toBe(true);
    expect(stats.kuhn).toBe(1);
    expect(stats.states ?? 0).toBe(0);
  });
  test("a colour-mask-0 source makes a unit of no type: it pays an \"any\" pip and the hold-up, never a coloured pip", () => {
    const z = src("z", 0);
    expect(sepPayable([{ board: [z], pips: ["any"] }], { board: [], mana: 0 })).toBe(true);
    expect(sepPayable([{ board: [z], pips: [G] }], { board: [], mana: 0 })).toBe(false);
    expect(sepPayable([], { board: [z], mana: 1 })).toBe(true);
  });
  test("the 18-source x 6-payment board answers false at the root bound (one state)", () => {
    const { steps, hold } = stress(18, 6);
    const stats: SepStats = {};
    expect(sepPayable(steps, hold, { stats })).toBe(false);
    expect(stats.states).toBe(1);
  }, 20_000);
  test("the 30-source x 9-payment board answers false at the root bound (one state)", () => {
    const { steps, hold } = stress(30, 9);
    const stats: SepStats = {};
    expect(sepPayable(steps, hold, { stats })).toBe(false);
    expect(stats.states).toBe(1);
  }, 20_000);
  test("cap tightening: stress(30, 9, 2, 0, 3) is false at the root (141,345 states with the untightened bound)", () => {
    const { steps, hold } = stress(30, 9, 2, 0, 3);
    const stats: SepStats = {};
    expect(sepPayable(steps, hold, { stats })).toBe(false);
    expect(stats.states).toBe(1);
  }, 20_000);
});

describe("sepPayable: equals the pool with a phase per payment", () => {
  const run = (turns: number, opts?: { bound?: boolean; shortcut?: boolean }) => {
    const r = rng(0x5E9);
    let yes = 0, no = 0, multi = 0, hold = 0, any = 0, zero = 0;
    const bad: string[] = [];
    for (let i = 0; i < turns; i++) {
      const l = toPool(randomTurn(r, i % 2 === 1));
      const a = sepPayable(l.steps, l.hold, opts), b = sepAsPool(l.steps, l.hold);
      if (a) yes++; else no++;
      if (l.steps.some((s) => s.board.some((x) => x.mana >= 2 || (x.bonus?.length ?? 0) > 0))) multi++;
      if (l.hold.mana > 0) hold++;
      if (l.steps.some((s) => s.pips.includes("any"))) any++;
      if (l.steps.some((s) => s.board.some((x) => x.colors === 0))) zero++;
      if (a !== b) bad.push(JSON.stringify({ a, b, steps: l.steps, hold: l.hold }));
    }
    console.log(`sep fuzz ${JSON.stringify(opts ?? {})}: ${yes} yes, ${no} no, ${multi} multi-unit, ${hold} hold-up, ${any} any, ${zero} colour-mask-0`);
    expect(bad.slice(0, 2)).toEqual([]);
    expect(yes).toBeGreaterThan(turns / 10);
    expect(no).toBeGreaterThan(turns / 10);
    expect(multi).toBeGreaterThan(turns / 10);
    expect(hold).toBeGreaterThan(turns / 10);
    // A colour-mask-0 source (owner ruling 2026-12-09) on some payment board: the generator must keep reaching it (about 19% of turns at seed 0x5E9).
    expect(zero).toBeGreaterThan(turns / 20);
  };
  test("5,000 random turns (bonuses, multi-unit sources, any pips, hold-ups, sources missing from boards)", () => run(5000), 600_000);
  test("with the bound off, 1,500 turns answer the same", () => run(1500, { bound: false }), 600_000);
  test("with the shortcut off, 1,500 turns answer the same", () => run(1500, { shortcut: false }), 600_000);
});
