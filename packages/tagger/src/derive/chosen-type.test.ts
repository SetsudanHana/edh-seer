import { describe, expect, test } from "vitest";
import { deriveAsCorpus } from "../derive-worker.js";
import type { ClauseRecord } from "../canonicalize.js";
import type { SubjectFilter, Unit } from "../schema.js";
import { choosesCreatureType } from "./chosen-kind.js";
import { graveyardTakeOf } from "./graveyard-take.js";
import { cardClass, libraryTakeOf } from "./library-take.js";
import { ourShareOf } from "./our-share.js";
import fixtures from "./chosen-type.fixtures.json" with { type: "json" };

/** "OF THE CHOSEN TYPE" (#1993): the creature type we choose, in the header of a trigger (`Unit.header`) and in a card taken from the library or the graveyard (`Unit.counted`). The cards are the corpus's own: printed text and stored clause record, dumped from Mongo 2027-01-01. */
type Fx = { source: Record<string, unknown> & { oracleText: string }; canonical: ClauseRecord[]; segmentHash?: string };
const F = fixtures as unknown as Record<string, Fx>;
const units = (name: string, text?: (t: string) => string): Unit[] => { const f = F[name]!; return deriveAsCorpus({ doc: { oracleId: name, name, canonical: f.canonical, segmentHash: f.segmentHash } as never, source: text === undefined ? f.source : { ...f.source, oracleText: text(f.source.oracleText) }, isToken: false }).tags.units!; };
const unit = (name: string, clause: number, text?: (t: string) => string): Unit => units(name, text).find((u) => u.clause === clause)!;
const CHOSEN = { chosenType: true, chosenKind: "creature-type" } as const;
const of = (x: Partial<SubjectFilter>): SubjectFilter => ({ control: "you", token: null, ...x, ...CHOSEN });

describe("the header of a trigger", () => {
  test.each<[string, number, string[], Partial<SubjectFilter>]>([
    ["Vanquisher's Banner", 3, ["cast"], { type: "creature" }],
    ["Chronicle of Victory", 3, ["cast"], { type: "spell" }],
    ["Door of Destinies", 2, ["cast"], { type: "spell" }],
    ["Bloodline Pretender", 3, ["enters"], { type: "creature", other: true }],
    ["Kindred Discovery", 2, ["enters", "attacks"], { type: "creature" }],
  ])("%s #%i", (name, clause, events, subject) => {
    const u = unit(name, clause);
    expect(u.header).toEqual({ events, subject: of(subject) });
    // Beside the reasons the clause had: a reader that does not ask for this refuses it as before.
    expect(u.read.complete).toBe(false);
  });
  test("a nontoken creature, and the same words with one more that nobody reads", () => {
    const said = (words: string): Unit["header"] => unit("Kindred Discovery", 2, (t) => t.replace("a creature you control of the chosen type enters or attacks", words)).header;
    expect(said("a creature you control of the chosen type enters or attacks")).toBeDefined();
    expect(said("a creature you control of the chosen type enters or blocks")).toBeUndefined();
    expect(said("a modified creature you control of the chosen type enters or attacks")).toBeUndefined();
  });
  test("a choice from a list, and a creature of anybody's that dies, are not read", () => {
    expect(unit("Dawn-Blessed Pennant", 2).header).toBeUndefined();
    expect(unit("Species Specialist", 2).header).toBeUndefined();
  });
});

describe("a card of the type", () => {
  test.each<[string, number, string, object, string]>([
    ["Herald's Horn", 3, "put", { n: 1, how: "look", takes: [{ of: [of({ type: "creature" })], n: 1 }], rest: "top" }, "look"],
    ["Icon of Ancestry", 3, "put", { n: 3, how: "look", takes: [{ of: [of({ type: "creature" })], n: 1 }], rest: "bottom" }, "look"],
    ["For the Ancestors", 1, "put", { n: 6, how: "look", takes: [{ of: [of({})], n: "all" }], rest: "bottom" }, "look"],
    ["Brass Herald", 2, "put", { n: 4, how: "reveal", takes: [{ of: [of({ type: "creature" })], n: "all" }], rest: "bottom" }, "look"],
    ["Bloodline Shaman", 1, "put", { n: 1, how: "reveal", takes: [{ of: [of({ type: "creature" })], n: 1 }], rest: "graveyard" }, "look"],
    ["Grave Sifter", 1, "return", { of: [of({})], n: "all" }, "back"],
    ["Aphetto Dredging", 1, "return", { of: [of({ type: "creature" })], n: 3 }, "back"],
  ])("%s #%i", (name, clause, op, says, key) => {
    const steps = unit(name, clause).counted!.steps;
    expect(steps).toHaveLength(1);
    expect([steps[0]!.op, steps[0]!.to, (steps[0] as unknown as Record<string, unknown>)[key]]).toEqual([op, "hand", says]);
  });
  test("Pact of the Serpent: the player aimed at is us, and the creatures they control are ours", () => {
    const amount = { count: of({ type: "creature" }) };
    expect(unit("Pact of the Serpent", 1).counted!.steps).toEqual([{ op: "draw", amount }, { op: "lose-life", amount }]);
    expect(ourShareOf("You draw X cards, where X is the number of creatures they control.", "spell", [])).toBeUndefined();
  });
  test("with no choice of a creature type the words name nothing", () => {
    const LOOK = "Look at the top card of your library. If it's a creature card of the chosen type, you may reveal it and put it into your hand.", BACK = "Return target creature card of the chosen type from your graveyard to your hand.";
    expect([libraryTakeOf(LOOK, "spell"), graveyardTakeOf(BACK, "spell"), cardClass("creature card of that type")]).toEqual([undefined, undefined, undefined]);
    expect([libraryTakeOf(LOOK, "spell", true), graveyardTakeOf(BACK, "spell", true)].map((x) => x === undefined)).toEqual([false, false]);
    // "Of your choice" chooses with its own words.
    expect(cardClass("creature card of the creature type of your choice")).toEqual([of({ type: "creature" })]);
    // A type chosen for nothing that is read is asked for by something that is not.
    expect(graveyardTakeOf("Choose a creature type. Return target creature card from your graveyard to your hand.", "spell")).toBeUndefined();
    expect(libraryTakeOf("Choose a creature type. Look at the top two cards of your library. Put one of them into your hand and the other on the bottom of your library.", "spell")).toBeUndefined();
  });
  test("a permanent type, a card that may go to the graveyard, and a choice from a list stay unread", () => {
    for (const [n, c] of [["Creeping Renaissance", 1], ["Gathering Stone", 3], ["Dawn-Blessed Pennant", 3], ["Titan of Littjara", 3]] as const) expect([unit(n, c).counted, unit(n, c).header], n).toEqual([undefined, undefined]);
  });
});

test("which texts have us choose a creature type", () => {
  expect(["As this artifact enters, choose a creature type.", "Choose a creature type. Draw a card."].map(choosesCreatureType)).toEqual([true, true]);
  for (const t of [F["Dawn-Blessed Pennant"]!.source.oracleText, F["Creeping Renaissance"]!.source.oracleText, "As this artifact enters, choose a creature type other than Wall.", "As this creature enters, an opponent chooses a creature type.", "Creatures of the chosen type get +1/+1.", "Draw a card. (Choose a creature type.)"]) expect(choosesCreatureType(t), t).toBe(false);
});
