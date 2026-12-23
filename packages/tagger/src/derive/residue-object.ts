/** THE OBJECT CHECK OF THE RESIDUE (CF1 precision, independent re-check of 7ce3e4b2): a step that acts on an object (destroy, exile, return, tap, untap, sacrifice, damage, put, shuffle, a counter placed or removed)
 *  is COMPLETE only when its object is positively accounted for, because `Step.object` is only ever `self` and the printed qualifier ("nonlegendary", "an opponent controls", "all Equipment attached to that creature") would
 *  otherwise be silently dropped. An ALLOW-list, not a list of leaks: the object is accounted for only by
 *   - `Step.object === "self"` (or the printed words name the card itself);
 *   - a back-reference ("it", "that creature", "them") to an earlier object step of the same unit;
 *   - the player itself ("you");
 *   - an attributed ability whose `effect.subject` or `targets` hold EVERY qualifier word the printed object has (types, subtypes, colours, keywords, states, numbers), with its controller agreeing and no
 *     target slot marked `unread`.
 *   - the cards a search right before it found, when a put repeats that search's words where the text prints "them" (`foundPuts`, asked for only when the reading fails without it: `UnitRead.foundPut`).
 *  Anything else is `filter: no object` (or `filter: target unread` for a slot the grammar marked partial), and an "it" with no antecedent is `self: unplaced`.
 *  CEILING: coverage is word-for-word over the values and keys of the attributed subjects, not a parse of the object phrase; an uncovered word is a refusal, a covered one is accepted even when the subject uses it for another field. */
import type { Ability } from "../schema.js";
import type { StepFact } from "./residue.js";

export const OBJECT_OPS: ReadonlySet<string> = new Set(["destroy", "exile", "return", "tap", "untap", "sacrifice", "damage", "add-counter", "remove-counter", "put", "shuffle"]);
const STOP = new Set(["a", "an", "the", "target", "targets", "up", "to", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "x", "all", "each", "every", "any", "number", "of", "and", "or", "your", "with", "that", "this", "those", "these", "is", "are", "its", "their", "than", "greater", "less", "more", "equal", "fewer", "power", "toughness", "mana", "value", "total", "you", "control", "controls", "in", "into", "from", "onto", "on", "top", "bottom", "library", "hand", "graveyard", "battlefield", "exile", "owner", "owners", "it", "them", "s"]);
/** Words a printed object may use with no field of the record holding them. "spell" is NOT one: "target spell or nonland permanent" names a spell the record's type list lacks. Beside an "or" / comma alternative only the first four are generic. */
const GENERIC = new Set(["permanent", "card", "object", "thing", "player", "opponent", "source", "creature-or-planeswalker"]);
const GENERIC_IN_LIST = new Set(["permanent", "card", "object", "thing"]);
/** A keyword printed with a number or a cost ("toxic 1", "ward {2}"): the record's `keyword` list holds the name only. */
const KEYWORD_VALUE = /^([a-z]+(?: [a-z]+)?) (?:(?:\{[^{}]+\})+|\d+|x)$/i;
const UNCOVERABLE = /\b(?:owns?|owned|defending|controlled by|its controller|their controller|that player's|without)\b/;
const COLOUR = { w: "white", u: "blue", b: "black", r: "red", g: "green", c: "colorless" } as const;

const sing = (w: string): string => (w.endsWith("ies") ? `${w.slice(0, -3)}y` : /(?:ch|sh|x|ss)es$/.test(w) ? w.slice(0, -2) : w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w);

/** Every value and truthy key of an attributed subject or target slot, lowercased and singular: what its words can cover. */
function coverOf(sources: readonly Record<string, unknown>[]): Set<string> {
  const out = new Set<string>();
  const walk = (v: unknown, key?: string): void => {
    if (v === null || v === undefined || v === false) return;
    if (v === true) { if (key) { out.add(key.toLowerCase()); if (key === "combat") { out.add("attacking"); out.add("blocking"); } } return; }
    if (typeof v === "number") { out.add(String(v)); return; }
    if (typeof v === "string") { const s = v.toLowerCase(); out.add(s); out.add(sing(s)); if (key === "colors" || key === "notColors" || key === "allColors") { const c = COLOUR[s as keyof typeof COLOUR]; if (c) out.add(c); } return; }
    if (Array.isArray(v)) { for (const x of v) walk(x, key); return; }
    if (typeof v === "object") for (const [k, x] of Object.entries(v as Record<string, unknown>)) { if (x === false && k === "tapped") out.add("untapped"); walk(x, k); }
  };
  for (const s of sources) walk(s);
  return out;
}

const subjectsOf = (made: readonly Ability[]): { subjects: Record<string, unknown>[]; targets: Record<string, unknown>[] } => {
  const subjects: Record<string, unknown>[] = [], targets: Record<string, unknown>[] = [];
  for (const a of made) {
    const s = a.effect?.subject as Record<string, unknown> | undefined;
    if (s && Object.keys(s).length > 0) subjects.push(s);
    for (const t of a.targets ?? []) targets.push(t as Record<string, unknown>);
  }
  return { subjects, targets };
};

/** The phrase naming a step's object: the action's own object, or for a counter the words after "on" / "from" (the action's object is the counter's kind). */
function phraseOf(sf: StepFact, text: string): string {
  const obj = (sf.action?.object ?? "").trim();
  if (sf.step.op === "add-counter" || sf.step.op === "remove-counter") {
    // each counter step needs its own phrase: with two or more "counter(s) on ..." in the clause the first one is not every step's
    if ((text.match(/\bcounters?\b\s+(?:on|from|onto|among)\s+/gi) ?? []).length > 1) return "";
    const m = /\bcounters?\b\s+(?:on|from|onto|among)\s+([^.,;]+)/i.exec(text);
    if (m) return m[1]!.trim();
    return /\btarget\b/i.test(obj) ? obj : "";
  }
  return obj;
}

const PRONOUN = /^(?:it|them|itself|that [a-z]+|those [a-z]+|its [a-z]+|their [a-z]+|the (?:other|rest|chosen|exiled|sacrificed|destroyed|returned)\b.*)$/i;

/** "put ONE onto the battlefield tapped and the other into your hand": after a search for several cards, "one" ("one of them", and the model record's "one onto the battlefield tapped") is a back-reference to the cards found, like "them" (E5b-F2). */
const SPLIT_ONE = /^one(?: of them| of those cards)?(?: onto the battlefield(?: tapped)?| into your hand)?$/i;

/** "Search your library for up to two basic land cards, put THEM onto the battlefield": some stored records write the search's words again for "them".
 *  CEILING: "put them" is looked for in the whole unit, not at this put: a unit with two puts, one of them "them", would pass a second one that repeats a search's words. No stored record does (38 cards at DERIVE 639). */
const PUTS_FOUND = /\bputs? (?:it|them|that card|those cards)\b/i;

export interface ObjectVerdict { noObject: boolean; targetUnread: boolean; selfUnplaced: boolean; counterKind: boolean; /** A created token whose attachment, quoted ability or keywords the record does not carry. */ tokenDef: boolean; /** Keywords printed with a value the record does not carry. */ keywordValues: string[] }

export function objectVerdict(steps: readonly StepFact[], text: string, cardNames: readonly string[], selfTrigger: boolean, foundPuts: boolean): ObjectVerdict {
  const v: ObjectVerdict = { noObject: false, targetUnread: false, selfUnplaced: false, counterKind: false, tokenDef: false, keywordValues: [] };
  let tokenChecked = false;
  const names = cardNames.filter((n) => n !== "").map((n) => n.toLowerCase());
  for (const sf of steps) if (sf.made.some((a) => (a.targets ?? []).some((t) => (t as { unread?: boolean }).unread === true))) v.targetUnread = true;
  let antecedent = false;
  /** An earlier search named several cards ("up to two basic land cards"): the found cards are what a later "one" names. */
  let foundSeveral = false;
  /** The words of the search the step comes right after, or "" (a second search of the unit still says where it looks). */
  let found = "", next = "";
  for (const sf of steps) {
    const op = sf.step.op;
    found = next; next = op === "search" && !sf.own ? (sf.action?.object ?? "").toLowerCase().replace(/^your library for /, "").trim() : "";
    if (op === "create" && !sf.own) {
      const made = subjectsOf(sf.made);
      // coverage comes from the ability attributed to THIS step: a target the sentence prints on a sibling step ("Return target ... You create a token") is not this step's
      if (made.targets.length > 0 && !/\btarget\b/i.test(sf.action?.object ?? "")) v.targetUnread = true;
      if (!tokenChecked) { tokenChecked = true; tokenVerdict(text, made.subjects, v); }
    }
    if (op === "search" && !sf.own && sf.step.amount !== undefined && "fixed" in sf.step.amount && sf.step.amount.fixed >= 2) foundSeveral = true;
    // an earlier step of any op (a search's found card, a created token, a drawn card) is what a later "it" names
    if (!OBJECT_OPS.has(op) || sf.own) { if (!sf.own) antecedent = true; continue; }
    const phrase = phraseOf(sf, text).toLowerCase().replace(/[’]/g, "'").trim();
    const isSelf = sf.step.object === "self";
    const { subjects, targets } = subjectsOf(sf.made);
    // E5b-F4: a step that carries its own object filter (a land card put from the hand) accounts for the words that name it.
    const own = typeof sf.step.object === "object" && sf.step.object !== null && !("index" in sf.step.object) && sf.step.object.ref === undefined ? [sf.step.object as unknown as Record<string, unknown>] : [];
    const sources = [...subjects, ...targets, ...own];
    // a counter's kind: "+1/+1" by default; any other kind must be stated by an attributed ability (`subject.counter`)
    if (op === "add-counter" || op === "remove-counter") {
      const kind = (sf.action?.object ?? "").toLowerCase();
      if (!/(?:^|, )\+1\/\+1(?: counters?)?$/.test(kind.trim().replace(/^(?:an?|one|two|three|four|five|x|that many|\d+) /, "")) && !sources.some((s) => typeof s.counter === "string")) v.counterKind = true;
      if (/\byour choice of\b/i.test(text)) v.counterKind = true;
      if (/\benters with\b/i.test(text) && !isSelf) v.selfUnplaced = true;
    }
    // the grammar reads a printed "it" as the card's own name ("sacrifice it" -> "this land"): in a unit that watches the card, with nothing earlier for "it" to name, the printed word is what counts
    const printedIt = new RegExp(`\\b(?:${op === "add-counter" || op === "remove-counter" ? "counter" : op}|sacrifices?|exiles?|returns?|puts?|shuffles?|taps?|untaps?|destroys?) it\\b`, "i").test(text);
    let ok = false;
    const pronoun = PRONOUN.test(phrase) || (foundSeveral && SPLIT_ONE.test(phrase)) || (foundPuts && op === "put" && found !== "" && phrase === found && PUTS_FOUND.test(text));
    if (!isSelf && selfTrigger && !antecedent && printedIt) { v.selfUnplaced = true; v.noObject = false; antecedent = true; continue; }
    if (isSelf) ok = true;
    else if (phrase === "") ok = false;
    else if (pronoun) {
      if (antecedent) ok = true;
      else if (selfTrigger) v.selfUnplaced = true;
      else ok = false;
    } else if (/^(?:you|yourself)$/.test(phrase)) ok = true;
    else if (op === "shuffle" && /^(?:your|their|that player's|target player's|each player's|its owner's|his or her) library$/.test(phrase)) ok = true;
    else if (isSelfPhrase(phrase, names)) ok = true;
    else if (!UNCOVERABLE.test(phrase) && sources.length > 0) {
      const needSubject = /^(?:all|each|every)\b/.test(phrase);
      if (!needSubject || subjects.length > 0) {
        let q = phrase;
        const youControl = /\byou control\b/.test(q), oppControl = /\b(?:an? )?opponents? controls?\b|\byour opponents control\b|\byou don't control\b|\byou do not control\b/.test(q);
        q = q.replace(/\byou(?: don't| do not)? control\b/g, " ").replace(/\b(?:an? |your )?opponents? controls?\b/g, " ");
        const cover = coverOf(sources);
        const controls = new Set(sources.map((s) => s.control));
        const controlOk = (!youControl || controls.has("you")) && (!oppControl || controls.has("opp"));
        const words = q.replace(/'s\b/g, "").split(/[^a-z0-9+\-/]+/).filter((w) => w !== "");
        const alt = /\bor\b|,/.test(q);
        const covered = words.every((w) => {
          if (w === "other" || w === "another") return cover.has("other");
          if (STOP.has(w)) return true;
          const s1 = sing(w);
          if (cover.has(w) || cover.has(s1)) return true;
          if (w.startsWith("non") && (cover.has(w.slice(3)) || cover.has(sing(w.slice(3))))) return true;
          if ((alt ? GENERIC_IN_LIST : GENERIC).has(s1)) return true;
          return false;
        });
        ok = covered && controlOk && countOk(phrase, op, sf, targets.length);
      }
    }
    if (!ok && !(pronoun && selfTrigger && v.selfUnplaced)) { if (/\btarget\b/.test(phrase) && sources.length > 0) v.targetUnread = true; else v.noObject = true; }
    if (!pronoun || ok) antecedent = true;
  }
  return v;
}

/** A created token is covered only when the record carries everything the sentence prints about it: no attachment, no quoted ability, and every keyword of a "with ..." / "has ..." list in `subject.keyword` (a keyword with a value is refused by name). The Treasure, Clue, Food, Blood, Map and Powerstone tables need no words and pass. */
function tokenVerdict(text: string, subjects: readonly Record<string, unknown>[], v: ObjectVerdict): void {
  const at = /\bcreates?\b/i.exec(text);
  if (!at) return;
  const tail = text.slice(at.index);
  // a named token ("named Cadet", "create Voja, Friend to Elves, a legendary ..."): the name is a rules fact (legend rule, copies)
  if (/\bnamed\b/i.test(tail.split(/[.;]/)[0] ?? "") || /^[Cc]reates? (?!X\b)[A-Z]/.test(tail)) v.tokenDef = true;
  if (/\battached to\b|["\u201c\u201d]|\bcop(?:y|ies)\b|\byour choice of\b|\bthat abilit(?:y|ies)\b/i.test(tail)) v.tokenDef = true;
  // a printed power/toughness the record's `stats` does not hold ("an X/X Ooze")
  const first = tail.split(/[.;]/)[0] ?? "";
  if (/(?:\d+|x|\*)\/(?:\d+|x|\*)/i.test(first) && !subjects.some((s) => Array.isArray(s.stats) && s.stats.length > 0)) v.tokenDef = true;
  const kw = new Set(subjects.flatMap((s) => (Array.isArray(s.keyword) ? (s.keyword as unknown[]) : []).map((k) => String(k).toLowerCase())));
  // the create sentence, and the sentences that go on to describe the token ("It has trample, haste, and ...")
  const sentences = tail.split(/[.;]/).filter((x, i) => i === 0 || /^\s*(?:it|they|the tokens?|that token|each token)\s+(?:has|have|gains?)\b/i.test(x));
  for (const sentence of sentences) {
  const w = /\b(?:with|has|have|gains?)\b\s+(.*)$/i.exec(sentence);
  if (!w) continue;
  for (const raw of w[1]!.split(/, | and | or |,/)) {
    const item = raw.trim().toLowerCase();
    if (item === "") continue;
    const mv = KEYWORD_VALUE.exec(item);
    if (mv) { if (!v.keywordValues.includes(mv[1]!)) v.keywordValues.push(mv[1]!); continue; }
    if (kw.has(item) || kw.has(sing(item))) continue;
    v.tokenDef = true;
  }
  }
}

/** The phrase is the card itself and nothing more ("this creature", the card's name, "~"): a phrase that merely contains the name ("the creature put onto the battlefield with this enchantment") is another object. */
function isSelfPhrase(phrase: string, names: readonly string[]): boolean {
  let p = phrase.trim();
  if (p.startsWith("this ")) { const sp = p.indexOf(" ", 5); p = sp === -1 ? "" : p.slice(sp).trim(); if (p !== "" && !/^(?:card|permanent|spell)$/.test(p)) return false; return true; }
  if (p === "~" || p === "itself") return true;
  return names.includes(p);
}

const COUNT_WORDS: Record<string, number> = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
/** A number word or X before "target" ("destroy six target creatures"): the record must carry that count, in the step's amount (the count of things, not of damage or counters) or as that many target slots. */
function countOk(phrase: string, op: string, sf: StepFact, slots: number): boolean {
  const m = /\b(two|three|four|five|six|seven|eight|nine|ten|x)\b(?: other| additional| different)? target\b/.exec(phrase);
  if (!m) return true;
  const n = m[1] === "x" ? "x" : COUNT_WORDS[m[1]!]!;
  if (n !== "x" && slots === n) return true;
  if (op === "damage" || op === "add-counter" || op === "remove-counter") return false;
  const a = sf.step.amount as { fixed?: number; x?: boolean } | undefined;
  return a !== undefined && (n === "x" ? a.x === true : a.fixed === n);
}
