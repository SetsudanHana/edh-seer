/** A CONDITION INSIDE AN EFFECT, AND "YOU MAY ... IF YOU DO" (#1993): "Draw a card. If a graveyard has twenty or more cards in it, draw three cards instead", "you may pay {X}, where X is less than or equal to the amount of life you gained. If you do, draw X cards". Real rows, derived in memory from Mongo text and clauses (`__fixtures__/if-you-do-cards.json`), some for another cost. The checks of the engine are on in every game, so each condition is worked out a second time from the printed cards (`byThePrint`). */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { manaTags, triggerLine } from "../../mana-test-support.js";
import type { DeckCard } from "../../types.js";
import { countCheck, leavesFree } from "./counts.js";
import { hears } from "./dispatch.js";
import { EV_CAST, EV_COUNTER_ADDED, EV_CREATE_TOKEN, EV_DISCARD, EV_DRAW, EV_ENTERS, EV_LEAVES, EV_LOSE_LIFE, EV_SACRIFICE, EV_UPKEEP } from "./events.js";
import { harmless } from "./harmless.js";
import { boardCheck, cycleCheck, extraCheck, gameStreams, simulateLegacy, tokenCheck, zoneCheck, type LegacyOptions } from "./legacy.js";

const fx = JSON.parse(readFileSync(new URL("./__fixtures__/if-you-do-cards.json", import.meta.url), "utf8")) as Record<string, DeckCard>;
const real = (n: string, over: Record<string, unknown> = {}): DeckCard => { const d = structuredClone(fx[n]!); d.card = { ...d.card, ...over } as never; return d; };
/** The card for so much generic mana. */
const cheap = (n: string, mv = 1): DeckCard => real(n, { manaCost: `{${mv}}`, manaValue: mv });
const times = (n: number, f: (i: number) => DeckCard): DeckCard[] => Array.from({ length: n }, (_, i) => f(i));
const LETTER: Record<string, string> = { Swamp: "B", Mountain: "R", Forest: "G", Island: "U", Plains: "W" };
const land = (name: string): DeckCard => ({ card: { name, typeLine: `Basic Land — ${name}`, oracleText: `({T}: Add {${LETTER[name]}}.)`, keywords: [], colors: [], colorIdentity: [], producedMana: [LETTER[name]], manaValue: 0, manaCost: "", layout: "normal" }, tags: null }) as unknown as DeckCard;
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

const CHECKS = [countCheck, extraCheck, boardCheck, zoneCheck, tokenCheck, cycleCheck];
beforeAll(() => { for (const c of CHECKS) c.on = true; });
afterAll(() => { for (const c of CHECKS) c.on = false; });

/** What happened from each time the clause began to do something until it was done. `first`: the step it begins with, for one that may run twice in a row. */
const runs = (ev: Trace[], clause: string, first?: string): Trace[][] => {
  const out: Trace[][] = [];
  for (let i = 0; i < ev.length; i++) {
    if (ev[i]!.kind !== "step" || ev[i]!.clause !== clause) continue;
    let j = i; while (j < ev.length && ev[j]!.kind !== "resolve-end" && !(ev[j]!.kind === "emit" && ev[j]!.event === EV_CAST) && !(j > i && first !== undefined && ev[j]!.kind === "step" && ev[j]!.card === first) && !(ev[j]!.kind === "step" && ev[j]!.clause !== clause) && ev[j]!.trial === ev[i]!.trial && ev[j]!.turn === ev[i]!.turn) j++;
    out.push(ev.slice(i, j));
    i = j - 1;
  }
  return out;
};
/** Up to the last of its steps, the life: what follows a cast at our upkeep is the draw of the turn. */
const untilLoss = (r: Trace[]): Trace[] => r.slice(0, r.findIndex((e) => e.kind === "step" && e.card === "lose-life"));
const DRAW = (r: Trace[]): number => of(r, "emit", EV_DRAW).length;

describe("the condition of a step", () => {
  const yard = (need: number, kinds?: true): Record<string, unknown> => ({ kind: "yard", need, ...(kinds === undefined ? {} : { kinds }), text: `${need} in the yard` });
  test("is asked once for the clause: what its first step did is no reason for the second", () => {
    const sift = (i: number): DeckCard => made(`Sift ${i}`, "Sorcery", "Mill five cards. If five or more cards are in your graveyard, draw a card instead.", { kind: "spell", steps: [{ op: "mill", amount: { fixed: 5 }, on: { if: yard(5), not: true } }, { op: "draw", amount: { fixed: 1 }, on: { if: yard(5) } }] });
    const { ev } = play([...times(20, sift), ...times(24, () => land("Island")), ...times(30, idle)]), all = of(ev, "step").filter((e) => e.clause!.startsWith("Sift"));
    for (const op of ["mill", "draw"]) expect(all.filter((e) => e.card === op).length).toBeGreaterThan(8);
    for (const e of all) expect(e.card).toBe(e.gy - 1 >= 5 ? "draw" : "mill");
  });
  test("a spell that is resolving is no kind of card in the graveyard", () => {
    const { ev } = play([...times(12, (i) => made(`Echo ${i}`, "Instant", "Draw a card. If an instant card is there, draw two.", { kind: "spell", steps: [{ op: "draw", amount: { fixed: 1 }, on: { if: yard(1, true), not: true } }, { op: "draw", amount: { fixed: 2 }, on: { if: yard(1, true) } }] })), ...times(24, () => land("Island"))]), r = of(ev, "step").filter((e) => e.clause!.startsWith("Echo"));
    const first = new Map<number, Trace[]>();
    for (const e of r) first.set(e.trial, [...(first.get(e.trial) ?? []), e]);
    let one = 0;
    for (const l of first.values()) if (l[0]!.gy === 1) { one++; const k = ev.indexOf(l[0]!); expect(of(ev.slice(k, k + 3), "emit", EV_DRAW).length).toBe(1); }
    expect(one).toBeGreaterThan(5);
  });
  test("the city's blessing is noted for a step alone, and a permanent that goes by its own text is none of three", () => {
    const bless = { kind: "blessing", text: "you have the city's blessing" }, climber = (i: number): DeckCard => { const d = spell(1, `Climber ${i}`); d.card.keywords = ["Ascend"]; return d; };
    const gold = (i: number): DeckCard => made(`Gold ${i}`, "Sorcery", "Draw a card. If you have the city's blessing, draw two cards instead.", { kind: "spell", steps: [{ op: "draw", amount: { fixed: 1 }, on: { if: bless, not: true } }, { op: "draw", amount: { fixed: 2 }, on: { if: bless } }] });
    const { ev } = play([...times(12, gold), ...times(8, climber), ...times(16, () => land("Forest")), ...times(14, () => spell(1))], { turns: 9 }), all = of(ev, "step").filter((e) => e.clause!.startsWith("Gold")), n = all.map((e) => { const k = ev.indexOf(e); const out = of(ev.slice(0, k), "emit", EV_ENTERS).filter((x) => x.trial === e.trial); return [out.some((x) => x.card.startsWith("Climber")) ? out.length : 0, ev.slice(k + 1).findIndex((x) => x.kind !== "emit" || x.event !== EV_DRAW)] as const; });
    for (const k of [1, 2]) expect(n.filter((x) => x[1] === k).length).toBeGreaterThan(5);
    for (const [out, drew] of n) expect(drew).toBe(out >= 10 ? 2 : 1);
    const wisp = (i: number, own: string): DeckCard => { const d = spell(1, `Wisp ${i}`, "Artifact"); d.card.oracleText = own; return d; }, step = (amount: number, not?: true): Record<string, unknown> => ({ op: "draw", amount: { fixed: amount }, on: { if: { kind: "control", need: 3, nouns: ["artifact"], text: "you control three or more artifacts" }, ...(not === undefined ? {} : { not }) } });
    for (const [own, most] of [["At the beginning of your end step, sacrifice this artifact.", 1], ["", 2]] as const) {
      const t = play([...times(12, (i) => made(`Cog ${i}`, "Sorcery", "Draw a card. If you control three or more artifacts, draw two cards instead.", { kind: "spell", steps: [step(1, true), step(2)] })), ...times(16, () => land("Forest")), ...times(16, (i) => wisp(i, own))]).ev, l = of(t, "step").filter((e) => e.clause!.startsWith("Cog")).map((e) => { const k = t.indexOf(e); return t.slice(k + 1).findIndex((x) => x.kind !== "emit" || x.event !== EV_DRAW); });
      expect(l.length).toBeGreaterThan(10);
      expect(Math.max(...l)).toBe(most);
    }
  });
  test("the ability of a token is let go only where the token is not made", () => {
    const quoted = { kind: "granted", id: 2, parentId: 1, text: "Whenever you cast a noncreature spell, this token deals 1 damage to each opponent.", abilityType: "triggered" }, maker = { kind: "ability", id: 1, text: "Draw a card.", abilityType: "spell" };
    const why = (reason: string): string | undefined => harmless({ card: real("Transpose").card, segs: [maker, quoted], units: [], run: [{ clause: 1, steps: [], leftOut: [{ clause: 1, reason }] }], out: () => false } as never, quoted as never, undefined);
    expect(why("unit: a token that only hits opponents")).toContain("a token that is not made");
    expect(why("unit: another thing")).toBeUndefined();
  });
  test("a draw at our end step is told in advance by what is true then", () => {
    const { ev } = play([...times(6, (i) => made(`Vigil ${i}`, "Enchantment", "At the beginning of your end step, draw a card. If three or more cards are in your graveyard, draw two instead.", { kind: "triggered", trigger: { events: ["end-step"], actor: "you" }, steps: [{ op: "draw", amount: { fixed: 1 }, on: { if: yard(3), not: true } }, { op: "draw", amount: { fixed: 2 }, on: { if: yard(3) } }] })), ...times(8, (i) => does("mill", 3, i)), ...times(24, () => land("Island")), ...times(20, idle)]), turns = countCheck.turns, r = of(ev, "step").filter((e) => e.clause!.startsWith("Vigil"));
    expect(r.length).toBeGreaterThan(20);
    expect(turns).toBeGreaterThan(0);
  });
});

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
    for (const x of r) { expect(DRAW(untilLoss(x))).toBe(1); expect(of(x, "discard").length).toBe(1); expect(of(x, "step").map((e) => e.card)).toEqual(["draw", "discard", "lose-life"]); }
    const low = play(deck(30), { turns: 9 }).ev, lost = low.filter((e) => e.kind === "step" && e.card === "lose-life" && e.clause!.startsWith("lose-life 30"));
    expect(lost.length).toBeGreaterThan(1);
    for (const e of steps(low, id, "draw")) expect(e.life).toBeGreaterThan(10);
  });
  describe("rebound (CR 702.88a)", () => {
    const id = "Transpose#1", file = (f: string, n: string, mv = 1): DeckCard => { const d = structuredClone((JSON.parse(readFileSync(new URL(`./__fixtures__/${f}-cards.json`, import.meta.url), "utf8")) as Record<string, DeckCard>)[n]!); d.card = { ...d.card, manaCost: `{${mv}}`, manaValue: mv } as never; return d; };
    /** Every cast of it, and whether it is the free one of our upkeep: nothing is drawn for the turn yet. */
    const casts = (ev: Trace[]): { e: Trace; free: boolean }[] => of(ev, "emit", EV_CAST, "Transpose").map((e) => { const from = ev.indexOf(of(ev, "emit", EV_UPKEEP).find((x) => key(x) === key(e))!), now = ev.slice(from, ev.indexOf(e)); return { e, free: of(now, "emit", EV_ENTERS).every((x) => x.card.endsWith(" Token")) && of(now, "emit", EV_DRAW).length === steps(now, id, "draw").length }; });
    test("it is exiled as it resolves, cast again for nothing at our next upkeep, and only then can it come back from the graveyard", () => {
      const { ev } = play([cheap("Transpose"), ...times(12, () => cheap("Archaeomancer")), ...times(20, () => land("Swamp")), ...times(6, (i) => spell(1, `Zap ${i}`, "Instant"))], { turns: 10, trials: 40 });
      let free = 0, back = 0;
      for (let t = 0; t < 40; t++) {
        const l = casts(ev.filter((e) => e.trial === t));
        l.forEach((c, i) => { expect(c.free, `${t} ${i}`).toBe(i % 2 === 1); if (i % 2 === 1) { free++; expect(c.e.turn).toBe(l[i - 1]!.e.turn + 1); } else if (i > 0) back++; });
      }
      expect(free).toBeGreaterThan(20);
      expect(back).toBeGreaterThan(5);
    });
    test("the second cast draws, discards and costs the life again, and is a spell of the turn to what counts them", () => {
      const swift = (name: string, mv: number): DeckCard => file("trigger-asks", name, mv), { ev } = play([...times(6, () => cheap("Transpose")), ...times(6, () => swift("Alphinaud Leveilleur", 1)), ...times(20, () => land("Swamp")), ...times(12, (i) => spell(1, `Zap ${i}`, "Sorcery"))], { turns: 8, trials: 16 }), l = casts(ev).filter((c) => c.free);
      expect(l.length).toBeGreaterThan(15);
      for (const { e } of l) { const r = runs(ev.slice(ev.indexOf(e)), id)[0]!; expect([DRAW(untilLoss(r)), of(r, "discard").length]).toEqual([1, 1]); expect(of(ev.slice(ev.indexOf(e)), "emit", EV_LOSE_LIFE)[0]!.life).toBe(e.life - 1); }
      // The second spell of a turn that began with one: the first of the main phase.
      const second = l.filter(({ e }) => l.filter((x) => key(x.e) === key(e)).length === 1).flatMap(({ e }) => { const all = of(ev, "emit", EV_CAST).filter((x) => key(x) === key(e)), pal = of(ev.slice(0, ev.indexOf(e)), "emit", EV_ENTERS, "Alphinaud Leveilleur").some((x) => x.trial === e.trial); return !pal || all.length < 2 ? [] : [fired(ev, "Alphinaud Leveilleur#3").filter((x) => key(x) === key(e)).map((x) => ev.indexOf(x) > ev.indexOf(all[1]!) && (all[2] === undefined || ev.indexOf(x) < ev.indexOf(all[2])))]; });
      expect(second.length).toBeGreaterThan(3);
      for (const s of second) { expect(s.length).toBeGreaterThan(0); expect(s.every(Boolean)).toBe(true); }
    });
    test("not with ten life left, and not out of an empty library: it stays in exile", () => {
      const low = play([...times(8, () => cheap("Transpose")), ...times(20, () => land("Swamp")), ...times(8, (i) => leak(7, i)), ...times(6, idle)], { turns: 9, trials: 20 }).ev, l = casts(low);
      const stuck = l.filter((c) => !c.free && c.e.turn < 9 && !l.some((x) => x.free && x.e.trial === c.e.trial && x.e.turn === c.e.turn + 1));
      expect(stuck.length).toBeGreaterThan(2);
      for (const c of l) if (c.free) expect(c.e.life).toBeGreaterThan(10);
      const thin = play([...times(4, () => cheap("Transpose")), ...times(10, () => land("Swamp"))], { turns: 10, trials: 20 }).ev;
      expect(casts(thin).filter((c) => c.free).length).toBeGreaterThan(10);
      for (const c of casts(thin)) if (c.free) expect(c.e.lib).toBeGreaterThan(0);
    });
    test("with no card in the hand it stays in exile, unless something of ours hears the cast or the discard", () => {
      // Each of our upkeeps with one of them waiting from the turn before: the cards in the hand, whether an Ear is out, and whether it is cast.
      const waits = (ear: DeckCard[]): { hand: number; ear: boolean; cast: boolean }[] => {
        const { ev } = play([...times(16, () => cheap("Transpose")), ...times(28, () => land("Swamp")), ...ear], { turns: 8, trials: 32, memoCheck: false }), l = casts(ev);
        return of(ev, "emit", EV_UPKEEP).filter((u) => l.filter((c) => !c.free && c.e.trial === u.trial && c.e.turn === u.turn - 1).length === 1 && u.lib > 0).map((u) => ({ hand: u.hand, ear: of(ev.slice(0, ev.indexOf(u)), "emit", EV_ENTERS).some((x) => x.trial === u.trial && x.card.startsWith("Ear")), cast: l.some((c) => c.free && key(c.e) === key(u)) }));
      };
      const ear = (event: string, filter?: object, pays = true, cost?: object) => (i: number): DeckCard => { const d = made(`Ear ${i}`, "Enchantment", `Whenever you ${event} a card, create a Treasure token.`, { kind: "triggered", trigger: { events: [event], actor: "you" }, steps: [pays ? { op: "create", amount: { fixed: 1 }, abilities: [0] } : { op: "gain-life", amount: { fixed: 1 } }], ...(cost === undefined ? {} : { cost }) }, 0); d.tags!.abilities = token("Treasure", 0).tags!.abilities.map((a) => ({ ...a, kind: "triggered", clause: 1, ...(filter === undefined ? {} : { trigger: { subject: filter } }) })) as never; return d; };
      const none = waits([]), bare = none.filter((w) => w.hand === 0), held = none.filter((w) => w.hand > 0);
      expect(bare.length).toBeGreaterThan(5);
      expect(held.length).toBeGreaterThan(5);
      expect(bare.filter((w) => w.cast)).toEqual([]);
      expect(held.filter((w) => !w.cast)).toEqual([]);
      const creature = { control: "you", token: null, type: "creature" }, instant = { control: "you", token: null, type: "instant" }, second = (i: number): DeckCard => { const d = file("trigger-asks", "Alphinaud Leveilleur", 0); d.card = { ...d.card, name: `Ear ${i}` }; return d; };
      for (const [make, want] of [[second, false], [ear("cast", instant, true, { mana: "{1}" }), false], [ear("cast", instant), true], [ear("discard"), true], [ear("cast", creature), false], [ear("cast", instant, false), false], [ear("discard", creature), false]] as const) {
        const l = waits(times(8, make)).filter((w) => w.hand === 0 && w.ear);
        expect(l.length, make(0).card.oracleText!).toBeGreaterThan(1);
        expect(l.every((w) => w.cast === want), make(0).card.oracleText!).toBe(true);
      }
    });
    test("a spell that waits until it draws three, cast by itself, goes to exile the same way", () => {
      const echo = made("Echo", "Sorcery", "Draw three cards.", { kind: "spell", steps: [{ op: "draw", amount: { count: "opponents" } }], counted: { steps: [{ op: "draw", amount: { count: "opponents" } }] }, beside: ["the second cast out of exile"] }), { ev, res } = play([...times(4, () => echo), ...times(30, () => land("Swamp")), ...times(20, idle)], { turns: 8, trials: 20 }), l = of(ev, "emit", EV_CAST, "Echo"), pair = l.filter((e) => l.some((x) => x.trial === e.trial && x.turn === e.turn + 1));
      expect(pair.length).toBeGreaterThan(8);
      // The cards of the graveyard: none of it after the first cast.
      for (const e of pair) if (l.filter((x) => x.trial === e.trial && x.turn <= e.turn).length === 1) expect(ev.slice(ev.indexOf(e)).find((x) => x.kind === "emit" && x.event === EV_UPKEEP)!.gy - of(ev.slice(ev.indexOf(e)), "emit", EV_DISCARD).filter((x) => key(x) === key(e)).length).toBe(e.gy);
      expect(res.unhandled!.map((u) => u.reason)).not.toContain("unit: the second cast out of exile");
      // It gives more than it takes, and so does one that makes a token: cast with an empty hand too.
      const box = token("Treasure", 0); Object.assign(box.tags!.units![0]!, { beside: ["the second cast out of exile"] });
      const sip = made("Sip", "Sorcery", "Draw a card.", { kind: "spell", steps: [{ op: "draw", amount: { fixed: 1 } }], beside: ["the second cast out of exile"] });
      for (const d of [sip, box]) {
        const all = play([...times(10, () => d), ...times(12, () => land("Swamp")), ...times(30, () => spell(0))], { turns: 9, trials: 20, memoCheck: false }).ev, ups = of(all, "emit", EV_UPKEEP).filter((u) => u.hand === 0), next = ups.map((u) => all.slice(all.indexOf(u) + 1).find((x) => x.kind === "emit" && (x.event === EV_CAST || x.event === EV_DRAW))!);
        expect(next.filter((x) => x.event === EV_CAST && x.card === d.card.name).length, d.card.name).toBeGreaterThan(1);
      }
    });
    test("cast out of exile it has no second cast", () => {
      const luck = play([...times(8, () => file("exile-play", "Count on Luck")), ...times(10, () => cheap("Transpose")), ...times(14, () => land("Swamp"))], { turns: 7, trials: 20 }).ev;
      let lent = 0;
      for (let t = 0; t < 20; t++) {
        const ev = luck.filter((e) => e.trial === t), l = casts(ev), given = new Set(of(ev, "lend").filter((e) => e.card === "Transpose").map(key));
        for (let n = 2; n <= 7; n++) { const before = l.filter((c) => !c.free && c.e.turn === n - 1), now = l.filter((c) => c.free && c.e.turn === n); if (before.length === 1 && given.has(`${t}:${n - 1}`) && of(ev, "spoil").filter((e) => e.turn === n - 1 && e.card === "Transpose").length === 0) { lent++; expect(now.length, `${t}:${n}`).toBe(0); } }
      }
      expect(lent).toBeGreaterThan(3);
    });
    test("the mana a first spell brings is gone with the upkeep", () => {
      const rodeo = (i: number): DeckCard => { const d = spell(1, `Rodeo ${i}`); d.card.oracleText = "Whenever you cast your first spell each turn, add {R}{R}."; d.tags = manaTags([triggerLine("cast", "your first spell each turn", ["R"], 2, { trigger: { event: "cast", text: "your first spell each turn", subject: { control: "you", token: null, type: "spell", scope: "each" } as never } })]); return d; };
      const seen_: string[] = [], { ev } = play([...times(8, () => cheap("Transpose")), ...times(8, rodeo), ...times(20, () => land("Mountain")), ...times(8, (i) => spell(2, `Zap ${i}`, "Sorcery"))], { turns: 6, trials: 14, memoCheck: false, castTriggerMana: true, castTriggerTrace: (e) => { seen_.push(`${e.trial}:${e.turn}`); } } as Partial<LegacyOptions>);
      const early = new Set(casts(ev).filter((c) => c.free).map((c) => key(c.e)));
      expect(seen_.length).toBeGreaterThan(10);
      expect(early.size).toBeGreaterThan(10);
      for (const k of seen_) expect(early.has(k), k).toBe(false);
    });
    test("of a card that waits for the third spell of a turn, it is the first", () => {
      const third = (i: number): DeckCard => { const d = spell(1, `Ashling ${i}`, "Artifact"); d.card.oracleText = "Magecraft"; d.tags = manaTags([triggerLine("cast", "an instant or sorcery spell", ["R"], 4, { gate: { kind: "unknown", text: "it's the third time" } as never })]); return d; };
      const at: [string, number][] = [], more = play([...times(8, () => cheap("Transpose")), ...times(6, third), ...times(20, () => land("Mountain")), ...times(16, (i) => spell(1, `Zap ${i}`, "Sorcery"))], { turns: 8, trials: 40, memoCheck: false, castTriggerMana: true, castTriggerTrace: (e) => { at.push([`${e.trial}:${e.turn}`, e.castIndex]); } } as Partial<LegacyOptions>).ev;
      const began = new Set(casts(more).filter((c) => c.free).map((c) => key(c.e))), plain = at.filter(([k]) => began.has(k) && !of(more, "emit", EV_CAST).some((e) => key(e) === k && e.card.startsWith("Ashling")));
      expect(plain.length).toBeGreaterThan(3);
      for (const [k, n] of plain) expect(n, k).toBe(2);
    });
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

/** The mana of the cards cast in a turn. */
const castMana = (ev: Trace[], of_: ReadonlyMap<string, number>, k: string): number => of(ev, "emit", EV_CAST).filter((e) => key(e) === k).reduce((n, e) => n + (of_.get(e.card) ?? 0), 0);
/** The lands out as the turn ends, for a deck of basic lands. */
const landsAt = (ev: Trace[], e: Trace, name: string): number => of(ev, "emit", EV_ENTERS, name).filter((x) => x.trial === e.trial && x.turn <= e.turn).length;
/** Loses so much life at each of our upkeeps. */
const leak = (n: number, i = 0): DeckCard => made(`Leak ${i}`, "Enchantment", `At the beginning of your upkeep, you lose ${n} life.`, { kind: "triggered", trigger: { events: ["upkeep"], actor: "you" }, steps: [{ op: "lose-life", amount: { fixed: n } }] });

const token = (kind: string, i: number): DeckCard => { const d = made(`${kind} Box ${i}`, "Sorcery", `Create a ${kind} token.`, { kind: "spell", steps: [{ op: "create", amount: { fixed: 1 }, abilities: [0] }] }); (d.tags as { abilities: unknown[] }).abilities = [{ kind: "spell", effect: { kind: "token" }, emits: [{ verb: "create-token", subject: { control: "you", token: true, type: "artifact", subtype: kind.toLowerCase() } }] }]; return d; };
/** Each look at the top of the library, and what it took. */
const looks = (ev: Trace[]): { at: Trace; took: string; paid: boolean }[] => ev.flatMap((e, i) => (e.kind !== "look" || e.event === -1 ? [] : (() => { const end = ev.slice(i).find((x) => x.kind === "look" && x.event === -1)!; return [{ at: e, took: end.card, paid: end.card !== "" }]; })()));

describe("i: pay for what was gained, or for a card of those milled", () => {
  test("the {1} is free where the best play takes no more without it", () => {
    expect(leavesFree([2, 3], 4, 1)).toBe(true);
    expect(leavesFree([2, 3], 5, 1)).toBe(false);
    expect(leavesFree([], 1, 1)).toBe(true);
    expect(leavesFree([], 0, 1)).toBe(false);
    expect(leavesFree([1, 1, 1], 3, 1)).toBe(false);
    expect(leavesFree([6], 5, 1)).toBe(true);
    expect(leavesFree([4], 5, 2)).toBe(false);
  });
  const WELL = "Well of Lost Dreams#1";
  test("Well of Lost Dreams: as many cards as life was gained and mana is to spare, and never more", () => {
    const deck = [...times(4, () => cheap("Well of Lost Dreams")), ...times(8, (i) => gains(4, i)), ...times(20, () => land("Plains")), ...times(10, idle)], mv = new Map([["Well of Lost Dreams", 1], ...times(8, (i) => gains(4, i)).map((c) => [c.card.name, 1] as const)]);
    const { ev } = play(deck, { turns: 8 }), r = runs(ev, WELL), by = new Map<string, number>();
    for (const x of r) { const n = DRAW(x); expect(n).toBeGreaterThan(0); expect(n).toBeLessThanOrEqual(4); by.set(key(x[0]!), (by.get(key(x[0]!)) ?? 0) + n); }
    const drew = r.map(DRAW);
    for (const n of [1, 2, 4]) expect(drew.filter((x) => x === n).length, `${n}`).toBeGreaterThan(0);
    let all = 0;
    for (const [k, n] of by) {
      const e = ev.find((x) => key(x) === k)!, lands = landsAt(ev, e, "Plains"), spent = castMana(ev, mv, k);
      expect(spent + n, k).toBeLessThanOrEqual(lands);
      if (spent + n === lands) all++;
    }
    expect(all).toBeGreaterThan(by.size / 2);
  });
  test("Well of Lost Dreams: a spell still to cast keeps its mana", () => {
    // Two lands at most, a Balm for {1} and a Bear for {1}: nothing is left.
    const deck = [...times(8, () => cheap("Well of Lost Dreams")), ...times(14, (i) => gains(4, i)), ...times(7, () => land("Plains")), ...times(20, () => spell(1))], { ev } = play(deck, { turns: 8 });
    const no = of(ev, "pay", 0).filter((e) => e.clause === WELL);
    expect(no.filter((e) => e.card === "a planned spell needs the mana" || e.card === "no mana for it").length).toBeGreaterThan(5);
    // What the turn still planned as it paid is cast after it.
    const yes = of(ev, "pay", 1).filter((e) => e.clause === WELL && e.card !== "");
    expect(yes.length).toBeGreaterThan(0);
    for (const e of yes) { const after = of(ev.slice(ev.indexOf(e)), "emit", EV_CAST).filter((x) => key(x) === key(e)).map((x) => x.card); for (const c of e.card.split(" | ")) { expect(after).toContain(c); after.splice(after.indexOf(c), 1); } }
  });
  test("Well of Lost Dreams: no more cards than the library holds", () => {
    const deck = [...times(4, () => cheap("Well of Lost Dreams")), ...times(8, (i) => gains(9, i)), ...times(14, () => land("Plains"))], r = runs(play(deck, { turns: 12 }).ev, WELL);
    expect(r.some((x) => x[0]!.lib < 9 && DRAW(x) === x[0]!.lib)).toBe(true);
    for (const x of r) expect(DRAW(x)).toBeLessThanOrEqual(x[0]!.lib);
  });
  test("two gains of different size: each payment is for the one that set it off", () => {
    const some = (a: number, b: number): DeckCard[] => [...times(6, (i) => gains(a, i)), ...times(6, (i) => gains(b, i))], last = (ev: Trace[], r: Trace[]): number => Number(/^Balm (\d)/.exec(ev.slice(0, ev.indexOf(r[0]!)).filter((e) => e.kind === "emit" && e.event === EV_CAST).at(-1)!.card)![1]);
    const sizes = (ev: Trace[], clause: string): [number, number, string][] => runs(ev, clause).map((r) => [last(ev, r), DRAW(r), `${r[0]!.trial}`]);
    const niv = sizes(play([...times(4, () => cheap("Niv-Mizzet, Ghost Counsel")), ...some(2, 5), ...times(20, () => land("Plains"))], { turns: 9, trials: 16 }).ev, NIV), well = sizes(play([...times(4, () => cheap("Well of Lost Dreams")), ...some(1, 4), ...times(24, () => land("Plains")), ...times(6, idle)], { turns: 9, trials: 16 }).ev, WELL);
    for (const [gained, drew] of niv) expect(drew).toBe(gained);
    for (const [gained, drew] of well) expect(drew).toBeLessThanOrEqual(gained);
    // In one game, both sizes, the smaller after the larger and the other way round.
    for (const [l, a, b] of [[niv, 2, 5], [well, 1, 4]] as const) for (const [x, y] of [[a, b], [b, a]]) expect(l.filter((r, i) => r[0] === y && l.slice(0, i).some((p) => p[0] === x && p[2] === r[2])).length).toBeGreaterThan(2);
    expect(well.filter((r) => r[0] === 4 && r[1] > 1).length).toBeGreaterThan(2);
  });
  const NIV = "Niv-Mizzet, Ghost Counsel#2";
  test("Niv-Mizzet, Ghost Counsel: the life back for as many cards, while ten are left", () => {
    const deck = [...times(4, () => cheap("Niv-Mizzet, Ghost Counsel")), ...times(10, (i) => gains(3, i)), ...times(4, (i) => leak(6, i)), ...times(20, () => land("Plains"))], { ev } = play(deck, { turns: 10, trials: 16 });
    const r = runs(ev, NIV), paid = of(ev, "pay", 1).filter((e) => e.clause === NIV), no = of(ev, "pay", 0).filter((e) => e.clause === NIV);
    expect(r.length).toBeGreaterThan(10);
    expect(r.length).toBe(paid.length);
    for (const x of r) expect(DRAW(x)).toBe(3);
    for (const e of paid) expect(e.life).toBeGreaterThanOrEqual(10);
    expect(no.filter((e) => e.card === "the life is needed").length).toBeGreaterThan(0);
    for (const e of no) if (e.card === "the life is needed") expect(e.life - 3).toBeLessThan(10);
    // It is no mana: paid at our upkeep too, and as the payment of life it is heard as a loss.
    expect(of(ev, "emit", EV_LOSE_LIFE, "Niv-Mizzet, Ghost Counsel").length).toBe(paid.length);
  });
  test("Niv-Mizzet, Ghost Counsel: life gained at our upkeep is paid too; not more cards than the library holds", () => {
    const fount = made("Fount", "Enchantment", "At the beginning of your upkeep, you gain 2 life.", { kind: "triggered", trigger: { events: ["upkeep"], actor: "you" }, steps: [{ op: "gain-life", amount: { fixed: 2 } }] });
    const { ev } = play([...times(4, () => cheap("Niv-Mizzet, Ghost Counsel")), ...times(6, () => fount), ...times(14, () => land("Plains"))], { turns: 12 });
    const r = runs(ev, NIV);
    expect(r.length).toBeGreaterThan(10);
    expect(of(ev, "pay", 0).filter((e) => e.clause === NIV && e.card === "the library is too small").length).toBeGreaterThan(0);
    for (const x of r) expect(DRAW(x)).toBe(2);
  });
  test("Ripples of Undeath: three cards milled each turn, one of them back for {1} and 3 life, while it costs no play", () => {
    const deck = [...times(3, () => cheap("Ripples of Undeath")), ...times(24, () => land("Swamp")), ...times(20, (i) => spell(3, `Ghoul ${i}`))], { ev } = play(deck, { turns: 9, trials: 16 }), l = looks(ev), mv = new Map<string, number>([["Ripples of Undeath", 1], ...Array.from({ length: 20 }, (_, i) => [`Ghoul ${i}`, 3] as const)]);
    expect(l.length).toBeGreaterThan(40);
    const yes = l.filter((x) => x.paid), no = l.filter((x) => !x.paid);
    expect(yes.length).toBeGreaterThan(10);
    expect(no.length).toBeGreaterThan(10);
    for (const x of yes) {
      const after = ev.slice(ev.indexOf(x.at)), next = after.find((e) => e.kind === "resolve-end")!;
      expect(next.life).toBe(x.at.life - 3);
      expect(next.hand).toBe(x.at.hand + 1);
      expect(next.gy).toBe(x.at.gy + Math.min(3, x.at.lib) - 1);
    }
    for (const x of no) { const next = ev.slice(ev.indexOf(x.at)).find((e) => e.kind === "resolve-end")!; expect([next.life, next.hand, next.gy]).toEqual([x.at.life, x.at.hand, x.at.gy + Math.min(3, x.at.lib)]); }
    // The mana is really gone: the turn casts what is left of it.
    let least = 9;
    for (const x of yes) { const n = yes.filter((y) => key(y.at) === key(x.at)).length, left = landsAt(ev, x.at, "Swamp") - n - castMana(ev, mv, key(x.at)); expect(left, key(x.at)).toBeGreaterThanOrEqual(0); least = Math.min(least, left); }
    expect(least).toBe(0);
  });
  test("Ripples of Undeath: a hand that wants all the mana pays nothing; nor does one with too little life, or with no source out", () => {
    const full = play([...times(3, () => cheap("Ripples of Undeath")), ...times(8, () => land("Swamp")), ...times(40, () => spell(1))], { turns: 6 }).ev, busy = looks(full), lands = (x: { at: Trace }): number => landsAt(full, { ...x.at, turn: x.at.turn - 1 }, "Swamp");
    // Each card of the hand but the land of the turn is a Bear for {1}.
    expect(busy.filter((x) => lands(x) > 0 && x.at.hand - 1 > lands(x)).length).toBeGreaterThan(8);
    for (const x of busy) if (x.paid) expect(x.at.hand).toBeLessThanOrEqual(lands(x));
    const low = play([...times(3, () => cheap("Ripples of Undeath")), ...times(24, () => land("Swamp")), ...times(4, (i) => leak(5, i)), ...times(20, (i) => spell(3, `Ghoul ${i}`))], { turns: 11, trials: 20 }).ev, l = looks(low);
    expect(l.filter((x) => x.paid && x.at.life < 20).length).toBeGreaterThan(0);
    for (const x of l) if (x.paid) expect(x.at.life).toBeGreaterThanOrEqual(13);
    expect(l.filter((x) => x.at.life < 13).length).toBeGreaterThan(5);
    const bare = play([...times(4, () => real("Ripples of Undeath", { manaCost: "{0}", manaValue: 0 })), ...times(4, () => land("Swamp")), ...times(40, (i) => spell(3, `Ghoul ${i}`))], { turns: 5, trials: 20 }).ev;
    const none = looks(bare).filter((x) => landsAt(bare, { ...x.at, turn: x.at.turn - 1 }, "Swamp") === 0);
    expect(none.length).toBeGreaterThan(5);
    expect(none.filter((x) => x.paid).length).toBe(0);
  });
  /** The hand as the trigger began to resolve: what the turn before left, and the turn's draws. */
  const handAt = (hands: ReadonlyMap<string, readonly string[]>, ev: Trace[], e: Trace): string[] | undefined => {
    const out = [...(hands.get(`${e.trial}:${e.turn - 1}`) ?? [])];
    for (const x of ev.slice(0, ev.indexOf(e))) if (x.kind === "emit" && key(x) === key(e)) { if (x.event === EV_DRAW) out.push(x.card); else if (x.event === EV_DISCARD) out.splice(out.indexOf(x.card), 1); }
    for (const x of ev.slice(0, ev.indexOf(e))) if (x.kind === "look" && x.event === -1 && key(x) === key(e) && x.card !== "") out.push(x.card.replace(/^hand: /, ""));
    return out.length === e.hand ? out : undefined;
  };
  const seen = { yes: 0, no: 0, two: 0, rich: 0, slow: 0 };
  /** Every payment of a deck, asked again of the hand, the commander and the Treasures; counted in `seen`. */
  const ask = (deck: DeckCard[], lead: DeckCard[], extra: Partial<LegacyOptions> = {}): void => {
    const hands = new Map<string, readonly string[]>(), { ev } = play(deck, { turns: 7, trials: 10, alsoPrice: lead, observe: (v) => { hands.set(`${v.trial}:${v.turn}`, v.hand.map((c) => c.name).filter((n) => !lead.some((c) => c.card.name === n))); }, ...extra });
    const costs = new Map([...deck, ...lead].map((d) => [d.card.name, d.card.manaValue! + (d.card.manaCost!.includes("{X}") ? 1 : 0)] as const)), games = new Map<number, Trace[]>();
    for (const e of ev) { const g = games.get(e.trial); if (g === undefined) games.set(e.trial, [e]); else g.push(e); }
    for (const e of of(ev, "pay")) {
      const game = games.get(e.trial)!, hand = handAt(hands, game, e), past = game.slice(0, game.indexOf(e));
      if (hand === undefined || (e.event === 0 && e.card !== "a play needs the mana")) continue;
      const due = of(past, "pay", 1).filter((x) => x.turn === e.turn).length, gold = of(past, "emit", EV_CREATE_TOKEN, "Treasure Token").length - of(past, "emit", EV_LEAVES, "Treasure Token").length, out = of(past, "emit", EV_ENTERS).filter((x) => x.card === "Swamp" || x.card === "Salt Marsh").length - due;
      const wants = [...hand.filter((n) => n !== "Swamp" && n !== "Salt Marsh" && !(extra.holdUp === undefined && n === "No")), ...lead.map((c) => c.card.name).filter((n) => of(past, "emit", EV_CAST, n).length === 0)];
      const all = out + (hand.includes("Swamp") ? 1 : 0), list = wants.map((n) => costs.get(n)!), x = wants.includes("Finale of Glory") && all >= 3;
      const free = out >= 1 && !x && leavesFree(list, all, 1) && leavesFree(list, all + gold, 1);
      expect(e.event === 1, `${key(e)} ${hand.join()} of ${out}, ${all}, ${gold}`).toBe(free);
      seen[free ? "yes" : "no"]++; if (due > 0) seen.two++; if (!free && out >= 1 && !hand.includes("Swamp") && hand.includes("Salt Marsh") && !x && leavesFree(list, all + 1, 1)) seen.slow++; if (gold > 0) seen.rich++;
    }
  };
  const some = (n: number, mv: number): DeckCard[] => times(n, (i) => spell(mv, `Ghoul ${mv}${i}`)), ripples = (n: number): DeckCard[] => times(n, () => cheap("Ripples of Undeath")), swamps = (n: number): DeckCard[] => times(n, () => land("Swamp"));
  test("Ripples of Undeath: the {1} is paid exactly where the hand and the commander leave it free", () => {
    ask([...ripples(6), ...swamps(20), ...some(8, 2), ...some(8, 3), ...some(8, 4)], [spell(4, "Old Ghoul", "Legendary Creature — Zombie")]);
    ask([...ripples(10), ...swamps(14), ...some(16, 4)], []);
    ask([...ripples(6), ...swamps(20), ...some(14, 3), ...times(8, () => real("Finale of Glory", { manaCost: "{X}{2}", manaValue: 2 }))], []);
    // An answer wants its mana only where one is held up.
    const wary = [...ripples(6), ...swamps(20), ...some(8, 3), ...times(12, () => ({ ...spell(1, "No", "Instant"), tags: { abilities: [], units: [] } }) as unknown as DeckCard)], answers = new Set(["No"]);
    ask(wary, [], { answers });
    ask(wary, [], { answers, holdUp: "held" });
    for (const k of ["yes", "no", "two"] as const) expect(seen[k], k).toBeGreaterThan(5);
  });
  test("Ripples of Undeath: a land that enters tapped is no mana this turn, and the {1} is not paid on its account", () => {
    ask([...ripples(8), ...swamps(8), ...times(14, () => real("Salt Marsh")), ...some(8, 2), ...some(8, 3), ...some(8, 4)], [], { trials: 20 });
    expect(seen.slow).toBeGreaterThan(5);
  });
  test("Ripples of Undeath: the {1} is not paid where the Treasures would cast a card with it", () => {
    ask([...ripples(6), ...swamps(16), ...some(6, 5), ...some(8, 7), ...times(16, (i) => token("Treasure", i))], [spell(8, "Old Ghoul", "Legendary Creature — Zombie")], { trials: 24, turns: 8 });
    expect(seen.rich).toBeGreaterThan(5);
  });
  test("Ripples of Undeath: the last three life over ten are paid", () => {
    const low = looks(play([...times(4, () => cheap("Ripples of Undeath")), ...times(24, () => land("Swamp")), ...times(4, (i) => made(`Toll ${i}`, "Sorcery", "You lose 27 life.", { kind: "spell", steps: [{ op: "lose-life", amount: { fixed: 27 } }] })), ...times(20, (i) => spell(3, `Ghoul ${i}`))], { turns: 9, trials: 20 }).ev);
    expect(low.filter((x) => x.paid && x.at.life === 13).length).toBeGreaterThan(2);
  });
  test("Ripples of Undeath: at another time than our first main phase nobody knows what the mana is for, and it is not run", () => {
    const late = (): DeckCard => { const d = cheap("Ripples of Undeath"), u = d.tags!.units![0]! as { counted: { header: { events: string[] } } }; u.counted.header.events = ["upkeep"]; return d; };
    expect(play([...times(4, late), ...times(20, () => land("Swamp"))]).res.unhandled!.map((u) => u.reason)).toContain("look: a payment at another time");
  });
  test("Ripples of Undeath: nothing is paid for a card we have no use for", () => {
    const l = looks(play([...times(3, () => cheap("Ripples of Undeath")), ...times(12, () => land("Swamp")), ...times(40, idle)], { turns: 9 }).ev);
    const dead = l.filter((x) => x.at.card.split(" | ").every((c) => c === "Far Rite"));
    expect(dead.length).toBeGreaterThan(8);
    expect(dead.filter((x) => x.paid).length).toBe(0);
  });
});

/** What is out of a type as `e` happens: entered before it, of a deck in which nothing of the type leaves. */
const outOf = (ev: Trace[], e: Trace, is: (card: string) => boolean): number => ev.slice(0, ev.indexOf(e)).filter((x) => x.kind === "emit" && x.event === EV_ENTERS && x.trial === e.trial && is(x.card)).length;

describe("j: if you control, if it has, if it is", () => {
  const TEZ = "Tezzeret, Artifice Master";
  const bauble = (i: number): DeckCard => spell(1, `Bauble ${i}`, "Artifact");
  test("Tezzeret: with fewer than three artifacts one card, with three two", () => {
    // Without his first ability, which goes before while he has fewer than three.
    const bare = (): DeckCard => { const d = cheap(TEZ); d.tags = { ...d.tags!, units: d.tags!.units!.filter((u) => u.clause !== 1) } as never; return d; };
    const { ev } = play([...times(24, () => land("Island")), ...times(10, bauble), ...times(10, idle)], { alsoPrice: [bare()], turns: 9 }), r = runs(ev, `${TEZ}#2`);
    for (const n of [1, 2]) expect(r.filter((x) => DRAW(x) === n).length).toBeGreaterThan(8);
    for (const x of r) expect(DRAW(x)).toBe(outOf(ev, x[0]!, (c) => c.startsWith("Bauble")) >= 3 ? 2 : 1);
  });
  test("Tezzeret: Thopters until he draws two cards, and then the cards", () => {
    const { ev } = play([...times(24, () => land("Island")), ...times(10, idle)], { alsoPrice: [cheap(TEZ)], turns: 9 }), r = runs(ev, `${TEZ}#2`), made_ = steps(ev, `${TEZ}#1`, "create");
    expect(made_.length).toBeGreaterThan(20);
    expect(r.length).toBeGreaterThan(15);
    for (const x of r) expect(DRAW(x)).toBe(2);
    for (const e of made_) expect(outOf(ev, e, (c) => c.includes("Thopter"))).toBeLessThan(3);
    // One ability a turn (CR 606.3).
    const used = [...r.map((x) => key(x[0]!)), ...made_.map(key)];
    expect(new Set(used).size).toBe(used.length);
  });
  /** Tezzeret with other steps, and another loyalty for each of his first two abilities: how often each is used. */
  const other = (first: unknown[], second: unknown[], loyalty: [string, string] = ["+1", "0"], lead: DeckCard[] = []): { one: Trace[]; two: Trace[]; ev: Trace[] } => {
    const d = cheap(TEZ), units = [first, second].map((l, k) => { const u = d.tags!.units!.find((x) => x.clause === k + 1)! as unknown as { cost: unknown; steps: unknown; counted?: unknown }; return { ...u, cost: { loyalty: loyalty[k] }, steps: l, counted: { steps: l } }; });
    d.tags = { ...d.tags!, units } as never;
    const { ev } = play([...times(24, () => land("Island")), ...times(10, idle), ...lead], { alsoPrice: [d], turns: 9 }), use = (k: number): Trace[] => of(ev, "step").filter((e) => e.clause === `${TEZ}#${k}`);
    return { one: use(1), two: use(2), ev };
  };
  const cards = (n: unknown): unknown => ({ op: "draw", amount: typeof n === "number" ? { fixed: n } : n }), thopters = (n: number): unknown => ({ op: "create", amount: { fixed: n }, abilities: [0] });
  test("two cards for no loyalty go before a token or a card that adds some, by a condition or a number", () => {
    const many = other([thopters(1)], [cards({ count: { control: "you", token: null, type: "artifact" } })]);
    expect(many.one.length).toBeGreaterThan(10);
    expect(many.two.length).toBeGreaterThan(20);
    for (const e of many.one) expect(outOf(many.ev, e, (c) => c.includes("Thopter"))).toBeLessThan(2);
    for (const e of many.two) expect(outOf(many.ev, e, (c) => c.includes("Thopter"))).toBeGreaterThanOrEqual(2);
    for (const [first, loyalty] of [[thopters(1), "+1"], [cards(1), "+1"], [cards(1), "0"]] as const) { const l = other([first], [cards(2)], [loyalty, "0"]); expect(l.two.length).toBeGreaterThan(40); expect(l.one).toEqual([]); }
  });
  test("one card does not, nor two of which one is thrown away, nor two that cost loyalty, nor against two that add some", () => {
    const toss = { op: "discard", amount: { fixed: 1 } };
    for (const l of [other([thopters(1)], [cards(1)]), other([thopters(2)], [cards(2)]), other([cards(2)], [cards(2)]), other([thopters(1)], [cards(2), toss]), other([thopters(1)], [cards(2)], ["+1", "-1"])]) { expect(l.one.length).toBeGreaterThan(40); expect(l.two).toEqual([]); }
  });
  test("Jace, the Perfected Mind: one card, three with twenty cards in the graveyard", () => {
    const { ev } = play([...times(24, () => land("Island")), ...times(16, (i) => does("mill", 7, i)), ...times(40, idle)], { alsoPrice: [cheap("Jace, the Perfected Mind")], turns: 10, trials: 20 }), r = runs(ev, "Jace, the Perfected Mind#3");
    for (const n of [1, 3]) expect(r.filter((x) => DRAW(x) === n).length).toBeGreaterThan(5);
    for (const x of r) expect(DRAW(x)).toBe(x[0]!.gy >= 20 ? 3 : 1);
  });
  test("Omnath: a land that is the eighth draws a card, and none before it", () => {
    const { ev } = play([...times(4, () => cheap("Omnath, Locus of the Roil")), ...times(36, () => land("Forest"))], { turns: 11 }), id = "Omnath, Locus of the Roil#2", drew = new Set(steps(ev, id, "draw"));
    expect(drew.size).toBeGreaterThan(10);
    expect(fired(ev, id).length).toBeGreaterThan(40);
    for (const e of drew) expect(landsAt(ev, e, "Forest")).toBeGreaterThanOrEqual(8);
    expect(fired(ev, id).filter((e) => landsAt(ev, e, "Forest") >= 8).length).toBe(drew.size);
    for (const r of runs(ev, id)) expect(DRAW(r)).toBe(1);
  });
  const REL = "Roadside Reliquary", veil = (i: number): DeckCard => spell(1, `Veil ${i}`, "Enchantment");
  test("Roadside Reliquary: two cards for the land with an artifact and an enchantment out; with one of them only out of a dead hand", () => {
    const both = play([...times(4, () => real(REL)), ...times(20, () => land("Plains")), ...times(6, bauble), ...times(6, veil), ...times(10, idle)], { turns: 9 }).ev, r = runs(both, `${REL}#2`);
    expect(r.filter((x) => DRAW(x) === 2).length).toBeGreaterThan(5);
    const has = (e: Trace, w: string): number => Math.min(1, outOf(both, e, (c) => c.startsWith(w)));
    for (const x of r) expect(DRAW(x)).toBe(has(x[0]!, "Bauble") + has(x[0]!, "Veil"));
    expect(r.some((x) => DRAW(x) === 1)).toBe(true);
    const one = (rest: DeckCard[]): Trace[][] => runs(play([...times(4, () => real(REL)), ...times(20, () => land("Plains")), ...times(10, bauble), ...rest], { turns: 9 }).ev, `${REL}#2`);
    // Nothing in the hand can be cast, this turn or next: no card, or none we have the mana for.
    for (const dead of [one([]), one(times(14, idle))]) { expect(dead.length).toBeGreaterThan(5); for (const x of dead) expect(DRAW(x)).toBe(1); }
    // With a card there that could be, the land stays (the hand was written down before the turn's casts, and has what was drawn since).
    const hands = new Map<string, readonly string[]>(), live = play([...times(4, () => real(REL)), ...times(30, () => land("Plains")), ...times(6, bauble), ...times(20, (i) => spell(5, `Ox ${i}`))], { turns: 12, trials: 20, observe: (v) => { hands.set(`${v.trial}:${v.turn}`, v.hand.map((c) => c.name)); } }).ev, used = runs(live, `${REL}#2`), fresh = (r: Trace[]): string[] => live.filter((e, i) => e.kind === "emit" && key(e) === key(r[0]!) && (e.event === EV_DRAW ? i > live.indexOf(r[0]!) : e.event === EV_CAST && i < live.indexOf(r[0]!))).map((e) => e.card);
    for (const x of used) if (landsAt(live, x[0]!, "Plains") >= 5) expect(hands.get(key(x[0]!))!.filter((c) => c.startsWith("Ox") && !fresh(x).includes(c))).toEqual([]);
    expect([...hands].filter(([k, h]) => h.filter((c) => c.startsWith("Ox")).length > 1 && of(live, "emit", EV_ENTERS, "Plains").filter((e) => e.trial === Number(k.split(":")[0]) && e.turn <= Number(k.split(":")[1])).length >= 7).length).toBeGreaterThan(10);
    expect(runs(play([...times(4, () => real(REL)), ...times(20, () => land("Plains"))], { turns: 9 }).ev, `${REL}#2`)).toEqual([]);
  });
  test("a land given up for one card, by a condition or by none, is still not given up", () => {
    const of_ = (steps_: (x: unknown[]) => unknown[]): DeckCard => { const d = real(REL), u = d.tags!.units!.find((x) => x.clause === 2)! as unknown as { counted: { steps: unknown[] } }; u.counted.steps = steps_(u.counted.steps); return d; };
    for (const d of [of_((x) => x.slice(0, 1)), of_(() => [{ op: "draw", amount: { fixed: 1 } }])]) {
      const { ev, res } = play([...times(4, () => d), ...times(20, () => land("Plains")), ...times(10, bauble)], { turns: 9 });
      expect(runs(ev, `${REL}#2`)).toEqual([]);
      expect(res.unhandled!.map((u) => u.reason).filter((w) => w.startsWith("declined"))).toHaveLength(1);
    }
  });
  test("Conquest Mission: a Borg for each artifact card, two from the sixth on, and none for a Borg", () => {
    const { ev } = play([...times(4, () => cheap("Conquest Mission")), ...times(20, () => land("Plains")), ...times(30, bauble)], { turns: 9, trials: 20 }), id = "Conquest Mission#1";
    const out = new Map<number, Trace[][]>();
    for (const r of runs(ev, id)) out.set(r[0]!.trial, [...(out.get(r[0]!.trial) ?? []), r]);
    let twos = 0, ones = 0;
    for (const l of out.values()) {
      // Of a game with one of them out.
      if (of(ev, "emit", EV_ENTERS, "Conquest Mission").filter((e) => e.trial === l[0]![0]!.trial).length !== 1) continue;
      l.forEach((r, i) => { const n = of(r, "emit", EV_CREATE_TOKEN).length; expect(n).toBe(i >= 5 ? 2 : 1); if (i >= 5) twos++; else ones++; });
    }
    expect(ones).toBeGreaterThan(10);
    expect(twos).toBeGreaterThan(3);
    expect(fired(ev, id).every((e) => e.card.startsWith("Bauble"))).toBe(true);
  });
  test("Cemetery Recruitment: a card beside a Zombie, which it takes before a better creature; none beside another", () => {
    const dead = (rest: DeckCard[]): Trace[] => play([...times(8, () => cheap("Cemetery Recruitment")), ...times(8, (i) => does("mill", 4, i)), ...times(20, () => land("Swamp")), ...rest], { turns: 8 }).ev, id = "Cemetery Recruitment#1";
    const ghoul = (i: number, mv = 1): DeckCard => spell(mv, `Ghoul ${i}`, "Creature — Zombie"), ogre = (i: number): DeckCard => spell(3, `Ogre ${i}`, "Creature — Ogre"), took = (r: Trace[]): string => of(r, "back")[0]!.card;
    const mixed = runs(dead([...times(8, ghoul), ...times(16, ogre)]), id);
    expect(mixed.filter((r) => took(r).startsWith("Ghoul")).length).toBeGreaterThan(5);
    expect(mixed.filter((r) => took(r).startsWith("Ogre")).length).toBeGreaterThan(0);
    for (const r of mixed) expect(DRAW(r)).toBe(took(r).startsWith("Ghoul") ? 1 : 0);
    // With thirty cards milled both are there: the Zombie for its card, unless nobody will cast it.
    const both = (mv: number): string[] => runs(play([...times(8, () => cheap("Cemetery Recruitment")), ...times(4, (i) => does("mill", 30, i)), ...times(24, () => land("Swamp")), ...times(20, (i) => ghoul(i, mv)), ...times(40, ogre)], { turns: 6 }).ev, id).filter((r) => r[0]!.gy > 30).map(took);
    for (const [mv, of_] of [[1, "Ghoul"], [14, "Ogre"]] as const) { const l = both(mv); expect(l.length).toBeGreaterThan(3); for (const c of l) expect(c.startsWith(of_), `${mv}: ${c}`).toBe(true); }
  });
});

describe("k: the top card, by what it is", () => {
  const zed = (i: number, mv = 2): DeckCard => spell(mv, `Zed ${i}`, "Creature — Zombie"), ogre = (i: number): DeckCard => spell(3, `Ogre ${i}`, "Creature — Ogre"), dull = idle;
  /** What became of the card one look saw. */
  const after = (ev: Trace[], l: { at: Trace }): Trace => ev.slice(ev.indexOf(l.at)).find((e) => e.kind === "look" && e.event === -1)!;
  test("Gathering Stone: as it enters and at each upkeep; a card of the type into the hand, a useful one stays, another goes", () => {
    const ev = play([...times(3, () => cheap("Gathering Stone")), ...times(12, zed), ...times(6, ogre), ...times(16, () => land("Swamp")), ...times(14, dull)], { turns: 9, trials: 16 }).ev, id = "Gathering Stone#3", l = looks(ev), came_ = of(ev, "emit", EV_ENTERS, "Gathering Stone");
    const at = fired(ev, id);
    expect(at.filter((e) => e.event === EV_ENTERS).length).toBe(came_.length);
    expect(at.filter((e) => e.event === EV_UPKEEP).length).toBeGreaterThan(20);
    expect(l.length).toBe(at.length);
    let kept = 0, gone = 0, had = 0;
    for (const x of l) {
      const e = after(ev, x), fits = x.at.card.startsWith("Zed");
      expect(x.took).toBe(fits ? `hand: ${x.at.card}` : "");
      if (fits) { had++; expect(e.hand).toBe(x.at.hand + 1); continue; }
      const stays = e.lib === x.at.lib;
      expect(e.gy).toBe(x.at.gy + (stays ? 0 : 1));
      if (stays) kept++; else gone++;
      if (x.at.card === "Far Rite") expect(stays).toBe(false);
    }
    for (const n of [kept, gone, had]) expect(n).toBeGreaterThan(5);
    expect(l.some((x) => x.at.card.startsWith("Ogre") && after(ev, x).lib === x.at.lib)).toBe(true);
  });
  test("a clause of the card's own event hears the step it names beside it, and one that names a step alone does not; an ability of no printed clause is let go only where a clause says it", () => {
    const sub = (listen: string[]): Parameters<typeof hears>[0] => ({ def: { self: true, listen, steps: [] }, card: {} }) as never;
    expect(hears(sub(["enters", "upkeep"]), EV_UPKEEP, null)).toBe(true);
    expect(hears(sub(["enters", "upkeep"]), EV_ENTERS, {})).toBe(false);
    expect(hears(sub(["enters"]), EV_UPKEEP, null)).toBe(false);
    const more = cheap("Gathering Stone"), ab = (more.tags as unknown as { abilities: Record<string, unknown>[] }).abilities;
    ab.push({ ...ab.at(-1)!, emits: [{ verb: "draw", subject: { control: "you", token: null } }] });
    const why = (d: DeckCard): string[] => play([d, ...times(20, () => land("Swamp")), ...times(4, zed)]).res.unhandled!.map((u) => u.reason);
    expect(why(more)).toContain("derive: unclaimed");
    expect(why(cheap("Gathering Stone"))).not.toContain("derive: unclaimed");
  });
  test("Territory Culler: for each land, a creature card", () => {
    const ev = play([...times(4, () => cheap("Territory Culler")), ...times(20, () => land("Forest")), ...times(8, zed), ...times(8, dull)]).ev, l = looks(ev);
    expect(l.length).toBeGreaterThan(20);
    expect(l.length).toBe(fired(ev, "Territory Culler#3").length);
    for (const x of l) expect(x.took !== "").toBe(/^(?:Zed|Territory)/.test(x.at.card));
    expect(l.filter((x) => x.took !== "").length).toBeGreaterThan(5);
  });
  test("Nylea: as often as there is mana, and not again for a card she left on top", () => {
    const ev = play([...times(24, () => land("Forest")), ...times(6, zed), ...times(10, (i) => spell(3, `Charm ${i}`, "Sorcery")), ...times(10, dull)], { alsoPrice: [cheap("Nylea, Keen-Eyed")], turns: 9 }).ev, l = looks(ev);
    expect(l.length).toBeGreaterThan(20);
    expect(l.filter((x) => x.took !== "").length).toBeGreaterThan(3);
    for (const x of l) expect(x.took !== "").toBe(x.at.card.startsWith("Zed"));
    const stays = l.filter((x) => x.took === "" && after(ev, x).lib === x.at.lib);
    expect(stays.length).toBeGreaterThan(0);
    for (const x of stays) { const k = l.indexOf(x), next = l[k + 1]; if (next !== undefined && key(next.at) === key(x.at)) expect(next.at.lib).toBeLessThan(x.at.lib); }
  });
  test("Druidic Satchel: a Saproling for a creature, the land onto the battlefield, 2 life for the rest", () => {
    const ev = play([...times(4, () => cheap("Druidic Satchel")), ...times(20, () => land("Forest")), ...times(10, zed), ...times(10, dull)], { turns: 9 }).ev, r = runs(ev, "Druidic Satchel#1", "reveal"), seen = { creature: 0, land: 0, rest: 0 };
    for (const x of r) {
      const look = of(x, "look").find((e) => e.event === 1)!, did = of(x, "step").map((e) => e.card), c = look.card;
      const kind = c.startsWith("Zed") ? "creature" : c === "Forest" ? "land" : "rest";
      seen[kind]++;
      expect(did).toEqual(kind === "creature" ? ["reveal", "create", "put"] : kind === "land" ? ["reveal", "put"] : ["reveal", "put", "gain-life"]);
      expect(of(x, "look").find((e) => e.event === -1)!.card).toBe(kind === "land" ? "battlefield: Forest" : "");
      // The card stays where it is.
      if (kind !== "land") expect(of(x, "look").at(-1)!.lib).toBe(look.lib);
      if (kind === "creature") expect(of(x, "emit", EV_CREATE_TOKEN).length).toBe(1);
    }
    for (const n of Object.values(seen)) expect(n).toBeGreaterThan(3);
  });
  test("Thrasios: a land onto the battlefield, or else the card", () => {
    const ev = play([...times(24, () => land("Forest")), ...times(14, dull)], { alsoPrice: [cheap("Thrasios, Triton Hero")], turns: 10 }).ev, r = runs(ev, "Thrasios, Triton Hero#1", "scry");
    let lands = 0, cards = 0;
    for (const x of r) { const look = of(x, "look")[0]!, isLand = look.card === "Forest"; expect(DRAW(x)).toBe(isLand ? 0 : 1); if (!isLand) expect(of(x, "emit", EV_DRAW)[0]!.card).toBe(look.card); expect(of(x, "step").map((e) => e.card)).toEqual(isLand ? ["scry", "reveal", "put"] : ["scry", "reveal", "put", "draw"]); if (isLand) lands++; else cards++; }
    expect(lands).toBeGreaterThan(8);
    expect(cards).toBeGreaterThan(5);
  });
  test("B'Elanna Torres: a card for an artifact, or else two counters; Elven Farsight: a card for a creature, or none", () => {
    const ev = play([...times(24, () => land("Forest")), ...times(10, (i) => spell(1, `Bauble ${i}`, "Artifact")), ...times(10, dull)], { alsoPrice: [cheap("B'Elanna Torres, Scrapper")], turns: 9 }).ev, r = runs(ev, "B'Elanna Torres, Scrapper#2");
    const drew = r.filter((x) => DRAW(x) === 1), put = r.filter((x) => of(x, "emit", EV_COUNTER_ADDED).length === 1);
    expect(drew.length).toBeGreaterThan(5);
    expect(put.length).toBeGreaterThan(5);
    expect(drew.length + put.length).toBe(r.length);
    for (const x of drew) expect(of(x, "emit", EV_DRAW)[0]!.card.startsWith("Bauble")).toBe(true);
    const fev = play([...times(10, () => cheap("Elven Farsight")), ...times(20, () => land("Forest")), ...times(12, zed), ...times(6, dull)]).ev, f = runs(fev, "Elven Farsight#1");
    expect(f.filter((x) => DRAW(x) === 1).length).toBeGreaterThan(5);
    expect(f.filter((x) => DRAW(x) === 0).length).toBeGreaterThan(5);
    for (const x of f) if (DRAW(x) === 1) expect(of(x, "emit", EV_DRAW)[0]!.card.startsWith("Zed")).toBe(true);
  });
});

/** A GAME LEAVES NOTHING TO THE NEXT: two games of the same shuffle are the same game, whatever the first ended with. */
test("the game before is forgotten: the card left on top, the card shown, what was paid, and a spell that waits for our upkeep", () => {
  const same = (deck: DeckCard[], lead: DeckCard[], turns: number): Trace[][] => {
    const out: Trace[][] = [];
    for (let k = 0; k < 8; k++) {
      const { ev } = play(deck, { turns, trials: 2, memoCheck: false, alsoPrice: lead, streamsFor: (s) => gameStreams(s, k) }), [a, b] = [0, 1].map((t) => ev.filter((e) => e.trial === t));
      expect(b!.map((e) => ({ ...e, trial: 0 })), `${k}`).toEqual(a);
      out.push(a!);
    }
    return out;
  };
  const islands = (n: number): DeckCard[] => times(n, () => land("Island"));
  const bound = same([...times(12, () => cheap("Transpose")), ...times(20, () => land("Swamp"))], [], 5);
  expect(bound.filter((g) => of(g, "emit", EV_CAST, "Transpose").some((e) => e.turn === 5)).length).toBeGreaterThan(3);
  same([...times(8, () => cheap("Nylea, Keen-Eyed")), ...times(16, () => land("Forest")), ...times(12, (i) => spell(3, `Ox ${i}`)), ...times(6, idle)], [], 6);
  same([...times(6, () => cheap("Well of Lost Dreams")), ...times(4, () => cheap("Niv-Mizzet, Ghost Counsel")), ...times(6, (i) => gains(2, i)), ...times(6, (i) => gains(5, i)), ...islands(20)], [], 7);
  same([...times(6, () => cheap("Thrasios, Triton Hero")), ...times(6, () => cheap("Cemetery Recruitment")), ...times(6, () => cheap("Elven Farsight")), ...times(6, () => cheap("Gathering Stone")), ...times(10, () => spell(1)), ...islands(20)], [], 7);
  same([...times(8, () => cheap("Ripples of Undeath")), ...times(20, () => land("Swamp")), ...times(10, (i) => spell(3, `Ox ${i}`))], [], 6);
});

describe("l: if you do", () => {
  const bear = (i: number): DeckCard => spell(1, `Cub ${i}`);
  /** The cards a run discarded. */
  const threw = (r: Trace[]): number => of(r, "emit", EV_DISCARD).length;
  test("Titan of Littjara: a card for each other creature of the type, and then one card of the hand; none alone", () => {
    const { ev } = play([...times(4, () => cheap("Titan of Littjara", 2)), ...times(20, () => land("Island")), ...times(8, bear), ...times(8, idle)], { turns: 8 }), id = "Titan of Littjara#3", r = runs(ev, id);
    for (const x of r) {
      const others = outOf(ev, x[0]!, (c) => c.startsWith("Cub") || c === "Titan of Littjara") - 1;
      expect(DRAW(x)).toBe(others);
      expect(threw(x)).toBe(others > 0 ? 1 : 0);
      expect(of(x, "step").map((e) => e.card)).toEqual(others > 0 ? ["draw", "discard"] : ["draw"]);
    }
    expect(r.filter((x) => DRAW(x) >= 2).length).toBeGreaterThan(3);
    expect(r.filter((x) => DRAW(x) === 0).length).toBeGreaterThan(0);
  });
  test("Titan of Littjara: another sentence on its type, and it is not run", () => {
    const d = cheap("Titan of Littjara", 2);
    d.card.oracleText = d.card.oracleText!.replace("If you do, discard a card.", "If you do, discard a card of that type.");
    expect(steps(play([...times(4, () => d), ...times(20, () => land("Island")), ...times(14, bear)]).ev, "Titan of Littjara#3", "draw")).toEqual([]);
  });
  test("Ashling: a card for another as she enters, the one of the hand before the one it brings (which card, `trigger-pay.test.ts` asks)", () => {
    const id = "Ashling, Rekindled // Ashling, Rimebound#1", games = (rest: DeckCard[]): Trace[] => play([...times(6, () => cheap("Ashling, Rekindled // Ashling, Rimebound")), ...rest], { turns: 6 }).ev;
    const ev = games([...times(20, () => land("Mountain")), ...times(14, idle)]), r = runs(ev, id);
    expect(r.length).toBeGreaterThan(5);
    for (const x of r) expect(DRAW(x)).toBe(1);
    // The card goes before the one it brings.
    for (const x of r) { const at = ev.indexOf(x[0]!); expect(ev.slice(at - 2, at).map((e) => e.kind)).toEqual(["emit", "pay"]); expect(ev[at - 2]!.event).toBe(EV_DISCARD); }
  });
  test("two cards or none, where nobody asked before it came to it", () => {
    const sage = (i: number): DeckCard => made(`Sage ${i}`, "Creature — Bear", "When this creature enters, you may discard two cards. If you do, draw three cards.", { kind: "triggered", trigger: { events: ["enters"], self: true, actor: "you" }, steps: [{ op: "discard", upTo: true, whole: true, amount: { fixed: 2 } }, { op: "draw", amount: { fixed: 3 }, on: { if: { kind: "did", text: "you do" } } }] });
    const { ev } = play([...times(16, sage), ...times(26, () => land("Plains")), ...times(30, idle)], { trials: 20 }), n = of(ev, "step").filter((e) => e.clause!.startsWith("Sage") && e.card === "discard").map((e) => { const k = ev.indexOf(e), end = ev.findIndex((x, i) => i > k && x.kind === "resolve-end"); return [threw(ev.slice(k, end)), DRAW(ev.slice(k, end))]; });
    for (const x of n) expect(x).toEqual(x[0] === 0 ? [0, 0] : [2, 3]);
    for (const k of [0, 2]) expect(n.filter((x) => x[0] === k).length).toBeGreaterThan(3);
  });
  test("Thrilling Discovery: two cards we can spare for three, or it is not cast", () => {
    const id = "Thrilling Discovery#1", deck = (rest: DeckCard[]): DeckCard[] => [...times(10, () => cheap("Thrilling Discovery")), ...times(20, () => land("Plains")), ...rest], ev = play(deck(times(14, idle))).ev, r = runs(ev, id);
    expect(r.length).toBeGreaterThan(10);
    for (const x of r) { expect(threw(x)).toBe(2); expect(DRAW(x)).toBe(3); expect(of(x, "step").map((e) => e.card)).toEqual(["gain-life", "discard", "draw"]); }
    // Every card of the other deck is soon cast, so only lands are spare.
    const tight = play(deck(times(30, (i) => spell(2, `Cub ${i}`)))).ev;
    for (const x of runs(tight, id)) { expect(threw(x)).toBe(2); expect(of(x, "emit", EV_DISCARD).every((e) => e.card === "Plains")).toBe(true); }
    expect(runs(tight, id).length).toBeLessThan(r.length / 2);
  });
  const CH = "Chandra, Spark Hunter";
  const spark = (rest: DeckCard[]): { r: Trace[][]; ev: Trace[] } => { const { ev } = play([...times(24, () => land("Mountain")), ...rest], { alsoPrice: [cheap(CH)], turns: 9 }); return { ev, r: runs(ev, `${CH}#2`) }; };
  test("Chandra: a token that is an artifact for a card, before a card of the hand; never a Treasure, and never an artifact card", () => {
    const { r } = spark([...times(10, (i) => token("Food", i)), ...times(10, idle)]), fed = r.filter((x) => of(x, "emit", EV_SACRIFICE).length > 0), rest = r.filter((x) => !fed.includes(x));
    expect(fed.length).toBeGreaterThan(8);
    for (const x of fed) { expect(of(x, "emit", EV_SACRIFICE).map((e) => e.card)).toEqual(["Food Token"]); expect(threw(x)).toBe(0); expect(DRAW(x)).toBe(1); }
    expect(rest.filter((x) => threw(x) === 1).length).toBeGreaterThan(5);
    for (const x of rest) expect(DRAW(x)).toBe(threw(x));
    const rich = spark([...times(10, (i) => token("Treasure", i)), ...times(6, (i) => spell(1, `Bauble ${i}`, "Artifact")), ...times(6, idle)]);
    expect(of(rich.ev, "emit", EV_CREATE_TOKEN, "Treasure Token").length).toBeGreaterThan(5);
    expect(rich.r.length).toBeGreaterThan(8);
    for (const x of rich.r) expect(of(x, "emit", EV_SACRIFICE)).toEqual([]);
  });
  test("Quintorius: two cards for one, and then a card milled; nothing for an empty hand", () => {
    const Q = "Quintorius, History Chaser", use = (rest: DeckCard[]): Trace[][] => runs(play([...times(24, () => land("Plains")), ...rest], { alsoPrice: [cheap(Q)], turns: 10 }).ev, `${Q}#2`), r = use(times(14, idle));
    expect(r.length).toBeGreaterThan(20);
    for (const x of r) { expect(threw(x.slice(0, x.findIndex((e) => e.kind === "emit" && e.event === EV_DRAW)))).toBe(1); expect(DRAW(x)).toBe(2); expect(of(x, "step").map((e) => e.card)).toEqual(["discard", "draw", "mill"]); }
    const bare = use(times(40, bear)).filter((x) => DRAW(x) === 0);
    expect(bare.length).toBeGreaterThan(0);
    for (const x of bare) expect(of(x, "step").map((e) => e.card)).toEqual(["discard", "draw"]);
  });
});
