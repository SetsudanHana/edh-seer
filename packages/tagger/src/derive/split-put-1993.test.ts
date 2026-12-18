import { describe, expect, test } from "vitest";
import { deriveAsCorpus, deriveRow } from "../derive-worker.js";
import type { Unit } from "../schema.js";

const BASE = { typeLine: "Sorcery", keywords: [], colors: ["G"], colorIdentity: ["G"], manaValue: 3, manaCost: "{2}{G}", layout: "normal" };
const CULTIVATE = "Search your library for up to two basic land cards, reveal those cards, put one onto the battlefield tapped and the other into your hand, then shuffle.";
const unitsOf = (name: string, oracleText: string): Unit[] => deriveAsCorpus({ doc: { oracleId: "x", name, canonical: [], segmentHash: "x" } as never, source: { ...BASE, name, oracleText }, isToken: false }).tags.units!;

/** E5b-F2 T3: "put one onto the battlefield tapped and the other into your hand" after a search for up to two cards. "one" and "the other" name the cards the search found (a back-reference, like "them"), so the two puts are claimed and the unit reads whole. */
describe("a split put after a search for two cards", () => {
  test.each([["Cultivate", CULTIVATE], ["Kodama's Reach", CULTIVATE]])("%s reads whole", (name, text) => {
    const u = unitsOf(name, text)[0]!;
    expect(u.steps.map((s) => [s.op, s.to ?? null, s.state?.tapped ?? null])).toEqual([["search", null, null], ["reveal", null, null], ["put", null, true], ["put", "hand", null], ["shuffle", null, null]]);
    expect(u.read.unread, u.read.unread.join(", ")).toEqual([]);
    expect(u.read.complete).toBe(true);
  });
  test("a split into the graveyard is not read (the zone is not carried)", () => {
    const u = unitsOf("Grave Split", "Search your library for up to two basic land cards, reveal those cards, put one onto the battlefield tapped and the other into your graveyard, then shuffle.")[0]!;
    expect(u.read.complete).toBe(false);
  });
  test("\"one\" with no search before it is still no object", () => {
    const u = unitsOf("Lone One", "Put one onto the battlefield tapped and the other into your hand.")[0]!;
    expect(u.read.complete).toBe(false);
  });
});
test("the model-kept record's phrasing of the same split (Kodama's Reach, stored by the model: put \"one onto the battlefield tapped\", \"the other into your hand\") reads whole too", () => {
  // the printed text is the same; the stored record words the puts differently, so it is fed to the derive as the model's answer
  const record = [{ id: 1, abilityType: "spell", actions: [
    { verb: "search", object: "your library for up to two basic land cards", fromZone: "library", toZone: null, amount: null, optional: false },
    { verb: "put", object: "one onto the battlefield tapped", fromZone: "library", toZone: "battlefield", amount: null, optional: false },
    { verb: "tap", object: "this", fromZone: null, toZone: null, amount: null, optional: false },
    { verb: "put", object: "the other into your hand", fromZone: "library", toZone: "hand", amount: null, optional: false },
    { verb: "shuffle", object: "your library", fromZone: null, toZone: null, amount: null, optional: false }] }];
  const u = deriveRow({ doc: { oracleId: "x", name: "Kodama's Reach", canonical: record, segmentHash: "x" } as never, source: { ...BASE, name: "Kodama's Reach", oracleText: CULTIVATE }, isToken: false }).tags.units![0]!;
  expect(u.read.unread, u.read.unread.join(", ")).toEqual([]);
});
