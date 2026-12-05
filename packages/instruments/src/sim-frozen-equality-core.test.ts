import { expect, test } from "vitest";
import type { DeckCard } from "@edh-seer/matcher/types";
import { ARMS, FIELDS, frozenCall, newCall, NEW_OPTIONS_OFF, pricedTurns, runDeck, summarise, type DeckInputs } from "./sim-frozen-equality-core.js";

const mk = (name: string, typeLine = "Land", manaValue = 0, manaCost?: string): DeckCard => ({
  card: { name, typeLine, oracleText: "", keywords: [], colors: [], manaValue, ...(manaCost ? { manaCost } : {}), ...(typeLine === "Land" ? { producedMana: ["G"] } : {}) } as never,
  tags: null,
});
const deck = (id: string): DeckInputs => ({
  id, commanders: [mk("Atlas", "Creature", 4, "{4}")],
  library: [...Array.from({ length: 36 }, () => mk("Forest")), ...Array.from({ length: 30 }, (_, i) => mk(`Spell ${i}`, "Creature", 1 + (i % 5), `{${1 + (i % 5)}}`)), ...Array.from({ length: 5 }, (_, i) => mk(`X ${i}`, "Sorcery", 1, "{X}{G}"))],
});
let clock = 0;
const now = (): number => (clock += 5);

test("the calls: the frozen greedy arm has combatTo 20, the new one has none and every new option off", () => {
  expect(frozenCall("greedy", 8)).toMatchObject({ combatTo: 20, seed: 20260822, trials: 2000 });
  expect(frozenCall("holdUp2", 8)).toMatchObject({ holdUp: 2 });
  expect("combatTo" in newCall("greedy", 8)).toBe(false);
  expect(newCall("holdUp2", 8)).toMatchObject({ holdUp: 2, castPlainSpells: false, xAsOne: false, discardToSeven: false });
  expect(Object.keys(NEW_OPTIONS_OFF).sort()).toEqual(["castPlainSpells", "discardToSeven", "xAsOne"]);
  expect(ARMS).toEqual(["greedy", "holdUp2"]);
  expect(FIELDS).toEqual(["manaAt", "byCard", "byCardCastable", "byCardHeld", "seenShare"]);
});

test("priced turns follow manaModel: eight, or the biggest mana value, capped at twelve", () => {
  expect(pricedTurns(deck("d"))).toBe(8);
  expect(pricedTurns({ ...deck("d"), library: [mk("Big", "Sorcery", 10, "{10}")] })).toBe(10);
  expect(pricedTurns({ ...deck("d"), library: [mk("Huge", "Sorcery", 16, "{16}")] })).toBe(12);
});

test("a deck with every new option off is byte-equal to the frozen call, both arms, every field", () => {
  const r = runDeck(deck("d"), now, 300);
  expect(r.differences).toEqual([]);
  const s = summarise([r]);
  expect(s.ok).toBe(true);
  expect(s.lines.at(-1)).toContain("decks differing: 0");
});

test("the comparison can fail: turning one new option on is reported with its deck, arm and field", () => {
  const r = runDeck(deck("d"), now, 300, { xAsOne: true });
  expect(r.differences.length).toBeGreaterThan(0);
  expect(r.differences[0]).toMatchObject({ deck: "d" });
  const s = summarise([r]);
  expect(s.ok).toBe(false);
  expect(s.lines[0]).toMatch(/^DIFF d \[(greedy|holdUp2)\] (byCard|byCardCastable|byCardHeld|manaAt|seenShare)/);
});

test("no decks is not a pass", () => {
  expect(summarise([]).ok).toBe(false);
});
