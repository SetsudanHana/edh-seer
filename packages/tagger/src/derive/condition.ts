/** A CONDITION ON A TRIGGER OR ON AN ABILITY (#1993): "..., if you control no Snakes, ..." after an event (the intervening if, CR 603.4) and "Activate only if you have the city's blessing" (CR 602.5), each as one `HeaderIf`. ONE CLOSED LIST for both: the words whole, or undefined. What `parseGate` and a count of spells read stays with them (`ifOf`, trigger-form.ts), and `parseGate` learns none of these: a mana line's gate of a new kind would move every estimate that reads one.
 *  Only ours: our permanents, hand, graveyard, life and turn. A condition about "that player", an opponent or any graveyard, and one that is two conditions, is on no list.
 *
 *  THE CLAUSE AROUND THE CONDITION (`conditionedOf`): what the residue check cannot place beside it, each from its own closed list, and the whole clause or nothing.
 *   - "At the beginning of each upkeep / each end step" with a condition is that step of OUR turn (it triggers as each one's begins, CR 603.2b); the other players' are left out and named. It only makes tokens or draws, so that says too little and never too much.
 *   - "This land or another land you control enters" is "a land you control enters": the permanent is one itself.
 *   - A haste the tokens gain and an attack they must make: nobody attacks. An offer to make the tokens copies of one is not taken. What each opponent loses, and a card more behind a second condition, are left out: each named.
 *   - "Create that many" after "five or more Deserts" is their number; "draw cards equal to the difference" after "fewer than seven cards in hand" is up to seven. */
import { withoutAbilityWord } from "../grammar/preamble.js";
import type { CountedReading, HeaderIf, Step, SubjectFilter, TriggerHeader } from "../schema.js";
import { graveyardTakeOf } from "./graveyard-take.js";
import { singulars } from "./subject.js";
import { SUBTYPES } from "./subtypes.js";
import { TYPE_WORDS } from "./trigger-header.js";

const COUNT: Readonly<Record<string, number>> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const num = (w: string): number | undefined => (/^\d{1,2}$/.test(w) ? Number(w) : Object.hasOwn(COUNT, w.toLowerCase()) ? COUNT[w.toLowerCase()] : undefined);
/** A card type or a subtype, singular and lower case. */
const nounOf = (w: string): string | undefined => { const l = w.toLowerCase(); return TYPE_WORDS.has(l) || SUBTYPES.has(l) ? l : singulars(l).find((x) => TYPE_WORDS.has(x) || SUBTYPES.has(x)); };
/** Keyword abilities a token can be made with that a condition asks for. */
const KEYWORDS: ReadonlySet<string> = new Set(["decayed"]);

const NONE = /^you (?:control no|don['’]t control an?) ([a-z-]+)(?: with ([a-z]+))?$/i;
const TOUGH = /^you control a creature with toughness (\d{1,2}) or greater$/i, COUNTERED = /^you control another ([a-z]+) with a (\+1\/\+1) counter on it$/i;
const NAMES = /^you control ([a-z]+) or more lands with different names$/i, HAND = /^you have (?:(no)|([a-z]+) or more|fewer than (seven)) cards in (?:your )?hand$/i;
const LIFE = /^you have at least (\d{1,2}) life more than your starting life total$/i, GAINED = /^you(?:['’]ve)? gained (?:([a-z0-9]+) or more )?life this turn$/i;
const YARD = /^(?:there are|you have) ([a-z]+) or more (?:(creature) )?cards in your graveyard$/i, KINDS = /^there are ([a-z]+) or more card types among cards in your graveyard$/i;
const ENTERED = /^(an?|another) ([a-z]+) entered the battlefield under your control this turn$/i, DIED = /^(an?|another) ([a-z]+) died under your control this turn$/i;
const SAID: Readonly<Record<string, Exclude<HeaderIf, { text: string }> | Record<string, unknown>>> = {
  "you have the city's blessing": { kind: "blessing" },
  "you created a token this turn": { kind: "happened", what: "token" },
  "a card left your graveyard this turn": { kind: "happened", what: "left-graveyard" },
  "you put a counter on a creature this turn": { kind: "happened", what: "counter", nouns: ["creature"] },
  "it doesn't have the same name as another creature you control or a creature card in your graveyard": { kind: "unique" },
};
type On = HeaderIf extends infer H ? (H extends HeaderIf ? Omit<H, "text"> : never) : never;
/** The condition the words say, or undefined. */
export function conditionOf(raw: string): HeaderIf | undefined {
  const text = raw.trim(), key = text.toLowerCase().replace(/’/g, "'"), is = (x: On): HeaderIf => ({ ...x, text }) as HeaderIf;
  if (Object.hasOwn(SAID, key)) return is(SAID[key] as On);
  let m = NONE.exec(text);
  if (m !== null) {
    const noun = nounOf(m[1]!), keyword = m[2]?.toLowerCase();
    return noun === undefined || (keyword !== undefined && !KEYWORDS.has(keyword)) ? undefined : is({ kind: "control", need: 1, nouns: [noun], none: true, ...(keyword === undefined ? {} : { keyword }) });
  }
  if ((m = TOUGH.exec(text)) !== null) return is({ kind: "control", need: 1, nouns: ["creature"], minToughness: Number(m[1]) });
  if ((m = COUNTERED.exec(text)) !== null) return nounOf(m[1]!) === "creature" ? is({ kind: "control", need: 1, nouns: ["creature"], other: true, counter: m[2]! }) : undefined;
  if ((m = HAND.exec(text)) !== null) { const need = m[2] === undefined ? undefined : num(m[2]); return m[1] !== undefined ? is({ kind: "hand", most: 0 }) : m[3] !== undefined ? is({ kind: "hand", most: 6 }) : need === undefined ? undefined : is({ kind: "hand", need }); }
  if ((m = LIFE.exec(text)) !== null) return is({ kind: "life", over: Number(m[1]) });
  if ((m = NAMES.exec(text)) !== null) { const need = num(m[1]!); return need === undefined ? undefined : is({ kind: "names", need }); }
  if ((m = GAINED.exec(text)) !== null) { const need = m[1] === undefined ? 1 : num(m[1]); return need === undefined ? undefined : is({ kind: "gained", need }); }
  if ((m = YARD.exec(text)) !== null) { const need = num(m[1]!); return need === undefined ? undefined : is({ kind: "yard", need, ...(m[2] === undefined ? {} : { types: ["creature"] }) }); }
  if ((m = KINDS.exec(text)) !== null) { const need = num(m[1]!); return need === undefined ? undefined : is({ kind: "yard", need, kinds: true }); }
  const entered = ENTERED.exec(text), died = entered === null ? DIED.exec(text) : null, x = entered ?? died;
  if (x === null) return undefined;
  const noun = nounOf(x[2]!);
  return noun === undefined ? undefined : is({ kind: "happened", what: entered !== null ? "entered" : "died", nouns: [noun], ...(x[1]!.toLowerCase() === "another" ? { other: true as const } : {}) });
}

const EACH = /^At the beginning of each (upkeep|end step), if /i, UNION = /^Whenever this land or another land you control enters, if /i, ON_CAST = /^When you cast this spell, if ([^,.]+), /i;
/** Every sentence that may stand after the effect, whole, with what is left out by leaving it. */
const RIDERS: readonly (readonly [RegExp, string])[] = [
  [/^(?:That token gains|Those tokens gain) haste until end of turn(?: and attacks? this combat if able)?$/, "haste, and nobody attacks"], [/^They gain haste$/, "haste, and nobody attacks"], [/^That token attacks this combat if able$/, "haste, and nobody attacks"],
  [/^Then if you control eight or more artifacts, each opponent loses life equal to that card's power$/, "life each opponent loses"],
  [/^If that enchantment is an Aura, you may attach it to the token$/, "an Aura put on the token, and nobody attacks"],
  [/^Then if you control six or more Humans, draw a card$/, "a card more with six Humans"],
];
const DONT = /, if you don['’]t control an? /i, UNIQUE = /, if it doesn['’]t have the same name as /i;
const OFFER = [/^Then you may choose a token you control$/, /^If you do, each other token you control becomes a copy of that token$/] as const;
const THAT_MANY = "create that many ", DIFFERENCE = "draw cards equal to the difference";
/** What a step read as ours alone may do: no more than that it does it too seldom. */
const HELPS = (s: Step): boolean => s.op === "create" || s.op === "draw";

export interface Conditioned extends Pick<CountedReading, "steps" | "beside"> {
  plain: string; as?: Step[]; header?: TriggerHeader;
  /** The steps are the unit's own, each judged with what the records say of it, but for a number this file read (`[the unit's, the one judged in its place]`). */
  own?: true; like?: readonly (readonly [Step, Step])[];
  /** The header is not the one the unit's trigger was made from, so that one is not asked. */
  loose?: true;
}
/** The reading of the triggered clause `text`, whose steps are `own`, or undefined: as `fromHandOf` gives it. Undefined too where nothing of it needs this file. */
export function conditionedOf(text: string, own: readonly Step[]): Conditioned | undefined {
  let t = withoutAbilityWord(text).trim();
  if (!t.endsWith(".")) return undefined;
  const beside: string[] = [];
  // Cast with the hand at less than seven: the spell has left it (CR 601.2a). The trigger is the spell's own, on the stack (CR 113.6).
  const cast = ON_CAST.exec(t), at = cast === null ? undefined : conditionOf(cast[1]!);
  if (cast !== null) return at?.kind === "hand" && at.most === 6 && t.slice(cast[0].length) === `${DIFFERENCE}.` ? { steps: [{ op: "draw", amount: { count: "to-seven" } }], as: [{ op: "draw", amount: { fixed: 3 } }], plain: "At the beginning of your upkeep, draw three cards.", header: { events: ["cast"], self: true, if: at } } : undefined;
  const each = EACH.exec(t), union = UNION.test(t);
  if (each !== null) { t = `At the beginning of your ${t.slice("At the beginning of each ".length)}`; beside.push("the steps of other players' turns"); }
  if (union) t = `Whenever a land you control enters, if ${t.slice(t.indexOf(", if ") + 5)}`;
  // "If you don't" opens what is said of an offer, so the condition is put in the words "you control no" has. The name asked of the creature is on the stored subject too (`uniqueName`), so that one is not asked.
  const not = DONT.test(t), unique = UNIQUE.test(t);
  if (not) t = t.replace(DONT, ", if you control no ");
  const said = t.slice(0, -1).split(". "), offered = said.length === 3 && OFFER.every((x, i) => x.test(said[i + 1]!)), rider = said.length !== 2 ? undefined : RIDERS.find(([x]) => x.test(said[1]!));
  if (said.length > 1 && !offered && rider === undefined) return undefined;
  if (offered) beside.push("the other tokens as copies of one"); else if (rider !== undefined) beside.push(rider[1]);
  const first = said[0]!, comma = first.indexOf(", if "), end = comma < 0 ? -1 : first.indexOf(", ", comma + 5), on = end < 0 ? undefined : first.slice(comma + 5, end), does = end < 0 ? "" : first.slice(end + 2);
  const more = { ...(beside.length === 0 ? {} : { beside }), ...(each !== null || union || unique ? { loose: true as const } : {}) }, plain = `${first}.`;
  if (does === DIFFERENCE) { const c = conditionOf(on!); return said.length === 1 && c?.kind === "hand" && c.most === 6 ? { steps: [{ op: "draw", amount: { count: "to-seven" } }], as: [{ op: "draw", amount: { fixed: 3 } }], plain: `${first.slice(0, end + 2)}draw three cards.`, ...more } : undefined; }
  if (rider?.[1] === "life each opponent loses") { const back = graveyardTakeOf(plain, "triggered"); return back === undefined ? undefined : { steps: back.steps, as: back.as, plain: back.plain, ...more }; }
  // A second draw is the rider's own step: the unit's last.
  const kept = own.filter((s) => s.op !== "other").slice(0, rider?.[1] === "a card more with six Humans" ? -1 : undefined);
  if (kept.length === 0 || !kept.every(HELPS) || (beside.length === 0 && !union && !not && !unique)) return undefined;
  if (!does.startsWith(THAT_MANY)) return own.some((s) => s.op === "other") && rider === undefined && !offered ? undefined : { steps: kept, own: true, plain, ...more };
  const many = / or more ([A-Z][a-z]+)$/.exec(on!), noun = many === null ? undefined : nounOf(many[1]!);
  if (noun === undefined || !SUBTYPES.has(noun) || kept.length !== 1) return undefined;
  const count: SubjectFilter = { control: "you", token: null, subtype: noun }, { unread: _u, amount: _a, ...step } = kept[0]!;
  return { steps: [{ ...step, amount: { count } }], own: true, like: [[kept[0]!, { ...step, amount: { fixed: 2 } }]], plain: `${first.slice(0, end + 2)}create two ${does.slice(THAT_MANY.length)}.`, ...more };
}
/** CR 614.10, 504: "Skip your draw step." is a whole ability of ours. */
export const SKIPS_DRAW = /^Skip your draw step\.$/;
