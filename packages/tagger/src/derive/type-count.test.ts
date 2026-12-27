import { describe, expect, test } from "vitest";
import { deriveAsCorpus } from "../derive-worker.js";
import type { ClauseRecord } from "../canonicalize.js";
import type { SubjectFilter, Unit } from "../schema.js";
import { ourShareOf } from "./our-share.js";
import { typeCountOf } from "./type-count.js";
import fixtures from "./our-share.fixtures.json" with { type: "json" };

/** HOW MANY PERMANENTS OF A KIND WE CONTROL (#1993). The cards are the corpus's own, printed text and stored clause record. */
type Fx = { source: Record<string, unknown> & { oracleText: string }; canonical: ClauseRecord[]; segmentHash?: string };
const F = fixtures as unknown as Record<string, Fx>;
const units = (name: string): Unit[] => { const f = F[name]!; return deriveAsCorpus({ doc: { oracleId: name, name, canonical: f.canonical, segmentHash: f.segmentHash } as never, source: f.source, isToken: false }).tags.units!; };
const ours: SubjectFilter = { control: "you", token: null };

describe("the phrase", () => {
  test.each<[string, Partial<SubjectFilter>]>([
    ["creature you control", { type: "creature" }],
    ["Elves you control", { subtype: "elf" }],
    ["other Dinosaur you control", { other: true, subtype: "dinosaur" }],
    ["green creature you control", { colors: ["G"], type: "creature" }],
    ["colorless creature you control", { notColors: ["W", "U", "B", "R", "G"], type: "creature" }],
    ["nontoken creatures you control", { token: false, type: "creature" }],
    ["creature tokens you control", { token: true, type: "creature" }],
    ["nonland permanent you control", { notType: ["land"], type: "permanent" }],
    ["artifact creature you control", { allTypes: ["artifact", "creature"] }],
    ["legendary creatures you control", { legendary: true, type: "creature" }],
    ["basic Swamp you control", { basic: true, subtype: "swamp" }],
    ["Elf creature you control", { subtype: "elf", type: "creature" }],
    ["creature you control with a +1/+1 counter on it", { type: "creature", counter: "+1/+1" }],
    ["creatures you control with +1/+1 counters on them", { type: "creature", counter: "+1/+1" }],
    ["creature you control with one or more +1/+1 counters on it", { type: "creature", counter: "+1/+1" }],
    ["other creature you control with a +1/+1 counter on it", { other: true, type: "creature", counter: "+1/+1" }],
    ["creature you control with power 4 or greater", { type: "creature", stats: [{ metric: "power", op: "gte", value: 4 }] }],
  ])("%s", (phrase, want) => { expect(typeCountOf(phrase)).toEqual({ ...ours, ...want }); });
  test.each(["creature on the battlefield", "creatures", "creature your opponents control", "tapped creature you control", "attacking creature you control", "modified creature you control", "differently named lands you control", "colors among permanents you control", "artifact and enchantment you control", "Dog and/or Wolf you control", "another creature you control", "Elf Warrior you control",
    "creature you control with a counter on it", "creature you control with counters on them", "permanent you control with a charge counter on it", "creature you control with two or more +1/+1 counters on it", "creature you control with no +1/+1 counters on it", "creature you control with a +1/+1 counter", "creature with a +1/+1 counter on it", "creature you control with a +1/+1 counter on it and flying", "equipped creature you control", "creature you control with power 4 or greater with a +1/+1 counter on it", "creature you control with power 2 or less", "creature you control with toughness 4 or greater", "creature you control with flying", "creature you control but don't own", "creature you control of that type", "legendary you control", "legendary tokens you control", "legendary other creature you control", "tokens you control", "creature other you control", "green blue creature you control", "nonbasic land you control", "noncreature permanent you control", "permanent creature you control", "cards you control"])("not read: %s", (phrase) => { expect(typeCountOf(phrase)).toBeUndefined(); });
  test("of the type chosen, only where one was chosen", () => {
    const best = { ...ours, type: "permanent", chosenType: true, chosenKind: "creature-type" };
    expect(typeCountOf("permanent you control of that type", true)).toEqual(best);
    expect(typeCountOf("permanent of the chosen type you control", true)).toEqual(best);
    expect(typeCountOf("permanent you control", true)).toEqual({ ...ours, type: "permanent" });
  });
});

describe("the clause", () => {
  const creature = { ...ours, type: "creature" };
  test.each<[string, number, unknown]>([
    ["Shamanic Revelation", 1, [{ op: "draw", amount: { count: creature } }]],
    ["Shamanic Revelation", 2, [{ op: "gain-life", amount: { count: { ...creature, stats: [{ metric: "power", op: "gte", value: 4 }] }, times: 4 } }]],
    ["Distant Melody", 1, [{ op: "draw", amount: { count: { ...ours, type: "permanent", chosenType: true, chosenKind: "creature-type" } } }]],
    ["Be'lakor, the Dark Master", 2, [{ op: "draw", amount: { count: { ...ours, subtype: "demon" } } }, { op: "lose-life", amount: { count: { ...ours, subtype: "demon" } } }]],
    // The pump beside it is played by nobody.
    ["Camaraderie", 1, [{ op: "gain-life", amount: { count: creature } }, { op: "draw", amount: { count: creature } }]],
    ["Earthshaker Dreadmaw", 2, [{ op: "draw", amount: { count: { ...ours, other: true, subtype: "dinosaur" } } }]],
    ["Tomb of the Spirit Dragon", 2, [{ op: "gain-life", amount: { count: { ...creature, notColors: ["W", "U", "B", "R", "G"] } } }]],
    // The indestructible beside it is played by nobody.
    ["Inspiring Call", 1, [{ op: "draw", amount: { count: { ...creature, counter: "+1/+1" } } }]],
    ["Armorcraft Judge", 1, [{ op: "draw", amount: { count: { ...creature, counter: "+1/+1" } } }]],
    ["Filigree Angel", 2, [{ op: "gain-life", amount: { count: { ...ours, type: "artifact" }, times: 3 } }]],
  ])("%s #%i", (name, clause, steps) => {
    const u = units(name).find((x) => x.clause === clause)!;
    expect(u.counted!.steps).toEqual(steps);
    // The old reasons stay, for a reader that does not ask.
    expect(u.read.complete).toBe(false);
  });
  test("the Islands keep the name they have", () => { expect(units("Flow of Knowledge")[0]!.counted!.steps[0]).toEqual({ op: "draw", amount: { count: "islands" } }); });
  test("beside other acts of ours, and as what X is", () => {
    const read = (text: string): unknown => ourShareOf(text, "spell", [])?.steps, count = { count: { ...ours, type: "land" } };
    expect(read("Draw a card for each land you control.")).toEqual([{ op: "draw", amount: count }]);
    expect(read("Draw two cards for each land you control, then discard a card.")).toEqual([{ op: "draw", amount: { ...count, times: 2 } }, { op: "discard", amount: { fixed: 1 } }]);
    expect(read("Discard your hand, then draw a card for each land you control.")).toEqual([{ op: "discard", amount: { count: "hand" } }, { op: "draw", amount: count }]);
    expect(read("You draw X cards and you lose X life, where X is the number of lands you control.")).toEqual([{ op: "draw", amount: count }, { op: "lose-life", amount: count }]);
    expect(read("Draw a card for each opponent you have, then you lose life equal to the number of lands you control.")).toEqual([{ op: "draw", amount: { count: "opponents" } }, { op: "lose-life", amount: count }]);
    expect(read("You gain 2 life for each land you control.")).toEqual([{ op: "gain-life", amount: { ...count, times: 2 } }]);
  });
  test.each(["Each player draws a card for each land you control.", "Target player gains 2 life for each land you control.", "You may draw a card for each land you control.", "You draw X cards, where X is twice the number of lands you control.", "Draw a card for each land you control plus one.", "Draw X cards, where X is the number of lands you control plus one.",
    "Draw a card for each creature you control. Creatures you control gain haste until end of turn.", "Draw a card for each creature you control. Those creatures gain haste until end of turn.", "Those creatures gain indestructible until end of turn.", "Those creatures gain indestructible until end of turn. Draw a card for each creature you control.", "Draw a card. Those creatures gain indestructible until end of turn.", "Creatures you control get +1/+1 until end of turn.", "Choose a creature type. Draw a card.", "Choose a creature type. Draw a card for each opponent you have.", "Each player draws a card. Creatures you control get +1/+1 until end of turn.", "Creatures you control get +1/+1 until end of turn. Draw a card for each creature you control with power 4 or greater.", "Choose a creature type. Draw two cards, then draw a card for each creature on the battlefield.", "Draw a card for each land you control. Choose a creature type.", "You gain X life, where X is the number of lands you control or the number of cards in your hand."])("not read: %s", (text) => { expect(ourShareOf(text, "spell", [])).toBeUndefined(); });
  test.each(["Airborne Aid", "Monumental Corruption", "Imskir Iron-Eater", "Titan of Littjara", "Duskana, the Rage Mother", "Harvest Season", "Prophet of the Scarab", "Armor Wars", "Congregate"])("%s stays unread", (name) => { expect(units(name).some((u) => u.counted !== undefined)).toBe(false); });
});
