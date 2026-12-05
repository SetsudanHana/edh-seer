import { describe, expect, test } from "vitest";
import type { DeckCard } from "@edh-seer/matcher/types";
import { ARMS, bonferroniBound, f1Check, f2Cells, failsF2, isVanilla, moverIndexes, normalQuantileUpper, normalSf, pairedStats, summariseF2, vanillaOf, type DeckInputs, type F2Cell } from "./sim-cards-available-core.js";

const you = { control: "you", token: null };
const tagged = (name: string, typeLine: string, manaCost: string, manaValue: number, abilities: unknown[]): DeckCard => ({
  card: { name, typeLine, oracleText: "", manaCost, keywords: [], colors: [], manaValue } as never,
  tags: { abilities, characteristics: { types: [typeLine.split(" ")[0]!.toLowerCase()], subtypes: [], colors: [], identity: [], cmc: manaValue, power: null, toughness: null, token: false, keywords: [] } } as never,
});
const plain = (name: string, typeLine: string, manaCost: string, manaValue: number): DeckCard => ({ card: { name, typeLine, oracleText: "", manaCost, keywords: [], colors: [], manaValue } as never, tags: null });
const forest = (i: number): DeckCard => ({ card: { name: `Forest ${i % 3}`, typeLine: "Basic Land — Forest", oracleText: "", keywords: [], colors: [], manaValue: 0, producedMana: ["G"] } as never, tags: null });
const many = (n: number, f: (i: number) => DeckCard): DeckCard[] => Array.from({ length: n }, (_, i) => f(i));
const draw = (i: number) => tagged(`Divination ${i}`, "Sorcery", "{1}", 1, [{ kind: "on-cast", effect: { kind: "draw-card", subject: you }, amount: "2", repeats: "once" }]);
const deck: DeckInputs = {
  id: "syn", commanders: [plain("Atlas", "Legendary Creature — Cat", "{3}", 3)],
  library: [...many(36, forest), ...many(30, (i) => plain(`Bear ${i}`, "Creature — Bear", "{1}{G}", 2)), draw(0), draw(1), draw(2), ...many(30, (i) => plain(`Blank ${i}`, "Sorcery", "{16}", 16))],
};

describe("normal bound", () => {
  test("the upper tail and its inverse", () => {
    expect(normalSf(0)).toBeCloseTo(0.5, 6);
    expect(normalSf(1.959964)).toBeCloseTo(0.025, 6);
    expect(normalQuantileUpper(0.05)).toBeCloseTo(1.6449, 3);
  });
  test("spec D1 3.1: about 6,600 cells give 4.33, and the bound grows with the cell count", () => {
    expect(bonferroniBound(6600)).toBeCloseTo(4.33, 2);
    expect(bonferroniBound(1000)).toBeLessThan(bonferroniBound(6600));
    expect(bonferroniBound(1)).toBeCloseTo(1.6449, 3);
  });
});

describe("paired statistics", () => {
  test("delta, SE of the per-game differences and z", () => {
    const p = pairedStats([1, 2, 3, 4], [2, 2, 5, 4]); // differences 1, 0, 2, 0
    expect(p.delta).toBeCloseTo(0.75, 10);
    expect(p.se).toBeCloseTo(Math.sqrt(((0.25 ** 2) + (0.75 ** 2) + (1.25 ** 2) + (0.75 ** 2)) / 3 / 4), 10);
    expect(p.z).toBeCloseTo(p.delta / p.se, 10);
  });
  test("a constant difference has no SE: +Infinity up, 0 at zero", () => {
    expect(pairedStats([1, 2], [2, 3]).z).toBe(Infinity);
    expect(pairedStats([1, 2], [1, 2]).z).toBe(0);
    expect(pairedStats([2, 3], [1, 2]).z).toBe(0);
  });
});

describe("the F2 verdict", () => {
  const cell = (delta: number, z: number): F2Cell => ({ deck: "d", arm: "greedy", index: 0, name: "X", meanOriginal: 15, notVanilla: false, n: 2000, delta, se: delta / z, z });
  test("only a rise at or past the bound fails", () => {
    expect(failsF2({ delta: 0.1, z: 5 }, 4.33)).toBe(true);
    expect(failsF2({ delta: 0.1, z: 4.33 }, 4.33)).toBe(true);
    expect(failsF2({ delta: 0.1, z: 4 }, 4.33)).toBe(false);
    expect(failsF2({ delta: -0.5, z: 9 }, 4.33)).toBe(false);
  });
  test("the summary recomputes the bound from the cell count, ranks by z and fails on a planted cell", () => {
    const cells = [cell(-0.3, -10), cell(0.2, 6), cell(0.01, 1)];
    const s = summariseF2(cells);
    expect(s.cells).toBe(3);
    expect(s.bound).toBeCloseTo(bonferroniBound(3), 10);
    expect(s.top.map((c) => c.z)).toEqual([6, 1, -10]);
    expect(s.failures).toHaveLength(1);
    expect(s.ok).toBe(false);
    expect(summariseF2([cell(-0.3, -10)]).ok).toBe(true);
    expect(summariseF2([]).ok).toBe(false);
  });
});

describe("the swap", () => {
  const lib = deck.library;
  test("movers are the draw spells, read off the slot logic", () => {
    expect(moverIndexes(lib, deck.commanders)).toEqual([66, 67, 68]);
  });
  test("a vanilla keeps cost and type, and has no draw, tutor or accelerant", () => {
    const v = vanillaOf(lib[66]!);
    expect(v.card).toBe(lib[66]!.card);
    expect(v.tags).toBeNull();
    expect(isVanilla(v, lib)).toBe(true);
    expect(isVanilla(lib[66]!, lib)).toBe(false);
  });
});

describe("F1 on the entry", () => {
  test.each(ARMS)("a synthetic deck with draws passes, $name, T1-T15", (arm) => {
    const r = f1Check(deck, arm, 300, 15);
    expect(r).toMatchObject({ games: 300, gameTurns: 4500, mismatches: 0 });
  });
});

describe("F2 on the entry", () => {
  test("a draw spell swapped for a vanilla lowers the mean cards available: negative delta, no failure, same seed", () => {
    const cells = f2Cells(deck, ARMS[0], 600);
    expect(cells).toHaveLength(3);
    for (const c of cells) { expect(c.delta).toBeLessThan(0); expect(c.notVanilla).toBe(false); }
    expect(summariseF2(cells).failures).toEqual([]);
  });
  test("a deck with nothing to swap has no cells", () => {
    expect(f2Cells({ ...deck, library: deck.library.filter((c) => !c.card.name.startsWith("Divination")) }, ARMS[0], 50)).toEqual([]);
  });
});
