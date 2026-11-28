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

// REVIEW OF #1817 (owner 2026-11-28). A DAMAGE REDIRECTION KILLS NOTHING BY ITSELF: "All damage that would be dealt to you is dealt to this creature instead" (Empyrial Archangel), "The next 1 damage that would be dealt to this creature this turn is dealt to target creature you control instead"
// (Nomads en-Kor and the en-Kor family) move damage another source deals; they carry no you-side conditional dies. And THE "WOULD DIE ... EXILE IT INSTEAD" RIDER removes only the events its subject names: "that creature" / "the creature an opponent controls" after a fight is the
// opponent's creature (the you side keeps its fill: Mawloc, Unnatural Aggression, Faunsbane Troll), "a creature dealt damage this way" is every creature (Anger of the Gods).
describe("a redirection carries no death of yours; the exile rider is scoped to its subject", () => {
  test.each(["Empyrial Archangel", "Nomads en-Kor"])("%s: no dies at control you, no self dies", (name) => {
    expect(yours(name), name).toEqual([]);
    expect(dies(name).filter((e) => e.subject.self === true), name).toEqual([]);
  });
  test.each(["Mawloc", "Unnatural Aggression", "Faunsbane Troll"])("%s: a rider on 'that creature' / 'the creature an opponent controls' keeps your conditional dies and silences the opponent's", (name) => {
    expect(yours(name).filter((e) => e.conditional === true).length, name).toBeGreaterThan(0);
    expect(opp(name).filter((e) => e.conditional === true), name).toEqual([]);
  });
  test("Anger of the Gods ('a creature dealt damage this way would die'): silent on every side", () => {
    expect(dies("Anger of the Gods")).toEqual([]);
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
