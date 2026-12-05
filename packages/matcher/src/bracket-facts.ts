/** THE BRACKET FACTS OF THE NEW REPORT (#1946): what the engine already computed (`report.bracket`) and the combos it found (`report.combos`), each with its cards named.
 *  Nothing is recomputed from card tags, no band is carried, and no field is added to the analysis. */
import type { DeckReport } from "@edh-seer/engine";
import { comboKey, comboPieces, isInfiniteCombo } from "./brackets.js";

export interface FactCombo { cards: string[]; requires: string[]; key: string; /** Total mana value, where the engine states it (`report.bracket.cheapCombos`). */ manaValue?: number }
export interface BracketFacts {
  /** `report.bracket.gameChangers`, as stored. */
  gameChangers: string[];
  /** `report.combos` whose result says infinite. */
  infinite: FactCombo[];
  /** The infinite combos of two pieces in all (`comboPieces <= 2`). */
  twoCard: FactCombo[];
  /** `report.bracket.cheapCombos`: the two-card infinite combos at or under the cheap total mana value. */
  cheap: FactCombo[];
  /** `report.bracket.infiniteCombos`, kept so a caller can compare it with `infinite.length`. */
  reportedInfinite: number;
}

const factOf = (c: { cards: readonly string[]; requires?: readonly string[] }): FactCombo =>
  ({ cards: [...c.cards], requires: [...(c.requires ?? [])], key: comboKey(c) });

/** The facts for one report, or null when the analysis carries no `bracket`. Pure. */
export function bracketFactsOf(report: Pick<DeckReport, "combos" | "bracket">): BracketFacts | null {
  const b = report.bracket;
  if (!b) return null;
  const infinite = report.combos.filter((c) => isInfiniteCombo(c.result)).map(factOf);
  const twoCard = report.combos.filter((c) => isInfiniteCombo(c.result) && comboPieces(c) <= 2).map(factOf);
  return { gameChangers: [...b.gameChangers], infinite, twoCard, cheap: b.cheapCombos.map((c) => ({ ...factOf(c), manaValue: c.manaValue })), reportedInfinite: b.infiniteCombos };
}

/** Every card the section names, once: the cards of each listed combo and the Game Changers. */
export function namedCardsOf(f: BracketFacts): Set<string> {
  return new Set([...f.gameChangers, ...f.infinite.flatMap((c) => c.cards)]);
}

/** Where the section's counts differ from `report.bracket`, said in words; empty when they agree. Used by the instrument. */
export function disagreementsOf(f: BracketFacts): string[] {
  const out: string[] = [];
  if (f.infinite.length !== f.reportedInfinite) out.push(`infinite combos: section ${f.infinite.length}, report.bracket ${f.reportedInfinite}`);
  const two = new Set(f.twoCard.map((c) => c.key));
  const lost = f.cheap.filter((c) => !two.has(c.key));
  if (lost.length > 0) out.push(`${lost.length} cheap combos are not in the two-card set`);
  return out;
}
