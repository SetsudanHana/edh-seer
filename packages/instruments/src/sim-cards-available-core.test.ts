import { describe, expect, test } from "vitest";
import { readFileSync } from "node:fs";
import { simulateLegacy } from "@edh-seer/matcher/sim-engine-legacy";
import { planCard } from "@edh-seer/matcher/sim-clause-plan";
import { NOTHING_DIES } from "@edh-seer/matcher/sim-half-card";
import { answerNames } from "@edh-seer/matcher/sim-held-answers";
import type { DeckCard } from "@edh-seer/matcher/types";
import { ARMS, bonferroniBound, f1Check, f2Cells, failsF2, isMover, moverIndexes, swapViolations, normalQuantileUpper, normalSf, pairedStats, summariseF2, vanillaDeck, vanillaOf, type DeckInputs, type F2Cell } from "./sim-cards-available-core.js";
import { F1_TURNS as HORIZON } from "./sim-cards-available-core.js";

/** Real rows from Mongo (`packages/matcher/src/sim/engine/__fixtures__`, as `clause-run.test.ts` reads them): Divination "Draw two cards.", Elvish Visionary "When this creature enters, draw a card.", Farseek, Cultivate "Search your library for up to two basic land cards, reveal those cards, put one onto the battlefield tapped and the other into your hand, then shuffle.". */
const fixture = (f: string): Record<string, { card: Record<string, unknown>; tags: Record<string, any> }> => JSON.parse(readFileSync(new URL(`../../matcher/src/sim/engine/__fixtures__/${f}`, import.meta.url), "utf8"));
const run = fixture("clause-run-cards.json"), search = fixture("clause-search-cards.json");
const real = (src: typeof run, n: string, name: string, cost = "{1}"): DeckCard => { const f = src[n]!; return structuredClone({ card: { ...f.card, name, manaCost: cost, manaValue: 1 }, tags: f.tags }) as unknown as DeckCard; };
const plain = (name: string, typeLine: string, manaCost: string, manaValue: number): DeckCard => ({ card: { name, typeLine, oracleText: "", manaCost, keywords: [], colors: [], manaValue } as never, tags: null });
const forest = (i: number): DeckCard => ({ card: { name: `Forest ${i % 3}`, typeLine: "Basic Land — Forest", oracleText: "", keywords: [], colors: [], manaValue: 0, producedMana: ["G"] } as never, tags: null });
const many = (n: number, f: (i: number) => DeckCard): DeckCard[] => Array.from({ length: n }, (_, i) => f(i));
const draw = (i: number) => real(run, "Divination", `Divination ${i}`);
/** Cultivate's row (a split fetch: one land onto the battlefield, one into the hand). */
const cultivate = (name = "Cultivate"): DeckCard => real(search, "Cultivate", name, "{2}{G}");
/** A PURE TUTOR: Cultivate's row with its second put cut, one land for the hand ("Search your library for a basic land card, put it into your hand, then shuffle"; the units are Cultivate's, the put says `to: hand`). */
const tutor = (name = "Land Tutor"): DeckCard => { const dc = cultivate(name); const u = dc.tags!.units![0]!; u.steps = [{ ...u.steps[0], upTo: undefined, amount: { fixed: 1 } }, { op: "put", to: "hand" }, u.steps[4]] as never; dc.tags!.abilities[0].toZone = "hand"; return dc; };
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

/** The cards the hand holds at each turn, mulligan off: 7 + T plus whatever moved a card to the hand. The clause engine, as the product runs it. */
const avail = (d: DeckInputs, turns = 8): number[][] => simulateLegacy(d.library, { ...answerNames([...d.commanders, ...d.library]), trials: 60, turns, seed: 7, holdUp: 0, mulligan: false, cardsAvailable: "perGame", commanders: d.commanders } as never).cardsAvailableGames!;
const withLib = (extra: DeckCard[]): DeckInputs => ({ ...deck, library: [...extra, ...deck.library.filter((c) => !c.card.name.startsWith("Divination")), ...many(3 - extra.length > 0 ? 3 - extra.length : 0, (i) => plain(`Blank x${i}`, "Sorcery", "{16}", 16))] });

describe("the swap", () => {
  const lib = deck.library;
  test("movers are the cards whose plan runs a draw or a search to the hand: the draw spells", () => {
    expect(moverIndexes(lib)).toEqual([66, 67, 68]);
    expect(isMover(cultivate())).toBe(true);
    expect(isMover(tutor())).toBe(true);
    expect(isMover(plain("Bear", "Creature", "{1}", 1))).toBe(false);
  });
  test("a swapped draw mover adds no card: 7 + T in every game with mulligan off, and the unswapped deck is above it", () => {
    const o = avail(deck), s = avail(vanillaDeck(deck));
    s.forEach((g, t) => g.forEach((n) => expect(n).toBe(7 + t + 1)));
    expect(o[7]!.every((n) => n >= 15)).toBe(true);
    expect(o[7]!.reduce((a, b) => a + b, 0)).toBeGreaterThan(s[7]!.reduce((a, b) => a + b, 0));
    expect(vanillaOf(lib[66]!).tags!.units![0]!.steps).toEqual([{ op: "draw", amount: { fixed: 0 }, abilities: [0] }]);
    expect(isMover(vanillaOf(lib[66]!))).toBe(false);
  });
  test("a split fetch keeps its land on the battlefield and puts none into the hand", () => {
    const c = cultivate(), v = vanillaOf(c);
    expect(v.tags!.units![0]!.steps.map((x: any) => [x.op, x.to, x.amount?.fixed])).toEqual([["search", undefined, 1], ["reveal", undefined, undefined], ["put", undefined, undefined], ["shuffle", undefined, undefined]]);
    expect(isMover(v)).toBe(false);
    expect(planCard(v, false, undefined, NOTHING_DIES).run).toHaveLength(1);
    const d = withLib([cultivate("Cultivate A"), cultivate("Cultivate B"), cultivate("Cultivate C")]);
    avail(vanillaDeck(d)).forEach((g, t) => g.forEach((n) => expect(n).toBe(7 + t + 1)));
    expect(avail(d)[7]!.some((n) => n > 15)).toBe(true);
  });
  test("a pure tutor finds nothing: its search, put and shuffle become a draw of nothing, and it still runs", () => {
    const t = tutor(), v = vanillaOf(t);
    expect(v.tags!.units![0]!.steps.map((x: any) => x.op)).toEqual(["draw"]);
    expect(planCard(v, false, undefined, NOTHING_DIES).run).toHaveLength(1);
    const d = withLib([tutor("Tutor A"), tutor("Tutor B"), tutor("Tutor C")]);
    avail(vanillaDeck(d)).forEach((g, t2) => g.forEach((n) => expect(n).toBe(7 + t2 + 1)));
    expect(avail(d)[7]!.some((n) => n > 15)).toBe(true);
  });
  /** A removal ability on a draw spell, as the derive writes one: an answer by the report's own rule, and a draw. */
  const removal = { kind: "on-cast", effect: { kind: "" }, emits: [{ verb: "leaves", subject: { control: "opp", token: null, type: "creature", scope: "target" } }], repeats: "once" };
  const both = (): DeckCard => { const dc = draw(0); dc.card = { ...dc.card, name: "Dig Out" } as never; dc.tags!.abilities.push(removal as never); return dc; };
  test("a draw spell that is also an answer: the swap strips the draw and nothing else, abilities untouched", () => {
    const b = both(), full = [...lib.slice(0, 66), b, ...lib.slice(67)];
    const swapped = full.map((c) => (c === b ? vanillaOf(c) : c));
    const heldO = answerNames([...deck.commanders, ...full]), heldS = answerNames([...deck.commanders, ...swapped]);
    expect(heldO.answers.has("Dig Out")).toBe(true);
    expect(swapped[66]!.tags!.abilities).toEqual(b.tags!.abilities);
    expect(swapViolations(b, swapped[66]!, [...full, ...deck.commanders], [...swapped, ...deck.commanders], heldO, heldS)).toEqual([]);
  });
  test("a swap that dropped the tags would be caught: `tags: null` loses the answer and the plan", () => {
    const b = both(), full = [...lib.slice(0, 66), b, ...lib.slice(67)];
    const crude = full.map((c) => (c === b ? { ...c, tags: null } : c));
    const v = swapViolations(b, crude[66]!, [...full, ...deck.commanders], [...crude, ...deck.commanders], answerNames([...deck.commanders, ...full]), answerNames([...deck.commanders, ...crude]));
    expect(v.join(" | ")).toMatch(/answer or protection membership changed/);
  });
  test("a swap that would make the plan refuse is a violation, and a swap that leaves the card a mover is one", () => {
    const d0 = draw(0), v = vanillaOf(d0);
    const refused = { ...v, tags: { ...v.tags!, units: [{ ...v.tags!.units![0]!, read: { complete: false, unread: ["op: x"] } }] } } as DeckCard;
    const g = [d0, ...lib.slice(1)], held = answerNames(g);
    expect(swapViolations(d0, refused, g, [refused, ...lib.slice(1)], held, held).join(" | ")).toMatch(/the plan changed/);
    expect(swapViolations(d0, d0, g, g, held, held).join(" | ")).toMatch(/still moves a card to the hand/);
  });
  test("a tutor swapped keeps its characteristics, so it stays a target of other tutors", () => {
    const t = tutor(); t.tags!.characteristics = { types: ["sorcery"], subtypes: [], colors: [], identity: [], cmc: 3, power: null, toughness: null, token: false, keywords: [] } as never;
    expect(vanillaOf(t).tags!.characteristics).toEqual(t.tags!.characteristics);
  });
  test("a Cultivate swap is no violation: the same accelerant, the same readings, a mover before and not after", () => {
    const cult = cultivate(), full = [cult, ...lib], sw = vanillaOf(cult), sFull = [sw, ...lib];
    expect(moverIndexes(full)).toContain(0);
    expect(swapViolations(cult, sw, full, sFull, answerNames(full), answerNames(sFull))).toEqual([]);
  });
});

describe("F1 on the entry", () => {
  test.each(ARMS)("a synthetic deck with draws passes against each game's own b, $name, T1-T10", (arm) => {
    const r = f1Check(deck, arm, 300, 10);
    expect(r).toMatchObject({ games: 300, gameTurns: 3000, mismatches: 0 });
  });
  test("a COMMANDER that draws is swapped too: F1 passes with it, and the unswapped deck does not read 7 + T", () => {
    const cmd = real(run, "Elvish Visionary", "Atlas Visionary", "{1}");
    const d: DeckInputs = { ...deck, commanders: [cmd] };
    expect(isMover(cmd, true)).toBe(true);
    expect(f1Check(d, ARMS[0], 200, 10)).toMatchObject({ mismatches: 0 });
    expect(isMover(vanillaDeck(d).commanders[0]!, true)).toBe(false);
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
  test("a draw spell swapped for a vanilla lowers the mean cards available: negative delta, no failure, no violation, same seed", () => {
    const cells = f2Cells(deck, ARMS[0], 600);
    expect(cells).toHaveLength(3);
    for (const c of cells) { expect(c.delta).toBeLessThan(0); expect(c.violations).toEqual([]); }
    expect(summariseF2(cells).failures).toEqual([]);
  });
  test("a deck with nothing to swap has no cells", () => {
    expect(f2Cells({ ...deck, library: deck.library.filter((c) => !c.card.name.startsWith("Divination")) }, ARMS[0], 50)).toEqual([]);
  });
});

/** #2034, owner ruling 2026-12-15 "Everything to T10": this check runs the product horizon. */
test("sim-cards-available F1 runs T1-T10", () => { expect(HORIZON).toBe(10); });
