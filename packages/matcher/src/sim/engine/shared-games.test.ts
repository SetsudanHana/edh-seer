import { afterEach, describe, expect, test } from "vitest";
import { manaTags } from "../../mana-test-support.js";
import type { DeckCard } from "../../types.js";
import { pairArmOptions, sharedCheck, simulateCanonical, simulatePair, type SimPairOptions } from "../entry.js";
import { divinationRow } from "./__fixtures__/clause-rows.js";
import { boardCheck } from "./legacy.js";
import { newSharedGames } from "./shared-games.js";

/** A game no held instant reaches is one game in both arms of the pair: the hold-up arm counts it from the greedy arm's notes (`shared-games.ts`). The result is held equal to playing both arms whole. */
const card = (name: string, typeLine: string, manaValue: number, manaCost?: string, tags: DeckCard["tags"] = null): DeckCard => ({
  card: { name, typeLine, oracleText: "", keywords: [], colors: [], manaValue, ...(manaCost ? { manaCost } : {}), ...(typeLine.startsWith("Basic Land") ? { producedMana: [name.startsWith("Island") ? "U" : "G"] } : {}) } as never,
  tags,
});
const many = (n: number, f: (i: number) => DeckCard): DeckCard[] => Array.from({ length: n }, (_, i) => f(i));
const deck = (nHeld: number): DeckCard[] => [
  ...many(12, (i) => card(`Forest ${i}`, "Basic Land — Forest", 0)), ...many(12, (i) => card(`Island ${i}`, "Basic Land — Island", 0)),
  ...many(10, (i) => card(`Bear ${i}`, "Creature — Bear", 2 + (i % 4), `{${1 + (i % 4)}}{G}`)),
  ...many(6, (i) => divinationRow(`Insight ${i}`, "{2}{U}", 3)),
  ...many(20 - nHeld, (i) => card(`Ogre ${i}`, "Creature — Ogre", 4, "{3}{G}")),
  ...many(nHeld, (i) => card(`Answer ${i}`, "Instant", 2, "{1}{U}", manaTags([]))),
];
const boss = [card("Boss", "Legendary Creature — Bear", 5, "{3}{G}{U}")];
const opts = (nHeld: number, extra: Partial<SimPairOptions> = {}): SimPairOptions => ({ trials: 120, turns: 9, answers: new Set(many(nHeld, (i) => card(`Answer ${i}`, "", 0)).map((c) => c.card.name)), protection: new Set(), payableShareBins: true, ...extra });
afterEach(() => { sharedCheck.on = false; boardCheck.on = false; });

describe("the pair's shared games", () => {
  for (const n of [0, 2, 12]) test(`with ${n} held instants the pair is what the two arms give when each plays every game`, () => {
    const pair = simulatePair(boss, deck(n), opts(n));
    expect(JSON.stringify(pair.greedy)).toBe(JSON.stringify(simulateCanonical(boss, deck(n), pairArmOptions(opts(n), 0)).result));
    expect(JSON.stringify(pair.holdUp)).toBe(JSON.stringify(simulateCanonical(boss, deck(n), pairArmOptions(opts(n), "held")).result));
  });
  test("some games are shared and some are not, and all of them with no held instant in the deck", () => {
    const shared = (n: number): number => { const s = newSharedGames(120, false); simulateCanonical(boss, deck(n), pairArmOptions(opts(n), 0), s); return s.at.filter((x) => x >= 0).length; };
    expect(shared(0)).toBe(120);
    expect(shared(2)).toBeGreaterThan(20);
    expect(shared(2)).toBeLessThan(110);
  });
  test("the hold-up arm reads the notes, and under the check a note that is not what it counts throws", () => {
    const s = newSharedGames(120, false);
    simulateCanonical(boss, deck(2), pairArmOptions(opts(2), 0), s);
    const from = s.at.find((x) => x >= 0)!;
    const right = JSON.stringify(simulateCanonical(boss, deck(2), pairArmOptions(opts(2), "held"), s).result);
    s.log[from]!++;
    expect(JSON.stringify(simulateCanonical(boss, deck(2), pairArmOptions(opts(2), "held"), s).result)).not.toBe(right);
    s.check = true;
    expect(() => simulateCanonical(boss, deck(2), pairArmOptions(opts(2), "held"), s)).toThrow(/the arms count it differently/);
  });
  test("with a check of the engine on, both arms play every game and agree", () => {
    const plain = JSON.stringify(simulatePair(boss, deck(2), opts(2)));
    const was = boardCheck.checked;
    boardCheck.on = true;
    expect(JSON.stringify(simulatePair(boss, deck(2), opts(2)))).toBe(plain);
    expect(boardCheck.checked).toBeGreaterThan(was);
    boardCheck.on = false; sharedCheck.on = true;
    expect(JSON.stringify(simulatePair(boss, deck(2), opts(2)))).toBe(plain);
  });
  test("a caller that asks for per-game rows gets a row for every game of both arms", () => {
    const r = simulatePair(boss, deck(0), opts(0, { doNothing: "perGame" }));
    expect(r.holdUp.doNothingGames![0]!.length).toBe(120);
  });
});
