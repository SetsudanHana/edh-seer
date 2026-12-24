/** `sim-engine-move.ts --mode costs` (#1993): each gate holds on decks played here, and fails on a fault planted for it. The cards are the engine's own fixtures (real rows); no decklist is read. */
import { readFileSync } from "node:fs";
import { describe, expect, test, vi } from "vitest";
import type { DeckCard } from "@edh-seer/matcher/types";
import { movedChange } from "./sim-engine-move-core.js";
import { portDeck, type PortDeck } from "./sim-engine-port-core.js";
import { addTo, changeOf, evaluateCosts, KINDS, noCauses, noKinds, noNotes, noSums, PREREG_SHA, printedSize, refusal, touchedList, costsMarkdown, type CostsDeck, type CostsRow, type Kind } from "./sim-engine-move-costs-core.js";
import { costsRun, playArm, type Faults } from "./sim-engine-move-costs-run.js";

vi.setConfig({ testTimeout: 60_000 });
const file = (n: string): Record<string, DeckCard> => JSON.parse(readFileSync(new URL(`../../matcher/src/sim/engine/__fixtures__/${n}.json`, import.meta.url), "utf8")) as Record<string, DeckCard>;
const extra = file("extra-cost-cards"), half = file("half-cards");
const basic = (name: string, c: string): DeckCard => ({ card: { name, typeLine: `Basic Land — ${name}`, oracleText: `({T}: Add {${c}}.)`, keywords: [], colors: [], colorIdentity: [c], producedMana: [c], manaValue: 0, manaCost: "", layout: "normal" }, tags: null }) as unknown as DeckCard;
const vanilla = (mv: number, name = `Vanilla ${mv}`, typeLine = "Creature — Bear"): DeckCard => ({ card: { name, typeLine, oracleText: "", keywords: [], colors: [], colorIdentity: [], manaValue: mv, manaCost: `{${mv}}`, power: "1", toughness: "1", layout: "normal" }, tags: null }) as unknown as DeckCard;
const lands = [basic("Forest", "G"), basic("Swamp", "B"), basic("Mountain", "R")];
/** Sixty cards: four of each name, the vanillas, and lands of three colours. */
const deck = (id: string, names: string[], from = extra): PortDeck => {
  const cards = names.flatMap((n) => Array.from({ length: 4 }, () => from[n]!)), bears = Array.from({ length: 36 - cards.length }, (_, i) => vanilla(1 + (i % 6)));
  return portDeck({ id, commanders: [vanilla(4, "Chief", "Legendary Creature — Bear")], library: [...cards, ...bears, ...Array.from({ length: 24 }, (_, i) => lands[i % 3]!)] });
};
const GAMES = 60;
const runOf = (d: PortDeck, f?: Faults): CostsDeck => ({ deck: d.id, ...costsRun(d, GAMES, f) });
const gate = (d: CostsDeck[], rule: string, full = false): { pass: boolean; detail: string } => evaluateCosts(d, full).gates.find((g) => g.rule.startsWith(rule))!;
/** A deck that holds touched cards of one kind alone. */
const OF_KIND: Record<Kind, PortDeck> = {
  "half card": deck("half", ["Staff of Nin", "Thragtusk"], half),
  "extra cost of a spell": deck("spell", ["Thrill of Possibility", "Culling the Weak", "Village Rites"]),
  "ability with a cost": deck("ability", ["Vampiric Rites", "War Room", "Mind Stone"]),
  "DERIVE 639": deck("found", ["Skyshroud Claim"]),
};
const none = deck("none", ["Sol Ring", "Night's Whisper"]);
const mixed = deck("mixed", ["Thrill of Possibility", "Harrow", "Crop Rotation", "Culling the Weak", "War Room", "Mind Stone"]);

describe("decks played", () => {
  test("a deck that holds none is the same in every arm, and every gate holds", () => {
    const r = runOf(none), v = evaluateCosts([r], false);
    expect([r.touched, r.outside, r.rows.length]).toEqual([[], [], 4]);
    expect(r.rows.every((x) => x.identical && x.moved === 0)).toBe(true);
    expect(v.gates.filter((g) => !g.pass)).toEqual([]);
  });
  for (const k of KINDS) test(`${k}: its deck is read, moves and is explained; with that kind not read, R1 and R2 fail`, () => {
    const r = runOf(OF_KIND[k]);
    expect(new Set(r.touched.flatMap((t) => t.kinds))).toEqual(new Set([k]));
    expect([r.threw, r.outside]).toEqual([undefined, []]);
    expect(r.rows.find((x) => x.play === "greedy" && x.versus === "AB")!.moved).toBeGreaterThan(5);
    expect([gate([r], "R1").pass, gate([r], "R2").pass, gate([r], "R3").pass]).toEqual([true, true, true]);
    const blind = runOf(OF_KIND[k], { blind: k });
    expect(blind.touched).toEqual([]);
    expect([gate([blind], "R1").pass, gate([blind], "R2").pass]).toEqual([false, false]);
    expect(blind.outside.length).toBeGreaterThan(0);
  });
  test("arm A alone moves the deck of half cards, and only extra costs the others", () => {
    const moved = (k: Kind): number => runOf(OF_KIND[k]).rows.find((x) => x.play === "greedy" && x.versus === "A")!.moved;
    expect(moved("half card")).toBeGreaterThan(5);
    expect(KINDS.slice(1).map(moved)).toEqual([0, 0, 0]);
  });
  test("a kind that no deck of the registered run holds fails R1: its reader is broken or the database is older than it", () => {
    expect(gate([runOf(OF_KIND["half card"])], "R1", true)).toMatchObject({ pass: false, detail: expect.stringContaining("NO CARD READ as extra cost of a spell, ability with a cost, DERIVE 639") as string });
  });
  test("a game is explained by a sighting: with none recorded R2 fails", () => {
    const r = runOf(mixed), un = runOf(mixed, { unseen: true });
    expect(gate([r], "R2").pass).toBe(true);
    expect(gate([un], "R2").pass).toBe(false);
    expect(un.rows[1]!.firstUnexplained[0]).toMatchObject({ deck: "mixed", versus: "AB" });
  });
  test("a fetched land weighed without the waiting cards is explained by the rule's second half, and by nothing without a card that waits", () => {
    // One card that waits, of a colour of its own, in a deck of fetchlands: the weight of that colour is what moves.
    const d = portDeck({ id: "weight", commanders: [vanilla(4, "Chief", "Legendary Creature — Bear")], library: [...Array.from({ length: 12 }, () => extra["Windswept Heath"]!), extra["Culling the Weak"]!, ...Array.from({ length: 30 }, (_, i) => vanilla(2 + (i % 5))), ...Array.from({ length: 24 }, (_, i) => ({ card: { ...lands[i % 2]!.card, typeLine: i % 2 === 0 ? "Basic Land — Forest" : "Land — Swamp Forest" }, tags: null }) as unknown as DeckCard)] });
    const r = { deck: d.id, ...costsRun(d, 400) }, ab = r.rows.find((x) => x.play === "greedy" && x.versus === "AB")!;
    expect(r.waits).toEqual(["Culling the Weak"]);
    expect(ab.weighed).toBeGreaterThan(0);
    expect(gate([r], "R2").pass).toBe(true);
    // The same games with the card that waits not read as one.
    expect(gate([{ deck: d.id, ...costsRun(d, 400, { ready: true }) }], "R2").pass).toBe(false);
  });
  test("R3: every payment is counted against the casts and the printed words, and one lost, doubled, of another size or below the floor fails", () => {
    const r = runOf(mixed);
    expect([r.paid.spells > 20, r.paid.abilities > 5, r.paid.bad, r.paid.unread]).toEqual([true, true, [], []]);
    for (const pay of ["drop", "twice", "size", "floor"] as const) expect(gate([runOf(mixed, { pay })], "R3"), pay).toMatchObject({ pass: false });
  });
  test("R3: a check of the engine that throws fails the deck and names it; the other decks are still read", () => {
    const r = runOf(mixed, { throws: "extra costs: Harrow was cast and its cost was not paid" });
    expect(r.rows).toEqual([]);
    expect(gate([r, runOf(none)], "R3")).toMatchObject({ pass: false, detail: expect.stringContaining("mixed: greedy AB: extra costs: Harrow") as string });
  });
  test("the hooks change nothing: an arm whose result is not the product call's fails", () => {
    expect(gate([runOf(mixed)], "the run is what the product plays").pass).toBe(true);
    expect(gate([runOf(mixed, { deaf: true })], "the run is what the product plays").pass).toBe(false);
    expect(gate([], "the run is what the product plays").pass).toBe(false);
  });
  test("two runs of one deck are the same rows", () => {
    const strip = (r: CostsDeck): string => JSON.stringify({ ...r, ms: 0 });
    expect(strip(runOf(mixed))).toBe(strip(runOf(mixed)));
  });
  test("the figures are the engine's: cards seen, lands and life of a game as the run says them", () => {
    const p = playArm(mixed, GAMES, "greedy", "AB"), r = runOf(mixed).rows[1]!.pooled;
    const mean = (f: (g: number) => number): number => Array.from({ length: GAMES }, (_, g) => f(g)).reduce((a, b) => a + b, 0);
    expect(r["cards seen by T8"]!.now).toBe(mean((g) => p.r.cardsAvailableGames[7]![g]!));
    expect(r["lands on the battlefield at T8"]!.now).toBe(mean((g) => p.lands[g]![7]!));
    expect(r["P(6 or more mana at T6)"]!.now).toBe(mean((g) => (p.r.manaAt[5]![g]! >= 6 ? 1 : 0)));
    expect(r["do-nothing turns"]!.now).toBe(mean((g) => p.r.doNothingGames.filter((t) => t[g]! > 0).length));
    expect(r["life at T10"]!.now / GAMES).toBeLessThanOrEqual(40);
  });
});

/** A row of planted games: each `[old, new]` of one figure, all of them moved. */
const planted = (over: Partial<Record<"cards seen by T8" | "hand at T8" | "lands on the battlefield at T8", [number, number][]>>, play: "greedy" | "hold-up" = "greedy"): CostsRow => {
  const within: CostsRow["within"] = {};
  for (const [m, gs] of Object.entries(over)) { const s = noSums(); for (const [o, n] of gs) addTo(s, o, n); within[m as keyof typeof over] = s; }
  return { deck: "p", play, versus: "AB", games: 100, moved: 50, counterOnly: 0, countersMoved: 50, weighed: 0, weighedToHand: 0, unexplained: 0, firstUnexplained: [], notes: noNotes(), otherArm: 0, identical: false, pooled: within, within, kinds: noKinds(), p6: noCauses() };
};
const flat = (n: number, d: number): [number, number][] => Array.from({ length: n }, (_, i) => [10, 10 + d + (i % 2 === 0 ? 1 : -1)]);
const plantedDeck = (rows: CostsRow[], over: Partial<CostsDeck> = {}): CostsDeck => ({ deck: "p", touched: [{ name: "x", kinds: ["half card"], why: ["half card: planted"] }], outside: [], waits: [], blanks: [], landDeck: true, rows, paid: { spells: 0, abilities: 0, rocks: 0, unread: [], bad: [] }, notProduct: [], ms: 0, ...over });
describe("the gates on planted figures", () => {
  const of = (cards: number, hand: number, landsAt: number, play: "greedy" | "hold-up" = "greedy"): CostsDeck => plantedDeck([planted({ "cards seen by T8": flat(400, cards), "hand at T8": flat(400, hand), "lands on the battlefield at T8": flat(400, landsAt) }, play)]);
  const passes = (d: CostsDeck): boolean[] => ["R4", "R5", "R6"].map((r) => gate([d], r).pass);
  test("cards seen down by more than two standard errors fails R4, in either arm; a fall inside them does not", () => {
    expect(passes(of(-0.5, 0, 0))).toEqual([false, true, true]);
    expect(passes(of(-0.5, 0, 0, "hold-up"))[0]).toBe(false);
    expect(passes(of(-0.05, 0, 0))[0]).toBe(true);
    expect(passes(of(0.5, 0, 0))[0]).toBe(true);
  });
  test("a fall of the hand passes R5 only with cards seen up", () => {
    expect(passes(of(0.5, -0.5, 0))[1]).toBe(true);
    expect(passes(of(0, -0.5, 0))[1]).toBe(false);
    expect(passes(of(-0.5, -0.5, 0))[1]).toBe(false);
  });
  test("lands down fails R6, and is asked only of the decks that hold such a card", () => {
    expect(passes(of(0, 0, -0.5))[2]).toBe(false);
    expect(gate([{ ...of(0, 0, -0.5), landDeck: false }], "R6").pass).toBe(true);
  });
  test("a deck of no touched card that moved, or whose result differs, fails R1; a result that differs with no moved game fails R2", () => {
    const row = planted({ "cards seen by T8": flat(10, 0) });
    expect(gate([plantedDeck([row], { touched: [] })], "R1").pass).toBe(false);
    expect(gate([plantedDeck([{ ...row, moved: 0, identical: true }], { touched: [] })], "R1").pass).toBe(true);
    expect(gate([plantedDeck([{ ...row, moved: 0 }])], "R2").pass).toBe(false);
    expect(gate([plantedDeck([{ ...row, unexplained: 1 }])], "R2").pass).toBe(false);
  });
});

describe("the arithmetic", () => {
  test("the change is `movedChange`'s, pooled and within the moved games, over decks of different sizes", () => {
    const old = [[1, 2, 3, 4, 5], [9, 9, 9]], now = [[1, 3, 3, 7, 5], [9, 8, 10]], sums = old.map(() => noSums()), pool = old.map(() => noSums());
    old.forEach((d, i) => d.forEach((o, g) => { addTo(pool[i]!, o, now[i]![g]!); if (o !== now[i]![g]!) addTo(sums[i]!, o, now[i]![g]!); }));
    const m = movedChange(old.flat(), now.flat()), w = changeOf(sums), p = changeOf(pool);
    expect(w.n).toBe(m.moved);
    expect([w.mean, w.se, p.mean, p.se].map((x) => x.toFixed(12))).toEqual([m.within.mean, m.within.se, m.pooled.mean, m.pooled.se].map((x) => x.toFixed(12)));
  });
  test("games of one deck that move together have a wider error by deck than each on its own", () => {
    const s = [1, 1, -1, -1].map((d) => { const x = noSums(); for (let i = 0; i < 100; i++) addTo(x, 0, d); return x; }), c = changeOf(s);
    expect(c.clustered).toBeGreaterThan(5 * c.se);
  });
  test("the printed size of a cost", () => {
    expect(printedSize("discard a card", "x")).toEqual({ discard: 1, land: false, sacrifice: 0, life: 0 });
    expect(printedSize("discard two cards", "x")).toMatchObject({ discard: 2 });
    expect(printedSize("discard a land card", "x")).toMatchObject({ discard: 1, land: true });
    expect(printedSize("{2}, {T}, Pay 2 life, Sacrifice two artifacts", "x")).toEqual({ discard: 0, land: false, sacrifice: 2, life: 2 });
    expect(printedSize("Discard a card, Sacrifice this creature", "x")).toEqual({ discard: 1, land: false, sacrifice: 0, life: 0 });
    expect(printedSize("{3}, {T}, Pay life equal to the number of colors in your commanders' color identity", "War Room")).toMatchObject({ life: "colours" });
    expect(printedSize("pay X life", "x")).toBeNull();
    expect(printedSize("", "x")).toBeNull();
  });
});

describe("the frozen rules", () => {
  test("a real deck is refused without them or with another file; S-FIX alone is not", () => {
    expect(refusal(277, undefined)).toContain("no --prereg");
    expect(refusal(1, undefined)).toBeDefined();
    expect(refusal(277, "0".repeat(64))).toContain(PREREG_SHA);
    expect(refusal(0, "0".repeat(64))).toBeDefined();
    expect([refusal(277, PREREG_SHA), refusal(0, undefined)]).toEqual([undefined, undefined]);
  });
  test("what is written: every rule, every touched card with its reason, and R7 and R8 as measured elsewhere", () => {
    const r = runOf(mixed), v = evaluateCosts([r], false), text = costsMarkdown([r], v, { commit: "x", trials: GAMES, full: false, derive: 0 }).join("\n");
    expect(v.gates.map((g) => g.rule.slice(0, 2))).toEqual(["th", "R1", "R2", "R3", "R4", "R5", "R6"]);
    expect(text).toContain("NOT THE REGISTERED RUN");
    expect(v.elsewhere).toHaveLength(2);
    expect(touchedList([r]).map((t) => t.name).sort()).toEqual(["Crop Rotation", "Culling the Weak", "Harrow", "Mind Stone", "Thrill of Possibility", "War Room"]);
    for (const t of r.touched) for (const w of t.why) expect(text).toContain(w);
  });
});
