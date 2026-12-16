import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { compareToSnapshot, countsOf, drawbackUnhandledShare, handledShare, snapshotProblems, sumCounts, type HandledSnapshot } from "./engine-handled-core.js";

const snap = JSON.parse(readFileSync(new URL("../engine-handled.json", import.meta.url), "utf8")) as HandledSnapshot;
const mk = (decks: HandledSnapshot["decks"], dv = 1): HandledSnapshot => ({ format: 1, deriveVersion: dv, decks, overall: sumCounts(Object.values(decks)) });

describe("engine-handled arithmetic", () => {
  test("the banked snapshot is self-consistent: parts sum to totals, decks sum to overall, 277 decks", () => {
    expect(snapshotProblems(snap)).toEqual([]);
    expect(Object.keys(snap.decks)).toHaveLength(277);
    expect(handledShare(snap.overall)).toBeGreaterThan(0);
    expect(handledShare(snap.overall)).toBeLessThanOrEqual(1);
    expect(drawbackUnhandledShare(snap.overall)).toBeLessThanOrEqual(1 - handledShare(snap.overall));
  });
  test("countsOf: handled is what is left, by class", () => {
    const c = countsOf(10, [{ class: "benefit" }, { class: "drawback" }, { class: "drawback" }], 1);
    expect(c).toEqual({ total: 10, handled: 6, unhandled: { benefit: 1, drawback: 2, unknown: 0 }, needsOpponents: 1 });
    expect(snapshotProblems(mk({ a: c }))).toEqual([]);
  });
  test("a broken row is reported", () => {
    const bad = mk({ a: countsOf(10, [], 0) });
    bad.overall.total = 11;
    expect(snapshotProblems(bad)).toHaveLength(1);
  });
  test("the verdict: equal 0; a fall 1; an unbanked rise 1; a moved count with an equal share 1; a version drift 1", () => {
    const base = mk({ a: countsOf(10, [{ class: "benefit" }, { class: "benefit" }], 0) });
    expect(compareToSnapshot(base, base).exit).toBe(0);
    expect(compareToSnapshot(mk({ a: countsOf(10, [{ class: "benefit" }, { class: "benefit" }, { class: "benefit" }], 0) }), base)).toMatchObject({ exit: 1, message: expect.stringContaining("FELL") });
    expect(compareToSnapshot(mk({ a: countsOf(10, [{ class: "benefit" }], 0) }), base)).toMatchObject({ exit: 1, message: expect.stringContaining("ROSE") });
    expect(compareToSnapshot(mk({ a: countsOf(20, [{ class: "benefit" }, { class: "benefit" }, { class: "benefit" }, { class: "benefit" }], 0) }), base)).toMatchObject({ exit: 1, message: expect.stringContaining("moved") });
    expect(compareToSnapshot(mk(base.decks, 2), base).exit).toBe(1);
  });
});
