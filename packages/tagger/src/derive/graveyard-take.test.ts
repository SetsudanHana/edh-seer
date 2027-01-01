import { describe, expect, test } from "vitest";
import { deriveAsCorpus } from "../derive-worker.js";
import type { ClauseRecord } from "../canonicalize.js";
import type { GraveyardTake, Step, SubjectFilter, Unit } from "../schema.js";
import { graveyardTakeOf } from "./graveyard-take.js";
import { cardClass } from "./library-take.js";
import fixtures from "./graveyard-take.fixtures.json" with { type: "json" };

/** `Unit.counted` of a card of our graveyard that comes back to our hand, or to the top of the library (#1993). The cards are the corpus's own: printed text and stored clause record, dumped from Mongo 2027-01-01. */
type Fx = { source: Record<string, unknown> & { oracleText: string }; canonical: ClauseRecord[]; segmentHash?: string };
const F = fixtures as unknown as Record<string, Fx>;
const units = (name: string): Unit[] => { const f = F[name]!; return deriveAsCorpus({ doc: { oracleId: name, name, canonical: f.canonical, segmentHash: f.segmentHash } as never, source: f.source, isToken: false }).tags.units!; };
const of = (x: Partial<SubjectFilter>): SubjectFilter => ({ control: "you", token: null, ...x });
const back = (b: GraveyardTake, more: Partial<Step> = { target: true }): Step => ({ op: "return", from: "graveyard", to: "hand", ...more, back: b });
const up = { target: true, upTo: true } as const, mill = (n: number): Step => ({ op: "mill", amount: { fixed: n } });
const CREATURE = [of({ type: "creature" })], ARTIFACT = [of({ type: "artifact" })], LAND = [of({ type: "land" })], SPELLS = [of({ type: ["instant", "sorcery"] })];

describe("a card of our graveyard", () => {
  test.each<[string, number, Step[]]>([
    ["Regrowth", 1, [back({ n: 1 })]],
    ["Eternal Witness", 1, [back({ n: 1 }, { target: true, may: true })]],
    ["Mystic Retrieval", 1, [back({ of: SPELLS, n: 1 })]],
    ["Life from the Loam", 1, [back({ of: LAND, n: 3 }, up)]],
    ["March of the Returned", 1, [back({ of: CREATURE, n: 2 }, up)]],
    ["Infernal Rebirth", 1, [back({ of: CREATURE, n: 2 })]],
    ["Hanna, Ship's Navigator", 1, [back({ of: [of({ type: ["artifact", "enchantment"] })], n: 1 })]],
    ["Myr Retriever", 1, [back({ of: ARTIFACT, n: 1, other: true })]],
    ["Warden of the Eye", 1, [back({ of: [of({ notType: ["creature", "land"] })], n: 1 })]],
    ["Leonin Squire", 1, [back({ of: [of({ type: "artifact", stats: [{ metric: "mana-value", op: "lte", value: 1 }] })], n: 1 })]],
    ["Ravos, Soultender", 3, [back({ of: CREATURE, n: 1 }, { target: true, may: true })]],
    ["Wrenn and Six", 1, [back({ of: LAND, n: 1 }, up)]],
    ["Crystal Chimes", 1, [back({ of: [of({ type: "enchantment" })], n: "all" }, {})]],
    ["Grapple with the Past", 1, [mill(3), back({ of: [of({ type: ["creature", "land"] })], n: 1 }, { may: true })]],
    ["Dogmeat, Ever Loyal", 1, [mill(5), back({ of: [of({ subtype: ["aura", "equipment"] })], n: 1 }, {})]],
    ["Unnatural Restoration", 1, [back({ of: [of({ type: "permanent" })], n: 1 }), { op: "proliferate" }]],
    ["Dross Skullbomb", 2, [back({ of: CREATURE, n: 1 }), { op: "draw", amount: { fixed: 1 } }]],
    ["Volrath's Stronghold", 2, [{ op: "put", from: "graveyard", to: "library", position: "top", target: true, back: { of: CREATURE, n: 1 } }]],
    ["Mortuary Mire", 2, [{ op: "put", from: "graveyard", to: "library", position: "top", target: true, may: true, back: { of: CREATURE, n: 1 } }]],
  ])("%s #%i", (name, clause, steps) => {
    const u = units(name).find((x) => x.clause === clause)!;
    expect(u.counted?.steps).toEqual(steps);
    // Beside the reasons the clause had: a reader that does not ask for this refuses it as before.
    expect(u.read.complete).toBe(false);
  });
});

test("two targets, so there must be two (CR 601.2c); up to two, and there may be none; two cards that are no targets, as many as there are", () => {
  const two = (words: string): Step[] | undefined => graveyardTakeOf(`Return ${words} Zombie cards from your graveyard to your hand.`, "spell")?.steps, ZOMBIE = [of({ subtype: "zombie" })];
  expect(two("two target")).toEqual([back({ of: ZOMBIE, n: 2, least: 2 })]);
  expect(two("up to two target")).toEqual([back({ of: ZOMBIE, n: 2 }, up)]);
  expect(two("any number of target")).toEqual([back({ of: ZOMBIE, n: "all" }, up)]);
  expect(two("two")).toEqual([back({ of: ZOMBIE, n: 2 }, {})]);
});

test("the condition a trigger states after its event (CR 603.4) is in the reading's own header, or the clause is not read", () => {
  const headerOf = (name: string, clause: number) => units(name).find((u) => u.clause === clause)!.counted?.header;
  expect(headerOf("Dundoolin Weaver", 1)).toEqual({ events: ["enters"], self: true, if: { kind: "control", need: 3, nouns: ["creature"], text: "you control three or more creatures" } });
  expect(headerOf("Hag Hedge-Mage", 2)).toEqual({ events: ["enters"], self: true, if: { kind: "control", need: 2, nouns: ["forest"], text: "you control two or more Forests" } });
  const said = (cond: string): Unit | undefined => { const f = F["Dundoolin Weaver"]!; return deriveAsCorpus({ doc: { oracleId: "w", name: "Dundoolin Weaver", canonical: f.canonical, segmentHash: f.segmentHash } as never, source: { ...f.source, oracleText: f.source.oracleText.replace("you control three or more creatures", cond) }, isToken: false }).tags.units![0]; };
  expect(said("you control three or more creatures")!.counted).toBeDefined();
  expect(said("an opponent has more life than you")!.counted).toBeUndefined();
});

test("a colour before \"or\" shares the type after it: a blue creature card or a red one", () => {
  expect(units("Crypt Angel").find((u) => u.clause === 2)!.counted?.steps).toEqual([back({ of: [of({ colors: ["U"], type: "creature" }), of({ colors: ["R"], type: "creature" })], n: 1 })]);
  expect(cardClass("blue or artifact card")).toEqual([of({ colors: ["U"] }), of({ type: "artifact" })]);
  expect(cardClass("blue or red card")).toEqual([of({ colors: ["U"] }), of({ colors: ["R"] })]);
  expect(cardClass("red or artifact creature card")).toBeUndefined();
  expect(cardClass("legendary or green creature card")).toBeUndefined();
});

describe("what is not read", () => {
  // At random; an ability used from the hand; a number of counters; a lesser mana value; the cards put there this turn; X; an opponent's choice; any player's graveyard; the card itself; a type chosen; life for its value; a second sentence about it; the spell exiled; several kinds of target.
  test.each(["Charmbreaker Devils", "Takenuma, Abandoned Mire", "Meren of Clan Nel Toth", "Scrap Trawler", "Garna, the Bloodflame", "Death Denied", "Tasigur, the Golden Fang", "Pulse of Murasa", "Squee, Goblin Nabob", "Creeping Renaissance", "Healing Technique", "Emeria Shepherd", "Treasured Find", "Reconstruct History", "Mausoleum Turnkey"])("%s", (name) => {
    expect(units(name).filter((u) => u.counted !== undefined)).toEqual([]);
  });
  test.each([
    "Return target card from a graveyard to its owner's hand.", "Return target card from target player's graveyard to your hand.", "Return target creature card at random from your graveyard to your hand.", "Return X target creature cards from your graveyard to your hand.",
    "Return target creature card of the chosen type from your graveyard to your hand.", "Return target card with flashback from your graveyard to your hand.", "Return target creature card from your graveyard to the battlefield.", "Return this card from your graveyard to your hand.",
    "Put target creature card from your graveyard on the bottom of your library.", "Return target creature card from your graveyard to your hand. Each opponent draws a card.", "Return target creature card from your graveyard to your hand. Return target land card from your graveyard to your hand.",
    "You may mill three cards. If you do, return a creature card from your graveyard to your hand.", "Return all creature cards from all graveyards to their owners' hands.", "Return target creature card and all other cards with the same name from your graveyard to your hand.",
  ])("%s", (text) => { expect(graveyardTakeOf(text, "spell")).toBeUndefined(); });
});
