import { describe, expect, test } from "vitest";
import { deriveAsCorpus } from "../derive-worker.js";
import type { ClauseRecord } from "../canonicalize.js";
import type { Step, SubjectFilter, Unit } from "../schema.js";
import { cardClass, libraryTakeOf } from "./library-take.js";
import fixtures from "./library-take.fixtures.json" with { type: "json" };

/** `Unit.counted` of a card of our library put into the hand (#1993). The cards are the corpus's own: printed text and stored clause record, dumped from Mongo 2026-12-31. */
type Fx = { source: Record<string, unknown> & { oracleText: string }; canonical: ClauseRecord[]; segmentHash?: string };
const F = fixtures as unknown as Record<string, Fx>;
const units = (name: string): Unit[] => { const f = F[name]!; return deriveAsCorpus({ doc: { oracleId: name, name, canonical: f.canonical, segmentHash: f.segmentHash } as never, source: f.source, isToken: false }).tags.units!; };
const of = (x: Partial<SubjectFilter>): SubjectFilter => ({ control: "you", token: null, ...x });
const look = (l: NonNullable<Step["look"]>): Step => ({ op: "put", from: "library", to: "hand", look: l });
const LAND = [of({ type: "land" })], CREATURE = [of({ type: "creature" })], BASIC = of({ type: "land", basic: true });

describe("the top of the library", () => {
  test.each<[string, number, Step[]]>([
    ["Satyr Wayfinder", 1, [look({ n: 4, how: "reveal", takes: [{ of: LAND, n: 1 }], rest: "graveyard" })]],
    ["Sea Gate Oracle", 1, [look({ n: 2, how: "look", takes: [{ n: 1 }], rest: "bottom" })]],
    ["Dig Through Time", 2, [look({ n: 7, how: "look", takes: [{ n: 2 }], rest: "bottom" })]],
    ["Grisly Salvage", 1, [look({ n: 5, how: "reveal", takes: [{ of: [of({ type: ["creature", "land"] })], n: 1 }], rest: "graveyard" })]],
    ["Mulch", 1, [look({ n: 4, how: "reveal", takes: [{ of: LAND, n: "all" }], rest: "graveyard" })]],
    ["Coiling Oracle", 1, [look({ n: 1, how: "reveal", takes: [{ of: LAND, n: 1, to: "battlefield" }, { n: 1, orElse: true }], rest: "top" })]],
    ["Risen Reef", 1, [look({ n: 1, how: "look", takes: [{ of: LAND, n: 1, to: "battlefield", tapped: true }, { n: 1, orElse: true }], rest: "top" })]],
    ["Planar Genesis", 1, [look({ n: 4, how: "look", takes: [{ of: LAND, n: 1, to: "battlefield", tapped: true }, { n: 1, orElse: true }], rest: "bottom" })]],
    ["Bounty of Skemfar", 1, [look({ n: 6, how: "reveal", takes: [{ of: LAND, n: 1, to: "battlefield", tapped: true }, { of: [of({ subtype: "elf" })], n: 1 }], rest: "bottom" })]],
    ["Yuna's Whistle", 1, [look({ until: CREATURE, how: "reveal", takes: [{ of: CREATURE, n: 1 }], rest: "bottom" })]],
    ["Hermit Druid", 1, [look({ until: [BASIC], how: "reveal", takes: [{ of: [BASIC], n: 1 }], rest: "graveyard" })]],
    ["T'Chaka, Venerable King", 1, [look({ n: 3, how: "mill", takes: [{ of: [of({ type: ["artifact", "land"] })], n: 1 }], rest: "graveyard" })]],
    ["Szarekh, the Silent King", 2, [look({ n: 3, how: "mill", takes: [{ of: [of({ allTypes: ["artifact", "creature"] }), of({ subtype: "vehicle" })], n: 1 }], rest: "graveyard" })]],
    ["Dragonologist", 1, [look({ n: 6, how: "look", takes: [{ of: [of({ type: "instant" }), of({ type: "sorcery" }), of({ subtype: "dragon" })], n: 1 }], rest: "bottom" })]],
    ["Telling Time", 1, [look({ n: 3, how: "look", takes: [{ n: 1 }, { n: 1, to: "library" }], rest: "bottom" })]],
    ["Experimental Augury", 1, [look({ n: 3, how: "look", takes: [{ n: 1 }], rest: "bottom" }), { op: "proliferate" }]],
    ["Professor Onyx", 2, [{ op: "lose-life", amount: { fixed: 1 } }, look({ n: 3, how: "look", takes: [{ n: 1 }], rest: "graveyard" })]],
  ])("%s #%i", (name, clause, steps) => {
    const u = units(name).find((x) => x.clause === clause)!;
    expect(u.counted?.steps).toEqual(steps);
    // Beside the reasons the clause had: a reader that does not ask for this refuses it as before.
    expect(u.read.complete).toBe(false);
  });
});

describe("a search we may make", () => {
  const hand = (object: SubjectFilter, more: Partial<Step> = {}): Step[] => [{ op: "search", may: true, object, to: "hand", ...more }, { op: "reveal", may: true }, { op: "put", may: true, to: "hand" }, { op: "shuffle", may: true }];
  const top = (object: SubjectFilter): Step[] => [{ op: "search", may: true, object, to: "library" }, { op: "reveal", may: true }, { op: "shuffle", may: true }, { op: "put", may: true, to: "library", position: "top" }];
  test.each<[string, number, Step[]]>([
    ["Pilgrim's Eye", 2, hand(BASIC)],
    ["Yavimaya Elder", 1, hand(BASIC, { upTo: true, amount: { fixed: 2 } })],
    ["Spellseeker", 1, hand(of({ type: ["instant", "sorcery"], stats: [{ metric: "mana-value", op: "lte", value: 2 }] }))],
    ["Flamekin Harbinger", 1, top(of({ subtype: "elemental" }))],
    ["Moon-Blessed Cleric", 1, top(of({ type: "enchantment" }))],
  ])("%s #%i", (name, clause, steps) => {
    const u = units(name).find((x) => x.clause === clause)!;
    expect(u.counted?.steps).toEqual(steps);
    expect(u.read).toMatchObject({ complete: false, unread: ["link: may"] });
  });
});

describe("what is not read", () => {
  // A type chosen before; a card of each kind; piles an opponent makes; a card that shares a type; a card out of the graveyard; a payment; life for the card's value; a permanent for the battlefield; a cost derive does not settle.
  test.each(["Herald's Horn", "Icon of Ancestry", "Harper Recruiter", "Fact or Fiction", "Heirloom Blade", "Takenuma, Abandoned Mire", "Ripples of Undeath", "Dark Confidant", "Matter Reshaper", "Keskit, the Flesh Sculptor"])("%s", (name) => {
    expect(units(name).filter((u) => u.counted !== undefined)).toEqual([]);
  });
  const TOP = "Look at the top three cards of your library. ";
  test.each([
    `${TOP}Put one of them into your hand.`, `${TOP}Put one of them into your hand and the rest into exile.`, `${TOP}You may put a Flying card from among them into your hand. Put the rest into your graveyard.`,
    `${TOP}Put one of them into your hand and the rest into your graveyard. Each opponent draws a card.`, `${TOP}Put one of them into your hand and the rest into your graveyard, then discard a card.`,
    `${TOP}You may put a legendary creature or artifact card from among them into your hand. Put the rest into your graveyard.`, "Look at the top X cards of your library. Put one of them into your hand and the rest into your graveyard.",
    "Look at the top three cards of target player's library. Put one of them into your hand and the rest into your graveyard.", "Look at the top card of your library. If it's a creature card, you may put it onto the battlefield. If you don't put the card onto the battlefield, put it into your hand.",
    "You may search your library for up to two creature cards, reveal them, put them into your hand, then shuffle.", "You may search your library for a card named Island, reveal it, put it into your hand, then shuffle.", "You may search your library for a creature card, put it onto the battlefield, then shuffle.",
  ])("%s", (text) => { expect(libraryTakeOf(text, "spell")).toBeUndefined(); });
  test("the class of the cards is read whole", () => {
    expect(cardClass("card")).toEqual([]);
    expect(cardClass("Knight, Aura, Equipment, or legendary artifact card")).toEqual([of({ subtype: "knight" }), of({ subtype: "aura" }), of({ subtype: "equipment" }), of({ legendary: true, type: "artifact" })]);
    expect(cardClass("noncreature, nonland card")).toEqual([of({ notType: ["creature", "land"] })]);
    expect(cardClass("basic Forest or Plains card")).toEqual([of({ basic: true, subtype: "forest" }), of({ basic: true, subtype: "plains" })]);
    expect(cardClass("creature card with toughness 2 or less")).toEqual([of({ type: "creature", stats: [{ metric: "toughness", op: "lte", value: 2 }] })]);
    for (const t of ["creature card of the chosen type", "basic Plains card or a creature card with mana value 1 or less", "Cleric card, a Rogue card, and/or a Wizard card", "creature", "hero card", "creature permanent card"]) expect(cardClass(t)).toBeUndefined();
  });
});
