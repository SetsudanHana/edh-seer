/** TRIGGERS THAT ASK MORE THAN AN EVENT AND A FILTER (#1993, T4 and T5; `moreTriggers`, off by default): the steps of our turn, the Nth spell or card of a turn, the condition right after the event, one trigger for a batch, and the three limits. Real rows from Mongo at DERIVE 641 (`__fixtures__/trigger-asks-cards.json`), some with another cost so that a small deck casts them; what is synthetic says so. */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import type { DeckCard } from "../../types.js";
import { manaTags, triggerLine } from "../../mana-test-support.js";
import { planCard } from "./clause-plan.js";
import { EV_BEGIN_COMBAT, EV_CAST, EV_COUNTER_ADDED, EV_DIES, EV_DISCARD, EV_DRAW, EV_DRAW_STEP, EV_END_STEP, EV_ENTERS, EV_FIRST_MAIN, EV_GAIN_LIFE, EV_LEAVES, EV_SACRIFICE, EV_SECOND_MAIN, EV_UPKEEP } from "./events.js";
import { NOTHING_DIES, TOKENS_ONLY } from "./half-card.js";
import { boardCheck, extraCheck, simulateLegacy, zoneCheck, type LegacyOptions } from "./legacy.js";
import { trustedCard } from "./more-triggers.js";
import type { TriggerAsks } from "./unit-gaps.js";

vi.setConfig({ testTimeout: 30_000 });
const fx = JSON.parse(readFileSync(new URL("./__fixtures__/trigger-asks-cards.json", import.meta.url), "utf8")) as Record<string, unknown>;
const real = (n: string, over: Record<string, unknown> = {}): DeckCard => { const d = structuredClone(fx[n]) as DeckCard; d.card = { ...d.card, ...over } as never; return d; };
const cheap = (n: string, over: Record<string, unknown> = {}): DeckCard => real(n, { manaCost: "{1}", manaValue: 1, ...over });
const times = (n: number, f: (i: number) => DeckCard): DeckCard[] => Array.from({ length: n }, (_, i) => f(i));
const land = (name: string, color: string): DeckCard => ({ card: { name, typeLine: `Basic Land — ${name}`, oracleText: `({T}: Add {${color}}.)`, keywords: [], colors: [], colorIdentity: [color], producedMana: [color], manaValue: 0, manaCost: "", layout: "normal" }, tags: null }) as unknown as DeckCard;
const forest = (): DeckCard => land("Forest", "G");
const vanilla = (name: string, typeLine: string, mv: number, power: string | null = null): DeckCard => ({ card: { name, typeLine, oracleText: "", keywords: [], colors: [], colorIdentity: [], manaValue: mv, manaCost: `{${mv}}`, power, toughness: power, layout: "normal" }, tags: null }) as unknown as DeckCard;
const small = (): DeckCard => vanilla("Small", "Creature — Bear", 1, "2"), big = (): DeckCard => vanilla("Big", "Creature — Bear", 1, "4"), rock = (): DeckCard => vanilla("Rock", "Sorcery", 1);

type Trace = Parameters<NonNullable<LegacyOptions["clauseTrace"]>>[0];
const play = (deck: DeckCard[], extra: Partial<LegacyOptions> = {}): Trace[] => {
  const ev: Trace[] = [];
  simulateLegacy(deck, { answers: new Set<string>(), protection: new Set<string>(), trials: 60, turns: 8, seed: 5, holdUp: 0, mulligan: false, memoCheck: true, moreTriggers: true, reportUnhandled: true, clauseTrace: (e) => ev.push(e), ...extra });
  return ev;
};
const plan = (dc: DeckCard, on = true) => planCard(on ? trustedCard(dc) : dc, false, undefined, NOTHING_DIES);
const asks = (name: string, clause: number): TriggerAsks | undefined => plan(real(name)).run.find((d) => d.clause === clause)?.asks;
const count = (ev: Trace[], kind: Trace["kind"], f: (e: Trace) => boolean = () => true): number => ev.filter((e) => e.kind === kind && f(e)).length;
const fires = (ev: Trace[], id: string): Trace[] => ev.filter((e) => e.kind === "fire" && e.clause === id);
const steps = (ev: Trace[], id: string): number => count(ev, "step", (e) => e.clause === id);
/** The events of the trace, one after another, with the board as the events say it: `f` sees each emit with the permanents out (the one that enters included, the one that leaves too) and the fires it made. */
const walk = (ev: Trace[], f: (e: Trace, board: readonly string[], fired: readonly string[]) => void): void => {
  let trial = -1, board: string[] = [];
  for (let i = 0; i < ev.length; i++) {
    const e = ev[i]!;
    if (e.trial !== trial) { trial = e.trial; board = []; }
    if (e.kind !== "emit") continue;
    if (e.event === EV_ENTERS) board.push(e.card);
    const fired: string[] = [];
    for (let j = i + 1; j < ev.length && ev[j]!.kind === "fire"; j++) fired.push(ev[j]!.clause!);
    f(e, board, fired);
    if (e.event === EV_DIES) board.splice(board.lastIndexOf(e.card), 1);
  }
};
const n = (xs: readonly string[], x: string): number => xs.filter((y) => y === x).length;

beforeAll(() => { extraCheck.on = true; boardCheck.on = true; zoneCheck.on = true; });
afterAll(() => { extraCheck.on = false; boardCheck.on = false; zoneCheck.on = false; });

describe("which clauses run, and what they ask", () => {
  test.each<[string, number, unknown]>([
    ["Colossal Majesty", 1, { if: { kind: "control", need: 1, nouns: ["creature"], minPower: 4, text: "you control a creature with power 4 or greater" } }],
    ["Garruk's Uprising", 1, { if: { kind: "control", need: 1, nouns: ["creature"], minPower: 4, text: "you control a creature with power 4 or greater" } }],
    ["Loyal Drake", 2, { if: { kind: "commander", text: "you control your commander" } }],
    ["Alphinaud Leveilleur", 3, { nth: 2 }], ["Tuvasa the Sunlit", 2, { nth: 1 }], ["Faerie Vandal", 3, { nth: 2 }],
  ])("the event's own: %s #%i", (name, clause, want) => {
    expect(asks(name, clause)).toEqual(want);
    expect(plan(real(name), false).run.some((d) => d.clause === clause)).toBe(false);
  });
  test("a plain step asks nothing more", () => {
    expect(plan(real("Overbeing of Myth")).run.map((d) => [d.listen, d.asks])).toEqual([[["draw-step"], undefined]]);
    expect(plan(real("Gavel of the Righteous")).run.map((d) => [d.listen, d.asks])).toEqual([[["begin-combat"], undefined]]);
  });
  test("refused: an upkeep keyword, another player's step or event, and what the engine cannot answer", () => {
    for (const name of ["Four Knocks", "Howling Mine", "Dreamtide Whale", "Morbid Opportunist"]) expect(plan(real(name)).run, name).toEqual([]);
  });
});

describe("a doubt keeps the card refused", () => {
  type U = { clause: number; header?: Record<string, unknown>; trigger?: Record<string, unknown>; limits?: object };
  const changed = (name: string, clause: number, f: (u: U, d: DeckCard) => void): DeckCard => { const d = real(name); f((d.tags!.units as unknown as U[]).find((u) => u.clause === clause)!, d); return d; };
  test("a second trigger of the card that derive could not read", () => {
    const more = (tokens: string[]) => changed("Colossal Majesty", 1, (_u, d) => { d.tags!.unknownTriggers = tokens as never; });
    expect(plan(more(["if:upkeep"])).run.length).toBe(1);
    expect(plan(more(["if:upkeep", "if:upkeep"])).run).toEqual([]);
    expect(plan(more(["if:upkeep", "other"])).run).toEqual([]);
  });
  test("a step that is each player's", () => { expect(plan(changed("Gavel of the Righteous", 1, (u) => { u.trigger!.actor = "each-player"; })).run).toEqual([]); });
  test("the first death of a turn is not one the engine counts", () => { expect(plan(changed("Dina, Essence Brewer", 1, (u) => { u.trigger = { events: ["sacrifice"], actor: "you", firstEachTurn: true }; })).run).toEqual([]); });
  test("nor the first life lost in a turn: a fetch land's life is not taken", () => { expect(plan(changed("Vanguard Seraph", 2, (u, d) => { u.trigger = { events: ["lose-life"], actor: "you", firstEachTurn: true }; for (const a of d.tags!.abilities) if (a.clause === 2 && a.trigger) a.trigger = { ...a.trigger, verbs: ["lose-life"] }; })).run).toEqual([]); });
  test("a small power of a creature that dies, whose counters are not read", () => { expect(plan(changed("Marneus Calgar", 2, (u) => { u.header = { events: ["dies"], subject: { control: "you", token: null, type: "creature", stats: [{ metric: "power", op: "lte", value: 2 }] }, batch: true }; })).run.some((d) => d.clause === 2)).toBe(false); });
  test("a first of a turn beside a count or a batch: two limits, and only one can be kept", () => {
    const batch = (first: boolean): DeckCard => changed("Welcoming Vampire", 2, (u) => { u.trigger = { events: ["enters"], actor: "you", ...(first ? { firstEachTurn: true } : {}) }; });
    const nth = (first: boolean): DeckCard => changed("Alphinaud Leveilleur", 3, (u, d) => { delete d.tags!.unknownTriggers; d.tags!.units = (d.tags!.units as unknown as U[]).filter((x) => x.clause !== 0) as never; u.trigger = { events: ["cast"], actor: "you", ...(first ? { firstEachTurn: true } : {}) }; });
    for (const [make, clause] of [[batch, 2], [nth, 3]] as const) expect([false, true].map((f) => plan(make(f)).run.some((d) => d.clause === clause)), String(clause)).toEqual([true, false]);
  });
  test("a cast condition about a spell the engine cannot judge", () => {
    const herbie = (more: object): DeckCard => changed("H.E.R.B.I.E., Lovable Robot", 2, (u) => { const on = u.header!.if as { subject: object }; u.header = { ...u.header, if: { ...on, subject: { ...on.subject, ...more } } }; });
    expect([{}, { stats: [{ metric: "power", op: "gte", value: 4, vs: "you" }] }].map((x) => plan(herbie(x)).run.some((d) => d.clause === 2))).toEqual([true, false]);
  });
  test("A TRIGGER THAT HEARS ONLY TOKENS is no clause that works: its own reason says so, and the card's others run without it", () => {
    for (const [name, clause] of [["Marneus Calgar", 2], ["Mister Fantastic, Reed Richards", 2], ["Leonardo, the Balance", 1], ["Anointer Priest", 1]] as const) {
      const p = plan(real(name));
      expect([p.run.some((d) => d.clause === clause), p.reasons.get(clause)], name).toEqual([false, TOKENS_ONLY]);
      expect(plan(real(name), false).reasons.get(clause), name).not.toBe(TOKENS_ONLY);
    }
    // SYNTHETIC: Garruk's Uprising with its second ability about tokens. The first one runs.
    const two = plan(changed("Garruk's Uprising", 3, (_u, d) => { for (const a of d.tags!.abilities) if (a.clause === 3 && a.trigger) a.trigger = { ...a.trigger, subject: { ...a.trigger.subject, token: true } }; }));
    expect([two.run.map((d) => d.clause), two.skipped?.get(3)]).toEqual([[1], TOKENS_ONLY]);
  });
  test("a limit that is printed and not in the unit", () => { expect(plan(changed("Irreverent Gremlin", 2, (u) => { delete u.limits; })).run).toEqual([]); });
});

describe("the steps of our turn, each once and at its own moment", () => {
  const at = (ev: Trace[], id: string): Set<number> => new Set(fires(ev, id).map((e) => e.event));
  // SYNTHETIC: the header of a real card with other events; no card that says "each of your main phases" is one the engine can run.
  const stepped = (events: string[]): DeckCard => { const d = cheap("Overbeing of Myth", { name: "Stepper" }); const u = (d.tags!.units as unknown as { clause: number; header?: object }[]).find((x) => x.header !== undefined)!; u.header = { events }; d.tags!.unknownTriggers = [/main/.test(events[0]!) ? "main-phase" : events[0]!] as never; return d; };
  const id = (d: DeckCard): string => plan(d).run[0]!.id;
  test.each([[["first-main"], [EV_FIRST_MAIN]], [["second-main"], [EV_SECOND_MAIN]], [["first-main", "second-main"], [EV_FIRST_MAIN, EV_SECOND_MAIN]], [["draw-step"], [EV_DRAW_STEP]], [["begin-combat"], [EV_BEGIN_COMBAT]]])("%j", (events, kinds) => {
    const d = stepped(events), ev = play([d, ...times(24, small), ...times(20, forest)]);
    expect([...at(ev, id(d))].sort()).toEqual(kinds);
    // One card in the deck: once a step, every turn from the first one it can hear.
    walk(ev, (e, board, fired) => { if ((kinds as number[]).includes(e.event)) expect(fired.length).toBe(n(board, "Stepper")); else expect(fired).toEqual([]); });
    expect(steps(ev, id(d))).toBe(fires(ev, id(d)).length);
  });
  test("the order in a turn: upkeep, draw step, the turn's card, first main, land and spells, combat, second main, end step", () => {
    const ev = play([...times(6, () => stepped(["first-main", "second-main", "draw-step", "begin-combat"])), ...times(20, small), ...times(24, forest)]);
    let turn = "", last = -1;
    const rank = (e: Trace): number => ({ [EV_UPKEEP]: 0, [EV_DRAW_STEP]: 1, [EV_FIRST_MAIN]: 3, [EV_CAST]: 4, [EV_BEGIN_COMBAT]: 5, [EV_SECOND_MAIN]: 6, [EV_END_STEP]: 7 })[e.event] ?? -1;
    for (const e of ev) if (e.kind === "emit" && rank(e) >= 0) { const t = `${e.trial}|${e.turn}`; if (t !== turn) { turn = t; last = -1; } expect(rank(e)).toBeGreaterThanOrEqual(last); if (rank(e) !== 4) expect(rank(e)).toBeGreaterThan(last); last = rank(e); }
    // The draw step's own card is drawn before the trigger resolves (CR 504.1, 504.2).
    ev.forEach((e, i) => { if (e.kind === "emit" && e.event === EV_DRAW_STEP && e.lib > 0 && ev[i + 1]!.kind === "fire") { const next = ev.slice(i + 1).find((x) => x.kind !== "fire")!; expect([next.kind, next.event]).toEqual(["emit", EV_DRAW]); } });
  });
  test("a card drawn at the first main phase can be cast in it, one drawn at the second waits for the next turn", () => {
    const castAfter = (events: string[], kind: number): number => {
      const ev = play([...times(8, () => stepped(events)), ...times(20, small), ...times(24, forest)]);
      let k = 0, since = false, turn = "";
      for (const e of ev) { const t = `${e.trial}|${e.turn}`; if (t !== turn) { turn = t; since = false; } if (e.kind === "fire" && e.event === kind) since = true; if (since && e.kind === "emit" && e.event === EV_CAST) k++; }
      return k;
    };
    expect(castAfter(["first-main"], EV_FIRST_MAIN)).toBeGreaterThan(50);
    expect(castAfter(["second-main"], EV_SECOND_MAIN)).toBe(0);
  });
  test("a permanent that draws at a step of our turn is a draw card: it is cast before a plain spell of the same cost", () => {
    const deck = [...times(12, () => stepped(["begin-combat"])), ...times(12, small), ...times(20, forest)], both = new Set<number>(), first = new Map<number, string>();
    const ev = play(deck, { trials: 300, turns: 1, observeOpen: (x) => { if (["Stepper", "Small", "Forest"].every((c) => x.hand.some((h) => h.startsWith(c)))) both.add(x.trial); } });
    for (const e of ev) if (e.kind === "emit" && e.event === EV_CAST && !first.has(e.trial)) first.set(e.trial, e.card);
    expect(both.size).toBeGreaterThan(50);
    expect([...both].filter((t) => first.get(t) !== "Stepper")).toEqual([]);
  });
  test("the last turn's combat, which only these triggers have, is not in what E2 says of the turns that count", () => {
    // As float-pay.test.ts "(e)": `offPhase` says that a hand held a card whose mana comes at an upkeep, and one drawn at the last combat is in no main phase's hand.
    const off = (): DeckCard => ({ ...vanilla("Upkeep G", "Enchantment", 1), tags: manaTags([triggerLine("upkeep", "you", ["G"], 1)]) });
    const flags = new Map<number, boolean>(), held = new Set<number>(), late = new Set<number>();
    const ev = play([...times(8, () => cheap("Loyal Drake")), ...times(3, off), ...times(8, small), ...times(24, forest)], { trials: 600, turns: 3, alsoPrice: [vanilla("Boss", "Legendary Creature — Bear", 1, "3")], e2Trace: (g) => { flags.set(g.trial, g.offPhase); } });
    let trial = -1, over = false;
    for (const [i, e] of ev.entries()) {
      if (e.trial !== trial) { trial = e.trial; over = false; }
      if (e.kind === "emit" && e.event === EV_BEGIN_COMBAT && e.turn === 3) over = true;
      if (e.kind === "emit" && e.event === EV_DRAW && e.card === "Upkeep G" && ev[i - 1]!.kind === "step") (over ? late : held).add(e.trial);
    }
    const seen = new Set<number>();
    play([...times(8, () => cheap("Loyal Drake")), ...times(3, off), ...times(8, small), ...times(24, forest)], { trials: 600, turns: 3, alsoPrice: [vanilla("Boss", "Legendary Creature — Bear", 1, "3")], observeOpen: (x) => { if (x.hand.includes("Upkeep G")) seen.add(x.trial); }, observe: (v) => { if (v.hand.some((c) => c.name === "Upkeep G")) seen.add(v.trial); } });
    const only = [...late].filter((t) => !held.has(t) && !seen.has(t));
    expect(only.length).toBeGreaterThan(20);
    expect(only.filter((t) => flags.get(t))).toEqual([]);
  });
  test("a deck with no such clause sees no such step", () => {
    const ev = play([...times(20, small), ...times(20, forest), ...times(4, () => cheap("Welcoming Vampire"))]);
    expect(count(ev, "emit", (e) => [EV_FIRST_MAIN, EV_SECOND_MAIN, EV_DRAW_STEP, EV_BEGIN_COMBAT].includes(e.event as never))).toBe(0);
  });
});

describe("the condition after the event (CR 603.4)", () => {
  const MAJ = "Colossal Majesty#1";
  test("Colossal Majesty: with a creature of power 4 it draws at every upkeep, without one at none", () => {
    const deck = [...times(6, () => cheap("Colossal Majesty")), ...times(4, big), ...times(16, small), ...times(22, forest)], ev = play(deck);
    let yes = 0, no = 0;
    walk(ev, (e, board, fired) => { if (e.event !== EV_UPKEEP || !board.includes("Colossal Majesty")) return; expect(n(fired, MAJ)).toBe(board.includes("Big") ? n(board, "Colossal Majesty") : 0); if (board.includes("Big")) yes++; else no++; });
    expect([yes > 30, no > 30]).toEqual([true, true]);
    expect(steps(ev, MAJ)).toBe(fires(ev, MAJ).length);
  });
  test("a creature with a +1/+1 counter counts its counter", () => {
    // Two counters on each creature by Loyal Guardian's kind of clause: a 2 becomes a 4.
    const deck = [...times(6, () => cheap("Colossal Majesty")), ...times(3, () => cheap("Scute Mob")), ...times(22, forest)];
    const ev = play(deck, { turns: 12 });
    let put = 0;
    walk(ev, (e, board, fired) => { if (e.event === EV_COUNTER_ADDED) put++; if (e.event === EV_UPKEEP && n(fired, MAJ) > 0) expect(put).toBeGreaterThan(0); expect(n(board, "Big")).toBe(0); });
    expect(fires(ev, MAJ).length).toBeGreaterThan(20);
  });
  test("the creature is gone as it resolves: it triggered, and it does nothing", () => {
    // Demonic Appetite's own trigger ("sacrifice a creature") was out first, so it resolves first.
    const deck = [...times(5, () => cheap("Colossal Majesty")), ...times(5, () => cheap("Demonic Appetite")), ...times(6, big), ...times(26, forest)], ev = play(deck);
    const f = fires(ev, MAJ).length, s = steps(ev, MAJ);
    expect(f).toBeGreaterThan(s);
    expect(s).toBeGreaterThan(0);
    // Each resolution against the board of that moment.
    let trial = -1, bigs = 0;
    for (const [i, e] of ev.entries()) {
      if (e.trial !== trial) { trial = e.trial; bigs = 0; }
      if (e.kind === "emit" && e.card === "Big") bigs += e.event === EV_ENTERS ? 1 : e.event === EV_DIES ? -1 : 0;
      if (e.kind === "resolve-end" && e.clause === MAJ) { let k = i - 1; while (ev[k]!.kind === "emit" || ev[k]!.kind === "fire") k--; expect(ev[k]!.kind === "step" && ev[k]!.clause === MAJ).toBe(bigs > 0); }
    }
  });
  test("A PERMANENT THAT WOULD BE GONE BY ITS OWN TEXT satisfies nothing; one that leaves by what the engine plays counts while it is out", () => {
    const upkeeps = (name: string): { with: number; fired: number } => {
      const ev = play([...times(6, () => cheap("Colossal Majesty")), ...times(10, () => cheap(name)), ...times(24, forest)]);
      let out = 0, k = 0;
      walk(ev, (e, board, fired) => { if (e.event !== EV_UPKEEP) return; if (board.includes(name) && board.includes("Colossal Majesty")) out++; else expect(fired).toEqual([]); k += n(fired, MAJ); });
      return { with: out, fired: k };
    };
    for (const name of ["Ball Lightning", "Phyrexian Dreadnought"]) { const x = upkeeps(name); expect(x.with, name).toBeGreaterThan(50); expect(x.fired, name).toBe(0); }
    // "When you cast a creature spell, sacrifice this creature" is played.
    const horror = upkeeps("Skittering Horror");
    expect(horror.fired).toBeGreaterThan(20);
    // A Lotus Petal is cracked by nobody but us, and the engine never does: it stays.
    const petal = play([...times(8, () => cheap("Donatello, Turtle Techie")), ...times(8, () => cheap("Lotus Petal")), ...times(24, forest)]);
    expect(count(petal, "emit", (e) => e.event === EV_LEAVES && e.card === "Lotus Petal")).toBe(0);
    expect(fires(petal, "Donatello, Turtle Techie#1").length).toBeGreaterThan(20);
  });
  test("a commander that would be gone by its own text is none we control", () => {
    const deck = [...times(6, () => cheap("Loyal Drake")), ...times(14, small), ...times(24, forest)], boss = (oracleText: string): DeckCard => { const d = vanilla("Boss", "Legendary Creature — Bear", 1, "3"); d.card = { ...d.card, oracleText } as never; return d; };
    expect([boss(""), boss("At the beginning of the end step, sacrifice Boss.")].map((b) => fires(play(deck, { alsoPrice: [b] }), "Loyal Drake#2").length > 0)).toEqual([true, false]);
  });
  test("A MINIMUM OF POWER is not met beside a permanent of ours that makes our creatures smaller, in a condition or in what a trigger hears", () => {
    const board = (hears: string, lowers: string | null, cards: () => DeckCard): { beside: number; without: number } => {
      const ev = play([...times(5, () => cheap(hears)), ...times(8, cards), ...(lowers === null ? [] : times(3, () => cheap(lowers))), ...times(24, forest)], { trials: 100 });
      let beside = 0, without = 0;
      walk(ev, (_e, b, fired) => { const k = fired.filter((x) => x.startsWith(hears)).length; if (lowers !== null && b.includes(lowers)) beside += k; else without += k; });
      return { beside, without };
    };
    const six = (): DeckCard => vanilla("Six", "Creature — Bear", 1, "6"), three = (): DeckCard => vanilla("Three", "Creature — Bear", 1, "3");
    for (const [hears, lowers, of] of [["Colossal Majesty", "Heartless Summoning", big], ["Colossal Majesty", "Humility", six], ["Temur Ascendancy", "Heartless Summoning", big], ["Elemental Bond", "Heartless Summoning", three]] as const) {
      const x = board(hears, lowers, of);
      expect(x.beside, `${hears} beside ${lowers}`).toBe(0);
      expect(x.without, `${hears} before ${lowers}`).toBeGreaterThan(20);
    }
    // Graaz makes them 5/3: that is 4 or more, and 3 or more.
    for (const hears of ["Colossal Majesty", "Temur Ascendancy", "Elemental Bond"]) expect(board(hears, "Graaz, Unstoppable Juggernaut", six).beside, hears).toBeGreaterThan(10);
  });
  test("a creature that may have shrunk itself does not die with a toughness of 4 or more", () => {
    // Exemplar of Strength (4/4) puts three -1/-1 counters on a creature of ours, which may be itself; Demonic Appetite gives it up.
    const heard = (name: string): number => fires(play([...times(6, () => cheap("Sultai Flayer", { typeLine: "Enchantment" })), ...times(6, () => cheap("Demonic Appetite")), ...times(10, () => (name === "Six" ? vanilla("Six", "Creature — Bear", 1, "6") : cheap(name))), ...times(24, forest)]), "Sultai Flayer#1").length;
    expect(heard("Six")).toBeGreaterThan(20);
    expect(heard("Exemplar of Strength")).toBe(0);
  });
  test("Garruk's Uprising: as it enters, and its other ability beside it", () => {
    const ev = play([...times(6, () => cheap("Garruk's Uprising")), ...times(6, big), ...times(10, small), ...times(22, forest)]);
    const seen = new Set<boolean>();
    walk(ev, (e, board, fired) => {
      if (e.event !== EV_ENTERS) return;
      if (e.card === "Garruk's Uprising") { expect(n(fired, "Garruk's Uprising#1")).toBe(board.includes("Big") ? 1 : 0); seen.add(board.includes("Big")); }
      expect(n(fired, "Garruk's Uprising#3")).toBe(e.card === "Big" ? n(board, "Garruk's Uprising") : 0);
    });
    expect(seen.size).toBe(2);
  });
  test("Loyal Drake: never without its commander, and at combat of the turn the commander came down", () => {
    const deck = [...times(6, () => cheap("Loyal Drake")), ...times(14, small), ...times(24, forest)], cmd = (mv: number): DeckCard => vanilla("Boss", "Legendary Creature — Bear", mv, "3");
    const none = play(deck, { alsoPrice: [cmd(9)] }), some = play(deck, { alsoPrice: [cmd(2)] });
    expect(count(none, "emit", (e) => e.event === EV_BEGIN_COMBAT)).toBeGreaterThan(400);
    expect(fires(none, "Loyal Drake#2")).toEqual([]);
    let k = 0;
    walk(some, (e, board, fired) => { if (e.event !== EV_BEGIN_COMBAT) return; expect(fired.length).toBe(board.includes("Boss") ? n(board, "Loyal Drake") : 0); k += fired.length; });
    expect(k).toBeGreaterThan(100);
  });
  test("a spell cast this turn: H.E.R.B.I.E. hears a noncreature spell, and only this turn's", () => {
    const ev = play([...times(6, () => cheap("H.E.R.B.I.E., Lovable Robot", { typeLine: "Legendary Creature — Robot Hero" })), ...times(8, small), ...times(6, rock), ...times(22, forest)]), of = "H.E.R.B.I.E., Lovable Robot#2";
    let turn = "", cast = false, yes = 0, no = 0;
    walk(ev, (e, board, fired) => {
      const t = `${e.trial}|${e.turn}`;
      if (t !== turn) { turn = t; cast = false; }
      if (e.event === EV_CAST && e.card === "Rock") cast = true;
      if (e.event !== EV_BEGIN_COMBAT || !board.some((b) => b.startsWith("H.E.R"))) return;
      expect(n(fired, of)).toBe(cast ? board.filter((b) => b.startsWith("H.E.R")).length : 0);
      if (cast) yes++; else no++;
    });
    expect([yes > 20, no > 20]).toEqual([true, true]);
  });
});

describe("the Nth spell and the Nth card of a turn", () => {
  test("Alphinaud Leveilleur: the second spell of a turn, once, whatever the first was", () => {
    const ev = play([...times(5, () => cheap("Alphinaud Leveilleur")), ...times(20, small), ...times(22, forest)]), id = "Alphinaud Leveilleur#3";
    let turn = "", k = 0, late = 0;
    walk(ev, (e, board, fired) => {
      const t = `${e.trial}|${e.turn}`;
      if (t !== turn) { turn = t; k = 0; }
      if (e.event !== EV_CAST) return;
      k++;
      expect(n(fired, id)).toBe(k === 2 ? n(board, "Alphinaud Leveilleur") : 0);
      if (k > 2 && n(board, "Alphinaud Leveilleur") > 0) late++;
    });
    expect([fires(ev, id).length > 60, late > 10]).toEqual([true, true]);
  });
  test("Alphinaud cast as the first spell hears the second: the count is the turn's", () => {
    const ev = play([...times(12, () => cheap("Alphinaud Leveilleur")), ...times(14, small), ...times(22, forest)]);
    let turn = "", first = "", hit = 0;
    walk(ev, (e, _b, fired) => { const t = `${e.trial}|${e.turn}`; if (t !== turn) { turn = t; first = ""; } if (e.event === EV_CAST) { if (first === "") first = e.card; else if (first === "Alphinaud Leveilleur" && fired.length > 0) hit++; } });
    expect(hit).toBeGreaterThan(10);
  });
  test("Tuvasa the Sunlit: the first enchantment spell, after any number of others", () => {
    const aura = (): DeckCard => vanilla("Glow", "Enchantment", 1), ev = play([...times(5, () => cheap("Tuvasa the Sunlit")), ...times(10, aura), ...times(10, small), ...times(22, forest)]);
    let turn = "", k = 0, after = 0, other = 0;
    walk(ev, (e, board, fired) => { const t = `${e.trial}|${e.turn}`; if (t !== turn) { turn = t; k = 0; other = 0; } if (e.event !== EV_CAST) return; if (e.card !== "Glow") { other++; expect(fired).toEqual([]); return; } k++; expect(fired.length).toBe(k === 1 ? n(board, "Tuvasa the Sunlit") : 0); if (fired.length > 0 && other > 0) after++; });
    expect(after).toBeGreaterThan(5);
  });
  test("a split card that may or may not be of the kind makes the count of that turn unknown: nothing triggers after it", () => {
    const split = (): DeckCard => ({ card: { ...vanilla("Half // Other", "Enchantment // Sorcery", 2).card, layout: "split", manaCost: "{1} // {1}" }, tags: null }) as unknown as DeckCard;
    const ev = play([...times(5, () => cheap("Tuvasa the Sunlit")), ...times(8, split), ...times(8, () => vanilla("Glow", "Enchantment", 1)), ...times(22, forest)]);
    let turn = "", unsure = false, silent = 0;
    walk(ev, (e, board, fired) => { const t = `${e.trial}|${e.turn}`; if (t !== turn) { turn = t; unsure = false; } if (e.event !== EV_CAST) return; if (e.card.startsWith("Half")) unsure = true; if (unsure) { expect(fired).toEqual([]); if (board.includes("Tuvasa the Sunlit")) silent++; } });
    expect(silent).toBeGreaterThan(5);
  });
  test("Faerie Vandal: the second card of a turn, the draw step's counted, cards drawn one at a time", () => {
    const ev = play([...times(5, () => cheap("Faerie Vandal")), ...times(5, () => cheap("Overbeing of Myth")), ...times(12, small), ...times(22, forest)]), id = "Faerie Vandal#3";
    let turn = "", k = 0, hit = 0;
    walk(ev, (e, board, fired) => { const t = `${e.trial}|${e.turn}`; if (t !== turn) { turn = t; k = 0; } if (e.event !== EV_DRAW) return; k++; expect(n(fired, id)).toBe(k === 2 ? n(board, "Faerie Vandal") : 0); hit += n(fired, id); });
    expect(hit).toBeGreaterThan(40);
  });
  test("the end step before our turn is another turn: its second spell is a second spell again", () => {
    const quick = (): DeckCard => { const d = vanilla("Quick", "Creature — Bear", 1, "2"); d.card = { ...d.card, oracleText: "Flash", keywords: ["Flash"] } as never; d.tags = manaTags([], { faces: [{ face: 0, keywords: [{ name: "flash" }] }] } as never); return d; }, answer = (): DeckCard => { const d = vanilla("Hold", "Instant", 3); d.tags = manaTags([]); return d; };
    const ev = play([...times(5, () => cheap("Alphinaud Leveilleur")), ...times(10, answer), ...times(14, quick), ...times(20, forest)], { holdUp: "held", answers: new Set(["Hold"]), turns: 10 });
    let turn = "", mine = 0, theirs = 0, ended = false, hit = 0;
    walk(ev, (e, board, fired) => {
      const t = `${e.trial}|${e.turn}`;
      if (t !== turn) { turn = t; mine = 0; theirs = 0; ended = false; }
      if (e.event === EV_END_STEP) ended = true;
      if (e.event !== EV_CAST) return;
      const k = ended ? ++theirs : ++mine;
      expect(fired.length).toBe(k === 2 ? n(board, "Alphinaud Leveilleur") : 0);
      if (ended && fired.length > 0) hit++;
    });
    expect(hit).toBeGreaterThan(5);
  });
  test("with no second draw it never triggers", () => { expect(fires(play([...times(8, () => cheap("Faerie Vandal")), ...times(12, small), ...times(22, forest)]), "Faerie Vandal#3")).toEqual([]); });
});
describe("ONE FOR A BATCH, and the three limits, each its own rule", () => {
  // SYNTHETIC headers on the row of Marneus Calgar ("Whenever one or more tokens you control enter, draw a card"): the engine makes no tokens, so the noun is another one.
  const marneus = (subject: object, more: object = {}): DeckCard => { const d = cheap("Marneus Calgar"); const u = (d.tags!.units as unknown as { clause: number; header?: object }[]).find((x) => x.clause === 2)!; u.header = { events: ["enters"], subject: { control: "you", token: null, ...subject }, batch: true, ...more }; d.tags!.units = [u] as never; return d; };
  const ID = "Marneus Calgar#2";
  test("what they ask", () => {
    expect(asks("Vengeful Townsfolk", 1)).toEqual({ batch: true });
    expect(asks("Welcoming Vampire", 2)).toEqual({ batch: true, oncePerTurn: true });
    expect(asks("Dina, Essence Brewer", 1)).toEqual({ oncePerTurn: true });
    expect(asks("Vanguard Seraph", 2)).toEqual({ nth: 1 });
    expect(asks("Exemplar of Light", 3)).toEqual({ batch: true, counter: "+1/+1", oncePerTurn: true });
    expect(asks("Irreverent Gremlin", 2)).toEqual({ doOnce: true });
    for (const [name, clause] of [["Marneus Calgar", 2], ["Welcoming Vampire", 2], ["Dina, Essence Brewer", 1], ["Vanguard Seraph", 2], ["Leonardo, the Balance", 1], ["Exemplar of Light", 3]] as const) expect(plan(real(name), false).run.some((d) => d.clause === clause), name).toBe(false);
  });
  test("a search that puts two lands is one batch, two spells are two, and a land drop is its own", () => {
    const ev = play([marneus({ type: "land" }), ...times(10, () => real("Skyshroud Claim", { manaCost: "{1}", manaValue: 1 })), ...times(30, forest)]), of = plan(real("Skyshroud Claim")).run[0]!.id;
    let twos = 0, drops = 0, out = false, trial = -1;
    for (const [i, e] of ev.entries()) {
      if (e.trial !== trial) { trial = e.trial; out = false; }
      if (e.kind === "emit" && e.event === EV_ENTERS && e.card === "Marneus Calgar") out = true;
      if (!out || e.kind !== "emit" || e.event !== EV_ENTERS || e.card !== "Forest") continue;
      const put = ev[i - 1]!.kind === "step" && ev[i - 1]!.clause === of, second = ev[i - 1]!.kind === "fire" || (ev[i - 1]!.kind === "emit" && ev[i - 1]!.event === EV_ENTERS && ev[i - 1]!.card === "Forest");
      if (second) { twos++; expect(ev[i + 1]?.kind).not.toBe("fire"); } else { if (!put) drops++; expect([ev[i + 1]!.kind, ev[i + 1]!.clause]).toEqual(["fire", ID]); }
    }
    expect([twos > 20, drops > 20]).toEqual([true, true]);
  });
  test("the two creatures of one cost are one batch: Vengeful Townsfolk and Nefarious Imp hear Bankrupt in Blood once", () => {
    const ev = play([...times(5, () => cheap("Vengeful Townsfolk")), ...times(4, () => cheap("Nefarious Imp")), ...times(10, () => cheap("Bankrupt in Blood")), ...times(16, () => vanilla("Small", "Creature — Bear", 1, "1")), ...times(24, forest)], { trials: 200 });
    let cost: Trace[] = [], twos = 0, board: string[] = [], trial = -1;
    const done = (): void => {
      const dead = cost.filter((e) => e.kind === "emit" && e.event === EV_DIES).map((e) => e.card);
      if (dead.length === 2) {
        const stay = (name: string): number => n(board, name);
        // One that dies in the pair may hear the other, so only a pair of others is counted to the last trigger.
        if (dead.every((d) => d === "Small")) { twos++; expect([fires(cost, "Vengeful Townsfolk#1").length, cost.filter((e) => e.kind === "fire" && e.clause!.startsWith("Nefarious Imp")).length]).toEqual([stay("Vengeful Townsfolk"), stay("Nefarious Imp")]); if (stay("Vengeful Townsfolk") + stay("Nefarious Imp") === 0) twos--; }
      }
      cost = [];
    };
    for (const e of ev) {
      if (e.trial !== trial) { cost = []; trial = e.trial; board = []; }
      if (e.kind === "fire" || (e.kind === "emit" && [EV_SACRIFICE, EV_LEAVES, EV_DIES].includes(e.event as never))) { cost.push(e); if (e.kind === "emit" && e.event === EV_DIES) board.splice(board.lastIndexOf(e.card), 1); continue; }
      done();
      if (e.kind === "emit" && e.event === EV_ENTERS) board.push(e.card);
    }
    expect(twos).toBeGreaterThan(20);
  });
  test("SYNTHETIC: the cards of one discard, of the cleanup, and of one sacrifice are a batch each", () => {
    // Of an event no running batch clause hears yet, or with a step that does not run yet: the bracket is what is tested.
    const both = (deck: DeckCard[], event: number, extra: Partial<LegacyOptions> = {}): { groups: number; fired: number[] } => {
      // An enchantment, so that it is not given up itself.
      const ear = marneus(event === EV_DISCARD ? {} : { type: "creature" }, event === EV_DISCARD ? { events: ["discard"], subject: {} } : { events: ["dies"] });
      ear.card = { ...ear.card, typeLine: "Enchantment" } as never;
      const ev = play([ear, ...deck], { trials: 200, ...extra });
      let k = 0, f = 0, out = false, trial = -1;
      const fired: number[] = [], done = (): void => { if (k > 1 && out) fired.push(f); k = 0; f = 0; };
      for (const e of ev) {
        if (e.trial !== trial) { done(); trial = e.trial; out = false; }
        if (e.kind === "emit" && e.event === event) k++;
        else if (e.kind === "fire" && e.clause === ID && k > 0) f++;
        else if (e.kind === "discard" || (e.kind === "emit" && [EV_SACRIFICE, EV_LEAVES].includes(e.event as never))) continue;
        else { done(); if (e.kind === "emit" && e.event === EV_ENTERS && e.card === "Marneus Calgar") out = true; }
      }
      return { groups: fired.length, fired: [...new Set(fired)] };
    };
    const study = both([...times(14, () => cheap("Careful Study")), ...times(28, forest)], EV_DISCARD);
    expect([study.groups > 5, study.fired]).toEqual([true, [1]]);
    const cleanup = both([...times(12, () => cheap("Careful Study", { name: "Many" })).map((d) => { for (const u of d.tags!.units as unknown as { steps: { op: string; amount?: object }[] }[]) u.steps = u.steps.filter((x) => x.op === "draw").map((x) => ({ ...x, amount: { fixed: 4 } })); return d; }), ...times(32, () => vanilla("Dear", "Sorcery", 16)), ...times(16, forest)], EV_DISCARD);
    expect([cleanup.groups > 5, cleanup.fired]).toEqual([true, [1]]);
    const two = both([...times(5, () => cheap("Demonic Appetite")).map((d) => { for (const u of d.tags!.units as unknown as { steps: { op: string; amount?: object }[] }[]) for (const x of u.steps) if (x.op === "sacrifice") x.amount = { fixed: 2 }; return d; }), ...times(16, small), ...times(22, forest)], EV_DIES);
    expect([two.groups > 5, two.fired]).toEqual([true, [1]]);
  });
  test("creatures cast one after another are a batch each", () => {
    const ev = play([marneus({ type: "creature" }), ...times(22, small), ...times(22, forest)]);
    walk(ev, (e, board, fired) => { if (e.event === EV_ENTERS && e.card === "Small") expect(fired.length).toBe(n(board, "Marneus Calgar")); });
    expect(fires(ev, ID).length).toBeGreaterThan(20);
  });
  test("TRIGGERS ONLY ONCE EACH TURN: Welcoming Vampire draws one card for two creatures, and again next turn", () => {
    const ev = play([...times(3, () => cheap("Welcoming Vampire", { power: "4" })), ...times(24, small), ...times(22, forest)]), id = "Welcoming Vampire#2";
    const per = new Map<string, number>();
    let turn = "", seen = 0, more = 0, last = 0, again = 0;
    walk(ev, (e, board, fired) => {
      const t = `${e.trial}|${e.turn}`, was = turn;
      if (t !== turn) { turn = t; seen = 0; if (was.split("|")[0] !== String(e.trial)) last = 0; }
      if (e.event !== EV_ENTERS || e.card !== "Small" || !board.includes("Welcoming Vampire")) return;
      // Each Vampire that was out for an earlier creature of the turn is spent; the first creature after they all came fires them all.
      if (seen === 0) { expect(n(fired, id)).toBe(n(board, "Welcoming Vampire")); if (last > 0) again++; last = 1; } else if (n(fired, id) === 0) more++;
      seen++;
      per.set(t, (per.get(t) ?? 0) + n(fired, id));
    });
    expect([more > 20, again > 20]).toEqual([true, true]);
    for (const [, k] of per) expect(k).toBeLessThanOrEqual(3);
  });
  test("kept per permanent: a Vampire that comes down after the first creature hears the second", () => {
    const ev = play([...times(10, () => cheap("Welcoming Vampire", { power: "4" })), ...times(16, small), ...times(22, forest)]);
    const spent = new Map<string, number>();
    let hit = 0;
    walk(ev, (e, board, fired) => { if (e.event !== EV_ENTERS || e.card !== "Small") return; const t = `${e.trial}|${e.turn}`, was = spent.get(t) ?? 0, now = n(board, "Welcoming Vampire"); expect(fired.length).toBe(now - was); if (was > 0 && fired.length > 0) hit++; spent.set(t, now); });
    expect(hit).toBeGreaterThan(3);
  });
  test("a permanent that comes back is a new one: its limit starts again the same turn (CR 400.7)", () => {
    // Dina hears a sacrifice. Demonic Appetite gives her up at the upkeep, the commander is cast again, and SYNTHETIC Late Appetite, the same at the end step, gives her up once more.
    const late = (): DeckCard => JSON.parse(JSON.stringify(cheap("Demonic Appetite", { name: "Late Appetite" })).replaceAll('"upkeep"', '"end-step"').replaceAll("your upkeep", "your end step")) as DeckCard;
    const ev = play([...times(6, () => cheap("Demonic Appetite")), ...times(6, late), ...times(26, forest)], { trials: 200, alsoPrice: [cheap("Dina, Essence Brewer")] });
    const turns = new Map<string, string>(), add = (e: Trace, x: string): void => { const t = `${e.trial}|${e.turn}`; turns.set(t, (turns.get(t) ?? "") + x); };
    for (const e of ev) { if (e.kind === "fire" && e.clause === "Dina, Essence Brewer#1") add(e, "F"); if (e.kind === "emit" && e.card.startsWith("Dina")) { if (e.event === EV_SACRIFICE) add(e, "s"); if (e.event === EV_ENTERS) add(e, "e"); } }
    const back = [...turns.values()].filter((x) => x.replaceAll("F", "") === "ses");
    expect(back.length).toBeGreaterThan(20);
    expect([...new Set(back)]).toEqual(["sFesF"]);
  });
  test("A LIMIT IS SPENT BY A TRIGGER ONLY: one whose condition was false as the event came can still trigger that turn", () => {
    // SYNTHETIC: Welcoming Vampire that asks for two creatures. The first Small of a turn finds it false, the second makes it true.
    const picky = (): DeckCard => { const d = cheap("Welcoming Vampire", { power: "4" }), u = (d.tags!.units as unknown as { clause: number; header?: object }[]).find((x) => x.clause === 2)!; u.header = { ...u.header, if: { kind: "control", need: 3, nouns: ["creature"], text: "you control three or more creatures" } }; return d; };
    const ev = play([picky(), ...times(20, small), ...times(22, forest)], { trials: 300 }), id = "Welcoming Vampire#2";
    let turn = "", no = false, hit = 0;
    walk(ev, (e, board, fired) => { const t = `${e.trial}|${e.turn}`; if (t !== turn) { turn = t; no = false; } if (e.event !== EV_ENTERS || e.card !== "Small" || !board.includes("Welcoming Vampire")) return; if (n(board, "Small") < 2) { expect(fired).toEqual([]); no = true; } else if (no) { expect(n(fired, id)).toBe(1); hit++; no = false; } });
    expect(hit).toBeGreaterThan(5);
  });
  test("FOR THE FIRST TIME EACH TURN is a fact of the turn: Vanguard Seraph is silent when life was gained before it came", () => {
    // Two gains a turn at the least: two upkeep gains.
    const ev = play([...times(5, () => cheap("Vanguard Seraph")), ...times(8, () => cheap("Fountain of Renewal")), ...times(12, small), ...times(22, forest)]), id = "Vanguard Seraph#2";
    let turn = "", k = 0, hit = 0, missed = 0;
    walk(ev, (e, board, fired) => { const t = `${e.trial}|${e.turn}`; if (t !== turn) { turn = t; k = 0; } if (e.event !== EV_GAIN_LIFE) return; k++; expect(n(fired, id)).toBe(k === 1 ? n(board, "Vanguard Seraph") : 0); hit += n(fired, id); if (k > 1 && board.includes("Vanguard Seraph")) missed++; });
    expect([hit > 20, missed > 20]).toEqual([true, true]);
  });
  test("DO THIS ONLY ONCE EACH TURN: once done, it triggers no more that turn", () => {
    const ev = play([...times(3, () => cheap("Irreverent Gremlin", { power: "4" })), ...times(24, small), ...times(22, forest)]), id = "Irreverent Gremlin#2";
    const made = new Map<string, number>();
    let spent = 0, turn = "", board = 0;
    // Nothing waits as the Small enters, so what fires is what is not done yet.

    for (const e of ev) {
      const t = `${e.trial}|${e.turn}`;
      if (t.split("|")[0] !== turn.split("|")[0]) board = 0;
      turn = t;
      if (e.kind === "emit" && e.event === EV_ENTERS && e.card === "Irreverent Gremlin") board++;
      if (e.kind === "pay" && e.clause === id) { if (e.event === 1) { made.set(t, (made.get(t) ?? 0) + 1); expect(made.get(t)!).toBeLessThanOrEqual(board); } }
      if (e.kind === "emit" && e.event === EV_ENTERS && e.card === "Small" && (made.get(t) ?? 0) === board && board > 0) { spent++; const next = ev[ev.indexOf(e) + 1]!; expect(next.kind === "fire" && next.clause === id).toBe(false); }
    }
    expect(spent).toBeGreaterThan(0);
  });
  test("a trigger spent as it triggers stays spent when its payment is refused; one spent as it is done does not", () => {
    // SYNTHETIC: the same card with the other limit in the place of its own.
    const other = (): DeckCard => { const d = cheap("Irreverent Gremlin", { power: "4" }), u = (d.tags!.units as unknown as { clause: number; limits?: object; trigger: object }[]).find((x) => x.clause === 2)!; delete u.limits; u.trigger = { ...u.trigger, oncePerTurn: true }; d.card = { ...d.card, oracleText: d.card.oracleText!.replace(" Do this only once each turn.", "") } as never; return d; };
    const id = "Irreverent Gremlin#2", asked = (g: () => DeckCard): { max: number; refusedThenAsked: number } => {
      const ev = play([g(), ...times(26, small), ...times(22, forest)]), per = new Map<string, number>(), no = new Set<string>();
      let k = 0;
      for (const e of ev) if (e.kind === "pay" && e.clause === id) { const t = `${e.trial}|${e.turn}`; if (no.has(t)) k++; per.set(t, (per.get(t) ?? 0) + 1); if (e.event === 0) no.add(t); }
      return { max: Math.max(0, ...per.values()), refusedThenAsked: k };
    };
    expect(plan(other()).run.find((d) => d.clause === 2)?.asks).toEqual({ oncePerTurn: true });
    const a = asked(other), b = asked(() => cheap("Irreverent Gremlin", { power: "4" }));
    expect([a.max, a.refusedThenAsked]).toEqual([1, 0]);
    expect([b.max > 1, b.refusedThenAsked > 0]).toEqual([true, true]);
  });
  test("two of one \"do this only once\" waiting together: the second finds it done", () => {
    // Leonardo's row with a land in the place of a token, and a search that puts two: both trigger, one is done.
    const leo = cheap("Leonardo, the Balance"), u = (leo.tags!.units as unknown as { clause: number }[]).find((x) => x.clause === 1)!;
    for (const a of leo.tags!.abilities) if (a.clause === 1 && a.trigger) a.trigger = { ...a.trigger, subject: { control: "you", token: null, type: "land" } } as never;
    leo.tags!.units = [u] as never;
    const ev = play([leo, ...times(10, () => real("Skyshroud Claim", { manaCost: "{1}", manaValue: 1 })), ...times(30, forest)]), id = "Leonardo, the Balance#1";
    expect(fires(ev, id).length).toBeGreaterThan(steps(ev, id));
    const per = new Map<string, number>();
    for (const e of ev) if (e.kind === "step" && e.clause === id) { const t = `${e.trial}|${e.turn}`; per.set(t, (per.get(t) ?? 0) + 1); }
    expect(per.size).toBeGreaterThan(10);
    expect([...per.values()].every((x) => x === 1)).toBe(true);
  });
  test("Exemplar of Light: one card a turn for its own counters, of the kind it names", () => {
    const deck = (over: object = {}): DeckCard[] => { const e = cheap("Exemplar of Light"); const u = (e.tags!.units as unknown as { header?: { counter?: string } }[]).find((x) => x.header !== undefined)!; Object.assign(u.header!, over); return [...times(4, () => e), ...times(8, () => cheap("Fountain of Renewal")), ...times(10, small), ...times(22, forest)]; };
    const ev = play(deck()), id = "Exemplar of Light#3", per = new Map<string, number>();
    for (const e of fires(ev, id)) { const t = `${e.trial}|${e.turn}`; per.set(t, (per.get(t) ?? 0) + 1); }
    expect(per.size).toBeGreaterThan(40);
    expect(Math.max(...per.values())).toBeLessThanOrEqual(4);
    expect(count(ev, "emit", (e) => e.event === EV_COUNTER_ADDED)).toBeGreaterThan(fires(ev, id).length);
    expect(fires(play(deck({ counter: "charge" })), id)).toEqual([]);
  });
  test("proliferate puts one of every kind the permanent has, whatever was put last", () => {
    // SYNTHETIC: Scute Mob's counters are charge counters, so the last kind put by a step is not the one Exemplar of Light asks about.
    const mob = (): DeckCard => { const d = JSON.parse(JSON.stringify(cheap("Scute Mob")).replaceAll('"counter":"+1/+1"', '"counter":"charge"')) as DeckCard; expect(JSON.stringify(plan(d).run)).toContain('"counter":"charge"'); return d; };
    const ev = play([...times(5, () => cheap("Exemplar of Light")), ...times(5, () => cheap("Fountain of Renewal")), ...times(6, mob), ...times(8, () => cheap("Contentious Plan")), ...times(24, forest)], { trials: 200, turns: 10 }), id = "Exemplar of Light#3", spent = new Set<string>();
    let last = "", asked = 0;
    ev.forEach((e, i) => {
      if (e.kind !== "emit" || e.event !== EV_COUNTER_ADDED) return;
      const prolif = (() => { for (let k = i - 1; k >= 0; k--) { if (ev[k]!.kind === "proliferate") return true; if (ev[k]!.kind === "step") return false; } return false; })();
      if (!prolif) { last = e.card; if (e.card === "Exemplar of Light" && ev[i + 1]?.kind === "fire") spent.add(`${e.trial}|${e.turn}`); return; }
      if (e.card !== "Exemplar of Light" || last !== "Scute Mob" || spent.has(`${e.trial}|${e.turn}`)) return;
      asked++; spent.add(`${e.trial}|${e.turn}`);
      expect([ev[i + 1]!.kind, ev[i + 1]!.clause]).toEqual(["fire", id]);
    });
    expect(asked).toBeGreaterThan(3);
  });
});

describe("the same games however they are asked", () => {
  const deck = (): DeckCard[] => [...times(3, () => cheap("Colossal Majesty")), ...times(3, () => cheap("Alphinaud Leveilleur")), ...times(3, () => cheap("Welcoming Vampire")), ...times(3, () => cheap("Faerie Vandal")), ...times(3, () => cheap("Overbeing of Myth")), ...times(3, () => cheap("Drumhunter")), ...times(6, big), ...times(8, small), ...times(24, forest)];
  test("off, none of it is played", () => {
    const off = play(deck(), { moreTriggers: false });
    expect(off.some((e) => e.kind === "fire")).toBe(false);
  });
  test("the hand at the end of the turn is the one counted in the main phase: the draws of combat, the second main and the end step are in it", async () => {
    const { heldUpCheck } = await import("./legacy-support.js");
    heldUpCheck.on = true;
    try {
      // Without Faerie Vandal: a counter it gets at combat may be what makes the end step's condition true (the CEILING of `laterDraws`).
      const ev = play([...deck().filter((d) => d.card.name !== "Faerie Vandal"), ...times(3, () => vanilla("Huge", "Creature — Bear", 1, "5")), ...times(4, () => vanilla("Hold", "Instant", 1)), ...times(3, () => cheap("Loyal Drake"))], { heldManaUp: "perGame", cardsAvailable: "perGame", answers: new Set(["Hold"]), alsoPrice: [vanilla("Boss", "Legendary Creature — Bear", 2, "3")], turns: 10 });
      expect(fires(ev, "Drumhunter#1").length).toBeGreaterThan(20);
      expect(fires(ev, "Loyal Drake#2").length).toBeGreaterThan(20);
    } finally { heldUpCheck.on = false; }
  });
});
