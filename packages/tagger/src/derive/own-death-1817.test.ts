import { describe, expect, test } from "vitest";
import { deriveAsCorpus } from "../derive-worker.js";
import fixtures from "./own-death-1817.fixtures.json" with { type: "json" };

/** #1817, owner ruling 2026-11-28: your own creature's death from a fight or self-damage is read CONDITIONAL, exactly like #1734's opponent side: a `dies` fill flagged `GameEvent.conditional`, control `you`, which the matcher weighs at 0.5.
 *  In a two-way fight (Prey Upon, Prizefight, Pounce, Grim Contest, Rivals' Duel) and a self-damage card (Self-Destruct's "X damage to itself", Karplusan Yeti's "that creature deals damage ... to this creature") the creature you control takes damage, and CR 704.5g kills it if the amount reaches its toughness.
 *  A one-sided bite (Rabid Bite: "target creature you control deals damage ... to target creature you don't control") damages nothing of yours. Stored documents and clauses of the production corpus, 2026-11-28. */
type Fx = { source: Record<string, unknown>; canonical: unknown[]; segmentHash?: string };
const F = fixtures as unknown as Record<string, Fx>;
const rowOf = (name: string) => deriveAsCorpus({ doc: { oracleId: name, name, canonical: F[name]!.canonical, segmentHash: F[name]!.segmentHash } as never, source: F[name]!.source, isToken: false });
const dies = (name: string) => rowOf(name).tags.abilities.flatMap((a) => (a.emits ?? []).filter((e) => e.verb === "dies"));
const yours = (name: string) => dies(name).filter((e) => e.subject.control === "you");
const opp = (name: string) => dies(name).filter((e) => e.subject.control === "opp");

describe("the creature you control that fights or damages itself may die: a conditional dies at control you", () => {
  test.each(["Prey Upon", "Prizefight", "Pounce", "Grim Contest", "Self-Destruct"])("%s", (name) => {
    const y = yours(name);
    expect(y.length, name).toBeGreaterThan(0);
    for (const e of y) { expect(e.conditional, name).toBe(true); expect(e.subject.type, name).toBe("creature"); }
  });
  test("Rivals' Duel: two target creatures that fight each other (yours or theirs): a conditional dies at control you beside the opponent's", () => {
    expect(yours("Rivals' Duel").length).toBeGreaterThan(0);
    expect(opp("Rivals' Duel").length).toBeGreaterThan(0);
  });
  test("Karplusan Yeti: 'that creature deals damage equal to its power to this creature': the card itself may die, conditional, yours", () => {
    const self = dies("Karplusan Yeti").filter((e) => e.subject.self === true);
    expect(self.length).toBeGreaterThan(0);
    for (const e of self) { expect(e.conditional).toBe(true); expect(e.subject.control).toBe("you"); }
  });
});

describe("the #1734 opponent side is unchanged", () => {
  test.each(["Prey Upon", "Prizefight", "Pounce", "Grim Contest", "Self-Destruct", "Rabid Bite", "Karplusan Yeti"])("%s keeps its conditional opponent dies", (name) => {
    const o = opp(name);
    expect(o.length, name).toBeGreaterThan(0);
    for (const e of o) expect(e.conditional, name).toBe(true);
  });
});

describe("what stays silent", () => {
  test("a one-sided bite takes no damage on your side: Rabid Bite gains no dies at control you", () => {
    expect(String(F["Rabid Bite"]!.source.oracleText)).toBe("Target creature you control deals damage equal to its power to target creature you don't control.");
    expect(yours("Rabid Bite")).toEqual([]);
  });
  test("a 'would die ... exile it instead' rider kills nothing (Anger of the Gods): no fill on any side", () => {
    expect(dies("Anger of the Gods")).toEqual([]);
  });
});
