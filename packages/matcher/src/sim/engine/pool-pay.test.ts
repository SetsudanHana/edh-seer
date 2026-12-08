import { describe, expect, test } from "vitest";
import goldfishCards from "../../fixtures/goldfish-cards.json" with { type: "json" };
import type { DeckCard } from "../../types.js";
import { answerNames } from "../held-answers.js";
import { simulateLegacy, type LegacyOptions } from "./legacy.js";

/** E2 (sim event-engine unit, #2001; owner ruling 2026-12-07, "follow rule 106.4, drop the exact ledger"): the fork pays by CR 106.4's mana pool by default, and `pay: "ledger"` is the pre-E2 whole-source-to-one-payment check. */
const card = (name: string, typeLine: string, manaValue: number, manaCost?: string): DeckCard => ({
  card: { name, typeLine, oracleText: "", keywords: [], colors: [], manaValue, ...(manaCost ? { manaCost } : {}), ...(typeLine.startsWith("Basic Land") ? { producedMana: ["G"] } : {}) } as never,
  tags: null,
});
const real = (name: string): DeckCard => {
  const hit = (goldfishCards as unknown as DeckCard[]).find((c) => c.card.name === name);
  expect(hit, `fixture for ${name}`).toBeDefined();
  return structuredClone(hit!);
};
const sim = (deck: DeckCard[], o: Partial<LegacyOptions>) => simulateLegacy(deck, { ...answerNames(deck), ...o } as LegacyOptions);

describe("SYN-POOL (spec 6.4): 36 Forest, Sol Ring, 62 Vanilla 1, mulligan off", () => {
  const ring = real("Sol Ring");
  const deck = [...Array.from({ length: 36 }, (_, i) => card(`Forest ${i}`, "Basic Land — Forest", 0)), ring, ...Array.from({ length: 62 }, (_, i) => card(`Vanilla 1 ${i}`, "Sorcery", 1, "{1}"))];
  /** For each game whose opening hand holds Sol Ring, a Forest and at least two Vanilla 1: the Vanilla 1 it cast on turn 1 and whether the Ring was cast. Every card has its own name, so a card in the hand the observer saw on turn 1 and not on turn 2 left on turn 1 (the turn-2 land drop comes before the observer, the turn-2 casts after it, and Forests are told apart from Vanilla 1 by name). */
  const turnOne = (pay?: "pool" | "ledger"): { games: number; vanilla: number[]; ringCast: boolean[] } => {
    const open = new Map<number, string[]>();
    const seen = new Map<string, string[]>();
    sim(deck, {
      trials: 600, turns: 2, seed: 11, mulligan: false, ...(pay ? { pay } : {}),
      observeOpen: (g) => { open.set(g.trial, [...g.hand]); },
      observe: (v) => { seen.set(`${v.trial}:${v.turn}`, v.hand.map((c) => c.name)); },
    });
    const out = { games: 0, vanilla: [] as number[], ringCast: [] as boolean[] };
    for (const [trial, hand] of open) {
      const v1 = hand.filter((n) => n.startsWith("Vanilla 1")).length;
      if (!hand.includes("Sol Ring") || !hand.some((n) => n.startsWith("Forest")) || v1 < 2) continue;
      // The observer sees the turn after its land and accelerants, so a cast Ring is already gone from the hand it sees on turn 1.
      const t1 = seen.get(`${trial}:1`)!, t2 = new Set(seen.get(`${trial}:2`)!);
      out.games++;
      out.vanilla.push(t1.filter((n) => n.startsWith("Vanilla 1") && !t2.has(n)).length);
      out.ringCast.push(!t1.includes("Sol Ring"));
    }
    return out;
  };
  test("the card is the real Sol Ring: `{T}: Add {C}{C}.`", () => {
    expect(ring.card.oracleText).toBe("{T}: Add {C}{C}.");
  });
  test("under the pool, turn 1 casts Sol Ring and then TWO Vanilla 1 in every such game (Forest pays the Ring, its two {C} the two spells; 106.4)", () => {
    const r = turnOne("pool");
    expect(r.games, "the fixture has games whose opening hand holds Sol Ring, a Forest and two Vanilla 1").toBeGreaterThan(5);
    expect(r.ringCast.every(Boolean)).toBe(true);
    expect(r.vanilla).toEqual(Array(r.games).fill(2));
  });
  test("under the ledger the same games cast the Ring and exactly ONE Vanilla 1 (the Ring's whole output goes to one payment)", () => {
    const r = turnOne("ledger");
    expect(r.games).toBeGreaterThan(5);
    expect(r.ringCast.every(Boolean)).toBe(true);
    expect(r.vanilla).toEqual(Array(r.games).fill(1));
  });
  test("with no `pay` the fork pays by the pool (the entry therefore does)", () => {
    const r = turnOne();
    expect(r.games).toBeGreaterThan(5);
    expect(r.vanilla).toEqual(Array(r.games).fill(2));
  });
});
