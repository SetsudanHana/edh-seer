import { describe, expect, test } from "vitest";
import { deriveAsCorpus } from "../derive-worker.js";
import type { ClauseRecord } from "../canonicalize.js";
import type { Step, Unit } from "../schema.js";
import { libraryPilesOf } from "./library-piles.js";
import fixtures from "./library-piles.fixtures.json" with { type: "json" };

/** `Unit.counted` of cards of our library that are parted into piles (#1993). The cards are the corpus's own: printed text and stored clause record, dumped from Mongo 2027-01-01. */
type Fx = { source: Record<string, unknown> & { oracleText: string }; canonical: ClauseRecord[]; segmentHash?: string };
const F = fixtures as unknown as Record<string, Fx>;
const units = (name: string): Unit[] => { const f = F[name]!; return deriveAsCorpus({ doc: { oracleId: name, name, canonical: f.canonical, segmentHash: f.segmentHash } as never, source: f.source, isToken: false }).tags.units!; };
const piles = (l: Omit<NonNullable<Step["look"]>, "takes">): Step => ({ op: "put", from: "library", to: "hand", look: { ...l, takes: [] } });

describe("two piles of our library", () => {
  test.each<[string, number, Step[]]>([
    ["Fact or Fiction", 1, [piles({ n: 5, how: "reveal", split: "theirs", rest: "graveyard" })]],
    ["Sphinx of Uthuun", 2, [piles({ n: 5, how: "reveal", split: "theirs", rest: "graveyard" })]],
    ["Jace, Architect of Thought", 2, [piles({ n: 3, how: "reveal", split: "theirs", rest: "bottom" })]],
    ["Steam Augury", 1, [piles({ n: 5, how: "reveal", split: "ours", rest: "graveyard" })]],
    ["Hostile Negotiations", 1, [piles({ n: 6, how: "exile", split: "blind", rest: "graveyard" }), { op: "lose-life", amount: { fixed: 3 } }]],
  ])("%s #%i", (name, clause, steps) => {
    const u = units(name).find((x) => x.clause === clause)!;
    expect(u.counted?.steps).toEqual(steps);
    // Beside the reasons the clause had: a reader that does not ask for this refuses it as before.
    expect(u.read.complete).toBe(false);
  });
});

test("Keen Duelist: our top card into the hand, which is no draw (CR 121.5), and a loss by the opponent's card", () => {
  expect(units("Keen Duelist").find((x) => x.clause === 1)!.counted).toEqual({ steps: [{ op: "lose-life", amount: { count: "opponent-top" } }, { op: "put", from: "library", to: "hand", look: { n: 1, how: "reveal", takes: [{ n: 1 }], rest: "top" } }] });
});

describe("what is not read", () => {
  // A card cast out of a pile; creatures; permanents; cards of graveyards; a pile put back face down; a pile exiled; something more after it. Each player by the value of their own card; a card that is named first; two target players.
  test.each(["Abstract Performance", "Make an Example", "Whims of the Fates", "Boneyard Parley", "Jeskai Infiltrator", "Phyrexian Portal", "Intrude on the Mind", "Duskmantle Seer", "Conundrum Sphinx", "Parker Luck"])("%s", (name) => { expect(units(name).filter((u) => u.counted !== undefined)).toEqual([]); });
  const FOF = F["Fact or Fiction"]!.source.oracleText, HOSTILE = F["Hostile Negotiations"]!.source.oracleText, AUGURY = F["Steam Augury"]!.source.oracleText;
  const DUEL = F["Keen Duelist"]!.source.oracleText;
  test.each([DUEL.replace("the other player", "you"), DUEL.replace("into your hand", "into your graveyard"), DUEL.replace("You each lose life", "You lose life"), DUEL.replace("target opponent", "target player"), `${DUEL} Discard a card.`])("%s", (text) => { expect(libraryPilesOf(DUEL, "triggered")).toBeDefined(); expect(libraryPilesOf(text, "triggered")).toBeUndefined(); });
  test.each([
    FOF.replace("your library", "target player's library"), FOF.replace("two piles", "three piles"), FOF.replace("into your graveyard", "into exile"), FOF.replace("into your graveyard.", "into your library."), FOF.replace("into your hand", "onto the battlefield"),
    FOF.replace("An opponent", "Each opponent"), FOF.replace("five", "X"), AUGURY.replace("that pile into your hand", "a card from the chosen pile into your hand"),
    `${FOF} Each opponent draws a card.`, HOSTILE.replace("exile the top three", "exile the top four"), HOSTILE.replace("You lose 3 life", "Discard a card"),
  ])("%s", (text) => { expect(libraryPilesOf(text, "spell")).toBeUndefined(); });
});
