/** ONE PLAIN LINE PER SECTION OF A CARD PAGE (#1868), under its heading. Touch has no hover, so the line is what a tooltip would have said.
 *
 *  ONE MODULE FOR BOTH READERS: the served HTML (`inject.ts`, inside a Cloudflare Function) and the React page (`CardPage.tsx`, `EngineReading.tsx`) print these strings and no others,
 *  so a crawler and a reader cannot be told two things. Imports only `card-edges.ts`, itself a leaf: a Function's tsconfig has no node types.
 *
 *  NOT HERE, because they carry a glossary of their own: "Our read of the card" (`read-block.ts`, #1864) and "Similar cards" (its own intro).
 *  Plain words, attributed to "our rules", no verdict words: the ban test counts every line.
 *  A LINK is explained where it is first used: one card makes something happen that the other cares about (the phone review could not parse "edge"). */
import { COMMANDERS_GLOSSARY, PARTNERS_GLOSSARY } from "./card-edges.js";

export const CARD_GLOSSARY = {
  /** Under "What it does in a deck": the sentence below it is count-only and uses these three terms. */
  whatItDoes: "How often it can happen, what it costs, and what it makes, as our rules read the card's text.",
  /** Under "How we read this card". */
  howWeRead: "The card's own lines of rules text, and under each one what our rules read it as causing or caring about.",
  /** Under "Cards it shares an edge with" (#1910), and the map and list below it. */
  worksWith: PARTNERS_GLOSSARY,
  /** Under "Commanders it has an edge with" (#1910): what an edge is, and what the count beside a commander counts. */
  commanders: COMMANDERS_GLOSSARY,
} as const;
