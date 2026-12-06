import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import type { DeckCard } from "@edh-seer/matcher/types";
import { classifyAccelerant } from "@edh-seer/matcher/goldfish";
import { inertAccelerants, spreadCell, summariseSpread, type DeckInputs, type SpreadCell } from "./sim-mana-spread-core.js";

const card = (name: string, typeLine: string, manaValue: number, oracleText = "", manaCost?: string): DeckCard => ({
  card: { name, typeLine, oracleText, keywords: [], colors: [], manaValue, ...(manaCost ? { manaCost } : {}), ...(typeLine.startsWith("Basic Land") ? { producedMana: ["G"] } : {}) } as never, tags: null,
});
const many = (n: number, f: (i: number) => DeckCard): DeckCard[] => Array.from({ length: n }, (_, i) => f(i));
const cell = (deck: string, greedy: number, holdUp2: number, inert: number): SpreadCell => ({ deck, trials: 100, accelerants: 1, greedy, holdUp2, inert });

describe("summariseSpread", () => {
  test("max spread, median ramp signal and the shares, from known cells", () => {
    const s = summariseSpread("t", [cell("a", 0.5, 0.3, 0.1), cell("b", 0.6, 0.55, 0.2), cell("c", 0.2, 0.2, 0.2)]);
    expect(s.maxSpreadPp).toBeCloseTo(20); expect(s.worstDeck).toBe("a");
    // ramp signals 40, 40, 0: median 40
    expect(s.medianRampPp).toBeCloseTo(40);
    expect(s.worstOverMedianRamp).toBeCloseTo(0.5);
    // spreads 20, 5, 0 against own ramp 40, 40, 0: only c (0 >= 0)
    expect(s.spreadAtLeastOwnRamp).toBeCloseTo(1 / 3);
    expect(s.spreadAtLeastMedianRamp).toBe(0);
    expect(s.spreadAtLeastHalfMedianRamp).toBeCloseTo(1 / 3);
    expect(s.lines[0]).toContain("3 decks");
  });
  test("an empty set does not divide by zero", () => {
    expect(summariseSpread("t", []).maxSpreadPp).toBe(0);
  });
});

describe("inertAccelerants and spreadCell on a small deck", () => {
  // Sol Ring as production derived it, renamed per copy (the fixture the matcher's own tests read).
  const solRing = (JSON.parse(readFileSync(fileURLToPath(new URL("../../matcher/src/fixtures/goldfish-cards.json", import.meta.url)), "utf8")) as DeckCard[]).find((c) => c.card.name === "Sol Ring")!;
  const rock = (i: number): DeckCard => ({ ...structuredClone(solRing), card: { ...structuredClone(solRing.card), name: `Rock ${i}` } });
  const deck: DeckInputs = { id: "syn", commanders: [], library: [...many(36, (i) => card(`Forest ${i}`, "Basic Land — Forest", 0)), ...many(10, rock), ...many(53, (i) => card(`Spell ${i}`, "Sorcery", 4, "", "{4}"))] };
  test("only an accelerant loses its text and tags; the names are kept so the seed is shared", () => {
    const { library, accelerants } = inertAccelerants(deck);
    const gate = deck.library;
    const was = deck.library.map((dc) => classifyAccelerant(dc, gate, false, true) !== null);
    expect(accelerants).toBe(was.filter(Boolean).length);
    library.forEach((dc, i) => {
      expect(dc.card.name).toBe(deck.library[i]!.card.name);
      if (was[i]) { expect(dc.card.oracleText).toBe(""); expect(dc.tags).toBeNull(); } else expect(dc).toBe(deck.library[i]);
    });
  });
  test("a deck with real accelerants: all ten are made inert, and ramp is worth something at 6 mana on turn 6", () => {
    expect(inertAccelerants(deck).accelerants).toBe(10);
    const c = spreadCell(deck, 600);
    expect(c.accelerants).toBe(10);
    expect(c.greedy).toBeGreaterThan(c.inert);
    expect(c.trials).toBe(600);
  });
});
