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
import { TOKEN_KEPT, MANA_KINDS, payableExactly, withTokens, type ExactSource } from "./tokens.js";

vi.setConfig({ testTimeout: 60_000 });
const rows = (f: string): Record<string, unknown> => JSON.parse(readFileSync(new URL(`./__fixtures__/${f}.json`, import.meta.url), "utf8")) as Record<string, unknown>;
const fx = { ...rows("clause-run-cards"), ...rows("counted-cards"), ...rows("wheel-cards"), ...rows("extra-cost-cards"), ...rows("trigger-pay-cards"), ...rows("clause-sacrifice-class-cards"), ...rows("token-cards") };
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
  test("X Treasures of an ability are refused by name; a spell's X is the one it is cast for", () => {
    // Treasure Vault's X is its ability's own cost.
    const vault = plan(real("Treasure Vault")), score = plan(real("Big Score")).run.find((d) => d.steps.some((x) => x.op === "create"))!;
    expect([vault.run.length, vault.reasons.get(2)]).toEqual([0, "action: pay mana {X}"]);
    const x = { ...score, steps: [{ op: "create" as const, token: "treasure" as const, amount: { x: true as const } }] };
    expect([unrunnable(x), unrunnable({ ...x, x: 1 })]).toEqual(["amount: create", undefined]);
  });
});

describe("what the clauses make that is not ours to use", () => {
  test("a token that enters tapped, and one an opponent makes, are refused by name", () => {
    const dog = plan(real("Long-Bodied Grey Dog")), rogue = plan(real("Generous Plunderer"));
    expect([dog.run.length, [...dog.reasons.values()]]).toEqual([0, ["later: entry-state"]]);
    expect([rogue.run.length, rogue.reasons.get(3), rogue.reasons.get(2)]).toEqual([0, "link: if-did", "whole-card: link: if-did"]);
    // Each made as plain a sentence as can be, with only the word that refuses it left.
    const only = (dc: DeckCard, clause: number): DeckCard => { const c = structuredClone(dc); c.tags!.units = (c.tags!.units as never as { clause: number; trigger?: object; steps: { op: string; abilities: number[] }[]; read: object }[]).filter((u) => u.clause === clause).map((u) => ({ ...u, trigger: { events: ["enters"], self: true, actor: "you" }, steps: [{ op: "create", amount: { fixed: 1 }, abilities: u.steps[0]!.abilities }], read: { complete: true, unread: [] } })) as never; return c; };
    const token = (dc: DeckCard): unknown => (withTokens([dc])[0]!.tags!.units as never as { steps: { token?: string }[] }[])[0]!.steps[0]!.token;
    const theirs = only(real("Generous Plunderer"), 3);
    for (const a of theirs.tags!.abilities) for (const e of a.emits ?? []) delete e.subject.tapped;
    expect([token(only(real("Rapacious Dragon"), 2)), token(only(real("Long-Bodied Grey Dog"), 3)), token(only(real("Generous Plunderer"), 3)), token(theirs)]).toEqual(["treasure", undefined, undefined, undefined]);
  });
  test("each kind made whose ability is not played is in the not-run list, once; a Treasure is not, and nothing is without the option", () => {
    const deck = [cheap("Rapacious Dragon"), cheap("Killer Service"), cheap("Killer Service"), cheap("Tireless Tracker"), cheap("Gluttonous Guest"), ...mountains(20)];
    const idle = (tokens: boolean): (string | number)[][] => simulateLegacy(deck, { answers: new Set(), protection: new Set(), trials: 1, turns: 1, seed: 5, holdUp: 0, mulligan: false, tokens, reportUnhandled: true }).unhandled!.filter((u) => u.card.endsWith(" Token")).map((u) => [u.card, u.reason]).sort();
    expect(idle(true)).toEqual([["Food Token", TOKEN_KEPT]]);
    expect(idle(false)).toEqual([]);
  });
  test("a Clue, a Food and a Blood pay for nothing, and what cracks them is paid beside the spells", () => {
    expect([...MANA_KINDS]).toEqual(["treasure", "gold"]);
    const deck = [...times(6, () => cheap("Tireless Tracker")), ...times(6, () => cheap("Killer Service")), ...times(6, () => cheap("Gluttonous Guest")), ...times(12, (i) => spell(2 + (i % 5), `Bear ${i}`)), ...mountains(20)], cost = new Map(deck.map((d) => [d.card.name, d.card.manaValue as number]));
    const lands = new Map<string, number>(), paid = new Map<string, number>(), ev = play(deck, { observe: (g) => lands.set(`${g.trial}|${g.turn}`, g.landsOnBoard) });
    for (const e of of(ev, EV_CAST)) { const k = `${e.trial}|${e.turn}`; paid.set(k, (paid.get(k) ?? 0) + cost.get(e.card)!); }
    expect(of(ev, EV_CREATE_TOKEN).length).toBeGreaterThan(100);
    for (const [k, n] of paid) expect(n).toBeLessThanOrEqual(lands.get(k)!);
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
    for (let t = 0; t < 60; t++) { let out = 0; for (const e of ev) if (e.trial === t) { if (e.kind === "emit" && e.event === EV_ENTERS && e.card === "Marneus Calgar") out++; else if (e.kind === "step" && e.card === "create" && e.clause?.startsWith("Rapacious Dragon") === true) want += out; } }
    expect(want).toBeGreaterThan(20);
    expect(fires).toBe(want);
    // His own third ability makes creature tokens: without it nothing here does.
    const idle = real("Marneus Calgar");
    idle.tags!.units = (idle.tags!.units as never as { clause: number }[]).filter((u) => u.clause !== 3) as never;
    expect(plan(idle).reasons.get(2)).toBe(TOKENS_ONLY);
    expect(plan(idle, [real("Rapacious Dragon")]).run.map((d) => d.clause)).toEqual([2]);
    expect(plan(real("Gluttonous Guest")).run.map((d) => d.clause)).toEqual([1, 2]);
    // Asked for a creature token, it hears no Treasure.
    const born = structuredClone(idle);
    for (const u of born.tags!.units as never as { header?: { subject: object } }[]) if (u.header !== undefined) u.header.subject = { ...u.header.subject, type: "creature" };
    expect(plan(born, [real("Rapacious Dragon")]).reasons.get(2)).toBe(TOKENS_ONLY);
  });
  test("a condition counts them: Scholar of Stars draws with a Treasure as the only artifact, and not without one", () => {
    const ev = play([...times(8, () => cheap("Rapacious Dragon", 2)), ...times(10, () => cheap("Scholar of Stars")), ...times(10, (i) => spell(9, `Dear ${i}`)), ...mountains(22)]);
    let have = 0, t = -1;
    const seen = [0, 0];
    for (const [i, e] of ev.entries()) {
      if (e.trial !== t) { t = e.trial; have = 0; }
      if (e.kind !== "emit") continue;
      if (e.event === EV_CREATE_TOKEN) have++; else if (e.event === EV_SACRIFICE) have--;
      if (e.event !== EV_ENTERS || e.card !== "Scholar of Stars") continue;
      const next = ev.slice(i + 1).findIndex((x) => x.kind === "emit" && (x.event === EV_CAST || x.trial !== t || x.turn !== e.turn));
      const drew = ev.slice(i + 1, i + 1 + next).some((x) => x.kind === "fire" && x.clause?.startsWith("Scholar of Stars#"));
      expect(drew).toBe(have > 0);
      seen[have > 0 ? 1 : 0]!++;
    }
    expect(Math.min(...seen)).toBeGreaterThan(5);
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

test("another token is given up before a Treasure (owner ruling 2026-12-26)", () => {
  const ev = play([...times(8, () => cheap("Rapacious Dragon", 2)), ...times(8, () => cheap("Killer Service")), ...times(10, () => cheap("Perilous Research")), ...times(2, (i) => spell(9, `Dear ${i}`)), ...mountains(22)]).filter((e) => e.kind === "emit");
  const have = new Map<string, number>(), seen: string[] = [];
  let t = -1;
  for (const [i, e] of ev.entries()) {
    if (e.trial !== t) { t = e.trial; have.clear(); }
    if (e.event === EV_CREATE_TOKEN) have.set(e.card, (have.get(e.card) ?? 0) + 1);
    if (e.event !== EV_SACRIFICE || !e.card.endsWith(" Token")) continue;
    // Given up as a cost: with its spell on the stack and nothing between.
    const both = (have.get("Food Token") ?? 0) > 0 && (have.get("Treasure Token") ?? 0) > 0, last = ev.slice(0, i).filter((x) => x.event === EV_CAST || x.event === EV_SACRIFICE).at(-1);
    if (both && last?.card === "Perilous Research") seen.push(e.card);
    have.set(e.card, have.get(e.card)! - 1);
  }
  expect(seen.length).toBeGreaterThan(5);
  expect(new Set(seen)).toEqual(new Set(["Food Token"]));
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
  interface Turn { trial: number; turn: number; lands: number; casts: string[]; spent: number; made: number; have: number; held: string[]; under: boolean; /** The Treasures left as each wheel was cast. */ wheels: number[] }
  /** Each turn as it was played: the lands out, what was cast, the Treasures made and sacrificed, and those left. */
  const turnsOf = (deck: DeckCard[], extra: Partial<LegacyOptions> = {}): Turn[] => {
    const at = new Map<string, Turn>(), get = (trial: number, turn: number): Turn => { const k = `${trial}|${turn}`; let x = at.get(k); if (x === undefined) at.set(k, (x = { trial, turn, lands: 0, casts: [], spent: 0, made: 0, have: 0, held: [], under: false, wheels: [] })); return x; };
    const ev = play(deck, { observe: (g) => { get(g.trial, g.turn).lands = g.landsOnBoard; }, ...(extra.holdUp === "held" ? { holdTrace: (g) => { const x = get(g.trial, g.turn); x.held = [...g.heldInstants]; x.under = g.under; } } : {}), ...extra });
    let now = 0, tr = -1;
    for (const e of ev) if (e.kind === "emit") { const x = get(e.trial, e.turn); if (e.trial !== tr) { tr = e.trial; now = 0; } if (e.event === EV_CAST) { x.casts.push(e.card); if (e.card === "Windfall") x.wheels.push(now); } else if (e.card === "Treasure Token") { if (e.event === EV_CREATE_TOKEN) { x.made++; now++; } else if (e.event === EV_SACRIFICE) { x.spent++; now--; } } }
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
  const counter = (n: number): DeckCard[] => times(n, () => real("Counterspell"));
  const held = { holdUp: "held", answers: new Set(["Counterspell"]) } as const;
  test("a held Counterspell is kept up with Treasures, and they are not spent under it", () => {
    const deck = [...times(8, () => cheap("Rapacious Dragon", 2)), ...counter(8), ...times(12, (i) => spell(3 + (i % 3), `Bear ${i}`)), ...mountains(22)];
    const ts = turnsOf(deck, { ...held, heldManaUp: "perGame" });
    // A turn that had two still has them, with a maker that is a spell too; one that an effect takes a Treasure from (Perilous Research) knows at once what is left to keep.
    for (const more of ["Rapacious Dragon", "Big Score", "Perilous Research"]) {
      const had = new Set<string>();
      let n = 0;
      for (const x of turnsOf([...deck.slice(4), ...times(8, () => cheap(more, more === "Rapacious Dragon" ? 2 : 1))], { ...held, trials: 120, observe: (g) => { if (g.hand.some((c) => c.name === "Counterspell")) had.add(`${g.trial}|${g.turn}`); } })) {
        const k = `${more} ${x.trial}|${x.turn}`;
        if (!x.held.includes("Counterspell")) continue;
        expect(x.under, k).toBe(x.have < 2);
        // The hand before the spells of the turn: one of them can find a Counterspell when the Treasures are gone.
        if (more !== "Perilous Research" && had.has(`${x.trial}|${x.turn}`) && x.have + x.spent - x.made >= 2) { n++; expect(x.have, k).toBeGreaterThanOrEqual(2); }
      }
      if (more !== "Perilous Research") expect(n).toBeGreaterThan(20);
    }
    // Mountains make no blue: only two Treasures pay for it, so with it kept up two are left.
    const up = ts.filter((x) => x.held.includes("Counterspell") && !x.under && x.have > 0);
    expect(up.length).toBeGreaterThan(20);
    for (const x of up) expect(x.have).toBeGreaterThanOrEqual(2);
    expect(up.some((x) => x.casts.length > 0)).toBe(true);
    const r = simulateLegacy(deck, { answers: new Set(["Counterspell"]), protection: new Set(), trials: 60, turns: 8, seed: 5, holdUp: "held", mulligan: false, tokens: true, heldManaUp: "histogram" });
    expect(r.heldManaUp!.answer.reduce((a, b) => a + b, 0)).toBeGreaterThan(20);
    expect(simulateLegacy(deck, { answers: new Set(["Counterspell"]), protection: new Set(), trials: 60, turns: 8, seed: 5, holdUp: "held", mulligan: false, heldManaUp: "histogram" }).heldManaUp!.answer.every((n) => n === 0)).toBe(true);
  });
  test("under a held Counterspell the Treasures beyond its two still cast what waits, however many there are", () => {
    const deck = [...times(10, () => cheap("Rapacious Dragon", 2)), ...counter(8), ...times(10, (i) => spell(4 + (i % 3), `Bear ${i}`)), ...mountains(22)], cost = new Map(deck.map((d) => [d.card.name, d.card.manaValue as number]));
    const hand = new Map<string, string[]>(), lands = new Map<string, number>(), was = tokenCheck.waiting;
    const ts = turnsOf(deck, { ...held, trials: 200, turns: 7, observe: (g) => { hand.set(`${g.trial}|${g.turn}`, g.hand.map((c) => c.name)); lands.set(`${g.trial}|${g.turn}`, g.landsOnBoard); } });
    let more = 0;
    for (const x of ts) {
      if (!x.held.includes("Counterspell") || x.under) continue;
      const k = `${x.trial}|${x.turn}`, left = hand.get(k)!.slice(), spare = lands.get(k)! - x.casts.reduce((n, c) => n + cost.get(c)!, 0) + x.have - 2 + x.spent;
      for (const c of x.casts) left.splice(left.indexOf(c), 1);
      expect(left.filter((c) => /Bear|Dragon/.test(c) && cost.get(c)! <= spare), `${k} ${spare}`).toEqual([]);
      if (x.spent > 0) more++;
    }
    expect(more).toBeGreaterThan(10);
    expect(tokenCheck.waiting).toBe(was);
  });
  test("two spells of two colours: a Treasure is spent only for what the lands cannot pay together", () => {
    const deck = [...times(8, () => cheap("Rapacious Dragon", 2)), ...times(9, (i) => spell(2, `Blue ${i}`, "Creature — Bear", "{1}{U}")), ...times(9, (i) => spell(2, `Black ${i}`, "Creature — Bear", "{1}{B}")), ...times(7, () => land("Swamp", "B")), ...times(7, () => land("Island", "U")), ...mountains(10)];
    for (const holdUp of [0, "held"] as const) {
      const of2 = new Map<string, [number, number]>(), at = new Map<string, number>();
      const ts = turnsOf(deck, { holdUp, trials: 200, turns: 6, observe: (g) => { const k = `${g.trial}|${g.turn}`; at.set(k, g.landsOnBoard); of2.set(k, [g.landNames.filter((n) => n === "Swamp").length, g.landNames.filter((n) => n === "Island").length]); } });
      let n = 0;
      for (const x of ts) {
        if (x.made > 0 || x.casts.length === 0) continue;
        const k = `${x.trial}|${x.turn}`, short = (c: string, i: 0 | 1): number => Math.max(0, x.casts.filter((y) => y.startsWith(c)).length - of2.get(k)![i]);
        expect(x.spent, k).toBe(Math.max(0, 2 * x.casts.length - at.get(k)!, short("Black", 0) + short("Blue", 1)));
        if (x.spent > 0) n++;
      }
      expect(n).toBeGreaterThan(20);
    }
  });
  test("the reserve is read with the Treasures a spell has just made: Big Score finds a Counterspell and the two that pay for it", () => {
    const deck = [...times(10, () => cheap("Big Score")), ...counter(8), ...times(10, (i) => spell(3 + (i % 4), `Bear ${i}`)), ...mountains(22)], o = { ...held, trials: 400 };
    const drawn = new Map<string, number>(), hand = new Map<string, number>(), begun = new Set<string>(), key = (e: { trial: number; turn: number }): string => `${e.trial}|${e.turn}`;
    for (const e of play(deck, { ...o, observe: (g) => { hand.set(key(g), g.hand.filter((c) => c.name === "Counterspell").length); } })) if (e.kind === "discard" && e.card === "Counterspell") drawn.set(key(e), -9); else if (e.kind === "emit") { if (e.event === EV_CAST) begun.add(key(e)); else if (e.event === EV_DRAW && e.card === "Counterspell" && begun.has(key(e))) drawn.set(key(e), (drawn.get(key(e)) ?? 0) + 1); }
    const ts = turnsOf(deck, o), under = simulateLegacy(deck, { ...o, turns: 8, protection: new Set(), seed: 5, mulligan: false, tokens: true, doNothing: "perGame" }).underReservedGames!;
    // Every Counterspell of the turn was drawn after Big Score was cast.
    const found = ts.filter((x) => x.casts.join() === "Big Score" && x.held.includes("Counterspell") && drawn.get(key(x)) === hand.get(key(x)));
    expect(found.length).toBeGreaterThan(5);
    for (const x of found) expect(under[x.turn - 1]![x.trial], key(x)).toBe(0);
  });
  test("a Treasure an ability makes, with nothing paid between, is asked about afresh: Coin of Mastery under a held Counterspell", () => {
    const ts = turnsOf([...times(9, () => cheap("Coin of Mastery")), ...counter(8), ...times(11, (i) => spell(3 + (i % 4), `Bear ${i}`)), ...mountains(22)], { ...held, trials: 80 });
    expect(ts.filter((x) => x.made > 0 && x.held.includes("Counterspell")).length).toBeGreaterThan(20);
  });
  test("the commander's first turn counts them: eight mana on six lands", () => {
    const by6 = (tokens: boolean): number => simulateLegacy(deckWith(9).deck, { answers: new Set(), protection: new Set(), trials: 200, turns: 6, seed: 5, holdUp: 0, mulligan: false, tokens, alsoPrice: [spell(8, "Boss", "Legendary Creature — Bear")] }).fastStart.get("Boss")![5]!;
    expect(by6(false)).toBe(0);
    expect(by6(true)).toBeGreaterThan(0.02);
  });
  test("a commander that waits for a colour is cast with the Treasure the plain step makes, in the same turn", () => {
    const deck = [...times(12, () => cheap("Prosperous Innkeeper", 2)), ...times(12, (i) => spell(9, `Dear ${i}`)), ...mountains(26)], was = tokenCheck.waiting;
    // Mountains make no blue, and the Innkeeper is all else that can be cast.
    const ts = turnsOf(deck, { turns: 6, alsoPrice: [spell(1, "Boss", "Legendary Creature — Bear", "{U}")] }), first = new Map<number, [number, number]>();
    for (const x of ts) { const f = first.get(x.trial) ?? [0, 0]; if (f[0] === 0 && x.casts.includes("Prosperous Innkeeper")) f[0] = x.turn; if (f[1] === 0 && x.casts.includes("Boss")) f[1] = x.turn; first.set(x.trial, f); }
    const made = [...first.values()].filter((f) => f[0] > 0);
    expect(made.length).toBeGreaterThan(20);
    for (const [maker, boss] of made) expect(boss).toBe(maker);
    expect(tokenCheck.waiting).toBe(was);
  });
  test("a spell that gives up a land does not wait where none may be given up: Crop Rotation beside Ancient Tombs, and beside Mountains", () => {
    const rotation = (lands: DeckCard[]): [number, number] => {
      const was = tokenCheck.waiting, ts = turnsOf([...times(9, () => cheap("Rapacious Dragon", 2)), ...times(9, () => cheap("Crop Rotation", 7)), ...times(10, (i) => spell(12, `Dear ${i}`)), ...lands]);
      return [ts.filter((x) => x.casts.includes("Crop Rotation") && x.spent > 0).length, tokenCheck.waiting - was];
    };
    // A land that makes two mana is never the one given up.
    expect(rotation(times(22, () => real("Ancient Tomb")))).toEqual([0, 0]);
    const [cast, waiting] = rotation(mountains(22));
    expect(cast).toBeGreaterThan(5);
    expect(waiting).toBe(0);
  });
  test.each(["Arcane Signet", "Prismatic Omen", "Divination", "Ancient Excavation", "Windfall", "Mardu Outrider"])("%s at six mana is cast on fewer lands with Treasures: ramp, fixer, draw, loot, wheel and a spell with an additional cost", (name) => {
    const ts = turnsOf([...times(9, () => cheap("Rapacious Dragon", 2)), ...times(9, () => cheap(name, 6)), ...times(10, (i) => spell(12, `Dear ${i}`)), ...mountains(22)]);
    const by = ts.filter((x) => x.casts.length === 1 && x.casts[0] === name && x.lands < 6);
    expect(by.length).toBeGreaterThan(3);
    // The lands are counted after a draw is cast: it can have found the land the turn plays.
    for (const x of by) expect(x.spent).toBeLessThanOrEqual(6 - x.lands + (name === "Divination" ? 1 : 0));
    expect(by.some((x) => x.spent === 6 - x.lands)).toBe(true);
  });
  test("a card an ability draws is cast with a Treasure: Faerie Mastermind's {3}{U}, all the lands tapped", () => {
    const was = tokenCheck.waiting, ts = turnsOf([...times(8, () => cheap("Rapacious Dragon", 2)), ...times(8, () => cheap("Faerie Mastermind")), ...times(12, (i) => spell(1, `One ${i}`)), ...times(22, () => land("Island", "U"))]);
    expect(tokenCheck.waiting).toBe(was);
    expect(ts.filter((x) => x.lands >= 4 && x.spent > 0 && x.casts.some((c) => c.startsWith("One"))).length).toBeGreaterThan(3);
  });
  test("a trigger that asks for mana is not paid where a Treasure and that mana cast a card: Seer's Sundial", () => {
    const deck = [...times(7, () => cheap("Rapacious Dragon", 2)), ...times(6, () => cheap("Seer's Sundial")), ...times(12, (i) => spell(6, `Big ${i}`)), ...mountains(25)], all = play(deck);
    const no = all.filter((e) => e.kind === "pay" && e.card === "a Treasure would cast a card with it");
    expect(no.length).toBeGreaterThan(3);
    for (const e of no) expect(all.some((x) => x.kind === "emit" && x.event === EV_CAST && x.trial === e.trial && x.turn === e.turn && x.card.startsWith("Big")), `${e.trial}|${e.turn}`).toBe(true);
  });
  /** What each wheel threw away, with its turn and the Treasures left as it was cast. */
  const thrown = (deck: DeckCard[], extra: Partial<LegacyOptions> = {}): { x: Turn; left: number; cards: string[] }[] => {
    const seen: { trial: number; turn: number; thrown: string[] }[] = [], ts = new Map<string, Turn>();
    countCheck.seen = (w) => seen.push(w);
    try { for (const x of turnsOf(deck, extra)) ts.set(`${x.trial}|${x.turn}`, x); } finally { countCheck.seen = null; }
    const at = new Map<Turn, number>();
    return seen.map((w) => { const x = ts.get(`${w.trial}|${w.turn}`)!, k = at.get(x) ?? 0; at.set(x, k + 1); return { x, left: x.wheels[k]!, cards: w.thrown }; });
  };
  test("a wheel throws away no card that next turn's lands and the Treasures left would cast", () => {
    const deck = [...times(9, () => cheap("Rapacious Dragon", 2)), ...times(9, () => cheap("Windfall")), ...times(12, (i) => spell(5 + (i % 6), `Bear ${i}`)), ...mountains(20)], cost = new Map(deck.map((d) => [d.card.name, d.card.manaValue as number]));
    const ws = thrown(deck);
    expect(ws.length).toBeGreaterThan(10);
    for (const { x, left, cards } of ws) for (const c of cards) if (c.startsWith("Bear")) expect(cost.get(c)!, `${x.trial}|${x.turn} ${c}`).toBeGreaterThan(x.lands + left);
    // One that takes Treasures itself is asked about what it leaves, not about what it takes.
    const dear = [...times(10, () => cheap("Rapacious Dragon", 2)), ...times(9, () => cheap("Windfall", 4)), ...times(12, (i) => spell(5 + (i % 6), `Bear ${i}`)), ...mountains(19)], price = new Map(dear.map((d) => [d.card.name, d.card.manaValue as number]));
    const own = thrown(dear, { trials: 200 }).filter(({ x, left, cards }) => x.casts.join() === "Rapacious Dragon,Windfall" && x.made === 2 && x.spent > 0 && cards.some((c) => c.startsWith("Bear") && price.get(c)! <= x.lands + left + x.spent));
    expect(own.length).toBeGreaterThan(0);
  });
  test("a wheel throws away no Counterspell that our Treasures would pay for now, those it would take among them", () => {
    const ws = thrown([...times(9, () => cheap("Rapacious Dragon", 2)), ...times(9, () => cheap("Windfall", 5)), ...counter(8), ...times(4, (i) => spell(12, `Dear ${i}`)), ...mountains(20)], { answers: new Set(["Counterspell"]) });
    expect(ws.length).toBeGreaterThan(3);
    for (const { x, left, cards } of ws) if (cards.includes("Counterspell")) expect(left + x.spent, `${x.trial}|${x.turn}`).toBeLessThan(2);
  });
  test("the do-nothing rows: a turn that cast with a Treasure had something to pay for, and an answer two Treasures pay for stands payable", () => {
    const deck = [...times(8, () => cheap("Rapacious Dragon", 2)), ...counter(8), ...times(12, (i) => spell(7, `Big ${i}`)), ...mountains(22)], o = { answers: new Set(["Counterspell"]), protection: new Set<string>(), trials: 60, turns: 8, seed: 5, holdUp: 0, mulligan: false, tokens: true, doNothing: "perGame" } as const;
    const ts = turnsOf(deck, { ...o }), r = simulateLegacy(deck, o);
    let n = 0, up = 0;
    for (const x of ts) {
      if (x.turn > 8) continue;
      if (x.casts.length > 0) { expect(r.doNothingPayable![x.turn - 1]![x.trial], `${x.trial}|${x.turn}`).toBe(1); if (x.spent > 0) n++; }
      if ((r.doNothingHeld![x.turn - 1]![x.trial]! & 4) !== 0) up++;
    }
    expect(n).toBeGreaterThan(5);
    // Mountains make no blue.
    expect(up).toBeGreaterThan(5);
  });
  test("the pair's arms may share their games", () => {
    sharedCheck.on = true;
    try { expect(() => simulatePair([], deckWith(8).deck, { trials: 40, turns: 8, answers: new Set(), protection: new Set(), tokens: true })).not.toThrow(); } finally { sharedCheck.on = false; }
  });
  describe("the fast path keeps what it may: every answer it saves is asked again, with held instants", () => {
    const answers = new Set(["Counterspell", "Dear Counter", "Waste Counter"]);
    const deck = (blue: number, held: DeckCard[], blues = 0, beside: DeckCard[] = mountains(24 - blue)): DeckCard[] => [...times(9, () => cheap("Rapacious Dragon", 2)), ...held, ...times(14, (i) => spell(2 + (i % 6), `Any ${i}`)), ...times(4, (i) => spell(3, `Red ${i}`, "Creature — Bear", "{1}{R}{R}")), ...times(blues, (i) => spell(1 + i, `Blue ${i}`, "Creature — Bear", `${i === 0 ? "" : `{${i}}`}{U}`)), ...times(blue, () => land("Island", "U")), ...beside];
    const asked = (d: DeckCard[], trials = 60): void => {
      const before = boardCheck.checked;
      sharedCheck.on = true;
      try { expect(() => simulatePair([], d, { trials, turns: 8, answers, protection: new Set(), tokens: true })).not.toThrow(); } finally { sharedCheck.on = false; }
      expect(boardCheck.checked - before).toBeGreaterThan(1000);
    };
    test("and cards of many costs", () => {
      for (const d of [deck(0, counter(8)), deck(8, counter(8)), deck(8, counter(8), 3), deck(12, [...counter(5), ...times(4, () => real("Counterspell", { name: "Dear Counter", manaCost: "{2}{U}{U}", manaValue: 4 }))], 3)]) asked(d);
    });
    test("a spell that costs nothing draws the held one while a Treasure is out: the set is chosen again under what is held then", () => {
      asked([...times(30, () => land("Island", "U")), ...times(24, (i) => spell(0, `Free ${i}`)), ...times(10, () => cheap("Beast Whisperer")), ...counter(8), ...times(8, () => cheap("Rapacious Dragon")), ...times(19, (i) => spell(2 + (i % 3), `Any ${i}`))]);
    });
    test("a spell that costs nothing draws a cheaper held one: no more Treasures are spent than its smaller reserve asks for", () => {
      const dear = (): DeckCard => real("Counterspell", { name: "Dear Counter", manaCost: "{3}{U}{U}", manaValue: 5 });
      asked([...times(32, () => land("Island", "U")), ...times(22, (i) => spell(0, `Free ${i}`)), ...times(10, () => cheap("Beast Whisperer")), ...times(9, dear), ...counter(7), ...times(8, () => cheap("Rapacious Dragon")), ...times(11, (i) => spell(2 + (i % 3), `Any ${i}`))], 200);
    });
    test("a held one that costs {C} is kept by no Treasure", () => {
      const waste = (): DeckCard => real("Counterspell", { name: "Waste Counter", manaCost: "{C}", manaValue: 1 });
      asked([...times(16, () => cheap("Rapacious Dragon")), ...times(12, waste), ...times(12, () => real("Geier Reach Sanitarium")), ...times(20, () => land("Island", "U")), ...times(39, (i) => spell(1 + (i % 3), `Any ${i}`))]);
    });
  });
  test("the check of its own: how few would do", () => {
    const one = (colors: number, mana = 1, hold = true, pay = 0): ExactSource => ({ mana, colors, pay, hold });
    expect(payableExactly([one(1), one(2)], [[1, "any"]], [])).toBe(true);
    expect(payableExactly([one(1), one(1)], [[2, "any"]], [])).toBe(false);
    // A source that pays is not kept too, and one of two units goes one way.
    expect(payableExactly([one(1), one(3)], [[1]], [[2]])).toBe(true);
    expect(payableExactly([one(1), one(3)], [[2]], [[2]])).toBe(false);
    expect(payableExactly([one(1, 2)], [["any"]], [["any"]])).toBe(false);
    expect(payableExactly([one(1, 1, false), one(1)], [["any"]], [["any"]])).toBe(true);
    // Payments in their order: a source that came later pays for the later one only.
    expect(payableExactly([one(3), one(1, 1, true, 1)], [[2], [1]], [])).toBe(true);
    expect(payableExactly([one(3), one(1, 1, true, 1)], [[1], [2]], [])).toBe(false);
  });
  test("every spending was asked again with one less", () => { expect(tokenCheck.checked).toBeGreaterThan(100); expect(tokenCheck.looked).toBeGreaterThan(100); expect([tokenCheck.idle, tokenCheck.waiting]).toEqual([0, 0]); });
});
