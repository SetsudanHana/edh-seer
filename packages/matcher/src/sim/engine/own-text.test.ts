/** WHAT A PERMANENT'S OWN TEXT DOES THAT THE ENGINE DOES NOT PLAY (`own-text.ts`, #1993): printed words from the corpus (`__fixtures__/own-text-cards.json`). */
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import type { DeckCard } from "../../types.js";
import { leavesByItself, lowersOurs, ownText } from "./own-text.js";

const fx = JSON.parse(readFileSync(new URL("./__fixtures__/own-text-cards.json", import.meta.url), "utf8")) as Record<string, DeckCard["card"]>;
const NONE: ReadonlySet<number> = new Set();

test.each([
  "Ball Lightning", "Phyrexian Dreadnought", "Uro, Titan of Nature's Wrath", // sacrificed at the end step, "unless ..."
  "Deranged Hermit", "Mystic Remora", "Changeling Hero", "Urza's Saga", // echo, cumulative upkeep, champion, a Saga
  "Phantasmal Bear", "Mazemind Tome", "Khârn the Betrayer", // "sacrifice it", "exile it", another player takes it
  "Acererak the Archlich", "Sol'Kanar the Tainted", // a legendary "Word the ..." calls itself by its first word
  "Braids, Cabal Minion", "Abhorrent Overlord", "Phyrexian Negator", // one of a class it is of
])("%s may leave", (name) => { expect(leavesByItself(fx[name]!, NONE)).toBe(true); });

test.each([
  "Lotus Petal", "Mind Stone", "Leashling", "Preferred Selection", // a cost or a choice of ours
  "Emperor of Bones", "Mishra, Eminent One", // "it" is another card, or a token
  "Sheoldred, Whispering One", "Kataki, War's Wage", // an opponent's, or a quoted ability of others
  "Minion of Leshrac", "Xathrid Demon", "Kuon, Ogre Ascendant // Kuon's Essence", // "other than", the other face
  "Kjeldoran Guard", "Exquisite Archangel", "Juri, Master of the Revue", // after an activation, instead of losing, hearing a sacrifice
])("%s stays", (name) => { expect(leavesByItself(fx[name]!, NONE)).toBe(false); });

test("a clause the engine runs is played, and names nothing", () => {
  expect([NONE, new Set([1])].map((ran) => leavesByItself(fx["Skittering Horror"]!, ran))).toEqual([true, false]);
});

const ANY = -Infinity, NO = Infinity;
test.each<[string, number, number]>([
  ["Heartless Summoning", ANY, ANY], ["Night of Souls' Betrayal", ANY, ANY], ["Harbinger of Night", ANY, ANY],
  ["Humility", 1, 1], ["Graaz, Unstoppable Juggernaut", 5, 3], ["Bello, Bard of the Brambles", 4, 4],
  ["Gravitational Shift", ANY, NO], ["Meishin, the Mind Cage", ANY, NO], ["Sulfur Elemental", NO, ANY],
  // An opponent's creatures, itself, blockers, on its own death, what it is attached to, and an anthem.
  ["Archfiend of Ifnir", NO, NO], ["Rusted Relic", NO, NO], ["Greater Werewolf", NO, NO], ["Lockjaw Snapper", NO, NO], ["Dead Weight", NO, NO], ["Glorious Anthem", NO, NO],
])("%s: our creatures may be down to %d/%d", (name, power, toughness) => { expect(lowersOurs(fx[name]!, NONE)).toEqual({ power, toughness }); });

test("what is kept of a card is kept by the clauses the engine runs too, and goes with the card's text", () => {
  const dc = { card: fx["Skittering Horror"]!, tags: null }, run = new Set([1]);
  expect([ownText(dc, NONE).leaves, ownText(dc, run).leaves, ownText(dc, NONE).leaves]).toEqual([true, false, true]);
  expect(ownText(dc, NONE)).toEqual({ leaves: leavesByItself(dc.card, NONE), low: lowersOurs(dc.card, NONE) });
  dc.card = { ...dc.card, oracleText: "" };
  expect(ownText(dc, NONE).leaves).toBe(false);
});
