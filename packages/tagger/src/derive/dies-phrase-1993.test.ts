import { describe, expect, test } from "vitest";
import { deriveAsCorpus } from "../derive-worker.js";
import type { Unit } from "../schema.js";

const BASE = { typeLine: "Artifact", keywords: [], colors: [], colorIdentity: [], manaValue: 3, manaCost: "{3}", layout: "normal" };
const unitsOf = (name: string, oracleText: string): Unit[] => deriveAsCorpus({ doc: { oracleId: "x", name, canonical: [], segmentHash: "x" } as never, source: { ...BASE, name, oracleText }, isToken: false }).tags.units!;

/** E5b-F3 T6: "is put into a graveyard from the battlefield" is the self-dies event (CR 700.4), so the header is plain and the unit reads whole. */
describe("a trigger header that spells dies out", () => {
  test.each([
    ["Ichor Wellspring", "When this artifact enters or is put into a graveyard from the battlefield, draw a card."],
    ["Mephitic Draught", "When this artifact enters or is put into a graveyard from the battlefield, you draw a card and you lose 1 life."],
  ])("%s reads whole", (name, text) => {
    const u = unitsOf(name, text)[0]!;
    expect(u.read.unread, u.read.unread.join(", ")).toEqual([]);
    expect(u.read.complete).toBe(true);
  });
  test("a qualified zone change is still unread", () => {
    const u = unitsOf("Qualified", "When this artifact is put into a graveyard from the battlefield or exile, draw a card.")[0]!;
    expect(u.read.complete).toBe(false);
  });
});
