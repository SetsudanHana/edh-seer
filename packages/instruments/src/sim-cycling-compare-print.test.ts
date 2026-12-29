/** `sim-cycling-compare-print.ts` (#1993): what a card prints about cycling and mana, read from its words. Printed texts are the engine's fixtures, or made-up lines. */
import { describe, expect, test } from "vitest";
import type { DeckCard } from "@edh-seer/matcher/types";
import { real } from "./sim-cycling-compare-decks.js";
import { canPay, cheaper, cyclingsOf, heardAs, hears, isLand, landBehind, ownTrigger, pipsOf, samePips, sourceOf, suits, symbolsOf, slow, tapped, wayOf, wordsOf } from "./sim-cycling-compare-print.js";

const card = (oracleText: string, typeLine = "Artifact", over: object = {}): DeckCard => ({ card: { name: "X", oracleText, typeLine, manaCost: "", layout: "normal", ...over } }) as unknown as DeckCard;
const way = (n: string): unknown => { const { way: w, why } = wayOf(n, wordsOf(real(n))); return why ?? (w === undefined ? undefined : [w.cost.join(""), w.finds !== undefined, w.kinds.join("/")]); };
describe("cycling", () => {
  test.each<[string, unknown]>([["Barren Moor", ["B", false, ""]], ["Irrigated Farmland", ["2", false, ""]], ["Ash Barrens", ["1", true, "basic land"]], ["Valley Rannet", ["2", true, "mountain/forest"]], ["Angel of the Ruins", ["2", true, "plains"]], ["Sojourner's Companion", ["2", true, "artifact land"]], ["Decree of Pain", expect.stringContaining("trigger")], ["Shark Typhoon", expect.stringContaining("{X}")], ["Drake Haven", undefined]])("%s", (n, want) => { expect(way(n)).toEqual(want); });
  test("it is an item of a keyword line, and never what a card gives to others", () => {
    expect(cyclingsOf("Madness {R}, cycling {1}{R}, kicker {2}")).toEqual([{ kind: "", cost: "{1}{R}" }]);
    expect(cyclingsOf("Each land card in your hand has cycling {R}.")).toEqual([]);
  });
  test("a trigger of its own, and what other cards hear", () => {
    expect([ownTrigger(wordsOf(real("Krosan Tusker"))), ownTrigger(wordsOf(real("Barren Moor")))]).toEqual([true, false]);
    expect(["Whenever you cycle or discard a card, x", "Whenever you discard a card, x", "Whenever you cycle a card, x", "Draw a card, then discard a card.", "Whenever you discard one or more land cards, x", "Whenever an opponent discards a card, x"].map(hears)).toEqual(["discard", "discard", "cycle", undefined, "discard", undefined]);
    const kind = (what: string): boolean[] => ["Land — Swamp", "Creature — Beast", "Sorcery"].map((t) => heardAs(`Whenever you discard ${what}, x`, t));
    expect(["a card", "a land card", "a nonland card", "a noncreature, nonland card"].map(kind)).toEqual([[true, true, true], [true, false, false], [false, true, true], [false, false, true]]);
  });
});
describe("mana", () => {
  const of = (d: DeckCard): unknown => { const s = sourceOf(d, 3); return [s.units, s.sure]; };
  test.each<[string, DeckCard, unknown]>([
    ["a basic", card("({T}: Add {B}.)", "Basic Land — Swamp"), [[{ mana: 1, colors: 4 }], true]], ["two mana", card("{T}: Add {C}{C}."), [[{ mana: 2, colors: 32 }], true]], ["one of each", card("{T}: Add {R}{W}.", "Land"), [[{ mana: 1, colors: 8 }, { mana: 1, colors: 1 }], true]],
    ["either", card("{T}: Add {R} or {W}.", "Land"), [[{ mana: 1, colors: 9 }], true]], ["the commander's", card("{T}: Add one mana of any color in your commander's color identity.", "Land"), [[{ mana: 1, colors: 3 }], true]], ["none", card("{3}: Remove an ice counter.", "Land"), [[], true]],
  ])("%s", (_n, d, want) => { expect(of(d)).toEqual(want); });
  test("a line that is not read is never sure", () => { for (const t of ["{T}: Add one mana of any color that a land an opponent controls could produce.", "{T}: Add one mana of any color. If you control a creature with power 4 or greater, add two mana of any one color instead.", "{1}, {T}: Add {R}{G}.", "When this land enters, sacrifice it. When you do, search your library for a basic land card, put it onto the battlefield tapped, then shuffle."]) expect(sourceOf(card(t, "Land"), 3).sure).toBe(false); });
  test("nor is a card of which both faces are lands", () => { expect(of(card("{T}: Add {R}.\n//\n{T}: Add {W}.", "Land // Land"))).toEqual([[{ mana: 1, colors: 8 }], false]); });
  test("a card with a land on its back is that land", () => {
    const d = card("Draw a card.\n//\nThis land enters tapped.\n{T}: Add {U}.", "Instant // Land", { layout: "modal_dfc" });
    expect([isLand(d), of(landBehind(d)!), landBehind({ ...d, card: { ...d.card, layout: "transform" } } as DeckCard)]).toEqual([false, [[{ mana: 1, colors: 2 }], true], undefined]);
  });
  test("a payment is a matching, with what is kept beside it", () => {
    const one = (colors: number, pay = true): { mana: number; colors: number; pay: boolean; hold: boolean } => ({ mana: 1, colors, pay, hold: true });
    expect([suits([one(4)], [4]), suits([one(4)], [2]), suits([one(4), one(6)], [4, 2]), suits([one(4), one(4)], [4, 2])]).toEqual([true, false, true, false]);
    expect([canPay([one(4), one(2)], [2], [[4]]), canPay([one(4), one(2)], ["any"], [[4, "any"]]), canPay([one(4), one(2, false)], ["any"], [[2]]), canPay([one(2, false)], ["any"], [])]).toEqual([true, false, true, false]);
  });
  test("pips, and the words that change a cost or a land", () => {
    expect(pipsOf(symbolsOf("{2}{B}{G/U}{X}"))).toEqual(["any", "any", 4, 18, "any"]);
    expect([samePips(["any", 4], [4, "any"]), samePips([4], [2])]).toEqual([true, false]);
    expect([cheaper("Affinity for artifacts"), cheaper("Flying"), tapped("This land enters tapped."), tapped("Flying")]).toEqual([true, false, true, false]);
    expect(["This land enters tapped.\n{T}: Add {B}.", "", "This land enters tapped unless you control two or more other lands.", "As this land enters, you may pay 2 life. If you don't, it enters tapped."].map(slow)).toEqual(["yes", "no", "maybe", "maybe"]);
  });
});
