/** THE OBJECT CHECK OF THE RESIDUE (CF1 precision, independent re-check of 7ce3e4b2): a step that acts on an object (destroy, exile, return, tap, untap, sacrifice, damage, put, shuffle, a counter placed or removed)
 *  is COMPLETE only when its object is positively accounted for, because `Step.object` is only ever `self` and the printed qualifier ("nonlegendary", "an opponent controls", "all Equipment attached to that creature") would
 *  otherwise be silently dropped. An ALLOW-list, not a list of leaks: the object is accounted for only by
 *   - `Step.object === "self"` (or the printed words name the card itself);
 *   - a back-reference ("it", "that creature", "them") to an earlier object step of the same unit;
 *   - the player itself ("you");
 *   - an attributed ability whose `effect.subject` or `targets` hold EVERY qualifier word the printed object has (types, subtypes, colours, keywords, states, numbers), with its controller agreeing and no
 *     target slot marked `unread`.
 *  Anything else is `filter: no object` (or `filter: target unread` for a slot the grammar marked partial), and an "it" with no antecedent is `self: unplaced`.
 *  CEILING: coverage is word-for-word over the values and keys of the attributed subjects, not a parse of the object phrase; an uncovered word is a refusal, a covered one is accepted even when the subject uses it for another field. */
import type { Ability } from "../schema.js";
import type { StepFact } from "./residue.js";
import { mentionsSelf } from "./self-reference.js";

export const OBJECT_OPS: ReadonlySet<string> = new Set(["destroy", "exile", "return", "tap", "untap", "sacrifice", "damage", "add-counter", "remove-counter", "put", "shuffle"]);
const STOP = new Set(["a", "an", "the", "target", "targets", "up", "to", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "x", "all", "each", "every", "other", "another", "any", "number", "of", "and", "or", "your", "with", "that", "this", "those", "these", "is", "are", "its", "their", "than", "greater", "less", "more", "equal", "fewer", "power", "toughness", "mana", "value", "total", "you", "control", "controls", "in", "into", "from", "onto", "on", "top", "bottom", "library", "hand", "graveyard", "battlefield", "exile", "owner", "owners", "it", "them", "s"]);
const GENERIC = new Set(["permanent", "card", "object", "thing", "player", "opponent", "spell", "source", "creature-or-planeswalker"]);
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
    const m = /\bcounters?\b\s+(?:on|from|onto|among)\s+([^.,;]+)/i.exec(text);
    if (m) return m[1]!.trim();
    return /\btarget\b/i.test(obj) ? obj : "";
  }
  return obj;
}

const PRONOUN = /^(?:it|them|itself|that [a-z]+|those [a-z]+|its [a-z]+|their [a-z]+|the (?:other|rest|chosen|exiled|sacrificed|destroyed|returned)\b.*)$/i;

export interface ObjectVerdict { noObject: boolean; targetUnread: boolean; selfUnplaced: boolean; counterKind: boolean }

export function objectVerdict(steps: readonly StepFact[], text: string, cardNames: readonly string[], selfTrigger: boolean): ObjectVerdict {
  const v: ObjectVerdict = { noObject: false, targetUnread: false, selfUnplaced: false, counterKind: false };
  const names = cardNames.filter((n) => n !== "").map((n) => n.toLowerCase());
  for (const sf of steps) if (sf.made.some((a) => (a.targets ?? []).some((t) => (t as { unread?: boolean }).unread === true))) v.targetUnread = true;
  let antecedent = false;
  for (const sf of steps) {
    const op = sf.step.op;
    // an earlier step of any op (a search's found card, a created token, a drawn card) is what a later "it" names
    if (!OBJECT_OPS.has(op) || sf.own) { if (!sf.own) antecedent = true; continue; }
    const phrase = phraseOf(sf, text).toLowerCase().replace(/[’]/g, "'").trim();
    const isSelf = sf.step.object === "self";
    const { subjects, targets } = subjectsOf(sf.made);
    const sources = [...subjects, ...targets];
    // a counter's kind: "+1/+1" by default; any other kind must be stated by an attributed ability (`subject.counter`)
    if (op === "add-counter" || op === "remove-counter") {
      const kind = (sf.action?.object ?? "").toLowerCase();
      if (!/\+1\/\+1/.test(kind) && !sources.some((s) => typeof s.counter === "string")) v.counterKind = true;
      if (/\benters with\b/i.test(text) && !isSelf) v.selfUnplaced = true;
    }
    // the grammar reads a printed "it" as the card's own name ("sacrifice it" -> "this land"): in a unit that watches the card, with nothing earlier for "it" to name, the printed word is what counts
    const printedIt = new RegExp(`\\b(?:${op === "add-counter" || op === "remove-counter" ? "counter" : op}|sacrifices?|exiles?|returns?|puts?|shuffles?|taps?|untaps?|destroys?) it\\b`, "i").test(text);
    let ok = false;
    if (!isSelf && selfTrigger && !antecedent && printedIt) { v.selfUnplaced = true; v.noObject = false; antecedent = true; continue; }
    if (isSelf) ok = true;
    else if (phrase === "") ok = false;
    else if (PRONOUN.test(phrase)) {
      if (antecedent) ok = true;
      else if (selfTrigger) v.selfUnplaced = true;
      else ok = false;
    } else if (/^(?:you|yourself)$/.test(phrase)) ok = true;
    else if (op === "shuffle" && /^(?:your|their|that player's|target player's|each player's|its owner's|his or her) library$/.test(phrase)) ok = true;
    else if (/^this\b/.test(phrase) || names.some((n) => phrase.includes(n)) || mentionsSelf(phrase)) ok = true;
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
        const covered = words.every((w) => {
          if (STOP.has(w)) return true;
          const s1 = sing(w);
          if (cover.has(w) || cover.has(s1)) return true;
          if (w.startsWith("non") && (cover.has(w.slice(3)) || cover.has(sing(w.slice(3))))) return true;
          if (GENERIC.has(s1)) return true;
          return false;
        });
        ok = covered && controlOk;
      }
    }
    if (!ok && !(PRONOUN.test(phrase) && selfTrigger && v.selfUnplaced)) v.noObject = true;
    if (!PRONOUN.test(phrase) || ok) antecedent = true;
  }
  return v;
}
