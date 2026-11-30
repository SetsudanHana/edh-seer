/** ONE PLAIN LINE PER SECTION OF A CARD PAGE (#1868), under its heading. Touch has no hover, so the line is what a tooltip would have said.
 *
 *  ONE MODULE FOR BOTH READERS: the served HTML (`inject.ts`, inside a Cloudflare Function) and the React page (`CardPage.tsx`, `EngineReading.tsx`) print these strings and no others,
 *  so a crawler and a reader cannot be told two things. Imports nothing: a Function's tsconfig has no node types.
 *
 *  NOT HERE, because they carry a glossary of their own: "Our read of the card" (`read-block.ts`, #1864) and "Similar cards" (its own intro).
 *  Plain words, attributed to "our rules", no verdict words: the ban test counts every line.
 *  A LINK is explained where it is first used: one card makes something happen that the other cares about (the phone review could not parse "edge"). */
export const CARD_GLOSSARY = {
  /** Under "What it does in a deck": the sentence below it is count-only and uses these three terms. */
  whatItDoes: "How often it can happen, what it costs, and what it makes, as our rules read the card's text.",
  /** Under "How we read this card". */
  howWeRead: "The card's own lines of rules text, and under each one what our rules read it as causing or caring about.",
  /** Under "Works well with", and the map and list below it. */
  worksWith: "Cards linked to this one: one of them makes something happen that the other cares about. Links that few other cards make are listed first. Pick a card, on the map or in the list, to preview it here.",
} as const;
