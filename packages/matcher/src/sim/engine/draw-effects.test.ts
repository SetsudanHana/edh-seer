import { describe, expect, test } from "vitest";
import drawCards from "../../fixtures/draw-effects-cards.json" with { type: "json" };
import type { DeckCard } from "../../types.js";
import { colorMask } from "../../goldfish.js";
import { compileDefs, drawFxOf, landfallTriggerOf, type CardDef } from "./compile.js";

/** DRAW ENGINES ARE COMPILED (E4d): what a card draws is its def's, on real cards. The fixture is STORED rows (Mongo `cards` and `cardTagsDerived`, 2026-12-14), the oracle text as stored:
 *  Divination "Draw two cards."; Elvish Visionary "When this creature enters, draw a card."; Phyrexian Arena "At the beginning of your upkeep, you draw a card and lose 1 life."; Sinister Gnarlbark "At the beginning of your end step, draw a card and blight 1. (...)";
 *  Spectral Sailor "Flash ... Flying\n{3}{U}: Draw a card."; Prophetic Prism "When this artifact enters, draw a card.\n{1}, {T}: Add one mana of any color."; Thickest in the Thicket "When this enchantment enters, put X +1/+1 counters ...\nAt the beginning of your end step, draw two cards if you control the creature with the greatest power or tied for the greatest power." */
const fixture = drawCards as unknown as DeckCard[];
const NAMES = fixture.map((d) => d.card.name);
interface Slot { name: string }
function compile(stripDraws = false): { at: (n: string) => CardDef<Slot>; slot: (n: string) => Slot } {
  const deck = structuredClone(fixture);
  const slots: Slot[] = deck.map((d) => ({ name: d.card.name }));
  const defs = compileDefs(deck, slots, false, { gateDeck: deck, cheapest: 0, vanillaUnread: false, landColours: undefined }, { cards: [], slots: [] }, { stripDraws, isAccelerant: () => false });
  return { at: (n) => defs.of.get(slots.find((s) => s.name === n)!)!, slot: (n) => slots.find((s) => s.name === n)! };
}

describe("a draw is an effect, a trigger or an activation of the def", () => {
  test("the fixture is the cards named", () => {
    expect(NAMES).toEqual(["Divination", "Elvish Visionary", "Phyrexian Arena", "Sinister Gnarlbark", "Spectral Sailor", "Prophetic Prism", "Forest", "Thickest in the Thicket", "Sol Ring"]);
  });
  test("a cantrip draws as it resolves (CR 121.1)", () => {
    const d = compile().at("Divination");
    expect(d.onResolve).toEqual([{ kind: "draw", amount: 2 }]);
    expect(d.triggers).toEqual([]);
    expect(d.activated).toEqual([]);
    expect(drawFxOf(d)).toEqual({ once: 2, upkeep: 0, endStep: 0, act: undefined, engine: false, enters: false });
  });
  test("an enters draw is a trigger of the permanent (CR 603.6a, since E5a), not a part of a spell's resolution: a creature and an artifact that also taps for mana", () => {
    const c = compile();
    for (const n of ["Elvish Visionary", "Prophetic Prism"]) {
      expect(c.at(n).onResolve, n).toEqual([]);
      expect(c.at(n).triggers, n).toEqual([{ kinds: ["enters"], filter: { self: true }, effect: { kind: "draw", amount: 1 } }]);
      expect(drawFxOf(c.at(n)), n).toEqual({ once: 1, upkeep: 0, endStep: 0, act: undefined, engine: false, enters: true });
    }
  });
  test("an enters draw is no landfall trigger: the landfall read finds none on a card that draws when it enters", () => {
    expect(landfallTriggerOf(compile().at("Elvish Visionary"))).toBeUndefined();
  });
  test("an upkeep draw is a trigger at the beginning of the upkeep (CR 603.2b)", () => {
    const d = compile().at("Phyrexian Arena");
    expect(d.triggers).toEqual([{ kinds: ["upkeep"], effect: { kind: "draw", amount: 1 } }]);
    expect(d.onResolve).toEqual([]);
    expect(drawFxOf(d)).toEqual({ once: 0, upkeep: 1, endStep: 0, act: undefined, engine: true, enters: false });
  });
  test("an end-step draw is a trigger at the beginning of the end step, and none at the upkeep", () => {
    for (const n of ["Sinister Gnarlbark", "Thickest in the Thicket"]) {
      const d = compile().at(n);
      expect(d.triggers.map((t) => t.kinds)).toEqual([["end-step"]]);
      const fx = drawFxOf(d)!;
      expect(fx.upkeep).toBe(0);
      expect(fx.endStep).toBeGreaterThan(0);
      expect(fx.engine).toBe(true);
    }
    expect(compile().at("Thickest in the Thicket").triggers).toEqual([{ kinds: ["end-step"], effect: { kind: "draw", amount: 2 } }]);
  });
  test("an activated draw carries its mana, its printed cost in colour and its timing (CR 602.2)", () => {
    const d = compile().at("Spectral Sailor");
    expect(d.activated).toEqual([{ cost: { mana: 4, pay: { total: 4, pips: [colorMask(["U"])] } }, delayed: false, effect: { kind: "draw", amount: 1 } }]);
    expect(drawFxOf(d)).toMatchObject({ once: 0, upkeep: 0, endStep: 0, engine: true });
  });
  test("a land and a card that draws nothing carry none", () => {
    const c = compile();
    for (const n of ["Forest", "Sol Ring"]) {
      const d = c.at(n);
      expect(d.onResolve).toEqual([]);
      expect(d.triggers).toEqual([]);
      expect(d.activated).toEqual([]);
      expect(drawFxOf(d)).toBeUndefined();
    }
  });
  test("stripDraws reads no draw at all", () => {
    const c = compile(true);
    for (const n of NAMES) {
      expect(drawFxOf(c.at(n))).toBeUndefined();
      expect(c.at(n).triggers).toEqual([]);
      expect(c.at(n).activated).toEqual([]);
    }
  });
  test("a commander carries no draw, as it never has", () => {
    const deck = structuredClone(fixture);
    const slots: Slot[] = deck.map((d) => ({ name: d.card.name }));
    const cmd = structuredClone(fixture.find((d) => d.card.name === "Phyrexian Arena")!);
    const cs: Slot[] = [{ name: "Phyrexian Arena (commander)" }];
    const defs = compileDefs(deck, slots, false, { gateDeck: deck, cheapest: 0, vanillaUnread: false, landColours: undefined }, { cards: [cmd], slots: cs }, { stripDraws: false, isAccelerant: () => false });
    expect(drawFxOf(defs.of.get(cs[0]!)!)).toBeUndefined();
  });
  test("the forced shuffle's bound counts the once draws, and the turn's draws a forced turn at a time", () => {
    const deck = structuredClone(fixture);
    const slots: Slot[] = deck.map((d) => ({ name: d.card.name }));
    const defs = compileDefs(deck, slots, false, { gateDeck: deck, cheapest: 0, vanillaUnread: false, landColours: undefined }, { cards: [], slots: [] }, { stripDraws: false, isAccelerant: () => false });
    // once: Divination 2 + Visionary 1 + Prism 1; per turn: Arena 1 + Gnarlbark 1 + Thickest 2 + Sailor 1.
    expect(defs.drawBound(0)).toBe(4);
    expect(defs.drawBound(3)).toBe(4 + 5 * 3);
  });
});
