/** THE CENSUS'S WORD TABLES, SHARED WITH THE CARD FORM'S RESIDUE CHECK (CF1 task 4; #1993). The closed link lexicon, the "who performs it" words, the order check and the CF3-field words were the matcher's census alone
 *  (`matcher/src/sim/clause-census.ts`); `Unit.read` is judged in derive from the SAME words, so the two cannot disagree about what a printed clause says. Moved, not copied: the census imports them from here. */
import { VERB_ALIAS } from "./action-verbs.js";

/** What a unit's residue says of a trigger header that is not plain but is held WHOLE by the unit's own trigger (`trigger-header.ts`; #1993), in the place of `cond: trigger`. It is a reason still: a reader that does not ask for it refuses the unit as before. */
export const HEADER_READ = "cond: trigger (header read whole)";

/** The closed LINK lexicon (spec 2.4). `then` is order only and never gates. */
export const LINK_NAMES = ["may", "if-did", "then", "for-each", "unless", "otherwise", "instead"] as const;
export type LinkName = (typeof LINK_NAMES)[number];
export const LINK_RES: readonly (readonly [LinkName, RegExp])[] = [
  ["may", /\bmay\b/gi],
  ["if-did", /\bif (?:you|they|that player|the player|he or she|that opponent) (?:do|does|don't|doesn't|did|didn't)\b|\bwhen (?:you|they) do\b|\bwho (?:does|doesn't|do|don't)\b/gi],
  ["then", /\bthen\b/gi],
  ["for-each", /\bfor each\b/gi],
  ["unless", /\bunless\b/gi],
  ["otherwise", /\botherwise\b|\bif not,/gi],
  ["instead", /\binstead\b/gi],
];


export interface OrderCheck { comparable: boolean; source?: "grammar" | "words"; stored?: string[]; printed?: string[]; same?: boolean }

const WHO_RE = /\b(?:each (?:other )?(?:player|opponent)|target (?:player|opponent)|that player|an opponent|defending player|each of your opponents|its controller|their controller|that creature's controller|its owner)(?: who [^,.]*?)? (?:sacrifices|discards|draws|loses|gains|mills|searches|puts|returns|creates|shuffles|exiles|surveils|scries|untaps|reveals)\b/i;
/** An edict or a per-player choice: the performer chooses what is lost (spec 2.9: "seat choices", CF4: Fleshbag Marauder, Butcher of Malakir, Plaguecrafter, Grave Pact, Archon of Cruelty). */
const EDICT = /\b(?:each|every) (?:other )?(?:player|opponent) sacrifices\b|\b(?:target|that|defending) (?:player|opponent) sacrifices\b|\bsacrifices? [^.,;]*?\bof (?:their|his or her) choice\b/i;
const WHO_G = new RegExp(WHO_RE.source, "gi");
/** Another player performs an action of the clause (CF2's `who`, CF4's seat choices), found on the EFFECT text: a trigger's own subject ("an opponent draws") is not the effect. `reading` is the grammar's per-action actor, `drainCarried` says derive already has the
 *  player-life-loss ability on an opponent or on any player (its subject says who). `step` is the CF step that would carry it, or null when none is performed by another or derive already carries it. */
export function whoPerforms(text: string, abilityType: string | undefined, reading: readonly { verb: string; actor?: { scope?: string; control?: string } }[] | undefined, drainCarried: boolean): { other: boolean; step: "CF2" | "CF4" | null } {
  const effect = abilityType === "triggered" ? text.replace(/^(?:when|whenever|at)\b[^,]*,\s*/i, "") : text;
  const other = reading?.filter((a) => a.actor !== undefined && (a.actor.scope === "each" || a.actor.scope === "target" || a.actor.scope === "that" || a.actor.control === "opp")) ?? [];
  const textVerbs = [...effect.matchAll(WHO_G)].map((m) => m[0].split(/\s+/).pop()!.toLowerCase());
  if (textVerbs.length === 0 && other.length === 0) return { other: false, step: null };
  if (EDICT.test(effect)) return { other: true, step: "CF4" };
  const drainOnly = textVerbs.every((v) => v === "loses") && other.every((a) => a.verb === "lose-life");
  return { other: true, step: drainOnly && drainCarried ? null : "CF2" };
}

// ---- the order check

/** A printed word for a stored verb, to find where the clause says it. Only verbs a word identifies. */
export const VERB_WORD: Readonly<Record<string, RegExp>> = {
  draw: /\bdraws?\b/i, discard: /\bdiscards?\b/i, sacrifice: /\bsacrifices?\b/i, "lose-life": /\bloses? [^.,;]*?life\b/i, "gain-life": /\bgains? [^.,;]*?life\b/i,
  search: /\bsearch(?:es)?\b/i, put: /\bputs?\b/i, return: /\breturns?\b/i, create: /\bcreates?\b/i, mill: /\bmills?\b/i, scry: /\bscry\b/i, surveil: /\bsurveil\b/i,
  untap: /\buntaps?\b/i, shuffle: /\bshuffles?\b/i, destroy: /\bdestroys?\b/i, exile: /\bexiles?\b/i, "add-mana": /\badd\b/i,
};

export function orderCheck(storedVerbs: readonly string[], text: string, reading: readonly { verb: string }[] | undefined): OrderCheck {
  if (storedVerbs.length < 2) return { comparable: false };
  if (reading && reading.length >= 2) {
    const printed = reading.map((a) => VERB_ALIAS[a.verb] ?? a.verb);
    const same = [...storedVerbs].sort().join() === [...printed].sort().join();
    if (same) return { comparable: true, source: "grammar", stored: [...storedVerbs], printed, same: storedVerbs.join() === printed.join() };
    return { comparable: false };
  }
  // The grammar did not read the card: find the printed position of each stored verb by its word (distinct verbs only).
  if (new Set(storedVerbs).size !== storedVerbs.length) return { comparable: false };
  const at: [string, number][] = [];
  for (const v of storedVerbs) {
    const re = VERB_WORD[v];
    const m = re ? re.exec(text) : null;
    if (!m) return { comparable: false };
    at.push([v, m.index]);
  }
  const printed = [...at].sort((a, b) => a[1] - b[1]).map((x) => x[0]);
  return { comparable: true, source: "words", stored: [...storedVerbs], printed, same: storedVerbs.join() === printed.join() };
}

export const COUNTED = /\bwhere x is\b|\bequal to (?:the number|its|that|the total|their|your|twice|half)\b|\bx is the\b|\bthat many\b|\bthat much\b/i;
export const DURATION = /\buntil end of turn\b|\bthis turn\b|\buntil your next turn\b|\buntil end of combat\b|\bfor as long as\b/i;
export const KEYWORD_PARAM = /\{[^{}]+\}|\b\d+\b|\bX\b|—/;

export function laterNeedsOf(text: string): string[] {
  const out: string[] = [];
  if (/\bas an additional cost\b/i.test(text)) out.push("additional-cost");
  if (/\brather than pay\b|\bwithout paying (?:its|their) mana cost\b/i.test(text)) out.push("alternative-cost");
  if (/\bonly once each turn\b|\bonce each turn\b|\bactivate only (?:once|as a sorcery)\b|\bonly as a sorcery\b/i.test(text)) out.push("timing-limit");
  return out;
}

