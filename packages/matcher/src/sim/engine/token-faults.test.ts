/** WHAT THE COMPARISON OF THE TOKENS FOUND (#1993, #2127): games of real decks in which the engine did what the printed cards do not let it, each made small. Real rows from Mongo (`__fixtures__/token-fault-cards.json`, read at DERIVE 648, and the older fixtures), with cheaper costs where a test needs them. */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import type { DeckCard } from "../../types.js";
import { countCheck } from "./counts.js";
import { EV_CAST, EV_COUNTER_ADDED, EV_ENTERS, EV_LEAVES, EV_SACRIFICE } from "./events.js";
import { boardCheck, extraCheck, simulateLegacy, tokenCheck, zoneCheck, type LegacyOptions } from "./legacy.js";
import { heldUpCheck } from "./legacy-support.js";
import { searchLimits, searchLog } from "./search-limits.js";

vi.setConfig({ testTimeout: 60_000 });
const rows = (f: string): Record<string, unknown> => JSON.parse(readFileSync(new URL(`./__fixtures__/${f}.json`, import.meta.url), "utf8")) as Record<string, unknown>;
const spire = (JSON.parse(readFileSync(new URL("../../fixtures/goldfish-cards.json", import.meta.url), "utf8")) as DeckCard[]).find((c) => c.card.name === "Spire of Industry")!;
const fx: Record<string, unknown> = { "Spire of Industry": spire, ...rows("token-cards"), ...rows("creature-token-cards"), ...rows("clause-sacrifice-class-cards"), ...rows("token-fault-cards"), "Spined Fluke": rows("payment-fault-cards")["Spined Fluke"], "Vampiric Rites": rows("extra-cost-cards")["Vampiric Rites"] };
const real = (n: string, over: Record<string, unknown> = {}): DeckCard => { const d = structuredClone(fx[n]) as DeckCard; if (d === undefined) throw new Error(n); d.card = { ...d.card, ...over } as never; return d; };
const times = (n: number, f: (i: number) => DeckCard): DeckCard[] => Array.from({ length: n }, (_, i) => f(i));
const land = (name: string, color: string): DeckCard => ({ card: { name, typeLine: `Basic Land — ${name}`, oracleText: `({T}: Add {${color}}.)`, keywords: [], colors: [], colorIdentity: [color], producedMana: [color], manaValue: 0, manaCost: "", layout: "normal" }, tags: null }) as unknown as DeckCard;
const plain = (manaCost: string, manaValue: number, name: string, typeLine = "Sorcery"): DeckCard => ({ card: { name, typeLine, oracleText: "", keywords: [], colors: [], colorIdentity: [], manaValue, manaCost, power: "1", toughness: "1", layout: "normal" }, tags: null }) as unknown as DeckCard;
/** Never castable. */
const dear = (n: number): DeckCard[] => times(n, (i) => plain("{40}", 40, `Dear ${i}`));

type Trace = Parameters<NonNullable<LegacyOptions["clauseTrace"]>>[0];
const play = (deck: DeckCard[], extra: Partial<LegacyOptions> = {}): Trace[] => {
  const ev: Trace[] = [];
  simulateLegacy(deck, { answers: new Set<string>(), protection: new Set<string>(), trials: 100, turns: 9, seed: 5, holdUp: 0, mulligan: false, memoCheck: true, clauseTrace: (e) => ev.push(e), ...extra });
  return ev;
};
/** Each time the clause resolved: what was out by name, the cards in the graveyard, and what got a counter from it. */
const gave = (ev: readonly Trace[], clause: string): { out: ReadonlyMap<string, number>; gy: number; on: string[] }[] => {
  const all: { out: ReadonlyMap<string, number>; gy: number; on: string[] }[] = [], out = new Map<string, number>();
  let t = -1;
  ev.forEach((e, at) => {
    if (e.trial !== t) { t = e.trial; out.clear(); }
    if (e.kind === "emit" && (e.event === EV_ENTERS || e.event === EV_LEAVES)) out.set(e.card, (out.get(e.card) ?? 0) + (e.event === EV_ENTERS ? 1 : -1));
    if (e.kind !== "step" || e.clause !== clause) return;
    const on: string[] = [];
    for (let k = at + 1; k < ev.length && ev[k]!.kind === "emit" && ev[k]!.event === EV_COUNTER_ADDED; k++) on.push(ev[k]!.card);
    all.push({ out: new Map(out), gy: e.gy, on: on.sort() });
  });
  return all;
};
const CHECKS = [countCheck, extraCheck, boardCheck, zoneCheck, heldUpCheck, tokenCheck];
beforeAll(() => { for (const c of CHECKS) c.on = true; });
afterAll(() => { for (const c of CHECKS) c.on = false; });

test.each([0, "held"] as const)("no Treasure is given up for a set the choice no longer finds: its budget ended between the set with all of them and the one with the fewest (holdUp %s)", (holdUp) => {
  // Five lands and two Treasures: three and three with one of them is worth more than the five without. With the budget of the game spent by then the choice with one takes the five.
  const deck = [...times(8, () => real("Rapacious Dragon", { manaCost: "{2}", manaValue: 2 })), ...times(24, (i) => plain(i % 2 === 0 ? "{4}{R}" : "{2}{R}", i % 2 === 0 ? 5 : 3, `Spell ${i}`, i % 3 === 0 ? "Creature — Bear" : "Sorcery")), ...times(26, () => land("Mountain", "R"))];
  const was = { ...searchLimits }, cut = searchLog.choices;
  let gone = 0, idle = 0;
  for (const c of CHECKS) c.on = false;
  try {
    for (const steps of [480, 500, 520]) {
      Object.assign(searchLimits, { choice: steps, game: steps, least: 10 });
      const ev = play(deck, { holdUp, trials: 150, seed: 1, memoCheck: false }).filter((e) => e.kind === "emit" && (e.event === EV_CAST || (e.event === EV_SACRIFICE && e.card === "Treasure Token")));
      ev.forEach((e, k) => { if (e.event !== EV_SACRIFICE) return; gone++; const next = ev.slice(k + 1).find((x) => x.event === EV_CAST); if (next === undefined || next.trial !== e.trial || next.turn !== e.turn) idle++; });
    }
  } finally { Object.assign(searchLimits, was); for (const c of CHECKS) c.on = true; }
  expect(searchLog.choices).toBeGreaterThan(cut);
  expect(gone).toBeGreaterThan(1_000);
  expect(idle).toBe(0);
});

describe("a counter on each creature we control goes on what is a creature now", () => {
  const forests = (n: number): DeckCard[] => times(n, () => land("Forest", "G"));
  test("Karametra gets one from Abzan Ascendancy while our devotion to green and white is seven or more, and none below it", () => {
    const KARAMETRA = "Karametra, God of Harvests";
    const ev = play([...times(6, () => real(KARAMETRA, { manaCost: "{G}{G}", manaValue: 2 })), ...times(14, () => real("Abzan Ascendancy", { manaCost: "{1}", manaValue: 1 })), ...times(10, () => plain("{G/W}{G/W}", 2, "Grove", "Enchantment")), ...times(4, () => plain("{1}", 1, "Bear", "Creature — Bear")), ...forests(26)]);
    let is = 0, not = 0;
    for (const { out, on } of gave(ev, "Abzan Ascendancy#1")) {
      // A symbol of both colours counts once (CR 700.5).
      const gods = out.get(KARAMETRA) ?? 0, devotion = 2 * (gods + (out.get("Grove") ?? 0)), bears = Array.from({ length: out.get("Bear") ?? 0 }, () => "Bear");
      if (gods > 0) { if (devotion >= 7) is++; else not++; }
      expect(on).toEqual([...bears, ...Array.from({ length: devotion >= 7 ? gods : 0 }, () => KARAMETRA)]);
    }
    expect(is).toBeGreaterThan(10);
    expect(not).toBeGreaterThan(10);
  });
  test("The Warring Triad gets one with eight cards in our graveyard, and none with fewer", () => {
    const ev = play([...times(6, () => real("The Warring Triad", { manaCost: "{1}", manaValue: 1 })), ...times(10, () => real("Abzan Ascendancy", { manaCost: "{2}", manaValue: 2 })), ...times(26, () => plain("{0}", 0, "Dust")), ...forests(18)], { turns: 14 });
    let is = 0, not = 0;
    for (const { out, gy, on } of gave(ev, "Abzan Ascendancy#1")) {
      const triads = out.get("The Warring Triad") ?? 0;
      if (triads > 0) { if (gy >= 8) is++; else not++; }
      expect(on).toHaveLength(gy >= 8 ? triads : 0);
    }
    expect(is).toBeGreaterThan(10);
    expect(not).toBeGreaterThan(10);
  });
  // #2127: a changeling is every creature type (CR 702.73a).
  test("a changeling is a Plant to Avenger of Zendikar's landfall", () => {
    const ev = play([...times(8, () => real("Avenger of Zendikar", { manaCost: "{2}", manaValue: 2 })), ...times(10, () => real("Universal Automaton")), ...times(6, () => plain("{1}", 1, "Bear", "Creature — Bear")), ...times(6, () => plain("{1}", 1, "Fern", "Creature — Plant")), ...forests(30)]);
    let seen = 0;
    for (const { out, on } of gave(ev, "Avenger of Zendikar#2")) {
      const some = (n: string): string[] => Array.from({ length: out.get(n) ?? 0 }, () => n);
      if (some("Universal Automaton").length > 0) seen++;
      expect(on.filter((n) => n !== "Plant Token")).toEqual([...some("Fern"), ...some("Universal Automaton")]);
    }
    expect(seen).toBeGreaterThan(20);
  });
  test("\"each other creature\" is every Bottle Gnomes and no Primeval Protector that enters", () => {
    const ev = play([...times(16, () => real("Bottle Gnomes", { manaCost: "{1}", manaValue: 1 })), ...times(12, () => real("Primeval Protector", { manaCost: "{2}{G}", manaValue: 3 })), ...forests(32)]);
    let seen = 0;
    for (const { out, on } of gave(ev, "Primeval Protector#2")) {
      const some = (n: string, less = 0): string[] => Array.from({ length: (out.get(n) ?? 0) - less }, () => n);
      seen += some("Bottle Gnomes").length;
      expect(on).toEqual([...some("Bottle Gnomes"), ...some("Primeval Protector", 1)]);
    }
    expect(seen).toBeGreaterThan(100);
  });
  test("Arixmethes is a creature from the fifth spell we cast after it entered", () => {
    const ISLE = "Arixmethes, Slumbering Isle", ev = play([...times(4, () => real(ISLE, { manaCost: "{G}", manaValue: 1 })), ...times(20, () => real("Abzan Ascendancy", { manaCost: "{1}", manaValue: 1 })), ...times(12, () => plain("{1}", 1, "Rite")), ...forests(24)]);
    // The spells cast since each one entered: nothing here makes one leave.
    let trial = -1, since: number[] = [], awake = 0, asleep = 0;
    ev.forEach((e, at) => {
      if (e.trial !== trial) { trial = e.trial; since = []; }
      if (e.kind === "emit" && e.event === EV_CAST) since = since.map((n) => n + 1);
      if (e.kind === "emit" && e.event === EV_ENTERS && e.card === ISLE) since.push(0);
      if (e.kind !== "step" || e.clause !== "Abzan Ascendancy#1") return;
      let on = 0;
      for (let k = at + 1; k < ev.length && ev[k]!.kind === "emit" && ev[k]!.event === EV_COUNTER_ADDED; k++) if (ev[k]!.card === ISLE) on++;
      const are = since.filter((n) => n >= 5).length;
      awake += are; asleep += since.length - are;
      expect(on).toBe(are);
    });
    expect(awake).toBeGreaterThan(20);
    expect(asleep).toBeGreaterThan(20);
  });
  // #2134: a god whose devotion is not met is no creature to give up, by an effect or as a cost.
  test("Spined Fluke takes itself as it enters and never a Karametra that is no creature", () => {
    const ev = play([...times(8, () => real("Karametra, God of Harvests", { manaCost: "{1}", manaValue: 1 })), ...times(12, () => real("Spined Fluke", { manaCost: "{1}", manaValue: 1 })), ...dear(10), ...forests(30)]);
    const given = ev.filter((e) => e.kind === "emit" && e.event === EV_SACRIFICE).map((e) => e.card);
    expect(given.length).toBeGreaterThan(50);
    expect(new Set(given)).toEqual(new Set(["Spined Fluke"]));
  });
  test("Vampiric Rites is not paid for with a Karametra that is no creature", () => {
    const ev = play([...times(10, () => real("Karametra, God of Harvests", { manaCost: "{1}", manaValue: 1 })), ...times(10, () => real("Vampiric Rites", { manaCost: "{1}", manaValue: 1 })), ...dear(10), ...times(30, () => land("Swamp", "B"))]);
    expect(ev.some((e) => e.kind === "emit" && e.event === EV_ENTERS && e.card === "Karametra, God of Harvests")).toBe(true);
    expect(ev.filter((e) => e.kind === "emit" && e.event === EV_SACRIFICE)).toEqual([]);
  });
  test("Gavony Township is not used for a Karametra that is no creature, alone on the board", () => {
    const ev = play([...times(8, () => real("Karametra, God of Harvests", { manaCost: "{1}", manaValue: 1 })), ...times(10, () => real("Gavony Township")), ...dear(12), ...forests(15), ...times(15, () => land("Plains", "W"))]);
    expect(ev.some((e) => e.kind === "emit" && e.event === EV_ENTERS && e.card === "Karametra, God of Harvests")).toBe(true);
    expect(gave(ev, "Gavony Township#2")).toEqual([]);
  });
});

/** Makes one Treasure as it enters. */
const keeper = (): DeckCard => real("Prosperous Innkeeper", { manaCost: "{1}", manaValue: 1 });
describe("a set of spells takes the fewest Treasures that pay it whole", () => {
  const LANDS = { Island: ["U", 10], Plains: ["W", 7], Swamp: ["B", 5] } as const, ARMOR = "T-45 Power Armor", LI = "Dr. Madison Li", SPIRE = "Spire of Industry";
  interface Turn { lands: string[]; gave: number; cast: string[]; /** An armor was out as the turn began: a Spire of Industry then makes any colour. */ armed: boolean }
  for (const holdUp of [0, "held"] as const) test(`T-45 Power Armor and Dr. Madison Li, one of them an artifact a land asks for (hold-up ${holdUp})`, () => {
    const deck = [...times(10, () => real(ARMOR)), ...times(10, () => real(LI)), ...times(10, keeper), ...times(8, () => real(SPIRE)), ...Object.entries(LANDS).flatMap(([n, [c, k]]) => times(k, () => land(n, c)))];
    let out = false, trial = -1, turn = -1;
    const turns = new Map<string, Turn>(), at = (e: { trial: number; turn: number }): Turn => { const k = `${e.trial}|${e.turn}`; let x = turns.get(k); if (x === undefined) turns.set(k, (x = { lands: [], gave: 0, cast: [], armed: false })); return x; };
    const ev = play(deck, { holdUp, trials: 1500, turns: 7, observe: (g) => { at(g).lands = [...g.landNames]; } });
    for (const e of ev) if (e.kind === "emit") {
      if (e.trial !== trial) { trial = e.trial; out = false; }
      if (e.turn !== turn) { turn = e.turn; at(e).armed = out; }
      if (e.event === EV_CAST) at(e).cast.push(e.card); else if (e.event === EV_SACRIFICE && e.card === "Treasure Token") at(e).gave++; else if (e.event === EV_ENTERS && e.card === ARMOR) out = true;
    }
    let some = 0;
    for (const { lands, gave, cast, armed } of turns.values()) {
      if (cast.length !== 2 || !cast.includes(ARMOR) || !cast.includes(LI) || (lands.includes(SPIRE) && !armed)) continue;
      // {2} and {U}{R}{W} from one mana of each land: no basic here makes red.
      const least = Math.max(0, 5 - lands.length, 1 + (lands.includes("Island") ? 0 : 1) + (lands.includes("Plains") ? 0 : 1) - lands.filter((n) => n === SPIRE).length);
      if (gave === 1) some++;
      expect([lands.join(), cast.join(), gave]).toEqual([lands.join(), cast.join(), least]);
    }
    expect(some).toBeGreaterThan(5);
  });
});

describe("a Treasure is given up for the payment that needs it", () => {
  for (const holdUp of [0, "held"] as const) test(`and nothing else of the turn is another for it (hold-up ${holdUp})`, () => {
    // A clause that can give a Treasure up has them all go before the first spell: a card never cast says which of the two is played.
    const taker = real("Perilous Research", { typeLine: "Sorcery", manaCost: "{40}", manaValue: 40 }), idle = structuredClone(taker);
    for (const u of idle.tags!.units as unknown as { steps: { op: string; object?: object }[] }[]) for (const x of u.steps) if (x.op === "sacrifice") x.object = { ...x.object, type: "land" };
    const deck = [...times(10, () => real("T-45 Power Armor")), ...times(10, () => real("Dr. Madison Li")), ...times(10, () => real("Rapacious Dragon", { manaCost: "{2}", manaValue: 2 })), ...times(8, () => real("Spire of Industry")), ...times(10, () => land("Island", "U")), ...times(7, () => land("Plains", "W")), ...times(5, () => land("Swamp", "B"))];
    const [late, first] = [idle, taker].map((c) => play([...deck, c], { holdUp, trials: 300, turns: 7 }));
    const rest = (ev: Trace[]): string[] => ev.filter((e) => e.card !== "Treasure Token").map((e) => [e.trial, e.turn, e.kind, e.event, e.card, e.clause].join());
    expect(JSON.stringify(late)).not.toBe(JSON.stringify(first));
    expect(rest(late!)).toEqual(rest(first!));
  });
  for (const holdUp of [0, "held"] as const) test(`not where the token a spell of the set makes grows a source first (hold-up ${holdUp})`, () => {
    const COHORT = "Irregular Cohort", GIANT = "Morophon, the Boundless";
    const deck = [...times(8, () => real(COHORT)), ...times(8, () => real(GIANT)), ...times(10, () => real("Harabaz Druid")), ...times(8, keeper), ...times(13, () => land("Plains", "W")), ...times(13, () => land("Forest", "G"))];
    const was = tokenCheck.idle, ev = play(deck, { scalingLiteral: true, holdUp, trials: 400, turns: 8 }), both = new Map<string, string[]>();
    for (const e of ev) if (e.kind === "emit" && (e.event === EV_CAST || (e.event === EV_SACRIFICE && e.card === "Treasure Token"))) both.set(`${e.trial}|${e.turn}`, [...(both.get(`${e.trial}|${e.turn}`) ?? []), e.card]);
    const sets = [...both.values()].filter((x) => x.includes(COHORT) && x.includes(GIANT));
    expect(sets.length).toBeGreaterThan(10);
    expect(sets.some((x) => x.includes("Treasure Token"))).toBe(true);
    // Every Treasure given up made mana a payment took.
    expect(tokenCheck.idle - was).toBe(0);
  });
});
