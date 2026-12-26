/** DRAWS BY A NUMBER OF OUR BOARD (#1993; owner ruling 2026-12-25: "3 or more"): the greatest power or mana value, Islands. Real rows from Mongo at DERIVE 646 (`__fixtures__/board-count-cards.json`), some with another cost so that a small deck casts them; what is synthetic says so. */
import { readFileSync } from "node:fs";
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import type { DeckCard } from "../../types.js";
import { planCard } from "./clause-plan.js";
import { LEAST, countCheck, tell } from "./counts.js";
import { EV_CAST, EV_DISCARD, EV_DRAW, EV_ENTERS, EV_LOSE_LIFE } from "./events.js";
import { NOTHING_DIES } from "./half-card.js";
import { boardCheck, extraCheck, simulateLegacy, zoneCheck, type LegacyOptions } from "./legacy.js";
import { heldUpCheck } from "./legacy-support.js";
import { readCard, trustedCard, worthOf } from "./more-triggers.js";

vi.setConfig({ testTimeout: 60_000 });
const fx = JSON.parse(readFileSync(new URL("./__fixtures__/board-count-cards.json", import.meta.url), "utf8")) as Record<string, unknown>;
const real = (n: string, over: Record<string, unknown> = {}): DeckCard => { const d = structuredClone(fx[n]) as DeckCard; if (d === undefined) throw new Error(n); d.card = { ...d.card, ...over } as never; return d; };
const at = (n: string, cost: number, over: Record<string, unknown> = {}) => (): DeckCard => real(n, { manaCost: `{${cost}}`, manaValue: cost, ...over });
const times = (n: number, f: (i: number) => DeckCard): DeckCard[] => Array.from({ length: n }, (_, i) => f(i));
const COLOUR: Record<string, string> = { Island: "U", Swamp: "B", Mountain: "R", Plains: "W", Forest: "G" };
const land = (name: string): DeckCard => ({ card: { name, typeLine: `Basic Land — ${name}`, oracleText: `({T}: Add {${COLOUR[name]}}.)`, keywords: [], colors: [], colorIdentity: [COLOUR[name]], producedMana: [COLOUR[name]], manaValue: 0, manaCost: "", layout: "normal" }, tags: null }) as unknown as DeckCard;
/** A Forest that is no basic land (synthetic): it pays, and no search for a basic finds it. */
const grove = (i: number): DeckCard => { const d = land("Forest"); d.card = { ...d.card, name: `Grove ${i}`, typeLine: "Land — Forest" } as never; return d; };
const blank = (cost: number, name = `Blank ${cost}`) => (i: number): DeckCard => ({ card: { name: `${name} ${i}`, typeLine: "Sorcery", oracleText: "", keywords: [], colors: [], colorIdentity: [], manaValue: cost, manaCost: `{${cost}}`, layout: "normal" }, tags: null }) as unknown as DeckCard;
const dear = blank(15, "Dear");

type Trace = Parameters<NonNullable<LegacyOptions["clauseTrace"]>>[0];
const play = (deck: DeckCard[], extra: Partial<LegacyOptions> = {}): { ev: Trace[]; r: ReturnType<typeof simulateLegacy> } => {
  const ev: Trace[] = [];
  const r = simulateLegacy(deck, { answers: new Set<string>(), protection: new Set<string>(), trials: 60, turns: 8, seed: 5, holdUp: 0, mulligan: false, memoCheck: true, reportUnhandled: true, clauseTrace: (e) => ev.push(e), ...extra });
  return { ev, r };
};
/** `seat`: with the clauses read for our seat, as a run reads them; without it, as derive stored them. */
const plan = (dc: DeckCard, seat = true) => planCard((seat ? readCard : trustedCard)(dc), false, undefined, NOTHING_DIES);
/** Each run of the one clause: how many cards it drew and discarded, and what it took of our life. */
const runs = (ev: Trace[], id: string): { trial: number; turn: number; draws: number; discards: number; life: number }[] => {
  const out: { trial: number; turn: number; draws: number; discards: number; life: number }[] = [], n = plan(real(id.split("#")[0]!)).run.find((d) => d.id === id)!.steps.length;
  let k = 0, on = false;
  for (const e of ev) {
    if (e.kind === "step" && e.clause === id) { if (k % n === 0) out.push({ trial: e.trial, turn: e.turn, draws: 0, discards: 0, life: 0 }); k++; on = true; }
    else if (on && e.kind === "emit" && e.event === EV_DRAW) out.at(-1)!.draws++;
    else if (on && e.kind === "emit" && e.event === EV_DISCARD) out.at(-1)!.discards++;
    else if (on && e.kind === "emit" && e.event === EV_LOSE_LIFE) out.at(-1)!.life = e.life;
    else if (e.kind !== "discard" && e.kind !== "fire") on = false;
  }
  return out;
};
const deckOf = (dc: () => DeckCard, creature?: () => DeckCard, basic = "Forest", filler: (i: number) => DeckCard = dear): DeckCard[] => [...times(8, dc), ...times(creature === undefined ? 0 : 10, creature!), ...times(28, () => land(basic)), ...times(creature === undefined ? 24 : 14, filler)];

beforeAll(() => { for (const c of [countCheck, extraCheck, boardCheck, zoneCheck, heldUpCheck]) c.on = true; });
afterAll(() => { for (const c of [countCheck, extraCheck, boardCheck, zoneCheck, heldUpCheck]) c.on = false; });
afterEach(() => { countCheck.castable.splice(0); });

describe("which clauses run", () => {
  test.each<[string, number, unknown[], Record<string, unknown>]>([
    ["Rishkar's Expertise", 1, [{ op: "draw", amount: { count: "greatest-power" } }], { least: true }],
    ["Return of the Wildspeaker", 1, [{ op: "draw", amount: { count: "greatest-power-nonhuman" } }], { least: true }],
    ["Soul's Majesty", 1, [{ op: "draw", amount: { count: "target-power" } }], { least: true }],
    ["Lifestream's Blessing", 1, [{ op: "draw", amount: { count: "greatest-power" } }], { least: true }],
    ["One with the Machine", 1, [{ op: "draw", amount: { count: "greatest-mana-value-artifact" } }], { least: true }],
    ["Flow of Knowledge", 1, [{ op: "draw", amount: { count: "islands" } }, { op: "discard", amount: { fixed: 2 } }], { least: true }],
    ["Stinging Study", 1, [{ op: "draw", amount: { count: "commander-mana-value" } }, { op: "lose-life", amount: { count: "commander-mana-value" } }], { least: true }],
    // The draw is three whatever we control: nothing to wait for.
    ["Ugin's Insight", 1, [{ op: "scry", amount: { count: "greatest-mana-value" } }, { op: "draw", amount: { fixed: 3 } }], {}],
    // Its printed power, two for two, is an offer we take; a trigger is never held back.
    ["Champion of Wits", 1, [{ op: "draw", amount: { fixed: 2 } }, { op: "discard", amount: { fixed: 2 } }], {}],
    // A wheel: the wheel rule says when.
    ["Imposing Grandeur", 1, [{ op: "discard", amount: { count: "hand" }, may: true }, { op: "draw", amount: { count: "commander-mana-value" }, may: true }], { wheel: true }],
  ])("%s #%i", (name, clause, steps, flags) => {
    const d = plan(real(name)).run.find((x) => x.clause === clause)!;
    expect(d.steps).toEqual(steps);
    expect({ least: d.least, wheel: d.wheel }).toEqual({ least: undefined, wheel: undefined, ...flags });
    expect(plan(real(name), false).run.some((x) => x.clause === clause)).toBe(false);
  });
  test("Rishkar's Expertise runs its draw, and its free spell is left out by name", () => {
    const p = plan(real("Rishkar's Expertise"));
    expect(p.run.map((d) => d.clause)).toEqual([1]);
    expect(p.reasons.get(2)).toBe("skipped, only helps us or hits opponents");
  });
  test("what the card prints is not what it enters with, or its cost is loyalty: refused", () => {
    expect(plan(real("Prime Speaker Zegana")).run).toEqual([]);
    expect(plan(real("Garruk, Primal Hunter")).run.some((d) => d.clause === 2)).toBe(false);
    // An offer that would cost a card stays an offer nobody takes (synthetic power).
    expect(plan(real("Champion of Wits", { power: "1" })).reasons.get(1)).toBe("step: may");
    expect(plan(real("Champion of Wits", { power: "*" })).run).toEqual([]);
  });
});

describe("what a card is worth to a count", () => {
  test("the printed power; a star is nothing; a Human is not looked at by the one that says so, a changeling neither", () => {
    expect(["Colossal Dreadmaw", "Grizzly Bears", "Tarmogoyf", "Elite Vanguard", "Changeling Titan", "Rishkar's Expertise"].map((n) => worthOf("greatest-power", real(n)))).toEqual([6, 2, 0, 2, 7, undefined]);
    expect(["Colossal Dreadmaw", "Elite Vanguard", "Changeling Titan"].map((n) => worthOf("greatest-power-nonhuman", real(n)))).toEqual([6, undefined, undefined]);
    expect(worthOf("target-power", real("Colossal Dreadmaw", { keywords: ["Shroud"] }))).toBeUndefined();
    expect(worthOf("greatest-power", real("Colossal Dreadmaw", { keywords: ["Shroud"] }))).toBe(6);
    // Protection from black: a black spell could not target it, and which colour asks is not looked at.
    expect([worthOf("target-power", real("Chameleon Colossus")), worthOf("greatest-power", real("Chameleon Colossus"))]).toEqual([undefined, 4]);
    expect([worthOf("islands", land("Island")), worthOf("islands", land("Forest"))]).toEqual([1, undefined]);
    expect([worthOf("greatest-mana-value-historic", real("Garruk, Primal Hunter")), worthOf("greatest-mana-value-historic", real("Colossal Dreadmaw")), worthOf("greatest-mana-value", real("Colossal Dreadmaw"))]).toEqual([5, undefined, 6]);
  });
  test("told in advance, asked once", () => expect(tell(plan(real("Flow of Knowledge")).run[0]!.steps, { hand: 3, oppHand: 4, discarded: 0, drawn: 0, board: () => 5 })).toMatchObject({ draws: 5, discards: 2, hand: 6 }));
});

describe("three or more", () => {
  const expertise = at("Rishkar's Expertise", 2);
  test("Rishkar's Expertise with a five-power creature draws five", () => {
    const r = runs(play(deckOf(expertise, at("Colossal Dreadmaw", 2, { power: "5" }))).ev, "Rishkar's Expertise#1");
    expect(r.length).toBeGreaterThan(50);
    expect(r.every((x) => x.draws === 5)).toBe(true);
  });
  test.each([["no creature", undefined], ["a two-power creature", "2"], ["a star", "*"]])("with %s it is held for the whole game", (_n, power) => {
    const { ev } = play(deckOf(expertise, power === undefined ? undefined : at("Colossal Dreadmaw", 2, { power })));
    expect(runs(ev, "Rishkar's Expertise#1")).toEqual([]);
  });
  test("three is enough", () => { const r = runs(play(deckOf(expertise, at("Hill Giant", 2))).ev, "Rishkar's Expertise#1"); expect(r.length).toBeGreaterThan(50); expect(r.every((x) => x.draws === LEAST)).toBe(true); });
  test("Return of the Wildspeaker does not see a Human, and the mode is the one that draws", () => {
    const spell = at("Return of the Wildspeaker", 2);
    expect(runs(play(deckOf(spell, at("Colossal Dreadmaw", 2, { typeLine: "Creature — Human Dinosaur" }))).ev, "Return of the Wildspeaker#1")).toEqual([]);
    const r = runs(play([...deckOf(spell, at("Colossal Dreadmaw", 2, { typeLine: "Creature — Human Dinosaur" })), ...times(6, at("Alpine Grizzly", 1))]).ev, "Return of the Wildspeaker#1");
    expect(r.length).toBeGreaterThan(20);
    expect(r.every((x) => x.draws === 4)).toBe(true);
  });
  test("a creature cast this turn counts: the draw comes after it, in the same turn", () => {
    const { ev } = play(deckOf(at("Rishkar's Expertise", 1), at("Craw Wurm", 3))), r = runs(ev, "Rishkar's Expertise#1");
    const entered = new Map<number, number>();
    for (const e of ev) if (e.kind === "emit" && e.event === EV_ENTERS && e.card === "Craw Wurm" && !entered.has(e.trial)) entered.set(e.trial, e.turn);
    const same = r.filter((x) => entered.get(x.trial) === x.turn);
    expect(same.length).toBeGreaterThan(5);
    expect(same.every((x) => x.draws === 6)).toBe(true);
  });
  test("a creature that would be gone by its own words is no board to draw by (Ball Lightning)", () => expect(runs(play(deckOf(expertise, at("Ball Lightning", 2))).ev, "Rishkar's Expertise#1")).toEqual([]));
  test("beside a permanent of ours that makes our creatures smaller no power is counted on (Heartless Summoning)", () => {
    const { ev } = play([...deckOf(expertise, at("Colossal Dreadmaw", 3)), ...times(12, at("Heartless Summoning", 1))]), r = runs(ev, "Rishkar's Expertise#1");
    const out = new Map<number, number>();
    for (const e of ev) if (e.kind === "emit" && e.event === EV_ENTERS && e.card === "Heartless Summoning" && !out.has(e.trial)) out.set(e.trial, e.turn);
    expect(out.size).toBeGreaterThan(40);
    expect(r.length).toBeGreaterThan(3);
    for (const x of r) expect(x.turn).toBeLessThanOrEqual(out.get(x.trial) ?? 99);
  });
  test("never for more cards than the library holds", () => expect(runs(play(deckOf(expertise, at("Colossal Dreadmaw", 2, { power: "60" }))).ev, "Rishkar's Expertise#1")).toEqual([]));
  test("Flow of Knowledge waits for the third Island and discards two of what it drew", () => {
    const r = runs(play(deckOf(at("Flow of Knowledge", 1), undefined, "Island")).ev, "Flow of Knowledge#1");
    expect(r.length).toBeGreaterThan(50);
    expect(Math.min(...r.map((x) => x.draws))).toBe(3);
    expect(Math.max(...r.map((x) => x.draws))).toBeGreaterThan(5);
    expect(r.every((x) => x.discards === 2)).toBe(true);
    expect(runs(play(deckOf(at("Flow of Knowledge", 1), undefined, "Swamp")).ev, "Flow of Knowledge#1")).toEqual([]);
  });
  test("Stinging Study draws and loses the commander's mana value, in the command zone or out of it, and never below ten life", () => {
    const boss = (mv: number) => ({ alsoPrice: [real("Garruk, Primal Hunter", { manaCost: `{${mv}}`, manaValue: mv, name: "Boss", oracleText: "", typeLine: "Legendary Creature — Beast", power: "1", toughness: "1" })] }) as Partial<LegacyOptions>;
    const study = deckOf(at("Stinging Study", 1), undefined, "Swamp"), r = runs(play(study, boss(4)).ev, "Stinging Study#1");
    expect(r.length).toBeGreaterThan(50);
    expect(r.every((x) => x.draws === 4 && x.life >= 10)).toBe(true);
    expect(runs(play(study, boss(2)).ev, "Stinging Study#1")).toEqual([]);
    expect(runs(play(study).ev, "Stinging Study#1")).toEqual([]);
  });
  test("Traverse the Outlands finds as many basics as the greatest power, or is held", () => {
    const outlands = at("Traverse the Outlands", 2), lands = (power: string): number[] => { const { ev } = play(deckOf(outlands, at("Colossal Dreadmaw", 2, { power }))); const at0 = ev.flatMap((e, i) => (e.kind === "step" && e.clause === "Traverse the Outlands#1" && ev[i - 1]?.clause !== e.clause ? [i] : [])); return at0.map((i) => { let n = 0; for (let k = i; k < ev.length && ev[k]!.trial === ev[i]!.trial && ev[k]!.kind !== "resolve-end"; k++) if (ev[k]!.kind === "emit" && ev[k]!.card === "Forest") n++; return n; }); };
    expect(lands("2")).toEqual([]);
    const four = lands("4");
    expect(four.length).toBeGreaterThan(40);
    expect(Math.max(...four)).toBeGreaterThanOrEqual(4);
  });
});

describe("what the count leaves out", () => {
  const ids = (ev: Trace[], id: string): number[] => runs(ev, id).map((x) => x.draws);
  test("a creature with protection is no target to draw by (Soul's Majesty), and counts for a spell that targets nothing", () => {
    const beside = (spell: string): number[] => ids(play(deckOf(at(spell, 2), at("Chameleon Colossus", 2))).ev, `${spell}#1`);
    expect(beside("Soul's Majesty")).toEqual([]);
    const all = beside("Rishkar's Expertise");
    expect(all.length).toBeGreaterThan(50);
    expect(all.every((n) => n === 4)).toBe(true);
  });
  test("a permanent that would be gone by its own words is no mana value to draw by (One with the Machine)", () => {
    // Synthetic: Ball Lightning and Hill Giant as artifacts, of mana value four.
    const beside = (n: string): number[] => ids(play(deckOf(at("One with the Machine", 1), () => real(n, { typeLine: "Artifact Creature — Elemental", manaCost: "{2}", manaValue: 4 }))).ev, "One with the Machine#1");
    expect(beside("Ball Lightning")).toEqual([]);
    const stays = beside("Hill Giant");
    expect(stays.length).toBeGreaterThan(50);
    expect(stays.every((n) => n === 4)).toBe(true);
  });
  test("the dearest of two commanders is the one Stinging Study asks for", () => {
    const boss = (mv: number, name: string): DeckCard => real("Garruk, Primal Hunter", { manaCost: `{${mv}}`, manaValue: mv, name, oracleText: "", typeLine: "Legendary Creature — Beast", power: "1", toughness: "1" });
    const study = (...mvs: number[]): number[] => ids(play(deckOf(at("Stinging Study", 1), undefined, "Swamp"), { alsoPrice: mvs.map((mv, i) => boss(mv, `Boss ${i}`)) } as Partial<LegacyOptions>).ev, "Stinging Study#1");
    for (const two of [study(2, 4), study(4, 2)]) { expect(two.length).toBeGreaterThan(50); expect(two.every((n) => n === 4)).toBe(true); }
    expect(study(2, 2)).toEqual([]);
  });
  test("a -1/-1 counter our own clause put is off the power", () => {
    // Synthetic: a 5/5 whose own trigger puts one counter on it as it enters. No card of the corpus with such a counter has a clause that runs.
    const pet = (kind: string) => (): DeckCard => {
      const d = real("Hill Giant", { name: "Pet", manaCost: "{1}", manaValue: 1, power: "5", toughness: "5", oracleText: `When this creature enters, put a ${kind} counter on it.` }), subject = { control: "you", token: null };
      Object.assign(d.tags!, { units: [{ clause: 1, read: { complete: true, unread: [] }, kind: "triggered", trigger: { events: ["enters"], self: true, actor: "you" }, steps: [{ op: "add-counter", object: "self", amount: { fixed: 1 }, abilities: [0] }] }],
        abilities: [{ clause: 1, repeats: "per-cycle", count: { floor: 1, ceiling: 1 }, amount: "1", kind: "triggered", trigger: { verbs: ["enters"], subject }, effect: { kind: "" }, emits: [{ verb: "counter-added", subject: { ...subject, self: true, counter: kind } }] }] });
      return d;
    };
    const beside = (kind: string): number[] => ids(play(deckOf(at("Rishkar's Expertise", 1), pet(kind))).ev, "Rishkar's Expertise#1");
    const less = beside("-1/-1"), same = beside("stun");
    expect([less.length > 50, same.length > 50]).toEqual([true, true]);
    expect([less.every((n) => n === 4), same.every((n) => n === 5)]).toEqual([true, true]);
  });
});

describe("a draw that waits is no plan of the turn", () => {
  test("a trigger that asks for mana gets what a waiting draw would have cost (Mentor of the Meek)", () => {
    // Of the payments made: how many there were, and how many with the spell still in the turn's plan.
    const paid = (spell: (i: number) => DeckCard, name: string, body: DeckCard[] = []): { made: number; planned: number } => {
      const made = play([...times(8, at("Mentor of the Meek", 1)), ...times(12, at("Llanowar Elves", 1)), ...times(12, spell), ...body, ...times(22, () => land("Forest"))]).ev.filter((e) => e.kind === "pay" && e.event === 1);
      return { made: made.length, planned: made.filter((e) => e.card.includes(name)).length };
    };
    // The Elves come before the plain spells, when the turn's plan asks what it will cast.
    const waits = paid(at("Rishkar's Expertise", 3), "Rishkar's Expertise"), draws = paid(at("Rishkar's Expertise", 3), "Rishkar's Expertise", times(6, at("Craw Wurm", 1))), casts = paid(blank(3), "Blank 3");
    expect(waits.made).toBeGreaterThan(40);
    expect(waits.planned).toBe(0);
    expect(draws.planned).toBeGreaterThan(5);
    expect(casts.planned).toBeGreaterThan(5);
    expect(casts.made).toBeLessThan(waits.made);
  });
  test("nor does it save a hand from a wheel, until it draws enough (Windfall)", () => {
    const wheels = JSON.parse(readFileSync(new URL("./__fixtures__/x-paid-cards.json", import.meta.url), "utf8")) as Record<string, DeckCard>;
    const windfall = (): DeckCard => { const d = structuredClone(wheels["Windfall"]!); d.card = { ...d.card, manaCost: "{1}", manaValue: 1 } as never; return d; };
    const thrown = (power: string): number => {
      let n = 0;
      const lands = new Map<number, number>(), big = new Set<number>();
      countCheck.seen = (w) => { if (w.thrown.includes("Rishkar's Expertise") && !w.thrown.includes("Forest") && (lands.get(w.trial) ?? 0) >= 4 && big.has(w.trial)) n++; };
      play([...times(10, windfall), ...times(10, at("Rishkar's Expertise", 3)), ...times(10, at("Colossal Dreadmaw", 1, { power })), ...times(24, () => land("Forest")), ...times(6, dear)], { clauseTrace: (e) => { if (e.kind === "emit" && e.event === EV_ENTERS) { if (e.card === "Forest") lands.set(e.trial, (lands.get(e.trial) ?? 0) + 1); if (e.card === "Colossal Dreadmaw") big.add(e.trial); } } });
      countCheck.seen = null;
      return n;
    };
    expect(thrown("2")).toBeGreaterThan(5);
    expect(thrown("5")).toBe(0);
  });
  test("Traverse the Outlands waits while the library holds fewer than three of the lands it finds", () => {
    const cast = (basics: number): number => play([...times(8, at("Traverse the Outlands", 2)), ...times(12, at("Colossal Dreadmaw", 2)), ...times(basics, () => land("Forest")), ...times(28 - basics, grove), ...times(12, dear)]).ev.filter((e) => e.kind === "emit" && e.event === EV_CAST && e.card === "Traverse the Outlands").length;
    expect([0, 1, 2].map(cast)).toEqual([0, 0, 0]);
    expect(cast(28)).toBeGreaterThan(50);
  });
});

describe("a card held for its number, in the do-nothing series", () => {
  interface Series { doNothing: { nothingPayable: number[]; onlyHeldPayable: number[]; residual: number[]; residualCommander: number[] }; doNothingOther: { cards: string[] }[]; doNothingGames: number[][]; doNothingPayable: number[][]; landsInHandGames: { castable: number[][]; activations: number[][] } }
  test.each([0, "held"] as const)("the turns that play nothing add up, it is a card that could be paid, and none is named (hold-up %s)", (holdUp) => {
    const r = play(deckOf(at("Rishkar's Expertise", 1)), { holdUp, doNothing: "perGame", landsInHand: "perGame" } as Partial<LegacyOptions>).r as unknown as Series;
    let kept = 0;
    r.doNothingGames.forEach((row, k) => {
      expect(r.doNothing.nothingPayable[k]! + r.doNothing.onlyHeldPayable[k]! + r.doNothing.residual[k]!).toBe(60);
      row.forEach((code, t) => { const n = r.landsInHandGames.castable[k]![t]!; expect(code).toBe(n > 0 ? 3 : 1); expect(r.doNothingPayable[k]![t]).toBe(n > 0 ? 1 : 0); if (n > 0) kept++; });
    });
    expect(kept).toBeGreaterThan(100);
    expect(r.doNothing.residualCommander).toEqual(Array(8).fill(0));
    expect(r.doNothingOther).toEqual([]);
  });
});

describe("the arm that holds an answer up", () => {
  test("an instant draw waits for the end step before our turn, by the same three, and the answer stays payable", () => {
    const deck = (power: string): DeckCard[] => [...times(6, () => real("Return of the Wildspeaker", { manaCost: "{3}", manaValue: 3 })), ...times(8, () => real("Counterspell", { manaCost: "{2}", manaValue: 2 })), ...times(10, at("Colossal Dreadmaw", 1, { power })), ...times(26, () => land("Forest")), ...times(10, dear)];
    /** The draws, by whether the main phase of the turn had ended. */
    const drew = (holdUp: 0 | "held", power = "5"): { main: number; end: number } => {
      const seen: { id: string; end: boolean }[] = [];
      let ended = "";
      play(deck(power), { holdUp, answers: new Set(["Counterspell"]), holdTrace: (g) => { ended = `${g.trial}.${g.turn}`; }, clauseTrace: (e) => { if (e.kind === "step" && e.clause === "Return of the Wildspeaker#1") seen.push({ id: `${e.trial}.${e.turn}`, end: ended === `${e.trial}.${e.turn}` }); } });
      return { main: seen.filter((x) => !x.end).length, end: seen.filter((x) => x.end).length };
    };
    const greedy = drew(0), held = drew("held");
    expect(greedy.end).toBe(0);
    expect(greedy.main).toBeGreaterThan(40);
    expect(held.end).toBeGreaterThan(20);
    expect(held.main).toBeLessThan(greedy.main);
    expect(drew("held", "2")).toEqual({ main: 0, end: 0 });
  });
});
