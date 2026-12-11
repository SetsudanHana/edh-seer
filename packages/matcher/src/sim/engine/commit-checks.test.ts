import { describe, expect, test } from "vitest";
import goldfishCards from "../../fixtures/goldfish-cards.json" with { type: "json" };
import { withTap } from "../../mana-test-support.js";
import type { DeckCard } from "../../types.js";
import { answerNames } from "../held-answers.js";
import { rng } from "../pay-fuzz-gen.js";
import { simulateLegacy, type CommitGame, type E2Game, type LegacyOptions } from "./legacy.js";

/** E4b task 7: THE STRICTER COMMIT COUNTER (`LegacyOptions.commitChecks`, `commit.ts`): every payment CHECK the game asks is also asked of committed taps in cast order, not only the payments it made (`commitCounter`, E2). A shadow: it decides nothing. */
const card = (name: string, typeLine: string, manaValue: number, manaCost?: string, producedMana?: string[]): DeckCard => ({
  card: { name, typeLine, oracleText: "", keywords: [], colors: [], manaValue, ...(manaCost ? { manaCost } : {}), ...(producedMana ? { producedMana } : {}) } as never,
  tags: null,
});
const sim = (deck: DeckCard[], o: Partial<LegacyOptions>) => simulateLegacy(deck, { taps: "hindsight", ...answerNames(deck), ...o } as LegacyOptions);
const runCc = (deck: DeckCard[], o: Partial<LegacyOptions> = {}): { cc: CommitGame[]; e2: E2Game[] } => {
  const cc: CommitGame[] = [], e2: E2Game[] = [];
  sim(deck, { trials: 300, turns: 2, seed: 4, mulligan: false, e2Trace: (g) => e2.push(g), commitCounter: true, commitChecks: true, commitTrace: (g) => cc.push(g), ...o });
  return { cc, e2 };
};
// The dual-land case of the E2 counter (commit-counter.test.ts): two duals sharing {G}, two {1} spells and two {U} spells.
const duals = (): DeckCard[] => [withTap(card("Dual GU", "Land", 0), ["G", "U"]), withTap(card("Dual GW", "Land", 0), ["G", "W"])];
const spells = (): DeckCard[] => [card("One A", "Sorcery", 1, "{1}"), card("One B", "Sorcery", 1, "{1}"), card("Blue A", "Sorcery", 1, "{U}"), card("Blue B", "Sorcery", 1, "{U}")];

describe("the stricter commit counter", () => {
  test("E2's dual-land case is flagged, in some games and not in all", () => {
    const { cc } = runCc([...duals(), ...spells()]);
    expect(cc).toHaveLength(300);
    const n = cc.filter((g) => g.flagged).length;
    expect(n).toBeGreaterThan(20);
    expect(n).toBeLessThan(250);
    expect(cc.every((g) => g.checks > 0 && g.reverse === 0)).toBe(true);
  });
  test("on the synthetic dual-land case: a game flagged by a check with no refused payment exists, and every game E2's counter refused is flagged", () => {
    // NARROWED TO THIS CASE. On real decks E2's counter is NOT a subset of this one (Tramplesaurus Rex holdUp2: 31 of 300 E2-refused games are not flagged here; unify-all-the-universes greedy: 68 of 400): E2's shadow colours units greedily (a W/R land tapped for {R} before {W}), and on hold-up arms it counts the hold-up on the board before the cast permanents enter.
    // Here, two duals and single-pip sorceries, neither effect exists, so E2's refusals are all real and the check-only flags are the point.
    const { cc, e2 } = runCc([...duals(), ...spells()]);
    const byTrial = new Map(e2.map((g) => [g.trial, g]));
    const checkOnly = cc.filter((g) => g.flagged && byTrial.get(g.trial)!.commitRefused === 0);
    expect(checkOnly.length, "games flagged by a check that led to no refused payment").toBeGreaterThan(0);
    expect(e2.filter((g) => g.commitRefused > 0).every((g) => cc[g.trial]!.flagged)).toBe(true);
  });
  test("a deck with one land type and single-colour spells has no differing check", () => {
    const forests = [withTap(card("Forest A", "Land", 0), ["G"]), withTap(card("Forest B", "Land", 0), ["G"])];
    const { cc } = runCc([...forests, card("G1", "Sorcery", 1, "{G}"), card("G2", "Sorcery", 1, "{1}"), card("G3", "Sorcery", 1, "{G}"), card("G4", "Sorcery", 1, "{1}")]);
    expect(cc.every((g) => g.differing === 0 && g.reverse === 0 && g.checks > 0)).toBe(true);
  });
  test("the hold-up is kept when a source is chosen: Forests tapped, the Ring kept up (no differing check)", () => {
    const ring = structuredClone((goldfishCards as unknown as DeckCard[]).find((c) => c.card.name === "Sol Ring")!);
    const forest = (i: number): DeckCard => card(`Forest ${i}`, "Basic Land \u2014 Forest", 0, undefined, ["G"]);
    const deck = [...Array.from({ length: 3 }, (_, i) => forest(i)), ring, card("GOne", "Sorcery", 2, "{1}{G}"), ...Array.from({ length: 94 }, (_, i) => card(`Blank ${i}`, "Sorcery", 16, "{16}"))];
    const cc: CommitGame[] = [];
    simulateLegacy(deck, { taps: "hindsight", ...answerNames(deck), trials: 1, turns: 4, seed: 1, mulligan: false, holdUp: 2, commitChecks: true, commitTrace: (g) => cc.push(g), streamsFor: () => ({ game: () => 0.999999, policy: () => 0.5, opponent: () => 0.5 }) } as LegacyOptions);
    expect(cc).toHaveLength(1);
    expect(cc[0]!.checks).toBeGreaterThan(0);
    expect(cc[0]!.differing).toBe(0);
    expect(cc[0]!.reverse).toBe(0);
  });
  test("it decides nothing: the result is the same with the counter on and off", () => {
    const deck = [...duals(), ...spells()];
    const digest = (o: Partial<LegacyOptions>) => JSON.stringify(sim(deck, { trials: 300, turns: 3, seed: 4, mulligan: false, holdUp: 1, cardsAvailable: "perGame", doNothing: "perGame", heldManaUp: "perGame", landsInHand: "perGame", ...o }), (_k, v) => (v instanceof Map ? [...v] : v instanceof Set ? [...v] : v));
    expect(digest({ commitChecks: true, commitTrace: () => {} })).toBe(digest({}));
  });
  test("commitReverse is 0 on a fuzz of small decks (committed taps never pay what hindsight refuses)", () => {
    const r = rng(0xc0de);
    const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
    const colours = ["W", "U", "B", "R", "G"] as const;
    let checks = 0, flagged = 0, games = 0;
    const sol = structuredClone((goldfishCards as unknown as DeckCard[]).find((c) => c.card.name === "Sol Ring")!);
    for (let d = 0; d < 40; d++) {
      const deck: DeckCard[] = [];
      const nl = 5 + Math.floor(r() * 4);
      for (let i = 0; i < nl; i++) { const n = 1 + (r() < 0.5 ? 1 : 0); const cs = new Set<string>(); while (cs.size < n) cs.add(pick(colours)); deck.push(withTap(card(`Land ${d}-${i}`, "Land", 0), [...cs])); }
      if (r() < 0.5) deck.push(structuredClone(sol));
      const ns = 6 + Math.floor(r() * 5);
      for (let i = 0; i < ns; i++) {
        const mv = 1 + Math.floor(r() * 3);
        const pips = Array.from({ length: mv }, () => (r() < 0.55 ? `{${pick(colours)}}` : r() < 0.2 ? `{${pick(colours)}/${pick(colours)}}` : "{1}")).join("");
        deck.push(card(`Spell ${d}-${i}`, "Sorcery", mv, pips));
      }
      const cc: CommitGame[] = [];
      sim(deck, { trials: 60, turns: 5, seed: d + 1, mulligan: false, holdUp: d % 3 === 0 ? 1 : 0, commitChecks: true, commitTrace: (g) => cc.push(g) } as Partial<LegacyOptions>);
      for (const g of cc) { checks += g.checks; games++; if (g.flagged) flagged++; expect(g.reverse, `deck ${d} game ${g.trial}`).toBe(0); }
    }
    expect(checks).toBeGreaterThan(games);
    expect(flagged, "the fuzz reaches flagged games").toBeGreaterThan(0);
    expect(flagged, "and unflagged ones").toBeLessThan(games);
  }, 120_000);
});
