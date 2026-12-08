import { describe, expect, test } from "vitest";
import type { DeckCard } from "../../types.js";
import { fetchTags } from "../../mana-test-support.js";
import { answerNames } from "../held-answers.js";
import { gameStreams, mix, STREAM, simulateLegacy, type LegacyOptions } from "./legacy.js";

/** E1b (#1999; spec section 4 row E1b, section 5 "Random-stream discipline"): per-game streams `rng(mix(seed, game, streamId))`, so the two arms of a pair hold the same opening hand and library in every game. */

const card = (name: string, typeLine: string, manaValue: number, manaCost?: string, extra: Partial<DeckCard> = {}, oracleText = ""): DeckCard => ({
  card: { name, typeLine, oracleText, keywords: [], colors: [], manaValue, ...(manaCost ? { manaCost } : {}), ...(typeLine.startsWith("Basic Land") ? { producedMana: ["G"] } : {}) } as never,
  tags: null,
  ...extra,
});
const fetchSpell = (i: number): DeckCard => ({ ...card(`Fetch ${i}`, "Sorcery", 2, "{1}{G}", { tags: fetchTags({ reach: ["G"], tapped: false } as never) }), card: { name: `Fetch ${i}`, typeLine: "Sorcery", oracleText: "Search your library for a basic land card, put it onto the battlefield, then shuffle.", keywords: [], colors: [], manaValue: 2, manaCost: "{1}{G}" } as never });
/** Unique names throughout, so the opening hand and the library read as a sequence of distinct cards. */
const FETCH_DECK: DeckCard[] = [
  ...Array.from({ length: 36 }, (_, i) => card(`Forest ${i}`, "Basic Land — Forest", 0)),
  ...Array.from({ length: 6 }, (_, i) => fetchSpell(i)),
  ...Array.from({ length: 30 }, (_, i) => card(`Spell ${i}`, "Sorcery", 1 + (i % 4), `{${1 + (i % 4)}}`)),
];

interface Open { hand: string; library: string }
const opens = (deck: DeckCard[], o: Partial<LegacyOptions>): Open[] => {
  const out: Open[] = [];
  simulateLegacy(deck, { ...answerNames(deck), trials: 300, turns: 4, seed: 20261207, observeOpen: (g) => { out[g.trial] = { hand: g.hand.join("|"), library: g.library.join("|") }; }, ...o } as LegacyOptions);
  return out;
};

describe("both arms hold the same opening hand and library in every game", () => {
  test("a deck with fetch spells: greedy against hold-up 2", () => {
    const a = opens(FETCH_DECK, { holdUp: 0 }), b = opens(FETCH_DECK, { holdUp: 2 });
    expect(a.length).toBe(300);
    expect(b).toEqual(a);
  });
  test("with mulligans off as well", () => {
    expect(opens(FETCH_DECK, { holdUp: 2, mulligan: false })).toEqual(opens(FETCH_DECK, { holdUp: 0, mulligan: false }));
  });
  test("the games differ from one another (the equality is not a constant)", () => {
    const a = opens(FETCH_DECK, { holdUp: 0 });
    expect(new Set(a.map((o) => o.hand)).size).toBeGreaterThan(250);
  });
});

describe("the streams", () => {
  const draw = (r: () => number, n: number): number[] => Array.from({ length: n }, () => r());
  test("F18: drawing from the opponent stream leaves the game and policy streams of that game unchanged", () => {
    const s0 = gameStreams(77, 5);
    const g0 = draw(s0.game, 40), p0 = draw(s0.policy, 40);
    const s1 = gameStreams(77, 5);
    draw(s1.opponent, 1000);
    expect(draw(s1.game, 40)).toEqual(g0);
    expect(draw(s1.policy, 40)).toEqual(p0);
    const s2 = gameStreams(77, 5);
    draw(s2.game, 13); draw(s2.opponent, 3);
    expect(draw(s2.policy, 40)).toEqual(p0);
  });
  test("the three streams of one game differ", () => {
    const s = gameStreams(1, 0);
    const a = draw(s.game, 8), b = draw(s.policy, 8), c = draw(s.opponent, 8);
    expect(new Set([a.join(), b.join(), c.join()]).size).toBe(3);
  });
  test("mix is deterministic, an unsigned 32-bit integer, and has no collision across a small grid", () => {
    expect(mix(1, 2, STREAM.GAME)).toBe(mix(1, 2, STREAM.GAME));
    const seen = new Set<number>();
    let n = 0;
    for (const seed of [0, 1, 2, 20261207, 4294967295]) for (let g = 0; g < 400; g++) for (const id of [STREAM.GAME, STREAM.POLICY, STREAM.OPPONENT]) {
      const h = mix(seed, g, id);
      expect(Number.isInteger(h) && h >= 0 && h <= 0xffffffff).toBe(true);
      seen.add(h); n++;
    }
    expect(seen.size).toBe(n);
    expect(mix(1, 2, STREAM.OPPONENT, 3, 4, 5)).not.toBe(mix(1, 2, STREAM.OPPONENT, 3, 4, 6));
    expect(mix(1, 2, 3)).not.toBe(mix(2, 1, 3));
  });
});

describe("byte identity", () => {
  test("two runs give the same bytes, per-game counters on", () => {
    const run = (): string => JSON.stringify(simulateLegacy(FETCH_DECK, { ...answerNames(FETCH_DECK), trials: 200, turns: 8, seed: 5, holdUp: 2, cardsAvailable: "perGame", doNothing: "perGame", heldManaUp: "perGame", landsInHand: "perGame", neverCastable: "perGame" } as LegacyOptions), (_k, v) => (v instanceof Map ? [...v] : v));
    expect(run()).toBe(run());
  });
});
