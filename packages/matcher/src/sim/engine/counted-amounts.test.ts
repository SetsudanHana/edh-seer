/** COUNTED AMOUNTS (#1993): clauses that name several players, run for our seat alone. Real rows from Mongo at DERIVE 642 and later (`__fixtures__/counted-cards.json`), some with another cost so that a small deck casts them; what is synthetic says so. */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import type { DeckCard } from "../../types.js";
import { legacyCallOf, pairArmOptions, simulatePair } from "../entry.js";
import { planCard } from "./clause-plan.js";
import { COUNTS, TYPICAL, countCheck, numberOf, tell } from "./counts.js";
import { EV_DISCARD, EV_DRAW, EV_DRAW_STEP, EV_END_STEP, EV_ENTERS, EV_LOSE_LIFE, EV_UPKEEP } from "./events.js";
import { NOTHING_DIES } from "./half-card.js";
import { boardCheck, extraCheck, simulateLegacy, zoneCheck, type LegacyOptions } from "./legacy.js";
import { countedCard, readCard, trustedCard } from "./more-triggers.js";

vi.setConfig({ testTimeout: 30_000 });
const fx = JSON.parse(readFileSync(new URL("./__fixtures__/counted-cards.json", import.meta.url), "utf8")) as Record<string, unknown>;
const real = (n: string, over: Record<string, unknown> = {}): DeckCard => { const d = structuredClone(fx[n]) as DeckCard; d.card = { ...d.card, ...over } as never; return d; };
const cheap = (n: string, over: Record<string, unknown> = {}): DeckCard => real(n, { manaCost: "{1}", manaValue: 1, ...over });
const times = (n: number, f: (i: number) => DeckCard): DeckCard[] => Array.from({ length: n }, (_, i) => f(i));
const land = (name: string, color: string): DeckCard => ({ card: { name, typeLine: `Basic Land — ${name}`, oracleText: `({T}: Add {${color}}.)`, keywords: [], colors: [], colorIdentity: [color], producedMana: [color], manaValue: 0, manaCost: "", layout: "normal" }, tags: null }) as unknown as DeckCard;
const dear = (i: number): DeckCard => ({ card: { name: `Dear ${i}`, typeLine: "Sorcery", oracleText: "", keywords: [], colors: [], colorIdentity: [], manaValue: 9, manaCost: "{9}", layout: "normal" }, tags: null }) as unknown as DeckCard;
/** Eight copies of the card among cards that are never cast. */
const deckOf = (dc: () => DeckCard, color = "U"): DeckCard[] => [...times(8, dc), ...times(28, () => land(color === "B" ? "Swamp" : "Island", color)), ...times(24, dear)];

type Trace = Parameters<NonNullable<LegacyOptions["clauseTrace"]>>[0];
const play = (deck: DeckCard[], extra: Partial<LegacyOptions> = {}): Trace[] => {
  const ev: Trace[] = [];
  simulateLegacy(deck, { answers: new Set<string>(), protection: new Set<string>(), trials: 60, turns: 8, seed: 5, holdUp: 0, mulligan: false, memoCheck: true, reportUnhandled: true, clauseTrace: (e) => ev.push(e), ...extra });
  return ev;
};
/** `seat`: with the clauses read for our seat, as a run reads them; without it, as derive stored them. */
const plan = (dc: DeckCard, seat = true) => planCard((seat ? readCard : trustedCard)(dc), false, undefined, NOTHING_DIES);
/** Per resolution of the clause: the events emitted by its steps, one after another. */
const resolutions = (ev: Trace[], id: string): Trace[][] => {
  const out: Trace[][] = [];
  let cur: Trace[] | undefined;
  for (const e of ev) {
    if (e.kind === "step" && e.clause === id) cur ??= [];
    else if (e.kind === "resolve-end" || (e.kind === "emit" && ![EV_DRAW, EV_DISCARD, EV_LOSE_LIFE].includes(e.event))) { if (cur !== undefined) out.push(cur); cur = undefined; }
    else if (e.kind === "emit") cur?.push(e);
  }
  if (cur !== undefined) out.push(cur);
  return out;
};
const kinds = (r: Trace[]): number[] => r.map((e) => e.event);

beforeAll(() => { countCheck.on = true; extraCheck.on = true; boardCheck.on = true; zoneCheck.on = true; });
afterAll(() => { countCheck.on = false; extraCheck.on = false; boardCheck.on = false; zoneCheck.on = false; });

describe("which clauses run", () => {
  test.each<[string, number, unknown[]]>([
    ["Deep Analysis", 1, [["draw", 2]]], ["Sign in Blood", 1, [["draw", 2], ["lose-life", 2]]], ["Faerie Mastermind", 4, [["draw", 1]]], ["Temple Bell", 1, [["draw", 1]]],
    ["Geier Reach Sanitarium", 2, [["draw", 1], ["discard", 1]]], ["Howling Mine", 1, [["draw", 1]]], ["Fevered Visions", 1, [["draw", 1]]], ["Seizan, Perverter of Truth", 1, [["lose-life", 2], ["draw", 2]]],
    ["Burning Inquiry", 1, [["draw", 3], ["discard", 3]]], ["Kwain, Itinerant Meddler", 1, [["draw", 1], ["gain-life", 1]]],
  ])("%s #%i", (name, clause, want) => {
    const d = plan(real(name)).run.find((x) => x.clause === clause);
    expect(d?.steps.map((s) => [s.op, (s.amount as { fixed: number }).fixed])).toEqual(want);
    // As it is stored the clause is refused, and the reason is the one derive always gave.
    const stored = plan(real(name), false);
    expect(stored.run.some((x) => x.clause === clause)).toBe(false);
    expect(stored.reasons.get(clause)).toBeDefined();
  });
  test("somebody else's draw stays refused, in the same words", () => {
    expect(plan(real("Refurbished Familiar")).run).toEqual([]);
    // Well of Ideas draws for us as it enters and in our draw step; what the others draw in theirs is theirs, and left out (`harmless.ts`).
    expect(plan(real("Well of Ideas")).run.map((d) => d.clause)).not.toContain(2);
    expect(plan(real("Well of Ideas")).skipped?.get(2)).toBe("skipped, harmless: it is about the others");
    for (const name of ["Refurbished Familiar", "Well of Ideas"]) {
      expect([...plan(real(name)).reasons]).toEqual([...plan(real(name), false).reasons]);
      expect(countedCard(real(name)).tags!.units, name).toEqual(real(name).tags!.units);
    }
    // "For each opponent who can't": a count that is on no list, refused with the words it had.
    expect(plan(real("Refurbished Familiar")).reasons.get(3)).toBe("link: for-each");
    // The step is ours, but the card's other trigger is on every player's draw and is not read.
    expect(plan(real("Spiteful Visions")).run).toEqual([]);
  });
  test("a prepare spell is no part of the card we cast (Defacing Duskmage: its Vandal's Edit is cast as a copy only)", () => {
    const dusk = real("Defacing Duskmage // Vandal's Edit");
    expect(dusk.tags!.units!.some((u) => u.counted !== undefined && u.face === 1)).toBe(true);
    expect(countedCard(dusk)).toBe(dusk);
    expect(plan(dusk).run).toEqual([]);
  });
  test("a card with nothing to read is itself, and one that is read is read once", () => {
    const plain = real("Night's Whisper"), dc = real("Deep Analysis");
    expect(countedCard(plain)).toBe(plain);
    expect(readCard(dc)).toBe(readCard(dc));
    expect(trustedCard(dc)).toBe(dc);
  });
});

describe("played", () => {
  test("Deep Analysis draws two cards", () => {
    const r = resolutions(play(deckOf(() => cheap("Deep Analysis"))), "Deep Analysis#1");
    expect(r.length).toBeGreaterThan(40);
    for (const x of r) expect(kinds(x)).toEqual([EV_DRAW, EV_DRAW]);
  });
  test("Sign in Blood draws two cards and loses 2 life, as Night's Whisper does", () => {
    const ev = play(deckOf(() => cheap("Sign in Blood"), "B")), r = resolutions(ev, "Sign in Blood#1");
    expect(r.length).toBeGreaterThan(40);
    for (const x of r) { expect(kinds(x)).toEqual([EV_DRAW, EV_DRAW, EV_LOSE_LIFE]); expect(x[2]!.life).toBe(x[0]!.life - 2); }
    // The printed twin that names us: card for card and life for life the same games.
    const own = play(deckOf(() => cheap("Night's Whisper", { name: "Sign in Blood" }), "B"));
    expect(ev.map((e) => [e.trial, e.turn, e.kind, e.event, e.card, e.hand, e.life])).toEqual(own.map((e) => [e.trial, e.turn, e.kind, e.event, e.card, e.hand, e.life]));
  });
  test("Faerie Mastermind's ability draws a card for its four mana", () => {
    const ev = play(deckOf(() => cheap("Faerie Mastermind"))), steps = ev.filter((e) => e.kind === "step" && e.clause === "Faerie Mastermind#4").length;
    expect(steps).toBeGreaterThan(20);
    expect(resolutions(ev, "Faerie Mastermind#4").flatMap(kinds)).toEqual(Array(steps).fill(EV_DRAW));
  });
  test.each([["Syphon Mind", 1, "B"], ["Cut a Deal", 1, "W"], ["Inspired Sphinx", 2, "U"]] as const)("%s draws a card for each of three opponents, and does it before the plain spells", (name, clause, color) => {
    const d = plan(real(name)).run.find((x) => x.clause === clause)!;
    expect(d.steps).toEqual([{ op: "draw", amount: { count: "opponents" } }]);
    expect(COUNTS.opponents).toBe("exact");
    const deck = deckOf(() => cheap(name), color), id = `${name}#${clause}`, before = countCheck.counted, r = resolutions(play(deck), id);
    expect(r.length).toBeGreaterThan(40);
    for (const x of r) expect(kinds(x)).toEqual([EV_DRAW, EV_DRAW, EV_DRAW]);
    // Each was told what it would draw.
    expect(countCheck.counted - before).toBeGreaterThanOrEqual(r.length);
    // It is a draw card, as the same card with a printed three is: the same games.
    const three = (): DeckCard => { const x = cheap(name), u = x.tags!.units!.find((y) => y.clause === clause)!; u.counted = { steps: [{ op: "draw", amount: { fixed: 3 } }] }; return x; };
    const rows = (e: Trace[]): unknown[] => e.map((y) => [y.trial, y.turn, y.kind, y.event, y.card, y.hand]);
    expect(rows(play(deck))).toEqual(rows(play(deckOf(three, color))));
  });
  test("told in advance: an end step that counts the opponents is in the cards of the turn, as the same step with a printed three is (synthetic: Inspired Sphinx's draw at our end step, and at our second main phase)", () => {
    for (const event of ["end-step", "second-main"]) {
      const at = (amount: unknown) => (): DeckCard => { const x = cheap("Inspired Sphinx"), u = x.tags!.units!.find((y) => y.clause === 2)! as unknown as Record<string, unknown>; u.trigger = { events: [event], actor: "you" }; u.steps = [{ op: "draw", amount }]; delete u.counted; if (event === "second-main") u.asks = {}; u.read = { complete: true, unread: [] }; const a = x.tags!.abilities.find((y) => y.clause === 2 && y.trigger !== undefined)!; a.trigger = { verbs: [event], subject: { control: "you", token: null } } as never; return x; };
      const run = (amount: unknown) => simulateLegacy(deckOf(at(amount)), { answers: new Set<string>(), protection: new Set<string>(), trials: 40, turns: 7, seed: 5, holdUp: 0, cardsAvailable: "perGame", heldManaUp: "perGame" });
      const turns = countCheck.turns, counted = countCheck.counted, r = run({ count: "opponents" });
      // Every turn but those that would draw more than the library holds.
      expect(countCheck.turns - turns, event).toBeGreaterThan(150);
      expect(countCheck.counted - counted, event).toBeGreaterThan(100);
      expect(r, event).toEqual(run({ fixed: 3 }));
      expect(r.cardsAvailable, event).not.toEqual(run({ fixed: 1 }).cardsAvailable);
    }
  });
  test("Burning Inquiry: three cards, then three at random", () => {
    const r = resolutions(play(deckOf(() => cheap("Burning Inquiry"))), "Burning Inquiry#1");
    expect(r.length).toBeGreaterThan(40);
    for (const x of r) expect(kinds(x)).toEqual([EV_DRAW, EV_DRAW, EV_DRAW, EV_DISCARD, EV_DISCARD, EV_DISCARD]);
  });
});

/** Every event of the kind with the copies of `name` out at that moment, and the fires of its clause it made. */
const atStep = (ev: Trace[], kind: number, name: string): { turn: number; out: number; fired: number }[] => {
  const rows: { turn: number; out: number; fired: number }[] = [];
  let trial = -1, out = 0;
  ev.forEach((e, i) => {
    if (e.trial !== trial) { trial = e.trial; out = 0; }
    if (e.kind !== "emit") return;
    if (e.event === EV_ENTERS && e.card === name) out++;
    if (e.event !== kind) return;
    let fired = 0;
    for (let j = i + 1; j < ev.length && ev[j]!.kind === "fire"; j++) fired++;
    rows.push({ turn: e.turn, out, fired });
  });
  return rows;
};

describe("the evaluator", () => {
  test("a number that would be negative is none, and a count it does not know throws", () => {
    expect(numberOf({ count: "opponents", plus: -4 }, TYPICAL)).toBe(0);
    expect(tell([{ op: "draw", amount: { count: "opponents", plus: 1 } }, { op: "discard", amount: { fixed: 2 } }, { op: "lose-life", amount: { count: "opponents" } }])).toEqual({ draws: 4, discards: 2, loses: 3, hand: 6, finds: 0, takes: 0 });
    for (const a of [undefined, { all: true as const }]) expect(() => numberOf(a, TYPICAL)).toThrow("is no number a step can move");
    // An X nobody paid is no number either, nor is what stands on a board nobody has.
    expect(() => numberOf({ count: { control: "you", token: null, type: "creature" } }, { hand: 4, oppHand: 4, discarded: 0, drawn: 0 })).toThrow("is no number a step can move");
    expect(() => numberOf({ x: true }, { hand: 4, oppHand: 4, discarded: 0, drawn: 0 })).toThrow("is no number a step can move");
  });
});

describe("a step of each player's turn is ours, once a round", () => {
  test.each<[string, number, number[]]>([["Howling Mine", EV_DRAW_STEP, [EV_DRAW]], ["Fevered Visions", EV_END_STEP, [EV_DRAW]], ["Seizan, Perverter of Truth", EV_UPKEEP, [EV_LOSE_LIFE, EV_DRAW, EV_DRAW]]])("%s", (name, kind, does) => {
    const ev = play(deckOf(() => cheap(name)), { turns: 5 }), rows = atStep(ev, kind, name);
    expect(rows.some((r) => r.out === 0) && rows.some((r) => r.out > 1)).toBe(true);
    // Not before it is out, and each copy once.
    for (const r of rows) expect(r.fired).toBe(r.out);
    // One such step a turn of ours, none of anybody else's.
    expect(new Set(ev.filter((e) => e.kind === "emit" && e.event === kind).map((e) => `${e.trial}|${e.turn}`)).size).toBe(rows.length);
    const all = resolutions(ev, `${name}#1`);
    expect(all.length).toBeGreaterThan(80);
    for (const r of all) expect(kinds(r)).toEqual(does);
  });
  test("an artifact that is tapped does not draw (synthetic: Howling Mine's condition on Temple Bell, asked at our second main phase, when the Bell has been used)", () => {
    // Our untap step comes before our upkeep and our draw step, and nothing of ours taps between them, so no real card of the list can be tapped then.
    const bell = (used: boolean) => (): DeckCard => {
      const d = cheap("Temple Bell", { oracleText: "{T}: Each player draws a card.\nAt the beginning of your second main phase, if this artifact is untapped, draw a card." }), u = d.tags!.units as unknown as Record<string, unknown>[];
      // More cards discarded than drawn: an ability the engine refuses.
      if (!used) u[0]!.counted = { steps: [{ op: "draw", amount: { fixed: 1 } }, { op: "discard", amount: { fixed: 2 } }] };
      u.push({ clause: 2, kind: "triggered", trigger: { events: ["second-main"], actor: "you" }, asks: { if: { kind: "untapped", text: "this artifact is untapped" } }, steps: [{ op: "draw", amount: { fixed: 1 } }], read: { complete: true, unread: [] } });
      return d;
    };
    const played = play(deckOf(bell(true)));
    // The two games below differ in the use of the Bell alone.
    const steps = (ev: Trace[], c: number): number => ev.filter((e) => e.kind === "step" && e.clause === `Temple Bell#${c}`).length;
    expect(steps(played, 1)).toBeGreaterThan(100);
    expect(steps(played, 2)).toBeLessThan(steps(played, 1) / 10);
    // The same card whose ability is never used stays untapped, and draws.
    expect(steps(play(deckOf(bell(false))), 2)).toBeGreaterThan(100);
  });
  test("the condition is asked of the two steps right after our untap step only", () => {
    // The row as derive would write it for another step: the event of the header, and the same event in what the card's own row says is refused.
    const at = (event: string): DeckCard => {
      const mine = real("Howling Mine"), u = mine.tags!.units!.find((x) => x.clause === 1)!;
      u.counted = { ...u.counted!, header: { ...u.counted!.header!, events: [event] } };
      mine.tags!.unknownTriggers = [event];
      expect(mine.tags!.units!.find((x) => x.clause === 0)!.read.unread).toEqual(["derive: unknownTriggers"]);
      return mine;
    };
    for (const event of ["upkeep", "draw-step"]) expect(plan(at(event)).run.map((d) => d.listen), event).toEqual([[event]]);
    for (const event of ["end-step", "second-main"]) expect(plan(at(event)).run, event).toEqual([]);
  });
});

describe("the pilot does not use an ability that only costs us", () => {
  test("Spiteflame Witch, and the second half of Orzhov Guildmage", () => {
    for (const [name, clause] of [["Spiteflame Witch", 1], ["Orzhov Guildmage", 2]] as const) {
      const d = deckOf(() => cheap(name, { manaCost: "{B}" }), "B");
      expect(play(d).filter((e) => e.kind === "step" && e.clause === `${name}#${clause}`)).toEqual([]);
      const r = simulateLegacy(d, { answers: new Set<string>(), protection: new Set<string>(), trials: 2, turns: 3, seed: 5, holdUp: 0, reportUnhandled: true });
      expect(r.unhandled!.find((x) => x.card === name && x.clause === clause)?.reason).toBe("declined: only costs us");
    }
  });
});

describe("the plain call", () => {
  const file = (n: string): Record<string, DeckCard> => JSON.parse(readFileSync(new URL(`./__fixtures__/${n}-cards.json`, import.meta.url), "utf8")) as Record<string, DeckCard>;
  const plain = { trials: 40, turns: 9, answers: new Set<string>(), protection: new Set<string>(), reportUnhandled: true };
  test.each<[string, string, string, Record<string, unknown>]>([
    ["an X draw", "x-paid", "Pull from Tomorrow", { manaCost: "{X}{U}" }], ["a wheel", "wheel", "Windfall", { manaCost: "{1}", manaValue: 1 }],
    ["a draw for the greatest power", "board-count", "Rishkar's Expertise", { manaCost: "{2}", manaValue: 2 }], ["a draw that counts the opponents", "counted", "Syphon Mind", { manaCost: "{1}", manaValue: 1 }],
  ])("%s runs in both arms with nothing asked for", (_what, from, name, over) => {
    const card = file(from)[name]!, bear = { card: { name: "Bear", typeLine: "Creature — Bear", oracleText: "", keywords: [], colors: [], colorIdentity: [], manaValue: 2, manaCost: "{2}", power: "4", toughness: "4", layout: "normal" }, tags: null } as unknown as DeckCard;
    const deck = [...times(8, () => ({ ...card, card: { ...card.card, ...over } }) as DeckCard), ...times(10, () => bear), ...times(28, () => land("Island", "U")), ...times(14, dear)];
    const pair = simulatePair([], deck, plain);
    for (const [hold, arm] of [[0, pair.greedy], ["held", pair.holdUp]] as const) {
      const c = legacyCallOf([], deck, pairArmOptions(plain, hold));
      let steps = 0;
      const r = simulateLegacy(c.library, { ...c.options, clauseTrace: (e) => { if (e.kind === "step" && e.card === "draw" && e.clause === `${name}#1`) steps++; } });
      expect(steps, String(hold)).toBeGreaterThan(20);
      // The pair plays those very games, and refuses nothing of the card.
      expect(arm.cardsAvailable, String(hold)).toEqual(r.cardsAvailable);
      expect(arm.unhandled!.filter((x) => x.card === name && x.clause === 1), String(hold)).toEqual([]);
    }
  });
});
