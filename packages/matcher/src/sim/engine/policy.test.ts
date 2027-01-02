import { describe, expect, test } from "vitest";
import policyCards from "../../fixtures/policy-cards.json" with { type: "json" };
import type { DeckCard } from "../../types.js";
import { countsAsLand } from "../../typeline.js";
import { answerNames } from "../held-answers.js";
import { compileDefs, type CardDef } from "./compile.js";
import { castAtInstantSpeed, makeChoicePolicy, makeLandPolicy, markDeck, PLAIN_FX, slotFxOf, tradeTies, type CardMarks, type ChoicePolicy, type SlotFx } from "./policy.js";

/** THE POLICY'S PREDICATES AND CHOICES, on real cards (E4f). The fixture is STORED rows, whole, read from the corpus (Mongo `cards` + `cardTagsDerived`, through `buildDeckCards`): Sol Ring "{T}: Add {C}{C}.", Llanowar Elves "{T}: Add {G}.", Swords to Plowshares (Instant, an answer: targeted removal),
 *  Heroic Intervention (Instant, protection), Glistener Elf (Creature, 1/1, keyword Infect), Serra Angel (Creature, 4/4), Wurmcoil Engine (Artifact Creature, 6/6), Wall of Roots (Creature, 0/5), Tarmogoyf (Creature, power a star, toughness 1 plus a star), Demonic Tutor (Sorcery, "Search your library for a card, put that card into your hand, then shuffle."), Lightning Bolt (Instant, burn: no answer kind),
 *  Forest, Island and Atraxa, Praetors' Voice (a commander, 4/4). Run from the repo root: the fixture is not a card anyone typed. */
const fixture = policyCards as unknown as DeckCard[];
const real = (n: string): DeckCard => { const c = fixture.find((d) => d.card.name === n); if (!c) throw new Error(`fixture has no ${n}`); return structuredClone(c); };

interface Slot { name: string; isLand: boolean; manaValue: number; cost: null }
const LIBRARY = ["Sol Ring", "Llanowar Elves", "Swords to Plowshares", "Heroic Intervention", "Glistener Elf", "Serra Angel", "Wurmcoil Engine", "Demonic Tutor", "Lightning Bolt", "Forest", "Island"];

/** The deck as the engine builds it: slots, the marks the policy computes, the compiled defs and the per-card record. */
function build(commanders: string[] = [], libraryNames: string[] = LIBRARY): {
  slots: Slot[]; cmd: Slot[]; at: (n: string) => Slot; defs: Map<Slot, CardDef<Slot>>; marks: Map<Slot, CardMarks>; fx: Map<Slot, SlotFx<Slot>>;
} {
  const deck = libraryNames.map(real);
  const extras = commanders.map(real);
  const slots: Slot[] = deck.map((d) => ({ name: d.card.name, isLand: countsAsLand(d.card), manaValue: d.card.manaValue ?? 0, cost: null }));
  const cmd: Slot[] = extras.map((d) => ({ name: d.card.name, isLand: false, manaValue: d.card.manaValue ?? 0, cost: null }));
  const kinds = answerNames([...deck, ...extras]);
  const m = markDeck(deck, (i) => slots[i]!.isLand, extras, { gateDeck: [...deck, ...extras], vanillaUnread: false, answers: kinds.answers, protection: kinds.protection });
  const marks = new Map<Slot, CardMarks>();
  slots.forEach((s, i) => marks.set(s, m.library[i]!));
  cmd.forEach((s, i) => marks.set(s, m.commanders[i]!));
  const defs = compileDefs(deck, slots, false, { gateDeck: [...deck, ...extras], cheapest: 0, vanillaUnread: false, landColours: undefined }, { cards: extras, slots: cmd });
  const fx = slotFxOf(defs.of, marks);
  // A tutor is no def's now: the engine marks a library card whose run clauses search for the hand (`legacy.ts`'s `MARK_TUTOR`), and the cast order reads the mark. The fixture marks Demonic Tutor the same way.
  for (const s of slots) if (s.name === "Demonic Tutor") fx.set(s, { ...fx.get(s)!, tutor: new Set<Slot>(), plain: false });
  return { slots, cmd, at: (n) => [...slots, ...cmd].find((s) => s.name === n)!, defs: defs.of, marks, fx };
}

describe("the predicates are the policy's, computed once per deck", () => {
  const d = build(["Atraxa, Praetors' Voice"]);
  const mark = (n: string): CardMarks => d.marks.get(d.at(n))!;
  test("the fixture is the cards named, each with its stored tags", () => {
    expect(fixture.map((c) => c.card.name)).toEqual(["Sol Ring", "Llanowar Elves", "Swords to Plowshares", "Heroic Intervention", "Glistener Elf", "Serra Angel", "Wurmcoil Engine", "Demonic Tutor", "Lightning Bolt", "Forest", "Island", "Atraxa, Praetors' Voice", "Wall of Roots", "Tarmogoyf"]);
    expect(fixture.every((c) => c.tags !== null)).toBe(true);
  });
  test("an accelerant: a rock (Sol Ring) and a dork (Llanowar Elves) are, and the card is not held", () => {
    expect(mark("Sol Ring").accel).toMatchObject({ name: "Sol Ring", kind: "rock", manaValue: 1 });
    expect(mark("Llanowar Elves").accel).toMatchObject({ name: "Llanowar Elves", kind: "dork" });
    expect(mark("Sol Ring").held).toBeUndefined();
  });
  test("a held answer: Swords to Plowshares is an instant that answers, held and no accelerant", () => {
    expect(mark("Swords to Plowshares")).toEqual({ accel: null, held: "answer" });
  });
  test("a protection instant (Heroic Intervention) is held as protection", () => {
    expect(mark("Heroic Intervention")).toEqual({ accel: null, held: "protection" });
  });
  test("a plain spell is neither: a creature (Serra Angel) and a tutor", () => {
    for (const n of ["Serra Angel", "Wurmcoil Engine", "Glistener Elf", "Demonic Tutor"]) expect(mark(n), n).toEqual({ accel: null, held: undefined });
  });
  test("burn that the build roles read as an answer (Lightning Bolt, an instant) is held with the answers", () => {
    expect(mark("Lightning Bolt")).toEqual({ accel: null, held: "answer" });
  });
  test("a land is neither", () => {
    expect(mark("Forest")).toEqual({ accel: null, held: undefined });
  });
  test("a commander is priced and may be an accelerant, and is never held", () => {
    expect(mark("Atraxa, Praetors' Voice")).toEqual({ accel: null, held: undefined });
  });
  test("an unread card is vanilla under vanillaUnread and held never", () => {
    const deck = ["Swords to Plowshares", "Heroic Intervention"].map(real).map((dc) => ({ ...dc, tags: null }));
    const m = markDeck(deck, () => false, [], { gateDeck: deck, vanillaUnread: true, answers: new Set(["Swords to Plowshares"]), protection: new Set(["Heroic Intervention"]) });
    expect(m.library.map((x) => x.held)).toEqual([undefined, undefined]);
  });
  test("a name in both sets is an answer; protection of a permanent type is held; an answer permanent is not", () => {
    const deck = ["Swords to Plowshares", "Heroic Intervention", "Wurmcoil Engine"].map(real);
    const m = markDeck(deck, () => false, [], { gateDeck: deck, vanillaUnread: false, answers: new Set(["Swords to Plowshares", "Heroic Intervention"]), protection: new Set(["Heroic Intervention", "Wurmcoil Engine"]) });
    expect(m.library.map((x) => x.held)).toEqual(["answer", "answer", "protection"]);
    const m2 = markDeck(deck, () => false, [], { gateDeck: deck, vanillaUnread: false, answers: new Set(["Wurmcoil Engine"]), protection: new Set() });
    expect(m2.library.map((x) => x.held)).toEqual([undefined, undefined, undefined]);
  });
  test("the per-card record carries the marks, and a card with nothing to record shares one record", () => {
    expect(d.fx.get(d.at("Sol Ring"))!.accel!.kind).toBe("rock");
    expect(d.fx.get(d.at("Swords to Plowshares"))!.held).toBe("answer");
    expect(d.fx.get(d.at("Serra Angel"))).toBe(PLAIN_FX);
    expect(d.fx.get(d.at("Demonic Tutor"))!.tutor).toBeDefined();
    expect(d.fx.get(d.at("Demonic Tutor"))!.plain).toBe(false);
    expect(d.fx.get(d.at("Sol Ring"))!.plain).toBe(true);
  });
});

describe("what may be cast at an opponent's end step (`castAtInstantSpeed`)", () => {
  // The type lines, layouts and printed Flash of the cards named, as the corpus stores them.
  const row = (typeLine: string, layout: string, flash: number[] = [], keywords: string[] = []): DeckCard => ({ card: { name: "x", typeLine, layout, keywords }, tags: { faces: flash.map((face) => ({ face, keywords: [{ name: "flash" }] })) } }) as unknown as DeckCard;
  test("an instant and a card that prints Flash may; a sorcery, a creature and a card that only names flash may not", () => {
    expect(castAtInstantSpeed(real("Swords to Plowshares"))).toBe(true);
    expect(castAtInstantSpeed(row("Artifact", "normal", [0]))).toBe(true);
    for (const n of ["Serra Angel", "Demonic Tutor", "Sol Ring"]) expect(castAtInstantSpeed(real(n)), n).toBe(false);
    // Leyline of Anticipation: "You may cast spells as though they had flash."
    expect(castAtInstantSpeed(row("Enchantment", "normal"))).toBe(false);
  });
  test("every half that can be cast must be one: Refuse // Cooperate, not Discovery // Dispersal; Whirlwing Stormbrood's other half is a sorcery; a transforming card is its front face", () => {
    expect(castAtInstantSpeed(row("Instant // Instant", "split"))).toBe(true);
    expect(castAtInstantSpeed(row("Sorcery // Instant", "split"))).toBe(false);
    expect(castAtInstantSpeed(row("Creature — Faerie Rogue // Instant — Adventure", "adventure", [0]))).toBe(true);
    expect(castAtInstantSpeed(row("Creature — Badger Druid // Instant — Adventure", "adventure"))).toBe(false);
    expect(castAtInstantSpeed(row("Creature — Dragon // Sorcery — Omen", "adventure", [0]))).toBe(false);
    expect(castAtInstantSpeed(row("Legendary Creature — Angel // Legendary Creature — Angel", "transform", [0]))).toBe(true);
    // The land on its back is played, not cast.
    expect(castAtInstantSpeed(row("Instant // Land", "modal_dfc"))).toBe(true);
    expect(castAtInstantSpeed(row("Sorcery // Land", "modal_dfc"))).toBe(false);
  });
});

describe("a creature's characteristics are the def's (CR 208.1, 208.2, 702.90)", () => {
  const d = build(["Atraxa, Praetors' Voice"], [...LIBRARY, "Wall of Roots", "Tarmogoyf"]);
  const creature = (n: string) => d.defs.get(d.at(n))!.creature;
  test("a creature carries its printed power and toughness (CR 208.1)", () => {
    expect(creature("Serra Angel")).toEqual({ power: 4, toughness: 4, infect: false });
    expect(creature("Wurmcoil Engine")).toEqual({ power: 6, toughness: 6, infect: false });
    expect(creature("Llanowar Elves")).toEqual({ power: 1, toughness: 1, infect: false });
  });
  test("a creature with no power is still a creature: Wall of Roots is 0/5", () => {
    expect(creature("Wall of Roots")).toEqual({ power: 0, toughness: 5, infect: false });
  });
  test("a star is carried as \"*\", never a number (CR 208.2): Tarmogoyf is power star, toughness 1+star", () => {
    expect(creature("Tarmogoyf")).toEqual({ power: "*", toughness: "*", infect: false });
  });
  test("infect is a keyword the def reads (CR 702.90: Glistener Elf)", () => {
    expect(creature("Glistener Elf")).toEqual({ power: 1, toughness: 1, infect: true });
  });
  test("a commander is a creature too", () => {
    expect(creature("Atraxa, Praetors' Voice")).toEqual({ power: 4, toughness: 4, infect: false });
  });
  test("a card that is no creature carries none", () => {
    for (const n of ["Sol Ring", "Swords to Plowshares", "Demonic Tutor", "Forest"]) expect(creature(n), n).toBeNull();
  });
});

/** A policy over the fixture's deck on the old one-stream scheme ("run": a tie falls to the first), the hand and the library as the test sets them. */
function policy(d: ReturnType<typeof build>, hand: string[], library: string[], opts: { runStream?: boolean; rands?: number[]; ends?: Record<string, number> } = {}): ChoicePolicy<Slot> {
  const rands = [...(opts.rands ?? [])];
  const game = { hand: hand.map((n) => d.at(n)), library: library.map((n) => d.at(n)) };
  const all = [...d.fx.values()];
  return makeChoicePolicy<Slot>({
    game, defs: d.defs, fxOf: (s) => d.fx.get(s)!, commanders: d.cmd,
    any: { accel: all.some((f) => f.accel !== null), fixer: all.some((f) => f.fixer), drawOrTutor: all.some((f) => f.draw !== undefined || f.tutor !== undefined) },
    runStream: opts.runStream ?? true, rand: () => rands.shift() ?? 0, shuffled: (xs) => xs.slice(), tiePick: (xs) => (xs.length < 2 || (opts.runStream ?? true) ? xs[0]! : xs[Math.floor((rands.shift() ?? 0) * xs.length)]!),
    ...(opts.ends === undefined ? {} : { ends: (c: Slot) => opts.ends![c.name] ?? Infinity }),
  });
}

describe("the land drop asks nothing of a hand with nothing to choose between", () => {
  const setup = (names: string[]) => {
    const d = build([], ["Forest", "Island", "Sol Ring", "Serra Angel"]);
    let drawn = 0, weighed = 0;
    const p = makeLandPolicy<Slot>({
      game: { hand: names.map((n) => d.at(n)), library: [] } as never, defs: d.defs, lands: [], landsBoard: () => { weighed++; return { lands: [] } as never; }, nowColors: (x) => x.colors,
      manaOf: () => ({ output: { colors: 1, mana: 1 } }) as never, needPips: () => [], runStream: false, rand: () => { drawn++; return 0; }, shuffled: (xs) => { if (xs.length > 1) drawn++; return xs.slice(); }, tiePick: (xs) => { if (xs.length > 1) drawn++; return xs[0]!; }, landWeight: () => 0,
    });
    return { p, drawn: () => drawn, weighed: () => weighed };
  };
  test("no land is none, and a lone land is it, with no draw from the policy stream", () => {
    const none = setup(["Sol Ring", "Serra Angel"]), one = setup(["Sol Ring", "Forest"]);
    expect([none.p.chooseLand(), one.p.chooseLand()]).toEqual([-1, 1]);
    expect([none.drawn(), one.drawn(), none.weighed(), one.weighed()]).toEqual([0, 0, 0, 0]);
  });
  test("two lands are weighed, and draw as before: the shuffle and the two fallbacks, whatever the first answers", () => {
    const two = setup(["Forest", "Sol Ring", "Island"]);
    expect(two.p.chooseLand()).toBe(0);
    expect([two.drawn(), two.weighed()]).toEqual([3, 1]);
  });
});

describe("a land with a spell we cast on its front (`onlyLand`)", () => {
  const land = { name: "land", isLand: true, manaValue: 0, cost: null }, front = { name: "front", isLand: true, manaValue: 3, cost: { total: 3, pips: [] } }, spell = { name: "spell", isLand: false, manaValue: 1, cost: { total: 1, pips: [] } };
  test.each([["another land goes first", [front, land, spell], 2, [1]], ["then it goes as the spell it is", [front, spell], 2, [0]], ["the last land of the hand is none", [front, spell], 1, [1]], ["nor alone", [front], 1, []]])("of cards to spare %s", (_, spare, lands, want) => { expect(tradeTies(spare, lands)).toEqual(want); });
  const choose = (hand: readonly (typeof land | typeof front)[], draw: readonly unknown[] = []): ChoicePolicy<typeof land | typeof front> => makeChoicePolicy({ game: { hand, library: [] } as never, defs: new Map(), fxOf: (c) => (draw.includes(c) ? { ...PLAIN_FX, draw: {} as never } : PLAIN_FX), commanders: [], any: { accel: false, fixer: false, drawOrTutor: true }, runStream: false, rand: () => 0, shuffled: (x) => x.slice(), tiePick: (x) => x[0]! });
  test("a hand of five lands or more loses another land first", () => {
    const hand = [front, ...Array.from({ length: 6 }, () => ({ ...land })), { ...spell }];
    expect(choose(hand).discardIndex(hand)).toBe(1);
  });
  test("it is cast for its draw, and a land that draws as it enters is not", () => {
    expect(choose([land, front], [land, front]).chooseDrawOrTutor(() => true)).toBe(1);
    expect(choose([land], [land]).chooseDrawOrTutor(() => true)).toBe(-1);
  });
});

describe("the accelerant is the cheapest first, a held card never", () => {
  const d = build();
  test("the accelerant of the hand that is affordable, the first of equal mana value on the one-stream scheme", () => {
    expect(policy(d, ["Serra Angel", "Sol Ring", "Llanowar Elves"], []).chooseAccelerant(() => true)).toBe(1);
    expect(policy(d, ["Serra Angel", "Llanowar Elves", "Sol Ring"], []).chooseAccelerant(() => true)).toBe(1);
  });
  test("of equal mana value, the one of exile whose window ends first; a cheaper one goes before it", () => {
    expect(policy(d, ["Llanowar Elves", "Sol Ring"], [], { ends: { "Sol Ring": 4 } }).chooseAccelerant(() => true)).toBe(1);
    expect(policy(d, ["Llanowar Elves", "Sol Ring"], [], { ends: { "Sol Ring": 4, "Llanowar Elves": 3 } }).chooseAccelerant(() => true)).toBe(0);
    expect(policy(d, ["Llanowar Elves", "Serra Angel"], [], { ends: { "Serra Angel": 3 } }).chooseCheapest(() => true)).toBe(0);
  });
  test("the cheaper of two", () => {
    const e = build([], ["Llanowar Elves", "Wurmcoil Engine", "Sol Ring", "Forest"]);
    // Wurmcoil Engine is no accelerant; between Llanowar Elves (1) and Sol Ring (1) the first of the hand wins.
    expect(policy(e, ["Wurmcoil Engine", "Llanowar Elves", "Sol Ring"], []).chooseAccelerant(() => true)).toBe(1);
  });
  test("accelerants of different mana value: the cheaper whatever the hand order", () => {
    const e = build([], ["Sol Ring", "Wall of Roots", "Llanowar Elves", "Forest"]);
    e.fx.set(e.at("Wall of Roots"), { ...e.fx.get(e.at("Wall of Roots"))!, accel: { name: "Wall of Roots", manaValue: 2, kind: "dork" } });
    expect(policy(e, ["Wall of Roots", "Sol Ring"], []).chooseAccelerant(() => true)).toBe(1);
    expect(policy(e, ["Sol Ring", "Wall of Roots"], []).chooseAccelerant(() => true)).toBe(0);
    expect(policy(e, ["Wall of Roots", "Sol Ring"], []).chooseAccelerant((mv) => mv >= 2)).toBe(0);
  });
  test("a policy-stream tie: equal mana value is a draw from the stream", () => {
    expect(policy(d, ["Sol Ring", "Llanowar Elves"], [], { runStream: false, rands: [0.9] }).chooseAccelerant(() => true)).toBe(1);
    expect(policy(d, ["Sol Ring", "Llanowar Elves"], [], { runStream: false, rands: [0.1] }).chooseAccelerant(() => true)).toBe(0);
  });
  test("nothing affordable, or no accelerant in hand, is none", () => {
    expect(policy(d, ["Sol Ring"], []).chooseAccelerant(() => false)).toBe(-1);
    expect(policy(d, ["Serra Angel", "Swords to Plowshares"], []).chooseAccelerant(() => true)).toBe(-1);
  });
  test("a held card is never chosen, whatever it is", () => {
    const e = build([], LIBRARY);
    const sol = e.at("Sol Ring");
    e.fx.set(sol, { ...e.fx.get(sol)!, held: "answer" });
    expect(policy(e, ["Sol Ring"], []).chooseAccelerant(() => true)).toBe(-1);
    expect(policy(e, ["Sol Ring", "Llanowar Elves"], []).chooseAccelerant(() => true)).toBe(1);
  });
  test("the draw or tutor of the hand: a tutor is one, and held it is not", () => {
    expect(policy(d, ["Serra Angel", "Demonic Tutor"], []).chooseDrawOrTutor(() => true)).toBe(1);
    expect(policy(d, ["Serra Angel", "Demonic Tutor"], []).chooseDrawOrTutor(() => false)).toBe(-1);
    const e = build();
    const t = e.at("Demonic Tutor");
    e.fx.set(t, { ...e.fx.get(t)!, held: "answer" });
    expect(policy(e, ["Demonic Tutor"], []).chooseDrawOrTutor(() => true)).toBe(-1);
  });
});

describe("a tutor finds what the hand needs (owner 2026-10-07), through the policy", () => {
  const d = build(["Atraxa, Praetors' Voice"]);
  // A tutor's pool is the clause engine's now (`searchPools`); the choice is asked of a pool made here: every other card of the deck.
  const finds: ReadonlySet<Slot> = new Set(d.slots.filter((x) => x.name !== "Demonic Tutor"));
  const LIB = ["Serra Angel", "Forest", "Wurmcoil Engine", "Sol Ring", "Llanowar Elves", "Glistener Elf", "Lightning Bolt", "Island"];
  const found = (hand: string[], production: number, lib = LIB): string | undefined => policy(d, hand, lib).tutored(finds, () => production)?.name;
  test("a land when the hand holds none", () => {
    expect(found(["Serra Angel"], 9)).toBe("Forest");
  });
  test("an accelerant while the board makes less than the commander costs (Atraxa, 4): the cheapest, the first of equals", () => {
    expect(found(["Forest"], 2)).toBe("Sol Ring");
    expect(found(["Forest"], 2, ["Serra Angel", "Llanowar Elves", "Sol Ring"])).toBe("Llanowar Elves");
  });
  test("else the biggest creature the next turn can cast (CR 208.1: power), infect or not", () => {
    // production 4 -> next turn 5: Wurmcoil Engine (6) is out of reach, Serra Angel (power 4) beats Glistener Elf (1) and Llanowar Elves (1)
    expect(found(["Forest"], 4)).toBe("Serra Angel");
    expect(found(["Forest"], 5)).toBe("Wurmcoil Engine");
    expect(found(["Forest"], 4, ["Glistener Elf", "Llanowar Elves", "Lightning Bolt"])).toBe("Glistener Elf");
  });
  test("else the cheapest card it may find, else any", () => {
    expect(found(["Forest"], 9, ["Sol Ring", "Lightning Bolt", "Island"])).toBe("Sol Ring");
    expect(found(["Forest"], 9, ["Island"])).toBe("Island");
  });
  test("a creature with no power to attack with is never the target by power: a 0-power wall and a star creature give way to the cheapest card", () => {
    const e = build([], ["Demonic Tutor", "Wall of Roots", "Tarmogoyf", "Sol Ring", "Forest"]);
    const t: ReadonlySet<Slot> = new Set(e.slots.filter((x) => x.name !== "Demonic Tutor"));
    expect(policy(e, ["Forest"], ["Wall of Roots", "Tarmogoyf", "Sol Ring"]).tutored(t, () => 9)?.name).toBe("Sol Ring");
  });
  test("nothing it may find is none", () => {
    expect(found(["Forest"], 9, ["Atraxa, Praetors' Voice"])).toBeUndefined();
  });
  test("with no commander the hand's dearest nonland is what the board must reach", () => {
    const e = build([]);
    const t: ReadonlySet<Slot> = new Set(e.slots.filter((x) => x.name !== "Demonic Tutor"));
    const p = (hand: string[], production: number): string | undefined => policy(e, hand, ["Serra Angel", "Sol Ring"]).tutored(t, () => production)?.name;
    expect(p(["Forest", "Wurmcoil Engine"], 2)).toBe("Sol Ring");
    expect(p(["Forest", "Wurmcoil Engine"], 6)).toBe("Serra Angel");
  });
});

describe("the discard and the plain choice's ranks are the policy's", () => {
  const d = build();
  test("what a trigger trades for a draw: a land while another stays in the hand, else the costliest spare nonland, and never the last land", () => {
    const p = policy(d, [], []), pick = (spare: string[], lands: number): string | undefined => spare[p.tradeIndex(spare.map((n) => d.at(n)), lands)];
    expect(pick(["Wurmcoil Engine", "Forest", "Sol Ring"], 2)).toBe("Forest");
    expect(pick(["Forest", "Sol Ring", "Wurmcoil Engine", "Serra Angel"], 1)).toBe("Wurmcoil Engine");
    expect(pick(["Forest"], 1)).toBeUndefined();
    expect(pick(["Serra Angel", "Wurmcoil Engine"], 0)).toBe("Wurmcoil Engine");
    // Two lands in the hand and none of them spare (one may still be played).
    expect(pick(["Sol Ring", "Serra Angel"], 2)).toBe("Serra Angel");
    expect(pick([], 2)).toBeUndefined();
  });
  test("a land when the hand holds five or more, else the costliest nonland (CR 514.1, 103.5)", () => {
    const p = policy(d, [], []);
    expect(p.discardIndex(["Forest", "Island", "Forest", "Island", "Forest", "Serra Angel"].map((n) => d.at(n)))).toBe(0);
    expect(p.discardIndex(["Forest", "Serra Angel", "Wurmcoil Engine", "Sol Ring"].map((n) => d.at(n)))).toBe(2);
  });
  test("under a per-game stream an exact tie is broken by a rank drawn once a card, in hand order, and kept for the game", () => {
    const a = d.at("Serra Angel"), b = { ...a }, c = d.at("Sol Ring");
    const p = policy(d, [], [], { runStream: false, rands: [0.9, 0.1, 0.5, 0.5] });
    // two equal costliest nonlands: `a` draws 0.9, `b` draws 0.1, the lower rank leaves
    expect(p.discardIndex([a, b, c])).toBe(1);
    // the ranks are kept: asked again, no number is drawn (the next ones, 0.5, would put `a` ahead of a fresh card)
    expect(p.discardIndex([a, b, c])).toBe(1);
    p.newGame();
    // a new game forgets them: `a` draws 0.5 and `b` 0.5, equal, so the first stays
    expect(p.discardIndex([a, b, c])).toBe(0);
  });
  test("the same ranks break a trade's ties, of two lands and of two costliest nonlands", () => {
    const land = d.at("Forest"), other = { ...land }, a = d.at("Serra Angel"), b = { ...a }, p = policy(d, [], [], { runStream: false, rands: [0.9, 0.1, 0.8, 0.2] });
    expect(p.tradeIndex([land, a, other], 2)).toBe(2);
    expect(p.tradeIndex([a, b, land], 1)).toBe(1);
    expect(p.discardIndex([a, b])).toBe(1);
  });
  test("the plain choice's ranks: none on the one-stream scheme or with nothing to break, else a permutation from the stream", () => {
    expect(policy(d, [], []).plainRank(3, 0, 3)).toBeUndefined();
    expect(policy(d, [], [], { runStream: false }).plainRank(0, 2, 3)).toBeUndefined();
    expect(policy(d, [], [], { runStream: false }).plainRank(1, 0, 3)).toBeUndefined();
    const r = policy(d, [], [], { runStream: false }).plainRank(2, 0, 3)!;
    expect([r(0), r(1), r(2)]).toEqual([0, 1, 2]);
  });
  test("the plain spells cast are the choice of plain-choice.ts: the most mana value the ledger pays", () => {
    const p = policy(d, [], []);
    const pick = p.choosePlainSpells([{ i: 0, mv: 4, helps: false }, { i: 1, mv: 6, helps: false }, { i: 2, mv: 2, helps: false }], [], 6, (_r, sp) => sp.reduce((n, i) => n + [4, 6, 2][i]!, 0) <= 6, undefined);
    expect(pick.total).toBe(6);
    expect(pick.spells).toEqual([0, 2]);
  });
});

describe("a card that waits for its additional cost (`SlotFx.extra` null) is no card the pilot can cast", () => {
  const d = build([], ["Sol Ring", "Glistener Elf", "Serra Angel", "Wurmcoil Engine", "Demonic Tutor", "Lightning Bolt", "Forest"]);
  const waits = (n: string): void => { d.fx.set(d.at(n), { ...PLAIN_FX, plain: false, extra: null }); };
  waits("Wurmcoil Engine"); waits("Lightning Bolt");
  const find = (hand: string[], library: string[], makes: number): string | undefined => policy(d, hand, library).tutored(new Set(library.map((n) => d.at(n))), () => makes)?.name;
  test("a tutor passes it over, as the biggest creature and as the cheapest card", () => {
    expect(find(["Forest"], ["Wurmcoil Engine", "Serra Angel"], 9)).toBe("Serra Angel");
    expect(find(["Forest"], ["Lightning Bolt", "Demonic Tutor"], 0)).toBe("Demonic Tutor");
  });
  test("with nothing else to find it is found, by the same rule as any card", () => {
    expect(find(["Forest"], ["Lightning Bolt", "Wurmcoil Engine"], 9)).toBe("Wurmcoil Engine");
  });
  test("one in the hand is not the dearest spell the tutor finds mana for", () => {
    expect(find(["Forest", "Wurmcoil Engine"], ["Sol Ring", "Glistener Elf"], 1)).toBe("Glistener Elf");
    expect(find(["Forest", "Serra Angel"], ["Sol Ring", "Glistener Elf"], 1)).toBe("Sol Ring");
  });
  test("nor is a commander that waits the spell it finds mana for", () => {
    const e = build(["Atraxa, Praetors' Voice"], ["Sol Ring", "Glistener Elf", "Forest"]);
    const found = (): string | undefined => policy(e, ["Forest"], ["Sol Ring", "Glistener Elf"]).tutored(new Set([e.at("Sol Ring"), e.at("Glistener Elf")]), () => 1)?.name;
    expect(found()).toBe("Sol Ring");
    e.fx.set(e.cmd[0]!, { ...PLAIN_FX, plain: false, extra: null });
    expect(found()).toBe("Glistener Elf");
  });
});
