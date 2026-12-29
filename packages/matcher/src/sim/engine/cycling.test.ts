/** CYCLING (#1993; CR 702.29; the option `cycling`). The cards are real rows from Mongo (`__fixtures__/cycling-cards.json`), their tags derived in memory with the cycling records of DERIVE 649. The engine's checks are on in every game. */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import type { DeckCard } from "../../types.js";
import { manaTags } from "../../mana-test-support.js";
import { countCheck } from "./counts.js";
import { cyclerOf } from "./cycling.js";
import { EV_CAST, EV_DISCARD, EV_DRAW } from "./events.js";
import { boardCheck, cycleCheck, extraCheck, simulateLegacy, tokenCheck, zoneCheck, type Cycled, type LegacyOptions } from "./legacy.js";
import { heldUpCheck } from "./legacy-support.js";

vi.setConfig({ testTimeout: 60_000 });
const fx = JSON.parse(readFileSync(new URL("./__fixtures__/cycling-cards.json", import.meta.url), "utf8")) as Record<string, unknown>;
const tokenFx = JSON.parse(readFileSync(new URL("./__fixtures__/creature-token-cards.json", import.meta.url), "utf8")) as Record<string, unknown>;
const real = (n: string, over: Record<string, unknown> = {}): DeckCard => { const d = structuredClone(fx[n]) as DeckCard; d.card = { ...d.card, ...over } as never; return d; };
const times = (n: number, f: (i: number) => DeckCard): DeckCard[] => Array.from({ length: n }, (_, i) => f(i));
const land = (name: string, color: string): DeckCard => ({ card: { name, typeLine: `Basic Land — ${name}`, oracleText: `({T}: Add {${color}}.)`, keywords: [], colors: [], colorIdentity: [color], producedMana: [color], manaValue: 0, manaCost: "", layout: "normal" }, tags: null }) as unknown as DeckCard;
const swamps = (n: number): DeckCard[] => times(n, () => land("Swamp", "B"));
const spell = (mv: number, name = `Spell ${mv}`, typeLine = "Creature — Bear", manaCost = `{${mv}}`): DeckCard => ({ card: { name, typeLine, oracleText: "", keywords: [], colors: [], colorIdentity: [], manaValue: mv, manaCost, power: "1", toughness: "1", layout: "normal" }, tags: null }) as unknown as DeckCard;
const dear = (n: number): DeckCard[] => times(n, (i) => spell(12, `Dear ${i}`));

type Trace = Parameters<NonNullable<LegacyOptions["clauseTrace"]>>[0];
const play = (deck: DeckCard[], extra: Partial<LegacyOptions> = {}): { ev: Trace[]; cycles: Cycled[]; res: ReturnType<typeof simulateLegacy> } => {
  const ev: Trace[] = [], cycles: Cycled[] = [];
  cycleCheck.seen = (c) => cycles.push(c);
  let res: ReturnType<typeof simulateLegacy>;
  try { res = simulateLegacy(deck, { answers: new Set<string>(), protection: new Set<string>(), trials: 80, turns: 8, seed: 5, holdUp: 0, mulligan: false, memoCheck: true, reportUnhandled: true, cycling: true, clauseTrace: (e) => ev.push(e), ...extra }); } finally { cycleCheck.seen = null; }
  return { ev, cycles, res };
};
const paidWith = (ev: Trace[], card: string): Trace[] => ev.filter((e) => e.kind === "discard" && e.event === 8 && e.card === card);

beforeAll(() => { countCheck.on = true; extraCheck.on = true; boardCheck.on = true; zoneCheck.on = true; heldUpCheck.on = true; tokenCheck.on = true; cycleCheck.on = true; });
afterAll(() => { countCheck.on = false; extraCheck.on = false; boardCheck.on = false; zoneCheck.on = false; heldUpCheck.on = false; tokenCheck.on = false; cycleCheck.on = false; });

describe("what a card's cycling is", () => {
  test.each<[string, unknown]>([["Barren Moor", { total: 1, pips: [4] }], ["Irrigated Farmland", { total: 2 }], ["Reconnaissance Mission", { total: 2 }], ["Decree of Pain", { total: 5 }]])("%s draws a card for its cost", (n, cost) => {
    expect(cyclerOf(real(n))).toMatchObject({ cost, def: { card: n, steps: [{ op: "draw", amount: { fixed: 1 } }] } });
  });
  test("one that searches, one with an {X}, and a card that only hears a discard have none", () => {
    for (const n of ["Ash Barrens", "Valley Rannet", "Angel of the Ruins", "Shark Typhoon", "Drake Haven", "Glint-Horn Buccaneer"]) expect(cyclerOf(real(n)), n).toBeUndefined();
  });
  test("only the face the card shows in the hand", () => {
    const d = real("Barren Moor"); d.tags = { ...d.tags!, faces: [{ face: 1, keywords: d.tags!.faces![0]!.keywords }] };
    expect(cyclerOf(d)).toBeUndefined();
  });
});

describe("a land is cycled with the mana that is left", () => {
  const deck = (moors = 14): DeckCard[] => [...times(moors, () => real("Barren Moor")), ...swamps(16), ...dear(20)];
  test("it is discarded for its cost and one card is drawn, each time; without the option it stays", () => {
    const { ev, cycles } = play(deck());
    expect(cycles.length).toBeGreaterThan(100);
    expect(paidWith(ev, "Barren Moor")).toHaveLength(cycles.length);
    for (const d of paidWith(ev, "Barren Moor")) {
      const next = ev.slice(ev.indexOf(d) + 1).filter((e) => e.kind === "emit").slice(0, 2);
      expect(next.map((e) => [e.event, e.trial, e.turn])).toEqual([[EV_DISCARD, d.trial, d.turn], [EV_DRAW, d.trial, d.turn]]);
    }
    const off = play(deck(), { cycling: false });
    expect([off.cycles.length, paidWith(off.ev, "Barren Moor").length]).toEqual([0, 0]);
  });
  test("a land for the next turn stays in hand until six lands are out; then the last one goes", () => {
    const { cycles } = play(deck(), { turns: 10 });
    const early = cycles.filter((c) => c.board.length < 6), late = cycles.filter((c) => c.board.length >= 6);
    expect([early.length > 50, late.length > 40]).toEqual([true, true]);
    for (const c of early) expect(c.lands.length, JSON.stringify(c)).toBeGreaterThanOrEqual(2);
    expect(Math.min(...early.map((c) => c.lands.length))).toBe(2);
    expect(late.some((c) => c.lands.length === 1)).toBe(true);
  });
  test("of two for the same cost, the land the pilot would play next stays", () => {
    // Every spell asks for red, and only Canyon Slough makes it: while none is out, a Fetid Pools beside it goes.
    const { cycles } = play([...times(9, () => real("Canyon Slough")), ...times(9, () => real("Fetid Pools")), ...swamps(14), ...times(18, (i) => spell(12, `Red ${i}`, "Creature — Bear", "{10}{R}{R}"))]);
    const both = cycles.filter((c) => c.lands.includes("Canyon Slough") && c.lands.includes("Fetid Pools") && !c.board.includes("Canyon Slough"));
    expect(both.length).toBeGreaterThan(5);
    for (const c of both) if (c.lands.filter((n) => n === "Canyon Slough").length === 1) expect(c.card, JSON.stringify(c)).toBe("Fetid Pools");
  });
  test("what is out already is not asked of the land that stays", () => {
    // Every spell asks for red and for blue: with a Slough out and no Pools, the Pools stays and a Slough goes.
    const { cycles } = play([...times(9, () => real("Canyon Slough")), ...times(9, () => real("Fetid Pools")), ...swamps(14), ...times(18, (i) => spell(12, `Two ${i}`, "Creature — Bear", "{10}{R}{U}"))]);
    for (const [has, wants] of [["Canyon Slough", "Fetid Pools"], ["Fetid Pools", "Canyon Slough"]] as const) {
      const both = cycles.filter((c) => c.lands.includes(has) && c.lands.filter((n) => n === wants).length === 1 && c.board.includes(has) && !c.board.includes(wants));
      expect(both.length).toBeGreaterThan(5);
      for (const c of both) expect(c.card, JSON.stringify(c)).toBe(has);
    }
  });
  test("the cheaper cycling first", () => {
    const { cycles } = play([...times(9, () => real("Canyon Slough")), ...times(9, () => real("Barren Moor")), ...swamps(14), ...dear(18)]);
    const both = cycles.filter((c) => c.lands.includes("Canyon Slough") && c.lands.includes("Barren Moor"));
    expect(both.length).toBeGreaterThan(20);
    for (const c of both) expect(c.card, JSON.stringify(c)).toBe("Barren Moor");
    expect(cycles.some((c) => c.card === "Canyon Slough")).toBe(true);
  });
  test("a turn that only cycles is a turn that did something", () => {
    const { cycles, res } = play(deck(), { doNothing: "perGame" });
    const code = (c: Cycled): number => res.doNothingGames![c.turn - 1]![c.trial]!;
    expect(cycles.map(code).every((n) => n === 0)).toBe(true);
  });
  test("after a spell of X tokens, which takes all the mana (`cycleCheck` throws)", () => {
    const wastes = tokenFx["Secure the Wastes"] as DeckCard;
    const { ev, cycles } = play([...times(12, () => real("Irrigated Farmland")), ...times(18, () => land("Plains", "W")), ...times(10, () => structuredClone(wastes)), ...dear(10)], { tokens: true });
    expect(cycles.length).toBeGreaterThan(10);
    expect(ev.some((e) => e.kind === "emit" && e.event === EV_CAST && e.card === "Secure the Wastes")).toBe(true);
  });
  test("a spell the mana would cast comes first (`cycleCheck` throws)", () => {
    const { cycles } = play([...times(14, () => real("Barren Moor")), ...swamps(16), ...times(20, (i) => spell(2, `Bear ${i}`))]);
    expect(cycles.length).toBeGreaterThan(20);
  });
  test("a card it draws is cast, and a drawn land that can still be played is", () => {
    // No other land than these: a hand of one Moor plays it, and what a later one draws is seen by the turn's steps.
    const { ev, cycles } = play([...times(14, () => real("Barren Moor")), ...swamps(16), ...times(20, (i) => spell(1, `Bear ${i}`))]);
    const same = cycles.filter((c) => ev.some((e) => e.kind === "emit" && e.trial === c.trial && e.turn === c.turn && e.card.startsWith("Bear") && ev.indexOf(e) > ev.findIndex((d) => d.kind === "discard" && d.trial === c.trial && d.turn === c.turn)));
    expect(same.length).toBeGreaterThan(5);
  });
  test("not from an empty library", () => {
    const { cycles } = play([...times(6, () => real("Barren Moor")), ...swamps(6)], { turns: 10 });
    expect(cycles.length).toBeGreaterThan(20);
    for (const c of cycles) expect(c.library).toBeGreaterThan(0);
  });
});

const answer = (): DeckCard => ({ ...spell(2, "Answer", "Instant", "{1}{B}"), tags: manaTags([]) }) as DeckCard;
describe("the arm that holds an answer up", () => {
  const deck = (): DeckCard[] => [...times(20, () => real("Barren Moor")), ...swamps(16), ...times(8, answer), ...dear(6)];
  const answers = new Set(["Answer"]);
  test("cycles in its turn only with mana the answer does not need, and with the rest at the end step before ours", () => {
    const { ev, cycles } = play(deck(), { holdUp: "held", answers });
    const late = cycles.filter((c) => c.late), main = cycles.filter((c) => !c.late);
    expect([late.length > 20, main.length > 20]).toEqual([true, true]);
    expect(paidWith(ev, "Barren Moor")).toHaveLength(cycles.length);
    for (const c of late) if (c.board.length < 6) expect(c.lands.length).toBeGreaterThanOrEqual(2);
    // Every land here makes one mana, and it pays once: in our turn or at the end step after it.
    for (const c of cycles) expect(cycles.filter((d) => d.trial === c.trial && d.turn === c.turn).length).toBeLessThanOrEqual(c.board.length);
    // The payment is asked again, the answer kept, by code that shares nothing with the engine's (`cycleCheck.paid`).
    expect(cycleCheck.paid).toBeGreaterThan(0);
    expect(ev.some((e) => e.kind === "discard" && e.event === 8 && e.card === "Answer")).toBe(false);
  });
});
