/** BLOCKS 2 AND 3 OF A CARD PAGE (#1910): the words, and the shapes the build writes for them.
 *
 *  ONE WORDING FOR BOTH READERS. The served HTML (`inject.ts`, inside a Cloudflare Function) and the React page (`CommandersBlock.tsx`, `CardPage.tsx`) print these strings and
 *  no others. Imports nothing: a Function's tsconfig has no node types, and this is a leaf.
 *
 *  THE WORD "EDGES" FOLLOWS A NUMBER ONLY WHEN THE NUMBER IS ONE (the ban test's wording rule): the distinct reason tags of a matrix cell, the tags of a `pi` entry, or the
 *  deck graph. A candidate count (`pool`, `rarity`, `freq`, the index's `partners`) is "N candidates" or "N cards can cause this", never "N edges". */

export type { CommandersWire } from "@edh-seer/matcher/card-commanders";

export const COMMANDERS_HEADING = "Commanders it has an edge with";
/** One line saying what an edge is, and what the count beside a commander counts. */
export const COMMANDERS_GLOSSARY =
  "An edge is a link our rules read in two cards' text: one makes something happen that the other cares about. "
  + "The count beside a commander is how many different kinds of edge join it to this card. Only commanders whose own colours can hold this card are listed.";
export const COMMANDERS_EMPTY = "No commander has an edge with this card.";

const plural = (n: number, one: string, many: string): string => (n === 1 ? one : many);
const num = (n: number): string => n.toLocaleString("en-US");

/** "20 of 143 commanders, most edges first" when the list is cut, "7 commanders, most edges first" when it is whole: the count, and how the list under it is ranked (edge count, then the rarer
 *  links, then name-index position: the tie-break of `card-commanders.ts`). */
export const COMMANDERS_ORDER = "most edges first";
export const commandersCountLine = (n: number, shown: number): string =>
  `${shown < n ? `${num(shown)} of ${num(n)} commanders` : `${num(n)} ${plural(n, "commander", "commanders")}`}, ${COMMANDERS_ORDER}`;

/** One commander's count, as it sits beside the name. */
export const commanderEdges = (n: number): string => `${num(n)} ${plural(n, "edge", "edges")}`;

export const PARTNERS_HEADING = "Cards it shares an edge with";
/** Under block 3's heading; the map and the list below it. */
export const PARTNERS_GLOSSARY =
  "Cards linked to this one: one of them makes something happen that the other cares about. Each tile counts the verified edges between the pair; more first, then the rarer links. "
  + "Pick a card, on the map or in the list, to preview it here.";

/** A listed card's count of verified edges: the distinct reason tags of its `pi` entry. */
export const verifiedEdges = (n: number): string => `${num(n)} verified ${plural(n, "edge", "edges")}`;
/** Beside it, only in a commander context. Never merged into the count above. */
export const onPlanEdges = (n: number): string => `${num(n)} on-plan ${plural(n, "edge", "edges")}`;
/** The rows the cap withheld, counted: verified pairs that are not listed. */
export const moreVerifiedLine = (n: number): string => `${num(n)} more verified ${plural(n, "card", "cards")} not listed here.`;
