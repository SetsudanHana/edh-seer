/** THE `unhandled` AND `needsOpponents` FIELDS (unit E5c task 2; spec 2.4, SYN-UNHANDLED). Cards are real: the oracle texts are quoted from the fixtures, never from memory. */
import { describe, expect, test } from "vitest";
import goldfishCards from "../../fixtures/goldfish-cards.json" with { type: "json" };
import wasteNot from "../../fixtures/e5c-waste-not.json" with { type: "json" };
import type { DeckCard } from "../../types.js";
import { censusExtraOf, censusInputOf, classifyCard, type CardCensus } from "../clause-census.js";
import { simulatePair } from "../entry.js";
import { simulateLegacy, type LegacyOptions } from "./legacy.js";
import { NO_HANDLER } from "./unhandled.js";

const pool = goldfishCards as unknown as DeckCard[];
const real = (n: string): DeckCard => { const c = pool.find((x) => x.card.name === n) ?? (wasteNot as unknown as DeckCard[]).find((x) => x.card.name === n); if (!c) throw new Error(`fixture has no ${n}`); return structuredClone(c); };
const filler = (i: number): DeckCard => ({ card: { name: `Five ${i}`, typeLine: "Sorcery", oracleText: "", keywords: [], colors: [], manaValue: 5, manaCost: "{4}{G}" } as never, tags: null });
const censusOf = (dc: DeckCard): CardCensus => classifyCard(censusInputOf(dc), censusExtraOf(dc));
const readsOf = (cards: readonly DeckCard[], reverse = false): Map<string, CardCensus> => {
  const rows = cards.filter((c) => c.tags !== null).map((c) => [c.card.name, censusOf(c)] as const);
  return new Map(reverse ? rows.reverse() : rows);
};
const deckWith = (...cards: DeckCard[]): DeckCard[] => [...Array.from({ length: 36 }, () => real("Forest")), ...cards, ...Array.from({ length: 60 - cards.length }, (_, i) => filler(i))];
const base: LegacyOptions = { answers: new Set<string>(), protection: new Set<string>(), trials: 30, turns: 6, seed: 7 } as LegacyOptions;
const json = (r: unknown): string => JSON.stringify(r, (_k, v) => (v instanceof Map ? [...v] : v instanceof Set ? [...v] : v));
const strip = <T extends object>(r: T, ...keys: string[]): string => json(Object.fromEntries(Object.entries(r).filter(([k]) => !keys.includes(k))));
const FIELDS = ["unhandled", "needsOpponents"];

describe("E5c: unhandled and needsOpponents", () => {
  test("the fixtures say what the tests assume", () => {
    expect(real("Pitiless Plunderer").card.oracleText).toContain("create a Treasure token");
    expect(real("Sol Ring").card.oracleText).toContain("Add {C}{C}");
    expect((wasteNot as unknown as DeckCard[])[0]!.card.oracleText).toBe("Whenever an opponent discards a creature card, create a 2/2 black Zombie creature token.\nWhenever an opponent discards a land card, add {B}{B}.\nWhenever an opponent discards a noncreature, nonland card, draw a card.");
  });

  test("SYN-UNHANDLED: a clause on a verb with no def is listed with its class, and every other output is the same deck with that card vanilla", () => {
    const plunderer = real("Pitiless Plunderer");
    const read = simulateLegacy(deckWith(plunderer), { ...base, clauseReads: readsOf([plunderer]) });
    expect(read.unhandled).toEqual([{ card: "Pitiless Plunderer", clause: expect.any(Number), sentence: expect.stringContaining("create a Treasure token"), sentenceCount: expect.any(Number), reason: NO_HANDLER, class: "benefit" }]);
    expect(read.needsOpponents).toEqual([]);
    const vanilla = simulateLegacy(deckWith({ ...plunderer, tags: null }), { ...base });
    expect(vanilla.unread?.cards).toContain("Pitiless Plunderer");
    expect(read.unread?.cards).not.toContain("Pitiless Plunderer");
    expect(strip(read, ...FIELDS, "unread")).toBe(strip(vanilla, ...FIELDS, "unread"));
  });

  test("the join: Sol Ring's add-mana clause is handled (no row); a census-executable clause on a verb with no def is 'engine: no handler (E5b)'", () => {
    const sol = real("Sol Ring"), plunderer = real("Pitiless Plunderer");
    expect(censusOf(plunderer).clauses.find((c) => c.rules)!.executable.now).toBe(true);
    const r = simulateLegacy(deckWith(sol, plunderer), { ...base, clauseReads: readsOf([sol, plunderer]) });
    expect(r.unhandled!.map((u) => [u.card, u.reason])).toEqual([["Pitiless Plunderer", NO_HANDLER]]);
  });

  test("one row per printed ability, not per sentence: the row holds the whole clause text and its sentence count", () => {
    const dc = real("Culling the Weak");
    const c = censusOf(dc);
    const r = simulateLegacy(deckWith(dc), { ...base, clauseReads: readsOf([dc]) });
    const rules = c.clauses.filter((x) => x.rules && !x.executable.now);
    expect(rules.length).toBeGreaterThan(0);
    expect(r.unhandled!.filter((u) => u.card === dc.card.name).length).toBe(rules.length);
    for (const u of r.unhandled!) { const cl = c.clauses.find((x) => x.id === u.clause)!; expect(u.sentence).toBe(cl.text); expect(u.sentenceCount).toBe(cl.sentences); }
  });

  test("needsOpponents: an opponent trigger with no other gap is listed there; one with another gap is unhandled (Waste Not)", () => {
    const wn = real("Waste Not");
    const c = censusOf(wn);
    const r = simulateLegacy(deckWith(wn), { ...base, clauseReads: readsOf([wn]) });
    const textOf = (id: number): string => c.clauses.find((x) => x.id === id)!.text;
    expect(r.needsOpponents!.map((u) => textOf(u.clause))).toEqual(["Whenever an opponent discards a land card, add {B}{B}."]);
    expect(r.needsOpponents![0]!.reason).toMatch(/^needs opponents: /);
    expect(r.unhandled!.map((u) => [textOf(u.clause), u.reason])).toEqual([
      ["Whenever an opponent discards a creature card, create a 2/2 black Zombie creature token.", NO_HANDLER],
      ["Whenever an opponent discards a noncreature, nonland card, draw a card.", NO_HANDLER],
    ]);
  });

  test("no clauseReads: neither field is on the result", () => {
    const r = simulateLegacy(deckWith(real("Pitiless Plunderer")), { ...base });
    expect("unhandled" in r).toBe(false);
    expect("needsOpponents" in r).toBe(false);
  });

  const fixtureDeck = (): DeckCard[] => {
    const cards = pool.filter((x) => x.tags !== null && !/\bLand\b/.test(x.card.typeLine ?? "")).slice(0, 50);
    const lands = pool.filter((x) => x.tags !== null && /\bLand\b/.test(x.card.typeLine ?? "") && x.card.name !== "Forest").slice(0, 8);
    return [...Array.from({ length: 30 }, () => real("Forest")), ...lands, ...cards.map((c) => structuredClone(c)), ...Array.from({ length: 11 }, (_, i) => filler(i))];
  };
  const cmd = (): DeckCard[] => [real("Wood Elves")];

  test("strip-equality: with clauseReads, minus the two fields, both arms are byte-equal to the run without it", () => {
    const deck = fixtureDeck();
    const o = { answers: new Set<string>(), protection: new Set<string>(), trials: 30, turns: 6 };
    const without = simulatePair(cmd(), deck, o);
    const withReads = simulatePair(cmd(), deck, { ...o, clauseReads: readsOf([...deck, ...cmd()]) });
    expect(withReads.greedy).toHaveProperty("unhandled");
    expect((withReads.greedy as { unhandled: unknown[] }).unhandled.length).toBeGreaterThan(0);
    for (const arm of ["greedy", "holdUp"] as const) expect(strip(withReads[arm], ...FIELDS)).toBe(json(without[arm]));
    expect(json((withReads.greedy as { unhandled: unknown }).unhandled)).toBe(json((withReads.holdUp as { unhandled: unknown }).unhandled));
  });

  test("determinism: two runs, and a shuffled clauseReads insertion order, give identical bytes", () => {
    const deck = fixtureDeck();
    const o = { answers: new Set<string>(), protection: new Set<string>(), trials: 20, turns: 5 };
    const a = simulatePair(cmd(), deck, { ...o, clauseReads: readsOf([...deck, ...cmd()]) });
    const b = simulatePair(cmd(), deck, { ...o, clauseReads: readsOf([...deck, ...cmd()]) });
    const c = simulatePair(cmd(), deck, { ...o, clauseReads: readsOf([...deck, ...cmd()], true) });
    expect(json(b)).toBe(json(a));
    expect(json(c)).toBe(json(a));
    const rows = (a.greedy as { unhandled: { card: string; clause: number }[] }).unhandled;
    const sorted = [...rows].sort((x, y) => (x.card < y.card ? -1 : x.card > y.card ? 1 : x.clause - y.clause));
    expect(rows).toEqual(sorted);
  });
});
