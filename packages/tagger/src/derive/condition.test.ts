import { describe, expect, test } from "vitest";
import { deriveAsCorpus } from "../derive-worker.js";
import type { ClauseRecord } from "../canonicalize.js";
import type { Unit } from "../schema.js";
import { conditionOf } from "./condition.js";
import fixtures from "./condition.fixtures.json" with { type: "json" };

/** A CONDITION ON A TRIGGER OR ON AN ABILITY (#1993, CR 603.4, CR 602.5): `HeaderIf`, from one closed list. The cards are the corpus's own: printed text and stored clause record, dumped from Mongo 2027-01-02. */
type Fx = { source: Record<string, unknown> & { oracleText: string }; canonical: ClauseRecord[]; segmentHash?: string };
const F = fixtures as unknown as Record<string, Fx>;
const units = (name: string, edit: (text: string) => string = (x) => x): Unit[] => { const f = F[name]!; return deriveAsCorpus({ doc: { oracleId: name, name, canonical: f.canonical, segmentHash: f.segmentHash } as never, source: { ...f.source, oracleText: edit(f.source.oracleText) }, isToken: false }).tags.units!; };
const of = (name: string, clause: number, edit?: (text: string) => string): Unit => units(name, edit).find((u) => u.clause === clause)!;
/** The trigger and the condition the simulator is given, whichever of the two fields holds it, and what the steps are. */
const read = (u: Unit): { events?: string[]; if?: Record<string, unknown>; steps: unknown[]; beside?: string[] } | undefined => {
  const h = u.counted?.header ?? u.header;
  if (h === undefined && u.counted === undefined) return undefined;
  const on = h?.if === undefined ? undefined : (({ text: _t, ...x }) => x)(h.if);
  return { events: h?.events ?? u.trigger!.events, ...(on === undefined ? {} : { if: on }), steps: (u.counted?.steps ?? u.steps).map((s) => [s.op, ...(s.amount === undefined ? [] : [s.amount])]), ...(u.counted?.beside === undefined ? {} : { beside: u.counted.beside }) };
};
const OTHERS = "the steps of other players' turns", HASTE = "haste, and nobody attacks", one = (op: string, n = 1) => [[op, { fixed: n }]];
const gained = (need: number) => ({ kind: "gained", need });

describe("the trigger with its condition, whole", () => {
  test.each<[string, number, ReturnType<typeof read>]>([
    ["Loyal Apprentice", 2, { events: ["begin-combat"], if: { kind: "commander" }, steps: one("create"), beside: [HASTE] }],
    ["Siege-Gang Lieutenant", 1, { events: ["begin-combat"], if: { kind: "commander" }, steps: one("create", 2), beside: [HASTE] }],
    ["Legion Warboss", 2, { events: ["begin-combat"], steps: one("create"), beside: [HASTE] }],
    ["Howlsquad Heavy", 3, { events: ["begin-combat"], steps: one("create"), beside: [HASTE] }],
    ["Brudiclad, Telchor Engineer", 2, { events: ["begin-combat"], steps: one("create"), beside: ["the other tokens as copies of one"] }],
    ["Desert Warfare", 2, { events: ["begin-combat"], if: { kind: "control", need: 5, nouns: ["desert"] }, steps: [["create", { count: { control: "you", token: null, subtype: "desert" } }]], beside: [HASTE] }],
    ["Ophiomancer", 1, { events: ["upkeep"], if: { kind: "control", need: 1, nouns: ["snake"], none: true }, steps: one("create"), beside: [OTHERS] }],
    ["Jadar, Ghoulcaller of Nephalia", 1, { events: ["end-step"], if: { kind: "control", need: 1, nouns: ["creature"], none: true, keyword: "decayed" }, steps: one("create") }],
    ["Butterbur, Bree Innkeeper", 1, { events: ["end-step"], if: { kind: "control", need: 1, nouns: ["food"], none: true }, steps: one("create") }],
    ["Guardian Project", 1, { events: ["enters"], if: { kind: "unique" }, steps: one("draw") }],
    ["The Gaffer", 1, { events: ["end-step"], if: gained(3), steps: one("draw"), beside: [OTHERS] }],
    ["Angelic Accord", 1, { events: ["end-step"], if: gained(4), steps: one("create"), beside: [OTHERS] }],
    ["Griffin Aerie", 1, { events: ["end-step"], if: gained(3), steps: one("create") }],
    ["The Book of Exalted Deeds", 1, { events: ["end-step"], if: gained(3), steps: one("create") }],
    ["Valkyrie Harbinger", 3, { events: ["end-step"], if: gained(4), steps: one("create"), beside: [OTHERS] }],
    ["Resplendent Angel", 2, { events: ["end-step"], if: gained(5), steps: one("create"), beside: [OTHERS] }],
    ["Ob Nixilis, the Ascended", 3, { events: ["end-step"], if: gained(1), steps: one("create"), beside: [OTHERS] }],
    ["Gargoyle Flock", 2, { events: ["end-step"], if: { kind: "happened", what: "entered", nouns: ["creature"] }, steps: one("create") }],
    ["Lord Jyscal Guado", 2, { events: ["end-step"], if: { kind: "happened", what: "counter", nouns: ["creature"] }, steps: one("create"), beside: [OTHERS] }],
    ["Bennie Bracks, Zoologist", 2, { events: ["end-step"], if: { kind: "happened", what: "token" }, steps: one("draw"), beside: [OTHERS] }],
    ["Oath of Liliana", 2, { events: ["end-step"], if: { kind: "happened", what: "entered", nouns: ["planeswalker"] }, steps: one("create"), beside: [OTHERS] }],
    ["Primary Research", 2, { events: ["end-step"], if: { kind: "happened", what: "left-graveyard" }, steps: one("draw") }],
    ["Relic Retriever", 2, { events: ["end-step"], if: { kind: "happened", what: "left-graveyard" }, steps: one("create"), beside: [OTHERS] }],
    ["White Glove Gourmand", 2, { events: ["end-step"], if: { kind: "happened", what: "died", nouns: ["human"], other: true }, steps: one("create") }],
    ["Éowyn, Shieldmaiden", 2, { events: ["begin-combat"], if: { kind: "happened", what: "entered", nouns: ["human"], other: true }, steps: one("create", 2), beside: ["a card more with six Humans"] }],
    ["Field of the Dead", 3, { events: ["enters"], if: { kind: "names", need: 7 }, steps: one("create") }],
    ["Damia, Sage of Stone", 3, { events: ["upkeep"], if: { kind: "hand", most: 6 }, steps: [["draw", { count: "to-seven" }]] }],
    ["Kozilek, the Great Distortion", 1, { events: ["cast"], if: { kind: "hand", most: 6 }, steps: [["draw", { count: "to-seven" }]] }],
    ["Golbez, Crystal Collector", 2, { events: ["end-step"], if: { kind: "control", need: 4, nouns: ["artifact"] }, steps: [["return"]], beside: ["life each opponent loses"] }],
    ["Oversold Cemetery", 1, { events: ["upkeep"], if: { kind: "yard", need: 4, types: ["creature"] }, steps: [["return"]] }],
    ["Ishkanah, Grafwidow", 2, { events: ["enters"], if: { kind: "yard", need: 4, kinds: true }, steps: one("create", 3) }],
    ["Zegana, Utopian Speaker", 1, { events: ["enters"], if: { kind: "control", need: 1, nouns: ["creature"], other: true, counter: "+1/+1" }, steps: one("draw") }],
  ])("%s, clause %i", (name, clause, says) => {
    const u = of(name, clause);
    expect(read(u)).toEqual(says);
    // Beside the reasons the clause had: a reader that does not ask for this refuses it as before.
    expect(u.read.complete).toBe(false);
  });
  test("Field of the Dead hears a land, which it is one of", () => expect((of("Field of the Dead", 3).counted?.header)?.subject).toEqual({ control: "you", token: null, type: "land" }));
  test("Kozilek's is the spell's own cast, and functions on the stack", () => expect(of("Kozilek, the Great Distortion", 1).counted!.header).toMatchObject({ events: ["cast"], self: true }));
  test("Damia says she skips the draw step", () => expect(of("Damia, Sage of Stone", 2).counted).toMatchObject({ steps: [], skips: "draw-step" }));
});

describe("\"Activate only if ...\": `limits.on`, where no gate of a mana line holds it", () => {
  test.each<[string, number, Record<string, unknown>]>([
    ["Arch of Orazca", 3, { on: { kind: "blessing" } }], ["Orazca Relic", 3, { on: { kind: "blessing" } }], ["Speaker of the Heavens", 2, { timing: "sorcery", on: { kind: "life", over: 7 } }], ["Sea Gate Wreckage", 2, { on: { kind: "hand", most: 0 } }],
    ["Baxter Building", 3, { on: { kind: "control", need: 1, nouns: ["creature"], minToughness: 4 } }], ["Xerex Strobe-Knight", 2, { on: { kind: "cast", need: 2 } }], ["Resonating Lute", 3, { on: { kind: "hand", need: 7 } }],
    // Those two the gate reads already, and its other readers keep them.
    ["Endless Atlas", 1, { if: { kind: "same-name", need: 3 } }], ["Cephalid Coliseum", 2, { if: { kind: "threshold", zone: "graveyard", need: 7 } }],
  ])("%s", (name, clause, limits) => { const u = of(name, clause); expect(u.limits).toMatchObject(limits); expect(u.limits).not.toHaveProperty(limits.on === undefined ? "on" : "if"); expect(u.read.unread).not.toContain("limits: condition"); });
});

describe("what is not read", () => {
  test.each(["Thopter Assembly", "Keeper of the Accord", "Skyline Despot", "Ghirapur Orrery", "Gwaihir, Greatest of the Eagles", "Raphael, Fiendish Savior", "Pest Rescuer", "Zimone, All-Questioning", "Acclaimed Contender", "Essence Anchor", "Council of Reeds", "Mechanized Production", "Academy Manufactor", "Stridehangar Automaton", "Alhammarret's Archive", "Rite of Replication", "Josu Vess, Lich Knight", "Verix Bladewing"])("%s", (name) => {
    const us = units(name);
    expect(us.filter((u) => read(u)?.if !== undefined || u.limits?.on !== undefined)).toEqual([]);
    // Essence Anchor's surveil and the other whole clauses stay as they were: no clause gains a reading.
    expect(us.filter((u) => u.counted !== undefined)).toEqual([]);
  });
  test.each<[string, number, string, string]>([
    ["Loyal Apprentice", 2, "That token gains haste until end of turn", "Sacrifice it at the beginning of the next end step"], ["Loyal Apprentice", 2, "That token gains haste until end of turn.", "That token gains haste until end of turn. You lose 1 life."], ["Loyal Apprentice", 2, "if you control your commander", "if you control your commander and it's tapped"],
    ["Ophiomancer", 1, "each upkeep", "each opponent's upkeep"], ["Ophiomancer", 1, "create a 1/1", "you lose 1 life and create a 1/1"], ["Ophiomancer", 1, "no Snakes", "no Snakes other than this creature"], ["Ophiomancer", 1, "no Snakes", "no tapped Snakes"],
    ["The Gaffer", 1, "3 or more life", "3 or less life"], ["Damia, Sage of Stone", 3, "draw cards equal to the difference", "discard cards equal to the difference"], ["Damia, Sage of Stone", 3, "fewer than seven cards", "fewer than four cards"], ["Desert Warfare", 2, "five or more Deserts", "a commander"],
    ["Field of the Dead", 3, "this land or another land you control", "this land or another creature you control"], ["Golbez, Crystal Collector", 2, "each opponent loses life", "you lose life"], ["Éowyn, Shieldmaiden", 2, "draw a card", "discard a card"],
  ])("%s, clause %i, with \"%s\" as \"%s\"", (name, clause, was, now) => {
    expect(F[name]!.source.oracleText).toContain(was);
    expect(read(of(name, clause, (t) => t.replace(was, now)))).toBeUndefined();
  });
  test("a step of each player's without a condition is no step of ours alone here", () => expect(read(of("Ophiomancer", 1, (t) => t.replace(", if you control no Snakes", "")))).toBeUndefined());
  test("the list is closed", () => {
    for (const c of ["you control no creatures with flying counters", "you control an outlaw", "you control no creatures and no artifacts", "you have exactly seven cards in hand", "an opponent has no cards in hand", "that player has no cards in hand", "you lost life this turn", "an opponent gained life this turn", "you have 40 or more life", "there are seven or more cards in a graveyard", "a card left a graveyard this turn", "a creature died this turn", "a creature entered this turn", "an opponent created a token this turn", "you put a counter on a permanent this turn", "you control seven or more lands with the same names", "it's your turn", "you would draw a card", "this creature was kicked", "you control a creature with toughness 4 or less", "you control twelve or more lands with different names"]) expect(conditionOf(c), c).toBeUndefined();
  });
});
