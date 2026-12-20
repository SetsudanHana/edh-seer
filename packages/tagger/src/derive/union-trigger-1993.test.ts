import { describe, expect, test } from "vitest";
import { deriveAsCorpus } from "../derive-worker.js";
import type { ClauseRecord } from "../canonicalize.js";
import type { Unit } from "../schema.js";
import fixtures from "./union-trigger-1993.fixtures.json" with { type: "json" };

/** The stored clause records (`cardClauses.canonical`) and the oracle text of the cards, dumped from Mongo 2026-12-20 (DERIVE 634). */
type Fx = { source: Record<string, unknown> & { oracleText: string }; canonical: ClauseRecord[]; segmentHash?: string };
const F = fixtures as unknown as Record<string, Fx>;
const unitsOfCard = (name: string): Unit[] => { const f = F[name]!; return deriveAsCorpus({ doc: { oracleId: name, name, canonical: f.canonical, segmentHash: f.segmentHash } as never, source: f.source, isToken: false }).tags.units!; };
const trigger = (name: string): Unit => unitsOfCard(name).find((u) => u.kind === "triggered")!;

/** E5b-F7 T11 (CR 603.2, 603.6a): "Whenever this creature or another enchantment you control enters" is ONE trigger that hears the card's own entering OR another matching permanent's, and it triggers once per event (CR 603.2c). The unit says so (`trigger.union`) and its header is read, where it was `cond: trigger`. Only a header that is exactly the card, "or another", at most one qualifier (nontoken, legendary), one type or one subtype, "you control" and an enters or dies is read: a longer class ("your team controls", "with power 2 or less", "with flash or haste") says more than the unit carries. */
describe("a trigger on this card or another object of a class", () => {
  test.each([["Eidolon of Blossoms", "enters"], ["Oath of the Ancient Wood", "enters"], ["Odric's Outrider", "dies"], ["Underworld Coinsmith", "enters"], ["Oran-Rief Survivalist", "enters"]])("%s: the header is read, the unit is a union on %s", (name, ev) => {
    expect(F[name]!.source.oracleText, name).toMatch(/or another/i);
    const u = trigger(name);
    expect(u.trigger, name).toMatchObject({ events: [ev], actor: "you", union: true });
    expect(u.trigger!.self, name).toBeUndefined();
    expect(u.read.unread, name).not.toContain("cond: trigger");
  });
  test("Eidolon of Blossoms: the whole unit reads complete (a draw)", () => {
    const u = trigger("Eidolon of Blossoms");
    expect(u.read, "Eidolon of Blossoms").toEqual({ complete: true, unread: [] });
    expect(u.steps.map((s) => s.op)).toEqual(["draw"]);
  });
  test.each([["Thrasher Brute", "your team controls"], ["Saradoc, Master of Buckland", "with power 2 or less"], ["Shadow the Hedgehog", "with flash or haste"], ["Blood Artist", "no \"you control\": any player's creatures"]])("%s: a class with %s says more than the unit carries, so the header stays unread", (name) => {
    expect(trigger(name).read.unread, name).toContain("cond: trigger");
  });
  test("a header that is no union (two classes, no card itself) writes no union flag, though its two subjects differ and its events agree", () => {
    // The grammar reads the printed words, so the row is Eidolon of Blossoms' stored record with its oracle text reworded: two class subjects over one event, none of them the card.
    const f = F["Eidolon of Blossoms"]!;
    const source = { ...f.source, oracleText: "Whenever an enchantment enters under your control or a creature enters under your control, draw a card." };
    const u = deriveAsCorpus({ doc: { oracleId: "x", name: "Eidolon of Blossoms", canonical: f.canonical, segmentHash: f.segmentHash } as never, source, isToken: false }).tags.units!.find((x) => x.kind === "triggered")!;
    expect(u.trigger?.union).toBeUndefined();
    expect(u.read.unread).toContain("cond: trigger");
  });
  test("Jerren: a trigger on two different events with two different classes is no union", () => {
    expect(trigger("Jerren, Corrupted Bishop // Ormendahl, the Corrupter").trigger?.union).toBeUndefined();
    expect(trigger("Jerren, Corrupted Bishop // Ormendahl, the Corrupter").read.unread).toContain("cond: trigger");
  });
});
