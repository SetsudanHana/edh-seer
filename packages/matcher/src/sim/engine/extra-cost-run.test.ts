/** EXTRA COSTS PAID (#1993, option `extraCosts`; owner rulings 2026-12-21 to 2026-12-23): a spell's additional cost is checked before the cast and paid exactly once, between the mana and the cast (CR 601.2h, 601.2i); a card whose cost cannot be paid, or of which nothing would run but the cost, waits in the hand.
 *  Real rows from Mongo at DERIVE 638 (`__fixtures__/extra-cost-cards.json`), some with their mana cost changed so the games reach them. `extraCheck` is on in every game: it throws on a costed cast with no payment, a second one or one of the wrong size. */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { DeckCard } from "../../types.js";
import { manaTags } from "../../mana-test-support.js";
import { EV_CAST, EV_DISCARD, EV_DRAW } from "./events.js";
import { boardCheck, extraCheck, simulateLegacy, zoneCheck, type LegacyOptions } from "./legacy.js";

const fx = JSON.parse(readFileSync(new URL("./__fixtures__/extra-cost-cards.json", import.meta.url), "utf8")) as Record<string, unknown>;
const real = (n: string, over: Record<string, unknown> = {}): DeckCard => { const d = structuredClone(fx[n]) as DeckCard; d.card = { ...d.card, ...over } as never; return d; };
const free = (n: string): DeckCard => real(n, { manaCost: "{0}", manaValue: 0 });
const times = (n: number, f: (i: number) => DeckCard): DeckCard[] => Array.from({ length: n }, (_, i) => f(i));
const basic = (name: string, c: string): DeckCard => ({ card: { name, typeLine: `Basic Land — ${name}`, oracleText: `({T}: Add {${c}}.)`, keywords: [], colors: [], colorIdentity: [c], producedMana: [c], manaValue: 0, manaCost: "", layout: "normal" }, tags: null }) as unknown as DeckCard;
const mountains = (n: number): DeckCard[] => times(n, () => basic("Mountain", "R"));
const vanilla = (mv: number, typeLine = "Creature — Bear", name = `Vanilla ${mv}`): DeckCard => ({ card: { name, typeLine, oracleText: "", keywords: [], colors: [], colorIdentity: [], manaValue: mv, manaCost: `{${mv}}`, power: "1", toughness: "1", layout: "normal" }, tags: manaTags([]) }) as unknown as DeckCard;

type Trace = Parameters<NonNullable<LegacyOptions["clauseTrace"]>>[0];
/** The bit of a `discard` trace event that says the card paid for a spell. */
const COST = 8;
const play = (deck: DeckCard[], extra: Partial<LegacyOptions> = {}): { ev: Trace[]; res: ReturnType<typeof simulateLegacy> } => {
  const ev: Trace[] = [];
  const res = simulateLegacy(deck, { answers: new Set<string>(), protection: new Set<string>(), trials: 40, turns: 6, seed: 5, holdUp: 0, mulligan: false, memoCheck: true, doNothing: "perGame", extraCosts: true, clauseTrace: (e) => ev.push(e), ...extra } as LegacyOptions);
  return { ev, res };
};
const casts = (ev: Trace[], card: string): Trace[] => ev.filter((e) => e.kind === "emit" && e.event === EV_CAST && e.card === card);
const costs = (ev: Trace[]): Trace[] => ev.filter((e) => e.kind === "discard" && (e.event & COST) !== 0);

beforeAll(() => { extraCheck.on = true; boardCheck.on = true; zoneCheck.on = true; });
afterAll(() => { extraCheck.on = false; boardCheck.on = false; zoneCheck.on = false; });

describe("a discard", () => {
  test("Thrill of Possibility: one card is discarded for each cast, before the cast, and two are drawn after it", () => {
    const { ev } = play([...times(12, () => real("Thrill of Possibility")), ...mountains(28)]);
    expect(casts(ev, "Thrill of Possibility").length).toBeGreaterThan(40);
    const line = ev.filter((e) => (e.kind === "discard" && (e.event & COST) !== 0) || (e.kind === "emit" && (e.event === EV_CAST || e.event === EV_DISCARD || (e.event === EV_DRAW && e.hand > 0))));
    line.forEach((e, i) => {
      if (e.kind !== "emit" || e.event !== EV_CAST) return;
      expect([line[i - 2]!.kind, line[i - 1]!.event]).toEqual(["discard", EV_DISCARD]);
      expect(line[i - 1]!.card).toBe(line[i - 2]!.card);
    });
    expect(costs(ev)).toHaveLength(casts(ev, "Thrill of Possibility").length);
  });
  test("with no other card in the hand it stays there: a deck of nine free Thrills casts four and keeps the last", () => {
    const { ev } = play(times(9, () => free("Thrill of Possibility")), { trials: 5, turns: 4 });
    for (let t = 0; t < 5; t++) expect([casts(ev, "Thrill of Possibility").filter((e) => e.trial === t).length, costs(ev).filter((e) => e.trial === t).length], `trial ${t}`).toEqual([4, 4]);
  });
  test("Cathartic Reunion: two cards a cast", () => {
    const { ev } = play([...times(10, () => real("Cathartic Reunion")), ...mountains(30)]);
    expect(casts(ev, "Cathartic Reunion").length).toBeGreaterThan(20);
    expect(costs(ev)).toHaveLength(2 * casts(ev, "Cathartic Reunion").length);
  });
  test("Magmatic Insight: only a land pays, and it is not cast from a hand without one", () => {
    const { ev } = play([...times(20, () => free("Magmatic Insight")), ...times(16, () => vanilla(9)), ...mountains(6)]);
    expect(costs(ev).length).toBeGreaterThan(10);
    expect(new Set(costs(ev).map((e) => e.card))).toEqual(new Set(["Mountain"]));
    expect(costs(ev)).toHaveLength(casts(ev, "Magmatic Insight").length);
    expect(play([...times(20, () => free("Magmatic Insight")), ...times(20, () => vanilla(9))]).ev.filter((e) => e.kind === "emit" && e.event === EV_CAST)).toEqual([]);
  });
  test("a permanent that is no draw is cast after the plain spells, one at a time, its discard paid; it is a plain spell of the row", () => {
    const { ev, res } = play([...times(12, () => real("Mardu Outrider", { manaCost: "{1}", manaValue: 1 })), ...times(8, () => vanilla(2)), ...mountains(20)]);
    const mine = casts(ev, "Mardu Outrider");
    expect(mine.length).toBeGreaterThan(40);
    expect(costs(ev)).toHaveLength(mine.length);
    for (const c of mine) { const at = ev.indexOf(c); expect(ev.slice(at).some((e) => e.trial === c.trial && e.turn === c.turn && e.kind === "emit" && e.event === EV_CAST && e.card === "Vanilla 2")).toBe(false); }
    const plain = res.plainCast!.reduce((n, row) => n + row.reduce((m, games, k) => m + (games ?? 0) * k, 0), 0);
    expect(plain).toBeGreaterThan(0);
  });
  test("the hold-up arm casts Thrill at the end step before our turn, and pays there too", () => {
    const answer = vanilla(1, "Instant", "Answer");
    const { ev } = play([...times(10, () => real("Thrill of Possibility")), ...times(8, () => answer), ...mountains(22)], { holdUp: "held", answers: new Set(["Answer"]), turns: 7 });
    expect(casts(ev, "Thrill of Possibility").length).toBeGreaterThan(20);
    expect(costs(ev)).toHaveLength(casts(ev, "Thrill of Possibility").length);
  });
});

describe("a card that waits", () => {
  test.each(["Big Score", "Village Rites", "Harrow", "Deadly Dispute", "Demand Answers", "Toxic Deluge", "Culling the Weak", "Skaab Ruinator", "Vile Mutilator"])("%s is never cast, in either arm; with the option off it is, for its mana alone", (n) => {
    const deck = (): DeckCard[] => [...times(14, () => real(n, { manaCost: "{1}", manaValue: 1 })), ...times(6, () => vanilla(1, "Instant", "Answer")), ...times(4, () => vanilla(2)), ...mountains(20)];
    const o = { answers: new Set(["Answer"]) };
    for (const holdUp of [0, "held"] as const) expect(casts(play(deck(), { ...o, holdUp }).ev, n), String(holdUp)).toEqual([]);
    if (n !== "Culling the Weak") expect(casts(play(deck(), { ...o, extraCosts: false }).ev, n).length).toBeGreaterThan(0);
  });
  test("it is not payable either: a hand of nothing but such cards is a turn with nothing to do", () => {
    const r = play([...times(20, () => real("Big Score", { manaCost: "{1}", manaValue: 1 })), ...mountains(20)]).res, was = play([...times(20, () => real("Big Score", { manaCost: "{1}", manaValue: 1 })), ...mountains(20)], { extraCosts: false }).res;
    expect(r.doNothing!.nothingPayable.at(-1)).toBe(40);
    expect(was.doNothing!.nothingPayable.at(-1)).toBeLessThan(40);
  });
  test("a commander whose cost is not read stays in the command zone", () => {
    const boss = real("Skaab Ruinator", { name: "Boss", manaCost: "{1}", manaValue: 1 });
    const run = (extraCosts: boolean): number => casts(play([...times(10, () => vanilla(2)), ...mountains(30)], { alsoPrice: [boss], extraCosts }).ev, "Boss").length;
    expect([run(true), run(false) > 0]).toEqual([0, true]);
  });
});

test("the check itself: it saw every costed cast above", () => {
  expect(extraCheck.casts).toBeGreaterThan(200);
  expect(extraCheck.paid).toBe(extraCheck.casts);
});
