import { describe, expect, test } from "vitest";
import { deriveAsCorpus } from "../derive-worker.js";
import type { ClauseRecord } from "../canonicalize.js";
import type { Unit } from "../schema.js";
import fixtures from "./from-hand.fixtures.json" with { type: "json" };

/** `Unit.counted` of an ability used from the hand (#1993, CR 113.6j): `from: "hand"`. The cards are the corpus's own: printed text and stored clause record, dumped from Mongo 2027-01-02. */
type Fx = { source: Record<string, unknown> & { oracleText: string }; canonical: ClauseRecord[]; segmentHash?: string };
const F = fixtures as unknown as Record<string, Fx>;
const units = (name: string, edit: (text: string) => string = (x) => x): Unit[] => { const f = F[name]!; return deriveAsCorpus({ doc: { oracleId: name, name, canonical: f.canonical, segmentHash: f.segmentHash } as never, source: { ...f.source, oracleText: edit(f.source.oracleText) }, isToken: false }).tags.units!; };
const read = (us: readonly Unit[]): Unit[] => us.filter((u) => u.counted !== undefined);
const LEGENDS = { control: "you", token: null, type: "creature", legendary: true };

describe("an ability whose cost is mana and the card itself", () => {
  test("Takenuma: three milled, then a creature or planeswalker card of the graveyard; one less for each legendary creature", () => {
    const [u] = read(units("Takenuma, Abandoned Mire"));
    expect(u).toMatchObject({ clause: 2, counted: { from: "hand", less: LEGENDS, steps: [{ op: "mill", amount: { fixed: 3 } }, { op: "return", from: "graveyard", to: "hand", back: { of: [{ type: ["creature", "planeswalker"] }], n: 1 } }] } });
    // Beside the reasons the clause had: a reader that does not ask for this refuses it as before.
    expect(u!.read.unread).toContain("zone: functions");
  });
  test("Sokenzan: two Spirits; the haste is left out, and named", () => {
    const [u] = read(units("Sokenzan, Crucible of Defiance"));
    expect(u!.counted).toMatchObject({ from: "hand", less: LEGENDS, beside: ["haste"], steps: [{ op: "create", amount: { fixed: 2 } }] });
    expect(u!.counted!.steps).toHaveLength(1);
  });
  test("Greater Tanuki: a basic land onto the battlefield tapped", () => {
    const [u] = read(units("Greater Tanuki"));
    expect(u!.counted).toMatchObject({ from: "hand", steps: [{ op: "search", amount: { fixed: 1 } }, { op: "put", state: { tapped: true } }, { op: "shuffle" }] });
    expect(u!.counted).not.toHaveProperty("less");
  });
  test.each(["Visionary's Dance", "Waker of Waves"])("%s: one of the top two into the hand, the other into the graveyard", (name) => {
    expect(read(units(name)).map((u) => [u.clause, u.counted])).toEqual([[2, { from: "hand", steps: [{ op: "put", from: "library", to: "hand", look: { n: 2, how: "look", takes: [{ n: 1 }], rest: "graveyard" } }] }]]);
  });
  test("Mnemonic Sphere: a card, which is what cycling is", () => {
    expect(read(units("Mnemonic Sphere")).map((u) => [u.clause, u.counted!.from, u.counted!.steps.map((s) => [s.op, s.amount])])).toEqual([[2, "hand", [["draw", { fixed: 1 }]]]]);
  });
});

describe("what is not read", () => {
  // A target on another permanent or in the graveyard; damage; an {X} in the cost; combat; a Treasure; a token that is more than its size; a land into the hand; a land of the graveyard; something after it; cycling, which has its own reader.
  test.each(["Otawara, Soaring City", "Boseiju, Who Endures", "Eiganjo, Seat of the Empire", "Arashi, the Sky Asunder", "Shigeki, Jukai Visionary", "Rubblehulk", "Magma Opus", "Elemental Masterpiece", "Born to Drive", "Careful Cultivation", "Herd Migration", "Altanak, the Thrice-Called", "Kogla and Yidaro", "Colossal Skyturtle", "Barren Moor", "Hunting Triad", "Action News Crew"])("%s", (name) => { expect(read(units(name)).filter((u) => u.counted!.from === "hand")).toEqual([]); });
  test.each<[string, string, string]>([
    ["Visionary's Dance", "{2}, Discard", "{X}, Discard"], ["Visionary's Dance", "{2}, Discard this card", "{2}, Pay 2 life, Discard this card"], ["Visionary's Dance", "{2}, Discard this card", "{2}, Discard a card"], ["Visionary's Dance", "{2}, Discard this card", "Discard this card"],
    ["Visionary's Dance", "other into your graveyard.", "other into your graveyard. Discard a card."],
    ["Takenuma, Abandoned Mire", "for each legendary creature you control", "for each creature you control"], ["Takenuma, Abandoned Mire", "{1} less", "{1} more"], ["Takenuma, Abandoned Mire", "from your graveyard", "from a graveyard"],
    ["Sokenzan, Crucible of Defiance", "They gain haste until end of turn", "They can't block"], ["Greater Tanuki", "onto the battlefield tapped", "into your hand"],
  ])("%s with \"%s\" as \"%s\"", (name, was, now) => {
    expect(F[name]!.source.oracleText).toContain(was);
    expect(read(units(name, (t) => t.replace(was, now))).filter((u) => u.counted!.from === "hand")).toEqual([]);
  });
});
