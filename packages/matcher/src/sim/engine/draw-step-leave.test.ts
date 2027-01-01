/** A SOURCE GIVEN UP IN THE DRAW STEP (#2142): what was paid before it left stays paid with the same sources, so no land pays twice in a turn. Perilous Research ("Draw two cards, then sacrifice a permanent.") is a real row; the rest is hand-made. */
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { withTap } from "../../mana-test-support.js";
import type { DeckCard } from "../../types.js";
import { EV_CAST, EV_SACRIFICE } from "./events.js";
import { simulateLegacy, type LegacyOptions } from "./legacy.js";

const fx = JSON.parse(readFileSync(new URL("./__fixtures__/clause-sacrifice-class-cards.json", import.meta.url), "utf8")) as Record<string, DeckCard>;
const research = (): DeckCard => structuredClone({ card: fx["Perilous Research"]!.card, tags: fx["Perilous Research"]!.tags }) as DeckCard;
const red = (): DeckCard => ({ card: { name: "Red", typeLine: "Sorcery", oracleText: "", keywords: [], colors: [], colorIdentity: [], manaValue: 1, manaCost: "{R}", layout: "normal" }, tags: { abilities: [], units: [] } }) as unknown as DeckCard;
const land = (name: string, c: string): DeckCard => ({ card: { name, typeLine: `Basic Land — ${name}`, oracleText: `({T}: Add {${c}}.)`, keywords: [], colors: [], colorIdentity: [c], producedMana: [c], manaValue: 0, manaCost: "", layout: "normal" }, tags: null }) as unknown as DeckCard;
/** The one source of blue and of red, so the draw and the spell after it ask for the same land. */
const tower = (): DeckCard => withTap({ card: { ...land("Tower", "U").card, typeLine: "Land", oracleText: "{T}: Add {U} or {R}.", producedMana: ["U", "R"] }, tags: null } as unknown as DeckCard, ["U", "R"]);
const times = (n: number, c: () => DeckCard): DeckCard[] => Array.from({ length: n }, c);

test("the one source of blue and red pays for the draw or for the red spell, never for both", () => {
  for (const holdUp of [0, "held"] as const) {
    const casts = new Map<string, number>(); let gone = 0;
    simulateLegacy([tower(), ...times(10, research), ...times(14, red), ...times(25, () => land("Swamp", "B"))], {
      answers: new Set<string>(), protection: new Set<string>(), trials: 300, turns: 6, seed: 5, mulligan: false, holdUp, forceName: "Tower", forceTurn: 3,
      clauseTrace: (e: { kind: string; event: number; trial: number; turn: number; card: string }) => {
        if (e.kind !== "emit") return;
        if (e.event === EV_SACRIFICE && e.card === "Swamp") gone++;
        if (e.event === EV_CAST) casts.set(`${e.trial}|${e.turn}`, (casts.get(`${e.trial}|${e.turn}`) ?? 0) + 1);
      },
    } as unknown as LegacyOptions);
    expect(gone).toBeGreaterThan(50);
    expect([...casts].filter(([, n]) => n > 1)).toEqual([]);
  }
});
