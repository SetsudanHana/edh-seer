/** EVERY SPELL THE TURN CASTS IS PAID FOR, where a spell of the chosen set changes what the rest is paid with (#2121). Real rows from Mongo (`__fixtures__/payment-fault-cards.json` and the older fixtures), with cheaper costs where a test needs them. */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { withTap } from "../../mana-test-support.js";
import type { DeckCard } from "../../types.js";
import { countCheck } from "./counts.js";
import { EV_CAST, EV_DRAW, EV_ENTERS, EV_LEAVES, EV_SACRIFICE } from "./events.js";
import { boardCheck, extraCheck, simulateLegacy, tokenCheck, zoneCheck, type LegacyOptions } from "./legacy.js";
import { heldUpCheck } from "./legacy-support.js";

vi.setConfig({ testTimeout: 60_000 });
const rows = (f: string): Record<string, unknown> => JSON.parse(readFileSync(new URL(`./__fixtures__/${f}.json`, import.meta.url), "utf8")) as Record<string, unknown>;
const leafkin = (JSON.parse(readFileSync(new URL("../../fixtures/goldfish-cards.json", import.meta.url), "utf8")) as DeckCard[]).find((c) => c.card.name === "Leafkin Druid")!;
const fx: Record<string, unknown> = { "Leafkin Druid": leafkin, ...rows("trigger-asks-cards"), ...rows("trigger-pay-cards"), ...rows("token-cards"), ...rows("extra-cost-cards"), ...rows("creature-token-cards"), ...rows("token-ability-cards"), ...rows("payment-fault-cards"), ...rows("x-paid-cards") };
const real = (n: string, over: Record<string, unknown> = {}): DeckCard => { const d = structuredClone(fx[n]) as DeckCard; if (d === undefined) throw new Error(n); d.card = { ...d.card, ...over } as never; return d; };
const cheap = (n: string): DeckCard => real(n, { manaCost: "{1}", manaValue: 1 });
const times = (n: number, f: (i: number) => DeckCard): DeckCard[] => Array.from({ length: n }, (_, i) => f(i));
const lands = (n: number, name: string, color: string): DeckCard[] => times(n, () => ({ card: { name, typeLine: `Basic Land — ${name}`, oracleText: `({T}: Add {${color}}.)`, keywords: [], colors: [], colorIdentity: [color], producedMana: [color], manaValue: 0, manaCost: "", layout: "normal" }, tags: null }) as unknown as DeckCard);
const spell = (manaCost: string, manaValue: number, name: string, typeLine = "Sorcery", colors: string[] = []): DeckCard => ({ card: { name, typeLine, oracleText: "", keywords: [], colors, colorIdentity: [], manaValue, manaCost, power: "1", toughness: "1", layout: "normal" }, tags: null }) as unknown as DeckCard;
const HELD = { holdUp: "held", answers: new Set(["Counterspell"]) } as Partial<LegacyOptions>;

type Trace = Parameters<NonNullable<LegacyOptions["clauseTrace"]>>[0];
interface Turn { lands: number; made: number; hand: string[]; cast: string[]; gave: string[]; ready: number; /** The Cradles out, the most creatures out at any time of the turn, and the payments of {1} a trigger asked for. */ cradles: number; most: number; paid: number }
/** Taps for one mana, of two colours: a payment taps the lands of one colour before it. */
const seer = (...colors: string[]): DeckCard => withTap(spell("{1}", 1, "Seer", "Creature — Human"), colors, 1);
/** What each turn had, cast and gave up. `ready`: the Seers out as it began. */
const play = (deck: DeckCard[], extra: Partial<LegacyOptions> = {}): Map<string, Turn> => {
  const creature = new Set(deck.concat(extra.alsoPrice ?? []).filter((d) => /Creature/.test(d.card.typeLine)).map((d) => d.card.name).concat("Soldier Token"));
  const out = new Map<string, Turn>(), ev: Trace[] = [], turn = (t: number, n: number): Turn => { const k = `${t}|${n}`; let x = out.get(k); if (x === undefined) { x = { lands: 0, made: 0, hand: [], cast: [], gave: [], ready: 0, cradles: 0, most: 0, paid: 0 }; out.set(k, x); } return x; };
  simulateLegacy(deck, { answers: new Set<string>(), protection: new Set<string>(), trials: 200, turns: 7, seed: 5, holdUp: 0, mulligan: false, memoCheck: true, scalingLiteral: true, clauseTrace: (e) => ev.push(e), ...extra, observe: (g) => { const x = turn(g.trial, g.turn); x.lands = g.landsOnBoard; x.cradles = g.landNames.filter((c) => c === "Gaea's Cradle").length; x.made = g.made; x.hand = g.hand.filter((c) => !c.isLand).map((c) => c.name); } });
  let at = -1, seen = -1, seers = 0, many = 0;
  for (const e of ev) {
    if (e.trial !== at) { at = e.trial; seers = 0; many = 0; seen = -1; }
    const x = turn(e.trial, e.turn);
    if (e.turn !== seen) { seen = e.turn; x.ready = seers; x.most = many; }
    if (e.kind === "pay" && e.event === 1) x.paid++;
    if (e.kind !== "emit") continue;
    if (e.event === EV_CAST) x.cast.push(e.card);
    if (e.event === EV_SACRIFICE) x.gave.push(e.card);
    if (creature.has(e.card) && (e.event === EV_ENTERS || e.event === EV_LEAVES)) { many += e.event === EV_ENTERS ? 1 : -1; x.most = Math.max(x.most, many); }
    if (e.card === "Seer" && (e.event === EV_ENTERS || e.event === EV_LEAVES)) seers += e.event === EV_ENTERS ? 1 : -1;
  }
  return out;
};

const CHECKS = [countCheck, extraCheck, boardCheck, zoneCheck, heldUpCheck, tokenCheck];
beforeAll(() => { for (const c of CHECKS) c.on = true; });
afterAll(() => { for (const c of CHECKS) c.on = false; });

describe("a creature given up as a spell of the set enters", () => {
  // A commander is given up last (`chooseSacrifice`), so where the Seers are all there is, one of them goes. The other commander is cast after it (the set's order is the hand's, then the command zone's).
  const boss = { alsoPrice: [cheap("Commander Greven il-Vec"), spell("{2}", 2, "Partner", "Legendary Creature — Bear")], trials: 400 };
  const deck = (): DeckCard[] => [...times(16, () => seer("U", "G")), ...times(6, () => cheap("Counterspell")), ...times(36, (i) => spell(`{${1 + (i % 3)}}`, 1 + (i % 3), `Bear ${i}`)), ...lands(26, "Swamp", "B")];
  const cost = new Map([...deck(), ...boss.alsoPrice].map((d) => [d.card.name, d.card.manaValue as number])), total = (names: readonly string[]): number => names.reduce((n, c) => n + cost.get(c)!, 0);
  /** The most mana value `names` come to within `room`. */
  const best = (names: readonly string[], room: number): number => { const can = new Set([0]); for (const c of names) for (const n of [...can]) if (n + cost.get(c)! <= room) can.add(n + cost.get(c)!); return Math.max(...can); };
  test("a source that goes is tapped before it does: the whole set is cast, as much as the lands and the Seers make (Commander Greven il-Vec)", () => {
    let n = 0;
    const done = new Set<string>();
    for (const [k, x] of play(deck(), boss)) {
      const t = k.split("|")[0]!, zone = boss.alsoPrice.map((d) => d.card.name).filter((c) => !done.has(t + c));
      for (const c of x.cast) done.add(t + c);
      if (!x.gave.includes("Seer") || x.cast.includes("Seer")) continue;
      n++;
      expect(total(x.cast), `${k} ${JSON.stringify(x)}`).toBe(best([...x.hand, ...zone], x.lands + x.ready));
    }
    expect(n).toBeGreaterThan(50);
  });
  test("with answers held too the checks hold", () => {
    expect([...play(deck(), { ...boss, ...HELD }).values()].filter((x) => x.gave.includes("Seer") && x.cast.includes("Partner")).length).toBeGreaterThan(10);
  });
  // A creature makes the answer's {U} and a land of both colours the Partner's {W}. (The Druid's gate counts creatures, so each of ours is paid for by itself and not with the rest.)
  const blue = (others: DeckCard[]): Map<string, Turn> => play([...times(12, () => seer("U")), ...times(5, () => cheap("Leafkin Druid")), ...times(12, () => real("Counterspell", { manaCost: "{U}", manaValue: 1 })), ...times(20, (i) => spell("{1}", 1, `Bear ${i}`)), ...others, ...lands(18, "Forest", "G")], { ...HELD, trials: 300, alsoPrice: [cheap("Commander Greven il-Vec"), spell("{1}{W}", 2, "Partner", "Legendary Creature — Bear")] });
  const gave = (got: Map<string, Turn>): Turn[] => [...got.values()].filter((x) => x.cast.includes("Commander Greven il-Vec") && x.gave.length > 0 && x.hand.includes("Counterspell"));
  test("where the answer then needs the mana of the rest, the rest is not cast, and the turn casts what is left to pay", () => {
    // That creature gone, the land is the only {U}.
    const both = lands(10, "Plains", "W").map((d) => { d.card = { ...d.card, typeLine: "Land — Plains Island", oracleText: "({T}: Add {W} or {U}.)", producedMana: ["W", "U"] } as never; return d; });
    const got = blue(both), short = gave(got).filter((x) => !x.cast.includes("Partner") && x.lands > 2), more = short.filter((x) => x.cast.length > x.cast.indexOf("Commander Greven il-Vec") + 1);
    expect([short.length > 5, more.length > 2], `${short.length}, ${more.length}`).toEqual([true, true]);
    // The mana of the Seer that went is spent, not lost.
    expect(got.get("51|3")).toMatchObject({ cast: ["Commander Greven il-Vec", "Bear 19", "Bear 15"], gave: ["Seer"], lands: 3, ready: 1 });
    // Five mana for five, and the sources that stay keep what they paid for, though their places move.
    expect(got.get("60|4")).toMatchObject({ cast: ["Bear 0", "Commander Greven il-Vec", "Bear 17", "Partner"], gave: ["Seer"], lands: 2 });
  });
  test("and where nothing is left to pay the answer with, the rest is cast", () => {
    expect(gave(blue(lands(10, "Plains", "W"))).filter((x) => x.cast.includes("Partner")).length).toBeGreaterThan(5);
  });
  // THE COUNT OF CREATURES FALLS as one goes, the spell's own or a token: what is paid is no more than the lands ever made. (A Cradle tapped in time counts none of the creatures cast after.)
  const self = (): DeckCard => { const d = cheap("Spined Fluke"), u = (d.tags!.units as unknown as { steps: { object: unknown }[] }[])[0]!; u.steps[0]!.object = "self"; return d; };
  const two = { cast: ["Spined Fluke", "Mentor of the Meek", "Raise the Alarm", "Spined Fluke"] };
  test.each([
    // A Seer, a Swamp and a Cradle: the Cradle is tapped for the two creatures it counts before one goes, and the rest is cast with that.
    ["another", () => cheap("Spined Fluke"), {}, { "0|2": two }],
    ["itself", self, {}, { "0|2": two }],
    // A Cradle not needed yet waits: later it counts the Soldiers, and pays for both cards of the Mentors.
    ["a token", () => cheap("Spined Fluke"), { tokens: true }, { "35|5": { paid: 2 } }],
    // The second Cradle's one mana is the Counterspell's: the second Mentor stays in hand.
    ["another, with answers held", () => cheap("Spined Fluke"), HELD, { "0|2": two, "110|3": { cast: ["Mentor of the Meek", "Spined Fluke"], hand: ["Counterspell", "Mentor of the Meek", "Spined Fluke", "Mentor of the Meek"] } }],
  ] as [string, () => DeckCard, Partial<LegacyOptions>, Record<string, Partial<Turn>>][])("where a source counts the creatures (Gaea's Cradle) and the spell gives up %s", (_what, giver, extra, pins) => {
    const got = play([...times(9, () => real("Gaea's Cradle")), ...times(12, giver), ...times(6, () => cheap("Raise the Alarm")), ...times(8, () => cheap("Mentor of the Meek")), ...times(6, () => real("Counterspell", { manaCost: "{G}", manaValue: 1 })), ...times(8, () => seer("U", "G")), ...times(16, (i) => spell("{G}", 1, `Bear ${i}`)), ...lands(18, "Swamp", "B")], { trials: 120, turns: 5, memoCheck: false, ...extra });
    let n = 0;
    for (const [k, x] of got) { expect(x.cast.length + x.paid, k).toBeLessThanOrEqual(x.lands - x.cradles + x.ready + x.cradles * x.most); if (x.gave.length > 0 && x.cast.length > 2) n++; }
    expect(n).toBeGreaterThan(10);
    for (const [k, x] of Object.entries(pins)) expect(got.get(k), k).toMatchObject(x);
  });
  test("a token given up lowers the count too", () => {
    // A Swamp, two Cradles and two Soldiers: the Fluke makes three creatures, so the Cradles make six before a Soldier goes: {G}{G}{G}{G} and {1}. After, they make four.
    const got = play([...times(9, () => real("Gaea's Cradle")), ...times(14, () => cheap("Spined Fluke")), ...times(12, () => cheap("Raise the Alarm")), ...times(26, (i) => spell("{G}".repeat(1 + (i % 4)), 1 + (i % 4), `Charm ${1 + (i % 4)}`)), ...lands(16, "Swamp", "B")], { trials: 60, turns: 3, tokens: true });
    expect(got.get("56|3")).toMatchObject({ cast: ["Spined Fluke", "Charm 4", "Raise the Alarm"], gave: ["Soldier Token"] });
  });
  test("as few sources as will do are tapped in time where the answer needs one that is still there (two Bloom Tenders)", () => {
    // A Plains and two Tenders of two colours: five mana, four spells and the Counterspell. The red creature gone, both Tenders make one less: one is tapped before it goes, and the other keeps {W}.
    const got = play([...times(14, () => cheap("Bloom Tender")), ...times(10, () => cheap("Spined Fluke")), ...times(8, () => spell("{1}", 1, "Red", "Creature — Goblin", ["R"])), ...times(8, () => real("Counterspell", { manaCost: "{W}", manaValue: 1 })), ...times(18, (i) => spell("{1}", 1, `Bear ${i}`)), ...lands(9, "Plains", "W"), ...lands(9, "Forest", "G")], { ...HELD, trials: 12, turns: 4 });
    expect(got.get("10|4")).toMatchObject({ cast: ["Spined Fluke", "Bear 4", "Bear 5", "Red"], gave: ["Red"], lands: 1, made: 5 });
  });
  test("the board is asked anew after the payment that had to be made on the board before (Gaea's Cradle)", () => {
    // Four lands, three of them Cradles that count what is on the battlefield as each is tapped: all five creatures are cast.
    const got = play([...times(12, () => real("Gaea's Cradle")), ...times(20, () => cheap("Spined Fluke")), ...times(20, () => spell("{1}", 1, "Elf", "Creature — Elf")), ...times(14, () => spell("{G}{G}", 2, "Charm")), ...lands(18, "Swamp", "B")], { trials: 789, turns: 4, memoCheck: false });
    expect(got.get("788|4")).toMatchObject({ cast: ["Spined Fluke", "Elf", "Spined Fluke", "Elf", "Elf"], gave: ["Spined Fluke", "Elf"], cradles: 3 });
  });
  test("and two of them where one alone is too few (three Bloom Tenders)", () => {
    const got = play([...times(24, () => cheap("Bloom Tender")), ...times(10, () => cheap("Spined Fluke")), ...times(12, (i) => i % 2 ? spell("{1}", 1, "Red", "Creature — Goblin", ["R"]) : spell("{1}", 1, "Blue", "Creature — Merfolk", ["U"])), ...times(8, () => real("Counterspell", { manaCost: "{G}", manaValue: 1 })), ...times(20, (i) => spell(`{${1 + (i % 2)}}`, 1 + (i % 2), `Bear ${i}`)), ...lands(4, "Plains", "W"), ...lands(10, "Forest", "G")], { ...HELD, trials: 35, turns: 4, memoCheck: false });
    expect(got.get("34|4")).toMatchObject({ cast: ["Spined Fluke", "Bear 13", "Bear 6", "Bear 16"], gave: ["Spined Fluke"] });
  });
  test("a source tapped for a payment already made is not tapped in time again (two Bloom Tenders, two Spined Flukes)", () => {
    const got = play([...times(14, () => cheap("Bloom Tender")), ...times(12, () => cheap("Spined Fluke")), ...times(18, (i) => (i % 3 === 0 ? spell("{G}", 1, `Charm ${i}`) : i % 3 === 1 ? spell("{1}", 1, `Red ${i}`, "Creature — Goblin", ["R"]) : spell("{2}", 2, `Bear ${i}`))), ...lands(20, "Forest", "G")], { trials: 96, turns: 3, memoCheck: false });
    expect(got.get("95|3")).toMatchObject({ cast: ["Charm 3", "Spined Fluke", "Bear 8", "Charm 6", "Spined Fluke"], gave: ["Spined Fluke", "Spined Fluke"] });
  });
  test("a source that stays is still known after one before it on the battlefield went (a blue Seer given up, a white one that paid)", () => {
    // Three Swamps and Seers of both colours: the white one pays for Greven, who takes the blue one, tapped first for the Partner's {U}.
    const got = play([...times(12, () => seer("U")), ...times(12, () => seer("W")), ...times(16, (i) => spell("{9}", 9, `Dear ${i}`)), ...lands(24, "Swamp", "B")], { trials: 32, turns: 3, memoCheck: false, alsoPrice: [real("Commander Greven il-Vec", { manaCost: "{W}", manaValue: 1 }), spell("{1}{U}", 2, "Partner", "Legendary Creature — Bear")] });
    expect(got.get("31|3")).toMatchObject({ cast: ["Commander Greven il-Vec", "Partner"], gave: ["Seer"], ready: 3 });
  });
  test("two given up at once: each is tapped in time", () => {
    const greedy = cheap("Commander Greven il-Vec");
    for (const u of greedy.tags!.units as unknown as { steps: { amount: unknown }[] }[]) for (const x of u.steps) x.amount = { fixed: 2 };
    const got = play([...times(16, () => seer("U", "G")), ...times(36, (i) => spell(`{${1 + (i % 3)}}`, 1 + (i % 3), `Bear ${i}`)), ...lands(20, "Swamp", "B")], { trials: 20, turns: 2, alsoPrice: [greedy, spell("{2}", 2, "Partner", "Legendary Creature — Bear")] });
    // Two Swamps and a Seer: three mana, and the Seer goes first of the two.
    expect(got.get("3|2")).toMatchObject({ cast: ["Commander Greven il-Vec", "Partner"], gave: ["Seer", "Commander Greven il-Vec"], lands: 2, ready: 1 });
  });
  test("a source that keeps its number and loses a colour is tapped in time (Nimbus Maze, the only Island given up)", () => {
    const giver = cheap("Spined Fluke");
    (giver.tags!.units as unknown as { steps: { object: unknown }[] }[])[0]!.steps[0]!.object = { type: "land", subtype: "island", control: "you" };
    const got = play([...times(14, () => real("Nimbus Maze")), ...times(14, () => structuredClone(giver)), ...times(24, (i) => spell("{W}", 1, `Charm ${i}`)), ...lands(20, "Island", "U")], { trials: 40, turns: 3 });
    expect(got.get("35|3")).toMatchObject({ cast: ["Charm 4", "Spined Fluke", "Charm 8"], gave: ["Island"], lands: 3 });
  });
});

describe("a commander that gives up a creature as it enters (Commander Greven il-Vec)", () => {
  const greven = (manaValue: number): DeckCard => real("Commander Greven il-Vec", { manaCost: `{${manaValue}}`, manaValue });
  /** The turns of each game: what happened, and what the commander cost as the turn began (`observe`). */
  const games = (cards: DeckCard[], manaValue: number, extra: Partial<LegacyOptions> = {}): { ev: Trace[]; cost: number }[][] => {
    const ev: Trace[] = [], out: { ev: Trace[]; cost: number }[][] = [];
    simulateLegacy([...cards, ...lands(30, "Swamp", "B")], { answers: new Set<string>(), protection: new Set<string>(), trials: 60, turns: 8, seed: 5, holdUp: 0, mulligan: false, memoCheck: true, scalingLiteral: true, clauseTrace: (e) => ev.push(e), alsoPrice: [greven(manaValue)], ...extra, observe: (g) => { (out[g.trial] ??= [])[g.turn] = { ev: [], cost: g.commanders[0]!.cost!.total }; } });
    for (const e of ev) out[e.trial]?.[e.turn]?.ev.push(e);
    return out;
  };
  const mine = (ev: readonly Trace[], event: number): number => ev.filter((e) => e.kind === "emit" && e.card === "Commander Greven il-Vec" && e.event === event).length;
  const dear = times(30, (i) => spell("{9}", 9, `Dear ${i}`)), bond = times(12, () => cheap("Elemental Bond"));
  test("with no other creature and nothing that gains by it he is not cast, for {1} or for nothing", () => {
    for (const cost of [0, 1]) expect(games(dear, cost).flatMap((g) => g.map((x) => mine(x.ev, EV_CAST))).reduce((a, b) => a + b, 0)).toBe(0);
  });
  test("nor with something in play that only costs us life as he comes", () => {
    const toll = times(12, () => { const d = cheap("Elemental Bond"); d.card = { ...d.card, oracleText: d.card.oracleText!.replace("draw a card", "you lose 1 life") }; (d.tags as unknown as { units: { steps: object[] }[] }).units[0]!.steps = [{ op: "lose-life", amount: { fixed: 1 }, abilities: [0] }]; return d; });
    const got = games([...toll, ...dear], 1).flat().filter((x) => x !== undefined);
    expect(got.filter((x) => x.ev.some((e) => e.kind === "emit" && e.event === EV_ENTERS && e.card === "Elemental Bond")).length).toBeGreaterThan(40);
    expect(got.reduce((n, x) => n + mine(x.ev, EV_CAST), 0)).toBe(0);
  });
  test.each([["his coming", bond, {}], ["his leaving", times(12, () => cheap("Ulvenwald Mysteries")), { tokens: true }]] as [string, DeckCard[], Partial<LegacyOptions>][])("with something in play that gains by %s he is", (_what, others, extra) => {
    let n = 0;
    for (const g of games([...others, ...dear], 1, extra)) { let out = false; for (const x of g) { if (x === undefined) continue; for (const e of x.ev) { if (e.kind === "emit" && e.event === EV_ENTERS && e.card === others[0]!.card.name) out = true; if (e.kind === "emit" && e.event === EV_CAST && e.card === "Commander Greven il-Vec") { expect(out).toBe(true); n++; } } } }
    expect(n).toBeGreaterThan(40);
  });
  test.each([0, 1])("each cast from the command zone costs {2} more than the last (CR 903.8), in every game anew, and he enters each time: printed cost {%i}", (manaValue) => {
    let most = 0;
    for (const [t, g] of games([...bond, ...dear], manaValue).entries()) {
      // A land the Bond draws can be played after `observe` is told, so the lands are counted as they enter.
      let casts = 0, land = 0;
      for (const [k, x] of g.entries()) {
        if (x === undefined) continue;
        expect(x.cost, `${t}|${k}`).toBe(manaValue + 2 * casts);
        let paid = 0;
        land += x.ev.filter((e) => e.kind === "emit" && e.event === EV_ENTERS && e.card === "Swamp").length;
        for (const e of x.ev) if (e.kind === "emit" && e.event === EV_CAST) paid += e.card === "Commander Greven il-Vec" ? manaValue + 2 * casts++ : 1;
        expect(paid, `${t}|${k}`).toBeLessThanOrEqual(land);
        expect([mine(x.ev, EV_ENTERS), mine(x.ev, EV_SACRIFICE)], `${t}|${k}`).toEqual([mine(x.ev, EV_CAST), mine(x.ev, EV_CAST)]);
      }
      most = Math.max(most, casts);
    }
    expect(most).toBeGreaterThan(2);
  });
  test.each([["enters", "When Commander Greven il-Vec enters"], ["cast", "When you cast this spell"], ["dies", "When Commander Greven il-Vec dies"]])("and with nothing else in play where he gains himself: %s", (event, when) => {
    const him = greven(1), tags = him.tags as unknown as { units: unknown[]; abilities: { trigger: object }[] }, sac = tags.abilities[0]!;
    // His first line is Fear, a keyword; the draw stands in its place.
    him.card = { ...him.card, oracleText: `${when}, draw a card.\nWhen Commander Greven il-Vec enters, sacrifice a creature.` };
    tags.abilities.push({ ...sac, trigger: { ...sac.trigger, verbs: [event] }, emits: [{ verb: "draw", subject: { control: "you" } }], clause: 1 } as never);
    tags.units.unshift({ clause: 1, kind: "triggered", trigger: { events: [event], self: true, actor: "you" }, steps: [{ op: "draw", amount: { fixed: 1 }, abilities: [1] }], read: { complete: true, unread: [] } });
    expect(games(dear, 1, { alsoPrice: [him] }).flatMap((g) => g.map((x) => mine(x.ev, EV_CAST))).reduce((n, c) => n + c, 0)).toBeGreaterThan(40);
  });
  test("the counts of what the mana makes castable ask his printed cost, as of a commander that never left", () => {
    const got = simulateLegacy([...bond, ...dear, ...lands(30, "Swamp", "B")], { answers: new Set<string>(), protection: new Set<string>(), trials: 60, turns: 8, seed: 5, holdUp: 0, mulligan: false, memoCheck: true, scalingLiteral: true, alsoPrice: [spell("{1}", 1, "Twin", "Legendary Artifact"), greven(1)] });
    expect(got.byCardCastable.get("Commander Greven il-Vec")).toEqual(got.byCardCastable.get("Twin"));
    expect(got.byCard.get("Commander Greven il-Vec")).toEqual(got.byCard.get("Twin"));
  });
  test("a creature token of ours is one to give up", () => {
    let n = 0;
    for (const g of games([...times(14, () => cheap("Raise the Alarm")), ...dear.slice(14)], 1, { tokens: true })) for (const x of g) if (x !== undefined && mine(x.ev, EV_CAST) > 0) { n++; expect(mine(x.ev, EV_SACRIFICE)).toBe(0); }
    expect(n).toBeGreaterThan(20);
  });
  test("a commander with {X} pays the tax as well, whatever its X (Gadwick, the Wizened, the only creature an enchantment with Greven's trigger finds)", () => {
    const ev: Trace[] = [];
    simulateLegacy([...times(14, () => real("Commander Greven il-Vec", { manaCost: "{1}", manaValue: 1, typeLine: "Enchantment" })), ...dear, ...lands(30, "Swamp", "B")], { answers: new Set<string>(), protection: new Set<string>(), trials: 100, turns: 9, seed: 5, holdUp: 0, mulligan: false, memoCheck: true, scalingLiteral: true, clauseTrace: (e) => ev.push(e), alsoPrice: [real("Gadwick, the Wizened", { manaCost: "{X}{1}", manaValue: 1 })] });
    let again = 0;
    for (let t = 0; t < 100; t++) {
      let casts = 0, land = 0;
      for (let k = 1; k <= 9; k++) {
        const x = ev.filter((e) => e.kind === "emit" && e.trial === t && e.turn === k);
        const count = (event: number, card?: string): number => x.filter((e) => e.event === event && (card === undefined || e.card === card)).length;
        land += count(EV_ENTERS, "Swamp");
        const his = count(EV_CAST, "Gadwick, the Wizened");
        let tax = 0;
        for (let i = 0; i < his; i++) tax += 2 * casts++;
        if (tax > 0) again++;
        // One card is the turn's draw, the rest his X.
        expect(his === 0 ? 0 : count(EV_CAST) + (count(EV_DRAW) - 1) + tax, `${t}|${k}`).toBeLessThanOrEqual(land);
      }
    }
    expect(again).toBeGreaterThan(10);
  });
  test("a creature the plain step casts is given up for him the same turn, where the mana is there", () => {
    let n = 0;
    for (const g of games([...times(8, () => spell("{1}", 1, "Bear", "Creature — Bear")), ...times(22, (i) => spell("{9}", 9, `Dear ${i}`))], 1)) {
      let bears = 0;
      for (const x of g) {
        if (x === undefined) continue;
        const before = bears;
        for (const e of x.ev) if (e.kind === "emit" && e.card === "Bear") bears += e.event === EV_ENTERS ? 1 : e.event === EV_LEAVES ? -1 : 0;
        if (before === 0 && mine(x.ev, EV_CAST) > 0) { n++; expect(x.ev.some((e) => e.kind === "emit" && e.event === EV_SACRIFICE && e.card === "Bear")).toBe(true); }
      }
    }
    expect(n).toBeGreaterThan(5);
  });
});

test("a Treasure the set is not paid with is not sacrificed for it, and the answer it is kept for stays payable (Bloom Tender)", () => {
  const got = play([...times(7, () => cheap("Bloom Tender")), ...times(3, (i) => spell("{U}", 1, `Blue ${i}`, "Enchantment", ["U"])), ...times(19, (i) => spell(i % 2 === 1 ? "{B}" : "{R}", 1, `Dark ${i}`)), ...times(6, () => cheap("Rapacious Dragon")), ...times(6, () => real("Counterspell", { manaCost: "{U}", manaValue: 1 })), ...lands(7, "Island", "U"), ...lands(6, "Plains", "W")], { ...HELD, tokens: true, trials: 330, turns: 8, seed: 1 });
  expect(got.get("327|4")).toMatchObject({ cast: ["Blue 1", "Dark 0", "Blue 2", "Dark 9"], gave: [] });
});
