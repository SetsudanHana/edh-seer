/** AN ABILITY USED FROM THE HAND (#1993; CR 113.6j: one whose cost cannot be paid on the battlefield functions where it can be): "{3}{B}, Discard this card: ...", under the ability word Channel or none, in `Unit.counted` beside the reasons the unit keeps.
 *  The cost is mana and the card itself and nothing else, with no {X}. The effect is one of five, read whole or not at all: cards milled and then one of our graveyard back (`graveyard-take.ts`), a look at the top cards (`library-take.ts`), plain creature tokens, a basic land onto the battlefield, a draw.
 *  Two sentences may stand after it: "This ability costs {1} less to activate for each legendary creature you control" (`CountedReading.less`), and a haste the tokens gain, which is left out and named.
 *  Not read: a target of any kind (chosen before the card is discarded, CR 602.2b), damage, combat, a Treasure, a token with an ability, a land into the hand, and cycling itself, which has its own reader (`faceKeywords`). */
import type { CountedReading, Payment, Step, SubjectFilter } from "../schema.js";
import { graveyardTakeOf } from "./graveyard-take.js";
import { libraryTakeOf } from "./library-take.js";

const LESS = "This ability costs {1} less to activate for each legendary creature you control", HASTE = "They gain haste until end of turn";
/** The effects the residue check reads by itself, from the steps the unit has: each in these words alone. */
const PLAIN = [/^Create (?:a|two|three) \d\/\d [a-z]+ [A-Z][a-z]+ creature tokens?\.$/, /^Search your library for a basic (?:land|Plains|Island|Swamp|Mountain|Forest) card, put it onto the battlefield tapped, then shuffle\.$/, /^Draw (?:a card|two cards)\.$/];
const LEGENDS: SubjectFilter = { control: "you", token: null, type: "creature", legendary: true };

const ownCard = (c: Payment | undefined): boolean => {
  const gone = c?.discard;
  return c?.mana !== undefined && !/X/.test(c.mana) && Object.keys(c).every((k) => k === "mana" || k === "discard") && gone?.length === 1 && gone[0]!.amount === "1" && gone[0]!.subject.self === true;
};
/** The reading of the clause `text`, whose steps are `own`, or undefined. `plain`, `as`: as `libraryTakeOf` gives them; `own` true: the steps are the unit's. */
export function fromHandOf(text: string, cost: Payment | undefined, own: readonly Step[]): (Pick<CountedReading, "steps" | "beside" | "less" | "from"> & { plain: string; as?: Step[]; own?: true }) | undefined {
  const t = text.trim();
  if (!ownCard(cost) || !t.endsWith(".")) return undefined;
  const said = t.slice(0, -1).split(". "), less = said.at(-1) === LESS;
  if (less) said.pop();
  const haste = said.length > 1 && said.at(-1) === HASTE;
  if (haste) said.pop();
  const effect = `${said.join(". ")}.`, more = { from: "hand" as const, ...(less ? { less: LEGENDS } : {}), ...(haste ? { beside: ["haste"] } : {}) };
  if (PLAIN.some((x) => x.test(effect))) return { steps: own.filter((s) => !(haste && s.op === "other")), ...more, plain: effect, own: true };
  const take = haste ? undefined : libraryTakeOf(effect, "activated") ?? graveyardTakeOf(effect, "activated");
  return take === undefined || take.steps.some((s) => s.target === true || s.op === "search") ? undefined : { steps: take.steps, ...more, plain: take.plain, as: take.as };
}
