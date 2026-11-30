/** ONE PLAIN LINE PER SECTION OF A CARD PAGE (#1868), under its heading. Touch has no hover, so the line is what a tooltip would have said.
 *
 *  ONE MODULE FOR BOTH READERS: the served HTML (`inject.ts`, inside a Cloudflare Function) and the React page (`CardPage.tsx`, `EngineReading.tsx`) print these strings and no others,
 *  so a crawler and a reader cannot be told two things. Imports nothing: a Function's tsconfig has no node types.
 *
 *  NOT HERE, because they carry a glossary of their own: "Our read of the card" (`read-block.ts`, #1864) and "Similar cards" (its own intro).
 *  Plain words, attributed to "our rules", no verdict words: the ban test counts every line.
 *  An EDGE is explained where it is first used: a link between two cards, one making something happen that the other cares about. */
export const CARD_GLOSSARY = {
  /** Under "What it does in a deck": the sentence below it is count-only and uses these three terms. */
  whatItDoes: "The job our rules read for this card. Repeats is how often it can happen, cost is what you pay each time you use it, and the last figure, where there is one, is what it makes for that cost.",
  /** Under "How we read this card". */
  howWeRead: "The card's own lines of rules text, and under each one what our rules read it as causing or caring about.",
  /** Under "Works well with", and the map and list below it. */
  worksWith: "Cards linked to this one by an edge: one of them makes something happen that the other cares about. Links only a few cards can make come first. Pick a card, on the map or in the list, to preview it here.",
} as const;
