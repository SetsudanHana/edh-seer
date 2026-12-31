/** THE ENGINE PAYS WITH LOYALTY AND WITH COUNTERS (#1993; owner ruling 2026-12-31). Real rows from Mongo at DERIVE 649 (`__fixtures__/counter-cost-cards.json`); the basics and the edited cards are hand-made and say so. Every game runs with the engine's own checks on.
 *  The rules: CR 606.3 and 606.4 (one loyalty ability a turn of each permanent, its cost the counters its symbol says), CR 606.6 (never more than it has), CR 306.5b and 122.6 (what it enters with), CR 704.5i and 704.5f (at 0 it goes). */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { DeckCard } from "../../types.js";
import { planCard } from "./clause-plan.js";
import { deathsOf } from "./half-card.js";
import { readCard } from "./more-triggers.js";
import { withTokens } from "./tokens.js";
import { EV_CAST, EV_COUNTER_ADDED, EV_DRAW } from "./events.js";
import { boardCheck, extraCheck, simulateLegacy, tokenCheck, zoneCheck, type LegacyOptions } from "./legacy.js";

const fx = JSON.parse(readFileSync(new URL("./__fixtures__/counter-cost-cards.json", import.meta.url), "utf8")) as Record<string, unknown>;
const real = (n: string): DeckCard => structuredClone(fx[n]) as DeckCard;
/** The card for {1}, so that only its abilities are asked about. Hand-made. */
const cheap = (n: string, manaCost = "{1}", manaValue = 1): DeckCard => { const c = real(n); return { ...c, card: { ...c.card, manaCost, manaValue } } as DeckCard; };
const basic = (name: string, c: string): DeckCard => ({ card: { name, typeLine: `Basic Land — ${name}`, oracleText: `({T}: Add {${c}}.)`, keywords: [], colors: [], colorIdentity: [c], producedMana: [c], manaValue: 0, manaCost: "", layout: "normal" }, tags: null }) as unknown as DeckCard;
const lands = (n: number, ...of: readonly (readonly [string, string])[]): DeckCard[] => Array.from({ length: n }, (_, i) => basic(...of[i % of.length]!));
const W = ["Plains", "W"] as const, U = ["Island", "U"] as const, B = ["Swamp", "B"] as const, G = ["Forest", "G"] as const, R = ["Mountain", "R"] as const;

/** A creature with no text. Hand-made. */
const vanilla = (name: string, manaCost: string, manaValue: number): DeckCard => ({ card: { name, typeLine: "Creature — Giant", oracleText: "", keywords: [], colors: [], colorIdentity: [], manaValue, manaCost, power: "2", toughness: "2", layout: "normal" }, tags: { abilities: [], units: [] } }) as unknown as DeckCard;
type Trace = Parameters<NonNullable<LegacyOptions["clauseTrace"]>>[0];
const TRIALS = 12, TURNS = 9;
const play = (deck: DeckCard[], name: string, extra: Partial<LegacyOptions> = {}): Trace[] => {
  const out: Trace[] = [];
  simulateLegacy(deck, { answers: new Set<string>(), protection: new Set<string>(), trials: TRIALS, turns: TURNS, seed: 5, mulligan: false, memoCheck: true, forceTurn: 1, forceName: name, clauseTrace: (e: Trace) => { out.push(e); }, ...extra } as LegacyOptions);
  return out;
};
/** How often each clause's step ran on each turn, the same in every game or the test fails. */
const perTurn = (ev: readonly Trace[], clause: string, op: string, trials = TRIALS): number[] => {
  const rows = Array.from({ length: trials }, (_, t) => Array.from({ length: TURNS }, (_, n) => ev.filter((e) => e.kind === "step" && e.trial === t && e.turn === n + 1 && e.clause === clause && e.card === op).length));
  for (const r of rows) expect(r).toEqual(rows[0]);
  return rows[0]!;
};
const alone = (n: string, l: DeckCard[], extra: Partial<LegacyOptions> = {}, card = real(n)): Trace[] => play([card, ...l], n, extra);
type Rows = { unhandled?: { card: string; clause: number; reason: string }[] };
const notRun = (deck: DeckCard[], card: string): [number, string][] => (simulateLegacy(deck, { answers: new Set<string>(), protection: new Set<string>(), trials: 1, turns: 1, seed: 5, reportUnhandled: true } as LegacyOptions) as unknown as Rows).unhandled!.filter((r) => r.card === card).map((r) => [r.clause, r.reason]);

const checks = [zoneCheck, boardCheck, extraCheck, tokenCheck];
beforeAll(() => { for (const c of checks) c.on = true; });
afterAll(() => { for (const c of checks) c.on = false; });

describe("loyalty", () => {
  test("Elspeth, Sun's Champion: three Soldiers on the turn she is cast and on every turn after it, once a turn", () => {
    expect(perTurn(alone("Elspeth, Sun's Champion", lands(39, W)), "Elspeth, Sun's Champion#1", "create")).toEqual([0, 0, 0, 0, 0, 1, 1, 1, 1]);
  });
  test("Ob Nixilis Reignited: a card a turn; his removal and his emblem, never used, do not refuse him", () => {
    const ev = alone("Ob Nixilis Reignited", lands(39, B));
    expect(perTurn(ev, "Ob Nixilis Reignited#1", "draw")).toEqual([0, 0, 0, 0, 1, 1, 1, 1, 1]);
    expect(new Set(ev.filter((e) => e.kind === "step").map((e) => e.clause))).toEqual(new Set(["Ob Nixilis Reignited#1"]));
  });
  test("the life his draw costs stops at the floor: from 40 to 10, then never", () => {
    const ev = alone("Ob Nixilis Reignited", lands(98, B), { turns: 40, trials: 2 });
    expect(Math.min(...ev.map((e) => e.life))).toBe(10);
    expect(ev.filter((e) => e.kind === "step" && e.trial === 0 && e.card === "draw").length).toBe(30);
  });
  test("Jace Beleren draws with both: the one that adds loyalty is used, and never the other", () => {
    const ev = alone("Jace Beleren", lands(39, U));
    expect(perTurn(ev, "Jace Beleren#1", "draw")).toEqual([0, 0, 1, 1, 1, 1, 1, 1, 1]);
    expect(perTurn(ev, "Jace Beleren#2", "draw").every((n) => n === 0)).toBe(true);
  });
  test("Elspeth Tirel: Soldiers from four loyalty, then the life that adds two, for the next Soldiers would be her last loyalty; and so on: she stays", () => {
    const ev = alone("Elspeth Tirel", lands(39, W));
    expect(perTurn(ev, "Elspeth Tirel#2", "create")).toEqual([0, 0, 0, 0, 1, 0, 1, 0, 1]);
    expect(perTurn(ev, "Elspeth Tirel#1", "gain-life")).toEqual([0, 0, 0, 0, 0, 1, 0, 1, 0]);
    expect(zoneCheck.board.find((p) => p.card?.name === "Elspeth Tirel")?.counters).toEqual({ loyalty: 2 });
  });
  test("a cost is never more than what is there: Mu Yanling draws two once, from five to two, and stays", () => {
    expect(perTurn(alone("Mu Yanling", lands(39, U)), "Mu Yanling#2", "draw").reduce((a, b) => a + b, 0)).toBe(1);
    expect(zoneCheck.board.find((p) => p.card?.name === "Mu Yanling")?.counters).toEqual({ loyalty: 2 });
  });
  test("Professor Dellian Fel: the draw for no loyalty before the life that adds two", () => {
    const ev = alone("Professor Dellian Fel", lands(39, B, G));
    expect(perTurn(ev, "Professor Dellian Fel#2", "draw").slice(5)).toEqual([1, 1, 1, 1]);
    expect(perTurn(ev, "Professor Dellian Fel#1", "gain-life").every((n) => n === 0)).toBe(true);
  });
  test("Aminatou puts a card of the hand back, so she waits for the spells: none that the turn could cast goes", () => {
    const five = { card: { name: "Five Drop", typeLine: "Creature — Giant", oracleText: "", keywords: [], colors: ["G"], colorIdentity: ["G"], manaValue: 5, manaCost: "{5}", power: "5", toughness: "5", layout: "normal" }, tags: { abilities: [], units: [] } } as unknown as DeckCard;
    const out: Trace[] = [], hold: [number, number, number][] = [];
    simulateLegacy([cheap("Aminatou, the Fateshifter"), ...Array.from({ length: 9 }, () => structuredClone(five)), ...lands(30, W, U, B)], { answers: new Set<string>(), protection: new Set<string>(), trials: 60, turns: TURNS, seed: 5, mulligan: false, memoCheck: true, forceTurn: 1, forceName: "Aminatou, the Fateshifter", clauseTrace: (e: Trace) => { out.push(e); }, observe: (g: { trial: number; turn: number; landsOnBoard: number }) => { hold.push([g.trial, g.turn, g.landsOnBoard]); } } as unknown as LegacyOptions);
    const landsAt = (t: number, n: number): number => hold.find(([a, b]) => a === t && b === n)![2];
    const back = out.filter((e) => e.kind === "to-library");
    expect(back.length).toBeGreaterThan(300);
    // With five lands and no creature cast that turn, no creature goes back.
    expect(back.filter((e) => e.card === "Five Drop" && landsAt(e.trial, e.turn) >= 5 && !out.some((x) => x.kind === "emit" && x.trial === e.trial && x.turn === e.turn && x.event === EV_CAST && x.card === "Five Drop"))).toEqual([]);
  });
  test("Teferi, Temporal Pilgrim: his own trigger's loyalty counters stay on him beside the printed four", () => {
    const ev = alone("Teferi, Temporal Pilgrim", lands(39, U));
    expect(perTurn(ev, "Teferi, Temporal Pilgrim#2", "draw").slice(5)).toEqual([1, 1, 1, 1]);
    const p = zoneCheck.board.find((q) => q.card?.name === "Teferi, Temporal Pilgrim")!;
    // Cast on turn 5: one card of his own on each of five turns, and four of the draw steps after it.
    expect(p.counters).toEqual({ loyalty: 4 + 5 + 4 });
  });
  /** What was cast each turn, and whether the clause ran, over many games: a spell of `mv` that only the walker's mana pays for beside `n` lands. */
  const shared = (walker: string, clause: string, op: string, mv: number, l: DeckCard[], card = real(walker), draws: readonly DeckCard[] = []): { used: number; both: number; mana: number } => {
    const out: Trace[] = [], hold: [number, number, number][] = [];
    simulateLegacy([{ ...card, card: { ...card.card, manaCost: "{1}", manaValue: 1 } } as DeckCard, ...draws, ...Array.from({ length: 25 - draws.length }, () => vanilla("Pay Me", `{${mv}}`, mv)), ...l], { answers: new Set<string>(), protection: new Set<string>(), trials: 80, turns: TURNS, seed: 5, mulligan: false, memoCheck: true, scalingLiteral: true, forceTurn: 1, forceName: walker, clauseTrace: (e: Trace) => { out.push(e); }, observe: (g: { trial: number; turn: number; landsOnBoard: number }) => { hold.push([g.trial, g.turn, g.landsOnBoard]); } } as unknown as LegacyOptions);
    let used = 0, both = 0, mana = 0;
    for (const [t, n, on] of hold) {
      const ev = out.filter((e) => e.trial === t && e.turn === n), cast = ev.filter((e) => e.kind === "emit" && e.event === EV_CAST), paid = cast.reduce((a, e) => a + (e.card === "Pay Me" ? mv : (draws.find((c) => c.card.name === e.card)?.card.manaValue ?? 0)), 0), ran = ev.some((e) => e.kind === "step" && e.clause === clause && e.card === op);
      if (ran) used++;
      // More was paid than the lands make: the walker's mana went into it.
      if (paid > on) { mana++; if (ran) both++; }
    }
    return { used, both, mana };
  };
  test("Xenagos: a Satyr a turn; his mana, X for the creatures we control, is none the engine counts", () => {
    const x = shared("Xenagos, the Reveler", "Xenagos, the Reveler#2", "create", 3, lands(14, R, G));
    expect(x.used).toBeGreaterThan(100);
    expect(x.mana).toBe(0);
  });
  test("Ugin: his draw, which adds more, is the turn's one use, so no spell is cast with his mana", () => {
    const x = shared("Ugin, Eye of the Storms", "Ugin, Eye of the Storms#3", "draw", 3, lands(14, U));
    expect(x.used).toBeGreaterThan(100);
    expect(x.both).toBe(0);
    // His mana alone, the same card without the draw's clause to run: it does pay for spells.
    const none = real("Ugin, Eye of the Storms");
    none.tags!.units = none.tags!.units!.filter((u) => u.clause !== 3);
    expect(shared("Ugin, Eye of the Storms", "", "", 3, lands(14, U), none).mana).toBeGreaterThan(20);
    expect(perTurn(alone("Ugin, Eye of the Storms", lands(39, U)), "Ugin, Eye of the Storms#3", "draw")).toEqual([0, 0, 0, 0, 0, 0, 1, 1, 1]);
  });
  test("a planeswalker whose mana is none yet keeps its one use for it: with an artifact cast later in the turn it is not both (Ugin, his mana one for each artifact: edited)", () => {
    const edited = real("Ugin, Eye of the Storms");
    edited.card.oracleText = edited.card.oracleText!.replace("Add {C}{C}{C}.", "Add {R} for each artifact you control.");
    // As Chandra, Legacy of Fire's row says it of planeswalkers.
    const t = edited.tags as unknown as { manaLines: Record<string, unknown>[] };
    t.manaLines = t.manaLines.map((x) => ({ ...x, colours: ["R"], colourless: 0, net: 0, amount: { fixed: null, scales: "number of artifacts you control", floor: 0, ceiling: null } }));
    const x = shared("Ugin, Eye of the Storms", "Ugin, Eye of the Storms#3", "draw", 1, lands(14, G), edited, Array.from({ length: 13 }, () => { const v = real("Elvish Visionary"); return { ...v, card: { ...v.card, typeLine: "Artifact Creature — Elf Shaman" } } as DeckCard; }));
    expect(x.used).toBeGreaterThan(20);
    expect(x.both).toBe(0);
  });
  test("a discard before the draw waits for an empty hand (Nahiri)", () => {
    const spell = { card: { name: "Big Thing", typeLine: "Creature — Giant", oracleText: "", keywords: [], colors: ["R"], colorIdentity: ["R"], manaValue: 15, manaCost: "{15}", power: "9", toughness: "9", layout: "normal" }, tags: { abilities: [], units: [] } } as unknown as DeckCard;
    const ev = play([cheap("Nahiri, the Unforgiving"), ...Array.from({ length: 30 }, () => structuredClone(spell)), ...lands(9, R)], "Nahiri, the Unforgiving", { seed: 3 });
    expect(ev.filter((e) => e.kind === "step" && e.clause === "Nahiri, the Unforgiving#2").length).toBe(0);
  });
});

describe("a loyalty ability that draws, then discards", () => {
  const answer = { card: { name: "No", typeLine: "Instant", oracleText: "Counter target spell.", keywords: [], colors: ["U"], colorIdentity: ["U"], manaValue: 2, manaCost: "{U}{U}", layout: "normal" }, tags: { abilities: [], units: [] } } as unknown as DeckCard;
  /** Each discard of 60 games, with the hand it was chosen from. */
  const thrown = (walker: string, deck: DeckCard[], held: boolean): { card: string; hand: number; trial: number; turn: number; on: number; cast: string[] }[] => {
    const out: Trace[] = [], hold = new Map<string, number>();
    simulateLegacy([cheap(walker), ...deck], { answers: new Set(["No"]), protection: new Set<string>(), trials: 60, turns: TURNS, seed: 5, mulligan: false, memoCheck: true, forceTurn: 1, forceName: walker, ...(held ? { holdUp: "held" } : {}), clauseTrace: (e: Trace) => { out.push(e); }, observe: (g: { trial: number; turn: number; landsOnBoard: number }) => { hold.set(`${g.trial}/${g.turn}`, g.landsOnBoard); } } as unknown as LegacyOptions);
    return out.filter((e) => e.kind === "discard" && e.card !== "").map((e) => ({ card: e.card, hand: e.hand, trial: e.trial, turn: e.turn, on: hold.get(`${e.trial}/${e.turn}`)!, cast: out.filter((x) => x.trial === e.trial && x.turn === e.turn && x.kind === "emit" && x.event === EV_CAST).map((x) => x.card) }));
  };
  const many = (c: DeckCard, n: number): DeckCard[] => Array.from({ length: n }, () => structuredClone(c));
  for (const walker of ["Teferi, Master of Time", "Dack Fayden", "Kasmina, Enigmatic Mentor"]) {
    test(`${walker}: an answer held up is never what goes while another card can`, () => {
      const got = thrown(walker, [...many(answer, 3), ...many(vanilla("One", "{1}", 1), 11), ...lands(25, U)], true);
      expect(got.length).toBeGreaterThan(60);
      // Three answers in the deck: a hand of four or more holds another card.
      expect(got.filter((x) => x.card === "No" && x.hand >= 4)).toEqual([]);
    });
  }
  test("a hand of held answers alone still loots, for it draws as many as it discards (Teferi, Master of Time, Dack Fayden)", () => {
    for (const walker of ["Teferi, Master of Time", "Dack Fayden"]) {
      const got = thrown(walker, [...many(answer, 14), ...lands(25, U)], true);
      // Every card of the hand it was chosen from is an answer, or the last land.
      expect(got.filter((x) => x.card === "No").length, walker).toBeGreaterThan(20);
    }
  });
  test("a spell the turn could still cast does not go: with five lands out a creature of five is cast or kept", () => {
    for (const held of [false, true]) {
      const got = thrown("Teferi, Master of Time", [...many(vanilla("Five", "{5}", 5), 12), ...lands(27, U)], held);
      expect(got.length).toBeGreaterThan(100);
      expect(got.filter((x) => x.card === "Five" && x.on >= 5 && !x.cast.includes("Five"))).toEqual([]);
    }
  });
  test("an extra land goes first: with a deck of lands and one-drops what goes from a hand of three or more is land", () => {
    const got = thrown("Teferi, Master of Time", [...many(vanilla("One", "{1}", 1), 9), ...lands(30, U)], false).filter((x) => x.hand >= 3);
    expect(got.length).toBeGreaterThan(100);
    expect(got.filter((x) => x.card === "Island").length).toBeGreaterThan(0.9 * got.length);
  });
  test("with nothing to spare he is used after the spells all the same: once a turn from the turn he comes", () => {
    const ev = alone("Teferi, Master of Time", lands(39, U));
    expect(perTurn(ev, "Teferi, Master of Time#2", "draw")).toEqual([0, 0, 0, 1, 1, 1, 1, 1, 1]);
  });
});

describe("an ability that adds loyalty, used for that alone", () => {
  test("Ob Nixilis of the Black Oath: a Demon, then two loyalty with no life lost or gained, then a Demon again", () => {
    const ev = alone("Ob Nixilis of the Black Oath", lands(39, B));
    expect(perTurn(ev, "Ob Nixilis of the Black Oath#2", "create")).toEqual([0, 0, 0, 0, 1, 0, 1, 0, 1]);
    expect(ev.some((e) => e.kind === "step" && e.clause === "Ob Nixilis of the Black Oath#1")).toBe(false);
    expect(notRun([real("Ob Nixilis of the Black Oath"), ...lands(39, B)], "Ob Nixilis of the Black Oath")).toContainEqual([1, "skipped, harmless: used for its loyalty alone"]);
  });
  test("it can bring a token ability within reach that the printed loyalty never pays: Sarkhan Vol, from four to seven, then five Dragons for six", () => {
    expect(perTurn(alone("Sarkhan Vol", lands(39, R, G), { trials: 40 }).filter((e) => e.trial === 0), "Sarkhan Vol#3", "create", 1)).toEqual([0, 0, 0, 0, 0, 0, 1, 0, 0]);
  });
  test("one that must aim at what may not be there is not used (Garruk, Apex Predator)", () => {
    expect(notRun([real("Garruk, Apex Predator"), ...lands(39, B, G)], "Garruk, Apex Predator").find(([c]) => c === 1)).not.toEqual([1, "skipped, harmless: used for its loyalty alone"]);
  });
  test("the last loyalty is no token's while it could add some: Garruk Wildspeaker makes two Beasts, adds one, and so on, and stays; Dovin the same", () => {
    expect(perTurn(alone("Garruk Wildspeaker", lands(39, G)), "Garruk Wildspeaker#2", "create")).toEqual([0, 0, 0, 1, 1, 0, 1, 0, 1]);
    expect(zoneCheck.board.some((p) => p.card?.name === "Garruk Wildspeaker")).toBe(true);
    expect(perTurn(alone("Dovin, Grand Arbiter", lands(39, W, U)), "Dovin, Grand Arbiter#2", "create")).toEqual([0, 0, 1, 1, 0, 1, 0, 1, 0]);
  });
  test("with too few lands for what adds loyalty to aim at, the last of it is spent as before (Garruk Wildspeaker with one Forest)", () => {
    const ev = play([cheap("Garruk Wildspeaker"), ...Array.from({ length: 38 }, () => vanilla("Nine", "{9}", 9)), ...lands(1, G)], "Garruk Wildspeaker", { trials: 60 });
    const beasts = Array.from({ length: 60 }, (_, t) => ev.filter((e) => e.trial === t && e.kind === "step" && e.clause === "Garruk Wildspeaker#2").length);
    // Two while a second land could be aimed at.
    expect(Math.max(...beasts)).toBe(3);
  });
});

describe("a draw counted by what is in play", () => {
  /** 60 games of Freyalise, Llanowar's Fury for {1} (-6: a card for each green creature) with these cards: each use of it, and the cards cast before and after it that turn, less those it or anything after it drew. */
  const uses = (cards: DeckCard[]): { before: string[]; after: string[] }[] => {
    const ev = play([cheap("Freyalise, Llanowar's Fury"), ...cards], "Freyalise, Llanowar's Fury", { trials: 60 }), out: { before: string[]; after: string[] }[] = [];
    ev.forEach((e, k) => {
      if (e.kind !== "step" || e.clause !== "Freyalise, Llanowar's Fury#4" || e.card !== "draw") return;
      const turn = (list: readonly Trace[]): Trace[] => list.filter((x) => x.trial === e.trial && x.turn === e.turn && x.kind === "emit"), rest = turn(ev.slice(k)), drawn = new Set(rest.filter((x) => x.event === EV_DRAW).map((x) => x.card));
      const cast = (list: readonly Trace[]): string[] => list.filter((x) => x.event === EV_CAST).map((x) => x.card);
      out.push({ before: cast(turn(ev.slice(0, k))), after: cast(rest).filter((c) => !drawn.has(c)) });
    });
    return out;
  };
  const creature = (k: number, colour: string, manaCost: string, mv: number): DeckCard => { const c = vanilla(`${colour}${k}`, manaCost, mv); return { ...c, card: { ...c.card, colors: [colour], colorIdentity: [colour] } } as DeckCard; };
  test("the green creatures in hand are cast before it (Freyalise, Llanowar's Fury)", () => {
    const got = uses([...Array.from({ length: 16 }, (_, k) => creature(k, "G", k % 2 === 0 ? "{G}" : "{2}{G}", k % 2 === 0 ? 1 : 3)), ...lands(23, G)]);
    expect(got.length).toBeGreaterThan(60);
    expect(got.filter((x) => x.before.length > 0).length).toBeGreaterThan(20);
    expect(got.filter((x) => x.after.length > 0)).toEqual([]);
  });
  test("what it does not count does not hold it: with no green creature to cast it draws before the other spells", () => {
    const got = uses([...Array.from({ length: 12 }, (_, k) => creature(k, "R", "{1}{R}", 2)), ...Array.from({ length: 8 }, (_, k) => creature(k, "G", "{G}", 1)), ...lands(19, G, R)]);
    expect(got.length).toBeGreaterThan(40);
    expect(got.filter((x) => x.before.length > 0 && !x.before.some((c) => c.startsWith("G")))).toEqual([]);
    expect(got.filter((x) => x.after.some((c) => c.startsWith("R"))).length).toBeGreaterThan(10);
  });
  test("nor does a green creature the turn cannot pay for", () => {
    const big = Array.from({ length: 6 }, (_, k) => creature(k, "G", "{15}{G}", 16)).map((c, k) => ({ ...c, card: { ...c.card, name: `Big ${k}` } }) as DeckCard);
    const got = uses([...Array.from({ length: 9 }, (_, k) => creature(k, "R", "{1}{R}", 2)), ...Array.from({ length: 6 }, (_, k) => creature(k, "G", "{G}", 1)), ...big, ...lands(18, G, R)]);
    expect(got.length).toBeGreaterThan(40);
    expect(got.filter((x) => x.before.length > 0 && !x.before.some((c) => c.startsWith("G")))).toEqual([]);
    expect(got.filter((x) => x.after.some((c) => c.startsWith("R"))).length).toBeGreaterThan(5);
  });
});

describe("the draw cards", () => {
  /** On the turn the walker is cast with mana for it or for a creature of its mana value alone, which is cast? */
  const first = (walker: string, mv: number, l: DeckCard[]): number => {
    const out: Trace[] = [], big = vanilla("Rival", `{${mv}}`, mv);
    simulateLegacy([real(walker), ...Array.from({ length: 12 }, () => structuredClone(big)), ...l], { answers: new Set<string>(), protection: new Set<string>(), trials: 60, turns: TURNS, seed: 5, mulligan: false, memoCheck: true, forceTurn: 1, forceName: walker, clauseTrace: (e: Trace) => { out.push(e); } } as unknown as LegacyOptions);
    const casts = out.filter((e) => e.kind === "emit" && e.event === EV_CAST);
    return Array.from({ length: 60 }, (_, t) => casts.find((e) => e.trial === t)?.card).filter((c) => c === walker).length;
  };
  test("a planeswalker that draws as it comes is cast before a creature of its mana value (Ob Nixilis Reignited, Jace Beleren; Mu Yanling, who pays three loyalty for two cards)", () => {
    expect(first("Ob Nixilis Reignited", 5, lands(27, B))).toBeGreaterThanOrEqual(58);
    expect(first("Jace Beleren", 3, lands(27, U))).toBeGreaterThanOrEqual(58);
    expect(first("Mu Yanling", 6, lands(27, U))).toBeGreaterThanOrEqual(58);
  });
});

describe("counters", () => {
  test("Dragon's Hoard with no Dragon never draws: a counter is spent only when one arrived", () => {
    expect(perTurn(alone("Dragon's Hoard", lands(39, G)), "Dragon's Hoard#2", "draw").every((n) => n === 0)).toBe(true);
  });
  test("Dragon's Hoard draws once for each Dragon", () => {
    const dragon = { card: { name: "Small Dragon", typeLine: "Creature — Dragon", oracleText: "", keywords: [], colors: ["R"], colorIdentity: ["R"], manaValue: 1, manaCost: "{G}", power: "1", toughness: "1", layout: "normal" }, tags: { abilities: [], units: [] } } as unknown as DeckCard;
    const ev = play([real("Dragon's Hoard"), ...Array.from({ length: 9 }, () => structuredClone(dragon)), ...lands(30, G)], "Dragon's Hoard");
    let draws = 0;
    for (let t = 0; t < TRIALS; t++) {
      const of = (c: string): number => ev.filter((e) => e.kind === "step" && e.trial === t && e.clause === c).length;
      expect(of("Dragon's Hoard#2")).toBeLessThanOrEqual(of("Dragon's Hoard#1"));
      draws += of("Dragon's Hoard#2");
    }
    expect(draws).toBeGreaterThan(3);
  });
  test("Tome of Legends draws for the one page it enters with, and no more", () => {
    expect(perTurn(alone("Tome of Legends", lands(39, G)), "Tome of Legends#3", "draw").reduce((a, b) => a + b, 0)).toBe(1);
  });
  test("Mindless Automaton: two counters for a card, and a 0/0 dies of it", () => {
    expect(perTurn(alone("Mindless Automaton", lands(39, G)), "Mindless Automaton#3", "draw").reduce((a, b) => a + b, 0)).toBe(1);
    expect(zoneCheck.board.some((p) => p.card?.name === "Mindless Automaton")).toBe(false);
  });
  test("Fertilid finds two lands and is gone", () => {
    expect(perTurn(alone("Fertilid", lands(39, G)), "Fertilid#2", "search").reduce((a, b) => a + b, 0)).toBe(2);
    expect(zoneCheck.board.some((p) => p.card?.name === "Fertilid")).toBe(false);
  });
  test("Pentavus keeps its last counter: a token is not worth the creature", () => {
    expect(perTurn(alone("Pentavus", lands(39, G)), "Pentavus#2", "create").reduce((a, b) => a + b, 0)).toBe(4);
    expect(zoneCheck.board.find((p) => p.card?.name === "Pentavus")?.counters).toEqual({ "+1/+1": 1 });
  });
  test("Titan Forge: three turns of charging, then a Golem", () => {
    const ev = alone("Titan Forge", lands(39, G));
    // Cast on turn 3, charged from turn 4 (its {3} is the land's of turn 3): each fourth use is the Golem.
    expect(perTurn(ev, "Titan Forge#2", "create").reduce((a, b) => a + b, 0)).toBe(1);
    expect(perTurn(ev, "Titan Forge#1", "add-counter").reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(3);
  });
  test("Etched Monstrosity: five -1/-1 counters for three cards, once", () => {
    expect(perTurn(alone("Etched Monstrosity", lands(39, W, U, B, R, G), { trials: 40 }).filter((e) => e.trial === 0), "Etched Monstrosity#2", "draw", 1).reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(1);
  });
  test("a counter that arrives with the card is heard as one put there (CR 122.6)", () => {
    const ev = alone("Fertilid", lands(39, G)).filter((e) => e.trial === 0 && e.kind === "emit" && e.event === EV_COUNTER_ADDED);
    expect(ev.map((e) => e.card)).toEqual(["Fertilid"]);
  });
  test("beside a card that lets no counter be put (Solemnity) none is spent", () => {
    const deck = [real("Fertilid"), real("Solemnity"), ...lands(38, G)];
    expect(notRun(deck, "Fertilid")).toContainEqual([2, "declined: another card of the deck lets no counter be put"]);
    expect(play(deck, "Fertilid").filter((e) => e.kind === "step" && e.clause === "Fertilid#2")).toEqual([]);
  });
});

describe("what the pilot leaves alone, and says so", () => {
  test("a counter that keeps a creature alive is not given for life (Spike Feeder); one that does nothing else is spent on a scry (Glistener Seer)", () => {
    expect(notRun([real("Spike Feeder"), ...lands(39, G)], "Spike Feeder")).toContainEqual([3, "declined: spends a counter for a minor effect"]);
    expect(perTurn(alone("Glistener Seer", lands(39, U)), "Glistener Seer#2", "scry")).toEqual([0, 1, 1, 1, 0, 0, 0, 0, 0]);
  });
});

describe("the plan", () => {
  const plan = (c: DeckCard): ReturnType<typeof planCard> => { const dc = withTokens([readCard(c)])[0]!; return planCard(dc, false, undefined, deathsOf([dc])); };
  test("what each enters with, of the kinds it pays with", () => {
    expect(Object.fromEntries(["Elspeth, Sun's Champion", "Pentavus", "Fertilid", "Tome of Legends", "Dragon's Hoard"].map((n) => [n, plan(real(n)).enters]))).toEqual({ "Elspeth, Sun's Champion": { loyalty: 4 }, Pentavus: { "+1/+1": 5 }, Fertilid: { "+1/+1": 2 }, "Tome of Legends": { page: 1 }, "Dragon's Hoard": undefined });
  });
  test("with no printed loyalty, or a source no clause runs, nothing is paid", () => {
    const { loyalty: _l, ...card } = real("Elspeth, Sun's Champion").card as DeckCard["card"] & { loyalty?: string };
    expect(plan({ ...real("Elspeth, Sun's Champion"), card } as DeckCard).run).toEqual([]);
    const h = real("Dragon's Hoard");
    h.tags!.units = h.tags!.units!.map((u) => (u.clause === 1 ? { ...u, read: { complete: false, unread: ["cond: trigger"] } } : u));
    expect(plan(h).run.some((d) => d.activation?.counters !== undefined)).toBe(false);
  });
  test("what cannot matter does not refuse the card: an emblem of an ability never used (Koth), a win on an empty library (Jace), who may be a commander (Aminatou)", () => {
    expect(plan(real("Koth, Fire of Resistance")).run.map((d) => d.clause)).toEqual([1]);
    expect(plan(real("Jace, Wielder of Mysteries")).run.map((d) => d.clause)).toEqual([2]);
    expect(plan(real("Tezzeret, Artifice Master")).run.map((d) => d.clause)).toEqual([1]);
    expect(plan(real("Aminatou, the Fateshifter")).run.map((d) => d.clause)).toEqual([1]);
  });
  test("an X of loyalty and three counters given up with the permanent itself are not read", () => {
    expect(plan(real("Khalni Heart Expedition")).run.some((d) => d.activation !== undefined)).toBe(false);
    expect(plan(real("Chandra, Flamecaller")).run.map((d) => d.clause)).toEqual([2]);
  });
});
