import { describe, expect, test } from "vitest";
import { deriveAsCorpus } from "../derive-worker.js";
import type { ClauseRecord } from "../canonicalize.js";
import type { ExilePlay, Step, Unit } from "../schema.js";
import { anchorOf, exilePlayOf, willOf } from "./exile-play.js";
import fixtures from "./exile-play.fixtures.json" with { type: "json" };

/** `Unit.counted` of cards of our library exiled to be played (#1993). The cards are the corpus's own: printed text and stored clause record, dumped from Mongo 2027-01-01. */
type Fx = { source: Record<string, unknown> & { oracleText: string }; canonical: ClauseRecord[]; segmentHash?: string };
const F = fixtures as unknown as Record<string, Fx>;
const units = (name: string): Unit[] => { const f = F[name]!; return deriveAsCorpus({ doc: { oracleId: name, name, canonical: f.canonical, segmentHash: f.segmentHash } as never, source: f.source, isToken: false }).tags.units!; };
const ex = (n: number | "x", until: ExilePlay["until"], more: Partial<ExilePlay> = {}): Step => ({ op: "exile", from: "library", amount: n === "x" ? { x: true } : { fixed: n }, exile: { how: "play", until, ...more } });

describe("the top of our library exiled, and we may play it", () => {
  test.each<[string, number, Step[]]>([
    ["Light Up the Stage", 2, [ex(2, "next-turn")]],
    ["Escape to the Wilds", 1, [ex(5, "next-turn")]],
    ["Professional Face-Breaker", 3, [ex(1, "turn")]],
    ["Rassilon, the War President", 1, [{ op: "lose-life", amount: { fixed: 2 } }, ex(1, "exiled")]],
    ["Cait Sith, Fortune Teller", 1, [{ op: "scry", amount: { fixed: 1 } }, ex(1, "turn")]],
    ["Yasmin Khan", 1, [ex(1, "end-step")]],
    ["Commune with Lava", 1, [ex("x", "next-turn")]],
    ["Apex of Power", 1, [ex(7, "turn", { how: "cast" })]],
    ["Expressive Iteration", 1, [{ op: "put", from: "library", to: "hand", look: { n: 3, how: "look", takes: [{ n: 1, to: "exile" }, { n: 1 }], rest: "bottom" }, exile: { how: "play", until: "turn" } }]],
    ["Chandra, Flameshaper", 1, [{ op: "add-mana", amount: { fixed: 3 }, colors: ["R"] }, ex(3, "turn", { choose: 1 })]],
    // What it says of a cast from the graveyard is of a cast we never make.
    ["Ignite the Future", 1, [ex(3, "next-turn")]],
  ])("%s #%i", (name, clause, steps) => {
    const u = units(name).find((x) => x.clause === clause)!;
    expect(u.counted?.steps).toEqual(steps);
    // Beside the reasons the clause had: a reader that does not ask for this refuses it as before.
    expect(u.read.complete).toBe(false);
  });
  test("the one mode of a \"choose one\" that does it, and its place", () => {
    expect(units("Riveteers Charm").map((u) => u.counted)).toEqual([{ mode: 1, steps: [ex(3, "end-step")] }]);
  });
  test("the ability of the word we choose as it enters, and no other", () => {
    expect(units("Outpost Siege").map((u) => u.counted?.steps)).toEqual([undefined, [ex(1, "turn")], undefined]);
  });
  test("both modes of Jeska's Will, in the unit of its header", () => {
    expect(units("Jeska's Will").map((u) => u.counted)).toEqual([{ both: 1, steps: [{ op: "add-mana", amount: { count: "opponent-hand" }, colors: ["R"] }, ex(3, "turn")] }, undefined, undefined]);
  });
});

describe("what is not read", () => {
  // A condition on the permission; a choice made as it dies; a spell cast for nothing; an opponent's library, one and all; no permission at all.
  test.each(["Theater of Horrors", "Atsushi, the Blazing Sky", "Mind's Desire", "Ragavan, Nimble Pilferer", "Stolen Strategy", "Mystic Forge"])("%s", (name) => {
    expect(units(name).filter((u) => u.counted !== undefined)).toEqual([]);
  });
  const TOP = "Exile the top two cards of your library. ";
  test.each([
    "Exile the top two cards of your library.", `${TOP}You may play those cards.`, `${TOP}You may cast one of those cards this turn.`, `${TOP}You may play those cards this turn without paying their mana costs.`,
    `${TOP}You may play those cards this turn, and mana of any type can be spent to cast those spells.`, `${TOP}You may cast an instant or sorcery spell from among them this turn.`, `${TOP}Until end of turn, you may play those cards this turn.`,
    `${TOP}If it's red, you may play it this turn.`, `${TOP}You may play those cards this turn if you attacked.`, `${TOP}You may play those cards this turn. At the beginning of the next end step, put them into your graveyard.`,
    "Exile the top two cards of target opponent's library. You may play those cards this turn.", "Exile the top two cards of each player's library. You may play those cards this turn.", "Exile the top card of your library face down. You may play that card this turn.",
    "Exile the top four cards of your library. Choose two of them. You may play those cards this turn.", "Exile the top X cards of your library, where X is its power. You may play those cards this turn.", `${TOP}You may play those cards this turn. Add {R}{G}.`,
    "Look at the top five cards of your library. Put one of them into your hand, put one of them on the bottom of your library, and exile one of them. You may play the exiled card this turn.",
  ])("%s", (text) => { expect(exilePlayOf(text, "spell")).toBeUndefined(); });
  test("the two modes are those of Jeska's Will alone, and a word is one of those chosen", () => {
    const head = "Choose one. If you control a commander as you cast this spell, you may choose both instead.", mana = "Add {R} for each card in target opponent's hand.", two = `${TOP}You may play them this turn.`;
    expect(willOf(head, [mana, two])).toMatchObject({ first: 1 });
    expect([willOf("Choose one.", [mana, two]), willOf(head, [two, mana]), willOf(head, [mana, "Draw a card."]), willOf(head, ["Create a Treasure token.", two]), willOf(head, [mana])]).toEqual(Array(5).fill(undefined));
    expect(anchorOf("As this enchantment enters, choose Khans or Dragons.", "Khans — At the beginning of your upkeep, scry 1.")).toBe("At the beginning of your upkeep, scry 1.");
    expect([anchorOf("As this enchantment enters, choose Khans or Dragons.", "Mardu — Draw a card."), anchorOf("As this enchantment enters, choose a color.", "Khans — Draw a card."), anchorOf("As this enchantment enters, choose Khans or Dragons.", "Draw a card.")]).toEqual([undefined, undefined, undefined]);
  });
});
