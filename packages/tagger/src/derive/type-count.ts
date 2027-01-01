/** HOW MANY PERMANENTS OF A KIND WE CONTROL (#1993), as a number a clause is asked for: "for each creature you control", "the number of Elves you control", "for each green creature you control", "for each creature you control with power 4 or greater", "for each creature you control with a +1/+1 counter on it".
 *
 *  THE PHRASE IS READ WHOLE OR NOT AT ALL: every word of it is on the lists below. What is not, and stays unread with the words the clause had: a count of what anybody controls ("on the battlefield"), of what is tapped, attacking, equipped, modified or has a counter of any kind but +1/+1 (or "two or more" of them), of names, colours or powers that differ, a power or toughness of any other kind than "N or greater", two kinds joined, half or twice a number.
 *  WHAT IT MEANS IS A FILTER (`SubjectFilter`), which the reader that plays the game asks of each permanent.
 *  "THE TYPE CHOSEN" (`chosen`): "Choose a creature type. Draw a card for each permanent you control of that type." The choice is made as the clause resolves and is for that count alone, so the filter says `chosenType`, and the reader that plays the game settles which type it is. */
import type { SubjectFilter } from "../schema.js";
import { singulars } from "./subject.js";
import { SUBTYPES } from "./subtypes.js";

const TYPES: ReadonlySet<string> = new Set(["artifact", "battle", "creature", "enchantment", "land", "planeswalker", "permanent"]);
const COLOUR: Readonly<Record<string, string>> = { white: "W", blue: "U", black: "B", red: "R", green: "G" };
const POWER = / with power (\d{1,2}) or greater$/;
const COUNTER = / with (?:a \+1\/\+1 counter|(?:one or more )?\+1\/\+1 counters) on (?:it|them)$/;
const OF_THAT_TYPE = / of (?:that|the chosen) type(?= you control$|$)/;

/** The permanents the noun phrase counts, or undefined. `chosen`: a creature type was chosen just before. */
export function typeCountOf(phrase: string, chosen = false): SubjectFilter | undefined {
  let t = phrase.trim();
  const power = POWER.exec(t), grown = COUNTER.test(t), that = chosen && OF_THAT_TYPE.test(t);
  if (power !== null) t = t.replace(POWER, "");
  if (grown) t = t.replace(COUNTER, "");
  if (that) t = t.replace(OF_THAT_TYPE, "");
  if (!t.endsWith(" you control")) return undefined;
  const words = t.slice(0, -" you control".length).split(" "), f: SubjectFilter = { control: "you", token: null }, types: string[] = [], notTypes: string[] = [];
  let kind = false;
  words.forEach((w, i) => {
    const lower = w.toLowerCase(), last = i === words.length - 1;
    // What stands before the noun.
    if (!last && lower === "other" && i === 0) f.other = true;
    else if (!last && lower === "nontoken") f.token = false;
    else if (!last && lower === "legendary" && f.legendary === undefined) f.legendary = true;
    else if (!last && lower === "basic" && f.basic === undefined) f.basic = true;
    else if (!last && lower === "snow" && f.snow === undefined) f.snow = true;
    else if (!last && COLOUR[lower] !== undefined && f.colors === undefined && f.notColors === undefined) f.colors = [COLOUR[lower]!];
    // No colour at all.
    else if (!last && lower === "colorless" && f.colors === undefined && f.notColors === undefined) f.notColors = Object.values(COLOUR);
    else if (!last && lower === "nonland") notTypes.push("land");
    // "Creature tokens", "Treasure tokens": the noun is the word before.
    else if (last && /^tokens?$/.test(lower) && i > 0) f.token = true;
    else {
      const one = singulars(lower).find((x) => TYPES.has(x)), sub = one !== undefined ? undefined : singulars(lower).find((x) => SUBTYPES.has(x));
      if (one !== undefined) { types.push(one); kind = true; } else if (sub !== undefined && f.subtype === undefined) { f.subtype = sub; kind = true; } else notTypes.push("?");
    }
  });
  if (!kind || notTypes.includes("?") || (types.length > 1 && types.includes("permanent"))) return undefined;
  if (types.length === 1) f.type = types[0]!; else if (types.length > 1) f.allTypes = types;
  if (notTypes.length > 0) f.notType = notTypes;
  if (power !== null) f.stats = [{ metric: "power", op: "gte", value: Number(power[1]) }];
  if (grown) f.counter = "+1/+1";
  if (that) { f.chosenType = true; f.chosenKind = "creature-type"; }
  return f;
}
