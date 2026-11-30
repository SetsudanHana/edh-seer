/** THE ONE SENTENCE A CARD PAGE SAYS FOR A THEFT (#1884), shared by the React page and the edge block so the two cannot differ.
 *
 *  ITS OWN FILE BECAUSE OF WHO IMPORTS IT: detection (`interaction-kind.ts`) reads a card's derived tags and its clauses; the browser and the Pages Function
 *  need only the words, and a Function bundle has a 1 MB limit (the reason `partner-shard.ts` is separate). Nothing here imports the engine. */

/** WHAT A CARD PAGE RECORD CARRIES for a theft (`CardPageRecord.theft`): compact, written only on a card that steals.
 *  - `what`: the stolen thing in player words, "a creature", "a creature an opponent controls", "every creature".
 *  - `until`: how long a TEMPORARY steal lasts ("end of turn", "your next turn"); absent on a lasting one.
 *  - `swap`: it is an exchange of control, not a theft outright. `back`: what the opponent gets in return, when the card says ("Gilded Drake", "an artifact or
 *    creature you control"); a swap with no `back` (Switcheroo: two target creatures) only says they trade. */
export interface TheftWire { what: string; until?: string; swap?: true; back?: string }

/** The sentence, in the words a player uses: "Control Magic takes control of a creature.", "Act of Treason takes control of a creature until end of turn.",
 *  "Gilded Drake takes control of a creature an opponent controls, and the opponent gets Gilded Drake." (the "opponent gets ..." wording of the Similar cards chips). */
export function theftSentence(name: string, t: TheftWire): string {
  if (t.swap === true && t.back === undefined) return `${name} trades control of ${t.what}.`;
  const until = t.until === undefined ? "" : ` until ${t.until}`;
  // A swap's duration covers BOTH halves, so it closes the sentence: "…, and the opponent gets all creatures you control, until end of turn".
  if (t.swap === true) return `${name} takes control of ${t.what}, and the opponent gets ${t.back}${until === "" ? "" : `,${until}`}.`;
  return `${name} takes control of ${t.what}${until}.`;
}
