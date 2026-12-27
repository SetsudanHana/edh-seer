/** "CHOOSE ONE OR MORE" AT OUR FIRST MAIN PHASE: Black Market Connections (#1993; owner ruling 2026-12-26; the option `tokens`). The row is the card as this tree derives it (`__fixtures__/token-cards.json`):
 *  "At the beginning of your first main phase, choose one or more —\n• Sell Contraband — Create a Treasure token. You lose 1 life.\n• Buy Information — Draw a card. You lose 2 life.\n• Hire a Mercenary — Create a 3/2 colorless Shapeshifter creature token with changeling. You lose 3 life. (It is every creature type.)"
 *  The Treasure and the card each turn; the Treasure alone where both would leave less than 10 life; the creature never, for none is made. */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import type { DeckCard } from "../../types.js";
import { CREATURE_MODE, type ClauseDef } from "./clauses.js";
import { planCard } from "./clause-plan.js";
import { countCheck } from "./counts.js";
import { EV_CAST, EV_CREATE_TOKEN, EV_DRAW, EV_ENTERS, EV_FIRST_MAIN, EV_LAND_PLAY, EV_SACRIFICE, EV_SECOND_MAIN } from "./events.js";
import { NOTHING_DIES } from "./half-card.js";
import { boardCheck, extraCheck, simulateLegacy, tokenCheck, zoneCheck, type LegacyOptions } from "./legacy.js";
import { heldUpCheck } from "./legacy-support.js";
import { readCard } from "./more-triggers.js";
import { withTokens } from "./tokens.js";

vi.setConfig({ testTimeout: 60_000 });
const fx = JSON.parse(readFileSync(new URL("./__fixtures__/token-cards.json", import.meta.url), "utf8")) as Record<string, unknown>;
const BMC = "Black Market Connections", ID = `${BMC}#1`, TREASURE = "Treasure Token";
const real = (n = BMC, over: Record<string, unknown> = {}): DeckCard => { const d = structuredClone(fx[n]) as DeckCard; d.card = { ...d.card, ...over } as never; return d; };
const cheap = (): DeckCard => real(BMC, { manaCost: "{1}", manaValue: 1 });
const times = (n: number, f: (i: number) => DeckCard): DeckCard[] => Array.from({ length: n }, (_, i) => f(i));
const swamps = (n: number): DeckCard[] => times(n, () => ({ card: { name: "Swamp", typeLine: "Basic Land — Swamp", oracleText: "({T}: Add {B}.)", keywords: [], colors: [], colorIdentity: ["B"], producedMana: ["B"], manaValue: 0, manaCost: "", layout: "normal" }, tags: null }) as unknown as DeckCard);
const spell = (mv: number, name = `Spell ${mv}`): DeckCard => ({ card: { name, typeLine: "Creature — Bear", oracleText: "", keywords: [], colors: [], colorIdentity: [], manaValue: mv, manaCost: `{${mv}}`, power: "1", toughness: "1", layout: "normal" }, tags: null }) as unknown as DeckCard;

type Trace = Parameters<NonNullable<LegacyOptions["clauseTrace"]>>[0];
const options = (extra: Partial<LegacyOptions> = {}): LegacyOptions => ({ answers: new Set<string>(), protection: new Set<string>(), trials: 80, turns: 9, seed: 7, holdUp: 0, mulligan: false, memoCheck: true, tokens: true, ...extra });
const play = (deck: DeckCard[], extra: Partial<LegacyOptions> = {}): Trace[] => { const ev: Trace[] = []; simulateLegacy(deck, options({ clauseTrace: (e) => ev.push(e), ...extra })); return ev; };
const plan = (dc: DeckCard, tokens = true, beside: DeckCard[] = []): ReturnType<typeof planCard> => { const r = [dc, ...beside].map(readCard); return planCard((tokens ? withTokens(r) : r)[0]!, false, undefined, NOTHING_DIES); };
interface Use { trial: number; turn: number; from: number; to: number; draws: number; made: number; steps: string; at: number; end: number }
/** Each time the ability resolves: the life before and after, the cards it draws, the Treasures it makes, and its steps. */
function uses(ev: Trace[]): Use[] {
  const out: Use[] = [];
  let start = -1;
  ev.forEach((e, i) => {
    if (e.kind === "step" && e.clause === ID && start < 0) start = i;
    if (e.kind !== "resolve-end" || e.clause !== ID) return;
    const mine = ev.slice(start, i + 1), emits = (k: number): number => mine.filter((x) => x.kind === "emit" && x.event === k).length;
    out.push({ trial: e.trial, turn: e.turn, from: mine[0]!.life, to: e.life, draws: emits(EV_DRAW), made: emits(EV_CREATE_TOKEN), steps: mine.filter((x) => x.kind === "step").map((x) => x.card).join(), at: start, end: i });
    start = -1;
  });
  return out;
}

beforeAll(() => { countCheck.on = true; extraCheck.on = true; boardCheck.on = true; zoneCheck.on = true; heldUpCheck.on = true; tokenCheck.on = true; });
afterAll(() => { countCheck.on = false; extraCheck.on = false; boardCheck.on = false; zoneCheck.on = false; heldUpCheck.on = false; tokenCheck.on = false; });

describe("the card is read whole, and two of its three modes are run", () => {
  test("the steps of the modes taken in printed order, the cheapest alone for low life, and the creature left out by name", () => {
    const p = plan(real()), d = p.run[0]!, said = (x: ClauseDef): unknown => x.steps.map((s) => [s.op, s.token, (s.amount as { fixed: number }).fixed]);
    expect([p.refusal, p.run.length, d.listen, d.kind]).toEqual([undefined, 1, ["first-main"], "triggered"]);
    expect(said(d)).toEqual([["create", "treasure", 1], ["lose-life", undefined, 1], ["draw", undefined, 1], ["lose-life", undefined, 2]]);
    expect(said(d.low!)).toEqual([["create", "treasure", 1], ["lose-life", undefined, 1]]);
    expect(d.leftOut).toEqual([{ clause: 4, reason: CREATURE_MODE }]);
  });
  test("without the option it is the modal clause it was, and nothing of it runs", () => {
    const p = plan(real(), false);
    expect([p.run, p.reasons.get(1)]).toEqual([[], "kind: modal"]);
    const deck = [...times(12, cheap), ...times(18, (i) => spell(2, `Bear ${i}`)), ...swamps(20)], ev = play(deck, { tokens: false });
    expect(ev.filter((e) => e.kind === "emit" && e.event === EV_ENTERS && e.card === BMC).length).toBeGreaterThan(50);
    expect([uses(ev).length, new Set(ev.map((e) => e.life))]).toEqual([0, new Set([40])]);
  });
  test("the not-run list names the creature mode, on the clause that prints it, once and with nothing else of the card", () => {
    const rows = simulateLegacy([cheap(), cheap(), ...swamps(20)], options({ trials: 1, turns: 1, reportUnhandled: true })).unhandled!.filter((u) => u.card === BMC);
    expect(rows.map((u) => [u.clause, u.reason])).toEqual([[4, CREATURE_MODE]]);
    expect(rows[0]!.sentence).toContain("Create a 3/2 colorless Shapeshifter creature token");
  });
  test("a cost, a choice or a counted number in a mode leaves that mode out, and a card with none left is refused", () => {
    const changed = (f: (modes: Record<string, unknown>[][]) => void): ReturnType<typeof planCard> => { const c = real(); f((c.tags!.units as never as { modes: { modes: Record<string, unknown>[][] } }[])[0]!.modes.modes); return plan(c, true, [real("Rapacious Dragon")]); };
    const left = (p: ReturnType<typeof planCard>): unknown => p.run[0]!.leftOut!.map((x) => x.clause);
    expect(left(changed((m) => { m[1]![1] = { op: "discard", amount: { fixed: 1 } }; }))).toEqual([3, 4]);
    expect(left(changed((m) => { m[1]![0] = { op: "destroy" }; }))).toEqual([3, 4]);
    expect(left(changed((m) => { m[1]![0]!.may = true; }))).toEqual([3, 4]);
    expect(left(changed((m) => { m[1]![0]!.amount = { count: "hand" }; }))).toEqual([3, 4]);
    const one = changed((m) => { m[1]![1] = { op: "discard", amount: { fixed: 1 } }; }).run[0]!;
    expect([one.steps.map((s) => s.op), one.low]).toEqual([["create", "lose-life"], undefined]);
    // The Treasure's own mode is refused too: then no mode is left, and the reason says so.
    expect(changed((m) => { m[0]![1] = { op: "discard", amount: { fixed: 1 } }; m[1]![1] = { op: "discard", amount: { fixed: 1 } }; }).reasons.get(1)).toMatch(/^kind: modal \(no mode can be run: /);
  });
  test("a mode that costs less than the Treasure's is the one for low life", () => {
    const c = real(), m = (c.tags!.units as never as { modes: { modes: { op: string; amount: object }[][] } }[])[0]!.modes.modes;
    m[0]![1]!.amount = { fixed: 5 };
    expect(plan(c).run[0]!.low!.steps.map((s) => s.op)).toEqual(["draw", "lose-life"]);
  });
  test("a \"choose one or more\" of another moment, of fewer modes, or with no token of the table stays modal", () => {
    type U = { kind: string; header: { events: string[] }; modes: { choose: number; min?: number; modes: { op: string; amount: object; abilities: number[] }[][] } };
    const why = (f: (u: U) => void): unknown => { const c = real(); f((c.tags!.units as never as U[])[0]!); const p = plan(c); return [p.run.length, p.reasons.get(1)]; };
    expect(why(() => undefined)).toEqual([1, undefined]);
    for (const f of [(u: U) => { u.header.events = ["second-main"]; }, (u: U) => { u.modes.choose = 2; }, (u: U) => { delete u.modes.min; }, (u: U) => { u.modes.modes[0]![0] = { op: "draw", amount: { fixed: 1 }, abilities: u.modes.modes[1]![0]!.abilities }; }]) expect(why(f)).toEqual([0, "kind: modal"]);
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
  test("no card is drawn from a library that has none", () => {
    const all = uses(play([...times(4, cheap), ...times(3, (i) => spell(9, `Bear ${i}`)), ...swamps(6)], { trials: 200, turns: 9 })), dry = all.filter((u) => u.from >= 13 && u.draws === 0);
    expect(dry.length).toBeGreaterThan(5);
    for (const u of dry) expect(u.steps).toBe("create,lose-life");
  });
});
