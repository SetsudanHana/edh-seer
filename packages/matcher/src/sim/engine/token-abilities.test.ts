/** WHAT A CLUE, A FOOD AND A BLOOD ARE CRACKED FOR, THE SPELLS OF X TOKENS, AND "IF YOU CREATED A TOKEN THIS TURN" (#1993; the option `tokens`; owner rulings 2026-12-26), and the clause that hears a Clue put into a graveyard (#2122). Real rows from Mongo (`__fixtures__/token-ability-cards.json`, read at DERIVE 647 with the derive code of this tree, which reads one more limit: Idol of Oblivion's), with cheaper costs where a test needs them. Every check of `tokenCheck` is on: no token is cracked while a card of ours could be cast, nor with mana that is kept for an answer, and no Clue is left with the mana to crack it. */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import type { DeckCard } from "../../types.js";
import { planCard } from "./clause-plan.js";
import { LEAST, countCheck } from "./counts.js";
import { EV_CAST, EV_CREATE_TOKEN, EV_DISCARD, EV_DRAW, EV_END_STEP, EV_ENTERS, EV_LEAVES, EV_SACRIFICE, EV_UPKEEP } from "./events.js";
import { NOTHING_DIES } from "./half-card.js";
import { boardCheck, extraCheck, settleCheck, simulateLegacy, tokenCheck, zoneCheck, type LegacyOptions } from "./legacy.js";
import { heldUpCheck } from "./legacy-support.js";
import { hearing, readCard } from "./more-triggers.js";
import { TOKEN_ABILITY, TOKEN_KEPT, TOKEN_TEXT, tokenCardOf, withTokens } from "./tokens.js";

vi.setConfig({ testTimeout: 60_000 });
const rows = (f: string): Record<string, unknown> => JSON.parse(readFileSync(new URL(`./__fixtures__/${f}.json`, import.meta.url), "utf8")) as Record<string, unknown>;
const fx = { ...rows("trigger-asks-cards"), ...rows("extra-cost-cards"), ...rows("trigger-pay-cards"), ...rows("token-cards"), ...rows("creature-token-cards"), ...rows("token-ability-cards") };
const real = (n: string, over: Record<string, unknown> = {}): DeckCard => { const d = structuredClone(fx[n]) as DeckCard; if (d === undefined) throw new Error(n); d.card = { ...d.card, ...over } as never; return d; };
const cheap = (n: string, mv = 1): DeckCard => real(n, { manaCost: `{${mv}}`, manaValue: mv });
const times = (n: number, f: (i: number) => DeckCard): DeckCard[] => Array.from({ length: n }, (_, i) => f(i));
const lands = (n: number, name = "Plains", color = "W"): DeckCard[] => times(n, () => ({ card: { name, typeLine: `Basic Land — ${name}`, oracleText: `({T}: Add {${color}}.)`, keywords: [], colors: [], colorIdentity: [color], producedMana: [color], manaValue: 0, manaCost: "", layout: "normal" }, tags: null }) as unknown as DeckCard);
const spell = (mv: number, name: string): DeckCard => ({ card: { name, typeLine: "Sorcery", oracleText: "", keywords: [], colors: [], colorIdentity: [], manaValue: mv, manaCost: `{${mv}}`, layout: "normal" }, tags: null }) as unknown as DeckCard;
/** Never castable. */
const dear = (n: number): DeckCard[] => times(n, (i) => spell(40, `Dear ${i}`));
const bears = (n: number): DeckCard[] => times(n, (i) => spell(1 + (i % 5), `Bear ${i}`));

type Trace = Parameters<NonNullable<LegacyOptions["clauseTrace"]>>[0];
const play = (deck: DeckCard[], extra: Partial<LegacyOptions> = {}): Trace[] => {
  const ev: Trace[] = [];
  simulateLegacy(deck, { answers: new Set<string>(), protection: new Set<string>(), trials: 100, turns: 9, seed: 5, holdUp: 0, mulligan: false, memoCheck: true, reportUnhandled: true, tokens: true, clauseTrace: (e) => ev.push(e), ...extra });
  return ev;
};
const of = (ev: Trace[], event: number, card?: string): Trace[] => ev.filter((e) => e.kind === "emit" && e.event === event && (card === undefined || e.card === card));
const steps = (ev: Trace[], clause: string): Trace[] => ev.filter((e) => e.kind === "step" && e.clause === clause);
/** The first event after place `at` that `is` says, or none. (Not `ev.slice(at + 1).find`: that copies the rest of all the games at every event asked.) */
const after = (ev: readonly Trace[], at: number, is: (x: Trace) => boolean): Trace | undefined => { for (let k = at + 1; k < ev.length; k++) if (is(ev[k]!)) return ev[k]; return undefined; };
/** The last event before place `at` that `is` says, or none. */
const before = (ev: readonly Trace[], at: number, is: (x: Trace) => boolean): Trace | undefined => { for (let k = at - 1; k >= 0; k--) if (is(ev[k]!)) return ev[k]; return undefined; };
/** The events after place `at` up to the first that `is` says, and that one. */
const upTo = (ev: readonly Trace[], at: number, is: (x: Trace) => boolean): { rest: Trace[]; end: Trace | undefined } => { let k = at + 1; while (k < ev.length && !is(ev[k]!)) k++; return { rest: ev.slice(at + 1, k), end: ev[k] }; };
/** What the events say is on the battlefield before each of them, by name. */
const walk = (ev: Trace[], see: (e: Trace, out: (name: string) => number, at: number) => void): void => {
  let t = -1;
  const out = new Map<string, number>();
  for (const [i, e] of ev.entries()) {
    if (e.trial !== t) { t = e.trial; out.clear(); }
    see(e, (n) => out.get(n) ?? 0, i);
    if (e.kind === "emit" && (e.event === EV_ENTERS || e.event === EV_LEAVES)) out.set(e.card, (out.get(e.card) ?? 0) + (e.event === EV_ENTERS ? 1 : -1));
  }
};
const plan = (dc: DeckCard, beside: DeckCard[] = [], tokens = true): ReturnType<typeof planCard> => { const read = [dc, ...beside].map(readCard); return planCard((tokens ? withTokens(read) : read)[0]!, false, undefined, NOTHING_DIES); };
const listed = (deck: DeckCard[], tokens = true): { card: string; clause: number; reason: string }[] => simulateLegacy(deck, { answers: new Set(), protection: new Set(), trials: 1, turns: 1, seed: 5, holdUp: 0, mulligan: false, tokens, reportUnhandled: true }).unhandled!;
const CLUE = "Clue Token", FOOD = "Food Token", BLOOD = "Blood Token", TREASURE = "Treasure Token";
const DRAWN = `${CLUE}#1`, EATEN = `${FOOD}#1`, BLED = `${BLOOD}#1`;

const CHECKS = [countCheck, extraCheck, boardCheck, zoneCheck, heldUpCheck, tokenCheck];
beforeAll(() => { for (const c of CHECKS) c.on = true; });
afterAll(() => { for (const c of CHECKS) c.on = false; });

describe("a Clue", () => {
  test("is what the printed token says: {2}, and one card", () => {
    expect(TOKEN_TEXT.clue).toBe("{2}, Sacrifice this token: Draw a card.");
    expect(TOKEN_ABILITY.get("clue")).toMatchObject({ mana: "{2}", def: { id: DRAWN, steps: [{ op: "draw", amount: { fixed: 1 } }] } });
  });
  test("is cracked with the mana the spells leave: each for one card and two mana, and none is left with the mana there", () => {
    const deck = [...times(12, () => cheap("Thraben Inspector")), ...bears(20), ...lands(28)], cost = new Map(deck.map((d) => [d.card.name, d.card.manaValue as number])), land = new Map<string, number>(), paid = new Map<string, number>();
    const ev = play(deck, { observe: (g) => land.set(`${g.trial}|${g.turn}`, g.landsOnBoard) });
    const n = steps(ev, DRAWN).length;
    expect(n).toBeGreaterThan(150);
    expect(of(ev, EV_SACRIFICE, CLUE)).toHaveLength(n);
    const add = (e: Trace, by: number): void => { const k = `${e.trial}|${e.turn}`; paid.set(k, (paid.get(k) ?? 0) + by); };
    for (const e of of(ev, EV_CAST)) add(e, cost.get(e.card)!);
    for (const e of steps(ev, DRAWN)) add(e, 2);
    // A land drawn by a Clue may be the turn's drop, after the count.
    for (const [k, m] of paid) expect(m, k).toBeLessThanOrEqual(land.get(k)! + 1);
    // The step is followed by its one draw.
    ev.forEach((e, i) => { if (e.kind === "step" && e.clause === DRAWN) expect(after(ev, i, (x) => x.kind === "emit")?.event).toBe(EV_DRAW); });
  });
  test("a card it draws is cast the same turn, before the next is cracked (`tokenCheck` throws where one waits)", () => {
    const ev = play([...times(12, () => cheap("Thraben Inspector")), ...times(20, (i) => spell(1, `Bear ${i}`)), ...lands(28)]);
    let same = 0;
    ev.forEach((e, i) => { if (e.kind === "emit" && e.event === EV_DRAW && before(ev, i, (x) => x.kind === "step")?.clause === DRAWN && ev.slice(i, i + 40).some((x) => x.kind === "emit" && x.event === EV_CAST && x.card === e.card && x.trial === e.trial && x.turn === e.turn)) same++; });
    expect(same).toBeGreaterThan(20);
  });
  test("nor while a card waits that an ability drew after the spells (Trade Routes: a land for a card)", () => {
    expect(steps(play([...times(8, () => cheap("Thraben Inspector")), ...times(8, () => cheap("Trade Routes")), ...times(16, (i) => spell(1 + (i % 2), `Bear ${i}`)), ...lands(28)]), DRAWN).length).toBeGreaterThan(50);
  });
  /** The Treasures given up for a Clue in a deck of Clues, Treasures, `more` and `hand`: `with` a permanent of `more` out and `without`; of those while a spell of six waits in the hand that the next turn could cast (`waited`), and the ones that paid for a spell then (`cast`). */
  const treasures = (more: DeckCard[], hand: DeckCard[]): { with: number; without: number; waited: number; cast: number } => {
    const seen = { with: 0, without: 0, waited: 0, cast: 0 }, names = new Set(more.map((d) => d.card.name)), six = new Map<string, number>();
    const ev = play([...times(8, () => cheap("Thraben Inspector")), ...times(8, () => cheap("Rapacious Dragon")), ...more, ...hand, ...lands(16)], { trials: 300, observe: (g) => { if (g.landsOnBoard >= 5) six.set(`${g.trial}|${g.turn}`, g.hand.filter((c) => c.name.startsWith("Six")).length); } });
    // More of them in the hand than the turn casts.
    for (const e of of(ev, EV_CAST)) if (e.card.startsWith("Six")) { const k = `${e.trial}|${e.turn}`; six.set(k, (six.get(k) ?? 0) - 1); }
    walk(ev, (e, out, at) => {
      if (e.kind !== "emit" || e.event !== EV_SACRIFICE || e.card !== TREASURE) return;
      // What it pays for: the next cast, or the next token's own ability.
      const by = after(ev, at, (x) => (x.kind === "emit" && x.event === EV_CAST) || (x.kind === "step" && / Token#1$/.test(x.clause!))), waits = (six.get(`${e.trial}|${e.turn}`) ?? 0) > 0;
      if (by?.kind !== "step") { if (waits) seen.cast++; return; }
      if (waits) seen.waited++;
      if ([...names].some((n) => out(n) > 0)) seen.with++; else seen.without++;
    });
    return seen;
  };
  const sixes = (): DeckCard[] => times(20, (i) => spell(6, `Six ${i}`));
  test.each([["the sacrifice", "Ulvenwald Mysteries"], ["the draw", "Chasm Skulker"]])("a Treasure helps pay with a payoff of ours in play for %s (%s), though a spell waits in the hand", (_what, name) => {
    const seen = treasures(times(8, () => cheap(name)), sixes());
    expect(seen.with, JSON.stringify(seen)).toBeGreaterThan(10);
    expect(seen.waited, JSON.stringify(seen)).toBeGreaterThan(2);
  });
  test("and with none only where the hand holds nothing to cast this turn or next", () => {
    expect(treasures([], dear(16)).without).toBeGreaterThan(20);
    const seen = treasures([], sixes());
    expect(seen.cast).toBeGreaterThan(5);
    expect(seen.waited).toBe(0);
  });
  test("nor where the commander could be cast this turn or next: its mana is kept, as a spell's of the hand is", () => {
    const land = new Map<string, number>(), seen = { kept: 0, spent: 0 }, home = new Set<number>();
    const ev = play([...times(10, () => cheap("Thraben Inspector")), ...times(12, () => cheap("Rapacious Dragon")), ...dear(16), ...lands(20)], { trials: 300, alsoPrice: [spell(6, "Boss")], observe: (g) => land.set(`${g.trial}|${g.turn}`, g.landsOnBoard) });
    walk(ev, (e, out, at) => {
      if (e.kind === "emit" && e.event === EV_CAST && e.card === "Boss") home.add(e.trial);
      if (e.kind !== "emit" || e.event !== EV_SACRIFICE || e.card !== TREASURE || home.has(e.trial)) return;
      const by = after(ev, at, (x) => (x.kind === "emit" && x.event === EV_CAST) || (x.kind === "step" && / Token#1$/.test(x.clause!)));
      if (by?.kind !== "step") return;
      seen.spent++;
      // One more than it costs, for a land the Clue itself may have brought.
      if (land.get(`${e.trial}|${e.turn}`)! + out(TREASURE) >= 7) seen.kept++;
    });
    expect(seen.spent, JSON.stringify(seen)).toBeGreaterThan(20);
    expect(seen.kept, JSON.stringify(seen)).toBe(0);
  });
  test("never with mana kept for an answer: in both plays the checks hold, and at the end step before our turn the mana that was kept cracks it", () => {
    const deck = [...times(10, () => cheap("Thraben Inspector")), ...times(8, () => real("Counterspell", { manaCost: "{2}", manaValue: 2 })), ...bears(12), ...lands(28)];
    Object.assign(tokenCheck, { cracks: 0, late: 0, paid: 0 });
    const land = new Map<string, number>(), paid = new Map<string, number>(), cost = new Map(deck.map((d) => [d.card.name, d.card.manaValue as number]));
    const ev = play(deck, { holdUp: "held", answers: new Set(["Counterspell"]), trials: 100, observe: (g) => land.set(`${g.trial}|${g.turn}`, g.landsOnBoard) });
    // A land taps once between two of our untap steps: what the main phase spent is not there at the end step.
    for (const e of ev) { const by = e.kind === "emit" && e.event === EV_CAST ? cost.get(e.card)! : e.kind === "step" && e.clause === DRAWN ? 2 : 0; if (by > 0) { const k = `${e.trial}|${e.turn}`; paid.set(k, (paid.get(k) ?? 0) + by); } }
    for (const [k, n] of paid) expect(n, k).toBeLessThanOrEqual(land.get(k)! + 1);
    expect(steps(ev, DRAWN)).toHaveLength(tokenCheck.cracks);
    expect(tokenCheck.late).toBeGreaterThan(20);
    expect(tokenCheck.cracks - tokenCheck.late).toBeGreaterThan(20);
    expect(tokenCheck.paid).toBeGreaterThan(20);
  });
  test("its mana is a Clue's before it is a minor effect's, which has what is left", () => {
    // Dawn of Hope's {3}{W} (a Soldier) is a minor effect; every Clue goes first.
    let both = 0, after = 0;
    walk(play([...times(10, () => cheap("Thraben Inspector")), ...times(10, () => cheap("Dawn of Hope")), ...dear(10), ...lands(28)], { trials: 100, turns: 10 }), (e, out) => {
      if (e.kind !== "step" || e.clause !== "Dawn of Hope#2") return;
      after++;
      if (out(CLUE) > 0) both++;
    });
    expect(after).toBeGreaterThan(50);
    expect(both).toBe(0);
  });
  test("Clues that draws and sacrifices make end (Ulvenwald Mysteries and the Clue it answers), and no list names the ability", () => {
    expect(of(play([...times(12, () => cheap("Thraben Inspector")), ...times(12, () => cheap("Ulvenwald Mysteries")), ...lands(28)]), EV_CREATE_TOKEN, "Human Soldier Token").length).toBeGreaterThan(50);
    expect(listed([cheap("Thraben Inspector"), ...lands(20)]).filter((u) => u.card === CLUE)).toEqual([]);
  });
});

describe("a Food", () => {
  const deck = (...more: DeckCard[]): DeckCard[] => [...times(8, () => cheap("Killer Service")), ...more, ...dear(10), ...lands(26)];
  test("is kept where nothing hears the sacrifice or the life, and the list says why", () => {
    expect(steps(play(deck()), EATEN)).toHaveLength(0);
    expect(listed(deck()).filter((u) => u.card === FOOD).map((u) => u.reason)).toEqual([TOKEN_KEPT]);
  });
  test.each([["the sacrifice", "Rapacious Guest"], ["the life", "Exemplar of Light"]])("is cracked for 3 life only with a payoff in play: %s (%s)", (_what, name) => {
    let n = 0, kept = 0;
    const ev = play(deck(...times(6, () => cheap(name))));
    walk(ev, (e, out, at) => {
      if (e.kind === "emit" && e.event === EV_SACRIFICE && e.card === FOOD) { n++; expect(out(name)).toBeGreaterThan(0); }
      if (e.kind === "step" && e.clause === EATEN) expect(ev[at + 1]!.life - e.life).toBe(3);
      if (e.kind === "emit" && e.event === EV_CREATE_TOKEN && e.card === FOOD && out(name) === 0) kept++;
    });
    expect(Math.min(n, kept)).toBeGreaterThan(30);
    expect(listed(deck(cheap(name))).filter((u) => u.card === FOOD)).toEqual([]);
  });
  test("a payoff that asks for mana is one only where its mana is there too (Dawn of Hope: {2}, a card)", () => {
    const ev = play([...times(8, () => cheap("Killer Service")), ...times(6, () => real("Dawn of Hope", { manaCost: "{1}", manaValue: 1 })), ...dear(10), ...lands(26)]);
    let n = 0;
    ev.forEach((e, i) => { if (e.kind !== "step" || e.clause !== EATEN) return; n++; expect(after(ev, i, (x) => x.kind === "pay")?.event, `${e.trial}|${e.turn}`).toBe(1); });
    expect(n).toBeGreaterThan(20);
  });
});

test("a Food something of ours counts is kept: the last artifact, while a Scholar of Stars in the hand asks for one", () => {
  const held = new Set<string>(), seen = { kept: 0, last: 0 };
  walk(play([...times(8, () => cheap("Killer Service")), ...times(6, () => cheap("Rapacious Guest")), ...times(8, () => real("Scholar of Stars", { manaCost: "{40}", manaValue: 40 })), ...lands(28)], { trials: 100, observe: (g) => { if (g.hand.some((c) => c.name === "Scholar of Stars")) held.add(`${g.trial}|${g.turn}`); } }), (e, out) => {
    if (e.kind !== "emit" || e.event !== EV_SACRIFICE || e.card !== FOOD) return;
    if (held.has(`${e.trial}|${e.turn}`)) { seen.kept++; expect(out(FOOD)).toBeGreaterThan(1); } else if (out(FOOD) === 1) seen.last++;
  });
  expect(seen.kept, JSON.stringify(seen)).toBeGreaterThan(20);
});

describe("a Blood", () => {
  test("is cracked with an empty hand and a land beside the next turn's: the land is discarded and a card drawn, for {1}", () => {
    const ev = play([...times(12, () => cheap("Gluttonous Guest")), ...lands(40)], { trials: 100 });
    let n = 0;
    ev.forEach((e, i) => {
      if (e.kind !== "emit" || e.event !== EV_DISCARD || after(ev, i - 1, (x) => x.kind === "step")?.clause === undefined) return;
      if (after(ev, i, (x) => x.kind === "emit")?.card !== BLOOD) return;
      n++;
      expect(e.card).toBe("Plains");
      expect(e.hand).toBeGreaterThan(0);
    });
    expect(n).toBeGreaterThan(20);
    expect(steps(ev, BLED)).toHaveLength(n);
  });
  test("and not with a spell in the hand", () => {
    let held = 0;
    const waits = new Set<string>(), ev = play([...times(8, () => cheap("Gluttonous Guest")), ...dear(24), ...lands(24)], { trials: 100, observe: (g) => { if (g.hand.some((c) => c.name.startsWith("Dear"))) waits.add(`${g.trial}|${g.turn}`); } });
    for (const e of steps(ev, BLED)) expect(waits.has(`${e.trial}|${e.turn}`)).toBe(false);
    walk(ev, (e, out) => { if (e.kind === "emit" && e.event === EV_DRAW && out(BLOOD) > 0) held++; });
    expect(held).toBeGreaterThan(50);
  });
});

describe("a spell of X tokens", () => {
  const X = { x: true };
  test.each([["Secure the Wastes", 1, 1], ["Entreat the Angels", 1, 2], ["Defenders of Humanity", 1, 1]])("%s: clause %i is cast for an X that its cost has %i of", (name, clause, x) => {
    const p = plan(real(name)), d = p.run.find((q) => q.clause === clause);
    expect([d?.steps.map((s) => [s.op, s.amount]), d?.x]).toEqual([[["create", X]], x]);
    expect(plan(real(name), [], false).run).toEqual([]);
  });
  /** The number of tokens each cast made. */
  const made = (deck: DeckCard[], name: string, token: string, extra: Partial<LegacyOptions> = {}): { n: number; at: Trace; out: (k: string) => number }[] => {
    const got: { n: number; at: Trace; out: (k: string) => number }[] = [], ev = play(deck, { trials: 100, ...extra });
    walk(ev, (e, out, i) => {
      if (e.kind !== "step" || e.clause?.startsWith(`${name}#`) !== true) return;
      const was = new Map([...new Set([...deck.map((d) => d.card.name), token])].map((k) => [k, out(k)])), rest = upTo(ev, i, (x) => x.kind === "step" || x.turn !== e.turn || (x.kind === "emit" && x.event === EV_CAST)).rest;
      got.push({ n: rest.filter((x) => x.kind === "emit" && x.event === EV_CREATE_TOKEN && x.card === token).length, at: e, out: (k) => was.get(k)! });
    });
    return got;
  };
  const secure = (): DeckCard[] => times(8, () => real("Secure the Wastes"));
  test("is cast last, with all the mana that is left, and for three or more where nothing in play uses them", () => {
    const land = new Map<string, number>(), casts = made([...secure(), ...dear(20), ...lands(28)], "Secure the Wastes", "Warrior Token", { observe: (g) => land.set(`${g.trial}|${g.turn}`, g.landsOnBoard) });
    expect(casts.length).toBeGreaterThan(50);
    for (const c of casts) { expect(c.n).toBeGreaterThanOrEqual(LEAST); expect(c.n).toBe(land.get(`${c.at.trial}|${c.at.turn}`)! - 1); }
    // Two {X}: X is half of what is left.
    const two = made([...times(8, () => real("Entreat the Angels", { manaCost: "{X}{X}{W}", manaValue: 1 })), ...dear(20), ...lands(28)], "Entreat the Angels", "Angel Token", { observe: (g) => land.set(`${g.trial}|${g.turn}`, g.landsOnBoard) });
    expect(two.length).toBeGreaterThan(50);
    for (const c of two) { expect(c.n).toBeGreaterThanOrEqual(LEAST); expect(c.n).toBe(Math.floor((land.get(`${c.at.trial}|${c.at.turn}`)! - 1) / 2)); }
  });
  test("for one or more with a permanent out that uses them (Ajani's Welcome: a creature enters)", () => {
    const casts = made([...secure(), ...times(10, () => cheap("Ajani's Welcome")), ...dear(8), ...lands(30)], "Secure the Wastes", "Warrior Token");
    for (const c of casts) if (c.out("Ajani's Welcome") === 0) expect(c.n).toBeGreaterThanOrEqual(LEAST);
    expect(casts.filter((c) => c.n < LEAST).length).toBeGreaterThan(20);
  });
  /** The casts of Secure the Wastes on a turn that casts nothing else, with a Mentor out: the mana, the Mentors, the tokens and the cards the payments drew. */
  const withMentors = (deck: DeckCard[], extra: Partial<LegacyOptions> = {}): { mana: number; mentors: number; life: number; n: number; drawn: number; asked: number; treasures: number; second: boolean; rites: boolean; /** Of the payments, those of the Mentor that draws. */ cards: number }[] => {
    const land = new Map<string, number>(), hand = new Map<string, string[]>(), others = new Set<string>(), got: ReturnType<typeof withMentors> = [];
    const ev = play(deck, { trials: 400, observe: (g) => { land.set(`${g.trial}|${g.turn}`, g.landsOnBoard); hand.set(`${g.trial}|${g.turn}`, g.hand.map((c) => c.name)); }, ...extra });
    for (const e of of(ev, EV_CAST)) if (e.card !== "Secure the Wastes") others.add(`${e.trial}|${e.turn}`);
    const resolved = new Set<string>();
    walk(ev, (e, out, i) => {
      const turn = `${e.trial}|${e.turn}`;
      if (e.kind !== "step" || e.clause !== "Secure the Wastes#1") return;
      const again = resolved.has(turn);
      resolved.add(turn);
      if (others.has(turn) || out("Mentor of the Meek") + out("Mentor of Life") === 0) return;
      const { rest } = upTo(ev, i, (x) => x.turn !== e.turn || x.trial !== e.trial || (x.kind === "emit" && (x.event === EV_CAST || x.event === EV_END_STEP)));
      if (again) return;
      const pays = rest.filter((x) => x.kind === "pay");
      got.push({ mana: land.get(turn)!, mentors: out("Mentor of the Meek"), life: out("Mentor of Life"), n: rest.filter((x) => x.kind === "emit" && x.event === EV_CREATE_TOKEN).length, drawn: pays.filter((x) => x.event === 1).length, asked: pays.length, cards: pays.filter((x) => x.event === 1 && x.clause === "Mentor of the Meek#1").length, treasures: out(TREASURE), second: hand.get(turn)!.includes("Secure the Wastes"), rites: hand.get(turn)!.includes("Village Rites") });
    });
    return got;
  };
  /** The X, and the cards, with this much mana and so many Mentors out. */
  const want = (mana: number, mentors: number): [number, number] => { let best: [number, number] = [0, 0]; for (let x = 1; x < mana; x++) { const cards = Math.min(x * mentors, mana - 1 - x); if (cards >= best[1]) best = [x, cards]; } return best; };
  test("beside a payoff that asks for mana as a token enters (Mentor of the Meek: {1}, a card): the X that draws the most cards, then the most tokens", () => {
    const casts = withMentors([...times(10, () => real("Secure the Wastes")), ...times(8, () => real("Mentor of the Meek")), ...dear(12), ...lands(30)], { trials: 400 });
    expect(want(6, 1)).toEqual([3, 2]);
    expect(want(3, 1)).toEqual([1, 1]);
    expect(casts.length).toBeGreaterThan(50);
    // With two mana there is none left for the card, and one token is not worth the spell.
    expect(Math.min(...casts.map((c) => c.mana))).toBe(3);
    for (const c of casts) { expect([c.n, c.drawn], JSON.stringify(c)).toEqual(want(c.mana, c.mentors)); expect(c.asked).toBe(c.n * c.mentors); }
    for (const [mana, mentors] of [[3, 1], [4, 1], [6, 1], [7, 1], [6, 2]]) expect(casts.filter((c) => c.mana === mana && c.mentors === mentors).length, `${mana} mana, ${mentors} out`).toBeGreaterThan(0);
  });
  test("and with cards the draws can bring: the payments are made, or the card drawn is cast", () => {
    const deck = (): DeckCard[] => [...times(10, () => real("Secure the Wastes")), ...times(8, () => real("Mentor of the Meek", { manaCost: "{2}", manaValue: 2 })), ...times(6, () => cheap("Thraben Inspector")), ...bears(14), ...lands(28)];
    // `countCheck` throws where the first payment counted on is not made.
    for (const extra of [{}, { holdUp: "held", answers: new Set(["Bear 1"]) }] as Partial<LegacyOptions>[]) expect(steps(play(deck(), { trials: 300, ...extra }), "Mentor of the Meek#1").length).toBeGreaterThan(30);
  });
  test("after the first card a payment gives way to a card its mana would cast with a Treasure", () => {
    const deck = [...times(8, () => real("Secure the Wastes")), ...times(8, () => cheap("Big Score")), ...times(6, () => cheap("Mentor of the Meek")), ...times(16, (i) => spell(2, `Bear ${i}`)), ...lands(26)];
    const land = new Map<string, number>(), cost = new Map(deck.map((d) => [d.card.name, d.card.manaValue as number])), ev = play(deck, { trials: 400, observe: (g) => land.set(`${g.trial}|${g.turn}`, g.landsOnBoard) });
    let gave = 0, drew = false, mine = false, turn = "", spent = 0;
    for (const e of ev) {
      if (turn !== `${e.trial}|${e.turn}`) { turn = `${e.trial}|${e.turn}`; spent = 0; drew = false; }
      if (e.kind === "emit" && e.event === EV_CAST) { spent += cost.get(e.card)!; drew = false; }
      if (e.kind === "emit" && e.event === EV_CREATE_TOKEN && e.card === "Warrior Token") spent++;
      if (e.kind === "emit" && e.event === EV_CAST) mine = e.card === "Secure the Wastes";
      if (e.kind !== "pay" || e.clause !== "Mentor of the Meek#1" || !mine) continue;
      // The mana held back for it is there, whatever Treasures have paid.
      if (e.event === 1) { spent++; drew = true; } else if (drew && land.get(turn)! > spent && e.card === "a Treasure would cast a card with it") gave++;
    }
    expect(gave).toBeGreaterThan(3);
  });
  /** The payments of a Mentor asked for after the first card an X spell drew: what was left of the lands' mana, the cards drawn since the cast, and the answer. */
  const later = (deck: DeckCard[]): { left: number; drew: string[]; why: string | null }[] => {
    const land = new Map<string, number>(), cost = new Map(deck.map((d) => [d.card.name, d.card.manaValue as number])), got: ReturnType<typeof later> = [];
    const ev = play(deck, { trials: 250, turns: 8, observe: (g) => land.set(`${g.trial}|${g.turn}`, g.landsOnBoard) });
    let turn = "", spent = 0, drew: string[] | null = null, others = false;
    for (const e of ev) {
      if (turn !== `${e.trial}|${e.turn}`) { turn = `${e.trial}|${e.turn}`; spent = 0; drew = null; others = false; }
      if (e.kind === "emit" && e.event === EV_CAST) { drew = e.card === "Secure the Wastes" ? [] : null; if (e.card === "Secure the Wastes") spent += cost.get(e.card)!; else others = true; }
      else if (e.kind === "emit" && e.event === EV_CREATE_TOKEN && e.card === "Warrior Token") spent++;
      else if (e.kind === "emit" && e.event === EV_DRAW) drew?.push(e.card);
      else if (e.kind === "pay" && e.clause === "Mentor of the Meek#1" && drew !== null) { if (drew.length > 0 && !others) got.push({ left: land.get(turn)! - spent, drew: [...drew], why: e.event === 1 ? null : e.card }); if (e.event === 1) spent++; }
    }
    return got;
  };
  const TAKES = "a Treasure would cast a card with it";
  test.each(["{B}", "{B}{B}", "{B}{B}{B}"])("but not to a card of %s that only Treasures cast: the lands' mana takes nothing from it", (manaCost) => {
    const asked = later([...times(8, () => real("Secure the Wastes")), ...times(6, () => cheap("Mentor of the Meek")), ...times(8, () => cheap("Black Market Connections")), ...times(14, (i) => ({ ...spell(manaCost.length / 3, `Dark ${i}`), card: { ...spell(manaCost.length / 3, `Dark ${i}`).card, manaCost } }) as DeckCard), ...lands(28)]);
    const black = asked.filter((x) => x.left > 0 && x.drew.some((c) => c.startsWith("Dark ")) && x.drew.every((c) => c.startsWith("Dark ") || c === "Plains"));
    expect(black.filter((x) => x.why === null).length).toBeGreaterThan(20);
    expect(black.filter((x) => x.why === TAKES)).toEqual([]);
  });
  test("and to one the lands could cast only once their mana is no more than it costs", () => {
    const asked = later([...times(8, () => real("Secure the Wastes")), ...times(6, () => cheap("Mentor of the Meek")), ...times(8, () => cheap("Black Market Connections")), ...times(14, (i) => spell(2, `Bear ${i}`)), ...lands(28)]);
    const bear = asked.filter((x) => x.left > 0 && x.drew.some((c) => c.startsWith("Bear ")) && x.drew.every((c) => c.startsWith("Bear ") || c === "Plains"));
    // Three lands or more: one is spare. With one or two the Bear would take a Treasure more, or all there are would no longer cast it.
    expect(bear.filter((x) => x.left > 2 && x.why === null).length).toBeGreaterThan(5);
    for (const x of bear) if (x.left > 2) expect(x.why, JSON.stringify(x)).not.toBe(TAKES);
    expect(bear.filter((x) => x.why === TAKES).length).toBeGreaterThan(5);
  });
  test("a trigger that asks for mana as a land enters is paid beside a card only Treasures cast (Seer's Sundial)", () => {
    const deck = [...times(8, () => cheap("Seer's Sundial")), ...times(8, () => cheap("Black Market Connections")), ...times(12, (i) => ({ card: { ...spell(1 + (i % 3), `Dark ${i}`).card, manaCost: "{B}".repeat(1 + (i % 3)) }, tags: null }) as unknown as DeckCard), ...lands(32)];
    // Not on a turn that has another card in the hand: one of generic mana is one the lands' mana would cast.
    const hand = new Map<string, string[]>(), only = (e: Trace): boolean => hand.get(`${e.trial}|${e.turn}`)!.every((c) => /^(Dark|Plains)/.test(c));
    const pays = play(deck, { trials: 300, turns: 8, observe: (g) => { hand.set(`${g.trial}|${g.turn}`, g.hand.map((c) => c.name)); } }).filter((e) => e.kind === "pay" && e.clause === "Seer's Sundial#1" && only(e));
    expect(pays.filter((e) => e.event === 1).length).toBeGreaterThan(100);
    expect(pays.filter((e) => e.card === TAKES)).toEqual([]);
  });
  test("what the turn has tapped is read off its own steps, not off a look at what a payment would leave (Priest of Titania)", () => {
    // `memoCheck` throws where the sources kept as tapped are not those the turn's steps tap: a look left its own payment among them, and the order search then found no order where there was one (#2128).
    const elves = times(10, (i): DeckCard => { const d = spell(1, `Elf ${i}`); d.card = { ...d.card, typeLine: "Creature — Elf", manaCost: "{G}" } as never; return d; }), oxen = times(8, (i): DeckCard => { const d = spell(2, `Ox ${i}`); d.card = { ...d.card, typeLine: "Creature — Elf", manaCost: "{1}{W}" } as never; return d; });
    const ev = play([...times(4, () => cheap("Priest of Titania", 2)), ...times(8, () => cheap("Mentor of the Meek")), ...elves, ...oxen, ...times(8, (i) => { const d = spell(3, `Big ${i}`); d.card = { ...d.card, manaCost: "{2}{G}" } as never; return d; }), ...lands(12), ...lands(12, "Forest", "G")], { trials: 200, turns: 8, seed: 6, scalingLiteral: true });
    expect(ev.filter((e) => e.kind === "pay" && e.event === 1).length).toBeGreaterThan(50);
  });
  test("with Treasures the choice by the count is the search's, though the spells between two creatures are paid together (#2120)", () => {
    // `memoCheck` makes the choice both ways (`policy.ts`). Two decks of small spells drawn at random: with every spell of a set paid alone in the count's walk each has a set it calls unpaid that the turn pays.
    const COL = ["U", "G", "R"];
    for (const [from, seed] of [[-1642814366, 55], [-18224744, 56]] as const) {
      let q: number = from;
      const rn = (): number => { q = (q + 0x6d2b79f5) | 0; let x = Math.imul(q ^ (q >>> 15), 1 | q); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; }, ri = (n: number): number => Math.floor(rn() * n);
      const small = (name: string, typeLine: string): DeckCard => { const g = ri(2), k = ri(3), of = Array.from({ length: k }, () => COL[ri(3)]!), d = spell(Math.max(1, g + k), name); d.card = { ...d.card, typeLine, manaCost: g + k === 0 ? "{1}" : `${g ? "{1}" : ""}${of.map((c) => `{${c}}`).join("")}` } as never; return d; };
      ri(3);
      const deck = [...times(4, () => cheap("Priest of Titania")), ...times(4 + ri(5), () => cheap("Rapacious Dragon")), ...times(12, (i) => small(`Elf ${i}`, "Creature — Elf")), ...times(38, (i) => small(`Small ${i}`, "Sorcery")), ...lands(9 + ri(5), "Forest", "G"), ...lands(ri(12), "Island", "U"), ...lands(ri(12), "Mountain", "R")];
      expect(of(play(deck, { trials: 120, turns: 8, seed, scalingLiteral: true, castTriggerMana: true }), EV_SACRIFICE, TREASURE).length).toBeGreaterThan(20);
    }
  });
  test("an X past the cards of the library: a spell that makes tokens and then puts counters (United Front) makes them all", () => {
    // `castX` throws where the tokens made are not the X paid for.
    const casts = made([...times(3, () => real("United Front", { manaCost: "{X}{W}", manaValue: 1 })), ...lands(12)], "United Front", "Ally Token", { turns: 14 });
    expect(casts.filter((c) => c.n > 3).length).toBeGreaterThan(20);
  });
  test("one that asks for power 2 or less counts for nothing where the token is bigger than it prints (Dictate of Heliod, March of the Multitudes)", () => {
    const deck = [...times(8, () => real("March of the Multitudes", { manaCost: "{X}{W}", manaValue: 1 })), ...times(8, () => cheap("Mentor of the Meek")), ...times(6, () => cheap("Dictate of Heliod")), ...dear(8), ...lands(30)];
    // `castX` throws where a card is counted on and none is drawn.
    const casts = made(deck, "March of the Multitudes", "Soldier Token").filter((c) => c.out("Mentor of the Meek") > 0), big = casts.filter((c) => c.out("Dictate of Heliod") > 0);
    expect(big.length).toBeGreaterThan(20);
    for (const c of big) expect(c.n).toBeGreaterThanOrEqual(LEAST);
    expect(casts.filter((c) => c.out("Dictate of Heliod") === 0 && c.n < LEAST).length).toBeGreaterThan(20);
  });
  test("and one that asks for power 4 where something makes our creatures smaller (Heartless Summoning, Entreat the Angels)", () => {
    for (const name of ["Colossal Majesty", "Elemental Bond"]) {
      const casts = made([...times(8, () => real("Entreat the Angels", { manaCost: "{X}{W}", manaValue: 1 })), ...times(10, () => cheap(name)), ...times(5, () => cheap("Heartless Summoning")), ...dear(8), ...lands(28)], "Entreat the Angels", "Angel Token").filter((c) => c.out(name) > 0 && c.out("Angel Token") === 0), small = casts.filter((c) => c.out("Heartless Summoning") > 0);
      expect(small.length, name).toBeGreaterThan(20);
      for (const c of small) expect(c.n, name).toBeGreaterThanOrEqual(LEAST);
      expect(casts.filter((c) => c.out("Heartless Summoning") === 0 && c.n < LEAST).length, name).toBeGreaterThan(5);
    }
  });
  test.each([["Rapacious Dragon makes them", () => times(8, () => cheap("Rapacious Dragon"))], ["Black Market Connections makes them", () => times(6, () => cheap("Black Market Connections"))]] as [string, () => DeckCard[]][])("beside Treasures the mana is held back and paid, with a second X spell in the hand (%s)", (_what, makers) => {
    const casts = withMentors([...times(8, () => real("Secure the Wastes")), ...makers(), ...times(8, () => cheap("Mentor of the Meek")), ...dear(8), ...lands(28)]);
    // `castX` throws where the first card counted on is not drawn.
    const both = casts.filter((c) => c.treasures > 0 && c.second && c.mana >= 3);
    expect(both.length).toBeGreaterThan(5);
    for (const c of both) expect([c.n, c.cards], JSON.stringify(c)).toEqual(want(c.mana, c.mentors));
  });
  test("and what the cast itself sets off takes none of it: a card its token could now be given up for, with a Treasure", () => {
    // Village Rites waits for a creature to give up (the Mentor is too dear to be one) and for black mana: the first token is one, and a Treasure the other.
    const casts = withMentors([...times(8, () => real("Secure the Wastes")), ...times(8, () => cheap("Big Score")), ...times(8, () => real("Village Rites", { manaCost: "{1}{B}", manaValue: 2 })), ...times(6, () => real("Mentor of the Meek", { manaCost: "{4}", manaValue: 4 })), ...dear(4), ...lands(28)]);
    const waits = casts.filter((c) => c.treasures > 0 && c.mana >= 3 && c.rites);
    expect(waits.length).toBeGreaterThan(3);
    for (const c of waits) { expect(c.n, JSON.stringify(c)).toBe(want(c.mana, c.mentors)[0]); expect(c.cards, JSON.stringify(c)).toBeGreaterThan(0); }
  });
  test("a token it does not hear, or a card it cannot draw, holds no mana back (Entreat the Angels: power 4)", () => {
    const casts = made([...times(8, () => real("Entreat the Angels", { manaCost: "{X}{W}", manaValue: 1 })), ...times(8, () => real("Mentor of the Meek", { manaCost: "{40}", manaValue: 40 })), ...times(8, () => cheap("Mentor of the Meek")), ...lands(28)], "Entreat the Angels", "Angel Token").filter((c) => c.out("Mentor of the Meek") > 0);
    expect(casts.length).toBeGreaterThan(20);
    for (const c of casts) expect(c.n).toBeGreaterThanOrEqual(LEAST);
  });
  test("one that is asked once each turn holds back one mana, a library with no card none, and the end step before our turn none", () => {
    // The Mentor with "triggers only once each turn": no card of the decks asks so.
    const once = (): DeckCard => { const d = real("Mentor of the Meek"), u = (d.tags!.units as unknown as { trigger: Record<string, unknown> }[])[0]!; u.trigger = { ...u.trigger, oncePerTurn: true }; return d; };
    const casts = withMentors([...times(10, () => real("Secure the Wastes")), ...times(8, once), ...dear(12), ...lands(30)]).filter((c) => c.mentors === 1 && c.mana >= 3);
    expect(casts.length).toBeGreaterThan(30);
    for (const c of casts) expect([c.n, c.drawn], JSON.stringify(c)).toEqual([c.mana - 2, 1]);
    // Asked already for another token of the turn, it is asked no more: `castX` throws where it is counted on.
    const twice = play([...times(10, () => real("Secure the Wastes")), ...times(8, once), ...times(10, () => cheap("Raise the Alarm")), ...dear(4), ...lands(28)], { trials: 150 });
    expect(steps(twice, "Secure the Wastes#1").length).toBeGreaterThan(50);
    // One that gives life for the mana is no reason to hold any back.
    const life = (): DeckCard => { const d = real("Mentor of the Meek"), u = (d.tags!.units as unknown as { steps: { op: string }[] }[])[0]!; u.steps[0]!.op = "gain-life"; d.card = { ...d.card, name: "Mentor of Life", oracleText: d.card.oracleText!.replace("draw a card", "you gain 1 life") }; return d; };
    expect(plan(life()).run[0]).toMatchObject({ pay: { mana: "{1}" }, steps: [{ op: "gain-life" }] });
    // Beside one that draws, the mana held back is for the card alone.
    for (const others of [[], times(5, () => real("Mentor of the Meek"))]) {
      const beside = withMentors([...times(10, () => real("Secure the Wastes")), ...times(5, life), ...others, ...dear(10), ...lands(30)]).filter((c) => c.life > 0 && c.mana > 3 && (c.mentors > 0) === (others.length > 0));
      expect(beside.length).toBeGreaterThan(10);
      for (const c of beside) expect([c.n, c.cards], JSON.stringify(c)).toEqual(others.length === 0 ? [c.mana - 1, 0] : want(c.mana, c.mentors));
    }
    // Once the payments counted on are made, nothing is held back any more: with {X}{X} in the cost one mana can be over, and the other trigger has it.
    const two = withMentors([...times(10, () => real("Secure the Wastes", { manaCost: "{X}{X}{W}", manaValue: 1 })), ...times(5, life), ...times(5, () => real("Mentor of the Meek")), ...dear(8), ...lands(32)], { turns: 11 }).filter((c) => c.life === 1 && c.mentors === 1 && c.mana > 4 && (c.mana - 1) % 3 === 1);
    expect(two.length).toBeGreaterThan(5);
    for (const c of two) expect([c.cards, c.drawn], JSON.stringify(c)).toEqual([(c.mana - 2) / 3, (c.mana - 2) / 3 + 1]);
    // `castX` throws where a payment counted on is refused for the library.
    const small = withMentors([...times(5, () => real("Secure the Wastes")), ...times(4, () => real("Mentor of the Meek")), ...lands(9)], { turns: 14 });
    expect(small.filter((c) => c.drawn === 0 && c.n === c.mana - 1).length).toBeGreaterThan(5);
    const ev = play([...times(10, () => real("Secure the Wastes")), ...times(8, () => cheap("Mentor of the Meek")), ...times(8, () => real("Counterspell", { manaCost: "{2}", manaValue: 2 })), ...dear(4), ...lands(30)], { holdUp: "held", answers: new Set(["Counterspell"]), trials: 150 });
    let late = 0, ended = false;
    for (const e of ev) { if (e.kind === "emit" && e.event === EV_END_STEP) ended = true; else if (e.kind === "emit" && e.event === EV_UPKEEP) ended = false; else if (e.kind === "step" && e.clause === "Secure the Wastes#1" && ended) late++; }
    expect(late).toBeGreaterThan(5);
  });
  test("after the spells and the Clues of the turn", () => {
    let n = 0, was = "";
    walk(play([...secure(), ...times(10, () => cheap("Thraben Inspector")), ...bears(10), ...lands(28)], { trials: 100 }), (e, out) => {
      if (e.kind !== "step") return;
      const turn = `${e.trial}|${e.turn}`;
      if (e.clause === "Secure the Wastes#1") { n++; was = turn; expect(out(CLUE), turn).toBe(0); }
      else if (e.clause === DRAWN) expect(was).not.toBe(turn);
    });
    expect(n).toBeGreaterThan(30);
  });
  /** Smothering Abomination with "you lose 1 life" for the card its last ability draws: no card of the decks is one. */
  const hungry = (): DeckCard => { const d = cheap("Smothering Abomination"), u = (d.tags!.units as unknown as { clause: number; steps: { op: string }[] }[]).find((x) => x.clause === 4)!; u.steps[0]!.op = "lose-life"; d.card = { ...d.card, name: "Hungry Abomination", oracleText: d.card.oracleText!.replace("draw a card", "you lose 1 life") }; return d; };
  const counting = (): DeckCard => { const d = cheap("Colossal Majesty"), u = (d.tags!.units as unknown as { clause: number; header: { if?: unknown }; steps: { amount: unknown }[]; read: unknown }[]).find((x) => x.clause === 1)!; delete u.header.if; u.read = { complete: true, unread: [] }; u.steps[0]!.amount = { count: { type: "creature", control: "you" } }; d.card = { ...d.card, name: "Counting Majesty" }; return d; };
  test.each<[string, string, string, string, number]>([
    ["an ability of it gives one up", "Vampiric Rites", "Secure the Wastes", "Warrior Token", 1],
    ["its mana counts creatures", "Gaea's Cradle", "Secure the Wastes", "Warrior Token", 1],
    ["it draws a card for each creature (the Majesty's condition made its number: no card of the decks is one)", "Counting Majesty", "Secure the Wastes", "Warrior Token", 1],
    ["it asks for a creature of power 4, and the token is one", "Colossal Majesty", "Entreat the Angels", "Angel Token", 1],
    ["it asks for a creature of power 4, and the token is none", "Colossal Majesty", "Secure the Wastes", "Warrior Token", LEAST],
    ["an ability of it puts a counter on each creature, which gives nothing back", "Gavony Township", "Secure the Wastes", "Warrior Token", LEAST],
    ["it hears a creature enter, for a counter on each", "Cathars' Crusade", "Secure the Wastes", "Warrior Token", LEAST],
    ["it hears a creature enter", "Ajani's Welcome", "Secure the Wastes", "Warrior Token", 1],
    ["it makes us give one up, and draws for it", "Smothering Abomination", "Secure the Wastes", "Warrior Token", 1],
  ])("what counts as a use in play: %s (%s, %s)", (_what, name, x, token, least) => {
    const casts = made([...times(8, () => real(x, { manaCost: "{X}{W}", manaValue: 1 })), ...times(12, () => (name === "Gaea's Cradle" || name === "Gavony Township" ? real(name) : name === "Counting Majesty" ? counting() : cheap(name))), ...dear(6), ...lands(20), ...lands(8, "Swamp", "B")], x, token, { scalingLiteral: true, turns: 7 }).filter((c) => c.out(name) > 0);
    expect(casts.length).toBeGreaterThan(20);
    expect(Math.min(...casts.map((c) => c.n))).toBe(least);
  });
  test("one that only makes us give a creature up is none (Smothering Abomination, losing life for it)", () => {
    expect(plan(hungry()).run.map((d) => d.steps.map((x) => x.op))).toEqual([["sacrifice"], ["lose-life"]]);
    const deck = [...times(8, () => real("Secure the Wastes", { manaCost: "{X}{W}", manaValue: 1 })), ...times(10, hungry), ...dear(8), ...lands(28)];
    const casts = made(deck, "Secure the Wastes", "Warrior Token").filter((c) => c.out("Hungry Abomination") > 0);
    expect(casts.length).toBeGreaterThan(20);
    for (const c of casts) expect(c.n).toBeGreaterThanOrEqual(LEAST);
  });
  test("one that hears a creature enter once each turn is no use on a turn that made one", () => {
    // Ajani's Welcome with "triggers only once each turn": no card of the decks is one.
    const once = (): DeckCard => { const d = cheap("Ajani's Welcome"), u = (d.tags!.units as unknown as { trigger: Record<string, unknown> }[])[0]!; u.trigger = { ...u.trigger, oncePerTurn: true }; return d; };
    const alarm = new Set<string>(), seen = { fresh: 0, used: 0 };
    const ev = play([...times(8, () => real("Secure the Wastes")), ...times(8, once), ...times(8, () => cheap("Raise the Alarm")), ...dear(4), ...lands(28)], { trials: 1000 });
    walk(ev, (e, out, i) => {
      const turn = `${e.trial}|${e.turn}`;
      if (e.kind === "step" && e.clause === "Ajani's Welcome#1") alarm.add(turn);
      if (e.kind !== "step" || e.clause !== "Secure the Wastes#1" || out("Ajani's Welcome") !== 1) return;
      const n = upTo(ev, i, (x) => x.kind === "step" || x.turn !== e.turn || (x.kind === "emit" && x.event === EV_CAST)).rest.filter((x) => x.kind === "emit" && x.event === EV_CREATE_TOKEN).length;
      if (alarm.has(turn)) { seen.used++; expect(n, turn).toBeGreaterThanOrEqual(LEAST); } else if (n < LEAST) seen.fresh++;
    });
    expect(Math.min(seen.fresh, seen.used), JSON.stringify(seen)).toBeGreaterThan(5);
  });
  test("a permanent that asks for one creature of power 4 has no use for a second (Colossal Majesty, Entreat the Angels)", () => {
    const casts = made([...times(8, () => real("Entreat the Angels", { manaCost: "{X}{W}", manaValue: 1 })), ...times(12, () => cheap("Colossal Majesty")), ...dear(6), ...lands(28)], "Entreat the Angels", "Angel Token").filter((c) => c.out("Colossal Majesty") > 0), first = casts.filter((c) => c.out("Angel Token") === 0), more = casts.filter((c) => c.out("Angel Token") > 0);
    expect(first.filter((c) => c.n < LEAST).length).toBeGreaterThan(20);
    expect(more.length).toBeGreaterThan(20);
    for (const c of more) expect(c.n).toBeGreaterThanOrEqual(LEAST);
  });
  test("an instant takes the mana kept for an answer at the end step before our turn", () => {
    tokenCheck.xSpells = 0;
    const deck = [...secure(), ...times(8, () => real("Counterspell", { manaCost: "{2}", manaValue: 2 })), ...dear(12), ...lands(30)], kept = made(deck, "Secure the Wastes", "Warrior Token", { holdUp: "held", answers: new Set(["Counterspell"]) });
    expect(kept.length).toBeGreaterThan(30);
    expect(tokenCheck.xSpells).toBe(kept.length);
    let late = 0, ended = false;
    for (const e of play(deck, { holdUp: "held", answers: new Set(["Counterspell"]) })) { if (e.kind === "emit" && e.event === EV_END_STEP) ended = true; else if (e.kind === "emit" && e.event === EV_UPKEEP) ended = false; else if (e.kind === "step" && e.clause === "Secure the Wastes#1" && ended) late++; }
    expect(late).toBeGreaterThan(5);
  });
});

describe("activate only if you created a token this turn (Idol of Oblivion)", () => {
  const idol = (): DeckCard => cheap("Idol of Oblivion");
  test("it draws only on a turn that made one, and once a turn for each", () => {
    let n = 0, idle = 0;
    const made = new Set<string>(), ev = play([...times(8, idol), ...times(8, () => cheap("Raise the Alarm", 2)), ...dear(12), ...lands(28)]);
    for (const e of ev) {
      const turn = `${e.trial}|${e.turn}`;
      if (e.kind === "emit" && e.event === EV_CREATE_TOKEN) made.add(turn);
      if (e.kind === "step" && e.clause === "Idol of Oblivion#1") { n++; expect(made.has(turn), turn).toBe(true); }
    }
    walk(ev, (e, out) => { if (e.kind === "emit" && e.event === EV_DRAW && out("Idol of Oblivion") > 0 && !made.has(`${e.trial}|${e.turn}`)) idle++; });
    expect(Math.min(n, idle)).toBeGreaterThan(50);
  });
  test("it is not run without the option, and named", () => {
    expect(plan(real("Idol of Oblivion"), [], false).reasons.get(1)).toBe("limits: a token made this turn (engine)");
    expect(plan(real("Idol of Oblivion")).run.map((d) => d.clause)).toContain(1);
  });
});

describe("a Clue put into a graveyard (#2122)", () => {
  test("the clause asks for a Clue, not for a creature; one that names no subtype, or a creature's, asks for a creature still", () => {
    const heard = (name: string, clause: number, over?: object): string[] => {
      const d = structuredClone(plan(real(name)).run.find((x) => x.clause === clause)!), cards = [tokenCardOf("clue"), tokenCardOf("food"), tokenCardOf(`creature:${JSON.stringify([["creature"], ["elf"], ["G"], 1, 1, []])}`), { card: { ...tokenCardOf("clue").card, name: "Elf Song", typeLine: "Kindred Enchantment — Elf" }, tags: null } as unknown as DeckCard];
      if (over !== undefined) d.filter = { ...d.filter, ...over } as never;
      return [...hearing([d], cards.map((c) => [c.card.name, c] as const)).get(d)!.flatMap((s) => (s === undefined ? [] : [...s]))];
    };
    expect(heard("Teysa, Opulent Oligarch", 3)).toEqual([CLUE]);
    expect(heard("Teysa, Opulent Oligarch", 3, { subtype: ["aura", "food"] })).toEqual([FOOD]);
    expect(heard("Teysa, Opulent Oligarch", 3, { subtype: "elf" })).toEqual(["Elf Token"]);
    expect(heard("Teysa, Opulent Oligarch", 3, { subtype: undefined })).toEqual(["Elf Token"]);
  });
  test("Teysa makes a Spirit for a Clue, once a turn", () => {
    let turn = "", n = 0, again = 0;
    walk(play([...times(8, () => real("Teysa, Opulent Oligarch", { manaCost: "{1}", manaValue: 1, typeLine: "Creature — Human Advisor" })), ...times(12, () => cheap("Thraben Inspector")), ...lands(28)]), (e, out) => {
      if (e.kind !== "emit" || out("Teysa, Opulent Oligarch") !== 1) return;
      const now = `${e.trial}|${e.turn}`;
      if (e.event === EV_CREATE_TOKEN && e.card === "Spirit Token") { expect(now).not.toBe(turn); turn = now; n++; } else if (e.event === EV_SACRIFICE && e.card === CLUE && now === turn) again++;
    });
    expect(Math.min(n, again)).toBeGreaterThan(10);
  });
});

describe("a check only looks", () => {
  /** Clues, Treasures and X spells beside held answers, some too dear to be kept for: what a check asks of the reserve is said of the turn (`underReserved`, `firstHeldSeen`). */
  const deck = (): DeckCard[] => [...times(6, () => cheap("Thraben Inspector")), ...times(4, () => cheap("Rapacious Dragon", 2)), ...times(3, () => real("Secure the Wastes")), ...times(6, () => cheap("Idol of Oblivion")), ...times(4, () => cheap("Raise the Alarm")), ...times(4, () => real("Counterspell", { manaCost: "{2}", manaValue: 2 })), ...times(6, () => real("Counterspell", { name: "Dear Answer", manaCost: "{5}", manaValue: 5 })), ...bears(3), ...lands(24)];
  const answers = { holdUp: "held", answers: new Set(["Counterspell", "Dear Answer"]), doNothing: "perGame", trials: 300, memoCheck: false } as Partial<LegacyOptions>;
  const whole = (extra: Partial<LegacyOptions>): string => { const ev: Trace[] = []; const r = simulateLegacy(deck(), { answers: new Set<string>(), protection: new Set<string>(), trials: 100, turns: 9, seed: 5, holdUp: 0, mulligan: false, tokens: true, ...extra, clauseTrace: (e) => ev.push(e) }); return JSON.stringify([r, ev]); };
  test.each([["with nothing held", { trials: 100 }], ["with answers held", answers]] as [string, Partial<LegacyOptions>][])("the game and all that is said of it are the same with each check on and with none, %s", (_what, extra) => {
    const was = CHECKS.map((c) => c.on), moved: string[] = [];
    try {
      for (const c of CHECKS) c.on = false;
      const none = whole(extra);
      for (const [name, c] of Object.entries({ countCheck, extraCheck, boardCheck, zoneCheck, heldUpCheck, tokenCheck })) { c.on = true; if (whole(extra) !== none) moved.push(name); c.on = false; }
      if (whole({ ...extra, memoCheck: true }) !== none) moved.push("memoCheck");
    } finally { CHECKS.forEach((c, i) => { c.on = was[i]!; }); }
    expect(moved).toEqual([]);
  });
});

test("the hand is counted right as a spell's sacrifices ask what the turn still plans (`countCheck`: the spell is in no zone then)", () => {
  // Tablet of Epityr asks for {1} as the Thopter goes, so the plan is made while Bankrupt in Blood is being paid for, and it asks a card that counts islands (Flow of Knowledge) how many it would leave in the hand.
  const all = { ...fx, ...rows("board-count-cards") }, flow = structuredClone(all["Flow of Knowledge"]) as DeckCard;
  flow.card = { ...flow.card, manaCost: "{1}", manaValue: 1 } as never;
  const ev = play([...times(10, () => cheap("Whirler Rogue")), ...times(10, () => cheap("Bankrupt in Blood")), ...times(8, () => cheap("Tablet of Epityr")), ...times(8, () => structuredClone(flow)), ...dear(4), ...lands(24, "Island", "U")], { trials: 100 });
  expect(of(ev, EV_CAST, "Bankrupt in Blood").length).toBeGreaterThan(50);
  expect(steps(ev, "Tablet of Epityr#1").length).toBeGreaterThan(20);
});

describe("a payment the count answers", () => {
  const clues = (): DeckCard[] => times(10, () => cheap("Thraben Inspector"));
  // Each is asked in full beside it while a check is on, and throws where that says no.
  const decks: [string, () => DeckCard[], Partial<LegacyOptions>][] = [
    ["an ability that asks for mana", () => [...clues(), ...times(10, () => cheap("Dawn of Hope")), ...dear(10), ...lands(28)], {}],
    ["one that taps, and only on a turn that made a token", () => [...clues(), ...times(8, () => cheap("Idol of Oblivion")), ...bears(10), ...lands(28)], {}],
    ["Treasures", () => [...clues(), ...times(6, () => cheap("Dawn of Hope")), ...times(6, () => cheap("Long-Bodied Grey Dog", 2)), ...bears(8), ...lands(28)], {}],
    ["mana kept for an answer", () => [...clues(), ...times(8, () => cheap("Dawn of Hope")), ...times(6, () => real("Counterspell", { manaCost: "{2}", manaValue: 2 })), ...bears(8), ...lands(28)], { holdUp: "held", answers: new Set(["Counterspell"]) }],
    ["Foods beside the Clues, and what pays for the sacrifice of each", () => [...clues(), ...times(5, () => cheap("Academy Manufactor")), ...times(5, () => cheap("Rapacious Guest")), ...times(4, () => cheap("Ulvenwald Mysteries")), ...dear(6), ...lands(28)], {}],
    ["a ritual and what it pays for", () => [...clues(), ...times(10, () => cheap("Dark Ritual")), ...times(12, (i) => spell(4 + (i % 3), `Six ${i}`)), ...lands(24, "Swamp", "B")], {}],
    ["Foods and nothing that pays for them", () => [...clues(), ...times(8, () => cheap("Killer Service")), ...dear(10), ...lands(28)], {}],
    ["a Food worth more than a Clue (each Dawn of Hope, {2}: a card for the life)", () => [...times(6, () => cheap("Thraben Inspector")), ...times(8, () => cheap("Killer Service")), ...times(12, () => cheap("Dawn of Hope")), ...dear(6), ...lands(30)], { turns: 11 }],
    ["a commander that waits for its mana", () => [...clues(), ...dear(20), ...lands(30)], { alsoPrice: [spell(5, "Boss")] }],
  ];
  test.each(decks)("is the play without the checks too, with %s in the deck", (_what, deck, extra) => {
    settleCheck.sure = 0;
    const checked = play(deck(), { trials: 200, ...extra });
    expect(settleCheck.sure).toBeGreaterThan(100);
    for (const c of CHECKS) c.on = false;
    let plain: Trace[];
    // With the checks on, what a crack sets off is always read.
    try { plain = play(deck(), { trials: 200, memoCheck: false, ...extra }); } finally { for (const c of CHECKS) c.on = true; }
    expect(plain).toEqual(checked);
  });
});
