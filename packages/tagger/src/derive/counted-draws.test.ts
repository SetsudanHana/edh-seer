import { describe, expect, test } from "vitest";
import { deriveAsCorpus } from "../derive-worker.js";
import type { ClauseRecord } from "../canonicalize.js";
import type { Step, SubjectFilter, Unit } from "../schema.js";
import { commanderMode, countedDrawOf } from "./counted-draws.js";
import fixtures from "./counted-draws.fixtures.json" with { type: "json" };

/** `Unit.counted` of draws whose number is counted or chosen (#1993). The cards are the corpus's own: printed text and stored clause record, dumped from Mongo 2027-01-01. */
type Fx = { source: Record<string, unknown> & { oracleText: string }; canonical: ClauseRecord[]; segmentHash?: string };
const F = fixtures as unknown as Record<string, Fx>;
const units = (name: string): Unit[] => { const f = F[name]!; return deriveAsCorpus({ doc: { oracleId: name, name, canonical: f.canonical, segmentHash: f.segmentHash } as never, source: f.source, isToken: false }).tags.units!; };
const n = (fixed: number): { fixed: number } => ({ fixed }), draw = (k: number): Step => ({ op: "draw", amount: n(k) }), of = (f: Partial<SubjectFilter>): SubjectFilter => ({ control: "you", token: null, ...f }) as SubjectFilter;
const given = (times?: number, plus?: number): Step => ({ op: "draw", amount: { count: "discarded", ...(plus === undefined ? {} : { plus }), ...(times === undefined ? {} : { times }) } });
const both = (count: "colors-spent" | "graveyard-creatures"): Step[] => [{ op: "draw", amount: { count } }, { op: "lose-life", amount: { count } }];

describe("the draws read from the printed words", () => {
  test.each<[string, number, Step[]]>([
    ["Frantic Search", 1, [draw(2), { op: "discard", amount: n(2) }, { op: "untap", upTo: true, amount: n(3), object: of({ type: "land" }) }]],
    ["Thirst for Knowledge", 1, [draw(3), { op: "discard", amount: n(2), instead: [of({ type: "artifact" })] }]],
    ["Compulsive Research", 1, [draw(3), { op: "discard", amount: n(2), instead: [of({ type: "land" })] }]],
    ["Painful Truths", 1, both("colors-spent")],
    ["Valakut Awakening // Valakut Stoneforge", 1, [{ op: "put", from: "hand", to: "library", position: "bottom", upTo: true, amount: { count: "hand" } }, given(undefined, 1)]],
    ["Daretti, Scrap Savant", 1, [{ op: "discard", upTo: true, amount: n(2) }, given()]],
    ["Brass's Tunnel-Grinder // Tecutlan, the Searing Rift", 1, [{ op: "discard", upTo: true, amount: { count: "hand" } }, given(undefined, 1)]],
    ["Witch's Mark", 1, [{ op: "discard", upTo: true, amount: n(1) }, given(2)]],
    ["Riddlesmith", 1, [draw(1), { op: "discard", amount: n(1) }]],
    ["Sandstone Oracle", 2, [{ op: "draw", amount: { count: "hand-behind" } }]],
    ["Corpse Augur", 1, both("graveyard-creatures")],
    ["Grim Flowering", 1, [{ op: "draw", amount: { count: "graveyard-creatures" } }]],
    ["Recurring Insight", 1, [{ op: "draw", amount: { count: "opponent-hand" } }]],
    ["Will of the Temur", 1, [{ op: "draw", amount: { count: "greatest-mana-value" } }]],
    ["Drown in Dreams", 1, [{ op: "draw", amount: { x: true } }]],
    ["Will of the Jeskai", 1, [{ op: "discard", amount: { count: "hand" }, may: true }, { ...draw(5), may: true }]],
    ["Finale of Revelation", 1, [{ op: "draw", amount: { x: true } }]],
  ])("%s #%i", (name, clause, steps) => {
    const u = units(name).find((x) => x.clause === clause)!;
    expect(u.counted?.steps).toEqual(steps);
    // Beside the reasons the clause had: a reader that does not ask for this refuses it as before.
    expect(u.read.complete).toBe(false);
  });
  test("the place of the mode that draws, and what nobody plays is named", () => {
    expect(["Will of the Temur", "Drown in Dreams", "Will of the Jeskai"].map((c) => units(c)[0]!.counted?.mode)).toEqual([1, 0, 0]);
    expect(units("Will of the Jeskai")[0]!.counted?.each).toBe(true);
    expect(units("Finale of Revelation")[0]!.counted?.beside).toEqual(["more for an X of ten"]);
  });
});

describe("what is not read", () => {
  // A draw step it skips; a turn it attacked in; two cards or none; a trigger of a cast, whose number is another's words.
  test.each(["Damia, Sage of Stone", "Chart a Course", "Thrilling Discovery", "Kozilek, the Great Distortion"])("%s", (name) => { expect(units(name).filter((u) => u.counted !== undefined)).toEqual([]); });
  test.each([
    "Draw three cards, then discard a card.", "Draw two cards. Then discard three cards unless you discard a land card.", "Draw three cards. Then discard two cards unless you discard a card that shares a color with it.",
    "Target player draws three cards. Then discard two cards unless you discard a land card.", "Target player draws two cards, then discards two cards. Untap up to three lands.", "Draw two cards, then discard two cards. Untap up to three creatures.",
    "Discard up to two cards, then draw that many cards minus one.", "Discard any number of cards, then draw that many cards. Each opponent does the same.", "Target opponent discards any number of cards, then draws that many cards.",
    "You may discard a card. If you do, draw two cards. Otherwise, you lose 3 life.", "You may discard two cards. If you do, draw three cards.", "You may draw a card. If you don't, discard a card.",
    "Draw a card for each creature card in target opponent's graveyard.", "You draw X cards and lose X life, where X is the number of colors of mana spent to cast this spell. Copy it.",
  ])("%s", (text) => { expect(countedDrawOf(text, "spell")).toBeUndefined(); });
  test("the colours are those of a spell, a discard we may make is none of a trigger", () => {
    expect(countedDrawOf("When this creature enters, you draw X cards and lose X life, where X is the number of colors of mana spent to cast this spell.", "triggered")).toBeUndefined();
    expect(countedDrawOf("At the beginning of your upkeep, you may discard a card. If you do, draw a card.", "triggered")).toBeUndefined();
  });
  test("a mode is taken under the words of the Wills alone, and where one alone draws", () => {
    const head = "Choose one. If you control a commander as you cast this spell, you may choose both instead.", draws = "Target player draws X cards.", mills = "Target player mills twice X cards.";
    expect(commanderMode(head, [draws, mills], [])?.mode).toBe(0);
    for (const [h, modes] of [["Choose one or both.", [draws, mills]], [head, [draws, draws]], [head, [mills, mills]]] as const) expect(commanderMode(h, modes, [])).toBeUndefined();
  });
});
