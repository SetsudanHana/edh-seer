import { describe, expect, test } from "vitest";
import { handMovers } from "@edh-seer/matcher/goldfish";
import { answerNames } from "@edh-seer/matcher/sim-held-answers";
import type { DeckCard } from "@edh-seer/matcher/types";
import { ARMS, bonferroniBound, f1Check, f2Cells, failsF2, moverIndexes, swapViolations, normalQuantileUpper, normalSf, pairedStats, summariseF2, vanillaOf, type DeckInputs, type F2Cell } from "./sim-cards-available-core.js";
import { F1_TURNS as HORIZON } from "./sim-cards-available-core.js";

const you = { control: "you", token: null };
const tagged = (name: string, typeLine: string, manaCost: string, manaValue: number, abilities: unknown[]): DeckCard => ({
  card: { name, typeLine, oracleText: "", manaCost, keywords: [], colors: [], manaValue } as never,
  tags: { abilities, characteristics: { types: [typeLine.split(" ")[0]!.toLowerCase()], subtypes: [], colors: [], identity: [], cmc: manaValue, power: null, toughness: null, token: false, keywords: [] } } as never,
});
const plain = (name: string, typeLine: string, manaCost: string, manaValue: number): DeckCard => ({ card: { name, typeLine, oracleText: "", manaCost, keywords: [], colors: [], manaValue } as never, tags: null });
const forest = (i: number): DeckCard => ({ card: { name: `Forest ${i % 3}`, typeLine: "Basic Land — Forest", oracleText: "", keywords: [], colors: [], manaValue: 0, producedMana: ["G"] } as never, tags: null });
const many = (n: number, f: (i: number) => DeckCard): DeckCard[] => Array.from({ length: n }, (_, i) => f(i));
const draw = (i: number) => tagged(`Divination ${i}`, "Sorcery", "{1}", 1, [{ kind: "on-cast", effect: { kind: "draw-card", subject: you }, amount: "2", repeats: "once" }]);
/** The derived tags of a land-fetch spell, as the matcher's own test support builds them (that module is not in the package's public surface). */
const fetchTags = (landFetch: { kind: "spell"; tapped: boolean; reach: string[] }): Record<string, unknown> => ({
  oracleId: "test", schemaVersion: 0, promptVersion: 0, model: "test", landFetch,
  manaLines: [{ face: 0, source: "fetch", repeats: "once", cost: { mana: 0, tap: false, sacrificeSelf: false, sacrificeOther: false, life: 0, counters: null, tapOther: false, loyalty: null, consumes: [], other: [] }, colours: landFetch.reach, colourless: 0, anyColour: null, amount: { fixed: 1, scales: null }, net: 1, unread: false, gate: null, restriction: null, timing: "now", producesToken: null, trigger: null }],
});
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
  const cell = (delta: number, z: number): F2Cell => ({ deck: "d", arm: "greedy", index: 0, name: "X", meanOriginal: 15, violations: [], n: 2000, delta, se: delta / z, z });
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
  /** A removal spell that also draws, as the derive writes one: an answer by the report's own rule, and a draw. */
  const removal = { kind: "on-cast", effect: { kind: "" }, emits: [{ verb: "leaves", subject: { control: "opp", token: null, type: "creature", scope: "target" } }], repeats: "once" };
  const drawAb = { kind: "on-cast", effect: { kind: "draw-card", subject: you }, amount: "1", repeats: "once" };
  const both = tagged("Dig Out", "Instant", "{2}", 2, [removal, drawAb]);
  test("a draw spell that is also an answer: the swap strips the draw and nothing else", () => {
    const full = [...lib.slice(0, 66), both, ...lib.slice(67)];
    const swapped = full.map((c) => (c === both ? vanillaOf(c, [...full, ...deck.commanders]) : c));
    const heldO = answerNames([...deck.commanders, ...full]), heldS = answerNames([...deck.commanders, ...swapped]);
    expect(heldO.answers.has("Dig Out")).toBe(true);
    expect(handMovers(both, [...full, ...deck.commanders]).draw).toBe(true);
    expect(handMovers(swapped[66]!, [...swapped, ...deck.commanders])).toMatchObject({ draw: false, tutor: false, toHand: false });
    expect(swapped[66]!.tags!.abilities).toEqual([removal]);
    expect(swapViolations(both, swapped[66]!, [...full, ...deck.commanders], [...swapped, ...deck.commanders], heldO, heldS)).toEqual([]);
  });
  test("a swap that dropped the tags would be caught: the old `tags: null` loses the answer and the tutor target", () => {
    const full = [...lib.slice(0, 66), both, ...lib.slice(67)];
    const crude = full.map((c) => (c === both ? { ...c, tags: null } : c));
    const v = swapViolations(both, crude[66]!, [...full, ...deck.commanders], [...crude, ...deck.commanders], answerNames([...deck.commanders, ...full]), answerNames([...deck.commanders, ...crude]));
    expect(v.join(" | ")).toMatch(/answer or protection membership changed/);
  });
  test("a tutor swapped keeps its characteristics, so it stays a target of other tutors", () => {
    const t = tagged("Tut", "Sorcery", "{0}", 0, [{ kind: "on-cast", effect: { kind: "search", subject: { control: "you", token: null } }, amount: "1", repeats: "once" }]);
    const g = [t, ...lib];
    const s2 = vanillaOf(t, g);
    expect(s2.tags!.characteristics).toEqual(t.tags!.characteristics);
    expect(handMovers(s2, g)).toMatchObject({ tutor: false, draw: false });
  });
  test("a Cultivate swap keeps the battlefield land and cuts the hand one: still the same accelerant, a mover before and not after", () => {
    const land = { control: "you", token: null, type: "land", basic: true };
    const abilities = [
      { kind: "on-cast", effect: { kind: "search", subject: land }, amount: "2", emits: [{ verb: "search", subject: { ...land, fromZone: "library" } }], librarySearch: "yours", toZone: "battlefield", clause: 1, repeats: "once", count: { floor: 2, ceiling: 2 } },
      { kind: "on-cast", effect: { kind: "" }, amount: "1", emits: [{ verb: "enters", subject: { ...land, fromZone: "library" } }], clause: 1, repeats: "once", count: { floor: 1, ceiling: 1 } },
    ];
    const cult = { ...tagged("Cultivate", "Sorcery", "{2}{G}", 3, abilities), tags: { ...fetchTags({ kind: "spell", tapped: true, reach: ["G"] }), abilities, characteristics: { types: ["sorcery"], subtypes: [], colors: [], identity: [], cmc: 3, power: null, toughness: null, token: false, keywords: [] } } as never } as DeckCard;
    const full = [cult, ...lib];
    expect(moverIndexes(full, [])).toContain(0);
    const sw = vanillaOf(cult, full);
    const sFull = [sw, ...lib];
    expect(handMovers(sw, sFull)).toMatchObject({ toHand: false, accelerant: true });
    expect(swapViolations(cult, sw, full, sFull, answerNames(full), answerNames(sFull))).toEqual([]);
  });
});

describe("F1 on the entry", () => {
  test.each(ARMS)("a synthetic deck with draws passes against each game's own b, $name, T1-T10", (arm) => {
    const r = f1Check(deck, arm, 300, 10);
    expect(r).toMatchObject({ games: 300, gameTurns: 3000, mismatches: 0 });
  });
  test("a counter off by one in the bottomed games fails: a fabricated run with 7 + T in every game", () => {
    const fake = () => ({ cardsAvailableGames: Array.from({ length: 4 }, (_, i) => [8 + i, 8 + i, 8 + i]), cardsAvailableBottomed: [0, 1, 0] }) as never;
    const r = f1Check(deck, ARMS[0], 3, 4, fake);
    expect(r.mismatches).toBe(4);
    expect(r.firstMismatch).toMatch(/game 1 T1/);
  });
  test("a run without the bottomed flags is refused, not inferred", () => {
    expect(() => f1Check(deck, ARMS[0], 3, 4, () => ({ cardsAvailableGames: [[8], [9], [10], [11]] }) as never)).toThrow(/bottomed/);
  });
});

describe("F2 on the entry", () => {
  test("a draw spell swapped for a vanilla lowers the mean cards available: negative delta, no failure, same seed", () => {
    const cells = f2Cells(deck, ARMS[0], 600, false);
    expect(cells).toHaveLength(3);
    for (const c of cells) { expect(c.delta).toBeLessThan(0); expect(c.violations).toEqual([]); }
    expect(summariseF2(cells).failures).toEqual([]);
  });
  test("a deck with nothing to swap has no cells", () => {
    expect(f2Cells({ ...deck, library: deck.library.filter((c) => !c.card.name.startsWith("Divination")) }, ARMS[0], 50, false)).toEqual([]);
  });
});

/** #2034, owner ruling 2026-12-15 "Everything to T10": this check runs the product horizon. */
test("sim-cards-available F1 runs T1-T10", () => { expect(HORIZON).toBe(10); });
