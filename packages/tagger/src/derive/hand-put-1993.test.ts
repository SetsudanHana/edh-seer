import { describe, expect, test } from "vitest";
import { deriveAsCorpus } from "../derive-worker.js";
import type { Unit } from "../schema.js";

const BASE = { typeLine: "Sorcery", keywords: [], colors: ["G"], colorIdentity: ["G"], manaValue: 2, manaCost: "{1}{G}", layout: "normal" };
const unitsOf = (name: string, oracleText: string): Unit[] => deriveAsCorpus({ doc: { oracleId: "x", name, canonical: [], segmentHash: "x" } as never, source: { ...BASE, name, oracleText }, isToken: false }).tags.units!;

/** E5b-F4 T5: "put a land card from your hand onto the battlefield" names its object (a land card in your hand), so the put's filter is closed. Putting a land is not playing it (CR 305.4). */
describe("a land card put from the hand", () => {
  test.each([
    ["Growth Spiral", "Draw a card. You may put a land card from your hand onto the battlefield.", false],
    ["Eureka Moment", "Draw two cards. You may put a land card from your hand onto the battlefield.", false],
    ["Lessons from Life", "Draw three cards. You may put a land card from your hand onto the battlefield tapped.", true],
  ])("%s reads whole", (name, text, tapped) => {
    const u = unitsOf(name, text)[0]!;
    const put = u.steps.find((s) => s.op === "put")!;
    expect(put).toMatchObject({ may: true, from: "hand", object: { type: "land" } });
    expect(put.state?.tapped === true).toBe(tapped);
    expect(u.read.unread, u.read.unread.join(", ")).toEqual([]);
    expect(u.read.complete).toBe(true);
  });
  test("a creature card from the hand is not claimed as a land", () => {
    const u = unitsOf("Creature Put", "You may put a creature card from your hand onto the battlefield.")[0]!;
    expect(u.read.complete).toBe(false);
  });
});
