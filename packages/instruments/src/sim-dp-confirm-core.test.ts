import { describe, expect, test } from "vitest";
import { exactPlain } from "@edh-seer/matcher/goldfish-plain-dp";
import { CONFIRM_TRIALS, confirmArm, FIRST_TRIALS, S1, S2, summarise, synV, type RunFn } from "./sim-dp-confirm-core.js";

/** A run that reports exactly the exact DP's P(at least k), as a histogram of `trials` games. */
const exactRun = (exact: number[][]): RunFn => (trials) => exact.map((ge) => ge.map((p, k) => Math.round(trials * (p - (ge[k + 1] ?? 0)))));
const exact = exactPlain(0, 8);

test("registered seeds and trial counts are the spec's", () => {
  expect([S1, S2, FIRST_TRIALS, CONFIRM_TRIALS]).toEqual([20261129, 20261130, 20_000, 80_000]);
  expect(synV()).toHaveLength(99);
});

test("a run on the line needs no confirm run", () => {
  const calls: number[] = [];
  const r = confirmArm(0, (t, s) => { calls.push(s); return exactRun(exact)(t, s); }, exact);
  expect(calls).toEqual([S1]);
  expect(r.ranConfirm).toBe(false);
  expect(summarise([r]).ok).toBe(true);
});

test("a cell over on S1 only is confirmed away by S2; a cell over on both fails", () => {
  const off = (hist: readonly (readonly number[])[]): number[][] => hist.map((row, i) => (i === 7 ? [row[0]! + 1000, ...row.slice(1, -1), row.at(-1)! - 1000] : [...row]));
  const seeds: number[] = [];
  const noisyOnce: RunFn = (t, s) => { seeds.push(s); return s === S1 ? off(exactRun(exact)(t, s)) : exactRun(exact)(t, s); };
  const a = confirmArm(0, noisyOnce, exact);
  expect(a.overFirst.length).toBeGreaterThan(0);
  expect(a.ranConfirm).toBe(true);
  expect(a.failing).toEqual([]);
  expect(seeds).toEqual([S1, S2]);
  const always: RunFn = (t, s) => off(exactRun(exact)(t, s));
  const b = confirmArm(0, always, exact);
  expect(b.failing.length).toBeGreaterThan(0);
  const s = summarise([a, b]);
  expect(s.ok).toBe(false);
  expect(s.lines.join("\n")).toContain("FAIL T8");
  expect(summarise([]).ok).toBe(false);
});

// ---- do-nothing curves (unit 4.4) -----------------------------------------------------------------------------------------------------------------------------

import { exactDoNothing } from "@edh-seer/matcher/goldfish-plain-dp";
import { confirmDn, DN_CURVES, synVA, type DnRunFn } from "./sim-dp-confirm-core.js";

describe("the do-nothing curves", () => {
  test("SYN-V with the mulligan off and on, greedy only (H1 retired its hold-up arm); SYN-VA with the mulligan off and on (the on arm is new), each greedy and hold-up; SYN-VA has its ten answers", () => {
    expect(DN_CURVES.map((c) => c.name)).toEqual([
      "SYN-V mulligan off hold-up 0", "SYN-V mulligan on hold-up 0",
      "SYN-VA mulligan off hold-up 0", "SYN-VA mulligan off hold-up", "SYN-VA mulligan on hold-up 0", "SYN-VA mulligan on hold-up",
    ]);
    const d = synVA();
    expect(d).toHaveLength(99);
    expect(d.filter((c) => c.card.name.startsWith("Answer 2"))).toHaveLength(10);
  });
  const curve = DN_CURVES[3]!;
  const exact = exactDoNothing({ holdUp: curve.holdUp, turns: 8, answers: true, mulligan: false });
  const exactRun: DnRunFn = (trials) => ({ nothingPayable: exact.nothingPayable.map((p) => Math.round(trials * p)), onlyHeldPayable: exact.onlyHeldPayable.map((p) => Math.round(trials * p)) });
  test("a run on the line needs no confirm run; an off cell in series (b) on both seeds fails and is named", () => {
    const seeds: number[] = [];
    const a = confirmDn(curve, (t, s) => { seeds.push(s); return exactRun(t, s); }, exact);
    expect(seeds).toEqual([S1]);
    expect(a.ranConfirm).toBe(false);
    const off: DnRunFn = (t, s) => { const r = exactRun(t, s); return { nothingPayable: r.nothingPayable, onlyHeldPayable: r.onlyHeldPayable.map((n, i) => (i === 6 ? n + Math.round(t * 0.03) : n)) }; };
    const b = confirmDn(curve, off, exact);
    expect(b.ranConfirm).toBe(true);
    expect(b.failing).toHaveLength(1);
    const s = summarise([a, b]);
    expect(s.ok).toBe(false);
    expect(s.lines.join("\n")).toContain("FAIL T7 b");
    expect(s.lines[0]).toContain("SYN-VA mulligan off hold-up");
  });
});

// ---- held with mana up (unit 4.5) ------------------------------------------------------------------------------------------------------------------------------

import { confirmHu, HU_CURVES, huExact, synA, type HuRunFn } from "./sim-dp-confirm-core.js";

describe("the held-with-mana-up curves", () => {
  test("SYN-A against its closed form and SYN-VA against the DP, each greedy and hold-up (H1: held); SYN-A has its ten answers and 52 blanks", () => {
    expect(HU_CURVES.map((c) => c.name)).toEqual([
      "SYN-A closed form held with mana up, mulligan off, hold-up 0", "SYN-A closed form held with mana up, mulligan off, hold-up",
      "SYN-VA DP held with mana up, mulligan off, hold-up 0", "SYN-VA DP held with mana up, mulligan off, hold-up",
    ]);
    const d = synA();
    expect(d).toHaveLength(99);
    expect(d.filter((c) => c.card.name.startsWith("Answer 2"))).toHaveLength(10);
    expect(d.filter((c) => c.card.name.startsWith("Blank 16"))).toHaveLength(52);
  });
  const curve = HU_CURVES[3]!;
  const exact = huExact(curve);
  const exactRun: HuRunFn = (trials) => exact.map((p) => Math.round(trials * p));
  test("a run on the line needs no confirm run; an off cell on both seeds fails and is named", () => {
    const seeds: number[] = [];
    const a = confirmHu(curve, (t, s) => { seeds.push(s); return exactRun(t, s); });
    expect(seeds).toEqual([S1]);
    expect(summarise([a]).ok).toBe(true);
    const off: HuRunFn = (t, s) => exactRun(t, s).map((n, i) => (i === 6 ? n + Math.round(t * 0.03) : n));
    const b = confirmHu(curve, off);
    expect(b.ranConfirm).toBe(true);
    expect(b.failing.join()).toContain("T7");
    expect(summarise([b]).ok).toBe(false);
  });
});
