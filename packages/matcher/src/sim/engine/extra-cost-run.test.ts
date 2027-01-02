/** EXTRA COSTS PAID (#1993; owner rulings 2026-12-21 to 2026-12-23): a spell's additional cost is checked before the cast and paid exactly once, between the mana and the cast (CR 601.2h, 601.2i); a card whose cost cannot be paid, or of which nothing would run but the cost, waits in the hand.
 *  Real rows from Mongo at DERIVE 638 (`__fixtures__/extra-cost-cards.json`), some with their mana cost changed so the games reach them. `extraCheck` is on in every game: it throws on a costed cast with no payment, a second one or one of the wrong size. */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import type { DeckCard } from "../../types.js";
import { manaTags } from "../../mana-test-support.js";
import rampColour from "../../ramp-colour.fixtures.json" with { type: "json" };
import { EV_CAST, EV_DIES, EV_DISCARD, EV_DRAW, EV_ENTERS, EV_LAND_PLAY, EV_LEAVES, EV_LOSE_LIFE, EV_SACRIFICE, EV_SHUFFLE } from "./events.js";
import { countCheck } from "./counts.js";
import { boardCheck, extraCheck, simulateLegacy, zoneCheck, type ExtraPayment, type LegacyOptions } from "./legacy.js";

// Games played with the engine's checks on make every kept answer again: seconds on a shared CI machine, near the 5 s default (#1993).
vi.setConfig({ testTimeout: 30_000 });

const fx = JSON.parse(readFileSync(new URL("./__fixtures__/extra-cost-cards.json", import.meta.url), "utf8")) as Record<string, unknown>;
const activation = JSON.parse(readFileSync(new URL("./__fixtures__/activation-cards.json", import.meta.url), "utf8")) as Record<string, unknown>;
const half = JSON.parse(readFileSync(new URL("./__fixtures__/half-cards.json", import.meta.url), "utf8")) as Record<string, unknown>;
const { "Elvish Visionary": visionaryRow, "Phyrexian Arena": arenaRow } = JSON.parse(readFileSync(new URL("./__fixtures__/clause-run-cards.json", import.meta.url), "utf8")) as Record<string, unknown>;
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
  const res = simulateLegacy(deck, { answers: new Set<string>(), protection: new Set<string>(), trials: 40, turns: 6, seed: 5, holdUp: 0, mulligan: false, memoCheck: true, doNothing: "perGame", clauseTrace: (e) => ev.push(e), ...extra } as LegacyOptions);
  return { ev, res };
};
const casts = (ev: Trace[], card: string): Trace[] => ev.filter((e) => e.kind === "emit" && e.event === EV_CAST && e.card === card);
/** Is a `card` that was in the hand cast after the use at `at` of `ev`, in its turn? One the use or a later draw brought is cast late, and a land drawn may be what an older one waited for (`lateCard`). */
const heldBack = (ev: readonly Trace[], at: number, card: string): boolean => {
  const { trial, turn } = ev[at]!, rest = ev.slice(at).filter((e) => e.kind === "emit" && e.trial === trial && e.turn === turn), n = (event: number, is: (c: string) => boolean): number => rest.filter((e) => e.event === event && is(e.card)).length;
  return n(EV_LAND_PLAY, () => true) === 0 && n(EV_CAST, (c) => c === card) > n(EV_DRAW, (c) => c === card);
};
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
  test("the discard, with no land in the hand and no mana, is the dearest card of it, wherever it stands", () => {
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
    const { ev, res } = play(deck, { reportUnhandled: true });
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

describe("what a sacrifice cost never takes", () => {
  /** The victims of a free spell that asks for a creature or an artifact, in a deck of `kept` and a 2-drop. */
  const eaten = (kept: string, over: Record<string, unknown> = {}): { victims: Set<string>; stood: number } => {
    const rites = (): DeckCard => withCostOf("Village Rites", "Deadly Dispute", { manaCost: "{0}", manaValue: 0 });
    const { ev } = play([...times(12, rites), ...times(8, () => act(kept, { manaCost: "{0}", manaValue: 0, ...over })), ...times(6, () => cheap(2, "Two")), ...swamps(14)], { trials: 80 });
    const all = sacrifices(ev).filter((s) => s.e.trial >= 0);
    return { victims: new Set(all.map((s) => s.victim)), stood: all.filter((s) => s.field.includes(kept)).length };
  };
  test.each(["Servant of the Conduit", "Wall of Roots", "Priest of Forgotten Gods"])("%s adds mana, though the engine does not read how", (n) => {
    const { victims, stood } = eaten(n);
    expect(victims).toEqual(new Set(["Two"]));
    expect(stood).toBeGreaterThan(10);
  });
  test.each(["Ruby Medallion", "Etherium Sculptor"])("%s makes our spells cheaper, which is mana", (n) => {
    const { victims, stood } = eaten(n);
    expect(victims).toEqual(new Set(["Two"]));
    expect(stood).toBeGreaterThan(10);
  });
  test.each(["Ghostfire Blade", "Biomancer's Familiar"])("%s makes only an ability cheaper: it goes, and first, for it is the cheaper one", (n) => {
    expect(eaten(n).victims.has(n)).toBe(true);
  });
  test("Helm of Awakening makes everybody's spells cheaper, ours too", () => {
    const { victims, stood } = eaten("Helm of Awakening");
    expect(victims).toEqual(new Set(["Two"]));
    expect(stood).toBeGreaterThan(10);
  });
  test("a reducer that is none for us goes: spells aimed at itself (Spellwild Ouphe), an opponent's spells", () => {
    expect(eaten("Spellwild Ouphe").victims.has("Spellwild Ouphe")).toBe(true);
    const theirs = real("Ruby Medallion", { name: "Theirs", manaCost: "{0}", manaValue: 0 });
    (theirs.tags as unknown as { abilities: { effect: { subject: { control: string } } }[] }).abilities[0]!.effect.subject.control = "opp";
    const { ev } = play([...times(12, () => withCostOf("Village Rites", "Deadly Dispute", { manaCost: "{0}", manaValue: 0 })), ...times(8, () => structuredClone(theirs)), ...swamps(20)]);
    expect(new Set(sacrifices(ev).map((s) => s.victim))).toEqual(new Set(["Theirs"]));
  });
  test("a tax goes whatever its text says beside it", () => {
    const tax = real("Ruby Medallion", { name: "Toll", manaCost: "{0}", manaValue: 0 });
    (tax.tags as unknown as { abilities: { effect: { kind: string } }[] }).abilities[0]!.effect.kind = "tax";
    const { ev } = play([...times(12, () => withCostOf("Village Rites", "Deadly Dispute", { manaCost: "{0}", manaValue: 0 })), ...times(8, () => structuredClone(tax)), ...swamps(20)]);
    expect(new Set(sacrifices(ev).map((s) => s.victim))).toEqual(new Set(["Toll"]));
  });
  test("nor does a tax: a card that makes every spell dearer goes", () => {
    const d = eaten("Ruby Medallion"); expect(d.victims.has("Ruby Medallion")).toBe(false);
    const tax = real("Ruby Medallion", { name: "Tax", manaCost: "{0}", manaValue: 0, oracleText: "Spells you cast cost {1} more to cast." });
    (tax.tags as unknown as { abilities: { effect: { kind: string } }[] }).abilities[0]!.effect.kind = "tax";
    const { ev } = play([...times(12, () => withCostOf("Village Rites", "Deadly Dispute", { manaCost: "{0}", manaValue: 0 })), ...times(8, () => structuredClone(tax)), ...swamps(20)]);
    expect(new Set(sacrifices(ev).map((s) => s.victim))).toEqual(new Set(["Tax"]));
  });
  test("a permanent that is no creature or artifact, though the words admit it: an enchantment for Vile Mutilator and Infernal Tribute", () => {
    const shrine = (): DeckCard => cheap(1, "Shrine", "Enchantment");
    const mutilator = play([...times(8, () => real("Vile Mutilator", { manaCost: "{1}", manaValue: 1 })), ...times(8, shrine), ...times(5, () => cheap(2, "Two")), ...swamps(20)], { trials: 80 }).ev;
    const tribute = play([...times(6, () => real("Infernal Tribute", { manaCost: "{1}", manaValue: 1 })), ...times(8, shrine), ...times(5, () => cheap(2, "Two")), ...swamps(20)], { trials: 80, turns: 9 }).ev;
    for (const ev of [mutilator, tribute]) {
      const sac = sacrifices(ev);
      expect(sac.filter((s) => s.field.includes("Shrine")).length).toBeGreaterThan(5);
      expect(sac.some((s) => s.victim === "Two")).toBe(true);
      expect(sac.some((s) => s.victim === "Shrine" || s.victim === "Swamp" || s.victim === "Infernal Tribute")).toBe(false);
    }
  });
  test("a card that sacrifices itself for a card goes last among equals, read off its units and not off what runs (Soul-Guide Lantern, Moonsilver Key)", () => {
    for (const n of ["Soul-Guide Lantern", "Moonsilver Key"]) {
      const { ev } = play([...times(12, () => withCostOf("Village Rites", "Deadly Dispute", { manaCost: "{0}", manaValue: 0 })), ...times(8, () => act(n, { manaCost: "{1}", manaValue: 1 })), ...times(8, () => cheap(1, "Trinket", "Artifact")), ...swamps(12)], { trials: 400 });
      const both = sacrifices(ev).filter((s) => s.field.includes("Trinket") && s.field.includes(n) && ev[ev.indexOf(s.e) + 3]?.event === EV_CAST);
      expect(both.length, n).toBeGreaterThan(10);
      expect(new Set(both.map((s) => s.victim)), n).toEqual(new Set(["Trinket"]));
    }
  });
  test("of equals, the one the sacrifice choice of every clause takes: a card that draws as it dies, though another entered first", () => {
    const block = act("Nutrient Block", { name: "Martyr", manaCost: "{1}", manaValue: 1, keywords: [], oracleText: "When this artifact is put into a graveyard from the battlefield, draw a card." }); block.tags = { ...block.tags!, units: block.tags!.units!.filter((u) => u.kind === "triggered").map((u) => ({ ...u, clause: 1 })) } as never;
    const { ev } = play([...times(12, () => withCostOf("Village Rites", "Deadly Dispute", { manaCost: "{0}", manaValue: 0 })), ...times(8, () => structuredClone(block)), ...times(8, () => cheap(1, "Trinket", "Artifact")), ...swamps(12)], { trials: 300 });
    const later = sacrifices(ev).filter((s) => s.field.includes("Trinket") && s.field.includes("Martyr") && s.field.indexOf("Trinket") < s.field.indexOf("Martyr"));
    expect(later.length).toBeGreaterThan(10);
    expect(new Set(later.map((s) => s.victim))).toEqual(new Set(["Martyr"]));
  });
});

describe("a victim that feeds a source the held answer needs", () => {
  const green = (): DeckCard => { const v = vanilla(2, "Instant", "Answer"); v.card = { ...v.card, manaCost: "{G}{G}" } as never; return v; };
  const held = { holdUp: "held" as const, answers: new Set(["Answer"]), turns: 7, trials: 200, scalingLiteral: true };
  const names = (ev: readonly Trace[]): string[] => sacrifices(ev).map((s) => s.victim);
  // `extraCheck` throws at any payment that leaves the answer unpayable where it was payable before it.
  test("Gaea's Cradle: Village Rites eats no creature the answer's mana counts on, and still eats one it does not", () => {
    const { ev } = play([...times(6, () => real("Gaea's Cradle")), ...times(6, () => real("Village Rites")), ...times(10, () => cheap(0, "Memnite")), ...times(8, green), ...swamps(10)], held);
    expect(names(ev).length).toBeGreaterThan(20);
    // Two lands could pay for this one, and only the Forest can stand in for what the Cradle loses: the Swamp is tapped.
    const either = play([...times(6, () => real("Gaea's Cradle")), ...times(6, () => real("Village Rites", { manaCost: "{1}" })), ...times(10, () => cheap(0, "Memnite")), ...times(8, green), ...times(8, () => basic("Forest", "G")), ...swamps(6)], { ...held, trials: 400 });
    expect(names(either.ev).length).toBeGreaterThan(20);
  });
  test("a permanent cast for its body waits too: Vile Mutilator eats no creature the Cradle's answer needs", () => {
    const { ev } = play([...times(6, () => real("Gaea's Cradle")), ...times(6, () => real("Vile Mutilator", { manaCost: "{B}", manaValue: 1 })), ...times(10, () => cheap(0, "Memnite")), ...times(8, green), ...swamps(10)], held);
    expect(casts(ev, "Vile Mutilator").length).toBeGreaterThan(20);
  });
  test("nor is such a spell payable as the turn opens: no turn could cast something of its own and does nothing", () => {
    const { res, ev } = play([...times(6, () => real("Gaea's Cradle")), ...times(6, () => real("Village Rites")), ...times(10, () => cheap(0, "Memnite")), ...times(8, green), ...swamps(10)], held);
    expect(casts(ev, "Village Rites").length).toBeGreaterThan(20);
    expect(res.doNothing!.residual.reduce((n, x) => n + x, 0)).toBe(0);
  });
  test("a gate too: Mox Opal and the third artifact", () => {
    const answer = green(); answer.card = { ...answer.card, manaCost: "{G}", manaValue: 1 } as never;
    const { ev } = play([...times(6, () => real("Mox Opal")), ...times(6, () => withCostOf("Village Rites", "Deadly Dispute", { manaCost: "{B}", manaValue: 1 })), ...times(12, () => cheap(0, "Trinket", "Artifact")), ...times(8, () => structuredClone(answer)), ...swamps(12)], held);
    expect(names(ev).length).toBeGreaterThan(20);
  });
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
  test("no life is payable from any life total: War Room still draws with 8 left", () => {
    // None of these Arenas is cast where three turns of them would take us under 10 (`life-floor.test.ts`); the turns after do.
    const arena = (): DeckCard => { const d = structuredClone(arenaRow) as DeckCard; d.card = { ...d.card, manaCost: "{0}", manaValue: 0 } as never; return d; };
    const { pays } = payments([...times(12, () => act("War Room")), ...times(20, arena), ...swamps(60)], { turns: 12, trials: 40, alsoPrice: [boss()] });
    const low = pays.filter((p) => p.left < 10);
    expect(low.length).toBeGreaterThan(5);
    expect(new Set(low.map((p) => p.life))).toEqual(new Set([0]));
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
    const used = uses(ev, "War Room#2");
    expect(used.length).toBeGreaterThan(10);
    for (const u of used) expect(heldBack(ev, ev.indexOf(u.e), "Four"), `trial ${u.e.trial} T${u.e.turn}`).toBe(false);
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
    const { ev, pays } = payments([...times(6, () => structuredClone(greed)), ...times(6, () => chef()), ...small, ...swamps(16)], { turns: 8, trials: 80 });
    // A turn whose first use is the Chef's had no mana for Greed's or no Greed out; one with both has Greed's first.
    const turns = new Map<string, string[]>(); for (const p of pays) { const k = `${p.trial}/${p.turn}`; turns.set(k, [...(turns.get(k) ?? []), p.card]); }
    // What the Chef's use drew can bring either: a Greed or a land that came late.
    const cameLate = (k: string): boolean => { const now = ev.filter((e) => `${e.trial}/${e.turn}` === k), at = now.findIndex((e) => e.kind === "step" && e.clause?.startsWith("Dockside Chef") === true); return now.slice(at).some((e) => e.kind === "emit" && (e.event === EV_LAND_PLAY || (e.event === EV_CAST && e.card === "Greed"))); };
    const both = [...turns].filter(([k, t]) => t.includes("Greed") && t.includes("Dockside Chef") && !cameLate(k)).map(([, t]) => t);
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
    const FEW = "declined: the deck holds fewer permanents the pilot would sacrifice than it asks for";
    expect(row([chefAsking("2", {}), cheap(1, "One")], "Dockside Chef", 1)).toBe(FEW);
    expect(row([chefAsking("2", {}), cheap(1, "One"), cheap(2, "Two")], "Dockside Chef", 1)).toBeUndefined();
    const saucer = real("The Gold Saucer", { oracleText: "{T}: Add {C}.\n{3}, {T}, Sacrifice two artifacts: Draw a card." }); saucer.tags = { ...saucer.tags!, units: saucer.tags!.units!.filter((u) => u.clause !== 2).map((u, i) => ({ ...u, clause: i + 1 })) } as never;
    expect(row([saucer, cheap(1, "Trinket", "Artifact")], "The Gold Saucer", 2)).toBe(FEW);
    expect(row([chefAsking("1", { token: true }), cheap(1, "One")], "Dockside Chef", 1)).toBe("declined: the deck holds nothing the pilot would sacrifice for it");
  });
  test("a minor effect never eats a creature: High Market and Viscera Seer sit still", () => {
    const { ev } = play([...times(6, () => real("High Market")), ...times(6, () => real("Viscera Seer")), ...small, ...swamps(12)], { turns: 8 });
    expect(sacrifices(ev)).toEqual([]);
  });
  test("a land for a creature is ramp, and waits for the empty hand all the same (Wight of the Reliquary)", () => {
    const { pays, ev } = payments([...times(4, () => act("Wight of the Reliquary", { manaCost: "{1}", manaValue: 3 })), ...small, ...swamps(20)], { turns: 8, trials: 100 });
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
    const { pays, ev } = payments([...times(6, () => real("Trade Routes", { manaCost: "{0}", manaValue: 0 })), ...times(6, () => vanilla(9)), ...swamps(28)], { turns: 7 });
    expect(pays.length).toBeGreaterThan(40);
    expect(new Set(pays.flatMap((p) => p.discarded))).toEqual(new Set(["Swamp"]));
    expect(pays.every((p) => p.discarded.length === 1)).toBe(true);
    expect(steps(ev, "Trade Routes#2")).toHaveLength(pays.length);
    expect(costs(ev)).toHaveLength(pays.length);
    // The turn's land was played before the first of them.
    for (const c of costs(ev)) expect(ev.some((e) => e.trial === c.trial && e.turn === c.turn && e.kind === "emit" && e.event === EV_LAND_PLAY && ev.indexOf(e) < ev.indexOf(c)), `trial ${c.trial} T${c.turn}`).toBe(true);
  });
  test("a land drawn at the end step before our turn may be discarded with the turn's land play unused: no land is played there (CR 305.3)", () => {
    const answer = vanilla(1, "Instant", "Answer"); answer.card = { ...answer.card, manaCost: "{B}" } as never;
    const { pays, ev } = payments([...times(6, () => real("Trade Routes", { manaCost: "{0}", manaValue: 0 })), ...times(8, () => real("Village Rites", { manaCost: "{1}" })), ...times(8, () => cheap(1, "One")), ...times(6, () => structuredClone(answer)), ...swamps(16)], { holdUp: "held", answers: new Set(["Answer"]), turns: 9, trials: 300 });
    expect(pays.filter((p) => p.clause === "Trade Routes#2").length).toBeGreaterThan(40);
    expect(casts(ev, "Village Rites").length).toBeGreaterThan(40);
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
  // THE OWNER'S RULING OF 2026-12-24 ON DISCARDING TO DRAW ("with a card to spare", "extra land first"), as a trigger that asks for a card has it.
  describe("a loot gives up a card to spare, or waits", () => {
    const LOOT = "Anje Falkenrath#2";
    const looter = (): DeckCard => { const d = act("Anje Falkenrath", { manaCost: "{0}", manaValue: 0, oracleText: "Haste\n{T}, Discard a card: Draw a card.", keywords: ["Haste"] }); d.tags = { ...d.tags!, units: d.tags!.units!.filter((u) => u.clause === 2) } as never; return d; };
    /** The games, with the mana each turn left, and the cards of the hand before each payment, by the events alone. */
    const loot = (deck: DeckCard[], extra: Partial<LegacyOptions> = {}): ReturnType<typeof payments> & { idle: Map<string, number>; uses: { q: string; at: number; out: string }[] } => {
      const idle = new Map<string, number>();
      countCheck.on = true;
      try {
        const r = payments(deck, { turns: 8, trials: 150, holdTrace: (h) => idle.set(`${h.trial}|${h.turn}`, h.landsOnBoard - h.steps.reduce((n, x) => n + x.pips.length, 0)), ...extra });
        const uses = r.ev.flatMap((e, i) => (e.kind === "discard" && (e.event & COST) !== 0 ? [{ q: `${e.trial}|${e.turn}`, at: i, out: e.card }] : []));
        return { ...r, idle, uses };
      } finally { countCheck.on = false; }
    };
    test("never a card the turn's mana could still cast (Stromkirk Occultist with six idle lands)", () => {
      const { uses, idle, ev } = loot([looter(), ...times(12, () => cheap(3, "Three")), ...times(6, () => cheap(5, "Five")), ...swamps(20)], { forceName: "Anje Falkenrath" });
      expect(steps(ev, LOOT)).toHaveLength(uses.length);
      expect(uses.length).toBeGreaterThan(100);
      for (const u of uses) if (u.out !== "Swamp") expect(idle.get(u.q)!, `${u.q} ${u.out}`).toBeLessThan(u.out === "Three" ? 3 : 5);
    });
    test("nor one that a payment of the planned spell in other colours would leave the mana for (Hate Mirage beside Bone Miser)", () => {
      const coloured = (name: string, manaValue: number, manaCost: string): DeckCard => { const v = vanilla(manaValue, "Creature — Bear", name); v.card = { ...v.card, manaCost } as never; return v; };
      const deck = (): DeckCard[] => [looter(), ...times(9, () => coloured("Miser", 5, "{4}{B}")), ...times(9, () => coloured("Mirage", 4, "{3}{R}")), ...swamps(16), ...mountains(5)];
      // `countCheck` counts the mana by itself as each card is given up, and throws.
      for (const over of [{}, { holdUp: "held" as const, answers: new Set(["Answer"]) }]) expect(loot(deck(), { forceName: "Anje Falkenrath", turns: 11, trials: 300, ...over }).uses.length).toBeGreaterThan(100);
    });
    // What a run is asked to count is asked of the same games: no question draws from the policy's stream, and none leaves an answer another one takes.
    const answer = (): DeckCard => { const v = vanilla(2, "Instant", "Answer"); v.card = { ...v.card, manaCost: "{1}{B}" } as never; return v; };
    const ramp = (): DeckCard[] => [looter(), ...times(6, () => act("Wayfarer's Bauble")), ...times(8, answer), ...times(6, () => cheap(6, "Six")), ...times(4, () => cheap(3, "Three")), ...swamps(18)];
    /** Asked for {1} too, it waits for the spells, whose choice draws from the stream after the snapshot. */
    const paid = (): DeckCard => { const d = looter(), u = d.tags!.units![0]!; d.card = { ...d.card, oracleText: "Haste\n{1}, {T}, Discard a card: Draw a card." } as never; u.cost = { ...u.cost, mana: "{1}" } as never; return d; };
    const ties = (): DeckCard[] => [paid(), ...Array.from({ length: 20 }, (_, i) => cheap(2 + (i % 2) * 3, `Card ${i}`)), ...swamps(18)];
    test.each<[string, () => DeckCard[], 0 | "held"]>([["cards worth the same", ties, 0], ["cards worth the same, an answer held", ramp, "held"]])("the games are the same with the do-nothing and hand counts and without: %s", (_n, deck, holdUp) => {
      const run = (counts: Partial<LegacyOptions>): string[] => loot(deck(), { forceName: "Anje Falkenrath", answers: new Set(["Answer"]), holdUp, memoCheck: false, ...counts }).ev.map((e) => JSON.stringify(e));
      const without = run({ doNothing: undefined, landsInHand: undefined });
      expect(run({ doNothing: "perGame", landsInHand: "perGame" })).toEqual(without);
      expect(without.some((e) => e.includes(LOOT))).toBe(true);
    });
    test("a ramp ability whose mana is kept is in the snapshot's question and not in the use's: the answer of one is not the other's (`memoCheck`)", () => {
      expect(loot(ramp(), { forceName: "Anje Falkenrath", answers: new Set(["Answer"]), holdUp: "held", landsInHand: "perGame", trials: 300 }).uses.length).toBeGreaterThan(100);
    });
    test("an extra land first, then the dearest card, and never the last land", () => {
      const { uses, ev } = loot([looter(), ...times(8, () => cheap(8, "Eight")), ...times(8, () => cheap(9, "Nine")), ...swamps(22)], { forceName: "Anje Falkenrath", trials: 300 });
      const seen: Record<string, number> = {};
      for (const u of uses) {
        // The land of the turn is down, so what is drawn next is a card or the only land.
        seen[u.out] = (seen[u.out] ?? 0) + 1;
        if (u.out === "Swamp") expect(ev[u.at]!.hand, u.q).toBeGreaterThan(1);
      }
      expect(Math.min(seen.Swamp!, seen.Nine!, seen.Eight!)).toBeGreaterThan(10);
      expect(seen.Nine!).toBeGreaterThan(seen.Eight!);
      const lands = loot([looter(), ...swamps(39)], { forceName: "Anje Falkenrath" });
      for (const u of lands.uses) expect(lands.ev[u.at]!.hand, u.q).toBeGreaterThan(1);
    });
    test("with nothing to spare it waits, and is used once a spell has drawn a card that is", () => {
      const visionary = (): DeckCard => { const d = structuredClone(visionaryRow) as DeckCard; d.card = { ...d.card, manaCost: "{1}", manaValue: 1 } as never; return d; };
      const { uses, ev } = loot([looter(), ...times(16, visionary), ...times(22, () => cheap(1, "One")), ...times(6, () => cheap(12, "Twelve")), ...swamps(17)], { forceName: "Anje Falkenrath", trials: 300, turns: 11 });
      let after = 0;
      for (const u of uses) { if (casts(ev, "Elvish Visionary").some((c) => `${c.trial}|${c.turn}` === u.q && ev.indexOf(c) < u.at)) after++; }
      expect(after).toBeGreaterThan(20);
    });
    test("where only a land pays, the last one of the hand is kept too (Trade Routes, #2146)", () => {
      // Every other card is cast for nothing, so after the spells the hand is lands alone.
      const routes = loot([real("Trade Routes", { manaCost: "{0}", manaValue: 0 }), ...times(20, () => cheap(0, "Free")), ...swamps(19)], { forceName: "Trade Routes" });
      expect(routes.uses.length).toBeGreaterThan(50);
      for (const u of routes.uses) expect(routes.ev[u.at]!.hand, u.q).toBeGreaterThan(1);
    });
    test("never an instant whose mana is kept for the opponents' turns, at the end step before ours neither", () => {
      const answer = vanilla(2, "Instant", "Answer"); answer.card = { ...answer.card, manaCost: "{1}{B}" } as never;
      const deck = (): DeckCard[] => [looter(), ...times(12, () => structuredClone(answer)), ...times(6, () => cheap(9, "Nine")), ...swamps(21)], over = { forceName: "Anje Falkenrath", answers: new Set(["Answer"]) };
      const held = loot(deck(), { ...over, holdUp: "held" });
      expect(held.uses.length).toBeGreaterThan(50);
      expect(new Set(held.uses.map((u) => u.out))).toEqual(new Set(["Swamp", "Nine"]));
    });
  });
  /** Is the first of the turn's uses that paid before a cast of a card the hand held (`heldBack`)? How many turns had both. */
  const beforeSpells = (ev: readonly Trace[], pays: readonly ExtraPayment[], clause: string, spell: string): { both: number; before: number } => {
    let both = 0, before = 0;
    for (const p of pays) {
      if (p.clause !== clause) continue;
      const use = ev.findIndex((e) => e.trial === p.trial && e.turn === p.turn && e.kind === "step" && e.clause === clause), cast = ev.reduce((at, e, i) => (e.trial === p.trial && e.turn === p.turn && e.kind === "emit" && e.event === EV_CAST && e.card === spell ? i : at), -1);
      if (cast < 0) continue;
      both++; if (use < cast && heldBack(ev, use, spell)) before++;
    }
    return { both, before };
  };
  test("without {T} it waits for the spells: Thunderhead Gunner", () => {
    const { ev, pays } = payments([...times(4, () => real("Thunderhead Gunner", { manaCost: "{0}", manaValue: 0 })), ...times(14, () => cheap(3, "Three")), ...swamps(20)], { turns: 7, trials: 100 });
    const { both, before } = beforeSpells(ev, pays, "Thunderhead Gunner#2", "Three");
    expect(both).toBeGreaterThan(20);
    expect(before).toBe(0);
  });
  test("{T} and life (Staff of Compleation), {T} and another permanent (Sage of Lat-Nam): after the spells", () => {
    const staff = act("Staff of Compleation", { name: "Staff", manaCost: "{0}", manaValue: 0, oracleText: "{T}, Pay 4 life: Draw a card." });
    staff.tags = { ...staff.tags!, units: staff.tags!.units!.filter((u) => u.clause === 4).map((u) => ({ ...u, clause: 1 })) } as never;
    const life = payments([...times(4, () => structuredClone(staff)), ...times(14, () => cheap(3, "Three")), ...swamps(20)], { turns: 7, trials: 100 });
    const l = beforeSpells(life.ev, life.pays, "Staff#1", "Three");
    expect(l.both).toBeGreaterThan(20);
    expect(l.before).toBe(0);
    // The hand is empty after its last spell only: a turn with a cast and a use has the cast first, and nothing is given up for the words of a hand still full.
    const sage = payments([...times(5, () => real("Sage of Lat-Nam", { manaCost: "{0}", manaValue: 0 })), ...times(10, () => cheap(0, "Trinket", "Artifact")), ...times(5, () => cheap(1, "One")), ...swamps(20)], { turns: 8, trials: 200 });
    expect(sage.pays.length).toBeGreaterThan(40);
    const s = beforeSpells(sage.ev, sage.pays, "Sage of Lat-Nam#1", "One");
    expect(s.both).toBeGreaterThan(10);
    expect(s.before).toBe(0);
  });
  test.each(["Insolent Neonate", "Masked Meower"])("%s, a card and itself for one card: only with an empty hand, a spare land for a card, after the spells", (n) => {
    const run = (keep: () => DeckCard): ReturnType<typeof payments> => payments([...times(8, () => real(n)), ...times(8, keep), ...mountains(24)], { turns: 8, trials: 150 });
    const { ev, pays } = run(() => cheap(2, "Two"));
    expect(pays.length).toBeGreaterThan(20);
    expect(new Set(pays.flatMap((p) => p.discarded))).toEqual(new Set(["Mountain"]));
    expect(sacrifices(ev).map((s) => s.victim)).toEqual(pays.map(() => n));
    const { both } = beforeSpells(ev, pays, `${n}#2`, "Two");
    expect(both).toBeGreaterThan(5);
    // A card in the hand that cannot be cast keeps it where it is.
    const cards = payments([...times(8, () => real(n)), ...times(20, () => vanilla(9)), ...mountains(12)], { turns: 5, trials: 60 });
    for (const p of cards.pays) expect(p.hand).toBe(0);
  });
  test("a commander in the hand is no card: it does not pay, is not discarded and does not keep the hand from being empty", () => {
    // A commander that makes mana starts in the hand, for the command zone; this one is never castable, so it stays there.
    const chief = elf(); chief.card = { ...chief.card, name: "Chief", manaCost: "{12}", manaValue: 12 } as never;
    const paid = payments([...times(9, () => free("Thrill of Possibility"))], { trials: 5, turns: 4, alsoPrice: [chief] });
    for (let t = 0; t < 5; t++) expect(casts(paid.ev, "Thrill of Possibility").filter((e) => e.trial === t)).toHaveLength(4);
    expect(paid.pays.some((p) => p.discarded.includes("Chief"))).toBe(false);
    const eats = payments([...times(6, () => chef()), ...times(10, () => cheap(1, "One")), ...swamps(20)], { turns: 8, trials: 60, alsoPrice: [chief] });
    expect(eats.pays.length).toBeGreaterThan(20);
  });
  test("a card is not discarded for a minor effect, and the list says why", () => {
    const { ev, res } = play([...times(8, () => act("Mindless Automaton", { manaCost: "{1}", manaValue: 1 })), ...swamps(22)], { reportUnhandled: true });
    expect(costs(ev)).toEqual([]);
    expect(res.unhandled!.find((u) => u.card === "Mindless Automaton" && u.clause === 2)?.reason).toBe("declined: discards a card for a minor effect");
  });
});

describe("a land is given up for as many lands", () => {
  const harrow = (over: Record<string, unknown> = {}): DeckCard => real("Harrow", over);
  const forests = (n: number): DeckCard[] => times(n, () => basic("Forest", "G"));
  const crop = (over: Record<string, unknown> = {}): DeckCard => real("Crop Rotation", over);
  /** Lands on the battlefield before each payment and at the end of the turn it was made in. */
  const net = (ev: Trace[], spell: string): number[] => casts(ev, spell).map((c) => {
    const at = ev.indexOf(c), field = (to: number): number => ev.slice(0, to).reduce((n, e) => n + (e.trial === c.trial && e.kind === "emit" && /^(Forest|Swamp|Mountain)$/.test(e.card) ? (e.event === EV_ENTERS ? 1 : e.event === EV_LEAVES ? -1 : 0) : 0), 0);
    // The payment is the sacrifice and the leaving right before the cast; the lands are in when the library is shuffled.
    let paidAt = at; while (ev[paidAt]!.kind !== "emit" || ev[paidAt]!.event !== EV_SACRIFICE) paidAt--;
    return field(ev.findIndex((e, i) => i > at && e.kind === "emit" && e.event === EV_SHUFFLE)) - field(paidAt);
  });
  test("Harrow: a land that made mana this turn goes and two come, so the board is one land up", () => {
    const { ev, pays } = payments([...times(8, () => harrow()), ...times(6, () => vanilla(9)), ...forests(26)], { turns: 7, trials: 80 });
    expect(pays.length).toBeGreaterThan(60);
    expect(new Set(pays.flatMap((p) => p.sacrificed))).toEqual(new Set(["Forest"]));
    expect(pays.every((p) => p.sacrificed.length === 1 && p.clause === null)).toBe(true);
    expect(new Set(net(ev, "Harrow"))).toEqual(new Set([1]));
  });
  test("Skyshroud Claim brings its two Forests once, and Blighted Woodland two for itself", () => {
    const moves = (ev: Trace[], from: number, trial: number): string[] => { const out: string[] = []; for (const e of ev.slice(from)) { if (e.trial !== trial || (e.kind === "emit" && e.event === EV_SHUFFLE)) break; if (e.kind === "emit" && (e.event === EV_ENTERS || e.event === EV_LEAVES) && /Forest|Woodland/.test(e.card)) out.push(`${e.event === EV_ENTERS ? "+" : "-"}${e.card}`); } return out; };
    const claim = play([...times(10, () => real("Skyshroud Claim")), ...times(4, () => vanilla(9)), ...forests(26)], { turns: 7, trials: 80 }).ev;
    const cs = casts(claim, "Skyshroud Claim");
    expect(cs.length).toBeGreaterThan(60);
    expect(new Set(cs.map((c) => moves(claim, claim.indexOf(c), c.trial).join()))).toEqual(new Set(["+Forest,+Forest"]));
    const wood = play([...times(12, () => real("Blighted Woodland")), ...times(6, () => vanilla(9)), ...forests(22)], { turns: 8, trials: 80 }).ev;
    const gone = wood.filter((e) => e.kind === "emit" && e.event === EV_SACRIFICE && e.card === "Blighted Woodland");
    expect(gone.length).toBeGreaterThan(20);
    expect(new Set(gone.map((e) => moves(wood, wood.indexOf(e), e.trial).join()))).toEqual(new Set(["-Blighted Woodland,+Forest,+Forest"]));
  });
  test("Crop Rotation: one goes and one comes", () => {
    const { ev } = payments([...times(8, () => crop()), ...times(6, () => vanilla(9)), ...forests(26)], { turns: 6, trials: 80 });
    expect(casts(ev, "Crop Rotation").length).toBeGreaterThan(60);
    expect(new Set(net(ev, "Crop Rotation"))).toEqual(new Set([0]));
  });
  test("a basic goes before any other tapped land", () => {
    // War Room makes {C}; with no commander it does nothing else.
    const tower = (): DeckCard => act("War Room");
    const { ev } = payments([...times(10, () => harrow()), ...times(12, tower), ...forests(14)], { turns: 7, trials: 150 });
    const both = sacrifices(ev).filter((s) => s.field.filter((n) => n === "War Room" || n === "Forest").length === 3 && s.field.includes("Forest") && s.field.includes("War Room"));
    expect(both.length).toBeGreaterThan(20);
    expect(new Set(both.map((s) => s.victim))).toEqual(new Set(["Forest"]));
    // With none on the battlefield the other land pays.
    const other = payments([...times(10, () => harrow({ manaCost: "{3}" })), ...times(22, tower), ...forests(6)], { turns: 7, trials: 150 }).pays;
    expect(other.some((p) => p.sacrificed[0] === "War Room")).toBe(true);
  });
  test("with no land tapped it waits: a free one with nothing cast before it, and one a rock pays for", () => {
    expect(casts(play([...times(12, () => crop({ manaCost: "{0}", manaValue: 0 })), ...forests(24)], { turns: 5 }).ev, "Crop Rotation")).toEqual([]);
    const ring = times(8, () => real("Sol Ring", { manaCost: "{0}", manaValue: 0 }));
    expect(casts(play([...times(12, () => crop({ manaCost: "{2}", manaValue: 2 })), ...ring, ...times(4, () => basic("Forest", "G"))], { turns: 5 }).ev, "Crop Rotation").length).toBeGreaterThan(0);
  });
  test("with fewer lands left to find than it gives up it waits", () => {
    // Every Forest is out or in the hand before long; nothing else is a land.
    const few = play([...times(20, () => crop()), ...times(3, () => basic("Forest", "G"))], { turns: 12, trials: 80 });
    expect(casts(few.ev, "Crop Rotation").length).toBeGreaterThan(10);
    expect(net(few.ev, "Crop Rotation").every((n) => n === 0)).toBe(true);
  });
  /** Crypt Ghast makes every Swamp tap for two, so a Swamp given up can leave mana in the pool; the deck is a curve of small spells, so many a turn can spend all of it. */
  const ghast = (over: Partial<LegacyOptions> = {}) => payments([...times(8, () => harrow({ manaCost: "{3}" })), ...times(6, () => crop({ manaCost: "{1}" })), ...times(6, () => real("Crypt Ghast", { manaCost: "{1}", manaValue: 1 })), ...times(5, () => vanilla(1)), ...times(5, () => vanilla(2)), ...times(4, () => vanilla(3)), ...swamps(20)], { turns: 7, trials: 150, ...over });
  test.each([[0 as const], ["held" as const]])("the mana a land left over when it was given up is in the plain spells' choice (holdUp %s)", (holdUp) => {
    // `extraCheck` makes each choice again under a bound no turn reaches, and throws when that finds more; too low a bound can also leave the choice with no answer at all.
    const { ev, pays } = ghast({ holdUp });
    expect(pays.length).toBeGreaterThan(100);
    const plain = casts(ev, "Vanilla 1").length + casts(ev, "Vanilla 2").length + casts(ev, "Vanilla 3").length;
    expect(plain).toBeGreaterThan(100);
  });
  test("nor does the choice lose the mana a source made while it counted more: Gaea's Cradle, and a creature given up after it was tapped", () => {
    // Two creatures for a free spell, so the Cradle that paid for the draw before it is worth two less than it made.
    const rites = (): DeckCard => { const d = real("Village Rites", { manaCost: "{0}", manaValue: 0 }); (d.tags as unknown as { units: { additional: { sacrifice: { amount: string }[] } }[] }).units[0]!.additional.sacrifice[0]!.amount = "2"; return d; };
    const { pays } = payments([...times(8, () => real("Gaea's Cradle")), ...times(12, () => cheap(0, "Memnite")), ...times(8, rites), ...times(4, () => real("Night's Whisper", { manaCost: "{1}", manaValue: 1 })), ...times(5, () => vanilla(1)), ...times(5, () => vanilla(2)), ...times(8, () => vanilla(3))], { turns: 5, trials: 300, scalingLiteral: true });
    expect(pays.length).toBeGreaterThan(100);
  }, 60_000);
  test("a land that can make more than one mana is never given up, though it alone was tapped: Ancient Tomb, Gruul Turf, Gaea's Cradle", () => {
    for (const n of ["Ancient Tomb", "Gruul Turf", "Gaea's Cradle"]) {
      const { pays, ev } = payments([...times(10, () => crop({ manaCost: "{1}" })), ...times(12, () => real(n)), ...times(8, () => cheap(0, "Memnite")), ...forests(10)], { turns: 6, trials: 150, scalingLiteral: true });
      expect(new Set(pays.flatMap((p) => p.sacrificed)), n).toEqual(new Set(["Forest"]));
      expect(ev.some((e) => e.kind === "emit" && e.event === EV_ENTERS && e.card === n), n).toBe(true);
    }
  });
  test("a search that runs only with extra costs finds no fetchland: one put there would tap for mana every turn", () => {
    for (const [n, over] of [["Crop Rotation", { manaCost: "{1}" }], ["Reshape the Earth", { manaCost: "{1}", manaValue: 1 }]] as const) {
      const { ev } = play([...times(10, () => real(n, over)), ...times(16, () => real("Windswept Heath")), ...forests(14)], { turns: 6, trials: 80 });
      // What enters between the search and the shuffle that ends it.
      const found: Trace[] = []; let on = false;
      for (const e of ev) { if (e.kind === "step") on = e.card === "search" ? e.clause!.startsWith(n) : on; else if (e.kind === "emit") { if (e.event === EV_SHUFFLE) on = false; else if (on && e.event === EV_ENTERS) found.push(e); } }
      expect(found.length, n).toBeGreaterThan(20);
      expect(new Set(found.map((e) => e.card)), n).toEqual(new Set(["Forest"]));
    }
  });
  test("nor does the search of an ability with such a cost (Wight of the Reliquary); a land that has a mana ability of its own is found (Flagstones of Trokair)", () => {
    const found = (land: string, spells: DeckCard[], over: Partial<LegacyOptions> = {}): Record<string, number> => {
      const { ev } = play([...spells, ...times(10, () => real(land)), ...forests(12)], { turns: 7, trials: 80, ...over });
      const n: Record<string, number> = {}; let on = false;
      for (const e of ev) { if (e.kind === "step" && e.card === "search") on = true; else if (e.kind === "emit") { if (e.event === EV_SHUFFLE) on = false; else if (on && e.event === EV_ENTERS) n[e.card!] = (n[e.card!] ?? 0) + 1; } }
      return n;
    };
    const wight = found("Windswept Heath", [...times(8, () => real("Wight of the Reliquary", { manaCost: "{1}", manaValue: 1 })), ...times(12, () => cheap(0, "Memnite"))]);
    expect(wight["Forest"]).toBeGreaterThan(20);
    expect(wight["Windswept Heath"]).toBeUndefined();
    expect(found("Flagstones of Trokair", times(10, () => crop({ manaCost: "{1}" })))["Flagstones of Trokair"]).toBeGreaterThan(10);
  });
  test("the mana the land made is spent once, and what is left of it still pays: a Harrow and a spell in one turn", () => {
    const { ev } = play([...times(8, () => harrow()), ...times(12, () => cheap(2, "Two")), ...forests(24)], { turns: 7, trials: 150 });
    let lands = 0, trial = -1, tight = 0;
    const turns = new Map<string, { had: number; spent: number }>();
    for (const e of ev) {
      if (e.kind !== "emit") continue;
      if (e.trial !== trial) { trial = e.trial; lands = 0; }
      const k = `${e.trial}/${e.turn}`, r = turns.get(k) ?? { had: lands, spent: 0 }; turns.set(k, r);
      if (e.event === EV_ENTERS && e.card === "Forest") { lands++; r.had++; } else if (e.event === EV_LEAVES && e.card === "Forest") lands--;
      else if (e.event === EV_CAST) r.spent += e.card === "Harrow" ? 3 : 2;
    }
    for (const [k, r] of turns) { expect(r.spent, k).toBeLessThanOrEqual(r.had); if (r.spent === 5 && r.had === 5) tight++; }
    expect(tight, "turns that spent the mana of the fetched lands too").toBeGreaterThan(5);
  });
  test.each([[0 as const], ["held" as const]])("the held answer stays payable (holdUp %s; `extraCheck` throws otherwise)", (holdUp) => {
    const answer = cheap(2, "Answer", "Instant"); answer.card = { ...answer.card, manaCost: "{G}{G}" } as never;
    const { pays } = payments([...times(8, () => harrow()), ...times(4, () => crop()), ...times(8, () => structuredClone(answer)), ...forests(22)], { holdUp, answers: new Set(["Answer"]), turns: 8, trials: 120 });
    expect(pays.length).toBeGreaterThan(60);
  });
  test("at the end step before our turn too: Crop Rotation waits for a land that made mana there", () => {
    const answer = vanilla(1, "Instant", "Answer"); answer.card = { ...answer.card, manaCost: "{G}" } as never;
    const { pays } = payments([...times(10, () => crop()), ...times(10, () => structuredClone(answer)), ...times(4, () => vanilla(9)), ...forests(22)], { holdUp: "held", answers: new Set(["Answer"]), turns: 7, trials: 120 });
    expect(pays.length).toBeGreaterThan(40);
  });
  test("a land the answer's colour hangs on is not given up: Urborg makes the Forests black", () => {
    const answer = cheap(1, "Answer", "Instant"); answer.card = { ...answer.card, manaCost: "{B}" } as never;
    const { pays } = payments([...times(10, () => crop({ manaCost: "{1}" })), ...times(2, () => real("Urborg, Tomb of Yawgmoth")), ...times(8, () => structuredClone(answer)), ...forests(20)], { holdUp: "held", answers: new Set(["Answer"]), turns: 6, trials: 400 });
    expect(pays.length).toBeGreaterThan(60);
  });
  test("a card that gives up a land and brings none is never cast, and the list says why", () => {
    const toll = withCostOf("Village Rites", "Harrow", { name: "Toll", manaCost: "{B}" });
    const { ev, res } = play([...times(12, () => structuredClone(toll)), ...swamps(24)], { reportUnhandled: true });
    expect(casts(ev, "Toll")).toEqual([]);
    expect(res.unhandled!.filter((u) => u.card === "Toll").map((u) => [u.clause, u.reason])).toEqual([[1, "whole-card: declined: gives up a land and brings back fewer"], [2, "whole-card: declined: gives up a land and brings back fewer"]]);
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
  test("the not-run list: no row for a rock; a land that would draw keeps its own", () => {
    const SOURCE = "declined: gives up a mana source";
    const row = (n: string): string[] => play([act(n), ...swamps(20)], { trials: 1, turns: 1, reportUnhandled: true }).res.unhandled!.filter((u) => u.card === n).map((u) => u.reason);
    for (const n of ["Mind Stone", "Commander's Sphere"]) expect(row(n), n).toEqual([]);
    expect(row("Fiery Islet")).toEqual([SOURCE]);
  });
  test("a commander is never given up, a rock or not", () => {
    const { ev, res } = play(swamps(30), { alsoPrice: [stone()], turns: 7, reportUnhandled: true });
    expect(ev.some((e) => e.kind === "emit" && e.event === EV_ENTERS && e.card === "Mind Stone")).toBe(true);
    expect(sacrifices(ev)).toEqual([]);
    expect(res.unhandled!.map((u) => u.reason)).toEqual(["declined: gives up a mana source"]);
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
  test("a hand whose only cheap spell waits is no keep: every such game goes to six, and one with a spell of the same cost that does not wait keeps seven", () => {
    const sizes = (cheapest: () => DeckCard): Set<number> => { const s = new Set<number>(); play([...times(12, cheapest), ...times(10, () => vanilla(6)), ...islands(18)], { mulligan: true, turns: 1, observeOpen: (g) => s.add(g.hand.length) }); return s; };
    expect(sizes(() => blue({ manaValue: 1, manaCost: "{U}" }))).toEqual(new Set([6]));
    expect(sizes(() => vanilla(1)).has(7)).toBe(true);
  });
  test("nor does a cheap commander that waits make a keep", () => {
    const boss = blue({ name: "Boss" }), s = new Set<number>();
    play([...times(20, () => vanilla(6)), ...islands(20)], { mulligan: true, turns: 1, alsoPrice: [boss], observeOpen: (g) => s.add(g.hand.length) });
    expect(s).toEqual(new Set([6]));
  });
  test("a card with no tags waits too: its printed cost is not read (Main Event Horizon), and without that line it is cast", () => {
    // Oracle text from Mongo, no tags row there either.
    const COST_LINE = "As an additional cost to cast this spell, choose A through M or N through Z.\n";
    const main = (line: string) => (): DeckCard => ({ card: { ...vanilla(1, "Sorcery", "Main Event Horizon").card, oracleText: `${line}Destroy each creature whose name begins with a letter in the chosen range.` }, tags: null }) as unknown as DeckCard;
    const n = (line: string): number => casts(play([...times(12, main(line)), ...mountains(28)]).ev, "Main Event Horizon").length;
    expect(n(COST_LINE)).toBe(0);
    expect(n("")).toBeGreaterThan(20);
  });
});

describe("a card that waits", () => {
  test.each(["Demand Answers", "Toxic Deluge", "Culling the Weak", "Skaab Ruinator"])("%s is never cast, in either arm; a card of the same cost that asks for nothing more is", (n) => {
    const deck = (card: () => DeckCard): DeckCard[] => [...times(14, card), ...times(6, () => vanilla(1, "Instant", "Answer")), ...times(4, () => vanilla(2)), ...mountains(20)];
    const o = { answers: new Set(["Answer"]) };
    for (const holdUp of [0, "held"] as const) expect(casts(play(deck(() => real(n, { manaCost: "{1}", manaValue: 1 })), { ...o, holdUp }).ev, n), String(holdUp)).toEqual([]);
    expect(casts(play(deck(() => vanilla(1, "Sorcery", n)), o).ev, n).length).toBeGreaterThan(0);
  });
  test("it is not payable either: a hand of nothing but such cards is a turn with nothing to do", () => {
    const r = play([...times(20, () => real("Demand Answers", { manaCost: "{1}", manaValue: 1 })), ...mountains(20)]).res, other = play([...times(20, () => vanilla(1)), ...mountains(20)]).res;
    expect(r.doNothing!.nothingPayable.at(-1)).toBe(40);
    expect(other.doNothing!.nothingPayable.at(-1)).toBeLessThan(40);
  });
  test("a commander whose cost is not read stays in the command zone, and one with none is cast", () => {
    const run = (boss: DeckCard): number => casts(play([...times(10, () => vanilla(2)), ...mountains(30)], { alsoPrice: [boss] }).ev, "Boss").length;
    expect(run(real("Skaab Ruinator", { name: "Boss", manaCost: "{1}", manaValue: 1 }))).toBe(0);
    expect(run(vanilla(1, "Legendary Creature — Bear", "Boss"))).toBeGreaterThan(0);
  });
});

/** THE GUARD OF THE LAND COSTS: random decks that mix them with a sacrifice, lands of several mana, a tap bonus, a curve of small spells and held answers, played with every check on (`play`'s `memoCheck`; `extraCheck` makes the plain step's choice again under a bound no turn reaches). A crash, a payment that is not the printed one or a choice cut short throws. */
const basicAnswer = (cost: string) => (): DeckCard => { const v = vanilla(cost.length / 3, "Instant", `Answer ${cost}`); v.card = { ...v.card, manaCost: cost } as never; return v; };
describe("random decks of land costs, a sacrifice and lands of several mana", () => {
  const green = basicAnswer("{G}"), two = basicAnswer("{1}{G}");
  const parts: [string, () => DeckCard, number, number][] = [
    ["Harrow", () => real("Harrow"), 2, 7], ["Harrow {2}", () => real("Harrow", { manaCost: "{1}{G}", manaValue: 2 }), 2, 6], ["Crop Rotation", () => real("Crop Rotation"), 2, 7], ["Village Rites", () => real("Village Rites", { manaCost: "{1}" }), 1, 4], ["Village Rites {0}", () => real("Village Rites", { manaCost: "{0}", manaValue: 0 }), 0, 5],
    ["Gaea's Cradle", () => real("Gaea's Cradle"), 0, 3], ["Ancient Tomb", () => real("Ancient Tomb"), 0, 3], ["Gruul Turf", () => real("Gruul Turf"), 0, 3], ["Windswept Heath", () => real("Windswept Heath"), 0, 2], ["Crypt Ghast", () => real("Crypt Ghast", { manaCost: "{1}", manaValue: 1 }), 3, 8],
    ["Memnite", () => cheap(0, "Memnite"), 0, 8], ["Vanilla 1", () => vanilla(1), 3, 6], ["Vanilla 2", () => vanilla(2), 3, 6], ["Vanilla 3", () => vanilla(3), 2, 5], ["Vanilla 5", () => vanilla(5), 0, 3],
    ["Skyshroud Claim", () => real("Skyshroud Claim"), 0, 2], ["Commander's Sphere", () => act("Commander's Sphere"), 0, 3], ["Answer", green, 0, 3], ["Answer 2", two, 0, 2], ["Forest", () => basic("Forest", "G"), 5, 9], ["Swamp", () => basic("Swamp", "B"), 10, 16],
  ];
  test.each([1, 2, 3, 4, 5, 6])("deck %i", (seed) => {
    let x = seed * 7919; const next = (n: number): number => { x = (x * 48271) % 2147483647; return x % n; };
    const deck = parts.flatMap(([, f, lo, hi]) => times(lo + next(hi - lo + 1), f));
    for (const holdUp of [0, "held"] as const) {
      const { pays } = payments(deck, { holdUp, answers: new Set(["Answer {G}", "Answer {1}{G}"]), turns: 9, trials: 200, seed, scalingLiteral: true });
      expect(pays.filter((p) => p.card === "Harrow" || p.card === "Crop Rotation").length).toBeGreaterThan(50);
    }
  }, 20_000);
});

test("the check itself: it saw every costed cast above", () => {
  expect(extraCheck.casts).toBeGreaterThan(200);
  expect(extraCheck.acts).toBeGreaterThan(200);
  expect(extraCheck.rocks).toBeGreaterThan(200);
  expect(extraCheck.paid).toBe(extraCheck.casts + extraCheck.acts);
});
