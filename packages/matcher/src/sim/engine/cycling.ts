/** CYCLING AND WHAT ELSE IS USED FROM THE HAND (#1993; CR 702.29a: "Cycling [cost]" means "[Cost], Discard this card: Draw a card."), an ability used from the hand. What a card prints is read by derive (`CardTags.faces`); WHEN it is used is `cycleNow` in legacy.ts. */
import { parseCost, type Cost } from "../../goldfish.js";
import type { DeckCard } from "../../types.js";
import type { FaceKeyword } from "@edh-seer/tagger";
import type { Unit } from "@edh-seer/tagger/schema";
import { landOnly, unrunnable } from "./clause-exec.js";
import { compileClausesDetailed, type ClauseDef } from "./clauses.js";
import type { TypeCount } from "./counts.js";

/** A cycling ability of a card: its cost, and what it does once the card is discarded for it. `finds`: it searches for a land for the hand (CR 702.29e). `hand`: it is no cycling but another ability with such a cost (`handUseOf`); `less`: what makes it cheaper, and `costs` its cost with none of those out, one, two ... (`cost` is the first). */
export interface Cycler { cost: Cost; def: ClauseDef; finds: boolean; hand?: { less?: TypeCount; costs: readonly Cost[] } }

/** A trigger of the card's own that cannot be declined and hits our board with the others' (Decree of Pain, Decree of Annihilation, Dismantling Wave): cycling the card would cost us more than a card. A "you may" is declined (Slice and Dice). */
const HITS_US = /when you cycle this card, (?:destroy all|all creatures get -)/i;

/** ANOTHER ABILITY WHOSE COST IS MANA AND THE CARD ITSELF, DISCARDED (`CountedReading.from`, `derive/from-hand.ts`: Takenuma, Greater Tanuki), as the clause of the card it is: the engine runs its steps as those of any ability, or the card has none. Of the front face, as cycling. No card of the corpus prints both.
 *  The cost falls by {1} for each legendary creature we control (CR 601.2f), the generic mana alone (CR 118.7a). */
export function handUseOf(dc: DeckCard): Cycler | undefined {
  const u = (dc.tags?.units as readonly Unit[] | undefined)?.find((x) => x.counted?.from === "hand" && (x.face ?? 0) === 0);
  if (u === undefined) return undefined;
  const { counted, limits, ...rest } = u, { steps, less, beside } = counted!, mana = u.cost!.mana!, generic = less === undefined ? 0 : Number(/^\{(\d+)\}/.exec(mana)?.[1] ?? 0);
  if (limits !== undefined) return undefined;
  const as = { ...rest, cost: { mana }, steps, ...(beside === undefined ? {} : { beside }), read: { complete: true, unread: [] } } as Unit;
  const def = compileClausesDetailed({ ...dc, tags: { ...dc.tags!, units: [as] } }).defs[0], costs = Array.from({ length: generic + 1 }, (_, k) => parseCost(k === 0 ? mana : mana.replace(/^\{\d+\}/, generic === k ? "" : `{${generic - k}}`)));
  if (def === undefined || unrunnable(def) !== undefined || costs.some((c) => c === null)) return undefined;
  return { cost: costs[0]!, def, finds: false, hand: { ...(less === undefined ? {} : { less }), costs: costs as Cost[] } };
}

/** THE CYCLING ABILITY THE PILOT USES of a card, or undefined: the first on the face the card shows in the hand (a double-faced card's front, CR 712.6a). Two that search for the same cost are one search for either kind: which of them is used is the choice of the land (Valley Rannet).
 *  CEILING: not read, so the card is never cycled: a cost with an {X} (how much to pay is not ruled), a cost that is not mana (Street Wraith, Edge of Autumn: derive leaves no record), a trigger that hits us (`HITS_US`), a search for anything but a land (Wizardcycling, Slivercycling), and cycling another card gives it (Jo Grant, Rhet-Tomb Mystic, Tectonic Reformation, Homing Sliver).
 *  Not read either, so the card is cycled for its printed cost and only the card it draws is counted: what else its own "when you cycle this card" does (Slice and Dice), what other cards do "whenever you cycle" (Astral Drift; "cycle or discard" is heard as the discard), and the cards that change what cycling costs (Gavi, Nest Warden; Fluctuator; New Perspectives).
 *  Counted 2026-12-29 in card slots of the 277 decks: {X} 6, not mana 0, hits us 12, a card that gives cycling 2; its own trigger ignored 18, a card that changes the cost 3. */
export function cyclerOf(dc: DeckCard): Cycler | undefined {
  const own = handUseOf(dc);
  if (own !== undefined || HITS_US.test(dc.card.oracleText ?? "")) return own;
  const card = dc.card.name, ways = (dc.tags?.faces?.find((f) => f.face === 0)?.keywords ?? []).filter((k) => k.name === "cycling" && (k.finds === undefined || landOnly(k.finds))) as Extract<FaceKeyword, { name: "cycling" }>[];
  const way = ways.find((k) => parseCost(k.cost) !== null);
  if (way === undefined) return undefined;
  const kinds = ways.filter((k) => k.cost === way.cost).flatMap((k) => (typeof k.finds?.subtype === "string" ? [k.finds.subtype] : []));
  const steps: ClauseDef["steps"] = way.finds === undefined ? [{ op: "draw", amount: { fixed: 1 } }]
    : [{ op: "search", amount: { fixed: 1 }, object: kinds.length > 1 ? { ...way.finds, subtype: kinds } : way.finds }, { op: "reveal" }, { op: "put", to: "hand" }, { op: "shuffle" }];
  return { cost: parseCost(way.cost)!, finds: way.finds !== undefined, def: { id: `${card}#cycling`, card, clause: 0, kind: "activated", listen: [], self: false, actor: undefined, steps, may: false } };
}
