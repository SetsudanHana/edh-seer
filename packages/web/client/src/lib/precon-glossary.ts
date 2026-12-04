/** ONE PLAIN LINE PER SECTION OF A PRECON PAGE (#1868). Same rules as `card-glossary.ts`: one module for the served HTML and the React page, plain words attributed to "our rules", no verdict words. */
export const PRECON_GLOSSARY = {
  /** Under "Main theme": the figure beside it. */
  theme: "Main theme: what most of this deck's cards are about, as our rules read their text.",
  /** Over the commander's map. */
  map: "The commander in the middle and the cards of this deck it has edges with: an edge is a link our rules read in two cards' text, where one makes something happen that the other cares about. A thicker line is more edges; the mark on a line says how they were read.",
  /** Under "What's in the box". */
  decklist: "Every card in this precon, grouped by type, with the number of copies when there is more than one.",
  /** Under "Other {set} precons". */
  siblings: "The other Commander precons printed in the same set.",
} as const;
