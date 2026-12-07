import { describe, expect, test } from "vitest";
import type { DeckCard } from "./types.js";
import { answerNames } from "./sim/held-answers.js";
import { noOpponentsOptions } from "./sim/entry.js";
import { ritualLine, withLines, withTap } from "./mana-test-support.js";
import { simulateLegacy, type LegacyOptions } from "./sim/engine/legacy.js";

/** REBUILD UNIT 4.5e (#1984; spec D1 P13 and its gate SYN-CMD): the commander is cast from the command zone under the no-opponents preset, as one more candidate of the plain step's value-max choice. */
const card = (name: string, typeLine: string, manaValue: number, manaCost?: string): DeckCard =>
  ({ card: { name, typeLine, oracleText: "", keywords: [], colors: [], manaValue, ...(manaCost ? { manaCost } : {}) } as never, tags: null });
const many = (n: number, make: (i: number) => DeckCard): DeckCard[] => Array.from({ length: n }, (_, i) => make(i));
/** READ cards (they carry tags): an unread card is vanilla anyway, but SYN-CMD names a read commander. */
const forest = (i: number): DeckCard => withTap(card(`Forest ${i}`, "Basic Land — Forest", 0), ["G"]);
const swamp = (i: number): DeckCard => withTap(card(`Swamp ${i}`, "Basic Land — Swamp", 0), ["B"]);
const readSpell = (name: string, mv: number, cost: string, type = "Sorcery"): DeckCard => withLines(card(name, type, mv, cost), []);
const blank16 = (i: number): DeckCard => readSpell(`Blank 16 ${i}`, 16, "{16}");
const cmdOf = (mv: number): DeckCard => readSpell("Cmd 4", mv, `{${mv}}`, "Legendary Creature — Cat");

interface Game { turns: { lands: number; cast: string[]; hand: string[] }[] }
/** Every game's turns as observed: the lands on the battlefield, the commanders cast that turn, the hand at the turn's open. */
function play(deck: DeckCard[], commander: DeckCard, o: { trials: number; turns: number; holdUp?: number; seed?: number }): Game[] {
  const games: Game[] = Array.from({ length: o.trials }, () => ({ turns: [] }));
  const h = answerNames([commander, ...deck]);
  simulateLegacy(deck, {
    trials: o.trials, turns: o.turns, seed: o.seed ?? 20261207, mulligan: false, ...(o.holdUp ? { holdUp: o.holdUp } : {}),
    ...noOpponentsOptions({ answers: h.answers, protection: h.protection }), alsoPrice: [commander],
    observe: (v) => { games[v.trial]!.turns[v.turn - 1] = { lands: v.landsOnBoard, cast: v.commandersCast, hand: v.hand.map((c) => c.name) }; },
  } as LegacyOptions);
  return games;
}

/** The SYN-CMD verdict of one game: the first turn with `need` lands on the battlefield (only Forests, all untapped, so `lands` is the spendable mana plus the hold-up) is the one turn the commander may be cast on, once. Returns the problem, if any. */
function verdict(g: Game, need: number, turns: number): string | undefined {
  const first = g.turns.findIndex((t) => t.lands >= need) + 1;
  const casts = g.turns.flatMap((t, i) => t.cast.map(() => i + 1));
  if (first === 0 || first > turns) return casts.length > 0 ? `cast on T${casts.join(",")} with no turn of ${need} lands` : undefined;
  if (casts.length === 0) return `never cast, due T${first}`;
  if (casts.length > 1) return `cast ${casts.length} times (T${casts.join(",")})`;
  return casts[0] !== first ? `cast on T${casts[0]}, due T${first}` : undefined;
}
const SYN_CMD = [...many(37, forest), ...many(62, blank16)];

describe("the gate verdict is not vacuous", () => {
  const turn = (lands: number, cast: string[] = []) => ({ lands, cast, hand: [] });
  test("a late, an early, a missing and a repeated cast each fail it", () => {
    const lands = [1, 2, 3, 4, 5].map((l) => turn(l));
    expect(verdict({ turns: lands.map((t, i) => (i === 3 ? { ...t, cast: ["Cmd 4"] } : t)) }, 4, 5)).toBeUndefined();
    expect(verdict({ turns: lands.map((t, i) => (i === 4 ? { ...t, cast: ["Cmd 4"] } : t)) }, 4, 5)).toMatch(/cast on T5, due T4/);
    expect(verdict({ turns: lands.map((t, i) => (i === 2 ? { ...t, cast: ["Cmd 4"] } : t)) }, 4, 5)).toMatch(/cast on T3, due T4/);
    expect(verdict({ turns: lands }, 4, 5)).toMatch(/never cast, due T4/);
    expect(verdict({ turns: lands.map((t, i) => (i >= 3 ? { ...t, cast: ["Cmd 4"] } : t)) }, 4, 5)).toMatch(/cast 2 times/);
  });
});

describe("SYN-CMD, the gate (spec D1): 37 Forest, 62 Blank 16, the commander Cmd 4 ({4}) in the command zone, 2,000 trials, mulligan off, T1-T15", () => {
  for (const [arm, holdUp, need] of [["greedy", 0, 4], ["hold-up-2", 2, 6]] as const) {
    test(`${arm}: cast once, on the first turn with ${need} lands on the battlefield, in every game`, () => {
      const games = play(SYN_CMD, cmdOf(4), { trials: 2000, turns: 15, holdUp });
      const bad = games.map((g, k) => ({ k, why: verdict(g, need, 15) })).filter((x) => x.why !== undefined);
      expect(bad.slice(0, 3)).toEqual([]);
      const dist = new Map<number, number>();
      for (const g of games) { const T = g.turns.findIndex((t) => t.cast.length > 0) + 1; dist.set(T, (dist.get(T) ?? 0) + 1); }
      console.log(`SYN-CMD ${arm}: ${games.length} games, 0 violations, cast-turn distribution ${JSON.stringify([...dist].sort((a, b) => a[0] - b[0]))}`);
    }, 120_000);
  }
  test("MUTANT: a {5} commander fails the {4} expectation (the gate fires), and so does hold-up-2 read as greedy", () => {
    const five = play(SYN_CMD, cmdOf(5), { trials: 300, turns: 15 }).filter((g) => verdict(g, 4, 15) !== undefined).length;
    expect(five).toBeGreaterThan(0);
    const held = play(SYN_CMD, cmdOf(4), { trials: 300, turns: 15, holdUp: 2 }).filter((g) => verdict(g, 4, 15) !== undefined).length;
    expect(held).toBeGreaterThan(0);
  }, 60_000);
});

describe("a ritual can enable the commander; the commander competes in the value-max choice", () => {
  test("two lands and a Dark Ritual in hand cast a {4} commander the same turn (two lands alone cannot pay it)", () => {
    const ritual = withLines(card("Dark Ritual", "Instant", 1, "{B}"), [ritualLine(["B"], 3)]);
    const games = play([...many(37, swamp), ritual, ...many(61, blank16)], cmdOf(4), { trials: 2000, turns: 6 });
    let cases = 0, bad = 0;
    for (const g of games) {
      let done = false;
      g.turns.forEach((t) => {
        if (t.lands === 2 && !done && t.hand.includes("Dark Ritual")) { cases++; if (t.cast.length !== 1) bad++; }
        if (t.cast.length > 0) done = true;
      });
    }
    expect(cases).toBeGreaterThan(50);
    expect(bad).toBe(0);
  }, 60_000);
  test("four lands, a 3-drop in hand, the commander at {4}: the 4 is chosen (more mana value)", () => {
    const games = play([...many(37, forest), ...many(62, (i) => readSpell(`Vanilla 3 ${i}`, 3, "{3}"))], cmdOf(4), { trials: 2000, turns: 8 });
    let cases = 0, bad = 0;
    for (const g of games) {
      let done = false;
      g.turns.forEach((t) => {
        if (t.lands === 4 && !done && t.hand.some((n) => n.startsWith("Vanilla 3"))) { cases++; if (t.cast.length !== 1) bad++; }
        if (t.cast.length > 0 || t.lands >= 4) done = true;
      });
    }
    expect(cases).toBeGreaterThan(50);
    expect(bad).toBe(0);
  }, 60_000);
  test("a tie at equal mana value goes to the commander (owner 2026-12-05: fewer rituals, then the commander, then canonical order): four lands, a {4} in hand, the commander is cast and the hand card waits", () => {
    const games = play([...many(37, forest), ...many(62, (i) => readSpell(`Vanilla 4 ${i}`, 4, "{4}"))], cmdOf(4), { trials: 2000, turns: 8 });
    let cases = 0, bad = 0;
    for (const g of games) {
      g.turns.forEach((t, i) => {
        const prior = g.turns.slice(0, i).some((u) => u.cast.length > 0);
        if (t.lands === 4 && !prior && t.hand.some((n) => n.startsWith("Vanilla 4"))) {
          // Four lands pay one {4}: the commander, so it is cast this turn (and not the hand card).
          cases++;
          if (t.cast.length !== 1) bad++;
        }
      });
    }
    expect(cases).toBeGreaterThan(50);
    expect(bad).toBe(0);
  }, 60_000);
});

describe("a commander that costs {0} is cast once", () => {
  test("Rograkh shape ({0}): cast on T1 and never again, no later turn is a play, and `commandersCast` reports it once", () => {
    const games = play(SYN_CMD, cmdOf(0), { trials: 300, turns: 8 });
    for (const [k, g] of games.entries()) {
      const casts = g.turns.flatMap((t, i) => t.cast.map(() => i + 1));
      expect(casts, `game ${k}`).toEqual([1]);
    }
  });
  test("its turns in the do-nothing series: a play on T1 (code 0), nothing payable after (code 1)", () => {
    const deck = SYN_CMD;
    const h = answerNames([cmdOf(0), ...deck]);
    const r = simulateLegacy(deck, { trials: 200, turns: 8, seed: 3, mulligan: false, ...noOpponentsOptions({ answers: h.answers, protection: h.protection }), doNothing: "perGame", alsoPrice: [cmdOf(0)] } as LegacyOptions);
    for (let k = 0; k < 200; k++) for (let T = 1; T <= 8; T++) expect(r.doNothingGames![T - 1]![k], `game ${k} T${T}`).toBe(T === 1 ? 0 : 1);
  });
});
