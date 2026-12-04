import type { Card, Combo } from "@edh-seer/engine";
import { deckBracket } from "@edh-seer/matcher/brackets";
import { SAMPLE } from "../fixtures.js";
import type { AnalyzeResponse } from "../types.js";
import type { RecordSource } from "../lib/analysis-lookup.js";

/** DECKS FOR THE BRACKET FACTS SECTION (#1946), one in each band `deckBracket` gives, and one with nothing. Each report's `bracket` is `deckBracket`'s own answer over
 *  the cards and combos below, so the section is tested against what the engine really holds, not a hand-written shape. */
interface Spec { name: string; mv: number; gc?: boolean }
const deckOf = (specs: Spec[], combos: Combo[]): AnalyzeResponse => {
  const cards = specs.map((s) => ({ name: s.name, manaValue: s.mv, ...(s.gc ? { gameChanger: true } : {}) }) as unknown as Card);
  const template = SAMPLE.report.cards[1]!;
  return {
    ...SAMPLE,
    report: {
      ...SAMPLE.report, combos,
      cards: specs.map((s) => ({ ...template, name: s.name, isCommander: false, topPartners: [] })),
      quantities: Object.fromEntries(specs.map((s) => [s.name, 1])),
      bracket: deckBracket(cards, combos),
    },
  } as unknown as AnalyzeResponse;
};

const PLAIN: Spec[] = [{ name: "Sol Ring", mv: 1 }, { name: "Arcane Signet", mv: 2 }, { name: "Island", mv: 0 }];
/** Band 1-2: no Game Changer, no infinite combo; one finite combo is still listed by the engine and is not counted. */
export const BF_LOW = deckOf(PLAIN, [{ cards: ["Sol Ring", "Arcane Signet"], result: "Prevent all damage that would be dealt to you" }]);
/** Band 3: two Game Changers and an infinite combo of three pieces (a template piece), which bracket 3 does not forbid. */
export const BF_THREE = deckOf(
  [...PLAIN, { name: "Rhystic Study", mv: 3, gc: true }, { name: "Cyclonic Rift", mv: 2, gc: true }],
  [{ cards: ["Sol Ring", "Arcane Signet"], requires: ["Creature with undying"], result: "Infinite mana" }],
);
/** Band 4-5: five Game Changers; two-card infinite combos of total mana value 3 (cheap), 8 (not cheap); a three-card one; and a finite one. */
export const BF_HIGH = deckOf(
  [...PLAIN, { name: "Rhystic Study", mv: 3, gc: true }, { name: "Cyclonic Rift", mv: 2, gc: true }, { name: "Smothering Tithe", mv: 4, gc: true }, { name: "Demonic Tutor", mv: 2, gc: true }, { name: "Mana Crypt", mv: 0, gc: true }, { name: "Big Thing", mv: 8 }],
  [
    { cards: ["Sol Ring", "Arcane Signet"], result: "Infinite mana" },
    { cards: ["Smothering Tithe", "Big Thing"], result: "Infinite life" },
    { cards: ["Mana Crypt", "Demonic Tutor", "Island"], result: "Infinite storm count" },
    { cards: ["Island", "Big Thing"], result: "Gain 3 life" },
  ],
);
/** Nothing at all: no Game Changer, no combo. */
export const BF_ZERO = deckOf(PLAIN, []);
export const BF_DECKS = { "1-2": BF_LOW, "3": BF_THREE, "4-5": BF_HIGH } as const;
export const BF_SOURCE: RecordSource = { readStateOf: (n) => (n === "sol ring" ? "unread" : n === "island" ? "model-read" : "grammar-read") };
