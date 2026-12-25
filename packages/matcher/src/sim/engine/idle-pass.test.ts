/** THE LAST PASS OF THE TURN'S STEPS, LEFT OUT (#1993, `nothingLeft` and `idlePass` of `legacy.ts`): where every card left costs more than one payment can be, the steps are not made again after a wheel or an X spell. With `memoCheck` they are made all the same, so a game with it and one without must be the same game: the same result and the same events, one for one. Real rows from Mongo (`x-paid-cards.json`, `wheel-cards.json`, `trigger-pay-cards.json`), some with another cost; what is synthetic says so. */
import { readFileSync } from "node:fs";
import { describe, expect, test, vi } from "vitest";
import type { DeckCard } from "../../types.js";
import { EV_CAST } from "./events.js";
import { simulateLegacy, type LegacyOptions } from "./legacy.js";

vi.setConfig({ testTimeout: 60_000 });
const read = (f: string): Record<string, unknown> => JSON.parse(readFileSync(new URL(`./__fixtures__/${f}-cards.json`, import.meta.url), "utf8")) as Record<string, unknown>;
const fx = { ...read("trigger-pay"), ...read("wheel"), ...read("x-paid") };
const real = (n: string, over: Record<string, unknown> = {}): DeckCard => { const d = structuredClone(fx[n]) as DeckCard; if (d === undefined) throw new Error(n); d.card = { ...d.card, ...over } as never; return d; };
const cheap = (n: string, over: Record<string, unknown> = {}): DeckCard => real(n, { manaCost: "{1}", manaValue: 1, ...over });
const times = (n: number, f: (i: number) => DeckCard): DeckCard[] => Array.from({ length: n }, (_, i) => f(i));
const COLOUR: Record<string, string> = { Island: "U", Swamp: "B", Forest: "G" };
const land = (name: string): DeckCard => ({ card: { name, typeLine: `Basic Land — ${name}`, oracleText: `({T}: Add {${COLOUR[name]}}.)`, keywords: [], colors: [], colorIdentity: [COLOUR[name]], producedMana: [COLOUR[name]], manaValue: 0, manaCost: "", layout: "normal" }, tags: null }) as unknown as DeckCard;
const blank = (cost: number) => (i: number): DeckCard => ({ card: { name: `Blank ${cost} ${i}`, typeLine: "Sorcery", oracleText: "", keywords: [], colors: [], colorIdentity: [], manaValue: cost, manaCost: `{${cost}}`, layout: "normal" }, tags: null }) as unknown as DeckCard;
const text = (r: unknown): string => JSON.stringify(r, (_k, v: unknown) => (v instanceof Map || v instanceof Set ? [...v] : v));

type Trace = Parameters<NonNullable<LegacyOptions["clauseTrace"]>>[0];
const game = (deck: DeckCard[], memoCheck: boolean, extra: Partial<LegacyOptions>): { ev: Trace[]; r: string } => {
  const ev: Trace[] = [];
  const r = simulateLegacy(deck, { answers: new Set<string>(), protection: new Set<string>(), trials: 150, turns: 9, seed: 5, holdUp: 0, mulligan: false, countedAmounts: true, cardsAvailable: "perGame", doNothing: "perGame", heldManaUp: "perGame", landsInHand: "perGame", neverCastable: "perGame", memoCheck, clauseTrace: (e) => ev.push(e), ...extra } as LegacyOptions);
  return { ev, r: text(r) };
};
/** Both ways, compared; the events of the game. */
const same = (deck: DeckCard[], extra: Partial<LegacyOptions> = {}): Trace[] => {
  const all = game(deck, true, extra), short = game(deck, false, extra);
  const at = all.ev.findIndex((e, i) => text(e) !== text(short.ev[i]));
  expect({ at, all: all.ev[at], short: short.ev[at] }).toEqual({ at: -1, all: undefined, short: undefined });
  expect(short.ev.length).toBe(all.ev.length);
  expect(short.r).toBe(all.r);
  return all.ev;
};
const casts = (ev: Trace[], n: string): number => ev.filter((e) => e.kind === "emit" && e.event === EV_CAST && e.card === n).length;
const windfall = (over: Record<string, unknown> = {}): DeckCard => cheap("Windfall", over), pull = (): DeckCard => real("Pull from Tomorrow", { manaCost: "{X}{U}" });

describe("a game is the same whether the last pass is made or left out", () => {
  test.each([0, "held"] as const)("wheels, with spells of every cost beside them (hold-up %s)", (holdUp) => {
    const ev = same([...times(10, () => windfall()), ...times(26, () => land("Island")), ...times(8, blank(1)), ...times(8, blank(3)), ...times(8, blank(6))], { holdUp });
    expect(casts(ev, "Windfall")).toBeGreaterThan(100);
  });
  test.each([0, "held"] as const)("X spells, with spells of every cost beside them (hold-up %s)", (holdUp) => {
    const ev = same([...times(10, pull), ...times(28, () => land("Island")), ...times(8, blank(1)), ...times(6, blank(3)), ...times(8, blank(6))], { holdUp });
    expect(casts(ev, "Pull from Tomorrow")).toBeGreaterThan(50);
  });
  test("an instant a wheel draws that the turn cannot keep mana for: the turn is under-reserved", () => {
    const ev = same([...times(12, () => windfall()), ...times(24, () => land("Island")), ...times(4, () => real("Murder")), ...times(20, blank(9))], { holdUp: "held", answers: new Set(["Murder"]) });
    expect(casts(ev, "Windfall")).toBeGreaterThan(100);
  });
  test("a card with no mana cost, which the pass casts for nothing (Evermind)", () => {
    for (const after of [() => windfall(), pull]) {
      const ev = same([...times(10, after), ...times(10, () => real("Evermind")), ...times(26, () => land("Island")), ...times(14, blank(9))]);
      // The card says itself that a mana cost it does not have cannot be paid; the engine casts it for nothing, a fault older than the pass left out, and what is held here is only that both ways do the same.
      expect(casts(ev, "Evermind")).toBeGreaterThan(100);
    }
  });
  test("a card that costs {0}", () => {
    same([...times(10, () => windfall()), ...times(10, blank(0)), ...times(8, () => real("Counsel of the Soratami", { manaCost: "{0}", manaValue: 0 })), ...times(24, () => land("Island")), ...times(8, blank(9))]);
  });
  test("a trigger that asks for a payment as the X spell after the pass is cast (synthetic: Sporocyst, an instant, for Lunar Mystic to see)", () => {
    // With the turn's spells cast nothing is planned any more, and the payment is made. A pass left out that left the plan earlier in the turn, with cards that cost more than mana still to come, would leave it unmade: a land search on the stack then says the turn's mana is not known.
    let made = 0;
    // Few basic lands and many others: X is no more than the basics left, so mana is over for the payment.
    const grove = (i: number): DeckCard => { const d = land("Forest"); d.card = { ...d.card, name: `Grove ${i}`, typeLine: "Land — Forest" } as never; return d; };
    const ev = same([...times(10, () => real("Sporocyst", { typeLine: "Instant", manaCost: "{X}{G}", manaValue: 1 })), ...times(10, () => cheap("Lunar Mystic")), ...times(12, () => real("Mardu Outrider", { manaCost: "{20}", manaValue: 20 })), ...times(5, () => land("Forest")), ...times(23, grove)], { turns: 11, trials: 300, moreTriggers: true, extraCosts: true } as Partial<LegacyOptions>);
    for (const e of ev) if (e.kind === "pay" && e.event === 1) made++;
    expect(made).toBeGreaterThan(100);
  });
});
