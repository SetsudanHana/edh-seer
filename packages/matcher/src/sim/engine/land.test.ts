import { describe, expect, test } from "vitest";
import goldfishCards from "../../fixtures/goldfish-cards.json" with { type: "json" };
import type { DeckCard } from "../../types.js";
import { compileDefs, entersTappedBy, fetchOf, type DeckDefs } from "./compile.js";
import { EV_LAND_PLAY } from "./events.js";
import { activateFetch, playLand, type LandRules } from "./land.js";
import { newGame, type Game, type Permanent } from "./state.js";

/** LAND PLAY, THE ENTERS-TAPPED REPLACEMENT AND THE FETCHLAND'S ACTIVATION (E4a), on real cards: the fixture's (Rakdos Carnarium, Polluted Delta, Evolving Wilds, Fabled Passage, the basics) and Drowned Catacomb, whose printed text is read from the corpus (Mongo `mtg.cards`, 2026-12-10):
 *  "This land enters tapped unless you control an Island or a Swamp.\n{T}: Add {U} or {B}." */
const real = (n: string): DeckCard => { const c = (goldfishCards as unknown as DeckCard[]).find((x) => x.card.name === n); if (!c) throw new Error(`fixture has no ${n}`); return structuredClone(c); };
const checkland = (): DeckCard => ({ card: { name: "Drowned Catacomb", typeLine: "Land", oracleText: "This land enters tapped unless you control an Island or a Swamp.\n{T}: Add {U} or {B}.", keywords: [], colors: [], manaValue: 0 } as never, tags: null });

interface Slot { name: string }
const compile = (deck: DeckCard[], slots: Slot[], untapped: boolean): DeckDefs<Slot> => compileDefs(deck, slots, untapped, { gateDeck: deck, cheapest: 0, vanillaUnread: false, landColours: undefined }, { cards: [], slots: [] });
type Perm = Permanent<Slot>;
const board = (lands: string[]) => ({ lands: lands.length, basics: lands.length, types: new Set(lands.map((l) => l.toLowerCase())), opponents: 3 });

/** A deck, its slots and compiled defs, a game, and rules that make a permanent whose `tapped` is the effect's or the card's replacement (on the lands in `held`). */
function setup(deck: DeckCard[], held: string[] = []): { slots: Slot[]; defs: DeckDefs<Slot>; g: Game<Slot, Perm>; rules: LandRules<Slot, Perm>; at: (n: string) => Slot } {
  const slots = deck.map((d) => ({ name: d.card.name }));
  const defs = compile(deck, slots, false);
  const g = newGame<Slot, Perm>();
  g.turn = 3; g.landsAllowed = 1;
  const rules: LandRules<Slot, Perm> = {
    make: (card, effectTapped) => { const d = defs.of.get(card)!; return { card, tapped: effectTapped || entersTappedBy(d, board(held)), enteredTurn: g.turn }; },
    enter: (p) => { g.battlefield.push(p); },
    landsOnBoard: () => held.length,
  };
  return { slots, defs, g, rules, at: (n) => slots.find((s) => s.name === n)! };
}

describe("playLand: a special action (CR 116.2a, 305.1, 305.2)", () => {
  test("moves the land from the hand to the battlefield, counts it, and emits land-play", () => {
    const { g, rules, at } = setup([real("Forest"), real("Island")]);
    g.hand.push(at("Island"), at("Forest"));
    const events: [number, string][] = [];
    const p = playLand(g, 0, rules, (k, c) => events.push([k, c.name]));
    expect(p?.card).toBe(at("Island"));
    expect(g.hand).toEqual([at("Forest")]);
    expect(g.battlefield).toEqual([p]);
    expect(g.landsPlayed).toBe(1);
    expect(events).toEqual([[EV_LAND_PLAY, "Island"]]);
  });

  test("refuses a second land when landsAllowed is 1, with no change and no event; two are allowed when the turn allows two", () => {
    const { g, rules, at } = setup([real("Forest"), real("Island")]);
    g.hand.push(at("Island"), at("Forest"));
    const events: string[] = [];
    expect(playLand(g, 0, rules, (_k, c) => events.push(c.name))).not.toBeNull();
    expect(playLand(g, 0, rules, (_k, c) => events.push(c.name))).toBeNull();
    expect(g.hand).toEqual([at("Forest")]);
    expect(g.battlefield.length).toBe(1);
    expect(g.landsPlayed).toBe(1);
    expect(events).toEqual(["Island"]);
    g.landsAllowed = 2;
    expect(playLand(g, 0, rules, null)).not.toBeNull();
    expect(g.battlefield.length).toBe(2);
    expect(g.landsPlayed).toBe(2);
  });
});

describe("the enters-tapped replacement (CR 614.12)", () => {
  test("a tapland enters tapped, whatever the board", () => {
    const { g, rules, at } = setup([real("Rakdos Carnarium")], ["Island", "Swamp", "Forest"]);
    g.hand.push(at("Rakdos Carnarium"));
    expect(playLand(g, 0, rules, null)!.tapped).toBe(true);
  });

  test("a checkland enters tapped on an empty board and untapped under its condition", () => {
    const empty = setup([checkland()]);
    empty.g.hand.push(empty.at("Drowned Catacomb"));
    expect(playLand(empty.g, 0, empty.rules, null)!.tapped).toBe(true);
    const withIsland = setup([checkland()], ["Island"]);
    withIsland.g.hand.push(withIsland.at("Drowned Catacomb"));
    expect(playLand(withIsland.g, 0, withIsland.rules, null)!.tapped).toBe(false);
    const wrong = setup([checkland()], ["Forest"]);
    wrong.g.hand.push(wrong.at("Drowned Catacomb"));
    expect(playLand(wrong.g, 0, wrong.rules, null)!.tapped).toBe(true);
  });

  test("a basic has a replacement-free def that enters untapped, and landsUntapped compiles every land to no replacement", () => {
    const deck = [real("Forest"), real("Rakdos Carnarium")];
    const slots = deck.map((d) => ({ name: d.card.name }));
    const off = compile(deck, slots, true);
    expect(entersTappedBy(off.of.get(slots[1]!)!, board([]))).toBe(false);
    const on = compile(deck, slots, false);
    expect(entersTappedBy(on.of.get(slots[0]!)!, board([]))).toBe(false);
    expect(entersTappedBy(on.of.get(slots[1]!)!, board([]))).toBe(true);
  });
});

describe("a fetchland is an activated ability (CR 701.21, 701.23)", () => {
  const deck = (fetch: string): DeckCard[] => [real(fetch), real("Island"), real("Swamp"), real("Forest")];
  /** Plays the fetchland, then activates its one ability with a chooser that takes the first library land the search can find. */
  function crack(fetch: string, held: string[]) {
    const s = setup(deck(fetch), held);
    const f = s.at(fetch);
    s.g.hand.push(f);
    s.g.library.push(s.at("Forest"), s.at("Swamp"), s.at("Island"));
    const played = playLand(s.g, 0, s.rules, null)!;
    expect(s.g.battlefield).toEqual([played]);
    const def = s.defs.of.get(f)!;
    expect(def.activated.length).toBe(1);
    const chooser = { chooseFetched: (names: ReadonlySet<string>) => ({ bf: s.g.library.find((x) => names.has(x.name)), hand: [] }) };
    const before = s.g.library.length;
    const found = activateFetch(s.g, played, fetchOf(def)!, s.rules, chooser);
    return { ...s, f, found, before };
  }

  test("Polluted Delta: sacrificed to the graveyard, the searched land enters untapped, the library shrinks by one", () => {
    const r = crack("Polluted Delta", []);
    expect(r.g.graveyard).toEqual([r.f]);
    expect(r.g.battlefield.map((p) => p.card!.name)).toEqual(["Swamp"]);
    expect(r.found!.tapped).toBe(false);
    expect(r.g.library.length).toBe(r.before - 1);
    expect(r.g.library.includes(r.at("Swamp"))).toBe(false);
    // Found, not played: the turn's land play is the fetchland's alone.
    expect(r.g.landsPlayed).toBe(1);
  });

  test("Evolving Wilds: the found basic enters tapped", () => {
    const r = crack("Evolving Wilds", []);
    expect(r.found!.tapped).toBe(true);
    expect(r.g.graveyard).toEqual([r.f]);
  });

  test("Fabled Passage: tapped under three lands, untapped at three or more (its own untap clause)", () => {
    expect(crack("Fabled Passage", ["Island", "Island"]).found!.tapped).toBe(true);
    expect(crack("Fabled Passage", ["Island", "Island", "Island"]).found!.tapped).toBe(false);
  });

  test("an empty pool: the sacrifice is paid and nothing enters", () => {
    const s = setup(deck("Polluted Delta"));
    s.g.hand.push(s.at("Polluted Delta"));
    const p = playLand(s.g, 0, s.rules, null)!;
    let mixed = 0;
    const found = activateFetch(s.g, p, fetchOf(s.defs.of.get(s.at("Polluted Delta"))!)!, { ...s.rules, shuffle: () => void mixed++ }, { chooseFetched: () => ({ bf: undefined, hand: [] }) });
    expect(found).toBeNull();
    // It was searched all the same, so it is shuffled (CR 701.24a).
    expect(mixed).toBe(1);
    expect(s.g.graveyard).toEqual([s.at("Polluted Delta")]);
    expect(s.g.battlefield).toEqual([]);
  });

  test("a basic land has no activated clause", () => {
    const s = setup(deck("Polluted Delta"));
    expect(s.defs.of.get(s.at("Island"))!.activated).toEqual([]);
    expect(s.defs.fetchSlots).toBe(1);
  });
});
