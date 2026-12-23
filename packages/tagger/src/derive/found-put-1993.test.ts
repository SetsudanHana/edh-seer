import { describe, expect, test } from "vitest";
import { deriveCardTags } from "./derive.js";
import { deriveInputOf } from "../derive-input.js";
import type { ClauseRecord } from "../canonicalize.js";
import type { Unit } from "../schema.js";

/** "Search your library for up to two basic land cards, put them onto the battlefield": the stored record of some cards writes the put's object as the search's own words again where the text prints "them" (#1993). The put is of the cards found (CR 701.23a), as "them" is.
 *  Oracle text and stored actions as Mongo holds them (2026-12-23, `cardClauses`). */
const act = (verb: string, object: string, fromZone: string | null = null, toZone: string | null = null): object => ({ verb, object, fromZone, toZone, amount: null, optional: false });
/** The unit the stored record gives (the grammar's own reading of these texts, where it is taken instead, needs no such help: the last test). */
const unitOf = (name: string, typeLine: string, oracleText: string, clause: number, abilityType: string, actions: object[]): Unit => deriveCardTags(deriveInputOf(
  { name, oracleText, typeLine, keywords: [], colors: ["G"], colorIdentity: ["G"], manaValue: 4, manaCost: "{3}{G}", layout: "normal" } as never, name, name, [{ id: clause, abilityType, actions }] as unknown as ClauseRecord[])).units!.find((u) => u.clause === clause)!;
const LANDS = "up to two basic land cards";
const claim = (put: string, text = "put them onto the battlefield"): Unit => unitOf("Skyshroud Claim", "Sorcery", `Search your library for up to two Forest cards, ${text}, then shuffle.`, 1, "spell",
  [act("search", "your library for up to two Forest cards", "library"), act("put", put, "library", "battlefield"), act("shuffle", "your library")]);

describe("a put right after a search that repeats the search's words is of the cards found", () => {
  test("Harrow, Blighted Woodland, Skyshroud Claim read whole, and the reading says what it rests on", () => {
    const harrow = unitOf("Harrow", "Instant", "As an additional cost to cast this spell, sacrifice a land.\nSearch your library for up to two basic land cards, put them onto the battlefield, then shuffle.", 2, "spell",
      [act("search", LANDS, "library"), act("put", LANDS, "library", "battlefield"), act("shuffle", "your library")]);
    const woodland = unitOf("Blighted Woodland", "Land", "{T}: Add {C}.\n{3}{G}, {T}, Sacrifice this land: Search your library for up to two basic land cards, put them onto the battlefield tapped, then shuffle.", 2, "activated",
      [act("sacrifice", "this land"), act("search", LANDS, "library"), act("put", LANDS, null, "battlefield"), act("tap", LANDS), act("shuffle", "your library")]);
    for (const u of [harrow, woodland, claim("up to two Forest cards")]) expect(u.read).toEqual({ complete: true, unread: [], foundPut: true });
    expect(woodland.steps.find((s) => s.op === "put")!.state).toEqual({ tapped: true });
  });
  test("a put of anything else does not", () => {
    for (const put of ["up to two basic land cards", "up to three Forest cards", "a Forest card", "a creature card"]) {
      const u = claim(put);
      expect(u.read.foundPut, put).toBeUndefined();
      if (put !== "a Forest card") expect(u.read.unread, put).toContain("filter: no object");
    }
  });
  test("nor where the text does not print the word that points back, nor another act, nor a put that is not the next one", () => {
    const got = (text: string, ...actions: object[]): Unit => unitOf("Skyshroud Claim", "Sorcery", `Search your library for up to two Forest cards, ${text}.`, 1, "spell", [act("search", "your library for up to two Forest cards", "library"), ...actions]);
    const same = "up to two Forest cards", put = act("put", same, "library", "battlefield"), shuffle = act("shuffle", "your library");
    expect(got("put them onto the battlefield, then shuffle", put, shuffle).read.foundPut).toBe(true);
    for (const u of [got("put up to two Forest cards onto the battlefield, then shuffle", put, shuffle), got("then shuffle and put them onto the battlefield", shuffle, put), got("exile them, put them onto the battlefield, then shuffle", act("exile", same, "library", "exile"), act("put", "them", "exile", "battlefield"), shuffle)]) {
      expect(u.read.unread).toContain("filter: no object");
      expect(u.read.foundPut).toBeUndefined();
    }
  });
  test("a unit's second search still says where it looks: Demolition Field", () => {
    const land = "a basic land card", find = (whose: string): object[] => [act("search", `${whose} library for ${land}`, "library"), act("put", land, "library", "battlefield"), act("shuffle", `${whose} library`)];
    const u = unitOf("Demolition Field", "Land", "{T}: Add {C}.\n{2}, {T}, Sacrifice this land: Destroy target nonbasic land an opponent controls. That land's controller may search their library for a basic land card, put it onto the battlefield, then shuffle. You may search your library for a basic land card, put it onto the battlefield, then shuffle.", 2, "activated",
      [act("sacrifice", "this land"), act("destroy", "target nonbasic land an opponent controls"), ...find("their"), ...find("your")]);
    expect(u.read.foundPut).toBe(true);
    expect(u.read.unread).not.toContain("filter: no object");
    expect(u.read.complete).toBe(false);
  });
  test("a put that reads without it is not marked", () => {
    const u = claim("them");
    expect(u.read).toEqual({ complete: true, unread: [] });
  });
});
