import { describe, expect, test } from "vitest";
import { deriveAsCorpus } from "../derive-worker.js";
import type { Unit } from "../schema.js";

const BASE = { typeLine: "Sorcery", keywords: [], colors: ["G"], colorIdentity: ["G"], manaValue: 2, manaCost: "{1}{G}", layout: "normal" };
const unitsOf = (name: string, oracleText: string): Unit[] => deriveAsCorpus({ doc: { oracleId: "x", name, canonical: [], segmentHash: "x" } as never, source: { ...BASE, name, oracleText }, isToken: false }).tags.units!;

/** E5b-F4 T7: "You may play an additional land this turn" is a land-play step that lasts until end of turn (CR 305.2: continuous effects may raise the number of land plays; CR 611.2a: it lasts as long as the spell says). */
describe("an additional land play", () => {
  test.each([
    ["Explore", "You may play an additional land this turn.\nDraw a card.", 0],
    ["Urban Evolution", "Draw three cards. You may play an additional land this turn.", 1],
  ])("%s reads whole as a land-play step", (name, text, at) => {
    const u = unitsOf(name, text).find((x) => x.steps.some((s) => s.op === "land-play"))!;
    expect(u.steps[at]).toMatchObject({ op: "land-play", may: true, duration: "end-of-turn", amount: { fixed: 1 } });
    expect(u.read.unread, u.read.unread.join(", ")).toEqual([]);
    expect(u.read.complete).toBe(true);
  });
  test("a play of an exiled card is no land play and stays unread", () => {
    const u = unitsOf("Exile Play", "You may play that card this turn.")[0]!;
    expect(u.steps.every((s) => s.op !== "land-play")).toBe(true);
    expect(u.read.complete).toBe(false);
  });
  test("an additional land with no \"this turn\" is no one-shot step and stays unread", () => {
    const u = unitsOf("Static Land", "You may play an additional land on each of your turns.")[0]!;
    expect(u.steps.every((s) => s.op !== "land-play")).toBe(true);
    expect(u.read.complete).toBe(false);
  });
});
