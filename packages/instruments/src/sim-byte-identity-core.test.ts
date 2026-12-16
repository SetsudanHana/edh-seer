import { expect, test } from "vitest";
import { simulateCanonical } from "@edh-seer/matcher/sim-entry";
import type { DeckCard } from "@edh-seer/matcher/types";
import { ARMS, compareRuns, firstDifference, OWNER_DECKS, PRECON_DECKS, runArms, summarise, type DeckInputs } from "./sim-byte-identity-core.js";
import { TURNS as HORIZON } from "./sim-byte-identity-core.js";

const mk = (name: string, typeLine = "Land", manaValue = 0): DeckCard => ({
  card: { name, typeLine, oracleText: "", keywords: [], colors: [], manaValue, ...(typeLine === "Land" ? { producedMana: ["G"] } : {}) } as never,
  tags: null,
});
const deck = (id: string): DeckInputs => ({
  id, commanders: [mk("Atlas", "Creature", 4)],
  library: [...Array.from({ length: 36 }, () => mk("Forest")), ...Array.from({ length: 6 }, (_, i) => mk(`Spell ${i}`, "Creature", 2 + (i % 4)))],
  answers: [], protection: [],
});
let clock = 0;
const now = (): number => (clock += 5);

test("the fixed deck set is ten owner decks and ten precons, each named once", () => {
  expect(OWNER_DECKS).toHaveLength(10);
  expect(PRECON_DECKS).toHaveLength(10);
  expect(new Set([...OWNER_DECKS, ...PRECON_DECKS]).size).toBe(20);
});

test("two runs of the same deck are byte-equal, in every arm", () => {
  const a = runArms(simulateCanonical, deck("d"), now, 30, 6);
  const b = runArms(simulateCanonical, deck("d"), now, 30, 6);
  expect(a.bytes).toEqual(b.bytes);
  expect(Object.keys(a.bytes)).toEqual(["greedy", "holdUp2", "holdUp"]);
  expect(ARMS.map((x) => x.name)).toEqual(["greedy", "holdUp2", "holdUp"]);
  const s = summarise([{ label: "node-1", runs: [a] }, { label: "node-2", runs: [b] }]);
  expect(s.ok).toBe(true);
  expect(s.lines.at(-1)).toContain("decks differing: 0");
});

test("a one-byte difference in either arm is reported with its deck, arm and position, and fails the summary", () => {
  const a = runArms(simulateCanonical, deck("d"), now, 30, 6);
  const tampered = { ...a, bytes: { ...a.bytes, holdUp2: a.bytes.holdUp2.replace("0", "1") } };
  const d = compareRuns({ label: "x", runs: [a] }, { label: "y", runs: [tampered] });
  expect(d).toHaveLength(1);
  expect(d[0]).toMatchObject({ deck: "d", arm: "holdUp2" });
  expect(d[0]!.at).toBe(firstDifference(a.bytes.holdUp2, tampered.bytes.holdUp2));
  expect(summarise([{ label: "x", runs: [a] }, { label: "y", runs: [tampered] }]).ok).toBe(false);
});

test("a deck missing from a run, or a run of different length, is a difference", () => {
  const a = runArms(simulateCanonical, deck("d"), now, 20, 5);
  expect(compareRuns({ label: "x", runs: [a] }, { label: "y", runs: [] })).toHaveLength(ARMS.length);
  expect(firstDifference("abc", "abcd")).toBe(3);
  expect(firstDifference("abc", "abc")).toBe(-1);
});

/** #2034, owner ruling 2026-12-15 "Everything to T10": this check runs the product horizon. */
test("sim-byte-identity runs T1-T10", () => { expect(HORIZON).toBe(10); });
