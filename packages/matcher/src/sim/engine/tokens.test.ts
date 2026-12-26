/** ARTIFACT TOKENS (#1993; owner rulings 2026-12-26; the option `tokens`). Real rows from Mongo at DERIVE 647 (`__fixtures__/token-cards.json`), some with another cost so that a small deck casts them. The engine's checks are on in every game. */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import type { DeckCard } from "../../types.js";
import { canonicalDeck, legacyCallOf, pairArmOptions, simulatePair } from "../entry.js";
import { unrunnable } from "./clause-exec.js";
import { planCard } from "./clause-plan.js";
import { countCheck } from "./counts.js";
import { EV_CAST, EV_CREATE_TOKEN, EV_DIES, EV_DRAW, EV_ENTERS, EV_GAIN_LIFE, EV_LEAVES, EV_SACRIFICE } from "./events.js";
import { NOTHING_DIES, TOKENS_ONLY } from "./half-card.js";
import { boardCheck, extraCheck, simulateLegacy, zoneCheck, type LegacyOptions } from "./legacy.js";
import { readCard } from "./more-triggers.js";
import { withTokens } from "./tokens.js";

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

beforeAll(() => { countCheck.on = true; extraCheck.on = true; boardCheck.on = true; zoneCheck.on = true; });
afterAll(() => { countCheck.on = false; extraCheck.on = false; boardCheck.on = false; zoneCheck.on = false; });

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
    expect(play(deck())).toEqual(play(deck(), { tokens: false }));
  });
});
