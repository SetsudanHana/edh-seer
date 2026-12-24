/** A TRIGGER HEADER READ TWICE (#1993, "more triggers" T1; CR 603.1: "[Trigger condition], [effect]"): is every word of "Whenever another nontoken creature you control enters," held by what the unit stores?
 *  `residue.ts` accepts a short list of plain headers. Any other one was `cond: trigger`, although the unit's abilities hold the qualifiers. This file says which of those are held WHOLE, and it asks two readers that do not share a line:
 *    1. THE TRIGGER GRAMMAR (`grammar/trigger.ts`) reads the header, and its reading (events, subject with every field, whose) is EQUAL to the stored one. A narrowing ("your second spell each turn"), an intervening "if", a limit or a blocker makes it unequal.
 *    2. THE WORDS: each word is one this file knows, every word is claimed by a field of the stored subject, and every field by a word. The grammar reads some headers wider than they print ("enchanted creature dies" is any creature's, "this creature or another Elf" drops the card), so its word alone is not enough.
 *  Anything else is false, and the unit keeps `cond: trigger`: a header is never guessed.
 *  CEILING: the words are a closed list (one determiner, the plain adjectives, a colour, card types, subtypes, "you control", one number on power, toughness or mana value). "One or more", an attached permanent, a zone ("from exile"), a state, a counter, "of the chosen type", a keyword and a list that mixes types with subtypes are not on it, so such a header stays unread although the subject may hold it. Measured 2026-12-24 at DERIVE 640 over the 33,133 derived rows: 1,837 units on 1,779 cards say their header is read whole, 6,303 units keep `cond: trigger`. */
import type { SubjectFilter, Unit } from "../schema.js";
import { printedPreamble } from "../grammar/preamble.js";
import { selfAsTilde } from "../grammar/self-as-tilde.js";
import { parseTrigger } from "../grammar/trigger.js";
import { interveningIfOf } from "./intervening-if.js";
import { SUBTYPES } from "./subtypes.js";

type StoredTrigger = { verbs: readonly string[]; subject: SubjectFilter };
type Whose = "you" | "opp" | "any";
const ACTOR_OF: Readonly<Record<Whose, string>> = { you: "you", opp: "each-opponent", any: "each-player" };

/** What an object does, as printed after its subject: the event, and whose the object is when the words say it. */
const OBJECT_EVENTS: readonly [RegExp, string, Whose?][] = [
  [/^enters(?: the battlefield)?$/, "enters"],
  [/^enters(?: the battlefield)? under your control$/, "enters", "you"],
  [/^dies$/, "dies"],
  [/^is put into a graveyard from the battlefield$/, "dies"],
  [/^is put into your graveyard from the battlefield$/, "dies", "you"],
  [/^leaves the battlefield$/, "leaves"],
];
/** What a player does to an object. */
const PLAYER_EVENTS: Readonly<Record<string, string>> = { cast: "cast", casts: "cast", play: "land-play", plays: "land-play", sacrifice: "sacrifice", sacrifices: "sacrifice", discard: "discard", discards: "discard" };
const PLAYERS: readonly [string, Whose][] = [["you ", "you"], ["a player ", "any"], ["an opponent ", "opp"]];
const LIFE_EVENTS: Readonly<Record<string, string>> = { "gain life": "gain-life", "gains life": "gain-life", "lose life": "lose-life", "loses life": "lose-life", "draw a card": "draw", "draws a card": "draw", "discard a card": "discard", "discards a card": "discard" };
/** "Each upkeep", "the end step": whose step it is. */
const STEP_HEADER = /^at the beginning of (your|each|the|each player's|each opponent's) (upkeep|end step)$/i;
const STEP_WHOSE: Readonly<Record<string, Whose>> = { your: "you", each: "any", the: "any", "each player's": "any", "each opponent's": "opp" };

export const TYPE_WORDS: ReadonlySet<string> = new Set(["artifact", "battle", "creature", "enchantment", "instant", "land", "planeswalker", "sorcery", "permanent"]);
const COLOR_WORDS: Readonly<Record<string, string>> = { white: "W", blue: "U", black: "B", red: "R", green: "G" };
const FLAG_WORDS: Readonly<Record<string, readonly [keyof SubjectFilter, boolean]>> = { token: ["token", true], nontoken: ["token", false], legendary: ["legendary", true], nonlegendary: ["legendary", false], basic: ["basic", true], nonbasic: ["basic", false], snow: ["snow", true], historic: ["historic", true] };
const STAT_TAIL = / with (power|toughness|mana value) (\d+) or (greater|less)$/;

const listOf = (v: unknown): string[] => (v === undefined || v === null ? [] : Array.isArray(v) ? v.map(String) : [String(v)]).map((x) => x.toLowerCase());
const has = (v: unknown): boolean => v !== undefined && v !== null && !(Array.isArray(v) && v.length === 0);
const sameSet = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((x) => b.includes(x));
/** One subject as text: its fields in order, what is absent left out. */
export const canonical = (s: SubjectFilter): string => JSON.stringify(Object.fromEntries(Object.entries(s).filter(([, v]) => v !== undefined && v !== null).sort(([a], [b]) => (a < b ? -1 : 1))));

/** ARE THE WORDS OF AN OBJECT THE SUBJECT, no more and no less? `whose` is what the header says around them, `spell` that they name a spell or a card ("a creature spell", "a land card"). */
function wordsAre(phrase: string, s: SubjectFilter, whose: Whose | undefined, noun: "spell" | "card" | undefined): boolean {
  const claimed = new Set<string>(["control"]);
  let text = phrase, control: Whose = whose ?? "any";
  const stat = STAT_TAIL.exec(text);
  if (stat !== null) {
    const p = s.stats?.length === 1 ? s.stats[0]! : undefined;
    if (p === undefined || p.metric !== stat[1]!.replace(" ", "-") || p.op !== (stat[3] === "greater" ? "gte" : "lte") || p.value !== Number(stat[2]) || Object.keys(p).length !== 3) return false;
    claimed.add("stats");
    text = text.slice(0, stat.index);
  }
  for (const [tail, who] of [[" you control", "you"], [" an opponent controls", "opp"]] as const) if (text.endsWith(tail)) { if (whose !== undefined && whose !== who) return false; control = who; text = text.slice(0, -tail.length); }
  if (s.control !== control) return false;
  const det = /^(an?|another) /.exec(text);
  if (det === null) return false;
  if (det[1] === "another") { if (s.other !== true) return false; claimed.add("other"); }
  text = text.slice(det[0].length);
  if (noun !== undefined) {
    if (text === noun) text = "";
    else if (text.endsWith(` ${noun}`)) text = text.slice(0, -noun.length - 1);
    else return false;
    if (noun === "spell" && s.type === "spell") claimed.add("type");
  }
  // ALTERNATIVES ("a creature or enchantment", "an instant, sorcery"): each is one word, all of one kind, but for a noun of another kind that closes the last ("an Elf or Warrior creature"). Two words side by side are both asked for, which a list, read as "any of these", does not say.
  const groups = text.split(/, or |, | or /).map((g) => (g === "" ? [] : g.split(" ")));
  const types: string[] = [], notTypes: string[] = [], subtypes: string[] = [], notSubtypes: string[] = [], colors: string[] = [], notColors: string[] = [];
  let kind: string | undefined;
  for (const [i, g] of groups.entries()) {
    const kinds: string[] = [];
    for (const w of g) {
      const flag = FLAG_WORDS[w], not = /^non-?(.+)$/.exec(w)?.[1];
      if (flag !== undefined) { if (s[flag[0]] !== flag[1]) return false; claimed.add(flag[0]); kinds.push("flag"); }
      else if (COLOR_WORDS[w] !== undefined) { colors.push(COLOR_WORDS[w]!.toLowerCase()); kinds.push("color"); }
      else if (TYPE_WORDS.has(w)) { types.push(w); kinds.push("type"); }
      else if (not !== undefined && TYPE_WORDS.has(not)) { notTypes.push(not); kinds.push("not"); }
      else if (not !== undefined && COLOR_WORDS[not] !== undefined) { notColors.push(COLOR_WORDS[not]!.toLowerCase()); kinds.push("not"); }
      else if (not !== undefined && /^non-\p{Lu}/u.test(w) && SUBTYPES.has(not.toLowerCase())) { notSubtypes.push(not.toLowerCase()); kinds.push("not"); }
      else if (/^\p{Lu}/u.test(w) && SUBTYPES.has(w.toLowerCase())) { subtypes.push(w.toLowerCase()); kinds.push("subtype"); }
      else return false;
    }
    if (groups.length === 1) {
      // One thing: a kind named twice ("an artifact creature") must be the field that asks for both.
      if (kinds.filter((k) => k === "subtype").length > 1 || kinds.filter((k) => k === "color").length > 1) return false;
      if (types.length > 1 && !(s.allTypes !== undefined && sameSet(listOf(s.allTypes), types))) return false;
      break;
    }
    if (i === 0) kind = kinds[0];
    if (kinds[0] !== kind || kind === undefined || kind === "flag" || kind === "not") return false;
    if (kinds.length > 1 && !(i === groups.length - 1 && kinds.length === 2 && kinds[1] === "type" && kind !== "type")) return false;
  }
  if (s.allTypes !== undefined) { if (groups.length > 1 || !sameSet(listOf(s.allTypes), types)) return false; claimed.add("allTypes"); if (has(s.type)) { if (!sameSet(listOf(s.type), types)) return false; claimed.add("type"); } }
  else if (types.length > 0) { if (!sameSet(listOf(s.type), types)) return false; claimed.add("type"); }
  if (notTypes.length > 0) {
    if (!sameSet(listOf(s.notType), notTypes)) return false;
    claimed.add("notType");
    // "A noncreature spell" is stored with every other type named beside it.
    if (types.length === 0 && Array.isArray(s.type)) { if (listOf(s.type).some((t) => notTypes.includes(t)) || !NONLAND_TYPES.every((t) => notTypes.includes(t) || listOf(s.type).includes(t))) return false; claimed.add("type"); }
  }
  for (const [key, words] of [["subtype", subtypes], ["notSubtype", notSubtypes], ["colors", colors], ["notColors", notColors]] as const) if (words.length > 0) { if (!sameSet(listOf(s[key]), words)) return false; claimed.add(key); }
  // Every field is one the words said.
  return Object.entries(s).every(([k, v]) => !has(v) || claimed.has(k));
}
/** The types a spell can have. */
const NONLAND_TYPES: readonly string[] = ["artifact", "battle", "creature", "enchantment", "instant", "planeswalker", "sorcery"];

/** The event and whose it is, by the words alone, when they are the subject's: reader 2, exported so that a test can ask it without the grammar. */
export function eventOf(header: string, s: SubjectFilter): { event: string; whose: Whose } | undefined {
  const step = STEP_HEADER.exec(header);
  const bare = (whose: Whose, event: string): { event: string; whose: Whose } | undefined => (canonical(s) === canonical({ control: whose } as SubjectFilter) ? { event, whose } : undefined);
  if (step !== null) return bare(STEP_WHOSE[step[1]!.toLowerCase()]!, step[2]!.toLowerCase() === "upkeep" ? "upkeep" : "end-step");
  const lead = /^when(?:ever)? /i.exec(header);
  if (lead === null) return undefined;
  const rest = header.slice(lead[0].length);
  for (const [who, whose] of PLAYERS) {
    if (!rest.startsWith(who)) continue;
    const act = rest.slice(who.length), life = LIFE_EVENTS[act];
    if (life !== undefined) return bare(whose, life);
    const at = act.indexOf(" "), event = at < 0 ? undefined : PLAYER_EVENTS[act.slice(0, at)];
    if (event === undefined) return undefined;
    return wordsAre(act.slice(at + 1), s, whose, event === "cast" ? "spell" : event === "discard" ? "card" : undefined) ? { event, whose } : undefined;
  }
  for (const [verb, event, whose] of OBJECT_EVENTS) {
    // The verb is the end of the header: every split at a space is asked, the longest verb first.
    for (let at = rest.indexOf(" "); at >= 0; at = rest.indexOf(" ", at + 1)) if (verb.test(rest.slice(at + 1)) && wordsAre(rest.slice(0, at), s, whose, undefined)) return { event, whose: s.control as Whose };
  }
  return undefined;
}

/** Does the unit hold every word of its trigger header, and does the trigger grammar read the same thing? `stored`: the triggers of the unit's own abilities. `verbOf`: a grammar event as the stored verb (`normalizeTriggerVerb`, derive.ts). */
export function headerReadWhole(text: string, cardName: string, trigger: Unit["trigger"], stored: readonly StoredTrigger[], verbOf: (event: string) => string | null): boolean {
  // One event of an object or a player, and nothing beside it: the card itself, a union, a limit ("only once each turn") and a count ("your first ... each turn") are other fields.
  if (trigger === undefined || trigger.events.length !== 1 || stored.length === 0 || Object.entries(trigger).some(([k, v]) => k !== "events" && k !== "actor" && v !== undefined)) return false;
  // A field beside the event and its subject (a batch, a host, a size, a cause) says more than the unit holds.
  if (stored.some((t) => Object.entries(t).some(([k, v]) => k !== "verbs" && k !== "subject" && v !== undefined) || t.verbs.length !== 1 || t.verbs[0] !== trigger.events[0])) return false;
  const subject = stored[0]!.subject, kept = canonical(subject);
  if (stored.some((t) => canonical(t.subject) !== kept)) return false;
  const header = printedPreamble(text, cardName);
  if (header === null) return false;
  const words = eventOf(header, subject);
  if (words === undefined || words.event !== trigger.events[0] || ACTOR_OF[words.whose] !== trigger.actor) return false;
  const read = parseTrigger(header, interveningIfOf(selfAsTilde(text, cardName)));
  if (read === null || Array.isArray(read)) return false;
  // `control` is the subject's own, which is asked with it.
  const { event, subject: said, control: _control, ...more } = read;
  if (Object.values(more).some((v) => v !== undefined) || said === undefined) return false;
  return (event === "play" && said.type === "land" ? "land-play" : verbOf(event)) === words.event && canonical(said) === kept;
}

const PART_KEYS: ReadonlySet<string> = new Set(["type", "allTypes", "subtype", "legendary"]);
const COLOUR_WORD: Readonly<Record<string, string>> = { W: "white", U: "blue", B: "black", R: "red", G: "green", C: "colorless" };
/** The kinds a subject lists, as printed; undefined when a field beside them would go unsaid. */
function nounsOf(f: Partial<SubjectFilter>): string[] | undefined {
  const types = [f.type ?? []].flat().filter((t) => t !== "spell");
  if (f.anyOf !== undefined) {
    const parts = f.anyOf.map((x) => (Object.keys(x).every((k) => PART_KEYS.has(k) && k !== "legendary") ? nounsOf(x) : undefined));
    return types.length > 0 || f.subtype !== undefined || f.allTypes !== undefined || parts.some((x) => x === undefined || x.length === 0) ? undefined : parts.flatMap((x) => x!);
  }
  if (f.subtype !== undefined) return types.length > 0 || f.allTypes !== undefined ? undefined : [f.subtype].flat();
  if (f.allTypes !== undefined) return types.some((t) => !f.allTypes!.includes(t)) ? undefined : [f.allTypes.join(" ")];
  return f.umbrella !== undefined ? [f.umbrella] : types;
}
/** A HEADER THE CHECK ABOVE LEAVES UNREAD, READ BY PRINTING THE STORED SUBJECT (T3, #1993): "Whenever you cast a colorless spell", "Whenever another nontoken artifact creature or Vehicle you control enters". The words the unit's subject makes must be the words of the card, letter for letter but for the capitals, so nothing the card says is dropped and nothing is added.
 *  Only a cast of ours and a permanent of ours that enters, named by at most one colour and one list of kinds; any other field of the subject, of the trigger or of the clause, and a second trigger in the text, leave it unread. */
export function headerPrinted(text: string, trigger: Unit["trigger"], stored: readonly StoredTrigger[]): boolean {
  const t = trigger, event = t?.events[0], f = stored[0]?.subject;
  if (t === undefined || f === undefined || t.events.length !== 1 || t.actor !== "you" || (event !== "cast" && event !== "enters") || Object.entries(t).some(([k, v]) => k !== "events" && k !== "actor" && v !== undefined)) return false;
  if (stored.some((x) => Object.entries(x).some(([k, v]) => k !== "verbs" && k !== "subject" && v !== undefined) || x.verbs.join() !== event || JSON.stringify(x.subject) !== JSON.stringify(f))) return false;
  const { control, token, other, colors, type: _t, allTypes: _a, subtype: _s, umbrella: _u, anyOf: _o, ...more } = f;
  if (control !== "you" || token === true || (colors?.length ?? 0) > 1 || Object.values(more).some((v) => v !== undefined && v !== null)) return false;
  const nouns = nounsOf(f);
  if (nouns === undefined) return false;
  const list = nouns.length < 3 ? nouns.join(" or ") : `${nouns.slice(0, -1).join(", ")}, or ${nouns[nouns.length - 1]!}`;
  const said = [token === false ? "nontoken" : "", ...(colors ?? []).map((c) => COLOUR_WORD[c] ?? "?"), list, event === "cast" ? "spell" : "you control enters"].filter((w) => w !== "").join(" ").toLowerCase();
  const low = text.toLowerCase(), head = (other === true ? ["another"] : ["a", "an"]).map((d) => `whenever ${event === "cast" ? "you cast " : ""}${d} ${said}, `).find((h) => low.startsWith(h));
  return head !== undefined && !/\b(?:when|whenever|at the beginning)\b/.test(low.slice(head.length));
}
