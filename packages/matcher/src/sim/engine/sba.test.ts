import { describe, expect, test } from "vitest";
import stackCards from "../../fixtures/stack-cards.json" with { type: "json" };
import type { DeckCard } from "../../types.js";
import { countsAsLand } from "../../typeline.js";
import { answerNames } from "../held-answers.js";
import { compileDefs } from "./compile.js";
import { simulateLegacy, type LegacyOptions } from "./legacy.js";
import { checkToughness, loseLife, payLife, SBA_TOUGHNESS, sbaStats, STARTING_LIFE } from "./sba.js";
import { SBA_LIFE, newStack, priority, type StackHooks } from "./stack.js";
import { newGame, resetGame } from "./state.js";

/** STATE-BASED ACTIONS, LIFE AND THE EMPTY LIBRARY (E5a, commit 5), on stored rows of the corpus (`fixtures/stack-cards.json`, 2026-12-15). Oracle text and printed numbers as stored:
 *  Walking Ballista (Artifact Creature, power 0, toughness 0) "This creature enters with X +1/+1 counters on it."; Tarmogoyf (power *, toughness 1+*) "Tarmogoyf's power is equal to the number of card types among cards in all graveyards and its toughness is equal to that number plus 1.";
 *  Wall of Roots (0/5) "Defender / Put a -0/-1 counter on this creature: Add {G}. Activate only once each turn."; Serra Angel (4/4) "Flying / Vigilance". */
const fixture = stackCards as unknown as DeckCard[];
const real = (n: string): DeckCard => { const c = fixture.find((x) => x.card.name === n); if (!c) throw new Error(`fixture has no ${n}`); return structuredClone(c); };
const filler = (name: string, typeLine: string, manaValue: number, manaCost: string): DeckCard => ({ card: { name, typeLine, oracleText: "", keywords: [], colors: [], manaValue, manaCost, ...(typeLine.includes("Creature") ? { power: "2", toughness: "2" } : {}) } as never, tags: null });

describe("life starts at 40 and an optional payment never takes it to 0 (CR 903.7, 119.4)", () => {
  test("a Commander game starts at 40, and a new game starts over", () => {
    const g = newGame();
    expect(g.life).toBe(40);
    expect(STARTING_LIFE).toBe(40);
    g.life = 3;
    resetGame(g);
    expect(g.life).toBe(40);
  });
  test("a payment is made only when the total covers it, and an optional one never to 0 (owner Q12)", () => {
    const g = { life: 40 };
    const s = newStack();
    expect(payLife(g, s, 41, false)).toBe(false);
    expect(payLife(g, s, 40, true)).toBe(false);
    expect(g.life).toBe(40);
    expect(payLife(g, s, 39, true)).toBe(true);
    expect(g.life).toBe(1);
    expect(payLife(g, s, 1, true)).toBe(false);
    expect(g.life).toBe(1);
    // The rules allow paying all of it when it is mandatory: the total is 0, and the next test counts it.
    expect(payLife(g, s, 1, false)).toBe(true);
    expect(g.life).toBe(0);
  });
  test("a mandatory payment to 0 asks a check, so the next priority counts the loss (CR 119.4, 704.5a)", () => {
    const g = newGame();
    const s = newStack();
    let lost = 0;
    const h: StackHooks = { trigger: () => {}, sba: (bits) => { if ((bits & SBA_LIFE) !== 0 && g.life <= 0) lost++; } };
    g.life = 1;
    expect(payLife(g, s, 1, false)).toBe(true);
    priority(s, h);
    expect([g.life, lost]).toEqual([0, 1]);
    // A refused payment asks for nothing.
    g.life = 1;
    expect(payLife(g, s, 1, true)).toBe(false);
    expect(s.sbaDirty).toBe(0);
  });
  test("a mandatory loss to 0 asks a check, and the check counts the game once (CR 119.3, 704.5a)", () => {
    const g = newGame();
    const s = newStack();
    let lost = 0;
    const h: StackHooks = { trigger: () => {}, sba: (bits) => { if ((bits & SBA_LIFE) !== 0 && g.life <= 0) lost++; } };
    loseLife(g, s, 39);
    priority(s, h);
    expect([g.life, lost]).toEqual([1, 0]);
    loseLife(g, s, 1);
    priority(s, h);
    expect([g.life, lost]).toEqual([0, 1]);
  });
});

describe("a creature that prints toughness 0 or less or a star is exempt from the toughness check (CR 704.5f, A3f)", () => {
  const names = ["Walking Ballista", "Tarmogoyf", "Wall of Roots", "Serra Angel", "Sol Ring", "Forest"];
  const deck = names.map(real);
  const slots = deck.map((d) => ({ name: d.card.name, isLand: countsAsLand(d.card), manaValue: d.card.manaValue ?? 0, cost: null }));
  const defs = compileDefs(deck, slots, false, { gateDeck: deck, cheapest: 0, vanillaUnread: false, landColours: undefined }, { cards: [], slots: [] }, { stripDraws: false, isAccelerant: () => false });
  const at = (n: string) => defs.of.get(slots.find((s) => s.name === n)!)!;
  test("the exempt are the printed toughness 0 (Walking Ballista, which enters with counters) and the star (Tarmogoyf)", () => {
    expect(at("Walking Ballista").sbaExempt).toBe(true);
    expect(at("Tarmogoyf").sbaExempt).toBe(true);
    for (const n of ["Serra Angel", "Sol Ring", "Forest"]) expect(at(n).sbaExempt, n).toBe(false);
    // Wall of Roots puts a -0/-1 counter on itself as the cost of its mana ability (manaLines cost.counters "put"): its toughness is lowered, so it is exempt too.
    expect(at("Wall of Roots").sbaExempt).toBe(true);
    expect(defs.sbaExempt.map((s) => s.name)).toEqual(["Walking Ballista", "Tarmogoyf", "Wall of Roots"]);
  });
  test("no def is acted on: the deck's mask is 0, so the check is compiled out", () => {
    for (const s of slots) expect(defs.of.get(s)!.sba, s.name).toBe(0);
    expect(defs.sbaMask).toBe(0);
  });
  test("the check, for a permanent a def does mark, kills toughness 0 or less and nothing else", () => {
    const g = newGame<string>();
    for (const c of ["handled0", "handled1", "exempt0", "land"]) g.battlefield.push({ card: c, tapped: false, enteredTurn: 1 });
    const mask = (c: string): number => (c.startsWith("handled") ? SBA_TOUGHNESS : 0);
    const toughness = (c: string): number => (c === "handled1" ? 1 : 0);
    expect(checkToughness(g, mask, toughness)).toBe(1);
    expect(g.battlefield.map((p) => p.card)).toEqual(["handled1", "exempt0", "land"]);
    expect(g.graveyard).toEqual(["handled0"]);
    expect(checkToughness(g, mask, toughness)).toBe(0);
  });
});

describe("a product game kills nothing, loses no life and ends no game (counted)", () => {
  const run = (d: DeckCard[], extra: Partial<LegacyOptions> = {}): ReturnType<typeof simulateLegacy> => simulateLegacy(d, { ...answerNames(d), trials: 200, turns: 12, seed: 2, holdUp: 0, ...extra } as LegacyOptions);
  test("with the exempt creatures in the deck: the counters are zero and the exempt are named", () => {
    const d = [...Array.from({ length: 16 }, () => real("Forest")), real("Walking Ballista"), real("Tarmogoyf"), real("Wall of Roots"), real("Serra Angel"), ...Array.from({ length: 10 }, (_, i) => filler(`Beast ${i}`, "Creature — Beast", 3, "{2}{G}"))];
    run(d);
    expect(sbaStats.kills).toBe(0);
    expect(sbaStats.mandatoryLossGames).toBe(0);
    expect(sbaStats.lowestLife).toBe(40);
    expect(sbaStats.emptyLibraryGames).toBe(0);
    expect(sbaStats.exempt).toEqual(["Tarmogoyf", "Walking Ballista", "Wall of Roots"]);
  });
  test("a draw from an empty library is counted per game and the game goes on to its last turn", () => {
    // 7 in hand and 6 in the library: the draw of turn 7 finds none.
    const d = [...Array.from({ length: 8 }, () => real("Forest")), ...Array.from({ length: 5 }, (_, i) => filler(`Beast ${i}`, "Creature — Beast", 3, "{2}{G}")) ];
    const r = run(d, { holdUp: 0 });
    expect(sbaStats.emptyDraws).toBeGreaterThan(0);
    expect(sbaStats.emptyLibraryGames).toBe(200);
    expect(sbaStats.mandatoryLossGames).toBe(0);
    expect(r.trials).toBe(200);
    expect(r.manaAt.length).toBe(12);
  });
  test("a run starts the counters over", () => {
    run([...Array.from({ length: 30 }, () => real("Forest")), ...Array.from({ length: 30 }, (_, i) => filler(`Beast ${i}`, "Creature — Beast", 3, "{2}{G}"))]);
    expect(sbaStats.emptyDraws).toBe(0);
    expect(sbaStats.exempt).toEqual([]);
  });
});
