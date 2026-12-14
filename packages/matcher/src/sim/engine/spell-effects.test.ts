import { describe, expect, test } from "vitest";
import goldfishCards from "../../fixtures/goldfish-cards.json" with { type: "json" };
import type { DeckCard } from "../../types.js";
import { colorMask } from "../../goldfish.js";
import { compileDefs, ritualOf, toHandOf, tutorOf, type CardDef } from "./compile.js";

/** SPELL EFFECTS ARE COMPILED (E4c): a ritual, a tutor and a land-to-hand search are the `onResolve` effects of the spell's def, on real cards. The fixture's (Dark Ritual, Jeska's Will, Kodama's Reach, the lands) and Demonic Tutor, read from the corpus (Mongo `mtg.cards` and `cardTagsDerived`, 2026-12-14):
 *  Dark Ritual "Add {B}{B}{B}."; Jeska's Will "Choose one. If you control a commander as you cast this spell, you may choose both instead.\n• Add {R} for each card in target opponent's hand.\n• Exile the top three cards of your library. You may play them this turn.";
 *  Kodama's Reach "Search your library for up to two basic land cards, reveal those cards, put one onto the battlefield tapped and the other into your hand, then shuffle."; Demonic Tutor "Search your library for a card, put that card into your hand, then shuffle." */
const fixture = goldfishCards as unknown as DeckCard[];
const real = (n: string): DeckCard => { const c = fixture.find((x) => x.card.name === n); if (!c) throw new Error(`fixture has no ${n}`); return structuredClone(c); };
const demonicTutor = (): DeckCard => ({
  card: { name: "Demonic Tutor", typeLine: "Sorcery", oracleText: "Search your library for a card, put that card into your hand, then shuffle.", keywords: [], colors: ["B"], manaValue: 2, colorIdentity: ["B"], power: null, toughness: null, layout: "normal", manaCost: "{1}{B}" } as never,
  tags: {
    oracleId: "82004860-e589-4e38-8d61-8c0210e4ea39", schemaVersion: 1, promptVersion: 0, model: "derived",
    characteristics: { types: ["sorcery"], subtypes: [], layout: "normal", colors: ["B"], identity: ["B"], cmc: 2, power: null, toughness: null, token: false, keywords: [] },
    abilities: [
      { kind: "on-cast", effect: { kind: "search", subject: { control: "you", token: null } }, amount: "1", emits: [{ verb: "search", subject: { control: "you", token: null, fromZone: "library" } }], librarySearch: "yours", toZone: "hand", clause: 1, repeats: "once", count: { floor: 1, ceiling: 1 } },
      { kind: "on-cast", effect: { kind: "" }, emits: [{ verb: "shuffle", subject: { control: "you", token: null } }], clause: 1, repeats: "once" },
    ],
  } as never,
});

interface Slot { name: string; accelerant?: boolean }
const NAMES = ["Dark Ritual", "Jeska's Will", "Kodama's Reach", "Forest", "Island", "Sol Ring"];
function compile(stripDraws = false, accelerants: readonly string[] = []): { slots: Slot[]; at: (n: string) => CardDef<Slot>; slot: (n: string) => Slot } {
  const deck = [...NAMES.map(real), demonicTutor()];
  const slots: Slot[] = deck.map((d) => ({ name: d.card.name, ...(accelerants.includes(d.card.name) ? { accelerant: true } : {}) }));
  const defs = compileDefs(deck, slots, false, { gateDeck: deck, cheapest: 0, vanillaUnread: false, landColours: undefined }, { cards: [], slots: [] }, { stripDraws, isAccelerant: (s) => s.accelerant === true });
  return { slots, at: (n) => defs.of.get(slots.find((s) => s.name === n)!)!, slot: (n) => slots.find((s) => s.name === n)! };
}

describe("a ritual is an add-mana effect at resolution", () => {
  test("Dark Ritual adds three black, one unit per mana", () => {
    const d = compile().at("Dark Ritual");
    expect(d.onResolve).toEqual([{ kind: "add-mana", units: [colorMask(["B"]), colorMask(["B"]), colorMask(["B"])], perOppCard: undefined }]);
    expect(ritualOf(d)?.units).toHaveLength(3);
    expect(tutorOf(d)).toBeUndefined();
    expect(toHandOf(d)).toBe(0);
  });
  test("Jeska's Will adds one red per card in an opponent's hand", () => {
    const d = compile().at("Jeska's Will");
    expect(d.onResolve).toEqual([{ kind: "add-mana", units: undefined, perOppCard: colorMask(["R"]) }]);
  });
  test("a land and a rock carry no resolve effect", () => {
    const c = compile();
    expect(c.at("Forest").onResolve).toEqual([]);
    expect(c.at("Sol Ring").onResolve).toEqual([]);
  });
});

describe("a tutor is a search to the hand, its filter set filled once per deck", () => {
  test("Demonic Tutor may find every other card of the deck, and never itself", () => {
    const c = compile();
    const t = tutorOf(c.at("Demonic Tutor"));
    expect(t).toBeDefined();
    expect(t!.finds.has(c.slot("Demonic Tutor"))).toBe(false);
    expect([...t!.finds].map((s) => s.name).sort()).toEqual(NAMES.slice().sort());
  });
  test("stripDraws reads no tutor and keeps the ritual", () => {
    expect(tutorOf(compile(true).at("Demonic Tutor"))).toBeUndefined();
    expect(compile(true).at("Dark Ritual").onResolve.length).toBe(1);
  });
  test("a searching slot marked an accelerant reads no tutor (it is priced as mana)", () => {
    const c = compile(false, ["Demonic Tutor"]);
    expect(c.slot("Demonic Tutor").accelerant).toBe(true);
    expect(tutorOf(c.at("Demonic Tutor"))).toBeUndefined();
    expect(c.at("Demonic Tutor").onResolve).toEqual([]);
    // The same slot with no accelerant mark is a tutor: the mark alone is what drops it.
    expect(tutorOf(compile().at("Demonic Tutor"))).toBeDefined();
  });
});

describe("a land-to-hand spell searches the library for lands for the hand", () => {
  test("Kodama's Reach finds basics: one to the battlefield, one to the hand", () => {
    const d = compile().at("Kodama's Reach");
    expect(toHandOf(d)).toBe(1);
    expect(d.onResolve).toEqual([{ kind: "search-hand", names: d.searchNames, count: 1 }]);
    expect(d.searchNames!.has("Forest")).toBe(true);
    expect(d.searchNames!.has("Sol Ring")).toBe(false);
  });
  test("stripDraws drops the hand half and keeps the search pool", () => {
    const d = compile(true).at("Kodama's Reach");
    expect(toHandOf(d)).toBe(0);
    expect(d.searchNames).toBeDefined();
  });
});
