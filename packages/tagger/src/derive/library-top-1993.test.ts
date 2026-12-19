import { describe, expect, test } from "vitest";
import { deriveAsCorpus } from "../derive-worker.js";
import type { ClauseRecord } from "../canonicalize.js";
import type { Unit } from "../schema.js";
import { libraryPosition, topCardsBack } from "./units.js";
import fixtures from "./hand-top-1993.fixtures.json" with { type: "json" };

/** The stored clause records (`cardClauses.canonical`) and the oracle text of the cards, dumped from Mongo 2026-12-19 (DERIVE 628). */
type Fx = { source: Record<string, unknown> & { oracleText: string }; canonical: ClauseRecord[]; segmentHash?: string };
const F = fixtures as unknown as Record<string, Fx>;
const unitsOfCard = (name: string): Unit[] => { const f = F[name]!; return deriveAsCorpus({ doc: { oracleId: name, name, canonical: f.canonical, segmentHash: f.segmentHash } as never, source: f.source, isToken: false }).tags.units!; };

/** E5b-F5 T4a: a tutor that puts its card on top of the library after the shuffle (CR 701.24b, 701.24g), and "look at the top N cards, then put them back in any order" (CR 701.20e; the owner arranges them, CR 401.4). */
describe("a tutor to the top of the library", () => {
  test.each(["Mystical Tutor", "Worldly Tutor"])("%s: the found card goes to the top of the library, read whole", (name) => {
    const u = unitsOfCard(name)[0]!;
    expect(u.steps.find((s) => s.op === "put")).toMatchObject({ to: "library", position: "top" });
    expect(u.read.unread, u.read.unread.join(", ")).toEqual([]);
    expect(u.read.complete).toBe(true);
  });
  test("the words that say it", () => {
    expect(libraryPosition("search your library for a creature card, reveal it, then shuffle and put the card on top")).toBe("top");
    expect(libraryPosition("then shuffle and put that card on top of your library")).toBe("top");
    expect(libraryPosition("put it on top of target player's library")).toBeUndefined();
    expect(libraryPosition("put that card on top of its owner's library")).toBeUndefined();
  });
});

describe("look at the top cards and put them back", () => {
  test("Ponder: the three cards stay on top (from the library, to the library, on top), and the may-shuffle and the draw are read", () => {
    const us = unitsOfCard("Ponder");
    const put = us[0]!.steps.find((s) => s.op === "put")!;
    expect(put).toMatchObject({ from: "library", to: "library", position: "top", amount: { fixed: 3 } });
    expect(us[0]!.steps.find((s) => s.op === "shuffle")).toMatchObject({ may: true });
    for (const u of us) { expect(u.read.unread, u.read.unread.join(", ")).toEqual([]); expect(u.read.complete).toBe(true); }
  });
  test("the words that say it", () => {
    expect(topCardsBack("the top three cards of your library", "Look at the top three cards of your library, then put them back in any order")).toBe(3);
    expect(topCardsBack("the top four cards of your library", "Look at the top four cards of your library, then put them back in any order")).toBe(4);
    expect(topCardsBack("the top three cards of your library", "Look at the top three cards of your library, then put one into your hand")).toBeUndefined();
    expect(topCardsBack("the top X cards of your library", "Look at the top X cards of your library, then put them back in any order")).toBeUndefined();
  });
});
