/** CYCLING (#1993; the option `cycling`; CR 702.29a: "Cycling [cost]" means "[Cost], Discard this card: Draw a card."), an ability used from the hand. What a card prints is read by derive (`CardTags.faces`); WHEN it is used is `cycleNow` in legacy.ts. */
import { parseCost, type Cost } from "../../goldfish.js";
import type { DeckCard } from "../../types.js";
import type { FaceKeyword } from "@edh-seer/tagger";
import { landOnly } from "./clause-exec.js";
import type { ClauseDef } from "./clauses.js";

/** A cycling ability of a card: its cost, and what it does once the card is discarded for it. `finds`: it searches for a land (CR 702.29e). */
export interface Cycler { cost: Cost; def: ClauseDef; finds: boolean }

/** A trigger of the card's own that cannot be declined and hits our board with the others' (Decree of Pain, Decree of Annihilation, Dismantling Wave): cycling the card would cost us more than a card. A "you may" is declined (Slice and Dice). */
const HITS_US = /when you cycle this card, (?:destroy all|all creatures get -)/i;

/** THE CYCLING ABILITY THE PILOT USES of a card, or undefined: the first on the face the card shows in the hand (a double-faced card's front, CR 712.6a). Two that search for the same cost are one search for either kind: which of them is used is the choice of the land (Valley Rannet).
 *  CEILING: not read, so the card is never cycled: a cost with an {X} (how much to pay is not ruled), a cost that is not mana (Street Wraith, Edge of Autumn: derive leaves no record), a trigger that hits us (`HITS_US`), a search for anything but a land (Wizardcycling, Slivercycling), and cycling another card gives it (Jo Grant, Rhet-Tomb Mystic, Tectonic Reformation, Homing Sliver).
 *  Not read either, so the card is cycled for its printed cost and only the card it draws is counted: what else its own "when you cycle this card" does (Slice and Dice), what other cards do "whenever you cycle" (Astral Drift; "cycle or discard" is heard as the discard), and the cards that change what cycling costs (Gavi, Nest Warden; Fluctuator; New Perspectives).
 *  Counted 2026-12-29 in card slots of the 277 decks: {X} 6, not mana 0, hits us 12, a card that gives cycling 2; its own trigger ignored 18, a card that changes the cost 3. */
export function cyclerOf(dc: DeckCard): Cycler | undefined {
  if (HITS_US.test(dc.card.oracleText ?? "")) return undefined;
  const card = dc.card.name, ways = (dc.tags?.faces?.find((f) => f.face === 0)?.keywords ?? []).filter((k) => k.name === "cycling" && (k.finds === undefined || landOnly(k.finds))) as Extract<FaceKeyword, { name: "cycling" }>[];
  const way = ways.find((k) => parseCost(k.cost) !== null);
  if (way === undefined) return undefined;
  const kinds = ways.filter((k) => k.cost === way.cost).flatMap((k) => (typeof k.finds?.subtype === "string" ? [k.finds.subtype] : []));
  const steps: ClauseDef["steps"] = way.finds === undefined ? [{ op: "draw", amount: { fixed: 1 } }]
    : [{ op: "search", amount: { fixed: 1 }, object: kinds.length > 1 ? { ...way.finds, subtype: kinds } : way.finds }, { op: "reveal" }, { op: "put", to: "hand" }, { op: "shuffle" }];
  return { cost: parseCost(way.cost)!, finds: way.finds !== undefined, def: { id: `${card}#cycling`, card, clause: 0, kind: "activated", listen: [], self: false, actor: undefined, steps, may: false } };
}
