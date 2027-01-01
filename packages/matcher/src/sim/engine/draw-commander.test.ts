/** A COMMANDER THAT DRAWS IS CAST WITH THE DRAW CARDS (#2147; owner's rule: payoffs first), before the turn's other spells. Phyrexian Arena's real row stands in the command zone as a creature; the spells and the land are hand-made. */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, test } from "vitest";
import { withTap } from "../../mana-test-support.js";
import type { DeckCard } from "../../types.js";
import { countCheck } from "./counts.js";
import { boardCheck, extraCheck, simulateLegacy, zoneCheck, type LegacyOptions } from "./legacy.js";

const load = (f: string): Record<string, DeckCard> => JSON.parse(readFileSync(new URL(`./__fixtures__/${f}.json`, import.meta.url), "utf8")) as Record<string, DeckCard>;
const fx = load("clause-notrun-cards"), walkers = load("counter-cost-cards");
const boss = (over: Record<string, unknown> = {}): DeckCard => { const f = fx["Phyrexian Arena"]!, d = structuredClone({ card: f.card, tags: f.tags }) as DeckCard; d.card = { ...d.card, name: "Boss", typeLine: "Legendary Creature — Giant", power: "2", toughness: "2", manaCost: "{3}", manaValue: 3, ...over } as never; return d; };
/** With lands that make two mana, the plain choice alone takes it first: 4 of 4 mana on turn 2, and 4 of 6 on turn 3, where both cost 7. */
const dear = (manaCost = "{4}", manaValue = 4, typeLine = "Creature — Giant"): DeckCard => ({ card: { name: "Dear", typeLine, oracleText: "", keywords: [], colors: [], colorIdentity: [], manaValue, manaCost, power: "2", toughness: "2", layout: "normal" }, tags: { abilities: [], units: [] } }) as unknown as DeckCard;
const land = (): DeckCard => withTap({ card: { name: "Cave", typeLine: "Land", oracleText: "{T}: Add {C}{C}.", keywords: [], colors: [], colorIdentity: [], producedMana: ["C"], manaValue: 0, manaCost: "", layout: "normal" }, tags: null } as unknown as DeckCard, ["C"], 2);
const times = (n: number, c: () => DeckCard): DeckCard[] => Array.from({ length: n }, c);
/** The turns the commander was cast on, over the games. */
const turns = (commander: DeckCard, deck: DeckCard[], extra: Partial<LegacyOptions> = {}): number[] => {
  // The list of a turn is filled as the turn goes on, after it is handed over.
  const seen: { trial: number; turn: number; commandersCast?: readonly string[] }[] = [];
  simulateLegacy(deck, { answers: new Set<string>(), protection: new Set<string>(), trials: 40, turns: 6, seed: 5, mulligan: false, memoCheck: true, alsoPrice: [commander], castPlainSpells: true,
    observe: (g: (typeof seen)[number]) => { seen.push({ trial: g.trial, turn: g.turn, commandersCast: g.commandersCast }); }, ...extra } as unknown as LegacyOptions);
  return seen.filter((g) => g.commandersCast!.length > 0).map((g) => g.turn);
};
const CHECKS = [zoneCheck, boardCheck, extraCheck, countCheck];
beforeAll(() => { for (const c of CHECKS) c.on = true; });
afterAll(() => { for (const c of CHECKS) c.on = false; });

test("it goes before a plain spell of more mana value", () => {
  const t = turns(boss(), [...times(14, () => dear()), ...times(26, land)]);
  expect(t.length).toBeGreaterThan(35);
  expect(Math.min(...t)).toBe(2);
  expect(t.filter((x) => x === 2).length).toBeGreaterThan(30);
});

test("a draw card of the hand that costs less goes before it, and one that costs the same after it", () => {
  const arena = (manaCost: string, manaValue: number): DeckCard => { const d = boss({ name: "Arena", typeLine: "Enchantment", manaCost, manaValue }); return d; };
  const mean = (t: number[]): number => t.reduce((a, b) => a + b, 0) / t.length;
  const cheap = turns(boss(), [...times(14, () => arena("{2}", 2)), ...times(26, land)]), same = turns(boss(), [...times(14, () => arena("{3}", 3)), ...times(26, land)]);
  expect(mean(cheap)).toBeGreaterThan(mean(same) + 0.3);
  expect(same.filter((x) => x === 2).length).toBeGreaterThan(28);
});

test("a planeswalker that draws and puts a card back is one too: Aminatou, the Fateshifter, for {3} here", () => {
  const t = turns(structuredClone({ card: { ...walkers["Aminatou, the Fateshifter"]!.card, manaCost: "{3}" }, tags: walkers["Aminatou, the Fateshifter"]!.tags }) as DeckCard, [...times(14, () => dear()), ...times(26, land)]);
  expect(t.filter((x) => x === 2).length).toBeGreaterThan(30);
});

test("one that draws nothing waits for its turn of the plain choice, as before", () => {
  const quiet = boss(); quiet.tags = { abilities: [], units: [] } as never;
  const t = turns(quiet, [...times(14, () => dear()), ...times(26, land)]);
  expect(t.filter((x) => x === 2).length).toBeLessThan(10);
});
