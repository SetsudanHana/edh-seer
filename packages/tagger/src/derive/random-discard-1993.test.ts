import { describe, expect, test } from "vitest";
import { deriveAsCorpus } from "../derive-worker.js";
import type { ClauseRecord } from "../canonicalize.js";
import type { Unit } from "../schema.js";
import fixtures from "./random-discard-1993.fixtures.json" with { type: "json" };

/** The stored clause records (`cardClauses.canonical`) and the oracle text of the cards, dumped from Mongo 2026-12-19 (DERIVE 631). */
type Fx = { source: Record<string, unknown> & { oracleText: string }; canonical: ClauseRecord[]; segmentHash?: string };
const F = fixtures as unknown as Record<string, Fx>;
const unitsOfCard = (name: string): Unit[] => { const f = F[name]!; return deriveAsCorpus({ doc: { oracleId: name, name, canonical: f.canonical, segmentHash: f.segmentHash } as never, source: f.source, isToken: false }).tags.units!; };

/** E5b-F6 T9: a discard "at random" is the discard step with `random: true` (CR 701.9b: the effect requires a random discard; the card is not the discarder's choice). */
describe("a discard at random", () => {
  test.each([["Gamble", 1], ["Desperate Ravings", 1]])("%s: the discard is random and the unit reads whole", (name, clause) => {
    const u = unitsOfCard(name).find((x) => x.clause === clause)!;
    expect(u.steps.find((s) => s.op === "discard")).toMatchObject({ amount: { fixed: 1 }, random: true });
    expect(u.read.unread, u.read.unread.join(", ")).toEqual([]);
    expect(u.read.complete).toBe(true);
  });
  test("another player's random discard (Black Cat, Noggle Ransacker) is still refused for who performs it", () => {
    for (const n of ["Black Cat", "Noggle Ransacker"]) {
      const u = unitsOfCard(n)[0]!;
      expect(u.read.complete, n).toBe(false);
      expect(u.read.unread, n).toContain("who: another player performs");
    }
  });
  test("a random ORDER is no random discard: Expand the Sphere keeps `later: random`", () => {
    const u = unitsOfCard("Expand the Sphere")[0]!;
    expect(u.read.unread).toContain("later: random");
    expect(u.steps.some((s) => s.random === true)).toBe(false);
  });
  test("a random discard under an unless (Minotaur Explorer) stays unread", () => {
    const u = unitsOfCard("Minotaur Explorer")[0]!;
    expect(u.read.complete).toBe(false);
  });
});
