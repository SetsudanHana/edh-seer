import { expect, test } from "vitest";
import { grammarClauseRecords } from "@edh-seer/tagger";
import { coverageOf, countedClauses } from "./grammar-census-coverage.js";

/** REAL CARD TEXT (Mongo `cards`, 2026-11-29). `grammarClauseRecords` returns at its FIRST refusal, so Ajani Resolute's first line ("put a loyalty
 *  counter on Ajani") hides three lines that read on their own: the card-level reading says 0 of 5 clauses. Per-clause coverage must not. */
const AJANI = { name: "Ajani Resolute", typeLine: "Legendary Planeswalker — Ajani", keywords: [] as string[], oracleText: "Whenever you gain life, put a loyalty counter on Ajani.\n0: You gain 1 life.\n−4: Create a 2/2 white Cat Soldier creature token named Ajani's Pridemate with \"Whenever you gain life, put a +1/+1 counter on this token.\"\n−10: You get an emblem with \"Creatures you control get +2/+2.\"" };
const KAYA = { name: "Kaya the Inexorable", typeLine: "Legendary Planeswalker — Kaya", keywords: [] as string[], oracleText: "+1: Put a ghostform counter on up to one target nontoken creature. It gains \"When this creature dies or is put into exile, return it to its owner's hand and create a 1/1 white Spirit creature token with flying.\"\n−3: Exile target nonland permanent.\n−7: You get an emblem with \"At the beginning of your upkeep, you may cast a legendary spell from your hand, from your graveyard, or from among cards you own in exile without paying its mana cost.\"" };

test("Ajani Resolute: the whole-card reading stops at line 1, the per-clause coverage reads the other lines", () => {
  const g = grammarClauseRecords(AJANI);
  expect(g.complete).toBe(false);
  expect(g.blocker).toMatchObject({ clause: 1, kind: "action", phrase: "put a loyalty counter on Ajani" });
  // what the card-level reading alone would report: the records before the blocker, none
  expect(g.records).toHaveLength(0);
  const c = coverageOf(AJANI, g);
  expect(c.total).toBe(5);
  expect(c.read).toBeGreaterThan(0);
  expect(c.read).toBe(4);
});

test("a blocker inside a later line leaves the earlier lines read; a complete card is all read", () => {
  const g = grammarClauseRecords(KAYA);
  expect(g.complete).toBe(false);
  const c = coverageOf(KAYA, g);
  expect(c.total).toBe(countedClauses(KAYA.oracleText, [], KAYA.typeLine).length);
  expect(c.read).toBe(c.total - 1);
  const bears = { name: "Grizzly Bears", typeLine: "Creature — Bear", keywords: [] as string[], oracleText: "" };
  const gb = grammarClauseRecords(bears);
  expect(coverageOf(bears, gb)).toMatchObject({ read: 0, total: 0 });
});

test("a card whose WHOLE reading is blocked never reads 'all read', even when every line reads on its own (owner 2026-11-29: capped at total - 1)", () => {
  // Every line of this text reads alone; the blocker stands in for one that depends on another line, which the census reports for 109 cards.
  const doc = { name: "Test Card", typeLine: "Creature — Bear", keywords: [] as string[], oracleText: "Flying\nWhen this creature enters, draw a card." };
  const alone = grammarClauseRecords(doc);
  expect(alone.complete).toBe(true);
  const blocked = { ...alone, complete: false, blocker: { clause: 2, kind: "action", phrase: "draw a card" } } as unknown as ReturnType<typeof grammarClauseRecords>;
  const c = coverageOf(doc, blocked);
  expect(c.total).toBeGreaterThan(1);
  expect(c.read).toBe(c.total - 1);
});
