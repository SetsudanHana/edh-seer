import { createHash } from "node:crypto";
import { expect, test } from "vitest";
import goldfishCards from "../../fixtures/goldfish-cards.json" with { type: "json" };
import type { DeckCard } from "../../types.js";
import { answerNames } from "../held-answers.js";
import { simulateLegacy, zoneCheck, type LegacyOptions } from "./legacy.js";

/** A LAND-FETCH COMMANDER IS CAST DOWN THE PLACEHOLDER PATH (E4a review). `compileDefs` reads the library's slots, so a commander (`alsoPrice`, priced as an `extra`) has a compiled def with no search pool (`searchNames` undefined); `classifyAccelerant` still calls Wood Elves a land-fetch ("When this creature enters, search your library
 *  for a Forest card, put that card onto the battlefield", read from the fixture), so it is cast in the opening hand and puts a placeholder land (no name, no type) onto the battlefield and takes a random land out of the library. That is main 0e017dbc's behaviour byte for byte: the pinned digest was computed on 0e017dbc in a
 *  throwaway worktree. At 0efd9fc4 (the first E4a commit) the cast threw `TypeError: ... reading 'searchNames'`. */
const real = (n: string): DeckCard => { const c = (goldfishCards as unknown as DeckCard[]).find((x) => x.card.name === n); if (!c) throw new Error(`fixture has no ${n}`); return structuredClone(c); };
const filler = (name: string): DeckCard => ({ card: { name, typeLine: "Sorcery", oracleText: "", keywords: [], colors: [], manaValue: 5, manaCost: "{4}{G}" } as never, tags: null });
const deck = (): DeckCard[] => [...Array.from({ length: 36 }, () => real("Forest")), ...Array.from({ length: 60 }, (_, i) => filler(`Five ${i}`))];
const json = (r: unknown): string => JSON.stringify(r, (_k, v) => (v instanceof Map ? [...v] : v instanceof Set ? [...v] : v));
const opts = (d: DeckCard[], flagOff = true): LegacyOptions => ({ ...answerNames(d), trials: 200, turns: 8, seed: 7, holdUp: 1, alsoPrice: [real("Wood Elves")], cardsAvailable: "perGame", doNothing: "perGame", heldManaUp: "perGame", landsInHand: "perGame", ...(flagOff ? { clauses: false } : {}) } as LegacyOptions);
/** sha256 of the result's JSON on main 0e017dbc for this input. */
const MAIN_DIGEST = "239524e0c25e543f5c6fa0a1780671b3bff48efc146658bd8856dbce49b700b6";

test("a land-fetch commander in alsoPrice runs, and its result is main's", () => {
  const d = deck();
  const out = json(simulateLegacy(d, opts(d)));
  if (process.env.PRINT_DIGEST) console.log("DIGEST", createHash("sha256").update(out).digest("hex"));
  expect(createHash("sha256").update(out).digest("hex")).toBe(MAIN_DIGEST);
});

test("the exact zone check holds with a land-fetch commander: the land it takes leaves the library for the battlefield", () => {
  const d = deck();
  zoneCheck.on = true; zoneCheck.checked = 0;
  try { simulateLegacy(d, opts(d)); } finally { zoneCheck.on = false; }
  expect(zoneCheck.checked).toBeGreaterThan(200 * 8 * 12);
});

test("the same zone check holds on the product path (the flag absent: the commander's ETB search runs as a clause)", () => {
  const d = deck();
  zoneCheck.on = true; zoneCheck.checked = 0;
  try { simulateLegacy(d, opts(d, false)); } finally { zoneCheck.on = false; }
  expect(zoneCheck.checked).toBeGreaterThan(200 * 8 * 12);
});
