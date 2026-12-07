import { describe, expect, test } from "vitest";
import type { DeckCard } from "./types.js";
import { ritualLine, withLines, withTap } from "./mana-test-support.js";
import { simulate } from "./goldfish.js";
import { simulateLegacy, type LegacyOptions } from "./sim/engine/legacy.js";

/** #1973: under the no-opponents options a held answer is never cast, whatever else it does. The draw and tutor step, the accelerant and fixer steps and the ritual search all read a card by what it DOES, so each must also ask whether it is held (P5, P6). */
const you = { control: "you", token: null };
const tagged = (name: string, typeLine: string, manaCost: string, manaValue: number, abilities: unknown[]): DeckCard => ({
  card: { name, typeLine, oracleText: "", manaCost, keywords: [], colors: [], manaValue } as never,
  tags: { abilities, characteristics: { types: [typeLine.split(" ")[0]!.toLowerCase()], subtypes: [], colors: [], identity: [], cmc: manaValue, power: null, toughness: null, token: false, keywords: [] } } as never,
});
const plain = (name: string, typeLine: string, manaCost: string, manaValue: number): DeckCard => ({ card: { name, typeLine, oracleText: "", manaCost, keywords: [], colors: [], manaValue } as never, tags: null });
const forest = (i: number): DeckCard => ({ card: { name: `Forest ${i}`, typeLine: "Basic Land — Forest", oracleText: "", keywords: [], colors: [], manaValue: 0, producedMana: ["G"] } as never, tags: null });
const many = (n: number, f: (i: number) => DeckCard): DeckCard[] => Array.from({ length: n }, (_, i) => f(i));
const drawOne = { kind: "on-cast", effect: { kind: "draw-card", subject: you }, amount: "1", repeats: "once" };
/** A removal spell that draws, and a counterspell that cantrips: both instants with an answer kind, both with a draw. */
const cantripRemoval = (i: number): DeckCard => tagged(`Cantrip Removal ${i}`, "Instant", "{1}", 1, [drawOne]);
const cantripCounter = (i: number): DeckCard => tagged(`Cantrip Counter ${i}`, "Instant", "{1}{1}", 2, [drawOne]);
/** A protection instant that draws. */
const cantripWard = (i: number): DeckCard => tagged(`Cantrip Ward ${i}`, "Instant", "{1}", 1, [drawOne]);
const blank = (i: number): DeckCard => plain(`Blank 16 ${i}`, "Sorcery", "{16}", 16);

const DECK = [...many(37, forest), ...many(8, cantripRemoval), ...many(8, cantripCounter), ...many(6, cantripWard), ...many(40, blank)];
const answers = new Set(DECK.filter((c) => /^Cantrip (Removal|Counter)/.test(c.card.name)).map((c) => c.card.name));
const protection = new Set(DECK.filter((c) => c.card.name.startsWith("Cantrip Ward")).map((c) => c.card.name));
const PRESET: LegacyOptions = { answers, protection };

describe("#1973: a held card that draws is not cast", () => {
  test.each([0, 2])("with plenty of mana a removal cantrip, a counterspell cantrip and a protection cantrip stay in hand: nothing is ever drawn but the draw step (holdUp %i)", (holdUp) => {
    const r = simulateLegacy(DECK, { trials: 400, turns: 10, seed: 7, holdUp, mulligan: false, ...PRESET, cardsAvailable: "perGame", doNothing: "perGame" });
    for (let T = 1; T <= 10; T++) for (const v of r.cardsAvailableGames![T - 1]!) expect(v, `T${T}`).toBe(7 + T);
    // and nothing is a play: every turn is a do-nothing turn
    for (let T = 1; T <= 10; T++) expect(r.doNothingGames![T - 1]!.every((c) => c !== 0), `T${T}`).toBe(true);
  });

  test("a turn whose only payable thing is such a card is series (b), not a play", () => {
    const hands: { trial: number; turn: number; made: number; names: string[] }[] = [];
    const r = simulateLegacy(DECK, { trials: 300, turns: 8, seed: 3, holdUp: 0, mulligan: false, ...PRESET, doNothing: "perGame", observe: (v) => hands.push({ trial: v.trial, turn: v.turn, made: v.made, names: v.hand.map((c) => c.name) }) });
    let b = 0;
    for (const v of hands) {
      const has = (p: string): boolean => v.names.some((n) => n.startsWith(p));
      const payable = (has("Cantrip Removal") && v.made >= 1) || (has("Cantrip Ward") && v.made >= 1) || (has("Cantrip Counter") && v.made >= 2);
      const code = r.doNothingGames![v.turn - 1]![v.trial]!;
      expect(code, `game ${v.trial} T${v.turn}`).toBe(payable ? 2 : 1);
      if (code === 2) b++;
    }
    expect(b).toBeGreaterThan(100);
  });

  test("the frozen path is untouched: without the options a draw instant is cast", () => {
    const r = simulate(DECK, { trials: 200, turns: 6, seed: 7, mulligan: false, cardsAvailable: "histogram" });
    // some game draws beyond 7 + T, because nothing is held there
    expect(r.cardsAvailable![5]!.length).toBeGreaterThan(7 + 6 + 1);
  });

  test("a held ritual is no mana for the commander's fast start", () => {
    const cmd = plain("Cmd 4", "Legendary Creature — Cat", "{4}", 4);
    const ritual = (i: number): DeckCard => withLines(tagged(`Ritual Ward ${i}`, "Instant", "{G}", 1, []), [ritualLine(["G"], 3)]);
    const rituals = many(12, ritual);
    const names = new Set(rituals.map((c) => c.card.name));
    const run = (deck: DeckCard[], held: boolean) => simulateLegacy(deck, { trials: 2000, turns: 4, seed: 5, mulligan: false, alsoPrice: [cmd], ...PRESET, answers: new Set(), protection: held ? names : new Set() });
    const held = run([...many(37, forest), ...rituals, ...many(50, blank)], true);
    // the same ritual cards, not held, are mana for the burst; held, they are as good as blanks
    const free = run([...many(37, forest), ...rituals, ...many(50, blank)], false);
    const blanks = run([...many(37, forest), ...many(12, (i) => blank(100 + i)), ...many(50, blank)], true);
    const at = (r: ReturnType<typeof run>): number[] => r.fastStart.get("Cmd 4")!;
    expect(at(held)).toEqual(at(blanks));
    expect(at(free).at(-1)!).toBeGreaterThan(at(held).at(-1)!);
  });

  /** The observed turns (after the draw step, the land drop and the accelerant, fixer and draw steps) on which a card with this name prefix is STILL in hand with the cost of it in the pool: a card the sim may cast and did not. A card that is not held is cast at once, so this is 0 for it. */
  const stuck = (deck: DeckCard[], prefix: string, cost: number, held: boolean): { stuck: number; seen: number } => {
    const names = new Set(deck.filter((c) => c.card.name.startsWith(prefix)).map((c) => c.card.name));
    let stuckN = 0, seen = 0;
    simulateLegacy(deck, { trials: 300, turns: 8, seed: 11, mulligan: false, ...PRESET, answers: new Set(), protection: held ? names : new Set(),
      observe: (v) => { if (v.hand.some((c) => c.name.startsWith(prefix))) { seen++; if (v.pool >= cost) stuckN++; } } });
    return { stuck: stuckN, seen };
  };

  test("a held card that is also an accelerant is never cast: a protection rock stays in hand, the same rock not held is cast", () => {
    const rock = (i: number): DeckCard => withTap({ ...plain(`Held Rock ${i}`, "Artifact", "{1}", 1), tags: null }, ["G"]);
    const deck = [...many(30, forest), ...many(10, rock), ...many(59, blank)];
    const heldRun = stuck(deck, "Held Rock", 1, true), control = stuck(deck, "Held Rock", 1, false);
    expect(heldRun.stuck, "held: affordable and still in hand").toBeGreaterThan(200);
    expect(control.stuck, "the control casts it").toBe(0);
  });

  test("a held card that is also a fixer is never cast: a protection fixer stays in hand, the same one not held is cast", () => {
    const fixer = (i: number): DeckCard => ({ card: { name: `Held Fixer ${i}`, typeLine: "Enchantment", oracleText: "", keywords: [], colors: ["G"], manaCost: "{1}{G}", manaValue: 2 } as never, tags: { staticFixer: { covers: "basics", colours: ["W", "U", "B", "R", "G"] } } as never });
    const deck = [...many(30, forest), ...many(10, fixer), ...many(59, blank)];
    const heldRun = stuck(deck, "Held Fixer", 2, true), control = stuck(deck, "Held Fixer", 2, false);
    expect(heldRun.stuck, "held: affordable and still in hand").toBeGreaterThan(200);
    expect(control.stuck, "the control casts it").toBe(0);
  });
});
