/** A HELD CARD OF TWO HALVES KEEPS THE PRICE OF ITS INSTANT (#2141). Every card is hand-made, in the shape of Hypnotic Sprite // Mesmeric Glare ({U}{U}, a creature; {2}{U}, the instant) and of Skycoach Conductor // All Aboard (the instant is never cast from the hand). */
import { afterAll, beforeAll, expect, test } from "vitest";
import type { DeckCard } from "../../types.js";
import { EV_CAST } from "./events.js";
import { boardCheck, simulateLegacy, type LegacyOptions } from "./legacy.js";
import { heldUpCheck } from "./legacy-support.js";

const card = (name: string, typeLine: string, manaCost: string, manaValue: number, over: Record<string, unknown> = {}): DeckCard => ({ card: { name, typeLine, oracleText: "", keywords: [], colors: [], colorIdentity: [], manaValue, manaCost, layout: "normal", ...over }, tags: { abilities: [], units: [] } }) as unknown as DeckCard;
const island = (): DeckCard => ({ card: { name: "Island", typeLine: "Basic Land — Island", oracleText: "({T}: Add {U}.)", keywords: [], colors: [], colorIdentity: ["U"], producedMana: ["U"], manaValue: 0, manaCost: "", layout: "normal" }, tags: null }) as unknown as DeckCard;
const times = (n: number, c: () => DeckCard): DeckCard[] => Array.from({ length: n }, c);
const sprite = (layout = "adventure"): DeckCard => card("Sprite", "Creature — Faerie // Instant", "{U}{U} // {2}{U}", 2, { layout, power: "2", toughness: "1" });
/** The games in the arm that holds instants up, with the Sprite in the opening hand: its casts by turn, and how often it was payable at the end of each turn. */
const play = (sp: DeckCard): { casts: Map<number, string[]>; up: number[] } => {
  const casts = new Map<number, string[]>();
  const r = simulateLegacy([sp, ...times(20, () => card("One", "Artifact", "{1}", 1)), ...times(39, island)], {
    answers: new Set(["Sprite"]), protection: new Set<string>(), trials: 60, turns: 5, seed: 5, mulligan: false, holdUp: "held", forceName: "Sprite", forceTurn: 1, memoCheck: true, heldManaUp: true,
    clauseTrace: (e: { kind: string; event: number; turn: number; card: string }) => { if (e.kind === "emit" && e.event === EV_CAST) casts.set(e.turn, [...(casts.get(e.turn) ?? []), e.card]); },
  } as unknown as LegacyOptions) as unknown as { heldManaUp: { answer: number[] } };
  return { casts, up: r.heldManaUp.answer };
};
beforeAll(() => { boardCheck.on = true; heldUpCheck.on = true; });
afterAll(() => { boardCheck.on = false; heldUpCheck.on = false; });

test("three mana are kept for the instant, not two for the creature", () => {
  const { casts, up } = play(sprite());
  // Two lands cannot pay {2}{U}, so nothing is kept on turn 2; on turn 3 all three are.
  expect(casts.get(2)!.length).toBeGreaterThan(60);
  expect((casts.get(3) ?? []).length).toBeLessThan(15);
  expect(up[1]).toBe(0);
  expect(up[2]).toBeGreaterThan(40);
});

test("where the instant is never cast from the hand nothing is kept for it", () => {
  const { casts } = play(sprite("prepare"));
  // A land and a spell a turn, as far as the hand goes; with the instant kept turn 3 had next to none.
  expect(casts.get(2)!.length).toBeGreaterThan(60);
  expect(casts.get(3)!.length).toBeGreaterThan(30);
});
