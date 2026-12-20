import { describe, expect, test } from "vitest";
import { deriveAsCorpus } from "../derive-worker.js";
import type { ClauseRecord } from "../canonicalize.js";
import type { Unit } from "../schema.js";
import fixtures from "./proliferate-1993.fixtures.json" with { type: "json" };

/** The stored clause records (`cardClauses.canonical`) and the oracle text of the cards, dumped from Mongo 2026-12-19 (DERIVE 630). */
type Fx = { source: Record<string, unknown> & { oracleText: string }; canonical: ClauseRecord[]; segmentHash?: string };
const F = fixtures as unknown as Record<string, Fx>;
const unitsOfCard = (name: string): Unit[] => { const f = F[name]!; return deriveAsCorpus({ doc: { oracleId: name, name, canonical: f.canonical, segmentHash: f.segmentHash } as never, source: f.source, isToken: false }).tags.units!; };

/** E5b-F6 T8: "proliferate" is a step of its own (CR 701.34a): choose any number of permanents and/or players that have a counter, then give each one an additional counter of each kind it already has. */
describe("proliferate is a step", () => {
  test.each([["Tezzeret's Gambit", 0, 1], ["Contentious Plan", 0, 0], ["Kiora's Dambreaker", 0, 0]])("%s: the proliferate is a step and the unit reads whole", (name, at, idx) => {
    const u = unitsOfCard(name).filter((x) => x.steps.some((s) => s.op === "proliferate" || s.verb === "proliferate"))[at]!;
    expect(u.steps[idx]).toMatchObject({ op: "proliferate" });
    expect(u.steps[idx]!.verb).toBeUndefined();
    expect(u.read.unread, u.read.unread.join(", ")).toEqual([]);
    expect(u.read.complete).toBe(true);
  });
  test("Tezzeret's Gambit: the draw before it is read too", () => {
    const u = unitsOfCard("Tezzeret's Gambit")[0]!;
    expect(u.steps.map((s) => s.op)).toEqual(["draw", "proliferate"]);
  });
  test.each([["Contagion Engine", 2], ["Expansion Algorithm", 1], ["Roalesk, Apex Hybrid", 3]])("%s: a repeated proliferate (twice, X times, then again) is not claimed whole", (name, clause) => {
    const u = unitsOfCard(name).find((x) => x.clause === clause)!;
    expect(u.steps.some((s) => s.op === "proliferate")).toBe(true);
    expect(u.read.complete).toBe(false);
  });
});
