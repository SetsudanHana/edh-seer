import { describe, expect, test } from "vitest";
import type { DeckCard } from "./types.js";
import { answerNames } from "./sim/held-answers.js";
import { noOpponentsOptions } from "./sim/entry.js";
import { withTap } from "./mana-test-support.js";
import goldfishCards from "./fixtures/goldfish-cards.json" with { type: "json" };
import { colorMask, simulate, type SimulateResult } from "./goldfish.js";
import { simulateLegacy, type LegacyOptions } from "./sim/engine/legacy.js";

/** REBUILD UNIT 4.5d (#1982; spec D1 P16, section 3): UNREAD SEMANTICS. A card whose `DeckCard.tags` is null is UNREAD. Under the no-opponents preset (`castPlainSpells`) it is VANILLA: a plain spell for its printed cost and nothing else, no source of mana whatever its text says; an unread LAND is still a land
 *  drop and taps for exactly one mana of a colour taken from its BASIC LAND TYPES (CR 305.6), enters untapped, and with no basic type makes none. The result names the unread lands read by type line and every unread card.
 *
 *  The printed texts below are the corpus's (Scryfall oracle text), copied verbatim. */

const SOL_RING = "{T}: Add {C}{C}.";
const COMMAND_TOWER = "{T}: Add one mana of any color in your commander's color identity.";
const INDATHA_TRIOME = "({T}: Add {W}, {B}, or {G}.)\nThis land enters tapped.\nCycling {3} ({3}, Discard this card: Draw a card.)";
const RAMPANT_GROWTH = "Search your library for a basic land card, put that card onto the battlefield tapped, then shuffle.";
const BRAINSTORM = "Draw three cards, then put two cards from your hand on top of your library in any order.";

const card = (name: string, typeLine: string, manaValue: number, oracleText: string, manaCost?: string): DeckCard =>
  ({ card: { name, typeLine, oracleText, keywords: [], colors: [], manaValue, ...(manaCost ? { manaCost } : {}) } as never, tags: null });
const many = (n: number, make: (i: number) => DeckCard): DeckCard[] => Array.from({ length: n }, (_, i) => make(i));
/** A READ Forest: it carries tags, so the marking has something to tell it from an unread land. */
const readForest = (i: number): DeckCard => withTap(card(`Forest ${i}`, "Basic Land — Forest", 0, ""), ["G"]);
const vanilla3 = (i: number): DeckCard => card(`Vanilla 3 ${i}`, "Sorcery", 3, "", "{3}");

/** The no-opponents preset, as `simulateCanonical` calls it, with per-game values. */
const run = (deck: DeckCard[], o: Partial<LegacyOptions> & { commanders?: DeckCard[] } = {}): SimulateResult => {
  const { commanders, ...rest } = o;
  const h = answerNames([...(commanders ?? []), ...deck]);
  const preset = noOpponentsOptions({ answers: h.answers, protection: h.protection, landsInHand: "perGame" });
  return simulateLegacy(deck, { trials: 400, turns: 8, seed: 20261207, ...preset, ...(commanders ? { alsoPrice: commanders } : {}), ...rest } as LegacyOptions);
};
const without = (r: SimulateResult): Omit<SimulateResult, "unread"> => { const { unread: _u, ...rest } = r as SimulateResult & { unread?: unknown }; return rest; };

/** The SYN-U observation (spec D1): per game and turn, the mana the board made against the lands played (the Sol Ring half), and, on every game-turn the unread land is on the battlefield, what the land itself contributes. */
const synU = (unreadType: string): DeckCard[] => [...many(36, readForest), card("Unread Forest", unreadType, 0, ""), card("Sol Ring", "Artifact", 1, SOL_RING, "{1}"), ...many(61, vanilla3)];
function observeSynU(deck: DeckCard[], trials: number): { extra: number; short: number; onBoard: number; notOneMana: number; notGreen: number; first?: string } {
  let extra = 0, short = 0, onBoard = 0, notOneMana = 0, notGreen = 0, first: string | undefined;
  const h = answerNames(deck);
  const r = simulateLegacy(deck, { trials, turns: 8, seed: 20261207, ...noOpponentsOptions({ answers: h.answers, protection: h.protection, landsInHand: "perGame" }), observe: (v) => {
    if (!v.landNames.includes("Unread Forest")) return;
    onBoard++;
    const src = v.landSources.find((x) => x.name === "Unread Forest");
    if (src === undefined || src.mana !== 1) { notOneMana++; first ??= `game ${v.trial} T${v.turn}: the unread land taps for ${src?.mana ?? "nothing"}`; }
    else if ((src.colors & colorMask(["G"])) === 0) { notGreen++; first ??= `game ${v.trial} T${v.turn}: the unread land's colour mask ${src.colors} has no {G}`; }
  } });
  for (let T = 1; T <= 8; T++) for (let k = 0; k < trials; k++) {
    const made = r.manaAt[T - 1]![k]!, lands = r.landsInHandGames!.played[T - 1]![k]!;
    if (made > lands) { extra++; first ??= `game ${k} T${T}: ${made} mana from ${lands} lands played`; }
    if (made < lands) short++;
  }
  return { extra, short, onBoard, notOneMana, notGreen, ...(first ? { first } : {}) };
}

describe("SYN-U, the gate (spec D1): one unread Sol Ring and one unread Forest-typed land among 36 read Forests and 61 Vanilla 3", () => {
  test("2,000 trials: the Sol Ring never adds mana; on every game-turn the unread land is on the battlefield it taps for exactly one mana and {G} is in its colours", () => {
    const o = observeSynU(synU("Land — Forest"), 2000);
    expect(o.first).toBeUndefined();
    expect([o.extra, o.short, o.notOneMana, o.notGreen]).toEqual([0, 0, 0, 0]);
    // the unread land is on the battlefield in many games (it is one card of 99: some 8% of games by T8)
    expect(o.onBoard).toBeGreaterThan(500);
  });

  test("the gate sees a land that is no land drop, one that makes no mana, and one that makes the wrong colour", () => {
    const none = observeSynU(synU("Land"), 400);
    expect(none.onBoard).toBeGreaterThan(0);
    expect(none.notOneMana).toBe(none.onBoard);
    const island = observeSynU(synU("Land — Island"), 400);
    expect(island.notGreen).toBe(island.onBoard);
    expect(island.onBoard).toBeGreaterThan(0);
    const missing = observeSynU(synU("Land — Forest").filter((c) => c.card.name !== "Unread Forest"), 400);
    expect(missing.onBoard).toBe(0);
  });

  test("the unread Forest-typed land is the only source of green: with no read Forest at all, a {G} spell is castable once the unread land is played", () => {
    const deck = [...many(30, (i) => card(`Unread Forest ${i}`, "Land — Forest", 0, "")), ...many(69, (i) => card(`Green 1 ${i}`, "Sorcery", 1, "", "{G}"))];
    const r = run(deck, { trials: 400 });
    expect(r.plainCast![5]!.length).toBeGreaterThan(2);
  });
});

describe("an unread nonland card is a plain spell for its printed cost and nothing else", () => {
  const lands = (): DeckCard[] => many(36, readForest);
  const textless = (dc: DeckCard): DeckCard => ({ ...dc, card: { ...dc.card, oracleText: "" } });
  for (const [name, typeLine, mv, text, cost] of [
    ["Rampant Growth", "Sorcery", 2, RAMPANT_GROWTH, "{1}{G}"],
    ["Brainstorm", "Instant", 1, BRAINSTORM, "{U}"],
    ["Sol Ring", "Artifact", 1, SOL_RING, "{1}"],
  ] as const) {
    test(`${name}, unread, plays exactly as the same card with no text: it moves no card and makes no mana`, () => {
      const a = [...lands(), ...many(4, (_i) => card(name, typeLine, mv, text, cost)), ...many(59, vanilla3)];
      const b = a.map(textless);
      const ra = run(a, { trials: 600, cardsAvailable: "perGame", doNothing: "perGame" });
      const rb = run(b, { trials: 600, cardsAvailable: "perGame", doNothing: "perGame" });
      expect(JSON.stringify(without(ra))).toBe(JSON.stringify(without(rb)));
    });
  }

  test("an unread instant that an answer list names is cast as a plain spell, not held", () => {
    const deck = [...lands(), card("Unread Answer", "Instant", 1, "Counter target spell.", "{U}"), ...many(62, vanilla3)];
    const held = run(deck, { answers: new Set(["Unread Answer"]), protection: new Set<string>() });
    const free = run(deck, { answers: new Set<string>(), protection: new Set<string>() });
    expect(JSON.stringify(without(held))).toBe(JSON.stringify(without(free)));
  });
});

describe("an unread land is a land drop that taps for one mana of its basic land types (CR 305.6)", () => {
  test("an unread Indatha Triome (Plains Swamp Forest) enters untapped and taps for exactly one mana, every game, on turn one", () => {
    const deck = [...many(37, (i) => card(`Indatha Triome ${i}`, "Land — Plains Swamp Forest", 0, INDATHA_TRIOME)), ...many(62, vanilla3)];
    const r = run(deck, { trials: 400 });
    for (let k = 0; k < 400; k++) {
      expect(r.manaAt[0]![k], `game ${k} T1`).toBe(1);
      for (let T = 1; T <= 8; T++) expect(r.manaAt[T - 1]![k]!, `game ${k} T${T}`).toBeLessThanOrEqual(T);
    }
  });

  test("it makes any ONE of its three colours: green spells are castable off a Triome that names Forest, and not off one that does not", () => {
    const spells = many(62, (i) => card(`Green 1 ${i}`, "Sorcery", 1, "", "{G}"));
    const withForest = run([...many(37, (i) => card(`Triome ${i}`, "Land — Plains Swamp Forest", 0, INDATHA_TRIOME)), ...spells], { trials: 400 });
    const noForest = run([...many(37, (i) => card(`Triome ${i}`, "Land — Plains Island Swamp", 0, INDATHA_TRIOME)), ...spells], { trials: 400 });
    expect(withForest.plainCast![5]!.length).toBeGreaterThan(2);
    expect(noForest.plainCast![5]!.length).toBe(1);
  });

  test("an unread land with no basic land type (Command Tower) makes no mana, in any game, and is still a land drop", () => {
    const deck = [...many(37, (i) => card(`Command Tower ${i}`, "Land", 0, COMMAND_TOWER)), ...many(62, vanilla3)];
    const r = run(deck, { trials: 400 });
    let played = 0;
    for (let T = 1; T <= 8; T++) for (let k = 0; k < 400; k++) {
      expect(r.manaAt[T - 1]![k], `game ${k} T${T}`).toBe(0);
      played = Math.max(played, r.landsInHandGames!.played[T - 1]![k]!);
    }
    expect(played).toBeGreaterThanOrEqual(4);
  });

  test("an unread land's printed tapped clause is unread too: a basic-typed land that says it enters tapped enters untapped", () => {
    const deck = [...many(37, (i) => card(`Tapped Forest ${i}`, "Land — Forest", 0, "This land enters tapped.")), ...many(62, vanilla3)];
    const r = run(deck, { trials: 200 });
    for (let k = 0; k < 200; k++) expect(r.manaAt[0]![k]).toBe(1);
  });

  test("the frozen path (castPlainSpells off) still reads the printed clause: the same Triomes enter tapped on turn one", () => {
    const deck = [...many(37, (i) => card(`Indatha Triome ${i}`, "Land — Plains Swamp Forest", 0, INDATHA_TRIOME)), ...many(62, vanilla3)];
    const r = simulate(deck, { trials: 200, turns: 3, seed: 1, mulligan: false });
    expect(r.manaAt[0]!.every((m) => m === 0)).toBe(true);
  });
});

describe("the marking: the result names the unread cards and the unread lands read by type line", () => {
  test("it lists every unread card by name, and the unread lands that were read by type line; a read card is in neither", () => {
    const commander = card("Unread Commander", "Legendary Creature — Elf", 4, "Flying", "{2}{G}{G}");
    const deck = [...many(34, readForest), card("Unread Forest", "Land — Forest", 0, ""), card("Command Tower", "Land", 0, COMMAND_TOWER), card("Indatha Triome", "Land — Plains Swamp Forest", 0, INDATHA_TRIOME),
      card("Sol Ring", "Artifact", 1, SOL_RING, "{1}"), withTap(card("Read Sol Ring", "Artifact", 1, SOL_RING, "{1}"), ["C"], 2), ...many(60, vanilla3)];
    const r = run(deck, { trials: 50, commanders: [commander] });
    expect(r.unread).toEqual({
      cards: ["Command Tower", "Indatha Triome", "Sol Ring", "Unread Commander", "Unread Forest", ...Array.from({ length: 60 }, (_, i) => `Vanilla 3 ${i}`)].sort(),
      landsByType: ["Indatha Triome", "Unread Forest"],
    });
  });

  test("a deck with no unread card carries no field, so every earlier result is byte for byte what it was", () => {
    const deck = [...many(37, readForest), ...many(62, (i) => withTap(vanilla3(i), []))];
    expect("unread" in run(deck, { trials: 20 })).toBe(false);
  });
});

describe("the control: a READ Sol Ring in the same deck still makes mana", () => {
  test("a read Sol Ring puts more mana on the board than the lands played, in some games", () => {
    const deck = [...many(36, readForest), card("Unread Forest", "Land — Forest", 0, ""), withTap(card("Sol Ring", "Artifact", 1, SOL_RING, "{1}"), ["C"], 2), ...many(61, vanilla3)];
    const r = run(deck, { trials: 2000, turns: 8, seed: 20261207 });
    let over = 0;
    for (let k = 0; k < 2000; k++) if (r.manaAt[5]![k]! > r.landsInHandGames!.played[5]![k]!) over++;
    expect(over).toBeGreaterThan(100);
  });
});

describe("an unread commander is a vanilla commander with its printed cost", () => {
  test("an unread commander printing Sol Ring's text makes no mana: it plays as the same commander with no text", () => {
    const ring = card("Ring Commander", "Artifact", 1, SOL_RING, "{1}");
    const deck = [...many(36, readForest), ...many(63, vanilla3)];
    const a = run(deck, { trials: 600, commanders: [ring] });
    const b = run(deck, { trials: 600, commanders: [{ ...ring, card: { ...ring.card, oracleText: "" } }] });
    expect(JSON.stringify(without(a))).toBe(JSON.stringify(without(b)));
    for (let T = 1; T <= 8; T++) for (let k = 0; k < 600; k++) expect(a.manaAt[T - 1]![k]!).toBeLessThanOrEqual(T);
  });
});

describe("observe: a tap bonus riding on a land does not break the land view", () => {
  test("Forsaken Monument (corpus tags) over lands that tap {C}: observe does not throw, and each land is reported once", () => {
    const monument = (goldfishCards as unknown as DeckCard[]).find((c) => c.card.name === "Forsaken Monument");
    expect(monument, "fixture for Forsaken Monument").toBeDefined();
    const deck = [...many(30, (i) => withTap(card(`Wastes ${i}`, "Basic Land", 0, ""), ["C"])), structuredClone(monument!), ...many(30, vanilla3)];
    const h = answerNames(deck);
    let bonused = 0, views = 0;
    simulateLegacy(deck, { trials: 300, turns: 8, seed: 3, ...noOpponentsOptions({ answers: h.answers, protection: h.protection }), observe: (v) => {
      views++;
      const names = v.landSources.map((x) => x.name);
      expect(new Set(names).size).toBe(names.length);
      if (v.sources.length > v.landSources.length) bonused++;
    } });
    expect(views).toBeGreaterThan(0);
    expect(bonused, "a turn with the bonus on a land occurs").toBeGreaterThan(0);
  });
});
