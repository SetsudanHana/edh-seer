/** HALF CARDS (#1993, "cards first"; owner ruling 2026-12-22, item 1): may a card run the clauses the engine understands although THIS other clause of it is not run? Only when that clause is one of
 *   S1  an activated ability: nobody has to activate it, so a pilot that never does loses its benefit and saves its cost;
 *   S2  a trigger that cannot fire in this engine: an attack, a block, combat damage, an opponent's turn with no drawback for us in it; a death only while no permanent it watches can die (`Deaths`);
 *   S3  something that only helps us, or only hits opponents.
 *   Two more optional parts (ruling item 1, "optional"): a clause whose WHOLE effect is a "you may", which we may always decline (`declinable`); and an activated ability counts as S1 only when nobody but us may activate it.
 *  "Costs and drawbacks are NEVER skipped, and every skipped part stays named in the report. A card may look weaker than it is, never stronger." So the question is asked the other way round: the class must be PROVEN from the printed words and the card form together, and a clause with no proof refuses the card, as every sibling did before.
 *  Pure and browser-safe. */
import { perCard } from "./per-card.js";
import type { Clause } from "@edh-seer/tagger/segment";
import type { Step, Unit } from "@edh-seer/tagger/schema";
import type { DeckCard } from "../../types.js";
import { compileClausesDetailed, type ClauseDef } from "./clauses.js";
import { diesAsMade, isArtifactKind } from "./token-kinds.js";
import { stepsOf } from "./unit-gaps.js";

/** What of ours can leave the battlefield in this deck, by the clauses that COMPILE (run or not, so the answer never depends on which cards run): what a skipped death trigger's proof rests on. */
export interface Deaths {
  /** Some clause sacrifices a permanent of a class (as an effect or as a cost): any permanent of ours can die. */
  any: boolean;
  /** A creature card of the deck can sacrifice itself: another card's "whenever a creature you control dies" can fire. */
  creature: boolean;
}
/** A deck in which nothing of ours can die: the facts under which the most clauses may be left out, so under which a card runs the most. */
export const NOTHING_DIES: Deaths = { any: false, creature: false };
/** What one card's clauses sacrifice: the card itself, or a permanent of a class. Reads the cost as well as the steps, so a unit that makes a sacrifice cost payable (Deadly Dispute, Ashnod's Altar) turns the proof off by compiling it. */
export function sacrificesOf(defs: readonly ClauseDef[]): { self: boolean; other: boolean } {
  let self = false, other = false;
  const see = (o: unknown): void => { if (o === "self" || (o as { self?: true } | undefined)?.self === true) self = true; else other = true; };
  for (const d of defs) {
    if (d.activation?.sacrificeSelf === true) self = true;
    // The last loyalty counter spent, or the last +1/+1 counter of a creature that lives by it (CR 704.5i, 704.5f).
    const k = d.activation?.counters;
    if (k !== undefined && k.change < 0 && (k.loyalty === true || k.kind === "+1/+1")) self = true;
    for (const o of d.cost?.sacrifice ?? []) see(o.subject);
    for (const s of [...d.steps, ...(d.modes?.modes.flat() ?? [])]) if (s.op === "sacrifice") see(s.object);
  }
  return { self, other };
}
/** `born`: it makes creature tokens; `shrinks`: it puts -1/-1 counters on a class. */
const NONE = { any: false, creature: false, born: false, shrinks: false };
const deathOf = perCard((dc): typeof NONE => {
  if (dc.tags === null || dc.tags.units === undefined) return NONE;
  const c = compileClausesDetailed(dc), s = sacrificesOf(c.defs), steps = c.defs.flatMap((d) => [...d.steps, ...(d.modes?.modes.flat() ?? [])]);
  const born = steps.flatMap((x) => (x.token === undefined || isArtifactKind(x.token) ? [] : [x.token]));
  return { any: s.other || c.cost?.extra?.sacrifice !== undefined, creature: (s.self && /\bCreature\b/.test(dc.card.typeLine ?? "")) || born.some(diesAsMade), born: born.length > 0, shrinks: steps.some((x) => x.op === "add-counter" && x.object !== "self" && x.counter === "-1/-1") };
});
/** What of ours can die in a deck of these cards. A spell's sacrifice cost counts, paid yet or not (`Compiled.cost`).
 *  A TOKEN IS OURS TOO: a sacrifice that takes a class takes tokens first, so it is `any` for them as for cards; and a creature token dies of a toughness of 0 (CR 704.5f), as it is made or by the counters another card puts on it. */
export function deathsOf(cards: readonly DeckCard[]): Deaths {
  const out: Deaths = { any: false, creature: false };
  let born = false, shrinks = false;
  for (const dc of cards) {
    const d = deathOf(dc);
    if (d.any) out.any = true;
    if (d.creature) out.creature = true;
    if (d.born) born = true;
    if (d.shrinks) shrinks = true;
  }
  if (born && shrinks) out.creature = true;
  return out;
}

const COMBAT_EVENTS: ReadonlySet<string> = new Set(["attacks", "blocks", "becomes-blocked", "combat-damage"]);
const COMBAT_HEADER = /\b(?:attacks?|blocks?|becomes blocked|deals? combat damage|is dealt combat damage)\b/;
/** Another event in the same header ("enters or attacks", "attacks or dies") can fire. */
const OTHER_EVENT = /\b(?:enters?|dies|die|leaves?|casts?|copy|draws?|upkeep|step|phase|beginning|sacrifices?|discards?|taps?|tapped|untaps?|untapped|gains?|loses?|put|creates?|plays?|activates?|counters?|turned|mutates?|becomes (?!blocked)|cycles?|scrys?|surveils?|mills?|noncombat|damaged)\b/;
const OPPONENTS_TURN = /^at the beginning of (?:each|an|target|enchanted) opponent(?:'s|’s)\b/;
const SELF_GOES = /^when(?:ever)? (?:~|it|this [a-z]+) (?:dies|leaves the battlefield|is put into a graveyard from the battlefield)$/;
const CREATURE_GOES = /^when(?:ever)? (?:a|an|another|one or more|one or more other|~ or another|this creature or another) (?:[a-z-]+ ){0,3}(?:creature|creatures)(?: you control)? (?:dies|die|leaves the battlefield|leave the battlefield)$/;
const DEATH_EVENTS: ReadonlySet<string> = new Set(["dies", "leaves"]);

/** What a clause does to an OPPONENT with the words of a drawback: cut out before the drawback words are looked for. */
const HITS = /\b(?:each|target|an) opponent (?:loses|discards|sacrifices|mills)(?:(?! and\b| then\b)[^.,;])*/g;
/** THE WORDS THAT ARE NEVER SKIPPED, in the whole clause, a quoted ability's too: a cost, a drawback, a limit, a choice other clauses read, another player's gain. Wide on purpose: a refusal is the safe side. */
const NEVER = /\badditional cost|\benters? (?:the battlefield )?tapped|\bsacrific|\bdiscard|\blose|\bexile|\bskip|\bcan(?:'|’)?t\b|\bcannot\b|\bdon(?:'|’)t\b|\bdoesn(?:'|’)t\b|\bisn(?:'|’)t\b|\bunless\b|\binstead\b|\botherwise\b|\beach (?:other )?player|\bplayers\b|\ball (?:other )?(?:creatures|permanents|lands|players)\b|\bas [^.,]*\benters?\b|\bhave (?:~|it|this [a-z]+) enter\b|\bpay [^.,]*\blife\b|\bdamage to (?:you|~|it|each)\b|\bcosts? (?:an additional |up to )?(?:\{[^{}]+\}|\d+ life)+ more\b|\bbut not\b|\bno more than\b|\bonly (?!once each turn)|\binto (?:your|its owner(?:'|’)s) library|\b(?:top|bottom) of (?:your|their) library\b.*\bin any order|\bopponents? (?:draws?|gains?|creates?|may|controls? it)|\b(?:their|its|his|her) (?:owner|controller)|\bunder (?!your\b)|-\d+\/-|\/-[1-9x]|-x\/|\bdestroy (?:it|~|this|each|all)|\breturn (?:it|~|this|each|all)|\bmaximum hand size is|\bat random\b|\bend the turn\b|\bremove\b|\bthat player\b|\bbecomes? (?!the monarch)/;
/** Reading gaps that say a part of the clause is in no step: nothing proves what that part does. */
const PART_UNREAD: ReadonlySet<string> = new Set(["derive: unclaimed", "derive: refused-trigger", "op: other", "unit: no step", "unit: no clause record", "link: unless", "link: instead", "link: otherwise"]);
/** What helps us whatever it is done to. */
const GAINS: ReadonlySet<string> = new Set(["draw", "gain-life", "create", "scry", "surveil", "shuffle", "reveal", "search", "add-mana", "land-play", "untap", "proliferate", "win-game", "extra-turn", "copy", "monarch"]);
const HIT_OPS: ReadonlySet<string> = new Set(["lose-life", "discard", "sacrifice", "mill", "damage", "exile"]);
/** A hit on opponents, by its op, in the printed words. */
const HIT_WORDS: Readonly<Record<string, RegExp>> = {
  "lose-life": /\b(?:each|target) opponent loses\b/, mill: /\b(?:each|target) opponent mills\b/, discard: /\b(?:each|target) opponent discards\b/, sacrifice: /\b(?:each|target) opponent sacrifices\b/,
  damage: /\bdamage to (?:target|each) opponent\b/,
};
const AIMED_AWAY = /\btarget [^.,]*\b(?:an opponent controls|you don(?:'|’)t control|your opponents control)\b|\bup to (?:one|two|three|x) (?:other )?target\b/;
/** Derive's gap for a clause in which somebody else acts: a step of it that names no player may be theirs. */
const OTHER_ACTS = "who: another player performs";
/** Is this step a gain for us or a hit on opponents? `t`: the effect's words, the card's name as `~`. `others`: another player acts in the clause, so a step that names nobody has to be a hit on opponents by its own words. */
function helps(s: Step, t: string, others: boolean): boolean {
  const v = s.op === "other" ? (s.verb ?? "other") : s.op;
  if (s.who === "each-opponent" || s.who === "target-opponent") return HIT_OPS.has(v);
  if (s.who !== undefined && s.who !== "you") return false;
  if (s.who === undefined && others && !HIT_WORDS[v]?.test(t)) return false;
  if (GAINS.has(v)) return true;
  switch (v) {
    case "put": return s.to === "hand" || s.to === "battlefield";
    case "return": return /\bfrom your graveyard\b/.test(t) && (s.to === "hand" || s.to === "battlefield" || s.to === undefined);
    // Counters only of a kind that is a gain on ours.
    case "add-counter": return /\+1\/\+1 counters?\b/.test(t) && !/\b(?:stun|-\d+\/-\d+|time|fade|age|doom|charge|oil) counters?\b/.test(t) && (s.object === "self" || /\b(?:you control|~|this creature|on it|on them)\b/.test(t));
    case "cost-modify": return /\bcosts? (?:up to )?(?:\{[^{}]+\})+ less\b/.test(t) && !/\bopponents? casts?\b/.test(t);
    case "grant-ability": case "modify-pt": return /\byou control\b|\benchanted (?:creature|land|permanent)\b|\bequipped creature\b|~|\bthis creature\b/.test(t) && !/\bopponents?\b/.test(t);
    case "cast": case "play": return /\byou may (?:cast|play)\b/.test(t);
    // Damage that can only be, or can always be, aimed away from us.
    case "damage": return /\bdamage [^.]*\bto (?:any target|target opponent|each opponent|target player or planeswalker|up to one)\b|\bdeals? \w+ damage to (?:any target|target opponent|each opponent)\b/.test(t);
    case "destroy": case "tap": case "goad": case "exile": return AIMED_AWAY.test(t);
    case "lose-life": case "mill": case "discard": case "sacrifice": return HIT_WORDS[v]!.test(t) && !/\byou (?:lose|mill|discard|sacrifice)\b/.test(t);
    default: return false;
  }
}
/** The clause's words in lower case, the card's own name (whole, a face's, and the part before a comma) as `~`. */
export function plainWords(name: string, text: string): string {
  let t = text;
  for (const face of name.split(" // ")) for (const n of [face, face.split(",")[0]!]) if (n.length > 2) t = t.split(n).join("~");
  return t.toLowerCase().replace(/\s+/g, " ").trim();
}

/** An ability other players may activate too: leaving it alone is not ours to choose. */
const OTHERS_ACTIVATE = /\b(?:players?|opponents?)\b[^.]*\bmay (?:also )?activate\b/i;
/** What says that something happens although we decline, or that the "you may" is a choice made as the card enters, or a permission with a limit. */
const NOT_ONLY_A_CHOICE = /\bif you (?:don(?:'|’)t|do not|can(?:'|’)t)\b|\botherwise\b|\bunless\b|\binstead\b|\benters?\b|\bbut\b|(?<!rather than )(?<!do this |triggers )\bonly\b|\bno more than\b/;
/** A second subject in the sentence of the choice ("you may sacrifice a creature and you lose 1 life"): the "you may" does not reach it. */
const SECOND_SUBJECT = /(?:\band|\bthen|[,;:]) (?:you|your|~|it|this|that|they|those|the|an?|another|other|each|every|target|all|any|spells?|creatures?|permanents?|players?|opponents?|its|their)\b/;
/** CAN WE ALWAYS DECLINE IT? The whole effect is "you may ...", then only what doing it brings ("If you do, ...") and how often it may be done. An intervening "if" before the choice only makes it rarer. */
export function declinable(effect: string): boolean {
  if (NOT_ONLY_A_CHOICE.test(effect)) return false;
  const [choice, ...rest] = effect.replace(/\.$/, "").split(/\.\s+/);
  const m = /^(?:if [^,]*, )?you may (.*)$/.exec(choice!);
  if (m === null || SECOND_SUBJECT.test(m[1]!)) return false;
  return rest.every((x) => /^if you do, |^this ability triggers only once each turn$|^do this only once each turn$/.test(x));
}

/** Statics with no step of their own whose words say all: a gain. */
const PLAIN_GAINS = /^(?:you have no maximum hand size|you may play (?:an additional land|two additional lands) (?:on|during) each of your turns)\.?$/;

// CEILING: the proof is of WORDS and card-form steps, wide on the refusing side: a clause that is not wholly a "you may" and names a sacrifice, a discard, an exile or a life loss refuses the card even where it could hit an opponent only unless `harmless.ts` lists its whole words. Of the card-level unread rows only the unknown triggers may be answered for (`clause-plan.ts` `halfOf`). Measured 2026-12-31 over the 277 decks: 185 distinct cards with a clause that would run alone stay refused (lands that enter tapped among them), of 287 before that list.
/** WHY this clause may be left out while the rest of its card runs, or undefined: the card stays refused. The words are the row's in the not-run report. `u`: its unit, when it has one; `mayGo`: can the card itself leave (`sacrificesOf` of its own clauses, or a class sacrifice of the deck)? */
export function skipReason(card: DeckCard["card"], seg: Clause, u: Unit | undefined, deaths: Deaths, mayGo: boolean): string | undefined {
  if (seg.kind !== "ability" && seg.kind !== "modal") return undefined;
  if (seg.abilityType === "activated" && seg.cost !== undefined) return OTHERS_ACTIVATE.test(seg.text) ? undefined : "skipped, optional: an activated ability";
  if (u === undefined) return undefined;
  const words = plainWords(card.name, seg.text);
  // A creature of toughness 0 lives by what raises it, and the engine keeps it alive whatever that comes to (`sba.ts` `sbaOf`). Leaving out a number that may be none ("+1/+1 for each Mountain you control") would keep a dead creature, so for one only a printed number of counters, or the X that was paid, is a gain.
  if (/\bCreature\b/.test(card.typeLine ?? "") && !(Number.parseInt(card.toughness ?? "", 10) > 0) && /\benters with\b|\bgets? \+/.test(words) && !/\benters with (?:an?|x|one|two|three|four|five|six|seven|eight|nine|ten|twelve) \+1\/\+1 counters? on (?:it|her|him|them)\.?$/.test(words)) return undefined;
  let effect = words;
  const events = u.trigger?.events ?? [];
  if (u.kind === "triggered" && seg.abilityType === "triggered") {
    const at = words.indexOf(","), header = at < 0 ? words : words.slice(0, at);
    if (at < 0) return undefined;
    effect = words.slice(at + 1).trim();
    // CEILING: a combat trigger is left out whatever it does, a drawback too ("Whenever this creature attacks, sacrifice it"): we choose whether to attack or block, and this engine never does. Whoever builds combat must judge these cards again; nothing turns this off by itself. Measured 2026-12-23: 1 card in the 277 decks, 14 in the corpus.
    if (COMBAT_HEADER.test(header) && !OTHER_EVENT.test(header) && !/^at\b/.test(header) && events.length > 0 && events.every((e) => COMBAT_EVENTS.has(e))) return "skipped, cannot fire yet: combat";
    // Opponents' turns do come round, so only a clause with no drawback for us is left out ("that player" is the opponent whose turn it is).
    if (OPPONENTS_TURN.test(header) && onlyHelps(effect.replace(/\bthat player\b/g, "target opponent"), u, seg)) return "skipped, cannot fire yet: an opponent's turn";
  } else if (u.kind !== "static" && !(u.kind === "spell" && seg.abilityType === "spell")) return undefined;
  if (onlyHelps(effect, u, seg)) return "skipped, only helps us or hits opponents";
  // Never a spell's line: its choices are part of what the spell was cast for (and its targets are chosen on casting, CR 601.2c).
  if (u.kind !== "spell" && seg.kind === "ability" && declinable(effect)) return "skipped, optional: we may decline";
  if (u.kind === "triggered") {
    const header = words.slice(0, words.indexOf(","));
    if (events.length > 0 && events.every((e) => DEATH_EVENTS.has(e))) {
      if (SELF_GOES.test(header) && !mayGo && !deaths.any) return SKIPPED_DEATH;
      if (CREATURE_GOES.test(header) && !mayGo && !deaths.any && !deaths.creature) return SKIPPED_DEATH;
    }
  }
  return undefined;
}
/** A trigger that hears tokens and nothing else ("whenever one or more tokens you control enter") cannot fire in a deck whose clauses make none, so it is no clause that works. `withTokens` takes the reason away where a clause makes one it hears. */
export const TOKENS_ONLY = "trigger: hears only tokens, and the engine makes none";
export const SKIPPED_DEATH = "skipped, cannot fire yet: nothing of ours it watches can die";

/** Does this effect only help us, or only hit opponents, by its words and its card form together? */
export function onlyHelps(effect: string, u: Unit, seg: Clause): boolean {
  if (NEVER.test(effect.replace(HITS, "hit"))) return false;
  if (seg.kind !== "ability") return false;
  // A spell's line with a target needs a legal one for the whole spell to be cast (CR 601.2c).
  if (u.kind === "spell" && /\btargets?\b/.test(effect)) return false;
  if (PLAIN_GAINS.test(effect)) return true;
  if (u.read.unread.some((r) => PART_UNREAD.has(r))) return false;
  const steps = stepsOf(u), others = u.read.unread.includes(OTHER_ACTS);
  return steps.length > 0 && steps.every((s) => helps(s, effect, others));
}
