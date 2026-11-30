/** ONE PLAIN LINE PER SECTION OF A PRECON PAGE (#1868). Same rules as `card-glossary.ts`: one module for the served HTML and the React page, plain words attributed to "our rules", no verdict words. */
export const PRECON_GLOSSARY = {
  /** Under "Main theme": the figure beside it. */
  theme: "Main theme: the tag that most of this deck's cards are about, as our rules read their text.",
  /** Over the commander's map. */
  map: "The map shows the cards of this deck that share an edge with its commander: one makes something happen that the other cares about.",
  /** Under "What's in the box". */
  decklist: "Every card in this precon, grouped by type, with the number of copies when there is more than one.",
  /** Under "Other {set} precons". */
  siblings: "The other Commander precons printed in the same set.",
} as const;
