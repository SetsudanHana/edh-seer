import { CARD_GLOSSARY } from "./card-glossary.js";

/** ONE PLAIN LINE PER SECTION OF A COMMANDER PAGE (#1868). Same rules as `card-glossary.ts`: one module for the served HTML and the React page, plain words attributed to "our rules", no verdict words.
 *  "Similar cards" keeps its own intro. */
export const COMMANDER_GLOSSARY = {
  /** Under "Pair with". */
  pairWith: "Cards this commander can lead a deck with, grouped by the rule that allows each pairing.",
  /** Under "How we read this card": the same section as the card page's. */
  howWeRead: CARD_GLOSSARY.howWeRead,
  /** Under "Works well with", and the map and list below it. */
  worksWith: "Cards linked to this commander by an edge: one of them makes something happen that the other cares about. Only cards a deck led by it could legally contain are counted, and links only a few cards can make come first. Pick a card, on the map or in the list, to preview it here.",
} as const;
