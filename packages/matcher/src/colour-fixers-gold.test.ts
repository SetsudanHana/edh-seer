import { describe, expect, test } from "vitest";
import type { Card } from "@edh-seer/engine";
import { pAtLeast, seen } from "@edh-seer/engine";
import * as curves from "./colour-curves.js";
import { colourCurves, goldProbabilities, TURNS } from "./colour-curves.js";
import { pCanPayByTurn } from "./mulligan.js";
import { manaTags, tapFor } from "./mana-test-support.js";
import type { DeckCard } from "./types.js";

const WUBRG = ["W", "U", "B", "R", "G"];
const spell = (name: string, manaCost: string, manaValue: number): DeckCard => ({
  card: { name, manaCost, manaValue, typeLine: "Sorcery", oracleText: "", keywords: [], colors: [] } as Card, tags: null,
});
const land = (name: string, produces: string[], typeLine = "Basic Land"): DeckCard => ({
  card: { name, typeLine, oracleText: "", keywords: [], colors: [], manaValue: 0, producedMana: produces } as Card, tags: manaTags([tapFor(produces)]),
});
const rock = (name: string, produces: string[], manaValue: number): DeckCard => ({
  card: { name, typeLine: "Artifact", oracleText: "", keywords: [], colors: [], manaValue, producedMana: produces } as Card, tags: manaTags([tapFor(produces)]),
});
const fixer = (name: string, manaValue: number, covers: "basics" | "lands" | "all", colours = WUBRG, typeLine = "Enchantment"): DeckCard => ({
  card: { name, typeLine, manaCost: `{${manaValue}}`, oracleText: "", keywords: [], colors: [], manaValue } as Card,
  tags: { staticFixer: { covers, colours } } as never,
});
const fill = (n: number, deck: DeckCard[]): DeckCard[] => [...deck, ...Array.from({ length: n - deck.length }, (_, i) => spell(`filler-${i}`, "{1}", 1))];
const many = (n: number, produces: string[], base: string, typeLine = "Basic Land"): DeckCard[] => Array.from({ length: n }, (_, i) => land(`${base}-${i}`, produces, typeLine));

// 10 basic Forests (G), 4 nonbasic Islands (U), 3 green rocks that tap from turn 3, and three fixers, one of each tier.
const base = (): DeckCard[] => [...many(10, ["G"], "Forest"), ...many(4, ["U"], "Island", "Land"), ...[0, 1, 2].map((i) => rock(`Rock-${i}`, ["G"], 2))];
const tiered = (): DeckCard[] => fill(100, [...base(), fixer("Pulse", 2, "basics"), fixer("Omen", 3, "lands"), fixer("Orrery", 4, "all", WUBRG, "Artifact")]);
const out = (d: DeckCard[]) => colourCurves(d, []);
const fx = (d: DeckCard[], name: string) => out(d).fixers.find((f) => f.name === name)!;

describe("C4: static fixers", () => {
  test("a deck with no fixer returns no fixer and no conditional series", () => {
    const c = out(fill(100, base()));
    expect(c.fixers).toEqual([]);
    expect(c.conditional).toEqual([]);
  });

  test("each fixer is named with its colours, tier and the first turn it can be out", () => {
    const c = out(tiered());
    expect(c.fixers.map((f) => [f.name, f.covers, f.outTurn, f.copies])).toEqual([["Omen", "lands", 4, 1], ["Orrery", "all-mana", 5, 1], ["Pulse", "basics", 3, 1]]);
    expect(fx(tiered(), "Omen").colours).toEqual(WUBRG);
  });

  test("P(seen by t) is 0 before the fixer can be out, pAtLeast(1, copies, seen(t), L) after, and non-decreasing", () => {
    const f = fx(tiered(), "Orrery");
    expect(f.pSeen).toHaveLength(TURNS.length);
    expect(f.pSeen.slice(0, 4)).toEqual([0, 0, 0, 0]);
    for (let t = 5; t <= 15; t++) expect(f.pSeen[t - 1]).toBeCloseTo(pAtLeast(1, 1, seen(t), 100), 12);
    f.pSeen.forEach((p, i) => { if (i > 0) expect(p).toBeGreaterThanOrEqual(f.pSeen[i - 1]!); });
  });

  test("the newly reached sources by tier: basics, lands, all mana (white, which nothing in the deck makes)", () => {
    const d = tiered();
    const w = (name: string) => fx(d, name).reached.W!;
    // Pulse (basics) is out from turn 3 and reaches the 10 basic Forests; 0 before it is out.
    expect(w("Pulse").slice(0, 5)).toEqual([0, 0, 10, 10, 10]);
    // Omen (lands) is out from turn 4 and reaches every online land: 10 Forests + 4 Islands.
    expect(w("Omen").slice(0, 5)).toEqual([0, 0, 0, 14, 14]);
    // Orrery (all-mana) is out from turn 5 and reaches every other source of any mana too: the 3 rocks.
    expect(w("Orrery").slice(0, 6)).toEqual([0, 0, 0, 0, 17, 17]);
  });

  test("a colour the deck already taps for is not counted as newly reached: Forests are not newly green", () => {
    const g = fx(tiered(), "Omen").reached.G!;
    expect(g[3]).toBe(4);
  });

  test("the conditional series is S(t) plus the best tier out, capped by every source of any mana, and carries its condition", () => {
    const c = out(tiered());
    const w = c.conditional.find((x) => x.colour === "W")!;
    expect(w.condition).toBe("with Omen, Orrery, Pulse out");
    expect(w.fixers).toEqual(["Omen", "Orrery", "Pulse"]);
    expect(w.online.slice(0, 6)).toEqual([0, 0, 10, 14, 17, 17]);
  });

  test("the conditional series is at least S(t) and never above the any-mana cap, at every turn", () => {
    const c = out(tiered());
    expect(c.conditional.length).toBe(5);
    for (const cond of c.conditional) {
      const s = c.colours.find((x) => x.colour === cond.colour)!.online;
      cond.online.forEach((n, i) => { expect(n).toBeGreaterThanOrEqual(s[i]!); expect(n).toBeLessThanOrEqual(Math.max(s[i]!, c.anyManaOnline[i]!)); });
    }
  });

  test("no blended number: nothing is weighted or floored, and no verdict field exists", () => {
    const c = out(tiered());
    for (const f of c.fixers) expect(Object.keys(f).sort()).toEqual(["colours", "copies", "covers", "name", "outTurn", "pSeen", "reached"]);
    for (const k of Object.keys(curves)) expect(k).not.toMatch(/^(extra|required|met|worst|shortfall|SOURCE_CONFIDENCE|GOLD_CONFIDENCE)$/);
  });
});

describe("C5: gold costs", () => {
  const forests = () => many(14, ["G"], "Forest");
  const islands = () => many(14, ["U"], "Island");
  const swamps = () => many(8, ["B"], "Swamp");
  const goldDeck = (): DeckCard[] => fill(100, [
    ...forests(), ...islands(), ...swamps(),
    spell("Gold Two", "{G}{U}", 2), spell("Gold Two Bis", "{1}{U}{G}", 2), spell("Gold Four", "{2}{G}{U}", 4),
    spell("Tri", "{G}{U}{B}", 3), spell("Tri Late", "{4}{G}{U}{B}", 7),
    spell("Four C", "{W}{U}{B}{G}", 4), spell("Five C", "{W}{U}{B}{R}{G}", 5), spell("Hybrid", "{W/U}{G}", 2), spell("Mono", "{G}{G}", 2),
  ]);

  test("a mono-colour deck returns no table", () => {
    const c = out(fill(100, [...forests(), spell("Mono", "{G}{G}", 2), spell("Mono2", "{1}{G}", 2)]));
    expect(c.gold).toEqual([]);
    expect(c.goldNotComputed).toEqual([]);
  });

  test("groups by plain pips and due turn, ordered by due turn then name", () => {
    const g = out(goldDeck()).gold;
    expect(g.map((x) => [x.colours.join(""), x.pips.join(""), x.turn, x.cards, x.names])).toEqual([
      ["UG", "11", 2, 2, ["Gold Two", "Gold Two Bis"]],
      ["UBG", "111", 3, 1, ["Tri"]],
      ["UG", "11", 4, 1, ["Gold Four"]],
    ]);
  });

  test("four and five colours and a three-colour cost due after turn 6 are listed as not computed, with the reason and the cards", () => {
    const n = out(goldDeck()).goldNotComputed;
    expect(n.map((x) => [x.colours.join(""), x.turn, x.reason, x.names])).toEqual([
      ["WUBG", 4, "four-colour cost", ["Four C"]],
      ["WUBRG", 5, "five-colour cost", ["Five C"]],
      ["UBG", 7, "three-colour cost due after turn 6", ["Tri Late"]],
    ]);
  });

  test("every 2 to 5 colour plain-pip cost in the library is in a group or listed", () => {
    const c = out(goldDeck());
    const listed = [...c.gold, ...c.goldNotComputed].flatMap((x) => x.names).sort();
    expect(listed).toEqual(["Five C", "Four C", "Gold Four", "Gold Two", "Gold Two Bis", "Tri", "Tri Late"].sort());
  });

  test("with gold on (the default) the output is byte-identical to the call that passes the option, and carries no pending count", () => {
    const d = goldDeck();
    const plain = JSON.stringify(colourCurves(d, []));
    expect(JSON.stringify(colourCurves(d, [], { gold: true }))).toBe(plain);
    expect("goldPending" in colourCurves(d, [])).toBe(false);
  });

  test("with gold off, only the joint probabilities are skipped: the rest is equal, the not-computed list stays, and the pending count is the groups gold on would compute", () => {
    const d = goldDeck();
    const on = colourCurves(d, []), off = colourCurves(d, [], { gold: false });
    expect(off.gold).toEqual([]);
    expect(off.goldPending).toBe(on.gold.length);
    expect(off.goldPending).toBe(3);
    expect({ ...off, gold: on.gold, goldPending: undefined }).toEqual({ ...on, goldPending: undefined });
  });

  test("a hybrid-only gold card is not a group, and the assumption is carried as data", () => {
    expect(out(goldDeck()).gold.flatMap((x) => x.names)).not.toContain("Hybrid");
    expect(out(goldDeck()).goldAssumption).toMatch(/hybrid/i);
  });

  test("P(all together) is at most P(each colour alone), both probabilities", () => {
    for (const g of out(goldDeck()).gold) {
      expect(g.pJoint).toBeLessThanOrEqual(g.pEach + 1e-12);
      expect(g.pEach).toBeGreaterThan(0);
      expect(g.pJoint).toBeLessThanOrEqual(1);
    }
  });

  test("a one-colour group through the gold path equals the free-mulligan P(>= pips) of the colour curve", () => {
    const deck = fill(99, many(20, ["B"], "Swamp"));
    const swamps = new Set(deck.filter((d) => d.card.name.startsWith("Swamp")));
    const b = out(deck).colours.find((c) => c.colour === "B")!;
    for (const k of [1, 2, 3] as const) for (const t of [1, 3, 6, 10]) {
      const r = goldProbabilities([swamps], [k], t, 99);
      expect(Math.abs(r.pJoint - b.atLeast[k - 1]!.mulligan![t - 1]!)).toBeLessThan(1e-9);
      expect(Math.abs(r.pEach - r.pJoint)).toBeLessThan(1e-9);
      expect(r.pJoint).toBeCloseTo(pCanPayByTurn([79, 20], [k], t), 12);
    }
  });

  // OWNER 2026-12-05: P(each colour alone) is read on the SAME class table and keep rule as P(together), with only that colour's pips required. The one-colour call keeps a different set of hands:
  // a one-source hand of a 1-pip colour is mulliganed by it, but the joint table keeps that hand when it also holds a source of another group colour. EnhancedEvolution_C20 UG turn 3 had 7 blue sources and joint 0.616 against each 0.605.
  test("P(together) is at most P(each alone) where the one-colour call used to put it above (5 duals, 2 Islands, 21 Forests, 99 cards, turn 3)", () => {
    const duals = many(5, ["U", "G"], "Dual", "Land"), blue = new Set([...duals, ...many(2, ["U"], "Island")]), green = new Set([...duals, ...many(21, ["G"], "Forest")]);
    const oneColourEach = Math.min(pCanPayByTurn([92, 7], [1], 3), pCanPayByTurn([73, 26], [1], 3));
    const r = goldProbabilities([blue, green], [1, 1], 3, 99);
    expect(r.pJoint).toBeGreaterThan(oneColourEach);
    expect(r.pJoint).toBeLessThanOrEqual(r.pEach + 1e-12);
  });

  test("P(each alone) is the joint table with the other colours' pips at 0", () => {
    const duals = many(5, ["U", "G"], "Dual", "Land"), blue = new Set([...duals, ...many(2, ["U"], "Island")]), green = new Set([...duals, ...many(21, ["G"], "Forest")]);
    const r = goldProbabilities([blue, green], [1, 1], 3, 99);
    const table = [99 - 28, 2, 21, 5];
    expect(r.pEach).toBeCloseTo(Math.min(pCanPayByTurn(table, [1, 0], 3), pCanPayByTurn(table, [0, 1], 3)), 12);
  });

  // The colour index is easy to get wrong in a group with unequal pips: each colour alone must ask for ITS OWN pips.
  test("P(each alone) asks each colour for its own pips: unequal pips [1, 3] on unequal source sets", () => {
    const duals = many(4, ["U", "G"], "Dual", "Land");
    const blue = new Set([...duals, ...many(9, ["U"], "Island")]), green = new Set([...duals, ...many(15, ["G"], "Forest")]);
    const table = [99 - 28, 9, 15, 4];
    const right = Math.min(pCanPayByTurn(table, [1, 0], 5), pCanPayByTurn(table, [0, 3], 5));
    const swapped = Math.min(pCanPayByTurn(table, [3, 0], 5), pCanPayByTurn(table, [0, 1], 5));
    expect(Math.abs(right - swapped)).toBeGreaterThan(1e-3);
    expect(goldProbabilities([blue, green], [1, 3], 5, 99).pEach).toBeCloseTo(right, 12);
  });

  test("a library under 7 cards lists its gold cost as not computed rather than reading a hand that does not exist", () => {
    const c = out([land("Forest", ["G"]), land("Island", ["U"]), spell("Gold", "{G}{U}", 2)]);
    expect(c.gold).toEqual([]);
    expect(c.goldNotComputed.map((x) => [x.names, x.reason])).toEqual([[["Gold"], "library under 7 cards"]]);
  });
});
