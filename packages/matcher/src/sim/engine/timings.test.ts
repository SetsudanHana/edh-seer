import { describe, expect, test } from "vitest";
import goldfishCards from "../../fixtures/goldfish-cards.json" with { type: "json" };
import type { DeckCard } from "../../types.js";
import { answerNames } from "../held-answers.js";
import { simulateLegacy, type LegacyOptions } from "./legacy.js";

/** E4b task 11, the literal timings (owner ruling 2026-12-11, "Fix them inside E4b"): a static fixer and a tap bonus apply from the turn they enter (CR 604.2, 611.3a; 605.1b), not from the next turn; a landfall trigger counts the lands that enter after it did (CR 603.2). */
const real = (n: string): DeckCard => { const c = (goldfishCards as unknown as DeckCard[]).find((x) => x.card.name === n); if (!c) throw new Error(`fixture has no ${n}`); return structuredClone(c); };
const spell = (name: string, cost: string, mv: number): DeckCard => ({ card: { name, typeLine: "Sorcery", oracleText: "", keywords: [], colors: [], manaValue: mv, manaCost: cost } as never, tags: null });
const forests = (n: number): DeckCard[] => Array.from({ length: n }, () => real("Forest"));
// The shuffle is the identity (every game draw is 0.999999), so the deck lists the opening hand (its first seven cards) and then the draws in order: a turn's draw is the next card, turn 1's included.
const inOrder = { game: () => 0.999999, policy: () => 0.5, opponent: () => 0.5 };
const play = (deck: DeckCard[], turns: number): ReturnType<typeof simulateLegacy> =>
  simulateLegacy(deck, { ...answerNames(deck), trials: 1, turns, seed: 3, mulligan: false, holdUp: 0, streamsFor: () => inOrder } as LegacyOptions);
const junk = (n: number): DeckCard[] => Array.from({ length: n }, (_, i) => spell(`Junk ${i}`, "{15}", 15));
describe("literal timings", () => {
  test("a static fixer applies the turn it is cast: four Forests, Chromatic Lantern drawn on turn 4 and cast, and the {U}{U} spell in hand is cast the same turn (a Forest made {G} only until the next turn)", () => {
    // Hand: five Forests and two {U}{U} spells; draws (one on every turn, the first too): three Forests, then the Lantern on turn 4.
    const deck = [...forests(5), spell("Blue 0", "{U}{U}", 2), spell("Blue 1", "{U}{U}", 2), ...forests(3), real("Chromatic Lantern"), ...junk(10)];
    const r = play(deck, 4);
    expect(r.plainCast![3]!.reduce((n, g, k) => (k >= 1 ? n + g : n), 0)).toBe(1);
  });
  test("a tap bonus applies the turn it enters: Nissa, Who Shakes the World cast on turn 5 with five Forests, which then tap for {G}{G} each the same turn (the board makes ten mana, not five)", () => {
    const deck = [...forests(5), real("Nissa, Who Shakes the World"), ...junk(1), ...junk(10)];
    const r = play(deck, 5);
    expect(r.manaAt[4]![0]).toBe(10);
  });
  test("a land fixer that entered tapped fixes the turn it entered: a static ability applies whether or not its permanent is tapped (CR 604.2): Forest, then a tapped Swamp-maker, and the {B} spell in hand is cast on turn 2", () => {
    const tappedUrborg: DeckCard = { ...real("Forest"), card: { ...real("Forest").card, name: "Tapped Urborg", oracleText: "This land enters tapped.\n{T}: Add {B}.\nEach land is a Swamp in addition to its other land types." }, tags: { ...real("Forest").tags, staticFixer: { colours: ["B"], covers: "lands" } } as never };
    const deck = [real("Forest"), tappedUrborg, spell("Black 0", "{B}", 1), ...junk(4), ...junk(10)];
    const r = play(deck, 2);
    expect(r.plainCast![1]!.reduce((n, g, k) => (k >= 1 ? n + g : n), 0)).toBe(1);
  });
});
