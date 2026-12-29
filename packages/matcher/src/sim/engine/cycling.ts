/** CYCLING (#1993; the option `cycling`; CR 702.29a: "Cycling [cost]" means "[Cost], Discard this card: Draw a card."), an ability used from the hand. What a card prints is read by derive (`CardTags.faces`); WHEN it is used is `cycleNow` in legacy.ts. */
import { parseCost, type Cost } from "../../goldfish.js";
import type { DeckCard } from "../../types.js";
import type { ClauseDef } from "./clauses.js";

/** A cycling ability of a card: its cost, and what it does once the card is discarded for it. */
export interface Cycler { cost: Cost; def: ClauseDef }

/** THE CYCLING ABILITY THE PILOT USES of a card, or undefined: the first that draws, on the face the card shows in the hand (a double-faced card's front, CR 712.6a).
 *  NOT READ, so the card is never cycled: a cost with an {X} (how much to pay is not ruled) and an ability that searches (CR 702.29e). */
export function cyclerOf(dc: DeckCard): Cycler | undefined {
  const front = dc.tags?.faces?.find((f) => f.face === 0)?.keywords ?? [], card = dc.card.name;
  for (const k of front) {
    const cost = k.name === "cycling" && k.finds === undefined ? parseCost(k.cost) : null;
    if (cost !== null) return { cost, def: { id: `${card}#cycling`, card, clause: 0, kind: "activated", listen: [], self: false, actor: undefined, steps: [{ op: "draw", amount: { fixed: 1 } }], may: false } };
  }
  return undefined;
}
