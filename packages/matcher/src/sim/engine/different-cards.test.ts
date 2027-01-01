/** CARDS SEEN COUNTS DIFFERENT CARDS (#2147): a copy counts the first time it reaches the hand, so neither a card put back on the library and drawn again nor one that comes back from the graveyard counts twice. Every card of these decks has a name of its own, and the count is held against the names the game's own record says reached the hand. Brainstorm and Regrowth are real rows; the rest is hand-made. */
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import type { DeckCard } from "../../types.js";
import { EV_DRAW } from "./events.js";
import { simulateLegacy, type LegacyOptions } from "./legacy.js";

const load = (f: string): Record<string, DeckCard> => JSON.parse(readFileSync(new URL(`./__fixtures__/${f}.json`, import.meta.url), "utf8")) as Record<string, DeckCard>;
const times = <T>(n: number, c: (i: number) => T): T[] => Array.from({ length: n }, (_, i) => c(i));
const free = (row: DeckCard, name: string): DeckCard => structuredClone({ card: { ...row.card, name, manaCost: "{0}", manaValue: 0 }, tags: row.tags }) as DeckCard;
const big = (i: number): DeckCard => ({ card: { name: `Big ${i}`, typeLine: "Creature — Giant", oracleText: "", keywords: [], colors: [], colorIdentity: [], manaValue: 9, manaCost: "{9}", power: "9", toughness: "9", layout: "normal" }, tags: { abilities: [], units: [] } }) as unknown as DeckCard;
const TRIALS = 40, TURNS = 6;
/** Per game at the last turn: what the count says, the different names that reached the hand, and how often one did. */
const play = (deck: DeckCard[]): { count: number; again: number; names: number; times: number }[] => {
  const seen = times(TRIALS, () => new Set<string>()), often = times(TRIALS, () => 0);
  const see = (t: number, n: string): void => { seen[t]!.add(n); often[t]!++; };
  const r = simulateLegacy(deck, {
    answers: new Set<string>(), protection: new Set<string>(), trials: TRIALS, turns: TURNS, seed: 5, mulligan: false, cardsAvailable: "perGame", cardsAgain: true,
    observeOpen: (o: { trial: number; hand: readonly string[] }) => { for (const n of o.hand) see(o.trial, n); },
    clauseTrace: (e: { kind: string; event: number; trial: number; card: string }) => { if (e.kind === "emit" && e.event === EV_DRAW) see(e.trial, e.card); if (e.kind === "back" && e.event === 1 && e.card !== "") for (const n of e.card.split(" | ")) see(e.trial, n); },
  } as unknown as LegacyOptions) as unknown as { cardsAvailableGames: number[][]; cardsAvailableAgain: number[][] };
  return times(TRIALS, (t) => ({ count: r.cardsAvailableGames[TURNS - 1]![t]!, again: r.cardsAvailableAgain[TURNS - 1]![t]!, names: seen[t]!.size, times: often[t]! }));
};

test.each([["a card put back and drawn again", "clause-library-put-cards", "Brainstorm"], ["a card that comes back from the graveyard", "graveyard-take-cards", "Regrowth"]])("%s is no new card", (_, file, name) => {
  const games = play([...times(12, (i) => free(load(file)[name]!, `${name} ${i}`)), ...times(28, big)]);
  expect(games.filter((g) => g.times > g.names).length, "games in which one came to the hand twice").toBeGreaterThan(20);
  for (const g of games) expect([g.count, g.count + g.again]).toEqual([g.names, g.times]);
});
