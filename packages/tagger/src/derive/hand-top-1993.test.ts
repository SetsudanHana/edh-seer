import { describe, expect, test } from "vitest";
import { deriveAsCorpus } from "../derive-worker.js";
import type { ClauseRecord } from "../canonicalize.js";
import type { Unit } from "../schema.js";
import { handCardCount, libraryPosition } from "./units.js";
import fixtures from "./hand-top-1993.fixtures.json" with { type: "json" };

/** The stored clause records (`cardClauses.canonical`) and the oracle text of the cards, dumped from Mongo 2026-12-19 (DERIVE 628). */
type Fx = { source: Record<string, unknown> & { oracleText: string }; canonical: ClauseRecord[]; segmentHash?: string };
const F = fixtures as unknown as Record<string, Fx>;
const unitsOfCard = (name: string): Unit[] => { const f = F[name]!; return deriveAsCorpus({ doc: { oracleId: name, name, canonical: f.canonical, segmentHash: f.segmentHash } as never, source: f.source, isToken: false }).tags.units!; };
const BASE = { typeLine: "Sorcery", keywords: [], colors: ["U"], colorIdentity: ["U"], manaValue: 1, manaCost: "{U}", layout: "normal" };
const unitsOf = (name: string, oracleText: string): Unit[] => deriveAsCorpus({ doc: { oracleId: "x", name, canonical: [], segmentHash: "x" } as never, source: { ...BASE, name, oracleText }, isToken: false }).tags.units!;

/** E5b-F5 T4b: "put N cards from your hand on top of your library" says where in the library (`Step.position`) and how many; "in any order" is the owner's choice of order (CR 401.4). */
describe("cards put from the hand onto the library", () => {
  test.each([
    ["Brainstorm", "top", 2],
    ["Brainsurge", "top", 2],
    ["Dream Cache", "either", 2],
  ])("%s reads whole", (name, position, n) => {
    const u = unitsOfCard(name)[0]!;
    const put = u.steps.find((s) => s.op === "put")!;
    expect(put).toMatchObject({ from: "hand", to: "library", position, amount: { fixed: n } });
    expect(u.read.unread, u.read.unread.join(", ")).toEqual([]);
    expect(u.read.complete).toBe(true);
  });
  test("Riverwise Augur reads whole", () => {
    const u = unitsOfCard("Riverwise Augur")[0]!;
    expect(u.steps.find((s) => s.op === "put")).toMatchObject({ from: "hand", to: "library", position: "top", amount: { fixed: 2 } });
    expect(u.read.complete).toBe(true);
  });
  test("the words that place the cards", () => {
    expect(libraryPosition("then put two cards from your hand on top of your library in any order")).toBe("top");
    expect(libraryPosition("put a card from your hand on the bottom of your library")).toBe("bottom");
    expect(libraryPosition("put two cards from your hand both on top of your library or both on the bottom of your library")).toBe("either");
    expect(libraryPosition("put a card from your hand third from the top of your library")).toBeUndefined();
    expect(libraryPosition("put a card from your hand on top of target player's library")).toBeUndefined();
    expect(handCardCount("two cards from your hand")).toBe(2);
    expect(handCardCount("a card from your hand")).toBe(1);
    expect(handCardCount("X cards from your hand")).toBeUndefined();
    expect(handCardCount("any number of cards from your hand")).toBeUndefined();
  });
  test("a card from the graveyard onto the library is not claimed", () => {
    const u = unitsOf("Gy Top", "Put target card from your graveyard on top of your library.")[0]!;
    expect(u.read.complete).toBe(false);
  });
});
