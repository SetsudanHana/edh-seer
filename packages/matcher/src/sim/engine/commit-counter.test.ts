import { describe, expect, test } from "vitest";
import goldfishCards from "../../fixtures/goldfish-cards.json" with { type: "json" };
import { withTap } from "../../mana-test-support.js";
import type { DeckCard } from "../../types.js";
import { answerNames } from "../held-answers.js";
import { simulateLegacy, type E2Game, type LegacyOptions } from "./legacy.js";

/** E2 task 3, B: the COMMIT COUNTER (`LegacyOptions.commitCounter`; spec 2.7 "Today is different (A3b)"): per game, the payments today's hindsight re-asking allows that committed taps in cast order would refuse. A shadow: it decides nothing. */
const card = (name: string, typeLine: string, manaValue: number, manaCost?: string, producedMana?: string[]): DeckCard => ({
  card: { name, typeLine, oracleText: "", keywords: [], colors: [], manaValue, ...(manaCost ? { manaCost } : {}), ...(producedMana ? { producedMana } : {}) } as never,
  tags: null,
});
const sim = (deck: DeckCard[], o: Partial<LegacyOptions>) => simulateLegacy(deck, { taps: "hindsight", ...answerNames(deck), ...o } as LegacyOptions);
const run = (deck: DeckCard[], o: Partial<LegacyOptions> = {}): E2Game[] => {
  const out: E2Game[] = [];
  sim(deck, { trials: 300, turns: 2, seed: 4, mulligan: false, e2Trace: (g) => out.push(g), commitCounter: true, ...o });
  return out;
};
// A dual land taps for {G} or {U}; the other for {G} or {W}. Two {1} spells and two {U} spells: on turn 2 both lands are out. Hindsight pays {1} with the {G}/{W} land and {U} with the {G}/{U} one; committed taps that pay {1} first tap whichever of the two (equally flexible) comes first on the board, and when that is the {G}/{U} land the {U} is refused.
const duals = (): DeckCard[] => [withTap(card("Dual GU", "Land", 0), ["G", "U"]), withTap(card("Dual GW", "Land", 0), ["G", "W"])];
const spells = (): DeckCard[] => [card("One A", "Sorcery", 1, "{1}"), card("One B", "Sorcery", 1, "{1}"), card("Blue A", "Sorcery", 1, "{U}"), card("Blue B", "Sorcery", 1, "{U}")];

describe("the commit counter", () => {
  test("a dual land tapped for the wrong colour first: hindsight casts the {U} spell, committed taps refuse it, in some games and not in all", () => {
    const g = run([...duals(), ...spells()]);
    const n = g.filter((x) => x.commitRefused > 0).length;
    expect(n, "some game has a payment committed taps refuse").toBeGreaterThan(20);
    expect(n, "not every game: the other land order, or the other spell order, pays").toBeLessThan(250);
  });
  test("the counted payment was made: with no payment to refuse the count is 0 (one land type, single-colour spells)", () => {
    const forests = [withTap(card("Forest A", "Land", 0), ["G"]), withTap(card("Forest B", "Land", 0), ["G"])];
    expect(run([...forests, card("G1", "Sorcery", 1, "{G}"), card("G2", "Sorcery", 1, "{1}"), card("G3", "Sorcery", 1, "{G}"), card("G4", "Sorcery", 1, "{1}")]).every((x) => x.commitRefused === 0)).toBe(true);
  });
  test("it decides nothing: the game is the same with the counter on and off, and off computes nothing (commitRefused 0)", () => {
    const deck = [...duals(), ...spells()];
    const base = (o: Partial<LegacyOptions>) => JSON.stringify(sim(deck, { trials: 300, turns: 2, seed: 4, mulligan: false, ...o }).plainCast);
    expect(base({ e2Trace: () => {}, commitCounter: true })).toBe(base({}));
    expect(run(deck, { commitCounter: false }).every((x) => x.commitRefused === 0)).toBe(true);
  });
  test("the hold-up is kept when a source is chosen: 3 Forests, Sol Ring, a {1}{G} sorcery and a hold-up of 2 on turn 3 is paid by tapping the Forests and keeping the Ring up (0 refusals)", () => {
    const ring = structuredClone((goldfishCards as unknown as DeckCard[]).find((c) => c.card.name === "Sol Ring")!);
    const forest = (i: number): DeckCard => card(`Forest ${i}`, "Basic Land \u2014 Forest", 0, undefined, ["G"]);
    const deck = [...Array.from({ length: 3 }, (_, i) => forest(i)), ring, card("GOne", "Sorcery", 2, "{1}{G}"), ...Array.from({ length: 94 }, (_, i) => card(`Blank ${i}`, "Sorcery", 16, "{16}"))];
    const out: E2Game[] = [];
    // The game stream is pinned high, so the hand is the same every time: the deck's first seven cards in the order that leaves the Ring and the sorcery for turn 3 (the reviewer's probe).
    simulateLegacy(deck, { taps: "hindsight", ...answerNames(deck), trials: 1, turns: 4, seed: 1, mulligan: false, holdUp: 2, e2Trace: (g) => out.push(g), commitCounter: true, streamsFor: () => ({ game: () => 0.999999, policy: () => 0.5, opponent: () => 0.5 }) } as LegacyOptions);
    expect(out).toHaveLength(1);
    expect(out[0]!.commitRefused).toBe(0);
  });
});
