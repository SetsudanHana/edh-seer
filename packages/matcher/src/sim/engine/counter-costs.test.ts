/** THE ENGINE PAYS WITH LOYALTY AND WITH COUNTERS (#1993; owner ruling 2026-12-31). Real rows from Mongo at DERIVE 649 (`__fixtures__/counter-cost-cards.json`); the basics and the edited cards are hand-made and say so. Every game runs with the engine's own checks on.
 *  The rules: CR 606.3 and 606.4 (one loyalty ability a turn of each permanent, its cost the counters its symbol says), CR 606.6 (never more than it has), CR 306.5b and 122.6 (what it enters with), CR 704.5i and 704.5f (at 0 it goes). */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { DeckCard } from "../../types.js";
import { planCard } from "./clause-plan.js";
import { deathsOf } from "./half-card.js";
import { readCard } from "./more-triggers.js";
import { withTokens } from "./tokens.js";
import { EV_CAST, EV_COUNTER_ADDED } from "./events.js";
import { boardCheck, extraCheck, simulateLegacy, tokenCheck, zoneCheck, type LegacyOptions } from "./legacy.js";

const fx = JSON.parse(readFileSync(new URL("./__fixtures__/counter-cost-cards.json", import.meta.url), "utf8")) as Record<string, unknown>;
const real = (n: string): DeckCard => structuredClone(fx[n]) as DeckCard;
/** The card for {1}, so that only its abilities are asked about. Hand-made. */
const cheap = (n: string, manaCost = "{1}", manaValue = 1): DeckCard => { const c = real(n); return { ...c, card: { ...c.card, manaCost, manaValue } } as DeckCard; };
const basic = (name: string, c: string): DeckCard => ({ card: { name, typeLine: `Basic Land — ${name}`, oracleText: `({T}: Add {${c}}.)`, keywords: [], colors: [], colorIdentity: [c], producedMana: [c], manaValue: 0, manaCost: "", layout: "normal" }, tags: null }) as unknown as DeckCard;
const lands = (n: number, ...of: readonly (readonly [string, string])[]): DeckCard[] => Array.from({ length: n }, (_, i) => basic(...of[i % of.length]!));
const W = ["Plains", "W"] as const, U = ["Island", "U"] as const, B = ["Swamp", "B"] as const, G = ["Forest", "G"] as const, R = ["Mountain", "R"] as const;

type Trace = Parameters<NonNullable<LegacyOptions["clauseTrace"]>>[0];
const TRIALS = 12, TURNS = 9;
const play = (deck: DeckCard[], name: string, extra: Partial<LegacyOptions> = {}): Trace[] => {
  const out: Trace[] = [];
  simulateLegacy(deck, { answers: new Set<string>(), protection: new Set<string>(), trials: TRIALS, turns: TURNS, seed: 5, mulligan: false, memoCheck: true, forceTurn: 1, forceName: name, clauseTrace: (e: Trace) => { out.push(e); }, ...extra } as LegacyOptions);
  return out;
};
/** How often each clause's step ran on each turn, the same in every game or the test fails. */
const perTurn = (ev: readonly Trace[], clause: string, op: string, trials = TRIALS): number[] => {
  const rows = Array.from({ length: trials }, (_, t) => Array.from({ length: TURNS }, (_, n) => ev.filter((e) => e.kind === "step" && e.trial === t && e.turn === n + 1 && e.clause === clause && e.card === op).length));
  for (const r of rows) expect(r).toEqual(rows[0]);
  return rows[0]!;
};
const alone = (n: string, l: DeckCard[], extra: Partial<LegacyOptions> = {}, card = real(n)): Trace[] => play([card, ...l], n, extra);
type Rows = { unhandled?: { card: string; clause: number; reason: string }[] };
const notRun = (deck: DeckCard[], card: string): [number, string][] => (simulateLegacy(deck, { answers: new Set<string>(), protection: new Set<string>(), trials: 1, turns: 1, seed: 5, reportUnhandled: true } as LegacyOptions) as unknown as Rows).unhandled!.filter((r) => r.card === card).map((r) => [r.clause, r.reason]);

const checks = [zoneCheck, boardCheck, extraCheck, tokenCheck];
beforeAll(() => { for (const c of checks) c.on = true; });
afterAll(() => { for (const c of checks) c.on = false; });

describe("loyalty", () => {
  test("Elspeth, Sun's Champion: three Soldiers on the turn she is cast and on every turn after it, once a turn", () => {
    expect(perTurn(alone("Elspeth, Sun's Champion", lands(39, W)), "Elspeth, Sun's Champion#1", "create")).toEqual([0, 0, 0, 0, 0, 1, 1, 1, 1]);
  });
  test("Ob Nixilis Reignited: a card a turn; his removal and his emblem, never used, do not refuse him", () => {
    const ev = alone("Ob Nixilis Reignited", lands(39, B));
    expect(perTurn(ev, "Ob Nixilis Reignited#1", "draw")).toEqual([0, 0, 0, 0, 1, 1, 1, 1, 1]);
    expect(new Set(ev.filter((e) => e.kind === "step").map((e) => e.clause))).toEqual(new Set(["Ob Nixilis Reignited#1"]));
  });
  test("the life his draw costs stops at the floor: from 40 to 10, then never", () => {
    const ev = alone("Ob Nixilis Reignited", lands(98, B), { turns: 40, trials: 2 });
    expect(Math.min(...ev.map((e) => e.life))).toBe(10);
    expect(ev.filter((e) => e.kind === "step" && e.trial === 0 && e.card === "draw").length).toBe(30);
  });
  test("Jace Beleren draws with both: the one that adds loyalty is used, and never the other", () => {
    const ev = alone("Jace Beleren", lands(39, U));
    expect(perTurn(ev, "Jace Beleren#1", "draw")).toEqual([0, 0, 1, 1, 1, 1, 1, 1, 1]);
    expect(perTurn(ev, "Jace Beleren#2", "draw").every((n) => n === 0)).toBe(true);
  });
  test("Elspeth Tirel: the Soldiers before the life, twice from four loyalty; at none she is gone", () => {
    const ev = alone("Elspeth Tirel", lands(39, W));
    expect(perTurn(ev, "Elspeth Tirel#2", "create")).toEqual([0, 0, 0, 0, 1, 1, 0, 0, 0]);
    expect(perTurn(ev, "Elspeth Tirel#1", "gain-life").every((n) => n === 0)).toBe(true);
    expect(zoneCheck.board.some((p) => p.card?.name === "Elspeth Tirel")).toBe(false);
  });
  test("a cost is never more than what is there: Mu Yanling draws two once, from five to two, and stays", () => {
    expect(perTurn(alone("Mu Yanling", lands(39, U)), "Mu Yanling#2", "draw").reduce((a, b) => a + b, 0)).toBe(1);
    expect(zoneCheck.board.find((p) => p.card?.name === "Mu Yanling")?.counters).toEqual({ loyalty: 2 });
  });
  test("Professor Dellian Fel: the draw for no loyalty before the life that adds two", () => {
    const ev = alone("Professor Dellian Fel", lands(39, B, G));
    expect(perTurn(ev, "Professor Dellian Fel#2", "draw").slice(5)).toEqual([1, 1, 1, 1]);
    expect(perTurn(ev, "Professor Dellian Fel#1", "gain-life").every((n) => n === 0)).toBe(true);
  });
  test("Aminatou puts a card of the hand back, so she waits for the spells: none that the turn could cast goes", () => {
    const five = { card: { name: "Five Drop", typeLine: "Creature — Giant", oracleText: "", keywords: [], colors: ["G"], colorIdentity: ["G"], manaValue: 5, manaCost: "{5}", power: "5", toughness: "5", layout: "normal" }, tags: { abilities: [], units: [] } } as unknown as DeckCard;
    const out: Trace[] = [], hold: [number, number, number][] = [];
    simulateLegacy([cheap("Aminatou, the Fateshifter"), ...Array.from({ length: 9 }, () => structuredClone(five)), ...lands(30, W, U, B)], { answers: new Set<string>(), protection: new Set<string>(), trials: 60, turns: TURNS, seed: 5, mulligan: false, memoCheck: true, forceTurn: 1, forceName: "Aminatou, the Fateshifter", clauseTrace: (e: Trace) => { out.push(e); }, observe: (g: { trial: number; turn: number; landsOnBoard: number }) => { hold.push([g.trial, g.turn, g.landsOnBoard]); } } as unknown as LegacyOptions);
    const landsAt = (t: number, n: number): number => hold.find(([a, b]) => a === t && b === n)![2];
    const back = out.filter((e) => e.kind === "to-library");
    expect(back.length).toBeGreaterThan(300);
    // With five lands and no creature cast that turn, no creature goes back.
    expect(back.filter((e) => e.card === "Five Drop" && landsAt(e.trial, e.turn) >= 5 && !out.some((x) => x.kind === "emit" && x.trial === e.trial && x.turn === e.turn && x.event === EV_CAST && x.card === "Five Drop"))).toEqual([]);
  });
  test("Teferi, Temporal Pilgrim: his own trigger's loyalty counters stay on him beside the printed four", () => {
    const ev = alone("Teferi, Temporal Pilgrim", lands(39, U));
    expect(perTurn(ev, "Teferi, Temporal Pilgrim#2", "draw").slice(5)).toEqual([1, 1, 1, 1]);
    const p = zoneCheck.board.find((q) => q.card?.name === "Teferi, Temporal Pilgrim")!;
    // Cast on turn 5: one card of his own on each of five turns, and four of the draw steps after it.
    expect(p.counters).toEqual({ loyalty: 4 + 5 + 4 });
  });
  test("Xenagos: his mana and his Satyr are one use a turn between them", () => {
    const ev = play([real("Xenagos, the Reveler"), ...lands(39, R, G)], "Xenagos, the Reveler");
    const made = perTurn(ev, "Xenagos, the Reveler#2", "create");
    expect(Math.max(...made)).toBe(1);
  });
  test("one loyalty ability a turn for the permanent, its mana among them (Ugin): the draw, which adds two", () => {
    expect(perTurn(alone("Ugin, Eye of the Storms", lands(39, U)), "Ugin, Eye of the Storms#3", "draw")).toEqual([0, 0, 0, 0, 0, 0, 1, 1, 1]);
  });
  test("a discard before the draw waits for an empty hand (Nahiri)", () => {
    const spell = { card: { name: "Big Thing", typeLine: "Creature — Giant", oracleText: "", keywords: [], colors: ["R"], colorIdentity: ["R"], manaValue: 15, manaCost: "{15}", power: "9", toughness: "9", layout: "normal" }, tags: { abilities: [], units: [] } } as unknown as DeckCard;
    const ev = play([cheap("Nahiri, the Unforgiving"), ...Array.from({ length: 30 }, () => structuredClone(spell)), ...lands(9, R)], "Nahiri, the Unforgiving", { seed: 3 });
    expect(ev.filter((e) => e.kind === "step" && e.clause === "Nahiri, the Unforgiving#2").length).toBe(0);
  });
});

describe("counters", () => {
  test("Dragon's Hoard with no Dragon never draws: a counter is spent only when one arrived", () => {
    expect(perTurn(alone("Dragon's Hoard", lands(39, G)), "Dragon's Hoard#2", "draw").every((n) => n === 0)).toBe(true);
  });
  test("Dragon's Hoard draws once for each Dragon", () => {
    const dragon = { card: { name: "Small Dragon", typeLine: "Creature — Dragon", oracleText: "", keywords: [], colors: ["R"], colorIdentity: ["R"], manaValue: 1, manaCost: "{G}", power: "1", toughness: "1", layout: "normal" }, tags: { abilities: [], units: [] } } as unknown as DeckCard;
    const ev = play([real("Dragon's Hoard"), ...Array.from({ length: 9 }, () => structuredClone(dragon)), ...lands(30, G)], "Dragon's Hoard");
    let draws = 0;
    for (let t = 0; t < TRIALS; t++) {
      const of = (c: string): number => ev.filter((e) => e.kind === "step" && e.trial === t && e.clause === c).length;
      expect(of("Dragon's Hoard#2")).toBeLessThanOrEqual(of("Dragon's Hoard#1"));
      draws += of("Dragon's Hoard#2");
    }
    expect(draws).toBeGreaterThan(3);
  });
  test("Tome of Legends draws for the one page it enters with, and no more", () => {
    expect(perTurn(alone("Tome of Legends", lands(39, G)), "Tome of Legends#3", "draw").reduce((a, b) => a + b, 0)).toBe(1);
  });
  test("Mindless Automaton: two counters for a card, and a 0/0 dies of it", () => {
    expect(perTurn(alone("Mindless Automaton", lands(39, G)), "Mindless Automaton#3", "draw").reduce((a, b) => a + b, 0)).toBe(1);
    expect(zoneCheck.board.some((p) => p.card?.name === "Mindless Automaton")).toBe(false);
  });
  test("Fertilid finds two lands and is gone", () => {
    expect(perTurn(alone("Fertilid", lands(39, G)), "Fertilid#2", "search").reduce((a, b) => a + b, 0)).toBe(2);
    expect(zoneCheck.board.some((p) => p.card?.name === "Fertilid")).toBe(false);
  });
  test("Pentavus keeps its last counter: a token is not worth the creature", () => {
    expect(perTurn(alone("Pentavus", lands(39, G)), "Pentavus#2", "create").reduce((a, b) => a + b, 0)).toBe(4);
    expect(zoneCheck.board.find((p) => p.card?.name === "Pentavus")?.counters).toEqual({ "+1/+1": 1 });
  });
  test("Titan Forge: three turns of charging, then a Golem", () => {
    const ev = alone("Titan Forge", lands(39, G));
    // Cast on turn 3, charged from turn 4 (its {3} is the land's of turn 3): each fourth use is the Golem.
    expect(perTurn(ev, "Titan Forge#2", "create").reduce((a, b) => a + b, 0)).toBe(1);
    expect(perTurn(ev, "Titan Forge#1", "add-counter").reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(3);
  });
  test("Etched Monstrosity: five -1/-1 counters for three cards, once", () => {
    expect(perTurn(alone("Etched Monstrosity", lands(39, W, U, B, R, G), { trials: 40 }).filter((e) => e.trial === 0), "Etched Monstrosity#2", "draw", 1).reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(1);
  });
  test("a counter that arrives with the card is heard as one put there (CR 122.6)", () => {
    const ev = alone("Fertilid", lands(39, G)).filter((e) => e.trial === 0 && e.kind === "emit" && e.event === EV_COUNTER_ADDED);
    expect(ev.map((e) => e.card)).toEqual(["Fertilid"]);
  });
  test("beside a card that lets no counter be put (Solemnity) none is spent", () => {
    const deck = [real("Fertilid"), real("Solemnity"), ...lands(38, G)];
    expect(notRun(deck, "Fertilid")).toContainEqual([2, "declined: another card of the deck lets no counter be put"]);
    expect(play(deck, "Fertilid").filter((e) => e.kind === "step" && e.clause === "Fertilid#2")).toEqual([]);
  });
});

describe("what the pilot leaves alone, and says so", () => {
  test("a counter that keeps a creature alive is not given for life (Spike Feeder); one that does nothing else is spent on a scry (Glistener Seer)", () => {
    expect(notRun([real("Spike Feeder"), ...lands(39, G)], "Spike Feeder")).toContainEqual([3, "declined: spends a counter for a minor effect"]);
    expect(perTurn(alone("Glistener Seer", lands(39, U)), "Glistener Seer#2", "scry")).toEqual([0, 1, 1, 1, 0, 0, 0, 0, 0]);
  });
});

describe("the plan", () => {
  const plan = (c: DeckCard): ReturnType<typeof planCard> => { const dc = withTokens([readCard(c)])[0]!; return planCard(dc, false, undefined, deathsOf([dc])); };
  test("what each enters with, of the kinds it pays with", () => {
    expect(Object.fromEntries(["Elspeth, Sun's Champion", "Pentavus", "Fertilid", "Tome of Legends", "Dragon's Hoard"].map((n) => [n, plan(real(n)).enters]))).toEqual({ "Elspeth, Sun's Champion": { loyalty: 4 }, Pentavus: { "+1/+1": 5 }, Fertilid: { "+1/+1": 2 }, "Tome of Legends": { page: 1 }, "Dragon's Hoard": undefined });
  });
  test("with no printed loyalty, or a source no clause runs, nothing is paid", () => {
    const { loyalty: _l, ...card } = real("Elspeth, Sun's Champion").card as DeckCard["card"] & { loyalty?: string };
    expect(plan({ ...real("Elspeth, Sun's Champion"), card } as DeckCard).run).toEqual([]);
    const h = real("Dragon's Hoard");
    h.tags!.units = h.tags!.units!.map((u) => (u.clause === 1 ? { ...u, read: { complete: false, unread: ["cond: trigger"] } } : u));
    expect(plan(h).run.some((d) => d.activation?.counters !== undefined)).toBe(false);
  });
  test("what cannot matter does not refuse the card: an emblem of an ability never used (Koth), a win on an empty library (Jace), who may be a commander (Aminatou)", () => {
    expect(plan(real("Koth, Fire of Resistance")).run.map((d) => d.clause)).toEqual([1]);
    expect(plan(real("Jace, Wielder of Mysteries")).run.map((d) => d.clause)).toEqual([2]);
    expect(plan(real("Tezzeret, Artifice Master")).run.map((d) => d.clause)).toEqual([1]);
    expect(plan(real("Aminatou, the Fateshifter")).run.map((d) => d.clause)).toEqual([1]);
  });
  test("an X of loyalty and three counters given up with the permanent itself are not read", () => {
    expect(plan(real("Khalni Heart Expedition")).run.some((d) => d.activation !== undefined)).toBe(false);
    expect(plan(real("Chandra, Flamecaller")).run.map((d) => d.clause)).toEqual([2]);
  });
});
