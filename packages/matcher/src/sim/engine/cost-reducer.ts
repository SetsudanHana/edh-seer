/** PERMANENTS OF OURS THAT MAKE OUR SPELLS COST LESS (#1993): "Black spells you cast cost {1} less to cast", from the moment one is out until it leaves (CR 611.3a, CR 611.3b), each of them, and all that are out added up (CR 601.2f).
 *  Only the generic mana of a cost falls, never below none (CR 118.7a, CR 601.2f); what a commander costs more for each earlier cast (CR 903.8) is generic and there before the reduction. The mana value stays what it is (CR 202.3).
 *  WHAT IS READ: a static line that is one sentence, "<kind> spells you cast cost {N} less to cast" or the same said of every player's, whose every word is one of the sentence's own or names what the card form's filter asks for. A word nobody claims (first, during, if, for each, from, target) leaves the line unread: never wider than it is printed. The type a card has us choose is the deck's (`deck-type.ts`).
 *  CEILING: not read: a card's own "this spell costs less", affinity, delve, convoke and improvise, a colored reduction ("{W}{U}{B}{R}{G} less"), a card type we choose (Cloud Key), the first spell of a turn, a count, a condition, a spell cast from elsewhere than the hand, one with a keyword or a target. Each is a spell that costs more here than at a table. Measured 2027-01-01 over the 277 decks: of 298 slots of cards that can make our spells cheaper 212 run; 19 more are read and do not run for their other half (Ugin, the Ineffable 7); 67 are not read, the most of them Cloud Key and Morophon (5 each). 170 slots print a "costs less" of their own, 53 affinity, delve, convoke or improvise.
 *  Pure and browser-safe. */
import type { Clause } from "@edh-seer/tagger/segment";
import type { SubjectFilter, Unit } from "@edh-seer/tagger/schema";
import type { DeckCard } from "../../types.js";
import { castableManaCost } from "../../split-cost.js";
import { askable, spellFacts } from "./more-triggers.js";
import { filterGaps, objectSatisfies } from "./object.js";
import { perCard } from "./per-card.js";
import { dropParens } from "./unit-gaps.js";

/** `n` generic mana less for each spell of ours `of` describes. */
export interface CostCut { n: number; of: SubjectFilter }

/** What a unit may leave unread: that it is a cost change, and what is read of its filter here. */
const MAY_LACK: ReadonlySet<string> = new Set(["op: cost-modify", "later: choice", "filter: chosenKind", "filter: chosenType", "filter: historic", "filter: anyOf"]);
const LINE = /^(.+) costs? \{([1-9])\} less to cast\.$/;
const SIZE = / with (power|toughness|mana value) (\d+) or (greater|less)\b/;
/** A line that takes toughness from creatures of ours. */
const SHRINKS = /\bcreatures (?:you control )?get [+-]\d+\/-[1-9]/i;
/** The words of the sentence itself. */
const PLAIN: ReadonlySet<string> = new Set(["each", "spell", "spells", "you", "cast", "and", "or", "a", "an", "that's"]);
const COLOUR: Readonly<Record<string, string>> = { white: "W", blue: "U", black: "B", red: "R", green: "G", colorless: "C" };
const TYPES: ReadonlySet<string> = new Set(["artifact", "battle", "creature", "enchantment", "instant", "planeswalker", "sorcery"]);
const list = (x: string | readonly string[] | undefined): readonly string[] => (x === undefined ? [] : typeof x === "string" ? [x] : x);

/** Does each word say what the filter asks, and the filter ask nothing that no word says? `words`: those of the kind alone. */
function sameKind(words: readonly string[], f: SubjectFilter, chosen: boolean): boolean {
  const colours: string[] = [], types: string[] = [], subtypes: string[] = [];
  let historic = false, legendary = false, not = false;
  for (const w of words) {
    if (PLAIN.has(w)) continue;
    if (w in COLOUR) colours.push(COLOUR[w]!);
    else if (TYPES.has(w)) types.push(w);
    else if (w === "noncreature") not = true;
    else if (w === "historic") historic = true;
    else if (w === "legendary") legendary = true;
    else subtypes.push(w);
  }
  const same = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((x) => b.includes(x));
  const asked = list(f.subtype).map((x) => x.toLowerCase());
  // (A list of every other type stands beside "not a creature" in the card form.)
  return same(colours, list(f.colors)) && same(not ? ["creature"] : [], list(f.notType)) && (not ? types.length === 0 : same(types, list(f.type)))
    && (chosen ? subtypes.length === 0 && asked.length === 1 : same(subtypes, asked)) && historic === (f.historic === true) && legendary === (f.legendary === true);
}

/** The reduction a static line of the card gives the spells we cast, or undefined. */
export function cutOf(dc: DeckCard, u: Unit, seg: Clause): CostCut | undefined {
  const s = u.steps[0], ids = s?.abilities ?? [];
  if (u.kind !== "static" || seg.kind !== "ability" || (u.face ?? 0) > 0 || u.cost !== undefined || u.limits !== undefined || u.modes !== undefined || u.steps.length !== 1 || s!.op !== "other" || s!.verb !== "cost-modify" || ids.length !== 1 || !u.read.unread.every((r) => MAY_LACK.has(r))) return undefined;
  const a = dc.tags!.abilities[ids[0]!], was = a?.effect.subject, m = LINE.exec(dropParens(seg.text).trim().toLowerCase());
  if (m === null || a?.effect.kind !== "cost-reduction" || was === undefined || was === null || a.reduces?.self === true || a.reduces?.mana !== `{${m[2]!}}`) return undefined;
  // "Blue spells and red spells": one reduction for a spell of either colour.
  const { anyOf, scope: _s, control, token: _t, ...bareOf } = was, rest = bareOf as SubjectFilter;
  const own: SubjectFilter = anyOf === undefined ? rest : anyOf.every((x) => Object.keys(x).join() === "colors") && rest.colors === undefined ? { ...rest, colors: anyOf.flatMap((x) => x.colors!) } : was;
  // Which spells in number and size, and whose.
  let kind = m[1]!;
  const size = SIZE.exec(kind), chosen = kind.includes(" of the chosen type"), stats = own.stats ?? [];
  if (stats.length !== (size === null ? 0 : 1)) return undefined;
  if (size !== null) { const p = stats[0]!; if (p.metric !== size[1]!.replace(" ", "-") || p.value !== Number(size[2]) || p.op !== (size[3] === "greater" ? "gte" : "lte")) return undefined; kind = kind.replace(SIZE, ""); }
  kind = kind.replace(" of the chosen type", "");
  const words = kind.split(/[\s,]+/), ours = / you cast\b/.test(kind);
  if (!/\bspells?\b/.test(kind) || control !== (ours ? "you" : "any")) return undefined;
  const asks = askable(["cast"], own), { type, ...bare } = own;
  if (filterGaps(asks).length > 0 || !sameKind(words, type === "spell" ? bare : own, chosen)) return undefined;
  // ONE THAT MAKES OUR CREATURES SMALLER TOO (Heartless Summoning) kills those of toughness 1, which the engine keeps.
  return SHRINKS.test(dc.card.oracleText ?? "") ? undefined : { n: Number(m[2]), of: asks };
}

const asSpell = perCard((dc) => spellFacts(dc));
/** Is the card, as the spell it is cast as, one the reduction is for? Each object it may be has to be (`spellFacts`). */
export const describes = (cut: CostCut, dc: DeckCard): boolean => asSpell(dc).every((f) => objectSatisfies(cut.of, f));

/** The generic mana of the cost the engine casts the card for, each {X} at 1. {S} is no generic mana, and {2/W} is paid as its colour. */
export const genericOf = (dc: DeckCard): number => (castableManaCost(dc.card)?.match(/\{(?:\d+|X)\}/gi) ?? []).reduce((n, x) => n + (/x/i.test(x) ? 1 : Number(x.slice(1, -1))), 0);
/** How much of `less` the cost of the card takes off, with so much `tax` on it. */
export const lessBy = (dc: DeckCard, tax: number, less: number): number => Math.min(less, genericOf(dc) + tax);

/** TESTS ONLY: every cast, as it is made: what it is paid, what it would be with no reduction (`full`), and the permanents out that describe it, read off the battlefield anew and not from the sums the game keeps (`legacy.ts` throws where the two differ). `at`: its place among the casts of the run. */
export interface CutCast { trial: number; turn: number; card: string; mv: number; paid: number; full: number; out: string[]; at: number }
export const cutCheck: { on: boolean; casts: number; cut: number; seen?: (c: CutCast) => void } = { on: false, casts: 0, cut: 0 };
