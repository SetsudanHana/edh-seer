/** ARTIFACT TOKENS (#1993; owner rulings 2026-12-26; the option `tokens`). Real rows from Mongo at DERIVE 647 (`__fixtures__/token-cards.json`), some with another cost so that a small deck casts them. The engine's checks are on in every game. */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import type { DeckCard } from "../../types.js";
import { canonicalDeck, legacyCallOf, pairArmOptions, sharedCheck, simulatePair } from "../entry.js";
import { unrunnable } from "./clause-exec.js";
import { planCard } from "./clause-plan.js";
import { countCheck } from "./counts.js";
import { EV_CAST, EV_CREATE_TOKEN, EV_DIES, EV_DRAW, EV_ENTERS, EV_GAIN_LIFE, EV_LEAVES, EV_SACRIFICE } from "./events.js";
import { NOTHING_DIES, TOKENS_ONLY } from "./half-card.js";
import { boardCheck, extraCheck, simulateLegacy, tokenCheck, zoneCheck, type LegacyOptions } from "./legacy.js";
import { heldUpCheck } from "./legacy-support.js";
import { readCard } from "./more-triggers.js";
import { payableExactly, withTokens, type ExactSource } from "./tokens.js";

vi.setConfig({ testTimeout: 60_000 });
const rows = (f: string): Record<string, unknown> => JSON.parse(readFileSync(new URL(`./__fixtures__/${f}.json`, import.meta.url), "utf8")) as Record<string, unknown>;
const fx = { ...rows("clause-sacrifice-class-cards"), ...rows("token-cards") };
const real = (n: string, over: Record<string, unknown> = {}): DeckCard => { const d = structuredClone(fx[n]) as DeckCard; d.card = { ...d.card, ...over } as never; return d; };
const cheap = (n: string, mv = 1): DeckCard => real(n, { manaCost: `{${mv}}`, manaValue: mv });
const times = (n: number, f: (i: number) => DeckCard): DeckCard[] => Array.from({ length: n }, (_, i) => f(i));
const land = (name: string, color: string): DeckCard => ({ card: { name, typeLine: `Basic Land — ${name}`, oracleText: `({T}: Add {${color}}.)`, keywords: [], colors: [], colorIdentity: [color], producedMana: [color], manaValue: 0, manaCost: "", layout: "normal" }, tags: null }) as unknown as DeckCard;
const mountains = (n: number): DeckCard[] => times(n, () => land("Mountain", "R"));
const spell = (mv: number, name = `Spell ${mv}`, typeLine = "Creature — Bear", manaCost = `{${mv}}`): DeckCard => ({ card: { name, typeLine, oracleText: "", keywords: [], colors: [], colorIdentity: [], manaValue: mv, manaCost, power: "1", toughness: "1", layout: "normal" }, tags: null }) as unknown as DeckCard;

type Trace = Parameters<NonNullable<LegacyOptions["clauseTrace"]>>[0];
const play = (deck: DeckCard[], extra: Partial<LegacyOptions> = {}): Trace[] => {
  const ev: Trace[] = [];
  simulateLegacy(deck, { answers: new Set<string>(), protection: new Set<string>(), trials: 60, turns: 8, seed: 5, holdUp: 0, mulligan: false, memoCheck: true, reportUnhandled: true, tokens: true, clauseTrace: (e) => ev.push(e), ...extra });
  return ev;
};
const of = (ev: Trace[], event: number, card?: string): Trace[] => ev.filter((e) => e.kind === "emit" && e.event === event && (card === undefined || e.card === card));
const plan = (dc: DeckCard, beside: DeckCard[] = []): ReturnType<typeof planCard> => planCard(withTokens([dc, ...beside].map(readCard))[0]!, false, undefined, NOTHING_DIES);

beforeAll(() => { countCheck.on = true; extraCheck.on = true; boardCheck.on = true; zoneCheck.on = true; heldUpCheck.on = true; tokenCheck.on = true; });
afterAll(() => { countCheck.on = false; extraCheck.on = false; boardCheck.on = false; zoneCheck.on = false; heldUpCheck.on = false; tokenCheck.on = false; });

describe("a create step of the table runs", () => {
  const dragons = (): DeckCard[] => [...times(8, () => cheap("Rapacious Dragon", 2)), ...times(20, (i) => spell(9, `Dear ${i}`)), ...mountains(22)];
  test("Rapacious Dragon enters: two Treasures, each made and each entering, and none without the option", () => {
    const ev = play(dragons()), entered = of(ev, EV_ENTERS, "Rapacious Dragon").length;
    expect(entered).toBeGreaterThan(40);
    expect([of(ev, EV_CREATE_TOKEN, "Treasure Token").length, of(ev, EV_ENTERS, "Treasure Token").length]).toEqual([2 * entered, 2 * entered]);
    const off = play(dragons(), { tokens: false });
    expect(of(off, EV_ENTERS, "Rapacious Dragon").length).toBeGreaterThan(40);
    expect([of(off, EV_CREATE_TOKEN).length, of(off, EV_ENTERS, "Treasure Token").length]).toEqual([0, 0]);
  });
  test("Big Score: a card is discarded for it, two are drawn and two Treasures made; without the option it does nothing", () => {
    const deck = (): DeckCard[] => [...times(12, () => cheap("Big Score")), ...times(16, (i) => spell(9, `Dear ${i}`)), ...mountains(22)];
    const ev = play(deck()), casts = of(ev, EV_CAST, "Big Score");
    expect(casts.length).toBeGreaterThan(40);
    expect(of(ev, EV_CREATE_TOKEN, "Treasure Token")).toHaveLength(2 * casts.length);
    // The bit of a `discard` trace event that says the card paid for a spell.
    expect(ev.filter((e) => e.kind === "discard" && (e.event & 8) !== 0)).toHaveLength(casts.length);
    for (const c of casts) { const after = ev.slice(ev.indexOf(c) + 1), end = after.findIndex((e) => e.kind === "step" && e.card === "create"); expect(after.slice(0, end).filter((e) => e.kind === "emit" && e.event === EV_DRAW)).toHaveLength(2); }
    expect(of(play(deck(), { tokens: false }), EV_CAST, "Big Score")).toHaveLength(0);
  });
  test.each<[string, number, string, unknown]>([
    ["Deadly Dispute", 2, "treasure", { fixed: 1 }], ["Tireless Tracker", 1, "clue", { fixed: 1 }], ["Prosperous Innkeeper", 1, "treasure", { fixed: 1 }], ["Gluttonous Guest", 1, "blood", { fixed: 1 }], ["Killer Service", 1, "food", { count: "opponents" }],
  ])("%s #%i makes %s", (name, clause, kind, amount) => {
    const s = plan(real(name)).run.find((d) => d.clause === clause)?.steps.find((x) => x.op === "create");
    expect([s?.token, s?.amount]).toEqual([kind, amount]);
    expect(planCard(readCard(real(name)), false, undefined, NOTHING_DIES).run.some((d) => d.clause === clause)).toBe(false);
  });
  test("one Food for each opponent (Killer Service)", () => {
    const ev = play([...times(8, () => cheap("Killer Service")), ...times(20, (i) => spell(9, `Dear ${i}`)), ...mountains(22)]);
    expect(of(ev, EV_CREATE_TOKEN, "Food Token").length).toBe(3 * of(ev, EV_ENTERS, "Killer Service").length);
  });
  test("X Treasures and a creature token are refused by name", () => {
    // Treasure Vault's X is its ability's own cost; a spell's would be refused at the step.
    const vault = plan(real("Treasure Vault")), score = plan(real("Big Score")).run.find((d) => d.steps.some((x) => x.op === "create"))!;
    expect([vault.run.length, vault.reasons.get(2)]).toEqual([0, "action: pay mana {X}"]);
    expect(unrunnable({ ...score, x: 1, steps: [{ op: "create", token: "treasure", amount: { x: true } }] })).toBe("amount: create");
    expect([...plan(real("Hornet Queen")).reasons.values()]).toContain("action: create (E7a)");
  });
});

describe("what hears them", () => {
  const deck = (listener: string): DeckCard[] => [...times(8, () => cheap("Rapacious Dragon", 2)), ...times(8, () => cheap(listener)), ...times(12, (i) => spell(9, `Dear ${i}`)), ...mountains(22)];
  /** The events a listener of the battlefield met: per game, those after it entered (it hears its own entry where it is what it asks for). */
  const heard = (ev: Trace[], id: string, event: number): number => ev.filter((e) => e.kind === "fire" && e.clause === id && e.event === event && e.card === "Treasure Token").length;
  test("an artifact that enters: Fateful Discovery draws one card for each", () => {
    const ev = play(deck("Fateful Discovery"));
    let want = 0;
    for (let t = 0; t < 60; t++) { let out = 0; for (const e of ev) if (e.trial === t && e.kind === "emit" && e.event === EV_ENTERS) { if (e.card === "Fateful Discovery") out++; else if (e.card === "Treasure Token") want += out; } }
    expect(want).toBeGreaterThan(20);
    expect(heard(ev, "Fateful Discovery#1", EV_ENTERS)).toBe(want);
  });
  test("one or more tokens: Marneus Calgar draws once for two made together, and is no draw in a deck that makes none", () => {
    const ev = play(deck("Marneus Calgar")), fires = heard(ev, "Marneus Calgar#2", EV_ENTERS);
    let want = 0;
    for (let t = 0; t < 60; t++) { let out = 0; for (const e of ev) if (e.trial === t) { if (e.kind === "emit" && e.event === EV_ENTERS && e.card === "Marneus Calgar") out++; else if (e.kind === "step" && e.card === "create") want += out; } }
    expect(want).toBeGreaterThan(20);
    expect(fires).toBe(want);
    expect(plan(real("Marneus Calgar")).reasons.get(2)).toBe(TOKENS_ONLY);
    expect(plan(real("Marneus Calgar"), [real("Rapacious Dragon")]).run.map((d) => d.clause)).toEqual([2]);
    // A Blood is asked for and the deck makes Treasure.
    expect(plan(real("Gluttonous Guest")).run.map((d) => d.clause)).toEqual([1, 2]);
  });
});

describe("a token leaves", () => {
  test("Perilous Research with a Treasure out: the token is sacrificed, never a card; it sends its events and is in no graveyard", () => {
    const ev = play([...times(8, () => cheap("Rapacious Dragon", 2)), ...times(8, () => cheap("Perilous Research")), ...times(4, () => cheap("Scrapheap")), ...times(8, (i) => spell(9, `Dear ${i}`)), ...mountains(24)]);
    const gone = of(ev, EV_SACRIFICE, "Treasure Token");
    expect(gone.length).toBeGreaterThan(10);
    for (const g of gone) {
      const at = ev.indexOf(g), next = ev.slice(at).filter((e) => e.kind === "emit").slice(0, 3);
      expect(next.map((e) => [e.event, e.card])).toEqual([[EV_SACRIFICE, "Treasure Token"], [EV_LEAVES, "Treasure Token"], [EV_DIES, "Treasure Token"]]);
      expect(new Set(next.map((e) => e.gy)).size).toBe(1);
    }
    let have = 0, t = -1;
    for (const e of ev) {
      if (e.trial !== t) { t = e.trial; have = 0; }
      if (e.kind !== "emit") continue;
      if (e.event === EV_CREATE_TOKEN) have++;
      else if (e.event === EV_SACRIFICE && e.card === "Treasure Token") have--;
      else if (e.event === EV_SACRIFICE) expect(have).toBe(0);
      expect(have).toBeGreaterThanOrEqual(0);
    }
    // "Whenever an artifact or enchantment is put into your graveyard from the battlefield, you gain 1 life" (Scrapheap) meets it (CR 111.7).
    expect(ev.some((e) => e.kind === "fire" && e.clause === "Scrapheap#1" && e.card === "Treasure Token")).toBe(true);
    expect(of(ev, EV_GAIN_LIFE).length).toBeGreaterThan(0);
  });
});

describe("the option", () => {
  const lib = (): DeckCard[] => [...times(8, () => cheap("Rapacious Dragon", 2)), ...times(20, (i) => spell(9, `Dear ${i}`)), ...mountains(22)];
  test("reaches both arms from the entry, and is off by default", () => {
    const opts = { trials: 5, turns: 5, answers: new Set<string>(), protection: new Set<string>() };
    const at = (o: object): LegacyOptions => legacyCallOf([], lib(), pairArmOptions({ ...opts, ...o } as never, 0)).options;
    expect([at({}).tokens, at({ tokens: true }).tokens]).toEqual([undefined, true]);
    expect(() => simulatePair([], lib(), { ...opts, tokens: true })).not.toThrow();
  });
  test("a deck that makes no token plays the same games with it on and off", () => {
    const deck = (): DeckCard[] => [...times(8, () => cheap("Fateful Discovery")), ...times(4, () => cheap("Scrapheap")), ...times(4, () => real("Marneus Calgar")), ...times(12, (i) => spell(2 + (i % 4), `Bear ${i}`)), ...mountains(22)];
    expect(canonicalDeck([], deck()).library).toHaveLength(50);
    // The same games, and as many boards built and looked at.
    const work = (tokens: boolean): [Trace[], number] => { const was = boardCheck.checked, ev = play(deck(), { tokens }); return [ev, boardCheck.checked - was]; };
    expect(work(true)).toEqual(work(false));
  });
});

describe("Treasure pays for a spell (owner ruling 2026-12-26)", () => {
  interface Turn { trial: number; turn: number; lands: number; casts: string[]; spent: number; made: number; have: number; held: string[]; under: boolean }
  /** Each turn as it was played: the lands out, what was cast, the Treasures made and sacrificed, and those left. */
  const turnsOf = (deck: DeckCard[], extra: Partial<LegacyOptions> = {}): Turn[] => {
    const at = new Map<string, Turn>(), get = (trial: number, turn: number): Turn => { const k = `${trial}|${turn}`; let x = at.get(k); if (x === undefined) at.set(k, (x = { trial, turn, lands: 0, casts: [], spent: 0, made: 0, have: 0, held: [], under: false })); return x; };
    const ev = play(deck, { observe: (g) => { get(g.trial, g.turn).lands = g.landsOnBoard; }, ...(extra.holdUp === "held" ? { holdTrace: (g) => { const x = get(g.trial, g.turn); x.held = [...g.heldInstants]; x.under = g.under; } } : {}), ...extra });
    for (const e of ev) if (e.kind === "emit") { const x = get(e.trial, e.turn); if (e.event === EV_CAST) x.casts.push(e.card); else if (e.card === "Treasure Token") { if (e.event === EV_CREATE_TOKEN) x.made++; else if (e.event === EV_SACRIFICE) x.spent++; } }
    const all = [...at.values()].sort((a, b) => a.trial - b.trial || a.turn - b.turn);
    let have = 0;
    for (const [i, x] of all.entries()) { if (i === 0 || all[i - 1]!.trial !== x.trial) have = 0; have += x.made - x.spent; expect(have).toBeGreaterThanOrEqual(0); x.have = have; }
    return all;
  };
  const deckWith = (mv: number, maker = () => cheap("Rapacious Dragon", 2)): { deck: DeckCard[]; mana: (t: Turn) => number } => {
    const deck = [...times(8, maker), ...times(14, (i) => spell(mv, `Big ${i}`)), ...mountains(28)], cost = new Map(deck.map((d) => [d.card.name, d.card.manaValue as number]));
    return { deck, mana: (t) => t.casts.reduce((n, c) => n + cost.get(c)!, 0) };
  };
  test("an eight-drop on six lands is cast and both Treasures are gone; every turn spends what its lands do not pay, and no more", () => {
    const { deck, mana } = deckWith(8), ts = turnsOf(deck, { turns: 9 });
    const six = ts.filter((x) => x.lands === 6 && x.casts.some((c) => c.startsWith("Big")));
    expect(six.length).toBeGreaterThan(5);
    for (const x of six) expect([x.spent, x.casts.length]).toEqual([2, 1]);
    for (const x of ts) expect(x.spent).toBe(Math.max(0, mana(x) - x.lands));
  });
  test("with a six-drop none is gone", () => {
    const { deck, mana } = deckWith(6), ts = turnsOf(deck, { turns: 9 });
    const six = ts.filter((x) => x.lands >= 6 && x.casts.length === 1 && x.casts[0]!.startsWith("Big") && x.have > 0);
    expect(six.length).toBeGreaterThan(5);
    for (const x of six) expect(x.spent).toBe(0);
    for (const x of ts) expect(x.spent).toBe(Math.max(0, mana(x) - x.lands));
  });
  test("a card one Treasure short is cast with one of two; one that lacks a colour is cast with one", () => {
    const deck = [...times(8, () => cheap("Rapacious Dragon", 2)), ...times(14, (i) => spell(4, `Blue ${i}`, "Creature — Bear", "{3}{U}")), ...mountains(28)];
    const blue = turnsOf(deck).filter((x) => x.casts.some((c) => c.startsWith("Blue")));
    expect(blue.length).toBeGreaterThan(20);
    for (const x of blue) expect(x.spent).toBeGreaterThanOrEqual(x.casts.filter((c) => c.startsWith("Blue")).length);
    expect(blue.some((x) => x.lands >= 4 && x.casts.length === 1 && x.spent === 1 && x.have > 0)).toBe(true);
  });
  test("a Treasure made in the turn pays later in it: Big Score, then an eight-drop with the two it made", () => {
    const { deck, mana } = deckWith(8, () => cheap("Big Score")), ts = turnsOf(deck, { turns: 9 });
    for (const x of ts) expect(x.spent).toBe(Math.max(0, mana(x) - x.lands));
    // None was there as the turn began.
    const same = ts.filter((x) => x.casts.includes("Big Score") && x.casts.some((c) => c.startsWith("Big ") && c !== "Big Score") && x.have + x.spent === x.made && x.spent > 0);
    expect(same.length).toBeGreaterThan(3);
  });
  test("one made by the plain step casts a card of the same turn (Prosperous Innkeeper's own entry)", () => {
    const deck = [...times(12, () => cheap("Prosperous Innkeeper", 2)), ...times(12, (i) => spell(1, `One ${i}`)), ...mountains(26)], ts = turnsOf(deck, { turns: 4 });
    // Two lands: the Innkeeper takes both, and its Treasure the card of one mana.
    expect(ts.filter((x) => x.lands === 2 && x.casts.length === 2 && x.casts[0] === "Prosperous Innkeeper" && x.spent === 1).length).toBeGreaterThan(3);
  });
  test("a held Counterspell is kept up with Treasures, and they are not spent under it", () => {
    const deck = [...times(8, () => cheap("Rapacious Dragon", 2)), ...times(8, () => real("Counterspell")), ...times(12, (i) => spell(3 + (i % 3), `Bear ${i}`)), ...mountains(22)];
    const ts = turnsOf(deck, { holdUp: "held", answers: new Set(["Counterspell"]), heldManaUp: "perGame" });
    // Mountains make no blue: only two Treasures pay for it, so with it kept up two are left.
    const up = ts.filter((x) => x.held.includes("Counterspell") && !x.under && x.have > 0);
    expect(up.length).toBeGreaterThan(20);
    for (const x of up) expect(x.have).toBeGreaterThanOrEqual(2);
    expect(up.some((x) => x.casts.length > 0)).toBe(true);
    const r = simulateLegacy(deck, { answers: new Set(["Counterspell"]), protection: new Set(), trials: 60, turns: 8, seed: 5, holdUp: "held", mulligan: false, tokens: true, heldManaUp: "histogram" });
    expect(r.heldManaUp!.answer.reduce((a, b) => a + b, 0)).toBeGreaterThan(20);
    expect(simulateLegacy(deck, { answers: new Set(["Counterspell"]), protection: new Set(), trials: 60, turns: 8, seed: 5, holdUp: "held", mulligan: false, heldManaUp: "histogram" }).heldManaUp!.answer.every((n) => n === 0)).toBe(true);
  });
  test("the pair's arms may share their games", () => {
    sharedCheck.on = true;
    try { expect(() => simulatePair([], deckWith(8).deck, { trials: 40, turns: 8, answers: new Set(), protection: new Set(), tokens: true })).not.toThrow(); } finally { sharedCheck.on = false; }
  });
  test("the check of its own: how few would do", () => {
    const one = (colors: number, mana = 1, hold = true): ExactSource => ({ mana, colors, pay: true, hold });
    expect(payableExactly([one(1), one(2)], [1, "any"], [])).toBe(true);
    expect(payableExactly([one(1), one(1)], [2, "any"], [])).toBe(false);
    // A source that pays is not kept too, and one of two units goes one way.
    expect(payableExactly([one(1), one(3)], [1], [[2]])).toBe(true);
    expect(payableExactly([one(1), one(3)], [2], [[2]])).toBe(false);
    expect(payableExactly([one(1, 2)], ["any"], [["any"]])).toBe(false);
    expect(payableExactly([one(1, 1, false), one(1)], ["any"], [["any"]])).toBe(true);
  });
  test("every spending was asked again with one less", () => { expect(tokenCheck.checked).toBeGreaterThan(100); expect(tokenCheck.idle).toBe(0); });
});
