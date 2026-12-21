import { describe, expect, test } from "vitest";
import type { DeckCard } from "./types.js";
import { answerNames } from "./sim/held-answers.js";
import { handMovers, landToHandOf } from "./goldfish.js";
import { simulateLegacy, type LegacyOptions, type LegacyResult } from "./sim/engine/legacy.js";
import { fetchTags, withTap } from "./mana-test-support.js";
import { noOpponentsOptions, simulateCanonical } from "./sim/entry.js";

/** REBUILD UNIT 4.3 (#1968; spec D1 3.1): cards available per turn, and falsifier F1's strip hook. */
const you = { control: "you", token: null };
const tagged = (name: string, typeLine: string, manaCost: string, manaValue: number, abilities: unknown[]): DeckCard => ({
  card: { name, typeLine, oracleText: "", manaCost, keywords: [], colors: [], manaValue } as never,
  tags: { abilities, characteristics: { types: [typeLine.split(" ")[0]!.toLowerCase()], subtypes: [], colors: [], identity: [], cmc: manaValue, power: null, toughness: null, token: false, keywords: [] } } as never,
});
const plain = (name: string, typeLine: string, manaCost: string, manaValue: number): DeckCard => ({ card: { name, typeLine, oracleText: "", manaCost, keywords: [], colors: [], manaValue } as never, tags: null });
const forest = (i: number): DeckCard => ({ card: { name: `Forest ${i}`, typeLine: "Basic Land — Forest", oracleText: "", keywords: [], colors: [], manaValue: 0, producedMana: ["G"] } as never, tags: null });
const many = (n: number, f: (i: number) => DeckCard): DeckCard[] => Array.from({ length: n }, (_, i) => f(i));
const drawTwo = (i: number) => tagged(`Divination ${i}`, "Sorcery", "{1}", 1, [{ kind: "on-cast", effect: { kind: "draw-card", subject: you }, amount: "2", repeats: "once" }]);
const arena = (i: number) => tagged(`Arena ${i}`, "Enchantment", "{1}", 1, [{ kind: "triggered", trigger: { verbs: ["upkeep"], subject: you }, effect: { kind: "draw-card", subject: you }, amount: "1", repeats: "per-cycle" }]);
const endEngine = (i: number) => tagged(`End Engine ${i}`, "Enchantment", "{0}", 0, [{ kind: "triggered", trigger: { verbs: ["end-step"], subject: you }, effect: { kind: "draw-card", subject: you }, amount: "1", repeats: "per-cycle" }]);
const tutor = (i: number) => tagged(`Tutor ${i}`, "Sorcery", "{0}", 0, [{ kind: "on-cast", effect: { kind: "search", subject: { ...you } }, amount: "1", repeats: "once" }]);
const creature = (i: number) => plain(`Bear ${i}`, "Creature — Bear", "{1}{G}", 2);
const blank = (i: number) => plain(`Blank 16 ${i}`, "Sorcery", "{16}", 16);

/** Lands, cheap creatures, draw spells, an upkeep engine, a tutor, an end-step engine, and blanks that are never cast (so discard has something to cut). */
const DECK = [...many(36, forest), ...many(20, creature), ...many(4, drawTwo), ...many(3, arena), ...many(2, tutor), ...many(2, endEngine), ...many(20, blank)];
const commander = plain("Atlas", "Legendary Creature — Cat", "{3}", 3);
const PRESET = (deck: DeckCard[]): LegacyOptions => { const h = answerNames(deck); return { answers: h.answers, protection: h.protection, clauses: false }; };
/** The path the counter runs on: the fork (the no-opponents preset, folded in). Until D (#1993) the frozen `simulate` carried the counter too, as a second arm ("every option off", the only one with `combatTo`); D removed the counter from it, so that arm is gone and the claims below are the fork's. */
const fork = (deck: DeckCard[], o: Partial<LegacyOptions>): LegacyResult => simulateLegacy(deck, { ...PRESET(deck), ...o } as LegacyOptions);
const OPTION_SETS: { name: string; run: (deck: DeckCard[], o: Partial<LegacyOptions>) => LegacyResult; combat: boolean }[] = [
  { name: "the no-opponents preset", run: fork, combat: false },
];

describe("F1: with draws stripped, seen(T) = 7 + T - b in every game and turn", () => {
  describe.each(OPTION_SETS)("$name", ({ run: sim }) => {
    test.each([0, 2])("holdUp %i, T1-T15, 600 games: each game's value is 6 + T or 7 + T, one offset per game; mulligan off is exactly 7 + T", (holdUp) => {
      const r = sim(DECK, { trials: 600, turns: 15, seed: 11, holdUp, alsoPrice: [commander], cardsAvailable: "perGame", stripDraws: true });
      const g = r.cardsAvailableGames!;
      expect(g).toHaveLength(15);
      let sixes = 0;
      for (let k = 0; k < 600; k++) {
        const b = 7 + 1 - g[0]![k]!; // T = 1: 8 - b
        expect([0, 1]).toContain(b);
        sixes += b;
        for (let T = 1; T <= 15; T++) expect(g[T - 1]![k]).toBe(7 + T - b);
      }
      expect(sixes, "some game took the second mulligan, so the test sees both offsets").toBeGreaterThan(0);
      const off = sim(DECK, { trials: 300, turns: 15, seed: 11, holdUp, mulligan: false, alsoPrice: [commander], cardsAvailable: "perGame", stripDraws: true });
      for (let T = 1; T <= 15; T++) expect(new Set(off.cardsAvailableGames![T - 1])).toEqual(new Set([7 + T]));
    });
  });
  test("the histogram rows sum to trials and agree with the per-game values", () => {
    const r = simulateLegacy(DECK, { trials: 200, turns: 6, seed: 3, ...PRESET(DECK), cardsAvailable: "perGame" });
    r.cardsAvailable!.forEach((row, i) => {
      expect(row.reduce((a, b) => a + b, 0)).toBe(200);
      const h: number[] = [];
      for (const v of r.cardsAvailableGames![i]!) h[v] = (h[v] ?? 0) + 1;
      expect(row).toEqual(Array.from(h, (n) => n ?? 0));
    });
  });
});

describe("the counter sees draws and tutors", () => {
  test.each(OPTION_SETS)("$name: with draws kept, some game has more than 7 + T by the end of some turn", ({ run: sim }) => {
    const r = sim(DECK, { trials: 400, turns: 8, seed: 11, mulligan: false, cardsAvailable: "perGame" });
    expect(r.cardsAvailableGames!.some((row, i) => row.some((v) => v > 8 + i))).toBe(true);
  });
  test("a tutor alone adds a card: a deck of lands, a free tutor and blanks", () => {
    const deck = [...many(40, forest), ...many(10, tutor), ...many(40, blank)];
    const on = fork(deck, { trials: 300, turns: 4, seed: 2, mulligan: false, cardsAvailable: "perGame" });
    const off = fork(deck, { trials: 300, turns: 4, seed: 2, mulligan: false, cardsAvailable: "perGame", stripDraws: true });
    expect(on.cardsAvailableGames![3]!.some((v) => v > 11)).toBe(true);
    expect(new Set(off.cardsAvailableGames![3])).toEqual(new Set([11]));
  });
  test("an end-step engine's draw belongs to the turn it ends: counted at T although the discard option pays it at the top of T + 1", () => {
    const deck = [endEngine(0), ...many(60, blank)];
    // the fork has the discard folded in; the frozen path (no discard) paid it with the next upkeep and counted it when paid: [8, 10, 12], a claim of the frozen counter D removed
    const run = fork(deck, { trials: 1, turns: 3, seed: 6, mulligan: false, forceName: "End Engine 0", forceTurn: 1, cardsAvailable: "perGame" }).cardsAvailableGames!.map((r) => r[0]);
    expect(run).toEqual([9, 11, 13]);
  });
  test("a cast card and a discarded card stay counted: more cards available than the hand ever holds", () => {
    const sizes: number[] = [];
    const r = simulateLegacy(DECK, { trials: 1, turns: 8, seed: 4, mulligan: false, ...PRESET(DECK), cardsAvailable: "perGame", stripDraws: true, observe: (v) => { sizes.push(v.hand.length); } });
    const avail = r.cardsAvailableGames!.map((x) => x[0]!);
    expect(avail).toEqual([8, 9, 10, 11, 12, 13, 14, 15]);
    expect(Math.max(...sizes)).toBeLessThanOrEqual(avail[7]! - 1);
    expect(sizes[7]).toBeLessThan(avail[7]!);
  });
  test("the commander is never counted, a mana-making one in the hand included", () => {
    const rock = withTap(plain("Cmd Rock", "Legendary Artifact Creature — Golem", "{1}", 1), ["C"], 1);
    const r = simulateLegacy(DECK, { trials: 50, turns: 5, seed: 8, mulligan: false, alsoPrice: [commander, rock], ...PRESET(DECK), cardsAvailable: "perGame", stripDraws: true });
    r.cardsAvailableGames!.forEach((row, i) => expect(new Set(row)).toEqual(new Set([8 + i])));
  });
});

/** CULTIVATE AS THE CORPUS STORES IT: one library search of two (`toZone: battlefield`), one `enters` of one; Rampant Growth's shape has a search of one. */
const fetchSpell = (name: string, searched: number, entered: number): DeckCard => {
  const base = fetchTags({ kind: "spell", tapped: true, reach: ["W", "U", "B", "R", "G"] });
  const land = { control: "you", token: null, type: "land", basic: true };
  const abilities = [
    { kind: "on-cast", effect: { kind: "search", subject: land }, amount: String(searched), emits: [{ verb: "search", subject: { ...land, fromZone: "library" } }], librarySearch: "yours", toZone: "battlefield", clause: 1, repeats: "once", count: { floor: searched, ceiling: searched } },
    { kind: "on-cast", effect: { kind: "" }, amount: String(entered), emits: [{ verb: "enters", subject: { ...land, entersTapped: true, fromZone: "library", owner: "you" } }], clause: 1, repeats: "once", count: { floor: entered, ceiling: entered } },
    { kind: "on-cast", effect: { kind: "" }, emits: [{ verb: "shuffle", subject: { control: "you", token: null } }], clause: 1, repeats: "once" },
  ];
  return { card: { name, typeLine: "Sorcery", oracleText: "Search your library for up to two basic land cards, reveal those cards, put one onto the battlefield tapped and the other into your hand, then shuffle.", manaCost: "{0}", keywords: [], colors: [], manaValue: 0 } as never, tags: { ...base, abilities, characteristics: { types: ["sorcery"], subtypes: [], colors: [], identity: [], cmc: 0, power: null, toughness: null, token: false, keywords: [] } } as never };
};

describe("a land-fetch that puts a land into the hand (Cultivate, Kodama's Reach)", () => {
  const FORCED = { trials: 1, turns: 4, seed: 6, mulligan: false, forceName: "Fetch 0", forceTurn: 1, cardsAvailable: "perGame" } as const;
  const run = (fetch: DeckCard, rest: DeckCard[], o: Partial<LegacyOptions> = {}) => fork([fetch, ...rest], { ...FORCED, ...o });
  const rest = [...many(40, forest), ...many(30, blank)];
  test("handMovers sees the to-hand land and not the battlefield-only fetch; the swap target list includes it", () => {
    expect(handMovers(fetchSpell("Fetch 0", 2, 1), [])).toMatchObject({ toHand: true, accelerant: true, draw: false, tutor: false });
    expect(handMovers(fetchSpell("Fetch 0", 1, 1), []).toHand).toBe(false);
  });
  test("it adds exactly one card on the turn it is cast", () => {
    const withHand = run(fetchSpell("Fetch 0", 2, 1), rest), battlefieldOnly = run(fetchSpell("Fetch 0", 1, 1), rest);
    const a = withHand.cardsAvailableGames!.map((r) => r[0]!), b = battlefieldOnly.cardsAvailableGames!.map((r) => r[0]!);
    expect(a.map((v, i) => v - b[i]!)).toEqual([1, 1, 1, 1]);
    // Until D the frozen counter also held "and nothing else in the result moves" (the land to the hand only counted). In the fork the land is a real card taken from the library, so the games differ by construction: that claim is gone with the frozen counter.
  });
  test("stripDraws with the flag absent (the clause engine) is refused, not a silent no-op; with `clauses: false` it runs", () => {
    const d = [...Array.from({ length: 40 }, (_, i) => plain(`Forest ${i}`, "Basic Land — Forest", "", 0))];
    expect(() => simulateLegacy(d, { answers: new Set(), protection: new Set(), trials: 1, turns: 1, stripDraws: true } as LegacyOptions)).toThrow(/stripDraws.*clauses: false/);
    expect(() => simulateLegacy(d, { answers: new Set(), protection: new Set(), trials: 1, turns: 1, stripDraws: true, clauses: false } as LegacyOptions)).not.toThrow();
  });
  test("stripDraws takes it out (F1's identity), and a library with no land left supplies none", () => {
    expect(run(fetchSpell("Fetch 0", 2, 1), rest, { stripDraws: true }).cardsAvailableGames!.map((r) => r[0])).toEqual([8, 9, 10, 11]);
    const none = [...many(30, blank)];
    expect(run(fetchSpell("Fetch 0", 2, 1), none).cardsAvailableGames).toEqual(run(fetchSpell("Fetch 0", 1, 1), none).cardsAvailableGames);
  });
});

/** Rows as the corpus stores them WITHOUT a `toZone` on the search: Peregrination (enters from library, typed), Viewpoint Synchronization (enters with no fromZone), Verdant Mastery (two enters, 1 and 2). */
describe("landToHandOf on toZone-less rows", () => {
  const row = (searched: number, enters: { n: number; from?: string }[], over: Record<string, unknown> = {}): DeckCard => ({
    card: { name: "X", typeLine: "Sorcery", oracleText: "", keywords: [], colors: [], manaValue: 0 } as never,
    tags: { abilities: [
      { kind: "on-cast", effect: { kind: "search", subject: { control: "you", token: null } }, amount: String(searched), emits: [{ verb: "search", subject: { fromZone: "library" } }], clause: 1, repeats: "once", count: { floor: searched, ceiling: searched }, ...over },
      ...enters.map((e) => ({ kind: "on-cast", effect: { kind: "" }, amount: String(e.n), emits: [{ verb: "enters", subject: { ...(e.from ? { fromZone: e.from } : {}) } }], clause: 1, repeats: "once", count: { floor: e.n, ceiling: e.n } })),
    ] } as never,
  });
  test("Peregrination: search 2, enters 1 from the library -> 1", () => expect(landToHandOf(row(2, [{ n: 1, from: "library" }]))).toBe(1));
  test("Viewpoint Synchronization: search 3, enters 2 with no fromZone -> 1", () => expect(landToHandOf(row(3, [{ n: 2 }]))).toBe(1));
  test("Verdant Mastery: search 4, enters 1 and 2 -> 1", () => expect(landToHandOf(row(4, [{ n: 1, from: "library" }, { n: 2, from: "library" }]))).toBe(1));
  test("an explicit hand or graveyard destination on the search is refused, and a search with no enters beside it is 0", () => {
    expect(landToHandOf(row(2, [{ n: 1 }], { toZone: "hand" }))).toBe(0);
    expect(landToHandOf(row(2, [{ n: 1 }], { toZone: "graveyard" }))).toBe(0);
    expect(landToHandOf(row(2, [{ n: 1 }], { toZone: "battlefield" }))).toBe(1);
    expect(landToHandOf(row(2, []))).toBe(0);
  });
  test("a clause that also sends cards to the graveyard (Elemental Teachings) has no hand remainder", () => {
    const d = row(4, [{ n: 1 }]);
    (d.tags!.abilities as unknown[]).push({ kind: "on-cast", effect: { kind: "" }, emits: [{ verb: "enters-graveyard", subject: { fromZone: "library" } }], clause: 1, repeats: "once", count: { floor: 0, ceiling: 4 } });
    expect(landToHandOf(d)).toBe(0);
  });
});

describe("two split fetches in one game never send more lands to the hand than the library holds", () => {
  test("exactly three basics: Cultivate then Kodama's Reach count one hand land in total", () => {
    const rest = [...many(3, forest), ...many(15, blank)];
    const run = (a: number, b: number) => fork([fetchSpell("Fetch 0", a, 1), fetchSpell("Fetch 1", b, 1), ...rest], { trials: 2000, turns: 3, seed: 5, mulligan: false, cardsAvailable: "perGame" }).cardsAvailableGames![2]!;
    const both = run(2, 2), none = run(1, 1);
    const diff = both.map((v, i) => v - none[i]!);
    expect(Math.max(...diff)).toBe(1);
    expect(diff.some((d) => d === 1)).toBe(true);
  });
});

describe("the end-step peek", () => {
  const gated = (i: number): DeckCard => { const d = endEngine(i); (d.tags as never as { abilities: { gate?: unknown }[] }).abilities[0]!.gate = { kind: "unknown" }; return d; };
  const half = { of: () => ({ weight: 0.5, conditional: false, basis: "test" }) } as never;
  test("a fractional carry: a half-weight end-step draw counts floor(0.5 + 0.5 T) cards by the end of turn T, as the later real draws pay them", () => {
    const deck = [gated(0), ...many(60, blank)];
    const r = fork(deck, { trials: 1, turns: 6, seed: 6, mulligan: false, gates: half, forceName: "End Engine 0", forceTurn: 1, cardsAvailable: "perGame" });
    expect(r.cardsAvailableGames!.map((x) => x[0])).toEqual([1, 2, 3, 4, 5, 6].map((T) => 7 + T + Math.floor(0.5 + 0.5 * T + 1e-9)));
  });
  test("near the end of the library: never more cards than the deck holds, and the peek stops where the draws stop", () => {
    const deck = [endEngine(0), ...many(9, blank)];
    const r = fork(deck, { trials: 1, turns: 4, seed: 6, mulligan: false, forceName: "End Engine 0", forceTurn: 1, cardsAvailable: "perGame" });
    expect(r.cardsAvailableGames!.map((x) => x[0])).toEqual([9, 10, 10, 10]);
  });
});

describe("the second mulligan is reported per game", () => {
  test("cardsAvailableBottomed is 1 exactly where the hand went to six, and the stripped value is 7 + T - b", () => {
    const r = simulateLegacy(DECK, { trials: 800, turns: 5, seed: 11, ...PRESET(DECK), stripDraws: true, cardsAvailable: "perGame" });
    const b = r.cardsAvailableBottomed!;
    expect(b).toHaveLength(800);
    expect(b.some((x) => x === 1) && b.some((x) => x === 0)).toBe(true);
    for (let k = 0; k < 800; k++) for (let T = 1; T <= 5; T++) expect(r.cardsAvailableGames![T - 1]![k]).toBe(7 + T - b[k]!);
    expect(fork(DECK, { trials: 5, turns: 2, seed: 11, mulligan: false, cardsAvailable: "perGame" }).cardsAvailableBottomed).toEqual([0, 0, 0, 0, 0]);
    expect(fork(DECK, { trials: 5, turns: 2, seed: 11, cardsAvailable: "histogram" }).cardsAvailableBottomed).toBeUndefined();
  });
});

describe("handMovers reads the simulation's own slot logic", () => {
  test("draw, tutor and neither", () => {
    expect(handMovers(drawTwo(0), DECK)).toEqual({ draw: true, tutor: false, accelerant: false, toHand: false });
    expect(handMovers(tutor(0), DECK).tutor).toBe(true);
    expect(handMovers({ ...drawTwo(0), tags: null }, DECK)).toEqual({ draw: false, tutor: false, accelerant: false, toHand: false });
    expect(handMovers(forest(0), DECK)).toEqual({ draw: false, tutor: false, accelerant: false, toHand: false });
  });
});

describe("byte identity: the option only counts", () => {
  test.each(OPTION_SETS)("$name: option on against off, every other field and the random stream identical", ({ run: sim, combat }) => {
    const call = (extra: Partial<LegacyOptions>) => sim(DECK, { trials: 400, turns: 10, seed: 99, alsoPrice: [commander], ...(combat ? { combatTo: 12 } : {}), ...extra });
    const off = call({});
    expect("cardsAvailable" in off).toBe(false);
    expect("cardsAvailableGames" in off).toBe(false);
    expect("cardsAvailableBottomed" in off).toBe(false);
    for (const mode of ["histogram", "perGame"] as const) {
      const on = call({ cardsAvailable: mode });
      expect(on.cardsAvailable).toBeDefined();
      const { cardsAvailable: _a, cardsAvailableGames: _g, cardsAvailableBottomed: _b, ...rest } = on;
      expect(JSON.stringify([...Object.entries(rest)].map(([k, v]) => [k, v instanceof Map ? [...v] : v]))).toBe(JSON.stringify([...Object.entries(off)].map(([k, v]) => [k, v instanceof Map ? [...v] : v])));
    }
  });
});

describe("the entry", () => {
  test("turns the histogram on beside the preset, and the preset helper is what it calls", () => {
    const h = answerNames(DECK);
    const e = simulateCanonical([commander], DECK, { trials: 50, turns: 4, answers: h.answers, protection: h.protection });
    expect(e.result.cardsAvailable).toHaveLength(4);
    expect(e.result.cardsAvailableGames).toBeUndefined();
    expect(noOpponentsOptions({ answers: h.answers, protection: h.protection })).toMatchObject({ cardsAvailable: "histogram" });
    expect("stripDraws" in noOpponentsOptions({ answers: h.answers, protection: h.protection })).toBe(false);
  });
});
