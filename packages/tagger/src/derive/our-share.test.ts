import { describe, expect, test } from "vitest";
import { deriveAsCorpus } from "../derive-worker.js";
import type { ClauseRecord } from "../canonicalize.js";
import type { CountName, Step, Unit } from "../schema.js";
import { ourShareOf } from "./our-share.js";
import fixtures from "./our-share.fixtures.json" with { type: "json" };

/** `Unit.counted` (#1993, "who draws"): a clause that names each player or target player, read for our seat. The cards are the corpus's own: printed text and stored clause record, dumped from Mongo 2026-12-25. */
type Fx = { source: Record<string, unknown> & { oracleText: string }; canonical: ClauseRecord[]; segmentHash?: string };
const F = fixtures as unknown as Record<string, Fx>;
const units = (name: string, f: Fx = F[name]!): Unit[] => deriveAsCorpus({ doc: { oracleId: name, name, canonical: f.canonical, segmentHash: f.segmentHash } as never, source: f.source, isToken: false }).tags.units!;
const draw = (fixed: number): Step => ({ op: "draw", amount: { fixed } }), discard = (fixed: number): Step => ({ op: "discard", amount: { fixed } });
const lose = (fixed: number): Step => ({ op: "lose-life", amount: { fixed } }), gain = (fixed: number): Step => ({ op: "gain-life", amount: { fixed } });

describe("our share of a real card's clause", () => {
  test.each<[string, number, unknown]>([
    ["Deep Analysis", 1, { steps: [draw(2)] }],
    // The drawback is in the same clause and always comes with the cards.
    ["Sign in Blood", 1, { steps: [draw(2), lose(2)] }],
    ["Stormfist Crusader", 2, { steps: [draw(1), lose(1)] }],
    ["Kiss of the Amesha", 1, { steps: [gain(7), draw(2)] }],
    ["Heroes' Reunion", 1, { steps: [gain(7)] }],
    ["Caustic Hound", 1, { steps: [lose(4)] }],
    ["Faerie Mastermind", 4, { steps: [draw(1)] }],
    // Stored twice over: the steps are the printed words', not the records'.
    ["Geier Reach Sanitarium", 2, { steps: [draw(1), discard(1)] }],
    ["Burning Inquiry", 1, { steps: [draw(3), { op: "discard", random: true, amount: { fixed: 3 } }] }],
    // Stored draw first, printed life first.
    ["Happily Ever After", 1, { steps: [gain(5), draw(1)] }],
    ["Bonder's Ornament", 2, { steps: [draw(1)] }],
    ["Kwain, Itinerant Meddler", 1, { steps: [{ ...draw(1), may: true }, { ...gain(1), may: true }] }],
    ["The Second Doctor", 2, { steps: [{ ...draw(1), may: true }] }],
    ["Stonespeaker Crystal", 2, { steps: [draw(1)] }],
    // A step of each player's is ours on our turn.
    ["Howling Mine", 1, { steps: [draw(1)], header: { events: ["draw-step"], if: { kind: "untapped", text: "this artifact is untapped" } } }],
    ["Fevered Visions", 1, { steps: [draw(1)], header: { events: ["end-step"] } }],
    ["Necrogen Mists", 1, { steps: [discard(1)], header: { events: ["upkeep"] } }],
  ])("%s #%i", (name, clause, want) => {
    const u = units(name).find((x) => x.clause === clause)!;
    expect(u.counted).toEqual(want);
    // The old reasons stay: a reader that does not ask refuses the unit as before.
    expect(u.read).toMatchObject({ complete: false, unread: expect.arrayContaining(["who: another player performs"]) });
    expect(u.header).toBeUndefined();
  });
});

/** A number of cards the game is asked for, by name. */
const counted = (op: Step["op"], count: CountName, plus?: number): Step => ({ op, amount: { count, ...(plus === undefined ? {} : { plus }) } });
describe("a counted number of cards", () => {
  test.each<[string, number, Step[]]>([
    // One card each: as many as there are opponents.
    ["Syphon Mind", 1, [counted("draw", "opponents")]],
    ["Cut a Deal", 1, [counted("draw", "opponents")]],
    ["Inspired Sphinx", 2, [counted("draw", "opponents")]],
    ["Castle Locthwain", 3, [draw(1), counted("lose-life", "hand")]],
    ["Vislor Turlough", 2, [draw(1), counted("lose-life", "hand")]],
    ["Ancient Excavation", 1, [counted("draw", "hand"), counted("discard", "drawn")]],
    // Our hand alone is thrown away.
    ["Decaying Time Loop", 1, [counted("discard", "hand"), counted("draw", "discarded")]],
    ["Drastic Revelation", 1, [counted("discard", "hand"), draw(7), { op: "discard", random: true, amount: { fixed: 3 } }]],
  ])("%s #%i", (name, clause, steps) => {
    const u = units(name).find((x) => x.clause === clause)!;
    expect(u.counted).toEqual({ steps });
    expect(u.read.complete).toBe(false);
    expect(u.read.unread).toContain("later: counted amount");
  });
  test.each<[string, number, Step[]]>([
    ["Windfall", 1, [counted("discard", "hand"), counted("draw", "most-discarded")]],
    ["Magus of the Wheel", 1, [counted("discard", "hand"), draw(7)]],
    ["Dark Deal", 1, [counted("discard", "hand"), counted("draw", "discarded", -1)]],
    // What it does to the opponents who took the offer is not ours.
    ["Snort", 1, [{ ...counted("discard", "hand"), may: true }, { ...draw(5), may: true }]],
  ])("%s #%i: every player throws their hand away", (name, clause, steps) => {
    const u = units(name).find((x) => x.clause === clause)!;
    expect(u.counted).toEqual({ steps, each: true });
    expect(u.read.unread).toEqual(expect.arrayContaining(["who: another player performs", "later: counted amount"]));
  });
  test.each([["Refurbished Familiar", 3], ["Voice of Many", 1], ["Celes, Rune Knight", 1], ["Forgotten Creation", 2], ["Golden Ratio", 1], ["Thought Sponge", 3], ["Curie, Emergent Intelligence", 1]])("%s #%i counts what is on no list, and says what it said", (name, clause) => {
    const u = units(name).find((x) => x.clause === clause)!;
    expect(u.counted).toBeUndefined();
    expect(u.read.unread).toContain("later: counted amount");
  });
  const read = (text: string, kind: "spell" | "triggered" = "spell"): unknown => ourShareOf(text, kind, ["Some Card"])?.steps;
  test.each([
    // What the others did is not what is counted, is done twice, or is not counted at all.
    "Each opponent draws a card, then you draw a card for each card discarded this way.", "Each other player discards a card. You draw a card for each opponent who drew a card this way.", "Each other player discards two cards. You draw a card for each card discarded this way.",
    "Each opponent discards a card and you draw a card.", "Each opponent draws a card.", "You draw a card for each card discarded this way.", "Each opponent discards a card. Each opponent draws a card, then you draw a card for each card drawn this way.",
    // We are among those who discard, or somebody else draws.
    "Each player discards a card. You draw a card for each card discarded this way.", "Each player draws a card for each opponent you have.", "Target player draws cards equal to the number of opponents you have.",
    // Another number.
    "Draw a card for each opponent who controls a creature.", "Draw two cards for each opponent you have.", "Draw cards equal to the number of opponents you have plus one.", "You may draw a card for each opponent you have.", "Draw a card for each opponent you have, then you lose life equal to the number of creatures you control.",
  ])("not read: %s", (text) => expect(read(text)).toBeUndefined());
  test.each([
    // Nothing is drawn, or nothing was thrown away before; another player's hand; the choice made as a trigger resolves.
    "Discard your hand.", "Each player discards their hand.", "Draw that many cards.", "Discard a card, then draw that many cards.", "Draw a card, then discard your hand.", "Target player discards their hand, then draws seven cards.",
    "Each player discards their hand, then draws a card for each card in your hand.", "Each player discards your hand, then draws seven cards.", "Discard their hand, then draw seven cards.", "Discard your hand, then draw cards equal to the greatest number of cards a player discarded this way.",
    "Each player may discard their hand, then draws seven cards.", "You may discard your hand and draw five cards.", "Each opponent discards their hand, then draws seven cards.", "Discard your hand, then draw that many cards plus three.",
    "Draw a card, then you lose 2 life for each card in your hand.", "Discard your hand, then draw a card for each creature you control.", "Each player draws a card, then discards a card for each card drawn this turn.",
  ])("not read either: %s", (text) => expect(read(text)).toBeUndefined());
  test("the offer to throw a hand away is a spell's or an activated ability's to make", () => {
    const may = "each player may discard their hand and draw seven cards.";
    expect(ourShareOf(`E${may.slice(1)}`, "activated", [])).toMatchObject({ steps: [{ may: true }, { may: true }], each: true });
    expect(ourShareOf(`When this creature dies, ${may}`, "triggered", [])).toBeUndefined();
    expect(ourShareOf("When this creature dies, each player discards their hand, then draws seven cards.", "triggered", [])).toMatchObject({ each: true });
    expect(ourShareOf("At the beginning of each player's upkeep, that player discards their hand, then draws that many cards.", "triggered", [])).toBeUndefined();
  });
  test("a fixed number beside it is read too", () => {
    expect(read("Draw a card for each opponent you have, then you lose 2 life.")).toEqual([counted("draw", "opponents"), lose(2)]);
    expect(read("At the beginning of each player's upkeep, draw a card for each opponent you have.", "triggered")).toBeUndefined();
  });
});

describe("a number read off our board", () => {
  test.each<[string, number, unknown]>([
    ["Rishkar's Expertise", 1, { steps: [counted("draw", "greatest-power")] }],
    // The mode that draws is the one chosen (owner 2026-12-25), and it is the unit's reading.
    ["Return of the Wildspeaker", 1, { steps: [counted("draw", "greatest-power-nonhuman")], mode: 0 }],
    ["One with the Machine", 1, { steps: [counted("draw", "greatest-mana-value-artifact")] }],
    ["Rush of Knowledge", 1, { steps: [counted("draw", "greatest-mana-value")] }],
    ["Traverse Eternity", 1, { steps: [counted("draw", "greatest-mana-value-historic")] }],
    ["Soul's Majesty", 1, { steps: [counted("draw", "target-power")] }],
    ["Flow of Knowledge", 1, { steps: [counted("draw", "islands"), discard(2)] }],
    ["Champion of Wits", 1, { steps: [{ ...counted("draw", "own-power"), may: true }, { ...discard(2), may: true }] }],
    ["Prime Speaker Zegana", 2, { steps: [counted("draw", "own-power")], header: { events: ["enters"], self: true } }],
    // "Where X is ...": the same phrases.
    ["Ugin's Insight", 1, { steps: [counted("scry", "greatest-mana-value"), draw(3)] }],
    ["Stinging Study", 1, { steps: [counted("draw", "commander-mana-value"), counted("lose-life", "commander-mana-value")] }],
    ["Lifestream's Blessing", 1, { steps: [counted("draw", "greatest-power")] }],
    ["Imposing Grandeur", 1, { steps: [{ ...counted("discard", "hand"), may: true }, { ...counted("draw", "commander-mana-value"), may: true }], each: true }],
  ])("%s #%i", (name, clause, want) => {
    const u = units(name).find((x) => x.clause === clause)!;
    expect(u.counted).toEqual(want);
    expect(u.read.unread).toContain("later: counted amount");
  });
  test("a choice of modes the header does not say plainly is not read (Will of the Temur)", () => expect(units("Will of the Temur").filter((u) => u.counted !== undefined)).toEqual([]));
  const read = (text: string, kind: "spell" | "triggered" = "spell"): unknown => ourShareOf(text, kind, ["Some Card"])?.steps;
  test.each([
    "Draw cards equal to the greatest power among creatures you control plus one.", "Draw cards equal to the greatest power among Elves you control.", "Draw cards equal to the greatest power among creatures.", "Draw cards equal to the greatest toughness among creatures you control.",
    "Draw cards equal to the power of target creature.", "Draw cards equal to its power.", "Draw a card for each land you control.", "Draw a card for each creature you control.", "Draw cards equal to the greatest mana value among creatures you control.",
    "Target player draws cards equal to the greatest power among creatures you control.", "Each player draws cards equal to the greatest power among creatures you control.", "Each player draws a card for each Island you control.",
    "You draw X cards and you lose X life.", "Draw X cards, where X is the number of creatures you control.", "Draw two cards. If this spell was cast from exile, draw three cards instead.", "Draw twice X cards, where X is the greatest power among creatures you control.",
    "Scry X, where X is the greatest mana value among permanents you control.", "You lose X life, where X is the greatest power among creatures you control.",
  ])("not read: %s", (text) => expect(read(text)).toBeUndefined());
  test("its own power is read as the creature enters and at no other time, and what is offered is its own", () => {
    expect(read("When this creature enters, draw cards equal to its power.", "triggered")).toEqual([counted("draw", "own-power")]);
    expect(read("When Some Card enters, draw cards equal to its power.", "triggered")).toEqual([counted("draw", "own-power")]);
    for (const t of ["When this creature dies, draw cards equal to its power.", "Whenever a creature you control enters, draw cards equal to its power.", "Whenever this creature enters or attacks, draw cards equal to its power.", "When this creature enters, you may draw cards equal to its power. If you don't, discard two cards.", "When this creature enters, draw cards equal to its power. If you do, discard two cards.", "When this creature enters, you may draw two cards. If you do, discard two cards."]) expect(read(t, "triggered"), t).toBeUndefined();
  });
});

describe("the X of the spell's own cost", () => {
  const x = (op: string) => ({ op, amount: { x: true } });
  test.each<[string, number, unknown]>([
    // The card goes back into the library: a step of its own, never left out.
    ["Blue Sun's Zenith", 1, { steps: [x("draw"), { op: "shuffle", object: "self", to: "library" }] }],
    ["Stroke of Genius", 1, { steps: [x("draw")] }],
    ["Damnable Pact", 1, { steps: [x("draw"), x("lose-life")] }],
    ["Skyscribing", 1, { steps: [x("draw")] }],
    ["Prosperity", 1, { steps: [x("draw")] }],
    ["Dirgur Focusmage // Braingeyser", 3, { steps: [x("draw")] }],
  ])("%s #%i", (name, clause, want) => {
    const u = units(name).find((y) => y.clause === clause)!;
    expect(u.counted).toEqual(want);
    expect(u.read.unread).toEqual(["who: another player performs"]);
  });
  // X said by the text, a second effect, damage beside it, and an ability, whose X is its own.
  test.each(["Expansion // Explosion", "Commander's Insight", "Channeled Force", "Monumental Corruption", "Here Comes a New Hero!", "Nin, the Pain Artist"])("%s stays unread", (name) => expect(units(name).filter((u) => u.counted !== undefined)).toEqual([]));
  test.each<[string, "spell" | "activated" | "triggered"]>([
    ["Target player draws X cards.", "activated"], ["When this creature enters, target player draws X cards.", "triggered"], ["Target player draws half X cards.", "spell"], ["Target player draws twice X cards.", "spell"], ["Target player draws X cards minus one.", "spell"],
    ["Target player draws X cards, where X is the number of Islands you control.", "spell"], ["Target player loses X life.", "spell"], ["Target player discards X cards.", "spell"], ["Target player draws X cards. Shuffle Another Card into its owner's library.", "spell"], ["Shuffle Some Card into its owner's library.", "spell"],
    ["Target player draws X cards. If X is 5 or more, you gain 5 life.", "spell"],
  ])("not read: %s (%s)", (text, kind) => expect(ourShareOf(text, kind, ["Some Card"])).toBeUndefined());
});

describe("what stays unread, in the words it had", () => {
  test.each([
    // Somebody else draws, alone or with us.
    "Infernal Offering", "Bad Deal",
    // "Each other player's draw step"; "you draw" at each player's upkeep is four times a round, not one.
    "Well of Ideas", "Asylum Visitor",
    // Aimed at an opponent: no card, or fewer than it takes.
    "Mind Rot", "Wistful Thinking",
    // Words this reader has no step for.
    "Caress of Phyrexia", "Atrocious Experiment", "Compulsive Research", "Academy Loremaster",
    // The header (exploit) is read by no reader; the cost (counters named in full) is, and is the engine's to refuse.
    "Fell Stinger",
  ])("%s", (name) => {
    const us = units(name);
    expect(us.filter((u) => u.counted !== undefined)).toEqual([]);
    expect(us.every((u) => u.read.complete)).toBe(false);
  });
  test("a cost keeps its place beside the reading", () => {
    const u = units("Etched Oracle").find((x) => x.counted !== undefined)!;
    expect(u.cost?.removeCounter).toBeDefined();
    expect(u.counted).toEqual({ steps: [draw(3)] });
  });
});

describe("the closed list of phrases", () => {
  const read = (text: string, kind: "spell" | "triggered" = "spell"): unknown => ourShareOf(text, kind, ["Some Card"])?.steps;
  test.each([
    "Each opponent draws a card.", "Target opponent draws two cards.", "Each other player draws a card.", "Another target player draws a card.", "An opponent draws a card.",
    "Target player draws two cards. Another target player draws a card.", "Target player draws a card. Target player loses 1 life.",
    "Target player loses 2 life.", "Target player loses 2 life and you gain 2 life.", "Target player discards a card. You draw a card.",
    "Target player draws cards equal to the number of Islands you control.", "Each player draws a card for each creature they control.", "Each player draws seven cards, then discards their hand.",
    "Each player may discard a card.", "Each player may draw two cards, then discards a card.", "Target player may draw a card.", "Each player who controls a creature draws a card.",
    "That player draws a card.", "Draw two cards.", "You draw two cards and lose 2 life.", "Each player draws a card. Destroy target creature.",
  ])("not ours: %s", (text) => expect(read(text)).toBeUndefined());
  test.each([
    "At the beginning of each player's upkeep, each player loses 1 life.", "At the beginning of each player's upkeep, you draw a card.", "At the beginning of each player's upkeep, target player draws a card.",
    "At the beginning of each opponent's draw step, that player draws a card.", "At the beginning of each player's end step, that player draws a card. If the player is your opponent, you gain 1 life.",
    "At the beginning of each player's draw step, if this artifact is tapped, that player draws a card.", "Whenever a player casts a spell, that player draws a card.",
  ])("not our step: %s", (text) => expect(read(text, "triggered")).toBeUndefined());
  test("who a part is said of carries over to the next, and a player named again is the same one", () => {
    expect(read("Target player draws two cards. That player loses 2 life.")).toEqual([draw(2), lose(2)]);
    expect(read("Each player draws two cards, discards three cards, then loses 4 life.")).toEqual([draw(2), discard(3), lose(4)]);
    expect(read("Draw two cards. Each player loses 2 life.")).toEqual([draw(2), lose(2)]);
  });
});
