import { expect, test } from "vitest";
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
