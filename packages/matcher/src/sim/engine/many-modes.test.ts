/** "CHOOSE ONE OR MORE" AT OUR FIRST MAIN PHASE: Black Market Connections (#1993; owner ruling 2026-12-26; the option `tokens`). The row is the card as this tree derives it (`__fixtures__/token-cards.json`):
 *  "At the beginning of your first main phase, choose one or more —\n• Sell Contraband — Create a Treasure token. You lose 1 life.\n• Buy Information — Draw a card. You lose 2 life.\n• Hire a Mercenary — Create a 3/2 colorless Shapeshifter creature token with changeling. You lose 3 life. (It is every creature type.)"
 *  The Treasure and the card each turn, and the creature where a card in the hand or on the battlefield has a use for it (owner ruling 2026-12-27); fewer where they would leave less than 10 life, the creature given up first and the card next; the Treasure alone below that. */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import type { DeckCard } from "../../types.js";
import { CREATURE_IDLE, CREATURE_MODE, type ClauseDef } from "./clauses.js";
import { planCard } from "./clause-plan.js";
import { countCheck } from "./counts.js";
import { EV_CAST, EV_CREATE_TOKEN, EV_DISCARD, EV_DRAW, EV_ENTERS, EV_FIRST_MAIN, EV_LAND_PLAY, EV_LEAVES, EV_SACRIFICE, EV_SECOND_MAIN } from "./events.js";
import { NOTHING_DIES } from "./half-card.js";
import { boardCheck, extraCheck, simulateLegacy, tokenCheck, zoneCheck, type LegacyOptions } from "./legacy.js";
import { heldUpCheck } from "./legacy-support.js";
import { readCounting } from "./more-triggers.js";
import { moreUsed, tokenUses, usesOf, type TokenUse } from "./token-uses.js";
import { kindsMade, tokenCardOf, withTokens } from "./tokens.js";

vi.setConfig({ testTimeout: 60_000 });
const rowsIn = (f: string): Record<string, unknown> => JSON.parse(readFileSync(new URL(`./__fixtures__/${f}.json`, import.meta.url), "utf8")) as Record<string, unknown>;
const fx = { ...rowsIn("clause-run-cards"), ...rowsIn("board-count-cards"), ...rowsIn("trigger-asks-cards"), ...rowsIn("more-triggers-cards"), ...rowsIn("extra-cost-cards"), ...rowsIn("creature-token-cards"), ...rowsIn("token-cards"), ...rowsIn("type-count-cards") };
const BMC = "Black Market Connections", ID = `${BMC}#1`, TREASURE = "Treasure Token", MERCENARY = "Shapeshifter Token";
const real = (n = BMC, over: Record<string, unknown> = {}): DeckCard => { const d = structuredClone(fx[n]) as DeckCard; d.card = { ...d.card, ...over } as never; return d; };
const cheap = (): DeckCard => real(BMC, { manaCost: "{1}", manaValue: 1 });
const times = (n: number, f: (i: number) => DeckCard): DeckCard[] => Array.from({ length: n }, (_, i) => f(i));
const swamps = (n: number): DeckCard[] => times(n, () => ({ card: { name: "Swamp", typeLine: "Basic Land — Swamp", oracleText: "({T}: Add {B}.)", keywords: [], colors: [], colorIdentity: ["B"], producedMana: ["B"], manaValue: 0, manaCost: "", layout: "normal" }, tags: null }) as unknown as DeckCard);
const spell = (mv: number, name = `Spell ${mv}`): DeckCard => ({ card: { name, typeLine: "Creature — Bear", oracleText: "", keywords: [], colors: [], colorIdentity: [], manaValue: mv, manaCost: `{${mv}}`, power: "1", toughness: "1", layout: "normal" }, tags: null }) as unknown as DeckCard;

type Trace = Parameters<NonNullable<LegacyOptions["clauseTrace"]>>[0];
const options = (extra: Partial<LegacyOptions> = {}): LegacyOptions => ({ answers: new Set<string>(), protection: new Set<string>(), trials: 80, turns: 9, seed: 7, holdUp: 0, mulligan: false, memoCheck: true, tokens: true, ...extra });
const play = (deck: DeckCard[], extra: Partial<LegacyOptions> = {}): Trace[] => { const ev: Trace[] = []; simulateLegacy(deck, options({ clauseTrace: (e) => ev.push(e), ...extra })); return ev; };
/** A card that counts creatures and is never cast: a use for one. */
const use = (): DeckCard => real("Shamanic Revelation", { manaCost: "{15}", manaValue: 15 });
/** SYNTHETIC: the second clause of Shamanic Revelation alone, asking for this power. */
const strong = (power: number): DeckCard => { const d = real("Shamanic Revelation"), t = d.tags as never as { units: { clause: number; counted: { steps: { amount: { count: { stats: { value: number }[] } } }[] } }[] }; d.card = { ...d.card, oracleText: d.card.oracleText!.split("\n")[1]! }; t.units = t.units.filter((u) => u.clause === 2).map((u) => ({ ...u, clause: 1 })); t.units[0]!.counted.steps[0]!.amount.count.stats[0]!.value = power; return d; };
const plan = (dc: DeckCard, tokens = true, beside: DeckCard[] = []): ReturnType<typeof planCard> => { const r = [dc, ...beside].map(readCounting); return planCard((tokens ? withTokens(r) : r)[0]!, false, undefined, NOTHING_DIES); };
interface Use { trial: number; turn: number; from: number; to: number; draws: number; made: number; /** Creature tokens. */ born: number; /** The cards in the library as it begins. */ lib: number; steps: string; at: number; end: number }
/** Each time the ability resolves: the life before and after, the cards it draws, the Treasures it makes, and its steps. */
function uses(ev: Trace[]): Use[] {
  const out: Use[] = [];
  let start = -1;
  ev.forEach((e, i) => {
    if (e.kind === "step" && e.clause === ID && start < 0) start = i;
    if (e.kind !== "resolve-end" || e.clause !== ID) return;
    const mine = ev.slice(start, i + 1), emits = (k: number): number => mine.filter((x) => x.kind === "emit" && x.event === k).length;
    out.push({ trial: e.trial, turn: e.turn, from: mine[0]!.life, to: e.life, draws: emits(EV_DRAW), made: mine.filter((x) => x.kind === "emit" && x.event === EV_CREATE_TOKEN && x.card === TREASURE).length, born: mine.filter((x) => x.kind === "emit" && x.event === EV_CREATE_TOKEN && x.card === MERCENARY).length, lib: mine[0]!.lib, steps: mine.filter((x) => x.kind === "step").map((x) => x.card).join(), at: start, end: i });
    start = -1;
  });
  return out;
}

interface Held extends Use { hand: readonly string[]; out: readonly string[] }
/** The same with what we hold and what we have out as the creature is weighed, both kept from the events: the hand as the last main phase left it, then each draw, discard and cast. Of the second turn on. */
function held(deck: DeckCard[], extra: Partial<LegacyOptions> = {}): Held[] {
  const ev: Trace[] = [], left = new Map<string, string[]>(), marks = new Map<number, string>();
  simulateLegacy(deck, options({ clauseTrace: (e) => ev.push(e), observe: (g) => { left.set(`${g.trial}|${g.turn}`, g.hand.map((c) => c.name)); marks.set(ev.length, `${g.trial}|${g.turn}`); }, ...extra }));
  const all = new Map(uses(ev).map((u) => [u.at, u])), out: Held[] = [];
  let trial = -1, known = false, hand: string[] = [], board: string[] = [];
  const drop = (from: string[], name: string): void => { const i = from.indexOf(name); if (i >= 0) from.splice(i, 1); };
  ev.forEach((e, i) => {
    if (e.trial !== trial) { trial = e.trial; known = false; hand = []; board = []; }
    if (marks.has(i) && marks.get(i)!.startsWith(`${trial}|`)) { hand = [...left.get(marks.get(i)!)!]; known = true; }
    const u = all.get(i);
    if (u !== undefined && known) out.push({ ...u, hand: [...hand], out: [...board] });
    if (e.kind !== "emit") return;
    if (e.event === EV_DRAW) hand.push(e.card); else if (e.event === EV_DISCARD || e.event === EV_CAST) drop(hand, e.card);
    else if (e.event === EV_ENTERS) board.push(e.card); else if (e.event === EV_LEAVES) drop(board, e.card);
  });
  return out;
}

beforeAll(() => { countCheck.on = true; extraCheck.on = true; boardCheck.on = true; zoneCheck.on = true; heldUpCheck.on = true; tokenCheck.on = true; });
afterAll(() => { countCheck.on = false; extraCheck.on = false; boardCheck.on = false; zoneCheck.on = false; heldUpCheck.on = false; tokenCheck.on = false; });

describe("the card is read whole, and its three modes are run", () => {
  test("the steps of the modes taken in printed order, and the sets of fewer in the order they are asked in", () => {
    const p = plan(real()), d = p.run[0]!, said = (x: ClauseDef): unknown => x.steps.map((s) => [s.op, s.token, (s.amount as { fixed: number }).fixed]);
    expect([p.refusal, p.run.length, d.listen, d.kind]).toEqual([undefined, 1, ["first-main"], "triggered"]);
    const kind = [...kindsMade([d])].find((k) => k !== "treasure")!, T = [["create", "treasure", 1], ["lose-life", undefined, 1]], C = [["draw", undefined, 1], ["lose-life", undefined, 2]], K = [["create", kind, 1], ["lose-life", undefined, 3]];
    expect(tokenCardOf(kind).card).toMatchObject({ name: MERCENARY, typeLine: "Creature — Shapeshifter", colors: [], power: "3", toughness: "2", keywords: ["changeling"] });
    expect(said(d)).toEqual([...T, ...C, ...K]);
    // The Treasure, the card, the creature: a set with one more wanted comes first. The last is the cheapest, whatever life is left.
    expect(d.fewer!.map(said)).toEqual([[...T, ...C], [...T, ...K], T, [...C, ...K], C, K, T]);
    expect([d.leftOut, d.creature!.clause, said(d.creature!.without), d.creature!.without.fewer!.map(said), d.creature!.without.creature]).toEqual([undefined, 4, [...T, ...C], [T, C, T], undefined]);
  });
  test("without the option it is the modal clause it was, and nothing of it runs", () => {
    const p = plan(real(), false);
    expect([p.run, p.reasons.get(1)]).toEqual([[], "kind: modal"]);
    const deck = [...times(12, cheap), ...times(18, (i) => spell(2, `Bear ${i}`)), ...swamps(20)], ev = play(deck, { tokens: false });
    expect(ev.filter((e) => e.kind === "emit" && e.event === EV_ENTERS && e.card === BMC).length).toBeGreaterThan(50);
    expect([uses(ev).length, new Set(ev.map((e) => e.life))]).toEqual([0, new Set([40])]);
  });
  test("the not-run list names the creature mode in a deck with no use for it, on the clause that prints it, once and with nothing else of the card", () => {
    const rows = simulateLegacy([cheap(), cheap(), ...swamps(20)], options({ trials: 1, turns: 1, reportUnhandled: true })).unhandled!.filter((u) => u.card === BMC);
    expect(rows.map((u) => [u.clause, u.reason])).toEqual([[4, CREATURE_IDLE]]);
    expect(rows[0]!.sentence).toContain("Create a 3/2 colorless Shapeshifter creature token");
    expect(simulateLegacy([cheap(), cheap(), use(), ...swamps(20)], options({ trials: 1, turns: 1, reportUnhandled: true })).unhandled!.filter((u) => u.card === BMC)).toEqual([]);
  });
  test("a cost, a choice or a counted number in a mode leaves that mode out, and a card with none left is refused", () => {
    const changed = (f: (modes: Record<string, unknown>[][]) => void): ReturnType<typeof planCard> => { const c = real(); f((c.tags!.units as never as { modes: { modes: Record<string, unknown>[][] } }[])[0]!.modes.modes); return plan(c, true, [real("Rapacious Dragon")]); };
    const left = (p: ReturnType<typeof planCard>): unknown => p.run[0]!.leftOut!.map((x) => x.clause);
    expect(left(changed((m) => { m[1]![1] = { op: "discard", amount: { fixed: 1 } }; }))).toEqual([3]);
    expect(left(changed((m) => { m[1]![0] = { op: "destroy" }; }))).toEqual([3]);
    expect(left(changed((m) => { m[1]![0]!.may = true; }))).toEqual([3]);
    expect(left(changed((m) => { m[1]![0]!.amount = { count: "hand" }; }))).toEqual([3]);
    const one = changed((m) => { m[1]![1] = { op: "discard", amount: { fixed: 1 } }; }).run[0]!;
    expect([one.creature!.without.steps.map((s) => s.op), one.creature!.without.fewer]).toEqual([["create", "lose-life"], undefined]);
    // A creature the engine does not know whole is no mode of it, and says so.
    const odd = changed((m) => { m[2]![0]!.state = "tapped"; }).run[0]!;
    expect([odd.leftOut, odd.creature, odd.steps.length]).toEqual([[{ clause: 4, reason: CREATURE_MODE }], undefined, 4]);
    // The Treasure's own mode is refused too: then no mode is left, and the reason says so.
    expect(changed((m) => { m[0]![1] = { op: "discard", amount: { fixed: 1 } }; m[1]![1] = { op: "discard", amount: { fixed: 1 } }; m[2]![1] = { op: "discard", amount: { fixed: 1 } }; }).reasons.get(1)).toMatch(/^kind: modal \(no mode can be run: /);
  });
  test("... by the clause that holds it alone, where another clause of the card runs too (synthetic: Phyrexian Arena's below it)", () => {
    const c = cheap(), arena = real("Phyrexian Arena"), t = c.tags as never as { units: { clause: number; steps: { abilities?: number[] }[] }[]; abilities: { clause?: number }[] }, from = arena.tags as never as typeof t, by = t.abilities.length;
    c.card = { ...c.card, oracleText: `${c.card.oracleText}\n${arena.card.oracleText}` };
    t.abilities.push(...from.abilities.map((a) => ({ ...a, clause: 5 })));
    t.units.push(...from.units.map((u) => ({ ...u, clause: 5, steps: u.steps.map((s) => ({ ...s, ...(s.abilities === undefined ? {} : { abilities: s.abilities.map((i) => i + by) }) })) })));
    expect(plan(c).run.map((d) => d.clause)).toEqual([1, 5]);
    expect(simulateLegacy([c, ...swamps(20)], options({ trials: 1, turns: 1, reportUnhandled: true })).unhandled!.filter((u) => u.card === BMC).map((u) => [u.clause, u.reason])).toEqual([[4, CREATURE_IDLE]]);
  });
  test("the steps are in printed order though the creature is the mode wanted last (synthetic: printed first)", () => {
    const c = real(), m = (c.tags!.units as never as { modes: { modes: unknown[] } }[])[0]!.modes;
    m.modes = [m.modes[2], m.modes[0], m.modes[1]];
    const d = plan(c).run[0]!, loses = (x: ClauseDef): unknown => x.steps.filter((s) => s.op === "lose-life").map((s) => (s.amount as { fixed: number }).fixed);
    expect([loses(d), d.fewer!.map(loses), loses(d.creature!.without)]).toEqual([[3, 1, 2], [[1, 2], [3, 1], [1], [3, 2], [2], [3], [1]], [1, 2]]);
  });
  test("a mode that costs less than the Treasure's is the one for low life", () => {
    const c = real(), m = (c.tags!.units as never as { modes: { modes: { op: string; amount: object }[][] } }[])[0]!.modes.modes;
    m[0]![1]!.amount = { fixed: 5 };
    expect(plan(c).run[0]!.fewer!.at(-1)!.steps.map((s) => s.op)).toEqual(["draw", "lose-life"]);
  });
  test("a \"choose one or more\" of another moment, of fewer modes, or with no token stays modal", () => {
    type U = { kind: string; header: { events: string[] }; modes: { choose: number; min?: number; modes: { op: string; amount: object; abilities: number[] }[][] } };
    const why = (f: (u: U) => void): unknown => { const c = real(); f((c.tags!.units as never as U[])[0]!); const p = plan(c); return [p.run.length, p.reasons.get(1)]; };
    expect(why(() => undefined)).toEqual([1, undefined]);
    for (const f of [(u: U) => { u.header.events = ["second-main"]; }, (u: U) => { u.modes.choose = 2; }, (u: U) => { delete u.modes.min; }, (u: U) => { u.modes.modes[0]![0] = { op: "draw", amount: { fixed: 1 }, abilities: u.modes.modes[1]![0]!.abilities }; u.modes.modes[2]![0] = u.modes.modes[0]![0]!; }]) expect(why(f)).toEqual([0, "kind: modal"]);
  });
  test("a modal trigger that watches something is not read: what it watches would be lost", () => {
    // SYNTHETIC: a "choose one" that draws, under a header of Cosmogrand Zenith's kind ("Whenever you cast your second spell each turn"): it would run with the option off.
    const under = (header: object): DeckCard => { const c = real(), u = (c.tags!.units as never as { header: object; modes: object }[])[0]!; u.header = header; u.modes = { choose: 1, modes: [[{ op: "draw", amount: { fixed: 1 }, abilities: [2] }]] }; return c; };
    expect(plan(under({ events: ["first-main"] }), false).run).toHaveLength(1);
    const p = plan(under({ events: ["cast"], subject: { control: "you", token: null, type: "creature" } }), false);
    expect([p.run, p.reasons.get(1)]).toEqual([[], "cond: trigger"]);
  });
  test("the card's own refused triggers go only where they can be no other clause's", () => {
    const c = real(), units = c.tags!.units as never as { clause: number; kind: string; steps: object[]; read: object }[];
    units.push({ clause: 9, kind: "triggered", steps: [{ op: "draw", amount: { fixed: 1 } }], read: { complete: false, unread: ["cond: trigger"] } });
    expect(plan(c).run).toEqual([]);
  });
});

describe("in a game", () => {
  // One of them, cast by the turn before the one looked at, and spells of every cost to pay for.
  const deck = (n: number): DeckCard[] => [...times(n, cheap), ...times(24 - n, (i) => spell(2 + (i % 6), `Bear ${i}`)), ...swamps(26)];
  test("the first main phase after it enters: life 40 to 37, one card, one Treasure, before a land or a spell", () => {
    const ev = play(deck(4)), first = new Map<number, number>();
    for (const e of ev) if (e.kind === "emit" && e.event === EV_ENTERS && e.card === BMC && !first.has(e.trial)) first.set(e.trial, e.turn);
    const all = uses(ev), next = all.filter((u) => u.turn === first.get(u.trial)! + 1 && u.from === 40);
    expect(next.length).toBeGreaterThan(30);
    for (const u of next) {
      expect([u.from, u.to, u.draws, u.made, u.steps]).toEqual([40, 37, 1, 1, "create,lose-life,draw,lose-life"]);
      const before = ev.slice(0, u.at).filter((e) => e.trial === u.trial && e.turn === u.turn && e.kind === "emit");
      expect(before.some((e) => e.event === EV_LAND_PLAY || e.event === EV_CAST)).toBe(false);
      expect(before.some((e) => e.event === EV_FIRST_MAIN)).toBe(true);
    }
    expect(all.some((u) => u.turn <= first.get(u.trial)!)).toBe(false);
  });
  test("once a turn for each, and nothing at the second main phase", () => {
    const ev = play(deck(5), { turns: 6 });
    let out = 0, fired = 0, turns = 0, at = "";
    for (const e of ev) {
      const t = `${e.trial}|${e.turn}`;
      if (e.turn === 1 && !at.startsWith(`${e.trial}|1`)) out = 0;
      if (t !== at) { at = t; fired = 0; }
      if (e.kind === "emit" && e.event === EV_ENTERS && e.card === BMC) out++;
      if (e.kind === "fire" && e.clause === ID) { fired++; expect(e.event).toBe(EV_FIRST_MAIN); }
      if (e.kind === "emit" && e.event === EV_LAND_PLAY && out > 0 && fired > 0) turns++;
      expect(fired).toBeLessThanOrEqual(out);
      expect(e.kind === "emit" && e.event === EV_SECOND_MAIN).toBe(false);
    }
    expect(turns).toBeGreaterThan(100);
  });
  test("the Treasure pays for a spell of the same main phase, one the lands alone do not", () => {
    const lands = new Map<string, number>(), ev = play(deck(4), { observe: (g) => lands.set(`${g.trial}|${g.turn}`, g.landsOnBoard) });
    let seen = 0;
    for (const u of uses(ev)) {
      const turn = ev.slice(u.at).filter((e) => e.trial === u.trial && e.turn === u.turn && e.kind === "emit"), before = ev.slice(0, u.at).filter((e) => e.trial === u.trial && e.kind === "emit" && e.card === TREASURE);
      const held = before.filter((e) => e.event === EV_CREATE_TOKEN).length - before.filter((e) => e.event === EV_SACRIFICE).length;
      // None was out before, so the one given up is the one just made.
      if (held !== 0 || !turn.some((e) => e.event === EV_SACRIFICE && e.card === TREASURE)) continue;
      const paid = turn.filter((e) => e.event === EV_CAST).reduce((n, e) => n + (e.card === BMC ? 1 : 2 + (Number(e.card.slice(5)) % 6)), 0), made = turn.filter((e) => e.event === EV_SACRIFICE && e.card === TREASURE).length;
      expect(paid).toBe(lands.get(`${u.trial}|${u.turn}`)! + made);
      seen++;
    }
    expect(seen).toBeGreaterThan(10);
  });
  test("low life: the Treasure alone where both modes would leave less than 10, whatever that leaves", () => {
    const all = uses(play(deck(14), { trials: 120, turns: 12 })), low = all.filter((u) => u.steps === "create,lose-life");
    expect(low.length).toBeGreaterThan(50);
    for (const u of all) expect([u.from - u.to, u.draws, u.made, u.steps]).toEqual(u.from >= 13 ? [3, 1, 1, "create,lose-life,draw,lose-life"] : [1, 0, 1, "create,lose-life"]);
    // Two that trigger together are weighed one after the other: at 13 the first takes both modes and the next the Treasure.
    expect(all.some((u) => u.from === 13) && low.some((u) => u.from === 10)).toBe(true);
// A Treasure mode that costs 2: from 12, both would leave 8 and neither rule is on its edge.
    const dear = (): DeckCard => { const c = cheap(); (c.tags!.units as never as { modes: { modes: { amount: object }[][] } }[])[0]!.modes.modes[0]![1]!.amount = { fixed: 2 }; return c; };
    const more = uses(play([...times(14, dear), ...times(10, (i) => spell(2 + (i % 6), `Bear ${i}`)), ...swamps(26)], { trials: 120, turns: 12 }));
    for (const u of more) expect(u.from - u.to).toBe(u.from >= 14 ? 4 : 2);
    expect(more.filter((u) => u.from === 12).length).toBeGreaterThan(5);
  });
  /** What it takes with the creature on the list, by the life and the library. */
  const wanted = (life: number, lib: number): number[] => { for (const m of [[1, 1, 1], [1, 1, 0], [1, 0, 1], [1, 0, 0]]) if (life - m[0]! - 2 * m[1]! - 3 * m[2]! >= 10 && lib >= m[1]!) return m; return [1, 0, 0]; };
  test("with a use in the hand, all three: 40 to 34, then what the life allows (at 16 all, at 15 and 13 the Treasure and the card, at 12 the Treasure); with none in it, two at most", () => {
    // Phyrexian Arena takes a life each upkeep, so that every life is met.
    const all = held([...times(3, use), ...times(10, cheap), ...times(5, () => real("Phyrexian Arena", { manaCost: "{1}", manaValue: 1 })), ...times(8, (i) => spell(2 + (i % 6), `Bear ${i}`)), ...swamps(26)], { trials: 400, turns: 12 }), has = (u: Held): boolean => u.hand.includes("Shamanic Revelation");
    for (const u of all) { const w = has(u) ? wanted(u.from, u.lib) : u.from >= 13 && u.lib > 0 ? [1, 1, 0] : [1, 0, 0]; expect([u.made, u.draws, u.born, u.from - u.to]).toEqual([...w, w.reduce((n, x, i) => n + x * (i + 1), 0)]); }
    for (const [life, took] of [[40, [1, 1, 1]], [16, [1, 1, 1]], [15, [1, 1, 0]], [13, [1, 1, 0]], [12, [1, 0, 0]], [10, [1, 0, 0]]] as const) { const at = all.filter((u) => u.from === life && u.lib > 0 && has(u)); expect(at.length, `${life}`).toBeGreaterThan(5); for (const u of at) expect([u.made, u.draws, u.born], `${life}`).toEqual(took); }
    expect(all.filter((u) => !has(u) && u.from >= 16 && u.lib > 0).length).toBeGreaterThan(50);
  });
  test("with no card to draw, the Treasure and the creature", () => {
    const all = held([use(), ...times(3, cheap), ...times(3, (i) => spell(9, `Bear ${i}`)), ...swamps(6)], { trials: 200, turns: 10 }).filter((u) => u.lib === 0 && u.from >= 14 && u.hand.includes("Shamanic Revelation"));
    expect(all.length).toBeGreaterThan(5);
    for (const u of all) expect([u.made, u.draws, u.born]).toEqual([1, 0, 1]);
  });
  test.each<[string, boolean, () => DeckCard[], ("no" | "once")?]>([
    ["nothing but creatures of ours", false, () => []], ["a count of creatures", true, () => [use()]], ["a count of the type chosen: it is of every type", true, () => [real("Distant Melody")]], ["a count of Demons: so is it", true, () => [real("Be'lakor, the Dark Master")]],
    ["a trigger that hears one enter: not from the hand", true, () => [real("Ajani's Welcome")], "no"], ["a sacrifice of a creature: one, and a Treasure is not it", true, () => [real("Deadly Dispute")], "once"], ["counters on each creature: they give nothing back", false, () => [real("Cathars' Crusade")]], ["mana for each Elf", true, () => [real("Elvish Archdruid")]],
    ["a count of artifacts", false, () => [real("Filigree Angel")]], ["a count of creatures with a counter, which it has not", false, () => [real("Armorcraft Judge")]], ["a count of power 4 or greater alone", false, () => [strong(4)]], ["a count of power 3 or greater", true, () => [strong(3)]], ["a cast of a creature spell, which a token is not", false, () => [real("Beast Whisperer")]], ["a creature that dies, not a token (Grim Haruspex)", false, () => [real("Grim Haruspex")]],
  ])("%s: %s", (_what, taken, beside, many) => {
    const deck = [...times(8, cheap), ...[beside, beside, beside].flatMap((f) => f()).map((d) => { d.card = { ...d.card, manaCost: "{15}", manaValue: 15 }; return d; }), ...times(8, (i) => spell(2 + i, `Bear ${i}`)), ...swamps(24)], all = held(deck, { trials: 60, turns: 6, scalingLiteral: true }).filter((u) => u.from >= 16), name = beside()[0]?.card.name ?? "";
    expect(all.length).toBeGreaterThan(30);
    // It is never cast, so it is in the hand or in the library.
    for (const u of all) expect(u.born).toBe(taken && u.hand.includes(name) && many !== "no" && !(many === "once" && u.out.includes(MERCENARY)) ? 1 : 0);
    if (taken && many !== "no") expect(new Set(all.map((u) => u.born))).toEqual(new Set([0, 1]));
    const read = withTokens(deck.map(readCounting)), plans = read.map((dc) => planCard(dc, false, undefined, NOTHING_DIES)), run = plans.flatMap((p) => p.run);
    expect([...kindsMade(run)].filter((k) => k !== "treasure" && k.includes("shapeshifter")).map(tokenUses(read, plans.map((p) => p.cost), run))).toEqual([taken]);
  });
  const deckOf = (more: DeckCard[], lands = 24): DeckCard[] => [...times(6, cheap), ...more, ...times(8, (i) => spell(3 + i, `Bear ${i}`)), ...swamps(lands)];
  const low = (n: string, over: Record<string, unknown> = {}): DeckCard => real(n, { manaCost: "{1}", manaValue: 1, ...over });
  /** Every use at a life that allows all three: is the creature made just when `want` says so, both answers met? */
  const made = (deck: DeckCard[], want: (u: Held) => boolean, extra: Partial<LegacyOptions> = {}): Held[] => { const all = held(deck, { trials: 120, turns: 7, ...extra }).filter((u) => u.from >= 16 && u.lib > 0); for (const u of all) expect(u.born, JSON.stringify([u.trial, u.turn, u.hand, u.out])).toBe(want(u) ? 1 : 0); for (const b of [0, 1]) expect(all.filter((u) => u.born === b).length, `${b}`).toBeGreaterThan(10); return all; };
  test("a use on the battlefield: one that hears it enter (Ajani's Welcome), and one that gives one up again and again (Vampiric Rites), however many are out", () => {
    made(deckOf(times(3, () => low("Ajani's Welcome"))), (u) => u.out.includes("Ajani's Welcome"));
    const all = made(deckOf([...times(3, () => low("Vampiric Rites", { manaCost: "{9}", manaValue: 9 })), ...times(3, () => low("Kinbinding"))]), (u) => u.hand.includes("Vampiric Rites") || u.out.includes("Vampiric Rites"));
    expect(all.some((u) => u.born === 1 && u.out.includes(MERCENARY))).toBe(true);
  });
  test("one that asks for a size hears it only while nothing out may change it: power 3 or more beside Heartless Summoning, and power 3 or less (synthetic: Welcoming Vampire) beside Glorious Anthem", () => {
    const all = made(deckOf([...times(4, () => low("Elemental Bond")), ...times(3, () => low("Heartless Summoning"))]), (u) => u.out.includes("Elemental Bond") && !u.out.includes("Heartless Summoning"));
    expect(all.some((u) => u.out.includes("Elemental Bond") && u.out.includes("Heartless Summoning"))).toBe(true);
    const three = (): DeckCard => { const d = JSON.parse(JSON.stringify(low("Welcoming Vampire")).replaceAll('"op":"lte","value":2', '"op":"lte","value":3')) as DeckCard; return d; }, anthem = (): DeckCard => { const d = structuredClone(rowsIn("trigger-pay-cards")["Glorious Anthem"]) as DeckCard; d.card = { ...d.card, manaCost: "{1}", manaValue: 1 }; return d; };
    const small = made(deckOf([...times(4, three), ...times(3, anthem)]), (u) => u.out.includes("Welcoming Vampire") && !u.out.includes("Glorious Anthem"));
    expect(small.some((u) => u.out.includes("Welcoming Vampire") && u.out.includes("Glorious Anthem"))).toBe(true);
  });
  test("what a card did as it came is no use of it any more (synthetic: Filigree Angel counting creatures)", () => {
    const angel = (): DeckCard => { const d = low("Filigree Angel"); for (const u of d.tags!.units as never as { counted?: { steps: { amount?: { count: { type: string } } }[] } }[]) for (const x of u.counted?.steps ?? []) if (x.amount?.count?.type !== undefined) x.amount.count.type = "creature"; return d; };
    const all = made(deckOf(times(4, angel)), (u) => u.hand.includes("Filigree Angel"));
    expect(all.some((u) => u.born === 0 && u.out.includes("Filigree Angel"))).toBe(true);
  });
  test("a one-shot outlet with a creature token of any kind out needs no second (Village Rites; a Soldier serves it as well)", () => {
    const rites = (): DeckCard => low("Village Rites", { manaCost: "{15}", manaValue: 15 }), other = (u: Held): boolean => u.out.some((n) => n.endsWith(" Token") && n !== TREASURE);
    const all = made(deckOf([...times(3, rites), ...times(4, () => low("Raise the Alarm"))]), (u) => u.hand.includes("Village Rites") && !other(u));
    expect(all.some((u) => u.born === 0 && u.hand.includes("Village Rites") && u.out.includes("Soldier Token"))).toBe(true);
    // One that asks for two has a use for the second, not for a third (synthetic).
    const two = (): DeckCard => { const d = JSON.parse(JSON.stringify(rites()).replace('"sacrifice":[{"amount":"1"', '"sacrifice":[{"amount":"2"')) as DeckCard; expect(planCard(d, false, undefined, NOTHING_DIES).cost!.extra!.sacrifice!.n).toBe(2); return d; };
    const pair = made(deckOf(times(3, two)), (u) => u.hand.includes("Village Rites") && u.out.filter((n) => n === MERCENARY).length < 2);
    expect(pair.some((u) => u.born === 1 && u.out.includes(MERCENARY))).toBe(true);
  });
  test("\"this creature or another Zombie you control dies\" (Undead Augur) hears the changeling go, and it goes first; `extraCheck` says the same", () => {
    const before = extraCheck.acts, ev = play(deckOf([...times(4, () => low("Undead Augur")), ...times(4, () => low("Vampiric Rites")), ...times(6, () => low("Raise the Alarm"))]), { trials: 120, turns: 7 }), went = { mine: 0, other: 0 };
    let trial = -1, out: string[] = [];
    for (const e of ev) {
      if (e.trial !== trial) { trial = e.trial; out = []; }
      if (e.kind !== "emit") continue;
      if (e.event === EV_SACRIFICE && [MERCENARY, "Soldier Token", "Undead Augur"].every((n) => out.includes(n))) { if (e.card === MERCENARY) went.mine++; else if (e.card === "Soldier Token") went.other++; }
      if (e.event === EV_ENTERS) out.push(e.card); else if (e.event === EV_LEAVES) out.splice(out.indexOf(e.card), 1);
    }
    expect(extraCheck.acts).toBeGreaterThan(before);
    expect([went.mine > 5, went.other]).toEqual([true, 0]);
  });
  test("\"this creature or another\" enters is a use while the card is out (synthetic: Eidolon of Blossoms, of creatures)", () => {
    const eidolon = (): DeckCard => { const d = JSON.parse(JSON.stringify(rowsIn("clause-union-cards")["Eidolon of Blossoms"]).replaceAll('"type":"enchantment"', '"type":"creature"')) as DeckCard; d.card = { ...d.card, manaCost: "{1}", manaValue: 1 }; return d; };
    made(deckOf(times(3, eidolon)), (u) => u.out.includes("Eidolon of Blossoms"));
  });
  test("a card that only hears a creature go (Moldervine Reclamation) is a use with what gives one up at hand, and with nothing else", () => {
    const vine = (): DeckCard => low("Moldervine Reclamation"), dear9 = (n: string): DeckCard => low(n, { manaCost: "{9}", manaValue: 9 });
    const alone = held(deckOf(times(4, vine)), { trials: 120, turns: 7 }).filter((u) => u.from >= 16);
    expect(alone.filter((u) => u.out.includes("Moldervine Reclamation")).length).toBeGreaterThan(20);
    expect(alone.filter((u) => u.born > 0)).toEqual([]);
    const both = made(deckOf([...times(3, vine), ...times(3, () => dear9("Vampiric Rites"))]), (u) => [...u.hand, ...u.out].includes("Vampiric Rites"));
    expect(both.some((u) => u.born === 0 && u.out.includes("Moldervine Reclamation"))).toBe(true);
  });
  test("a spell the engine never casts gives nothing up: one that waits for good (Culling the Weak), and one that is held", () => {
    const rows = (deck: DeckCard[], extra: Partial<LegacyOptions> = {}): string[] => simulateLegacy(deck, options({ trials: 1, turns: 1, reportUnhandled: true, ...extra })).unhandled!.filter((u) => u.card === BMC).map((u) => u.reason);
    const rites = (): DeckCard => low("Village Rites");
    expect(rows(deckOf(times(3, () => real("Culling the Weak"))))).toEqual([CREATURE_IDLE]);
    expect(rows(deckOf(times(3, () => low("Moldervine Reclamation"))))).toEqual([CREATURE_IDLE]);
    expect(rows(deckOf(times(3, rites)))).toEqual([]);
    expect(rows(deckOf(times(3, rites)), { answers: new Set(["Village Rites"]) })).toEqual([CREATURE_IDLE]);
    // Beside a use the deck has, the held one is none in the hand.
    const all = held(deckOf([...times(3, rites), ...times(2, () => low("Vampiric Rites", { manaCost: "{15}", manaValue: 15 }))]), { trials: 120, turns: 7, answers: new Set(["Village Rites"]) }).filter((u) => u.from >= 16 && u.lib > 0);
    for (const u of all) expect(u.born).toBe(u.hand.includes("Vampiric Rites") ? 1 : 0);
    expect(all.filter((u) => u.born === 0 && u.hand.includes("Village Rites")).length).toBeGreaterThan(10);
  });
  test("a greatest power is raised by a creature of more power than the tokens out (Rishkar's Expertise: a 1/1 is not enough, a 3/2 is)", () => {
    const all = made(deckOf([...times(3, () => low("Rishkar's Expertise", { manaCost: "{15}", manaValue: 15 })), ...times(5, () => low("Raise the Alarm"))]), (u) => u.hand.includes("Rishkar's Expertise") && !u.out.includes(MERCENARY));
    expect(all.some((u) => u.born === 1 && u.out.includes("Soldier Token"))).toBe(true);
    // ... as it is now: a Soldier with two +1/+1 counters is enough (synthetic: Cathars' Crusade as it enters itself).
    const grow = (): DeckCard => { const d = low("Cathars' Crusade"), t = d.tags as never as { units: Record<string, unknown>[]; abilities: { trigger: { subject: unknown } }[] }; Object.assign(t.units[0]!, { trigger: { events: ["enters"], self: true, actor: "you" }, read: { complete: true, unread: [] } }); t.abilities[0]!.trigger.subject = { self: true }; return d; }, idle = (u: Held): boolean => u.hand.includes("Rishkar's Expertise") && !u.hand.includes("Cathars' Crusade") && !u.out.includes(MERCENARY);
    const grown = held(deckOf([...times(3, () => low("Rishkar's Expertise", { manaCost: "{15}", manaValue: 15 })), ...times(5, () => low("Raise the Alarm")), ...times(6, grow)]), { trials: 200, turns: 9 }).filter((u) => u.from >= 16 && u.lib > 0 && idle(u));
    for (const u of grown.filter((x) => x.born === 0)) expect(u.out.filter((n) => n === "Cathars' Crusade").length > 1 && u.out.includes("Soldier Token")).toBe(true);
    expect([0, 1].map((b) => grown.filter((u) => u.born === b).length > 5)).toEqual([true, true]);
  });
  test("a use that grows with each creature, with tokens out: taken", () => {
    const all = made(deckOf([...times(3, use), ...times(4, () => low("Raise the Alarm"))]), (u) => u.hand.includes("Shamanic Revelation"));
    expect(all.some((u) => u.born === 1 && u.out.includes("Soldier Token"))).toBe(true);
  });
  test("two copies resolve one after the other: the first makes the creature the one-shot outlet needs, the second none; for a count both do", () => {
    const pairs = (all: Held[]): number[][] => { const by = new Map<string, number[]>(); for (const u of all) if (u.out.filter((n) => n === BMC).length === 2) by.set(`${u.trial}|${u.turn}`, [...(by.get(`${u.trial}|${u.turn}`) ?? []), u.born]); return [...by.values()].filter((x) => x.length === 2); };
    const once = pairs(made(deckOf(times(3, () => low("Village Rites", { manaCost: "{15}", manaValue: 15 }))), (u) => u.hand.includes("Village Rites") && !u.out.includes(MERCENARY))), grows = pairs(made(deckOf(times(3, use)), (u) => u.hand.includes("Shamanic Revelation")));
    expect(once.some(([a, b]) => a === 1 && b === 0)).toBe(true);
    expect(once.some(([a, b]) => a === 1 && b === 1)).toBe(false);
    expect(grows.some(([a, b]) => a === 1 && b === 1)).toBe(true);
  });
  test("a commander in the command zone is at hand from the turn its cost can be paid", () => {
    const boss = (mv: number): Partial<LegacyOptions> => ({ alsoPrice: [real("Vampiric Rites", { name: "Boss", manaCost: `{${mv - 1}}{B}`, manaValue: mv, typeLine: "Legendary Enchantment" })] });
    // The lands and the Treasures out, the Treasure this trigger makes and a land in the hand.
    const mana = (u: Held): number => u.out.filter((n) => n === "Swamp" || n === TREASURE).length + 1 + (u.hand.includes("Swamp") ? 1 : 0);
    const all = made(deckOf([], 26), (u) => u.out.includes("Boss") || mana(u) >= 7, boss(7));
    expect(all.some((u) => u.born === 1 && !u.out.includes("Boss")) && all.some((u) => u.born === 0 && mana(u) === 6)).toBe(true);
    expect(new Set(held(deckOf([], 26), { trials: 60, ...boss(30) }).map((u) => u.born))).toEqual(new Set([0]));
    const red = { alsoPrice: [real("Vampiric Rites", { name: "Boss", manaCost: "{R}{R}{R}{R}{R}{R}", manaValue: 6, typeLine: "Legendary Enchantment" })] };
    expect(held(deckOf([], 26), { trials: 60, ...red }).some((u) => mana(u) >= 6 && u.born === 0)).toBe(true);
  });
  test("... with the mana creatures that can tap this turn (Llanowar Elves of an earlier turn)", () => {
    const dork = (): DeckCard => low("Llanowar Elves");
    const mana = (u: Held): number => u.out.filter((n) => n === "Swamp" || n === TREASURE || n === "Llanowar Elves").length + 1 + (u.hand.includes("Swamp") ? 1 : 0), all = made(deckOf(times(10, dork), 22), (u) => u.out.includes("Boss") || mana(u) >= 6, { trials: 300, alsoPrice: [real("Vampiric Rites", { name: "Boss", manaCost: "{5}{B}", manaValue: 6, typeLine: "Legendary Enchantment" })] });
    expect(all.some((u) => u.born === 1 && !u.out.includes("Boss") && u.out.includes("Llanowar Elves"))).toBe(true);
  });
  test("how many tokens a card has a use for (`usesOf`)", () => {
    const kind = [...kindsMade(plan(real()).run)].find((k) => k !== "treasure")!;
    const of = (n: string): TokenUse => { const [dc] = withTokens([readCounting(real(n))]), p = planCard(dc!, false, undefined, NOTHING_DIES); return usesOf({ costs: [p.cost?.extra], run: p.run, rules: [] })(kind); };
    expect(["Village Rites", "Diabolic Intent", "Deadly Dispute", "Vampiric Rites", "Dockside Chef", "Smothering Abomination", "Shamanic Revelation", "Cathars' Crusade", "Rishkar's Expertise", "Armorcraft Judge", "Phyrexian Arena"].map((n) => [n, of(n).n])).toEqual([["Village Rites", 1], ["Diabolic Intent", 1], ["Deadly Dispute", 1], ["Vampiric Rites", Infinity], ["Dockside Chef", Infinity], ["Smothering Abomination", Infinity], ["Shamanic Revelation", Infinity], ["Cathars' Crusade", 0], ["Rishkar's Expertise", 0], ["Armorcraft Judge", 0], ["Phyrexian Arena", 0]]);
    const defs = (n: string): ClauseDef[] => planCard(withTokens([readCounting(real(n))])[0]!, false, undefined, NOTHING_DIES).run, uses = (run: ClauseDef[], unborn = false): number => usesOf({ costs: [], run, rules: [] }, unborn)(kind).n;
    expect([of("Rishkar's Expertise"), of("Village Rites")]).toEqual([{ n: 0, power: 3 }, { n: 1 }]);
    // From the hand it hears no creature enter that is made now; and one that goes it hears only where something gives it up, which is the use.
    expect([uses(defs("Ajani's Welcome")), uses(defs("Ajani's Welcome"), true), uses(defs("Moldervine Reclamation"))]).toEqual([Infinity, 0, 0]);
    // No token is cast, discarded, drawn or played, a step is nobody's, and one that hears a counter put waits for what puts it.
    const hearsAt = (verb: string): number => uses(defs("Ajani's Welcome").map((d) => ({ ...d, listen: [verb] })));
    for (const v of ["enters", "create-token"]) expect([v, hearsAt(v)]).toEqual([v, Infinity]);
    for (const v of ["dies", "leaves", "sacrifice", "cast", "discard", "draw", "land-play", "taps", "counter-added", "upkeep", "end-step", "gain-life", "lose-life", "first-main"]) expect([v, hearsAt(v)]).toEqual([v, 0]);
    // One more, beside those that are out: how many it takes, and the greatest power as they are now.
    const soldier = [...kindsMade(plan(real("Raise the Alarm")).run)][0]!, more = (n: string, ...out: [string, number, number][]): boolean => { const p = planCard(withTokens([readCounting(real(n))])[0]!, false, undefined, NOTHING_DIES); return moreUsed(usesOf({ costs: [p.cost?.extra], run: p.run, rules: [] }), kind, out.map(([k, m, power]) => ({ kind: k as never, n: m, power }))); };
    expect([more("Rishkar's Expertise"), more("Rishkar's Expertise", [soldier, 4, 1]), more("Rishkar's Expertise", [soldier, 1, 3]), more("Rishkar's Expertise", [kind, 1, 3]), more("Rishkar's Expertise", [kind, 1, 2])]).toEqual([true, true, false, false, true]);
    expect([more("Village Rites"), more("Village Rites", [soldier, 1, 1]), more("Village Rites", ["clue", 2, 0]), more("Vampiric Rites", [kind, 9, 3]), more("Undead Augur"), more("Armorcraft Judge")]).toEqual([true, false, true, true, false, false]);
    // An upkeep's sacrifice comes again; an outlet that gives itself up, or a card's own coming, does not; counters on each creature are no use, at an upkeep or as one enters, but beside another step the trigger is one it hears.
    const upkeep = defs("Smothering Abomination").filter((d) => d.listen.includes("upkeep")), rites = defs("Vampiric Rites")[0]!, crusade = defs("Cathars' Crusade")[0]!;
    expect([uses(upkeep), uses(upkeep.map((d) => ({ ...d, self: true }))), uses(upkeep.map((d) => ({ ...d, self: true, filter: { control: "you", token: null, type: "creature" } as never }))), uses([{ ...rites, activation: { ...rites.activation!, sacrificeSelf: true } }]), uses([{ ...crusade, self: true, listen: ["upkeep"], filter: undefined }]), uses([crusade]), uses([{ ...crusade, steps: [...crusade.steps, { op: "gain-life", amount: { fixed: 1 } }] }])]).toEqual([Infinity, 1, Infinity, 1, 0, 0, Infinity]);
    // Beside what leaves our creatures no more than power 2, one of power 3 is one of 2.
    const under = (n: string, low: number): TokenUse => usesOf({ costs: [], run: defs(n), rules: [] }, false, low)(kind);
    expect([under("Rishkar's Expertise", 2), under("Rishkar's Expertise", -Infinity), under("Shamanic Revelation", -Infinity).n]).toEqual([{ n: 0, power: 2 }, { n: 0 }, Infinity]);
    // A condition is met by one, if its power is enough.
    const majesty = (minPower: number): ClauseDef[] => defs("Colossal Majesty").map((d) => ({ ...d, asks: { ...d.asks!, if: { ...d.asks!.if!, minPower } as never } }));
    expect([uses(majesty(3)), uses(majesty(4)), usesOf({ costs: [], run: majesty(3), rules: [] }, false, 2)(kind).n]).toEqual([1, 0, 0]);
  });
  test("no card is drawn from a library that has none", () => {
    const all = uses(play([...times(4, cheap), ...times(3, (i) => spell(9, `Bear ${i}`)), ...swamps(6)], { trials: 200, turns: 9 })), dry = all.filter((u) => u.from >= 13 && u.draws === 0);
    expect(dry.length).toBeGreaterThan(5);
    for (const u of dry) expect(u.steps).toBe("create,lose-life");
  });
});
