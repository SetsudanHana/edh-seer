/** COLOUR SOURCES BY TURN, THE DATA SIDE (#1954): what the section's input is, which colours it shows and how its numbers are worded. The numbers are
 *  `@edh-seer/matcher/colour-curves`'; nothing here changes them. Distributions only: no target, no verdict, no gap, and nothing is sorted by one. */
import type { DeckCard } from "@edh-seer/matcher/types";
import { deckCardsOf, type DeckSource } from "@edh-seer/matcher/supply-demand-names";
import type { Color } from "@edh-seer/matcher/mana-audit";
import type { ColourCurve, ColourCurves, FixerCovers } from "@edh-seer/matcher/colour-curves";
import type { DeckReport } from "@edh-seer/engine";

export const WUBRG: readonly Color[] = ["W", "U", "B", "R", "G"];
export const COLOUR_NAME: Record<Color, string> = { W: "White", U: "Blue", B: "Black", R: "Red", G: "Green" };
/** The chart-series ramp (DESIGN.md, Mana): a colour's own series. */
export const COLOUR_VAR: Record<Color, string> = { W: "var(--mana-w)", U: "var(--mana-u)", B: "var(--mana-b)", R: "var(--mana-r)", G: "var(--mana-g)" };
export const COVERS_WORDS: Record<FixerCovers, string> = { basics: "basic lands", lands: "lands", "all-mana": "any source of mana" };
/** The turns the fixer rows print the chance of having seen it at. */
export const FIXER_TURNS: readonly number[] = [3, 5, 8];

type ReportInput = Pick<DeckReport, "cards"> & { quantities?: DeckReport["quantities"]; state?: DeckReport["state"]; companions?: readonly string[] };

/** The deck as `colourCurves` takes it: one entry per copy, the commanders in it (it removes them by name), read from the analysis's own lookup. A card the lookup cannot find is in `missing`. */
export async function colourInputOf(report: ReportInput, source: DeckSource): Promise<{ deck: DeckCard[]; commanders: string[]; missing: string[] }> {
  const built = await deckCardsOf(report as never, source);
  return { deck: built.deck, commanders: [...built.commanders], missing: built.missing };
}

/** The colours the section shows, in WUBRG order: those of the commander's identity that have a source or a demand. No identity given (an analysis that carries none) restricts nothing. */
export function shownColours(curves: ColourCurves, identity: readonly string[] | undefined): ColourCurve[] {
  return WUBRG.flatMap((c) => {
    const curve = curves.colours.find((x) => x.colour === c);
    if (!curve || (identity && !identity.includes(c))) return [];
    return curve.supplied > 0 || curve.demand.length > 0 ? [curve] : [];
  });
}

/** `{U}{U}` for 2 blue pips. */
export const pipCost = (colour: Color, pips: number): string => `{${colour}}`.repeat(pips);
/** A gold group's cost: each colour's pips, in WUBRG order as the module gives them. */
export const goldCost = (colours: readonly Color[], pips: readonly number[]): string => colours.map((c, i) => pipCost(c, pips[i]!)).join("");

/** A probability as a percentage with one decimal, so 99.96 never reads as 100. */
export const percent = (p: number): string => `${(Math.floor(p * 1000 + 1e-9) / 10).toFixed(1)}%`;
export const noun = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** The groups to be loaded: those gold on computes plus those listed as not computed. */
export const goldGroupCount = (c: Pick<ColourCurves, "goldPending" | "goldNotComputed" | "gold">): number => (c.goldPending ?? c.gold.length) + c.goldNotComputed.length;
