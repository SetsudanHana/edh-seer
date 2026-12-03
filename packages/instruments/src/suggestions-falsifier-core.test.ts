import { describe, expect, test } from "vitest";
import type { SuggestGroup } from "@edh-seer/matcher/suggestions";
import { completeness, exactnessViolations, lift, plantResult, seededSample, type F1Context, type Truth } from "./suggestions-falsifier-core.js";

const truths: Record<number, Truth> = { 1: { e: 2, p: 1, tags: ["a", "b"] }, 2: { e: 3, p: 1, tags: ["a", "b", "c"] }, 3: { e: 1, p: 0, tags: ["z"] }, 4: { e: 5, p: 0, tags: ["q"] } };
const ctx = (over: Partial<F1Context> = {}): F1Context => ({
  truth: (p) => truths[p]!, deck: new Set([1]), commanders: new Set(), eligible: () => true, jobsOf: () => ["ramp"], specificity: () => 0.5, ...over,
});
const good: SuggestGroup = { job: "ramp", deck: [[1, 2, 1]], total: 1, candidates: [[2, 3, 1, false, false]] };

describe("F1", () => {
  test("a correct group has no violation", () => expect(exactnessViolations([good], ctx())).toEqual([]));
  test("a candidate with fewer edges than a deck card is still fine (no comparison)", () => {
    const g: SuggestGroup = { job: "ramp", deck: [[1, 2, 1]], total: 1, candidates: [[3, 1, 0, false, false]] };
    expect(exactnessViolations([g], ctx())).toEqual([]);
  });
  test("a wrong shown count is caught", () => expect(exactnessViolations([{ ...good, candidates: [[2, 4, 1, false, false]] }], ctx()).length).toBeGreaterThan(0));
  test("a candidate with no edge is caught", () => {
    const t: Record<number, Truth> = { ...truths, 6: { e: 0, p: 0, tags: [] } };
    const g: SuggestGroup = { ...good, candidates: [[6, 0, 0, false, false]] };
    expect(exactnessViolations([g], ctx({ truth: (p) => t[p]! })).join()).toContain("has no edge");
  });
  test("an ineligible candidate is caught", () => expect(exactnessViolations([good], ctx({ eligible: () => false })).join()).toContain("not identity-legal"));
  test("a candidate of another job is caught", () => expect(exactnessViolations([good], ctx({ jobsOf: (p) => (p === 2 ? ["interaction" as const] : ["ramp" as const]) })).join()).toContain("has not this job"));
  test("a candidate order that breaks p is caught", () => {
    const g: SuggestGroup = { job: "ramp", deck: [[1, 2, 1]], total: 2, candidates: [[4, 5, 0, false, false], [2, 3, 1, false, false]] };
    expect(exactnessViolations([g], ctx()).join()).toContain("breaks the order at p");
  });
  test("a dropped deck row is caught", () => {
    expect(exactnessViolations([good], ctx({ deck: new Set([1, 3]) })).join()).toContain("deck card 3 of this job is not a deck row");
  });
  test("an extra deck row is caught", () => {
    const g: SuggestGroup = { ...good, deck: [[1, 2, 1], [3, 1, 0]] };
    expect(exactnessViolations([g], ctx()).join()).toContain("deck row 3 is not a deck card of this job");
  });
  test("a wrong sharesKey against the deck's cards is caught", () => {
    expect(exactnessViolations([good], ctx(), () => true).join()).toBe("");
    expect(exactnessViolations([good], ctx(), () => false).join()).toContain("sharesKey false is wrong");
  });
  test("a missing job group is a violation", () => {
    const c = ctx({ deck: new Set([1, 3]), jobsOf: (p) => (p === 3 ? ["interaction" as const] : ["ramp" as const]) });
    expect(exactnessViolations([good], c).join()).toContain("interaction: job group is missing");
  });
  test("an extra job group is a violation", () => expect(exactnessViolations([good, { ...good, job: "interaction" }], ctx()).join()).toContain("interaction: job group is not a job of any deck card"));
  test("a wrong total is a violation, a right one is not", () => {
    expect(exactnessViolations([good], ctx(), null, new Map([["ramp" as const, 1]]))).toEqual([]);
    expect(exactnessViolations([{ ...good, total: 7 }], ctx(), null, new Map([["ramp" as const, 1]])).join()).toContain("total 7, brute force 1");
  });
  test("completeness names the missing and the extra", () => {
    const r = completeness(new Map([["ramp" as const, new Set([2, 9])]]), [good]);
    expect(r).toEqual({ missing: ["ramp: 9"], extra: [] });
  });
});

describe("F2 and F3", () => {
  test("lift is the ratio of the two shares", () => expect(lift({ hit: 6, n: 10 }, { hit: 3, n: 10 })).toBe(2));
  test("lift is null with no denominator", () => expect(lift({ hit: 1, n: 0 }, { hit: 1, n: 5 })).toBeNull());
  test("the plant bar is twice the mean of min(1, 10 / pool)", () => {
    const r = plantResult([{ rank: 1, pool: 100 }, { rank: 50, pool: 20 }, { rank: null, pool: 5 }]);
    expect(r.noSignal).toBeCloseTo((0.1 + 0.5 + 1) / 3);
    expect(r.share).toBeCloseTo(1 / 3);
    expect(r.bar).toBeCloseTo(2 * r.noSignal);
    expect(r.pass).toBe(false);
    expect(r.found5).toBe(1);
    expect(r.share5).toBeCloseTo(1 / 3);
  });
});

describe("the sample", () => {
  test("is fixed by the seed, a subset in the given order", () => {
    const xs = Array.from({ length: 71 }, (_, i) => i);
    const a = seededSample(xs, 20, 1919);
    expect(a).toEqual(seededSample(xs, 20, 1919));
    expect(a).toHaveLength(20);
    expect([...a].sort((x, y) => x - y)).toEqual(a);
  });
});
