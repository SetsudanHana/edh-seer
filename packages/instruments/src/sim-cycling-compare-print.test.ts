/** `sim-cycling-compare-print.ts` (#1993): what a card prints about cycling and mana, read from its words. Printed texts are the engine's fixtures, or made-up lines. */
import { describe, expect, test } from "vitest";
import type { DeckCard } from "@edh-seer/matcher/types";
import { real } from "./sim-cycling-compare-decks.js";
import { canPay, cheaper, cyclingsOf, halvesOf, heardAs, hears, isFound, isLand, landBehind, mixed, moreLands, moreLandsAgain, ownTrigger, pays, pipsOf, samePips, sourceOf, suits, symbolsOf, slow, tapped, wayOf, wordsOf } from "./sim-cycling-compare-print.js";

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
  test("a line that is not read is never sure", () => { for (const t of ["{T}: Add one mana of any color that a land an opponent controls could produce.", "{T}: Add one mana of any color. If you control a creature with power 4 or greater, add two mana of any one color instead.", "When this land enters, sacrifice it. When you do, search your library for a basic land card, put it onto the battlefield tapped, then shuffle."]) expect(sourceOf(card(t, "Land"), 3).sure).toBe(false); });
  const all = (t: string, type = "Land"): unknown => { const s = sourceOf(card(t, type), 3); return [s.units, s.most, s.sure]; };
  const C = [{ mana: 1, colors: 32 }];
  test.each<[string, string, unknown]>([
    ["of a colour an opponent's land gives", "{T}: Add one mana of any color that a land an opponent controls could produce.", [[{ mana: 1, colors: 0 }], [{ mana: 1, colors: 31 }], false]],
    ["for some spells only", "{T}: Add {C}.\n{T}: Add one mana of any color. Spend this mana only to cast a creature spell of the chosen type.", [C, [{ mana: 1, colors: 63 }], false]],
    ["with a condition", "{T}: Add {C}.\n{T}: Add {B} or {G}. Activate only if you control a Swamp.", [C, [{ mana: 1, colors: 52 }], false]],
    ["and a search with a price", "{T}: Add {C}.\n{2}, {T}, Sacrifice this land: Search your library for up to two basic land cards that share a land type, put them onto the battlefield tapped, then shuffle.", [C, C, true]],
    ["of a chosen colour", "This land enters tapped. As it enters, choose a color other than white.\n{T}: Add {W} or one mana of the chosen color.", [[{ mana: 1, colors: 1 }], [{ mana: 1, colors: 31 }], false]],
    ["of a land that asks how many opponents there are", "This land enters tapped unless you have two or more opponents.\n{T}: Add {U} or {R}.", [[{ mana: 1, colors: 10 }], [{ mana: 1, colors: 10 }], true]],
    ["for each of something", "{T}: Add {C} for each charge counter on this artifact.", [[], undefined, false]],
  ])("mana %s: the least and the most", (_n, t, want) => { expect(all(t)).toEqual(want); });
  test("a creature that searches makes no mana, and a gate asks for lands", () => {
    expect(all("When this creature enters, you may search your library for a basic land card, put that card onto the battlefield tapped, then shuffle.", "Creature")).toEqual([[], [], true]);
    expect(sourceOf(card("{T}: Add {C}{C}. Activate only if you control five or more lands.", "Land"), 3)).toEqual({ units: [{ mana: 2, colors: 32 }], most: [{ mana: 2, colors: 32 }], sure: true, gate: 5 });
  });
  test("a filter gives its mana for other mana, and never pays its own price", () => {
    const signet = { units: [], filter: sourceOf(card("{1}, {T}: Add {U}{B}."), 3).filter! }, swamp = { units: [{ mana: 1, colors: 4 }] }, both = (b: Parameters<typeof pays>[0], p: Parameters<typeof pays>[1]): unknown[] => [pays(b, p, true), pays(b, p, false)];
    expect(both([signet, swamp], [2, 4])).toEqual([true, true]);
    expect([both([signet], ["any"])[0], both([signet, swamp], [2, 2]), both([signet, swamp], ["any", "any", "any"])]).toEqual([false, [false, false], [false, false]]);
    const ruins = { units: [{ mana: 1, colors: 32 }], filter: sourceOf(card("{T}: Add {C}.\n{U/B}, {T}: Add {U}{U}, {U}{B}, or {B}{B}.", "Land"), 3).filter! };
    expect([both([ruins, swamp], [2, 2]), both([ruins, swamp], [4, 32]), both([ruins], [2])]).toEqual([[false, true], [true, true], [false, expect.any(Boolean)]]);
  });
  test("a source of one mana of each of two colours, as the engine takes it: both of either", () => {
    const swamp = { units: [{ mana: 1, colors: 4 }] }, glades = { units: sourceOf(card("{T}: Add {C}{B}.", "Land"), 3).units };
    expect([pays([swamp, glades], [4, 4, 4], false), pays([swamp, glades].map(mixed), [4, 4, 4], false), pays([swamp, glades].map(mixed), [4, 4, 4, 4], false), pays([swamp, glades].map(mixed), [2], false)]).toEqual([false, true, false, false]);
  });
  test("the lands a card lets us play", () => {
    expect(["You may play an additional land on each of your turns.", "You may play up to three additional lands this turn.", "You may play any number of additional lands this turn.", "Flying"].map(moreLands)).toEqual([1, 3, undefined, 0]);
    expect([moreLandsAgain("You may play an additional land this turn."), moreLandsAgain("Whenever this creature deals combat damage, you may play an additional land this turn.")]).toEqual([false, true]);
  });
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
test("a land that makes mana and finds another says which; one that asks mana for it, or makes none, does not", () => {
  const C = "{T}: Add {C}.\n", of = (t: string, type = "Land"): unknown => sourceOf(card(t, type), 3).looks;
  expect(of(`${C}{T}, Sacrifice this land: Search your library for a basic Island, Mountain, or Plains card, put it onto the battlefield tapped, then shuffle.`)).toEqual({ basic: true, types: ["Island", "Mountain", "Plains"] });
  expect(of(`${C}{T}, Pay 1 life, Sacrifice this land: Search your library for a basic land card, put it onto the battlefield, then shuffle.`)).toEqual({ basic: true, types: [] });
  expect([`${C}{2}, {T}, Sacrifice this land: Search your library for a basic land card, put it onto the battlefield tapped, then shuffle.`, "{T}, Sacrifice this land: Search your library for a basic land card, put it onto the battlefield tapped, then shuffle.", `${C}{T}, Sacrifice this land: Search your library for a Desert card, put it onto the battlefield, then shuffle.`].map((t) => of(t))).toEqual([undefined, undefined, undefined]);
  expect([isFound({ basic: true, types: ["Island"] }, "Basic Land — Island"), isFound({ basic: true, types: ["Island"] }, "Land — Island Swamp"), isFound({ basic: false, types: ["Island"] }, "Land — Island Swamp"), isFound({ basic: true, types: [] }, "Basic Snow Land — Swamp"), isFound({ basic: true, types: [] }, "Creature")]).toEqual([true, false, true, true, false]);
});
test("mana for some spells only is marked, and that of a gate is not", () => {
  expect(["{T}: Add {C}.\n{T}: Add one mana of any color. Spend this mana only to cast a multicolored spell.", "{T}: Add {C}{C}. Activate only if you control five or more lands."].map((t) => sourceOf(card(t), 3).some)).toEqual([true, undefined]);
});
test("the halves of a card, each at its own cost", () => {
  const of = (typeLine: string, manaCost: string, over: object = {}): unknown => halvesOf(card("", typeLine, { manaCost, ...over })).map((h) => [h.pips.length, h.instant, h.hand]);
  expect([of("Sorcery // Instant", "{G/U} // {1}{G}{U}"), of("Creature — Faerie Rogue // Instant — Adventure", "{1}{U}{U} // {1}{U}"), of("Instant", "{2}{W}")]).toEqual([[[1, false, true], [3, true, true]], [[3, false, true], [2, true, true]], [[3, true, true]]]);
  expect([of("Instant // Sorcery", "{W} // {2}{W}", { keywords: ["Aftermath"] }), of("Creature // Instant", "{B} // {R}", { layout: "prepare" })]).toEqual([[[1, true, true], [3, false, false]], [[1, false, true], [1, true, false]]]);
});
