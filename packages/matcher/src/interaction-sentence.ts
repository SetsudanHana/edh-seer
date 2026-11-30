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

/** WHAT A CARD PAGE RECORD CARRIES for a FOG (`CardPageRecord.fog`, #1886, owner 2026-11-30): prevention of combat damage (or of all damage) at whole-combat or whole-source scale.
 *  Compact, written only on a card that is one. The words are the printed ones: nothing here is a generalisation of the card.
 *  - `says`: the predicate up to the time, quoted from the printed prevention sentence ("prevents all combat damage that would be dealt to you and creatures you control").
 *  - `when`: how long, from THAT sentence ("this turn", "until your next turn"), or "for as long as it is on the battlefield" for a static ability that prints none.
 *  - `sym`: the prevention names nobody, so it protects every player and creature alike, opponents included (Fog, Holy Day): the sentence says so.
 *  - `note`: what the printed words mean when that is not obvious ("so all damage to you is prevented", CR 702.16j, for protection from everything).
 *  - `how`: the suffix that says when or how often, from the ability's cost or trigger: ", once, by sacrificing itself", ", each time you activate it by tapping it", ", when it enters".
 *  - `buyback`, `flashback`: the printed cost of a spell that prevents and can be cast again (Constant Mists, Moment's Peace), as plain words, no braces.
 *  - `who`, `scale`: WHO is protected and HOW MUCH, in a form a later ordering unit can read (one-sided beats symmetric; all combat damage beats one creature's). `often`: "once" for a use-once fog,
 *    "each" for a repeatable one, absent for a spell or a trigger. NOT worded on the page beyond what `says` already says. */
export type FogWho = "all" | "you" | "you+" | "players" | "opponents" | "creature" | "permanent";
export type FogScale = "combat" | "damage" | "creature" | "permanent" | "everything";
export interface FogWire { says: string; when?: string; sym?: true; note?: string; how?: string; buyback?: string; flashback?: string; who: FogWho; scale: FogScale; often?: "once" | "each" }

/** "Fog prevents all combat damage that would be dealt this turn, for every player and creature, opponents included.", "Maze of Ith prevents all combat damage that would be dealt to and by target attacking creature this turn,
 *  each time you activate it by tapping it.", "Teferi's Protection gives you protection from everything until your next turn, so all damage to you is prevented." */
export function fogSentence(name: string, f: FogWire): string {
  const tail = `${f.when === undefined ? "" : ` ${f.when}`}${f.sym === true ? ", for every player and creature, opponents included" : ""}${f.note ?? ""}${f.how ?? ""}.`;
  return `${name} ${f.says}${tail}${f.buyback === undefined ? "" : ` It has buyback (${f.buyback}), so it can be cast again.`}${f.flashback === undefined ? "" : ` It has flashback (${f.flashback}), so it can be cast a second time from the graveyard.`}`;
}
