/** EXTRA COSTS PAID (#1993, option `extraCosts`; owner rulings 2026-12-21 to 2026-12-23): a spell's additional cost is checked before the cast and paid exactly once, between the mana and the cast (CR 601.2h, 601.2i); a card whose cost cannot be paid, or of which nothing would run but the cost, waits in the hand.
 *  Real rows from Mongo at DERIVE 638 (`__fixtures__/extra-cost-cards.json`), some with their mana cost changed so the games reach them. `extraCheck` is on in every game: it throws on a costed cast with no payment, a second one or one of the wrong size. */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { DeckCard } from "../../types.js";
import { manaTags } from "../../mana-test-support.js";
import rampColour from "../../ramp-colour.fixtures.json" with { type: "json" };
import { EV_CAST, EV_DIES, EV_DISCARD, EV_DRAW, EV_ENTERS, EV_LAND_PLAY, EV_LEAVES, EV_LOSE_LIFE, EV_SACRIFICE } from "./events.js";
import { boardCheck, extraCheck, simulateLegacy, zoneCheck, type ExtraPayment, type LegacyOptions } from "./legacy.js";

const fx = JSON.parse(readFileSync(new URL("./__fixtures__/extra-cost-cards.json", import.meta.url), "utf8")) as Record<string, unknown>;
const activation = JSON.parse(readFileSync(new URL("./__fixtures__/activation-cards.json", import.meta.url), "utf8")) as Record<string, unknown>;
const half = JSON.parse(readFileSync(new URL("./__fixtures__/half-cards.json", import.meta.url), "utf8")) as Record<string, unknown>;
const real = (n: string, over: Record<string, unknown> = {}): DeckCard => { const d = structuredClone(fx[n]) as DeckCard; d.card = { ...d.card, ...over } as never; return d; };
const free = (n: string): DeckCard => real(n, { manaCost: "{0}", manaValue: 0 });
const times = (n: number, f: (i: number) => DeckCard): DeckCard[] => Array.from({ length: n }, (_, i) => f(i));
const basic = (name: string, c: string): DeckCard => ({ card: { name, typeLine: `Basic Land — ${name}`, oracleText: `({T}: Add {${c}}.)`, keywords: [], colors: [], colorIdentity: [c], producedMana: [c], manaValue: 0, manaCost: "", layout: "normal" }, tags: null }) as unknown as DeckCard;
const mountains = (n: number): DeckCard[] => times(n, () => basic("Mountain", "R"));
const vanilla = (mv: number, typeLine = "Creature — Bear", name = `Vanilla ${mv}`): DeckCard => ({ card: { name, typeLine, oracleText: "", keywords: [], colors: [], colorIdentity: [], manaValue: mv, manaCost: `{${mv}}`, power: "1", toughness: "1", layout: "normal" }, tags: manaTags([]) }) as unknown as DeckCard;

type Trace = Parameters<NonNullable<LegacyOptions["clauseTrace"]>>[0];
/** The bit of a `discard` trace event that says the card paid for a spell. */
const COST = 8;
const play = (deck: DeckCard[], extra: Partial<LegacyOptions> = {}): { ev: Trace[]; res: ReturnType<typeof simulateLegacy> } => {
  const ev: Trace[] = [];
  const res = simulateLegacy(deck, { answers: new Set<string>(), protection: new Set<string>(), trials: 40, turns: 6, seed: 5, holdUp: 0, mulligan: false, memoCheck: true, doNothing: "perGame", extraCosts: true, clauseTrace: (e) => ev.push(e), ...extra } as LegacyOptions);
  return { ev, res };
};
const casts = (ev: Trace[], card: string): Trace[] => ev.filter((e) => e.kind === "emit" && e.event === EV_CAST && e.card === card);
const costs = (ev: Trace[]): Trace[] => ev.filter((e) => e.kind === "discard" && (e.event & COST) !== 0);

beforeAll(() => { extraCheck.on = true; boardCheck.on = true; zoneCheck.on = true; });
afterAll(() => { extraCheck.on = false; boardCheck.on = false; zoneCheck.on = false; });

describe("a discard", () => {
  test("Thrill of Possibility: one card is discarded for each cast, before the cast, and two are drawn after it", () => {
    const { ev } = play([...times(12, () => real("Thrill of Possibility")), ...mountains(28)]);
    expect(casts(ev, "Thrill of Possibility").length).toBeGreaterThan(40);
    const line = ev.filter((e) => (e.kind === "discard" && (e.event & COST) !== 0) || (e.kind === "emit" && (e.event === EV_CAST || e.event === EV_DISCARD || (e.event === EV_DRAW && e.hand > 0))));
    line.forEach((e, i) => {
      if (e.kind !== "emit" || e.event !== EV_CAST) return;
      expect([line[i - 2]!.kind, line[i - 1]!.event]).toEqual(["discard", EV_DISCARD]);
      expect(line[i - 1]!.card).toBe(line[i - 2]!.card);
    });
    expect(costs(ev)).toHaveLength(casts(ev, "Thrill of Possibility").length);
  });
  test("with no other card in the hand it stays there: a deck of nine free Thrills casts four and keeps the last", () => {
    const { ev } = play(times(9, () => free("Thrill of Possibility")), { trials: 5, turns: 4 });
    for (let t = 0; t < 5; t++) expect([casts(ev, "Thrill of Possibility").filter((e) => e.trial === t).length, costs(ev).filter((e) => e.trial === t).length], `trial ${t}`).toEqual([4, 4]);
  });
  test("Cathartic Reunion: two cards a cast", () => {
    const { ev } = play([...times(10, () => real("Cathartic Reunion")), ...mountains(30)]);
    expect(casts(ev, "Cathartic Reunion").length).toBeGreaterThan(20);
    expect(costs(ev)).toHaveLength(2 * casts(ev, "Cathartic Reunion").length);
  });
  test("Magmatic Insight: only a land pays, and it is not cast from a hand without one", () => {
    const { ev } = play([...times(20, () => free("Magmatic Insight")), ...times(16, () => vanilla(9)), ...mountains(6)]);
    expect(costs(ev).length).toBeGreaterThan(10);
    expect(new Set(costs(ev).map((e) => e.card))).toEqual(new Set(["Mountain"]));
    expect(costs(ev)).toHaveLength(casts(ev, "Magmatic Insight").length);
    expect(play([...times(20, () => free("Magmatic Insight")), ...times(20, () => vanilla(9))]).ev.filter((e) => e.kind === "emit" && e.event === EV_CAST)).toEqual([]);
  });
  test("a permanent that is no draw is cast after the plain spells, one at a time, its discard paid; it is a plain spell of the row", () => {
    const { ev, res } = play([...times(12, () => real("Mardu Outrider", { manaCost: "{1}", manaValue: 1 })), ...times(8, () => vanilla(2)), ...mountains(20)]);
    const mine = casts(ev, "Mardu Outrider");
    expect(mine.length).toBeGreaterThan(40);
    expect(costs(ev)).toHaveLength(mine.length);
    for (const c of mine) { const at = ev.indexOf(c); expect(ev.slice(at).some((e) => e.trial === c.trial && e.turn === c.turn && e.kind === "emit" && e.event === EV_CAST && e.card === "Vanilla 2")).toBe(false); }
    const plain = res.plainCast!.reduce((n, row) => n + row.reduce((m, games, k) => m + (games ?? 0) * k, 0), 0);
    expect(plain).toBeGreaterThan(0);
  });
  test("the hold-up arm casts Thrill at the end step before our turn, and pays there too", () => {
    const answer = vanilla(1, "Instant", "Answer");
    const { ev } = play([...times(10, () => real("Thrill of Possibility")), ...times(8, () => answer), ...mountains(22)], { holdUp: "held", answers: new Set(["Answer"]), turns: 7 });
    expect(casts(ev, "Thrill of Possibility").length).toBeGreaterThan(20);
    expect(costs(ev)).toHaveLength(casts(ev, "Thrill of Possibility").length);
  });
});

describe("which card pays, and when it may", () => {
  test("the discard is the cleanup's choice: the dearest nonland of the hand, wherever it stands", () => {
    // No land and nothing else to cast, so the hand is the opening one, the draws in library order, less what was cast and discarded.
    const open = new Map<number, { hand: string[]; library: string[] }>();
    const { ev } = play([...times(14, () => free("Thrill of Possibility")), ...times(13, () => vanilla(9)), ...times(13, () => vanilla(2))], { observeOpen: (g) => open.set(g.trial, { hand: [...g.hand], library: [...g.library] }) });
    let dear = 0, passed = 0;
    for (const e of ev) {
      const g = open.get(e.trial)!, gone = (n: string): void => { g.hand.splice(g.hand.indexOf(n), 1); };
      if (e.kind === "emit" && e.event === EV_DRAW) g.hand.push(g.library.shift()!);
      else if (e.kind === "emit" && (e.event === EV_CAST || e.event === EV_DISCARD)) gone(e.card);
      else if (e.kind === "discard" && (e.event & COST) !== 0) {
        if (g.hand.includes("Vanilla 9")) { dear++; if (g.hand.find((n) => n.startsWith("Vanilla")) !== "Vanilla 9") passed++; expect(e.card).toBe("Vanilla 9"); }
      }
    }
    expect(dear).toBeGreaterThan(20);
    expect(passed).toBeGreaterThan(5);
  });
  test("at the end step before our turn too: with no other card in the hand it stays there", () => {
    // 41 cards and each cast takes two and draws two: the last one is left alone when the library is empty, a Thrill, for the Answers are discarded first.
    const { ev } = play([...times(35, () => free("Thrill of Possibility")), ...times(6, () => vanilla(1, "Instant", "Answer"))], { holdUp: "held", answers: new Set(["Answer"]) });
    expect(costs(ev)).toHaveLength(casts(ev, "Thrill of Possibility").length);
  });
  test("a land pays only when the turn's land is down: a drawn land is played first (`extraCheck` throws otherwise)", () => {
    const archivist = structuredClone(activation["Archivist"]) as DeckCard;
    archivist.card = { ...archivist.card, manaCost: "{0}", manaValue: 0, keywords: ["Haste"] } as never;
    const { ev } = play([...times(12, () => archivist), ...times(16, () => free("Magmatic Insight")), ...mountains(12)], { turns: 8 });
    expect(casts(ev, "Magmatic Insight").length).toBeGreaterThan(20);
    expect(costs(ev)).toHaveLength(casts(ev, "Magmatic Insight").length);
  });
  /** `base` with Thrill's cost printed above its text (hand-made: no permanent of the corpus that ramps or fixes prints one). */
  const costed = (base: DeckCard, name: string): DeckCard => {
    const d = structuredClone(base), t = real("Thrill of Possibility"), { costAbilities: _c, ...pay } = t.tags!.units![0]! as never as Record<string, unknown>;
    d.card = { ...d.card, name, manaCost: "{1}", manaValue: 1, oracleText: `As an additional cost to cast this spell, discard a card.\n${d.card.oracleText}` } as never;
    d.tags = { ...d.tags!, units: [pay, ...d.tags!.units!.map((u) => ({ ...u, clause: u.clause + 1 }))], abilities: d.tags!.abilities.map((a) => ({ ...a, clause: (a as { clause: number }).clause + 1 })) } as never;
    return d;
  };
  const omen = structuredClone((rampColour as unknown as Record<string, unknown>)["Prismatic Omen"] ?? (rampColour as unknown as { cards: Record<string, unknown> }).cards["Prismatic Omen"]) as DeckCard;
  test.each([["the ramp step", costed(real("Sol Ring"), "Toll Ring")], ["the fixer step", costed(omen, "Toll Omen")]])("%s pays: one discard a cast, right before it", (_n, dc) => {
    const { ev } = play([...times(10, () => structuredClone(dc)), ...times(10, () => vanilla(9)), ...mountains(20)]);
    const mine = casts(ev, dc.card.name);
    expect(mine.length).toBeGreaterThan(20);
    for (const c of mine) { const at = ev.indexOf(c); expect([ev[at - 1]!.event, ev[at - 2]!.kind, ev[at - 2]!.event]).toEqual([EV_DISCARD, "discard", COST]); }
    expect(costs(ev)).toHaveLength(mine.length);
  });
});

/** The library in the order it was dealt, the battlefield and the hand of every game, kept from the trace alone: `see` is called with each sacrifice, the names on the battlefield as it is made (the victim among them) and the turn's events before it. */
const sacrifices = (ev: readonly Trace[]): { victim: string; field: string[]; e: Trace }[] => {
  const out: { victim: string; field: string[]; e: Trace }[] = [], fields = new Map<number, string[]>();
  for (const e of ev) {
    if (e.kind !== "emit") continue;
    let f = fields.get(e.trial); if (f === undefined) fields.set(e.trial, f = []);
    if (e.event === EV_ENTERS) f.push(e.card);
    else if (e.event === EV_SACRIFICE) out.push({ victim: e.card, field: [...f], e });
    else if (e.event === EV_LEAVES) f.splice(f.indexOf(e.card), 1);
  }
  return out;
};
const swamps = (n: number): DeckCard[] => times(n, () => basic("Swamp", "B"));
const cheap = (mv: number, name: string, typeLine = "Creature — Bear"): DeckCard => { const v = vanilla(mv, typeLine, name); v.card = { ...v.card, manaCost: `{${mv}}` } as never; return v; };
const elf = (): DeckCard => { const d = structuredClone((rampColour as unknown as Record<string, unknown>)["Llanowar Elves"]) as DeckCard; d.card = { ...d.card, manaCost: "{0}", manaValue: 0 } as never; return d; };
/** A creature with a mana ability the ramp step does not read ("Sacrifice this creature: Add {B}."): a mana source all the same. */
const altar = (): DeckCard => { const d = cheap(1, "Altar"); d.tags = { ...d.tags!, units: [{ clause: 1, kind: "activated", cost: { sacrifice: [{ amount: "1", subject: { self: true } }] }, mana: true, steps: [{ op: "add-mana" }], read: { complete: true, unread: [] } }] } as never; return d; };
/** `base` with the additional cost of `from` printed in place of its own (hand-made). */
const withCostOf = (base: string, from: string, over: Record<string, unknown> = {}, subject: Record<string, unknown> = {}): DeckCard => {
  const d = real(base, over), pay = structuredClone(real(from).tags!.units![0]!.additional!);
  Object.assign(pay.sacrifice![0]!.subject, subject);
  d.card = { ...d.card, oracleText: d.card.oracleText!.replace(/^[^\n]*/, real(from).card.oracleText!.split("\n")[0]!) } as never;
  d.tags = { ...d.tags!, units: d.tags!.units!.map((u) => (u.additional === undefined ? u : { ...u, additional: pay })) } as never;
  return d;
};

describe("a sacrifice", () => {
  test("Village Rites takes the 1-drop, never the 3-drop, the mana dork, the land or the commander; it dies before the cast, and two cards are drawn", () => {
    const boss = cheap(1, "Boss");
    const { ev } = play([...times(12, () => real("Village Rites")), ...times(5, () => cheap(1, "One")), ...times(5, () => cheap(2, "Two")), ...times(4, () => cheap(3, "Three")), ...times(4, elf), ...swamps(16)], { alsoPrice: [boss], trials: 80, turns: 7 });
    const cast = casts(ev, "Village Rites"), sac = sacrifices(ev);
    expect(cast.length).toBeGreaterThan(60);
    expect(sac).toHaveLength(cast.length);
    expect(new Set(sac.map((s) => s.victim))).toEqual(new Set(["One", "Two"]));
    let choice = 0;
    for (const s of sac) if (s.field.includes("One")) { if (s.field.includes("Two")) choice++; expect(s.victim, `trial ${s.e.trial} T${s.e.turn}`).toBe("One"); }
    expect(choice).toBeGreaterThan(5);
    for (const n of ["Three", "Llanowar Elves", "Boss"]) expect(sac.filter((s) => s.field.includes(n)).length, n).toBeGreaterThan(3);
    for (const c of cast) expect(ev.slice(ev.indexOf(c) - 3, ev.indexOf(c)).map((e) => e.event)).toEqual([EV_SACRIFICE, EV_LEAVES, EV_DIES]);
    expect(ev.filter((e) => e.kind === "step" && e.clause === "Village Rites#2")).toHaveLength(cast.length);
  });
  test("with none it waits, though a 3-drop, a dork, another mana source and the commander are out", () => {
    // The 1-drop that keeps the deck from being hopeless costs blue, and nothing makes it.
    const blue = cheap(1, "Blue"); blue.card = { ...blue.card, manaCost: "{U}{U}", manaValue: 2 } as never;
    const { ev, res } = play([...times(12, () => real("Village Rites")), blue, ...times(6, () => cheap(3, "Three")), ...times(2, elf), ...times(4, altar), ...swamps(17)], { alsoPrice: [cheap(1, "Boss")], reportUnhandled: true });
    expect(ev.some((e) => e.kind === "emit" && e.event === EV_ENTERS && e.card === "Altar")).toBe(true);
    expect(ev.filter((e) => e.kind === "emit" && e.event === EV_ENTERS && e.card === "Three").length).toBeGreaterThan(20);
    expect(casts(ev, "Village Rites")).toEqual([]);
    expect(res.unhandled!.filter((u) => u.card === "Village Rites")).toEqual([]);
  });
  test("a deck that holds nothing to sacrifice never casts it, and the list says why; one other creature is enough", () => {
    const row = (deck: DeckCard[], card: string): [number, string][] => play(deck, { trials: 1, turns: 1, reportUnhandled: true }).res.unhandled!.filter((u) => u.card === card).map((u) => [u.clause, u.reason]);
    const NOTHING = "declined: the deck holds nothing the pilot would sacrifice for it";
    const rest = [...times(8, () => cheap(3, "Three")), ...times(4, elf), ...swamps(20)];
    expect(row([real("Village Rites"), ...rest], "Village Rites")).toEqual([[1, NOTHING], [2, `whole-card: ${NOTHING}`]]);
    expect(row([real("Village Rites"), cheap(2, "Two"), ...rest], "Village Rites")).toEqual([]);
    // Its own card is no victim of it, another copy is.
    const small = (): DeckCard => real("Vile Mutilator", { manaCost: "{1}", manaValue: 1 });
    expect(row([small(), ...rest], "Vile Mutilator").find((r) => r[0] === 1)).toEqual([1, NOTHING]);
    expect(row([small(), small(), ...rest], "Vile Mutilator").find((r) => r[0] === 1)).toBeUndefined();
  });
  test("such a card is no card we can cast: a hand of it alone is no keep", () => {
    const sizes = (extra: DeckCard[]): Set<number> => { const s = new Set<number>(); play([...times(12, () => real("Village Rites")), ...times(10, () => vanilla(6)), ...extra, ...swamps(18)], { mulligan: true, turns: 1, observeOpen: (g) => s.add(g.hand.length) }); return s; };
    expect(sizes([])).toEqual(new Set([6]));
    expect(sizes([cheap(2, "Two")]).has(7)).toBe(true);
  });
  test("Vile Mutilator is cast for its body, one creature a cast, and is never its own victim", () => {
    const small = (): DeckCard => real("Vile Mutilator", { manaCost: "{1}", manaValue: 1 });
    const { ev } = play([...times(8, small), ...times(12, () => cheap(1, "One")), ...swamps(20)]);
    expect(casts(ev, "Vile Mutilator").length).toBeGreaterThan(30);
    expect(sacrifices(ev)).toHaveLength(casts(ev, "Vile Mutilator").length);
    expect(casts(play([...times(20, small), ...swamps(20)]).ev, "Vile Mutilator"), "no creature ever comes out to pay for the first").toEqual([]);
  });
  test("Diabolic Intent pays in the tutor step", () => {
    const { ev } = play([...times(8, () => real("Diabolic Intent")), ...times(14, () => cheap(1, "One")), ...swamps(18)]);
    expect(casts(ev, "Diabolic Intent").length).toBeGreaterThan(20);
    expect(sacrifices(ev)).toHaveLength(casts(ev, "Diabolic Intent").length);
    expect(ev.filter((e) => e.kind === "step" && e.clause === "Diabolic Intent#2" && e.card === "search")).toHaveLength(casts(ev, "Diabolic Intent").length);
  });
  test("a card that sacrifices itself for a land goes last among equals (Wayfarer's Bauble), and first when it is the cheaper one", () => {
    const rites = (): DeckCard => withCostOf("Village Rites", "Deadly Dispute", { manaCost: "{0}", manaValue: 0 });
    // Of the sacrifices with both on the battlefield, those that paid for the spell: it is cast right after its victim left.
    const paid = (mv: number): Set<string> => {
      const { ev } = play([...times(10, rites), ...times(8, () => structuredClone(activation["Wayfarer's Bauble"]) as DeckCard), ...times(8, () => cheap(mv, "Trinket", "Artifact")), ...swamps(10)], { trials: 600 });
      const both = sacrifices(ev).filter((s) => s.field.includes("Trinket") && s.field.includes("Wayfarer's Bauble") && ev[ev.indexOf(s.e) + 3]?.event === EV_CAST);
      expect(both.length).toBeGreaterThan(10);
      return new Set(both.map((s) => s.victim));
    };
    expect(paid(1)).toEqual(new Set(["Trinket"]));
    expect(paid(2)).toEqual(new Set(["Wayfarer's Bauble"]));
  });
  test("a skipped death trigger is refused in a deck that pays with creatures, so the half-card guard has nothing to throw at", () => {
    const watcher = (): DeckCard => {
      const d = structuredClone(half["Staff of Nin"]) as DeckCard;
      d.card = { ...d.card, name: "Watcher", typeLine: "Creature", power: "1", toughness: "1", manaCost: "{1}", manaValue: 1, oracleText: "At the beginning of your upkeep, draw a card.\nWhenever another creature you control dies, you lose 1 life." } as never;
      d.tags = { ...d.tags!, units: [d.tags!.units!.find((u) => u.clause === 1)!, { clause: 2, kind: "triggered", trigger: { events: ["dies"], actor: "you" }, steps: [{ op: "lose-life", amount: { fixed: 1 } }], read: { complete: false, unread: ["cond: trigger"] } }] } as never;
      return d;
    };
    const deck = [...times(12, () => real("Village Rites")), ...times(12, watcher), ...swamps(16)];
    const { ev, res } = play(deck, { halfCards: true, reportUnhandled: true });
    expect(sacrifices(ev).length).toBeGreaterThan(20);
    expect(new Set(res.unhandled!.filter((u) => u.card === "Watcher").map((u) => u.clause))).toEqual(new Set([1, 2]));
  });
  test("the printed words hold: a legendary creature, a nontoken one", () => {
    const only = (subject: Record<string, unknown>): Set<string> => new Set(sacrifices(play([...times(12, () => withCostOf("Village Rites", "Village Rites", {}, subject)), ...times(6, () => cheap(1, "Plain")), ...times(6, () => cheap(2, "Legend", "Legendary Creature — Bear")), ...swamps(16)]).ev).map((s) => s.victim));
    expect(only({ legendary: true })).toEqual(new Set(["Legend"]));
    expect(only({ token: false }).has("Plain")).toBe(true);
    expect(only({ token: true })).toEqual(new Set());
  });
  test("at the end step before our turn too, and the reserve is asked again after it (`memoCheck`)", () => {
    const answer = vanilla(1, "Instant", "Answer"); answer.card = { ...answer.card, manaCost: "{B}" } as never;
    const { ev } = play([...times(10, () => real("Village Rites", { manaCost: "{1}{B}", manaValue: 2 })), ...times(10, () => cheap(1, "One")), ...times(6, () => answer), ...swamps(20)], { holdUp: "held", answers: new Set(["Answer"]), turns: 7, trials: 80 });
    expect(casts(ev, "Village Rites").length).toBeGreaterThan(40);
    expect(sacrifices(ev)).toHaveLength(casts(ev, "Village Rites").length);
  });
});

/** A commander that is never cast (mana value 15), of the colours given. */
const boss = (...colours: string[]): DeckCard => { const v = vanilla(15, "Legendary Creature — Bear", `Boss ${colours.join("")}`); v.card = { ...v.card, colorIdentity: colours } as never; return v; };
const act = (n: string, over: Record<string, unknown> = {}): DeckCard => { const d = structuredClone(fx[n] ?? activation[n]) as DeckCard; d.card = { ...d.card, ...over } as never; return d; };
/** Every use of the clause: the life paid for it (the loss right before its first step, 0 when there is none) and our life after the payment. */
const uses = (ev: readonly Trace[], clause: string): { paid: number; life: number; e: Trace }[] => ev.flatMap((e, i) => {
  if (e.kind !== "step" || e.clause !== clause) return [];
  const was = ev[i - 1], before = ev[i - 2];
  const lost = was !== undefined && was.kind === "emit" && was.event === EV_LOSE_LIFE && was.trial === e.trial ? (before !== undefined && before.trial === e.trial ? before.life : 40) - was.life : 0;
  return [{ paid: lost, life: e.life, e }];
});

describe("life", () => {
  const rooms = (alsoPrice: DeckCard[] | undefined, extra: Partial<LegacyOptions> = {}) => play([...times(10, () => act("War Room")), ...times(14, () => vanilla(9)), ...swamps(16)], { turns: 9, reportUnhandled: true, ...(alsoPrice === undefined ? {} : { alsoPrice }), ...extra });
  test("War Room pays the number of colours of the commander's identity, once a turn each", () => {
    const { ev, res } = rooms([boss("W", "U", "B")]), used = uses(ev, "War Room#2");
    expect(used.length).toBeGreaterThan(60);
    expect(new Set(used.map((u) => u.paid))).toEqual(new Set([3]));
    expect(ev.filter((e) => e.kind === "emit" && e.event === EV_LOSE_LIFE)).toHaveLength(used.length);
    // With one War Room in the deck nothing else can be tapped for a second use.
    const one = uses(play([act("War Room"), ...times(12, () => vanilla(9)), ...swamps(17)], { turns: 12, trials: 100, alsoPrice: [boss("W", "U", "B")] }).ev, "War Room#2");
    expect(one.length).toBeGreaterThan(60);
    expect(new Set(one.map((u) => `${u.e.trial}/${u.e.turn}`)).size).toBe(one.length);
    expect(res.unhandled!.filter((u) => u.card === "War Room")).toEqual([]);
  });
  test("two commanders: every colour once; a colourless one: no life at all (CR 118.3b)", () => {
    expect(new Set(uses(rooms([boss("W", "U"), boss("U", "B")]).ev, "War Room#2").map((u) => u.paid))).toEqual(new Set([3]));
    const { ev } = rooms([boss()]);
    expect(uses(ev, "War Room#2").length).toBeGreaterThan(60);
    expect(ev.filter((e) => e.kind === "emit" && e.event === EV_LOSE_LIFE)).toEqual([]);
  });
  test("with no commander the cost cannot be paid (CR 903.4f), and the list says so", () => {
    const { ev, res } = rooms(undefined);
    expect(uses(ev, "War Room#2")).toEqual([]);
    expect(res.unhandled!.filter((u) => u.card === "War Room").map((u) => [u.clause, u.reason])).toEqual([[2, "cost: no commander to count the colours of"]]);
  });
  test("Greed pays down to 10 and stops there", () => {
    const { ev } = play([...times(8, () => act("Greed", { manaCost: "{0}", manaValue: 0 })), ...swamps(60)], { turns: 14 });
    const used = uses(ev, "Greed#1");
    expect(new Set(used.map((u) => u.paid))).toEqual(new Set([2]));
    expect(Math.min(...used.map((u) => u.life))).toBe(10);
    const perGame = new Map<number, number>(); for (const u of used) perGame.set(u.e.trial, (perGame.get(u.e.trial) ?? 0) + 1);
    expect(Math.max(...perGame.values())).toBe(15);
  });
  test("the floor is 10 to the point: 30 life is paid once from 40, 31 never", () => {
    const pays = (life: string): number[] => { const g = act("Greed", { manaCost: "{0}", manaValue: 0 }), t = g.tags as unknown as { units: { cost: { life: string } }[] }; t.units[0]!.cost.life = life; return uses(play([...times(8, () => structuredClone(g)), ...swamps(30)]).ev, "Greed#1").map((u) => u.life); };
    expect(new Set(pays("30"))).toEqual(new Set([10]));
    expect(pays("31")).toEqual([]);
  });
  test("a payment of 3 stops at 10, 11 or 12, never under", () => {
    const low = Math.min(...uses(rooms([boss("W", "U", "B")], { turns: 25, trials: 20 }).ev, "War Room#2").map((u) => u.life));
    expect(low).toBe(10);
    expect(Math.min(...uses(rooms([boss("W", "U", "B", "R")], { turns: 25, trials: 20 }).ev, "War Room#2").map((u) => u.life))).toBe(12);
  });
  test("a minor effect is not worth life: Doom Whisperer never surveils, and the list says why", () => {
    const { ev, res } = play([...times(12, () => act("Doom Whisperer", { manaCost: "{1}", manaValue: 1 })), ...swamps(24)], { reportUnhandled: true });
    expect(ev.filter((e) => e.kind === "step")).toEqual([]);
    expect(res.unhandled!.filter((u) => u.card === "Doom Whisperer").map((u) => u.reason)).toEqual(["declined: pays life for a minor effect"]);
  });
  test("the mana comes after the spells: a hand that needs the lands casts first", () => {
    const { ev } = play([...times(6, () => act("War Room")), ...times(20, () => cheap(4, "Four")), ...swamps(18)], { alsoPrice: [boss("B")], turns: 9 });
    const cast = casts(ev, "Four"), used = uses(ev, "War Room#2");
    expect(used.length).toBeGreaterThan(10);
    for (const u of used) expect(cast.some((c) => c.trial === u.e.trial && c.turn === u.e.turn && ev.indexOf(c) > ev.indexOf(u.e)), `trial ${u.e.trial} T${u.e.turn}`).toBe(false);
  });
  test("at the end step before our turn too, with a held instant's mana kept (`memoCheck`)", () => {
    const answer = vanilla(1, "Instant", "Answer"); answer.card = { ...answer.card, manaCost: "{B}" } as never;
    const { ev } = play([...times(8, () => act("Greed", { manaCost: "{1}", manaValue: 1 })), ...times(8, () => answer), ...times(6, () => vanilla(7)), ...swamps(20)], { holdUp: "held", answers: new Set(["Answer"]), turns: 8, trials: 80 });
    const used = uses(ev, "Greed#1");
    expect(used.length).toBeGreaterThan(100);
    expect(new Set(used.map((u) => u.paid))).toEqual(new Set([2]));
    expect(Math.min(...used.map((u) => u.life))).toBeGreaterThanOrEqual(10);
  });
});

/** The payments of a run, as the engine's own check saw them. */
const payments = (deck: DeckCard[], extra: Partial<LegacyOptions> = {}): { ev: Trace[]; pays: ExtraPayment[]; res: ReturnType<typeof simulateLegacy> } => {
  const pays: ExtraPayment[] = [];
  extraCheck.seen = (p) => pays.push(p);
  try { return { ...play(deck, extra), pays }; } finally { extraCheck.seen = null; }
};
const chef = (over: Record<string, unknown> = {}): DeckCard => act("Dockside Chef", over);
/** Dockside Chef with another count or another victim in its printed cost (hand-made). */
const chefAsking = (amount: string, subject: Record<string, unknown>): DeckCard => { const d = chef(), c = (d.tags as unknown as { units: { cost: { sacrifice: { amount: string; subject: Record<string, unknown> }[] } }[] }).units[0]!.cost.sacrifice[0]!; c.amount = amount; Object.assign(c.subject, subject); return d; };
const steps = (ev: readonly Trace[], clause: string): Trace[] => ev.filter((e) => e.kind === "step" && e.clause === clause);

describe("an ability that sacrifices another permanent", () => {
  const small = [...times(8, () => cheap(1, "One")), ...times(6, () => cheap(2, "Two"))];
  test("Dockside Chef eats a small creature only when no nonland card is left in the hand, the cheapest first, never itself", () => {
    const { ev, pays } = payments([...times(6, () => chef()), ...small, ...times(3, () => cheap(3, "Three")), ...times(3, elf), ...swamps(14)], { turns: 9, trials: 80 });
    expect(pays.length).toBeGreaterThan(60);
    expect(pays.every((p) => p.clause === "Dockside Chef#1" && p.sacrificed.length === 1 && p.hand === 0)).toBe(true);
    expect(new Set(pays.map((p) => p.sacrificed[0]))).toEqual(new Set(["One", "Two", "Dockside Chef"]));
    for (const s of sacrifices(ev)) {
      // Another Chef is a small creature too; with one on the battlefield it is never the victim.
      if (s.victim === "Dockside Chef") expect(s.field.filter((n) => n === "Dockside Chef").length).toBeGreaterThan(1);
      if (s.victim === "Two") expect(s.field, `trial ${s.e.trial} T${s.e.turn}`).not.toContain("One");
    }
    expect(steps(ev, "Dockside Chef#1").filter((e) => e.card === "draw")).toHaveLength(pays.length);
    // Lands in the hand do not count.
    expect(steps(ev, "Dockside Chef#1").some((e) => e.hand > 0)).toBe(true);
    for (const n of ["Three", "Llanowar Elves"]) expect(sacrifices(ev).some((s) => s.field.includes(n)), n).toBe(true);
  });
  test("with a card in the hand it waits: one that costs too much, and a held answer too", () => {
    const used = (keep: () => DeckCard, extra: Partial<LegacyOptions> = {}): ExtraPayment[] => payments([...times(4, () => chef()), ...times(8, () => cheap(1, "One")), ...times(24, keep), ...swamps(14)], { turns: 8, trials: 80, ...extra }).pays;
    expect(used(() => vanilla(9))).toEqual([]);
    const answer = (): DeckCard => { const v = vanilla(1, "Instant", "Answer"); v.card = { ...v.card, manaCost: "{B}" } as never; return v; };
    expect(used(answer, { answers: new Set(["Answer"]) })).toEqual([]);
    expect(used(answer, { answers: new Set(["Answer"]), holdUp: "held" })).toEqual([]);
    expect(used(() => basic("Swamp", "B")).length).toBeGreaterThan(20);
  });
  test("two victims a use, or none at all; another's word and its colour hold", () => {
    const run = (d: () => DeckCard): ExtraPayment[] => payments([...times(6, d), ...small, ...swamps(16)], { turns: 9, trials: 80 }).pays;
    const two = run(() => chefAsking("2", {}));
    expect(two.length).toBeGreaterThan(10);
    expect(new Set(two.map((p) => p.sacrificed.length))).toEqual(new Set([2]));
    const black = cheap(1, "Night"); black.card = { ...black.card, colors: ["B"] } as never;
    const dark = payments([...times(6, () => chefAsking("1", { other: true, colors: ["B"], type: "creature" })), ...times(5, () => structuredClone(black)), ...small, ...swamps(16)], { turns: 9, trials: 80 }).pays;
    expect(new Set(dark.map((p) => p.sacrificed[0]))).toEqual(new Set(["Night", "Dockside Chef"]));
  });
  test("Ayara takes another black creature, never herself, with nothing but her {T}", () => {
    const black = cheap(1, "Night"); black.card = { ...black.card, colors: ["B"] } as never;
    // Her first ability is not read yet and would refuse the whole card: only the second is printed here.
    const ayara = act("Ayara, First of Locthwain", { manaCost: "{1}", manaValue: 1, oracleText: "{T}, Sacrifice another black creature: Draw a card." });
    ayara.tags = { ...ayara.tags!, units: ayara.tags!.units!.filter((u) => u.clause === 2).map((u) => ({ ...u, clause: 1 })) } as never;
    const { pays, ev } = payments([ayara, ...times(10, () => structuredClone(black)), ...small, ...swamps(16)], { turns: 9, trials: 120 });
    expect(pays.length).toBeGreaterThan(20);
    expect(new Set(pays.flatMap((p) => p.sacrificed))).toEqual(new Set(["Night"]));
    expect(new Set(pays.map((p) => `${p.trial}/${p.turn}`)).size).toBe(pays.length);
    expect(steps(ev, "Ayara, First of Locthwain#1")).toHaveLength(pays.length);
  });
  test("a use that costs no permanent comes first: Greed before Dockside Chef, though its mana is dearer", () => {
    const greed = act("Greed", { manaCost: "{0}", manaValue: 0 }); (greed.tags as unknown as { units: { cost: { mana: string } }[] }).units[0]!.cost.mana = "{2}{B}";
    const { pays } = payments([...times(6, () => structuredClone(greed)), ...times(6, () => chef()), ...small, ...swamps(16)], { turns: 8, trials: 80 });
    // A turn whose first use is the Chef's had no mana for Greed's or no Greed out; one with both has Greed's first.
    const turns = new Map<string, string[]>(); for (const p of pays) { const k = `${p.trial}/${p.turn}`; turns.set(k, [...(turns.get(k) ?? []), p.card]); }
    const both = [...turns.values()].filter((t) => t.includes("Greed") && t.includes("Dockside Chef"));
    expect(both.length).toBeGreaterThan(5);
    for (const t of both) expect(t.lastIndexOf("Greed")).toBeLessThan(t.indexOf("Dockside Chef"));
  });
  test("what the pilot declines, by its reason", () => {
    const row = (deck: DeckCard[], card: string, clause: number): string | undefined => play([...deck, ...swamps(20)], { trials: 1, turns: 1, reportUnhandled: true }).res.unhandled!.find((u) => u.card === card && u.clause === clause)?.reason;
    const MINOR = "declined: sacrifices another permanent for a minor effect";
    expect(row([real("High Market"), cheap(1, "One")], "High Market", 2)).toBe(MINOR);
    expect(row([real("Viscera Seer"), cheap(1, "One")], "Viscera Seer", 1)).toBe(MINOR);
    expect(row([chef(), cheap(1, "One")], "Dockside Chef", 1)).toBeUndefined();
    expect(row([chef(), cheap(3, "Three"), elf()], "Dockside Chef", 1)).toBe("declined: the deck holds nothing the pilot would sacrifice for it");
    expect(row([chefAsking("2", {}), cheap(1, "One")], "Dockside Chef", 1)).toBe("declined: the deck holds nothing the pilot would sacrifice for it");
    expect(row([chefAsking("1", { token: true }), cheap(1, "One")], "Dockside Chef", 1)).toBe("declined: the deck holds nothing the pilot would sacrifice for it");
  });
  test("a minor effect never eats a creature: High Market and Viscera Seer sit still", () => {
    const { ev } = play([...times(6, () => real("High Market")), ...times(6, () => real("Viscera Seer")), ...small, ...swamps(12)], { turns: 8 });
    expect(sacrifices(ev)).toEqual([]);
  });
  test("a land for a creature is ramp, and waits for the empty hand all the same (Wight of the Reliquary)", () => {
    const { pays, ev } = payments([...times(4, () => act("Wight of the Reliquary", { manaCost: "{1}", manaValue: 3 })), ...small, ...swamps(20)], { turns: 8, trials: 100, halfCards: true });
    expect(pays.length).toBeGreaterThan(10);
    expect(new Set(pays.map((p) => p.hand))).toEqual(new Set([0]));
    expect(steps(ev, "Wight of the Reliquary#3").filter((e) => e.card === "search")).toHaveLength(pays.length);
  });
  test("at the end step before our turn too, and no turn uses more than its mana (`memoCheck`)", () => {
    const answer = vanilla(1, "Instant", "Answer"); answer.card = { ...answer.card, manaCost: "{B}" } as never;
    extraCheck.most = 0;
    const { pays } = payments([...times(6, () => chef()), ...small, ...times(3, () => answer), ...swamps(17)], { holdUp: "held", answers: new Set(["Answer"]), turns: 9, trials: 100 });
    expect(pays.length).toBeGreaterThan(40);
    expect(extraCheck.most).toBeGreaterThan(1);
    expect(extraCheck.most).toBeLessThan(8);
  });
});

describe("an ability that discards", () => {
  test("Trade Routes discards a land for a card, after the spells and the land drop", () => {
    const { pays, ev } = payments([...times(6, () => real("Trade Routes", { manaCost: "{0}", manaValue: 0 })), ...times(6, () => vanilla(9)), ...swamps(28)], { halfCards: true, turns: 7 });
    expect(pays.length).toBeGreaterThan(40);
    expect(new Set(pays.flatMap((p) => p.discarded))).toEqual(new Set(["Swamp"]));
    expect(pays.every((p) => p.discarded.length === 1)).toBe(true);
    expect(steps(ev, "Trade Routes#2")).toHaveLength(pays.length);
    expect(costs(ev)).toHaveLength(pays.length);
    // The turn's land was played before the first of them.
    for (const c of costs(ev)) expect(ev.some((e) => e.trial === c.trial && e.turn === c.turn && e.kind === "emit" && e.event === EV_LAND_PLAY && ev.indexOf(e) < ev.indexOf(c)), `trial ${c.trial} T${c.turn}`).toBe(true);
  });
  test("{T} and a discard for a card is looting: before the spells, once a turn, with any other card", () => {
    const looter = act("Anje Falkenrath", { manaCost: "{0}", manaValue: 0 }); looter.tags = { ...looter.tags!, units: looter.tags!.units!.filter((u) => u.clause === 2) } as never; looter.card = { ...looter.card, oracleText: "Haste\n{T}, Discard a card: Draw a card.", keywords: ["Haste"] } as never;
    const { pays, ev } = payments([looter, ...times(18, () => cheap(3, "Three")), ...swamps(21)], { turns: 8, trials: 100 });
    expect(pays.length).toBeGreaterThan(60);
    expect(new Set(pays.map((p) => `${p.trial}/${p.turn}`)).size).toBe(pays.length);
    let both = 0;
    for (const c of costs(ev)) { const cast = casts(ev, "Three").find((e) => e.trial === c.trial && e.turn === c.turn); if (cast === undefined) continue; both++; expect(ev.indexOf(c)).toBeLessThan(ev.indexOf(cast)); }
    expect(both).toBeGreaterThan(20);
  });
  test("a card is not discarded for a minor effect, and the list says why", () => {
    const { ev, res } = play([...times(8, () => act("Mindless Automaton", { manaCost: "{1}", manaValue: 1 })), ...swamps(22)], { reportUnhandled: true, halfCards: true });
    expect(costs(ev)).toEqual([]);
    expect(res.unhandled!.find((u) => u.card === "Mindless Automaton" && u.clause === 2)?.reason).toBe("declined: discards a card for a minor effect");
  });
});

describe("a mana rock is cracked for a card only with an empty hand", () => {
  const stone = (over: Record<string, unknown> = {}): DeckCard => act("Mind Stone", over), sphere = (over: Record<string, unknown> = {}): DeckCard => act("Commander's Sphere", over);
  const cracks = (deck: DeckCard[], extra: Partial<LegacyOptions> = {}) => { const r = payments(deck, extra); return { ...r, stones: r.pays.filter((p) => p.sacrificed[0] === p.card) }; };
  test.each([["Mind Stone", stone], ["Commander's Sphere", sphere]] as const)("%s: with lands alone in the hand it draws, once, and is gone", (n, rock) => {
    const { ev, stones } = cracks([...times(6, () => rock()), ...times(5, () => cheap(2, "Two")), ...swamps(22)], { turns: 8, trials: 80 });
    expect(stones.length).toBeGreaterThan(60);
    expect(new Set(stones.map((p) => p.hand))).toEqual(new Set([0]));
    expect(steps(ev, `${n}#2`)).toHaveLength(stones.length);
    expect(steps(ev, `${n}#2`).some((e) => e.hand > 0), "a land in the hand is no card").toBe(true);
    expect(sacrifices(ev).filter((s) => s.victim === n)).toHaveLength(stones.length);
    expect(sacrifices(ev).every((s) => s.field.includes(n))).toBe(true);
  });
  test("not with a spell in the hand, one too dear included, nor with a held answer", () => {
    const answer = (): DeckCard => { const v = vanilla(1, "Instant", "Answer"); v.card = { ...v.card, manaCost: "{B}" } as never; return v; };
    const run = (keep: () => DeckCard, extra: Partial<LegacyOptions> = {}): number => cracks([...times(5, () => stone()), ...times(5, () => sphere()), ...times(26, keep), ...swamps(14)], { turns: 8, trials: 80, ...extra }).stones.length;
    expect(run(() => vanilla(9))).toBe(0);
    expect(run(answer, { answers: new Set(["Answer"]) })).toBe(0);
    expect(run(answer, { answers: new Set(["Answer"]), holdUp: "held" })).toBe(0);
    expect(run(() => basic("Swamp", "B"))).toBeGreaterThan(20);
  });
  test("a rock tapped for this turn's spell is cracked all the same when its ability asks for no {T}", () => {
    // Two lands and a Sphere pay for a 3-drop, the last card of the hand: the Sphere is tapped, and goes for a card in that turn.
    const { ev, stones } = cracks([...times(8, () => sphere({ manaCost: "{0}", manaValue: 0 })), ...times(8, () => cheap(3, "Three")), ...swamps(16)], { turns: 6, trials: 200 });
    let tapped = 0;
    for (const s of stones) {
      const turn = ev.filter((e) => e.trial === s.trial && e.turn === s.turn), at = turn.findIndex((e) => e.kind === "emit" && e.event === EV_SACRIFICE);
      const spent = casts(turn.slice(0, at), "Three").length * 3; if (spent === 0) continue;
      const field: string[] = []; for (const e of ev) { if (e === turn[at]) break; if (e.trial !== s.trial || e.kind !== "emit") continue; if (e.event === EV_ENTERS) field.push(e.card); else if (e.event === EV_LEAVES) field.splice(field.indexOf(e.card), 1); }
      if (field.filter((n) => n !== "Three").length === spent) tapped++;
    }
    expect(tapped).toBeGreaterThan(5);
  });
  test.each([[0 as const], ["held" as const]])("no source pays twice after a rock is gone (holdUp %s)", (holdUp) => {
    const greed = (): DeckCard => act("Greed", { manaCost: "{0}", manaValue: 0 });
    const { ev, stones } = cracks([...times(6, () => stone()), ...times(6, () => sphere()), ...times(4, greed), ...times(6, () => cheap(2, "Two")), ...times(3, () => act("Sol Ring")), ...swamps(18)], { turns: 9, trials: 150, holdUp });
    expect(stones.length).toBeGreaterThan(100);
    const makes: Record<string, number> = { Swamp: 1, "Mind Stone": 1, "Commander's Sphere": 1, "Sol Ring": 2 }, costs: Record<string, number> = { "Mind Stone": 2, "Commander's Sphere": 3, "Sol Ring": 1, Two: 2 };
    let field = 0, seen = 0, spent = 0, at = "", trial = -1, tight = 0;
    const close = (): void => { expect(spent, at).toBeLessThanOrEqual(seen); if (spent === seen && spent > 0) tight++; };
    for (const e of ev) {
      const k = `trial ${e.trial} T${e.turn}`;
      if (k !== at) { if (at !== "") close(); if (e.trial !== trial) { trial = e.trial; field = 0; } at = k; seen = field; spent = 0; }
      if (e.kind === "emit" && e.event === EV_ENTERS) { field += makes[e.card] ?? 0; seen += makes[e.card] ?? 0; }
      else if (e.kind === "emit" && e.event === EV_LEAVES) field -= makes[e.card] ?? 0;
      else if (e.kind === "emit" && e.event === EV_CAST) spent += costs[e.card] ?? 0;
      // {1} and the Stone's own {T}, which makes nothing for it.
      else if (e.kind === "step" && e.clause === "Mind Stone#2") spent += 2;
      else if (e.kind === "step" && e.clause === "Greed#1") spent += 1;
    }
    close();
    expect(tight, "turns that spent every unit").toBeGreaterThan(50);
  });
  test("two Stones out as the last spell is cast: both go in that turn, the second read from the place the first left", () => {
    // Two Stones, one red card and lands: the red card keeps the hand from being empty until a Mountain comes.
    const red = cheap(1, "Red"); red.card = { ...red.card, manaCost: "{R}" } as never;
    const { ev, stones } = cracks([...times(2, () => stone({ manaCost: "{0}", manaValue: 0 })), red, ...swamps(17), ...mountains(3)], { turns: 9, trials: 1500 });
    let both = 0;
    for (const c of casts(ev, "Red")) {
      const before = ev.slice(0, ev.indexOf(c)).filter((e) => e.trial === c.trial && e.kind === "emit"), n = (event: number, re: RegExp): number => before.filter((e) => e.event === event && re.test(e.card)).length;
      if (n(EV_ENTERS, /Stone/) - n(EV_LEAVES, /Stone/) < 2 || n(EV_ENTERS, /Swamp|Mountain/) < 3) continue;
      both++;
      expect(stones.filter((p) => p.trial === c.trial && p.turn === c.turn).length, `trial ${c.trial} T${c.turn}`).toBe(2);
    }
    expect(both).toBeGreaterThan(5);
  });
  test("a small creature goes before the rock, and the rock pays no other cost", () => {
    const { pays } = payments([...times(6, () => chef()), ...times(8, () => cheap(1, "One")), ...times(6, () => stone()), ...swamps(16)], { turns: 9, trials: 120 });
    expect(pays.filter((p) => p.card === "Dockside Chef").flatMap((p) => p.sacrificed)).not.toContain("Mind Stone");
    const turns = new Map<string, string[]>(); for (const p of pays) { const k = `${p.trial}/${p.turn}`; turns.set(k, [...(turns.get(k) ?? []), p.card]); }
    // The Stone is asked last each time, so where both were used the Chef is mostly first: only what the Stone drew, or the mana it was cheaper by, puts it before.
    const both = [...turns.values()].filter((t) => t.includes("Dockside Chef") && t.includes("Mind Stone"));
    expect(both.length).toBeGreaterThan(5);
    expect(both.filter((t) => t[0] === "Dockside Chef").length).toBeGreaterThan(both.length / 2);
  });
  test("the not-run list: no row with the option on, today's with it off; a land that would draw keeps its own", () => {
    const SOURCE = "declined: gives up a mana source";
    const row = (n: string, extraCosts: boolean): string[] => play([act(n), ...swamps(20)], { trials: 1, turns: 1, reportUnhandled: true, extraCosts }).res.unhandled!.filter((u) => u.card === n).map((u) => u.reason);
    for (const n of ["Mind Stone", "Commander's Sphere"]) expect([row(n, true), row(n, false)], n).toEqual([[], [SOURCE]]);
    expect(row("Fiery Islet", true)).toEqual([SOURCE]);
  });
  test("a commander is never given up, a rock or not", () => {
    const { ev, res } = play(swamps(30), { alsoPrice: [stone()], turns: 7, reportUnhandled: true });
    expect(ev.some((e) => e.kind === "emit" && e.event === EV_ENTERS && e.card === "Mind Stone")).toBe(true);
    expect(sacrifices(ev)).toEqual([]);
    expect(res.unhandled!.map((u) => u.reason)).toEqual(["declined: gives up a mana source"]);
  });
  test("with the option off no rock is ever cracked", () => {
    const { ev } = play([...times(8, () => stone()), ...times(8, () => sphere()), ...swamps(20)], { extraCosts: false, turns: 8 });
    expect(sacrifices(ev)).toEqual([]);
  });
});

describe("a card that waits is no card we can cast, in any choice", () => {
  const islands = (n: number): DeckCard[] => times(n, () => basic("Island", "U"));
  const black = (): DeckCard => { const v = vanilla(1, "Creature — Bear", "Black Bear"); v.card = { ...v.card, manaCost: "{B}", colors: ["B"] } as never; return v; };
  const blue = (over: Record<string, unknown> = {}): DeckCard => real("Skaab Ruinator", { manaCost: "{U}{U}{U}", manaValue: 3, ...over });
  test("the land played is the colour of the spells that can be cast", () => {
    const open = new Map<number, string[]>();
    const { ev } = play([...times(16, () => blue()), ...times(8, black), ...swamps(8), ...islands(8)], { trials: 200, turns: 2, observeOpen: (g) => open.set(g.trial, [...g.hand]) });
    const seen = [...open].filter(([, h]) => ["Swamp", "Island", "Black Bear", "Skaab Ruinator"].every((n) => h.includes(n))).map(([t]) => t);
    expect(seen.length).toBeGreaterThan(20);
    for (const t of seen) expect(ev.find((e) => e.trial === t && e.kind === "emit" && e.event === EV_LAND_PLAY)!.card, `trial ${t}`).toBe("Swamp");
  });
  test("a fetch finds it too, by the hand's colours and by the deck's", () => {
    const { ev } = play([...times(14, () => blue()), ...times(3, black), ...times(15, () => structuredClone(activation["Evolving Wilds"]) as DeckCard), ...swamps(4), ...islands(4)], { trials: 200, turns: 1 });
    const found = ev.filter((e) => e.kind === "emit" && e.event === EV_ENTERS && /^(Swamp|Island)$/.test(e.card)), played = ev.filter((e) => e.kind === "emit" && e.event === EV_LAND_PLAY && e.card === "Evolving Wilds");
    const first = played.map((p) => found.find((e) => e.trial === p.trial)!.card);
    expect(first.length).toBeGreaterThan(50);
    expect(new Set(first)).toEqual(new Set(["Swamp"]));
  });
  test("Kazuul's Fury is no such card: it is played as its land, so a tutor in a hand without one finds it", () => {
    const tutor = structuredClone((JSON.parse(readFileSync(new URL("./__fixtures__/clauses-golden.json", import.meta.url), "utf8")) as Record<string, unknown>)["Demonic Tutor"]) as DeckCard, open = new Map<number, string[]>();
    tutor.card = { ...tutor.card, manaCost: "{0}", manaValue: 0 } as never;
    const LAND = "Kazuul's Fury // Kazuul's Cliffs";
    const { ev } = play([...times(8, () => structuredClone(tutor)), ...times(4, () => real(LAND)), ...times(28, () => vanilla(9))], { turns: 1, trials: 100, observeOpen: (g) => open.set(g.trial, [...g.hand]) });
    const seen = [...open].filter(([, h]) => h.includes("Demonic Tutor") && !h.includes(LAND)).map(([t]) => t);
    expect(seen.length).toBeGreaterThan(20);
    for (const t of seen) expect(ev.some((e) => e.trial === t && e.kind === "emit" && e.event === EV_LAND_PLAY && e.card === LAND), `trial ${t}`).toBe(true);
  });
  test("a hand whose only cheap spell waits is no keep: every such game goes to six", () => {
    const sizes = (extraCosts: boolean): Set<number> => { const s = new Set<number>(); play([...times(12, () => blue({ manaValue: 1, manaCost: "{U}" })), ...times(10, () => vanilla(6)), ...islands(18)], { mulligan: true, turns: 1, extraCosts, observeOpen: (g) => s.add(g.hand.length) }); return s; };
    expect(sizes(true)).toEqual(new Set([6]));
    expect(sizes(false).has(7)).toBe(true);
  });
  test("nor does a cheap commander that waits make a keep", () => {
    const boss = blue({ name: "Boss" }), s = new Set<number>();
    play([...times(20, () => vanilla(6)), ...islands(20)], { mulligan: true, turns: 1, alsoPrice: [boss], observeOpen: (g) => s.add(g.hand.length) });
    expect(s).toEqual(new Set([6]));
  });
  test("a card with no tags waits too: its printed cost is not read (Main Event Horizon)", () => {
    // Oracle text from Mongo, no tags row there either.
    const main = (): DeckCard => ({ card: { ...vanilla(1, "Sorcery", "Main Event Horizon").card, oracleText: "As an additional cost to cast this spell, choose A through M or N through Z.\nDestroy each creature whose name begins with a letter in the chosen range." }, tags: null }) as unknown as DeckCard;
    const n = (extraCosts: boolean): number => casts(play([...times(12, main), ...mountains(28)], { extraCosts }).ev, "Main Event Horizon").length;
    expect(n(true)).toBe(0);
    expect(n(false)).toBeGreaterThan(20);
  });
});

describe("a card that waits", () => {
  test.each(["Big Score", "Harrow", "Deadly Dispute", "Demand Answers", "Toxic Deluge", "Culling the Weak", "Skaab Ruinator"])("%s is never cast, in either arm; with the option off it is, for its mana alone", (n) => {
    const deck = (): DeckCard[] => [...times(14, () => real(n, { manaCost: "{1}", manaValue: 1 })), ...times(6, () => vanilla(1, "Instant", "Answer")), ...times(4, () => vanilla(2)), ...mountains(20)];
    const o = { answers: new Set(["Answer"]) };
    for (const holdUp of [0, "held"] as const) expect(casts(play(deck(), { ...o, holdUp }).ev, n), String(holdUp)).toEqual([]);
    if (n !== "Culling the Weak") expect(casts(play(deck(), { ...o, extraCosts: false }).ev, n).length).toBeGreaterThan(0);
  });
  test("it is not payable either: a hand of nothing but such cards is a turn with nothing to do", () => {
    const r = play([...times(20, () => real("Big Score", { manaCost: "{1}", manaValue: 1 })), ...mountains(20)]).res, was = play([...times(20, () => real("Big Score", { manaCost: "{1}", manaValue: 1 })), ...mountains(20)], { extraCosts: false }).res;
    expect(r.doNothing!.nothingPayable.at(-1)).toBe(40);
    expect(was.doNothing!.nothingPayable.at(-1)).toBeLessThan(40);
  });
  test("a commander whose cost is not read stays in the command zone", () => {
    const boss = real("Skaab Ruinator", { name: "Boss", manaCost: "{1}", manaValue: 1 });
    const run = (extraCosts: boolean): number => casts(play([...times(10, () => vanilla(2)), ...mountains(30)], { alsoPrice: [boss], extraCosts }).ev, "Boss").length;
    expect([run(true), run(false) > 0]).toEqual([0, true]);
  });
});

test("the check itself: it saw every costed cast above", () => {
  expect(extraCheck.casts).toBeGreaterThan(200);
  expect(extraCheck.acts).toBeGreaterThan(200);
  expect(extraCheck.rocks).toBeGreaterThan(200);
  expect(extraCheck.paid).toBe(extraCheck.casts + extraCheck.acts);
});
