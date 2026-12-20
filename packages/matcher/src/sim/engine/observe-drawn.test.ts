/** `LegacyTurnView.drawn` (E5b T6, the exposure count) IS THE ENGINE'S OWN SET OF NAMES THAT HAVE REACHED THE HAND THIS GAME: the kept opening hand and every `take` (a draw, a tutor, a fetch spell's land). The exposure instrument reads it at each turn's `observe`, so it is pinned here against the hands `observe` itself sees.
 *  Real rows: Nature's Lore, Kodama's Reach, Sol Ring, Llanowar Elves and basics from the goldfish fixture, Demonic Tutor and Thoughtcast from the draw fixture (a tutor and a draw, so the tutor's take path is covered). */
import { describe, expect, test } from "vitest";
import goldfishCards from "../../fixtures/goldfish-cards.json" with { type: "json" };
import drawCards from "../../fixtures/board-draw-cards.json" with { type: "json" };
import type { DeckCard } from "../../types.js";
import { answerNames } from "../held-answers.js";
import { simulateLegacy, type LegacyOptions } from "./legacy.js";

const real = (n: string): DeckCard => { const c = (goldfishCards as unknown as DeckCard[]).find((x) => x.card.name === n); if (!c) throw new Error(`fixture has no ${n}`); return structuredClone(c); };
const filler = (name: string, manaValue: number): DeckCard => ({ card: { name, typeLine: "Sorcery", oracleText: "", keywords: [], colors: [], manaValue, manaCost: `{${manaValue - 1}}{G}` } as never, tags: null });
const many = (n: number, f: (i: number) => DeckCard): DeckCard[] => Array.from({ length: n }, (_, i) => f(i));
const deck = (): DeckCard[] => [...["Sol Ring", "Llanowar Elves", "Nature's Lore", "Kodama's Reach"].map(real), ...(drawCards as unknown as DeckCard[]).map((c) => structuredClone(c)),
  ...many(14, () => real("Forest")), ...many(5, () => real("Island")), ...many(6, () => real("Swamp")), ...many(30, (i) => filler(`Spell ${i}`, 2 + (i % 5)))];

describe("observe's `drawn`", () => {
  test("at every observe it holds every name the hands of the game have shown so far, and it starts afresh each game", () => {
    const d = deck();
    const trials = 60, turns = 7;
    const seen: { turn: number; hand: string[]; drawn: Set<string> }[][] = [];
    simulateLegacy(d, { ...answerNames(d), trials, turns, seed: 3, holdUp: 0, cardsAvailable: "perGame",
      observe: (g: { trial: number; turn: number; hand: readonly { name: string }[]; drawn: ReadonlySet<string> }) => { (seen[g.trial] ??= []).push({ turn: g.turn, hand: g.hand.map((x) => x.name), drawn: new Set(g.drawn) }); } } as LegacyOptions);
    expect(seen.length).toBe(trials);
    let grew = 0;
    for (let t = 0; t < trials; t++) {
      const union = new Set<string>();
      expect(seen[t]!.map((x) => x.turn)).toEqual(Array.from({ length: turns }, (_, i) => i + 1));
      for (const o of seen[t]!) {
        for (const n of o.hand) union.add(n);
        for (const n of union) expect(o.drawn.has(n), `trial ${t} turn ${o.turn}: ${n} was in a hand and not in drawn`).toBe(true);
      }
      // THE RESET: a filler spell is never cast before the turn's observe, so any filler name in the first observe's `drawn` is in that game's turn-1 hand; a name left over from the game before would break it (fillers drawn in a later turn of game t - 1 are not in game t's hand).
      const first = seen[t]![0]!;
      for (const n of first.drawn) if (n.startsWith("Spell ")) expect(first.hand.includes(n), `trial ${t}: ${n} is in drawn at turn 1 and not in its hand`).toBe(true);
      if (seen[t]![turns - 1]!.drawn.size > seen[t]![0]!.drawn.size) grew++;
    }
    expect(grew).toBeGreaterThan(0);
  });
});
