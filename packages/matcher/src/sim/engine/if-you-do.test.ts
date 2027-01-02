/** A CONDITION INSIDE AN EFFECT, AND "YOU MAY ... IF YOU DO" (#1993): "Draw a card. If a graveyard has twenty or more cards in it, draw three cards instead", "you may pay {X}, where X is less than or equal to the amount of life you gained. If you do, draw X cards". Real rows, derived in memory from Mongo text and clauses (`__fixtures__/if-you-do-cards.json`), some for another cost. The checks of the engine are on in every game, so each condition is worked out a second time from the printed cards (`byThePrint`). */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { DeckCard } from "../../types.js";
import { countCheck } from "./counts.js";
import { EV_CAST, EV_CREATE_TOKEN, EV_DRAW, EV_ENTERS } from "./events.js";
import { boardCheck, cycleCheck, extraCheck, simulateLegacy, tokenCheck, zoneCheck, type LegacyOptions } from "./legacy.js";

const fx = JSON.parse(readFileSync(new URL("./__fixtures__/if-you-do-cards.json", import.meta.url), "utf8")) as Record<string, DeckCard>;
const real = (n: string, over: Record<string, unknown> = {}): DeckCard => { const d = structuredClone(fx[n]!); d.card = { ...d.card, ...over } as never; return d; };
/** The card for so much generic mana. */
const cheap = (n: string, mv = 1): DeckCard => real(n, { manaCost: `{${mv}}`, manaValue: mv });
const times = (n: number, f: (i: number) => DeckCard): DeckCard[] => Array.from({ length: n }, (_, i) => f(i));
const LETTER: Record<string, string> = { Swamp: "B", Mountain: "R", Forest: "G", Island: "U", Plains: "W" };
const land = (name: string): DeckCard => ({ card: { name, typeLine: `Basic Land — ${name}`, oracleText: `({T}: Add {${LETTER[name]}}.)`, keywords: [], colors: [], colorIdentity: [], producedMana: [LETTER[name]], manaValue: 0, manaCost: "", layout: "normal" }, tags: null }) as unknown as DeckCard;
const other = (i: number): DeckCard => { const d = land("Island"); d.card = { ...d.card, name: `Isle ${i}`, typeLine: "Land — Island" } as never; return d; };
const spell = (mv: number, name = `Bear ${mv}`, typeLine = "Creature — Bear", toughness = "2"): DeckCard => ({ card: { name, typeLine, oracleText: "", keywords: [], colors: [], colorIdentity: [], manaValue: mv, manaCost: `{${mv}}`, power: "1", toughness, layout: "normal" }, tags: null }) as unknown as DeckCard;
/** A card no game casts. */
const idle = (): DeckCard => spell(14, "Far Rite", "Sorcery");
/** A card with one clause that runs, in Mongo's form. */
const made = (name: string, typeLine: string, oracleText: string, unit: Record<string, unknown>, mv = 1): DeckCard => ({ card: { ...spell(mv, name, typeLine).card, oracleText }, tags: { abilities: [], units: [{ clause: 1, read: { complete: true, unread: [] }, ...unit }] } }) as unknown as DeckCard;
const does = (op: string, n: number, i = 0): DeckCard => made(`${op} ${n}${i}`, "Sorcery", `${op} ${n}.`, { kind: "spell", steps: [{ op, amount: { fixed: n } }] });
const gains = (n: number, i = 0): DeckCard => made(`Balm ${n}${i}`, "Sorcery", `You gain ${n} life.`, { kind: "spell", steps: [{ op: "gain-life", amount: { fixed: n } }] });
type Trace = Parameters<NonNullable<LegacyOptions["clauseTrace"]>>[0];
const play = (deck: DeckCard[], extra: Partial<LegacyOptions> = {}): { ev: Trace[]; res: ReturnType<typeof simulateLegacy> } => {
  const ev: Trace[] = [];
  return { ev, res: simulateLegacy(deck, { answers: new Set<string>(), protection: new Set<string>(), trials: 12, turns: 7, seed: 5, holdUp: 0, mulligan: false, memoCheck: true, reportUnhandled: true, clauseTrace: (e) => ev.push(e), ...extra }) };
};
const of = (ev: Trace[], kind: string, event?: number, card?: string): Trace[] => ev.filter((e) => e.kind === kind && (event === undefined || e.event === event) && (card === undefined || e.card === card));
const fired = (ev: Trace[], clause: string): Trace[] => ev.filter((e) => e.kind === "fire" && e.clause === clause);
const steps = (ev: Trace[], clause: string, op: string): Trace[] => ev.filter((e) => e.kind === "step" && e.clause === clause && e.card === op);
const key = (e: Trace): string => `${e.trial}:${e.turn}`;
/** The turn a card entered, by game. */
const came = (ev: Trace[], card: string): Map<number, number> => new Map(of(ev, "emit", EV_ENTERS, card).map((e) => [e.trial, e.turn]));

const CHECKS = [countCheck, extraCheck, boardCheck, zoneCheck, tokenCheck, cycleCheck];
beforeAll(() => { for (const c of CHECKS) c.on = true; });
afterAll(() => { for (const c of CHECKS) c.on = false; });

/** What happened from each time the clause began to do something until it was done. */
const runs = (ev: Trace[], clause: string): Trace[][] => {
  const out: Trace[][] = [];
  for (let i = 0; i < ev.length; i++) {
    if (ev[i]!.kind !== "step" || ev[i]!.clause !== clause) continue;
    let j = i; while (j < ev.length && ev[j]!.kind !== "resolve-end" && !(ev[j]!.kind === "emit" && ev[j]!.event === EV_CAST) && !(ev[j]!.kind === "step" && ev[j]!.clause !== clause) && ev[j]!.trial === ev[i]!.trial && ev[j]!.turn === ev[i]!.turn) j++;
    out.push(ev.slice(i, j));
    i = j - 1;
  }
  return out;
};
const DRAW = (r: Trace[]): number => of(r, "emit", EV_DRAW).length;

describe("h: instead, unless, beside a token", () => {
  test("Visions of Beyond: one card, three with twenty cards in the graveyard, and it is none of them itself", () => {
    const id = "Visions of Beyond#1", deck = [...times(20, () => real("Visions of Beyond")), ...times(12, (i) => does("mill", 3 + (i % 5), i)), ...times(24, () => land("Island")), ...times(34, idle)];
    const r = runs(play(deck, { turns: 10, trials: 20 }).ev, id).map((x) => ({ gy: x[0]!.gy, drew: DRAW(x) }));
    expect(r.filter((x) => x.drew === 1).length).toBeGreaterThan(5);
    expect(r.filter((x) => x.drew === 3).length).toBeGreaterThan(5);
    // It lies in the graveyard as its clause runs here, and is still on the stack by the rules (CR 608.2n).
    for (const x of r) expect(x.drew, `${x.gy}`).toBe(x.gy - 1 >= 20 ? 3 : 1);
    expect(r.some((x) => x.gy === 20)).toBe(true);
  });
  test("Dark Dabbling: a card each time, from turn four on, and before that beside a creature of ours", () => {
    const id = "Dark Dabbling#1", deck = (rest: DeckCard[]): DeckCard[] => [...times(10, () => cheap("Dark Dabbling")), ...times(20, () => land("Swamp")), ...rest];
    const alone = runs(play(deck(times(10, idle))).ev, id), beside = play(deck(times(10, () => spell(1)))).ev, early = runs(beside, id).filter((r) => r[0]!.turn < 4);
    expect(alone.length).toBeGreaterThan(10);
    expect(Math.min(...alone.map((r) => r[0]!.turn))).toBe(4);
    for (const r of alone) expect(DRAW(r)).toBe(1);
    expect(early.length).toBeGreaterThan(5);
    const bears = of(beside, "emit", EV_ENTERS, "Bear 1");
    for (const r of early) expect(bears.some((e) => e.trial === r[0]!.trial && beside.indexOf(e) < beside.indexOf(r[0]!))).toBe(true);
  });
  test("Dark Dabbling: a creature token is a creature", () => {
    const deck = [...times(10, () => cheap("Dark Dabbling")), ...times(8, () => cheap("Increasing Devotion")), ...times(12, () => land("Swamp")), ...times(8, () => land("Plains"))];
    expect(runs(play(deck).ev, "Dark Dabbling#1").filter((r) => r[0]!.turn < 4).length).toBeGreaterThan(3);
  });
  test("Transpose: a card, a card away and a life; not with ten life left", () => {
    const id = "Transpose#1", deck = (n: number): DeckCard[] => [...times(10, () => cheap("Transpose")), ...times(20, () => land("Swamp")), ...times(8, (i) => does("lose-life", n, i)), ...times(6, idle)];
    const r = runs(play(deck(1)).ev, id);
    expect(r.length).toBeGreaterThan(10);
    for (const x of r) { expect(DRAW(x)).toBe(1); expect(of(x, "discard").length).toBe(1); expect(of(x, "step").map((e) => e.card)).toEqual(["draw", "discard", "lose-life"]); }
    const low = play(deck(30), { turns: 9 }).ev, lost = low.filter((e) => e.kind === "step" && e.card === "lose-life" && e.clause!.startsWith("lose-life 30"));
    expect(lost.length).toBeGreaterThan(1);
    for (const e of steps(low, id, "draw")) expect(e.life).toBeGreaterThan(10);
  });
  test("Ajani's Chosen: a Cat for each enchantment, and no Aura moves", () => {
    const { ev } = play([...times(6, () => cheap("Ajani's Chosen")), ...times(10, (i) => spell(1, `Veil ${i}`, "Enchantment")), ...times(20, () => land("Plains"))]), id = "Ajani's Chosen#1";
    expect(fired(ev, id).length).toBeGreaterThan(20);
    expect(of(ev, "emit", EV_CREATE_TOKEN).length).toBe(steps(ev, id, "create").length);
    expect(steps(ev, id, "create").length).toBe(fired(ev, id).length);
  });
  test("Increasing Devotion: five Humans; Finale of Glory: as many Soldiers as its X", () => {
    const five = runs(play([...times(8, () => cheap("Increasing Devotion")), ...times(20, () => land("Plains"))]).ev, "Increasing Devotion#1");
    expect(five.length).toBeGreaterThan(8);
    for (const r of five) expect(of(r, "emit", EV_CREATE_TOKEN).length).toBe(5);
    const x = runs(play([...times(8, () => real("Finale of Glory")), ...times(20, () => land("Plains"))], { turns: 8 }).ev, "Finale of Glory#1");
    expect(x.length).toBeGreaterThan(5);
    // {X}{W}{W} with a land a turn.
    const made_ = x.map((r) => r[0]!.turn - 2 - of(r, "emit", EV_CREATE_TOKEN).length);
    expect(Math.min(...made_)).toBe(0);
    expect(made_.filter((n) => n === 0).length).toBeGreaterThan(made_.length / 2);
    expect(Math.max(...x.map((r) => of(r, "emit", EV_CREATE_TOKEN).length))).toBeGreaterThan(2);
  });
  test("Chart a Course: two cards and, for nobody attacks, one away; Sazacap's Brew: two cards for the one it costs", () => {
    const course = runs(play([...times(8, () => cheap("Chart a Course")), ...times(20, () => land("Island")), ...times(6, idle)]).ev, "Chart a Course#1");
    expect(course.length).toBeGreaterThan(8);
    for (const r of course) { expect(DRAW(r)).toBe(2); expect(of(r, "discard").length).toBe(1); }
    const brew = runs(play([...times(8, () => cheap("Sazacap's Brew")), ...times(20, () => land("Mountain")), ...times(6, idle)]).ev, "Sazacap's Brew#3");
    expect(brew.length).toBeGreaterThan(8);
    for (const r of brew) expect(DRAW(r)).toBe(2);
  });
});
