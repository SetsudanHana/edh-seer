/** THE CARD FORM, BUNDLE HALF (spec 2.9, CF1 tasks 1-2; #1993): `CardTags.units`, one `Unit` per printed rules clause (the segmenter's clause) with its steps in RECORD order and `Step.op` in ACTION verbs.
 *  Built in `deriveCardTags` beside `deriveMana`, the `manaLines` precedent: read once at derive time so no consumer parses oracle text again. `abilities` stay the edge records; nothing in the matcher reads `units`.
 *
 *  WHAT IS READ: the records derive itself read, i.e. each clause AFTER `withGrammarActions` and the rewrites that follow it (`deriveAbilities`' `read` entries): for a grammar-sourced card that is the grammar's reading,
 *  not the stored answer. WHICH ABILITY CAME OF WHICH STEP: `deriveAbilities` notes, per ability, the action of its clause record that made it (`ReadSlot`); a step's `abilities` are indices into the FINAL `abilities[]`.
 *  NOTHING IS DROPPED SILENTLY: an ability no clause owns, an id no segment has, a record with no printed clause, and an ability no action made each leave a reason on a unit.
 *
 *  EVERY UNIT CARRIES ITS RESIDUE CHECK (`read`, `residue.ts`): `complete` is true only when the printed clause says nothing the unit does not carry as structure, and `unread` names each thing it does not, in a fixed vocabulary. */
import type { Action } from "../canonicalize.js";
import type { Ability, Amount, CountedReading, FaceForm, FaceKeyword, Op, Payment, Step, SubjectFilter, Unit, UnitKind, Who } from "../schema.js";
import { OPS } from "../schema.js";
import type { ClauseKind } from "../segment.js";
import { EMIT_ACTION, NO_ACTION, VERB_ALIAS, settleCostStrict } from "./action-verbs.js";
import { HEADER_READ, KEYWORD_PARAM, VERB_WORD } from "./census-shared.js";
import { mentionsSelf } from "./self-reference.js";
import { additionalCostOf, unitCostOf } from "./payment.js";
import { cyclingOf } from "./cycling.js";
import { firstEachTurnOf, readLimits } from "./limits.js";
import { landSearchOf } from "./land-search.js";
import { anchorOf, exilePlayOf, exilingMode, willOf } from "./exile-play.js";
import { libraryPilesOf } from "./library-piles.js";
import { libraryTakeOf } from "./library-take.js";
import { choosesCreatureType } from "./chosen-kind.js";
import { effectIfOf } from "./effect-if.js";
import { conditionedOf, SKIPS_DRAW, type Conditioned } from "./condition.js";
import { fromHandOf } from "./from-hand.js";
import { graveyardTakeOf } from "./graveyard-take.js";
import { commanderMode, countedDrawOf } from "./counted-draws.js";
import { drawingMode, ourShareOf } from "./our-share.js";
import { ifOf, triggerFormOf } from "./trigger-form.js";
import { headerPrinted, headerReadWhole } from "./trigger-header.js";
import { WHO_UNREAD, residueOf, type PartFacts, type ResidueFacts, type StepFact } from "./residue.js";

/** One clause record as `deriveAbilities` read it: its id and its actions AFTER the grammar's reading and every rewrite, in record order. */
export interface ReadEntry { id: number | string; actions: readonly Action[]; /** The grammar's reading of the clause (`ClauseRecord.reading`): the verbs it read and who performs them. Absent where it read nothing. */ reading?: readonly { verb: string; actor?: { scope?: string; control?: string } }[]; abilityType?: string; /** The record's trigger `control` ("you", "opponent", "any"): who the trigger's event names, for an unless-pays payer. Absent on a record with no trigger. */ triggerControl?: string }
/** The action of a clause record that made an ability (`action` is an index into `entry.actions`, or -1: made by no action, a drain or a synthesized event). */
export interface ReadSlot { entry: ReadEntry; action: number }

// `reveal` is written by the unit builder from the grammar's reading, never from a stored verb (`revealStepsOf`): a stored `reveal` stays `other`, so the residue names it.
const OP_SET: ReadonlySet<string> = new Set(OPS.filter((o) => o !== "reveal"));
/** Stored verbs whose Op is another word. */
const OP_NAME: Readonly<Record<string, Op>> = { "deal-damage": "damage" };

/** A stored (or emitted) verb as the card form's Op: the alias table first, then the Op list; any other verb is `other`, which keeps the verb. */
export function opOf(raw: string): { op: Op; verb?: string } {
  const v = VERB_ALIAS[raw] ?? raw;
  const named = OP_NAME[v] ?? v;
  return OP_SET.has(named) ? { op: named as Op } : { op: "other", verb: raw };
}

/** Rules clauses: the kinds the engine compiles or refuses (`clause-census.ts` RULES_KINDS). A keyword or reminder clause gets a unit only when an ability or a record is attached to it. */
const RULES_KINDS: ReadonlySet<ClauseKind> = new Set(["ability", "mode", "modal", "chapter", "granted", "level"]);
const KIND_OF_ABILITY: Readonly<Record<string, UnitKind>> = { "on-cast": "spell", activated: "activated", triggered: "triggered", static: "static" };
const KIND_OF_TYPE: Readonly<Record<string, UnitKind>> = { spell: "spell", activated: "activated", triggered: "triggered", static: "static" };
/** What a clause with no ability and no stated type is, by the segmenter's kind: a chapter is a triggered ability, a level or a quoted grant a static one. */
const KIND_OF_SEGMENT: Readonly<Partial<Record<ClauseKind, UnitKind>>> = { chapter: "triggered", level: "static", granted: "static" };

const NUMBER_WORDS: Readonly<Record<string, number>> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
/** The amount a record action states, as the card form holds it: a plain number, X, or the number of opponents. Anything else a record writes in `amount` ("1 for each +1/+1 counter", "that many", "its power") is
 *  `"unread"`: never a guessed number. The number of opponents is read only where derive's scaling basis is `per-opponent` AND the words count the opponents themselves ("the number of opponents you have",
 *  "1 for each opponent you have"): the basis alone also marks "for each creature your opponents control", which is a count of creatures. CEILING: "2 for each opponent" has no card-form amount (no multiplier), so it is unread. */
export function amountOf(raw: string | null | undefined, made: readonly Ability[]): Amount | "unread" | undefined {
  const s = (raw ?? "").trim();
  if (s === "") return undefined;
  if (/^\d+$/.test(s)) return { fixed: Number(s) };
  if (NUMBER_WORDS[s.toLowerCase()] !== undefined) return { fixed: NUMBER_WORDS[s.toLowerCase()]! };
  if (/^x$/i.test(s)) return { x: true };
  if (made.some((a) => a.effect?.scaling === "per-opponent") && /^(?:(?:1|one) for each opponent(?: you have)?|the number of opponents(?: you have)?)$/i.test(s)) return { count: "opponents" };
  return "unread";
}
/** The player an unless-pays names, only where the record and the trigger say it: "you"; "opponent" or "controller" under a trigger whose event names another player (Rhystic Study: the opponent who cast it, `that-player`). Else undefined: unread, never guessed. */
function payerOf(payer: string | undefined, triggerControl: string | undefined): Who | undefined {
  if (payer === "you") return "you";
  if ((payer === "opponent" || payer === "controller") && triggerControl !== undefined && triggerControl !== "you") return "that-player";
  return undefined;
}

const COUNT_WORDS: Readonly<Record<string, number>> = { one: 1, two: 2, three: 3, four: 4, five: 5 };
/** A modal header's choice (CR 700.2) from its words, or undefined where the words are not one of the plain choices. `modeCount` is how many modes the header has: "any number" and "one or more" are up to all of them, and a choice of more modes than there
 *  are is no reading at all (never a wrong `choose`). The words must END at the choice (an optional dash after it): "choose one at random", "choose two. You may choose the same mode more than once", "choose X" and "you may choose one" are unread, as is an
 *  opponent's "chooses". */
export function chooseOf(words: string, modeCount: number): { choose: number; upTo?: true; min?: 1 } | undefined {
  const at = words.search(/\bchoose\b/i);
  if (at < 0 || /\bmay\s+$/i.test(words.slice(0, at))) return undefined;
  // The tail is cut by slice and trim, never by a pattern: one trailing dash or colon is the header's punctuation.
  const tail = words.slice(at).trim();
  const m = /^choose (one or more|one or both|any number|up to (one|two|three|four|five)|(one|two|three|four|five))$/i.exec(/[—–:-]$/.test(tail) ? tail.slice(0, -1).trim() : tail);
  if (!m) return undefined;
  const head = m[1]!.toLowerCase();
  if (m[3]) return COUNT_WORDS[m[3].toLowerCase()]! <= modeCount ? { choose: COUNT_WORDS[m[3].toLowerCase()]! } : undefined;
  if (m[2]) return COUNT_WORDS[m[2].toLowerCase()]! <= modeCount ? { choose: COUNT_WORDS[m[2].toLowerCase()]!, upTo: true } : undefined;
  if (head === "any number") return { choose: modeCount, upTo: true };
  if (head === "one or both") return modeCount === 2 ? { choose: 2, upTo: true, min: 1 } : undefined;
  return modeCount >= 2 ? { choose: modeCount, upTo: true, min: 1 } : undefined;
}

/** The groups the units' bundling sorted abilities and records into, for the derive-corpus census and the tests. */
export interface UnitCounts {
  /** Units written, the card-level one included. */
  units: number;
  /** Units of a keyword or reminder clause (kept only because an ability or a record names them). */
  keywordUnits: number;
  cardLevelUnit: boolean;
  abilities: number;
  /** An ability put on the step of the record action that made it. */
  attributed: number;
  /** An ability of a segment clause that no action made: a step of its own with op `other` (or the emit's op), and the reason `bundle: unattributed ability`. */
  unattributedInUnit: number;
  /** An ability whose `clause` is absent (an implied ability: Ascend, the Aura's enchant line, a static `""`). */
  noClause: number;
  /** An ability with an integer clause id no segment has and no twin maps. */
  unknownClause: number;
  /** An ability whose clause is a non-integer id ("2.1": a normalizer split) put on the unit of its integer part. */
  splitIdMapped: number;
  /** A record or ability with a textless-twin id (`twinClauseOf`) put on the clause it was printed in. */
  twinMapped: number;
  /** A twin record whose actions repeat its partner's: merged, no steps of its own. */
  twinMerged: number;
  /** A twin record whose actions differ from its partner's: its steps are appended to the partner's unit, which says `unit: twin record mapped by content` (the mapping is `twinClauseOf`'s word-overlap guess). */
  twinByContent: number;
  /** Records whose id is no segment's and maps nowhere: their actions are steps of the card-level unit. */
  recordsNoSegment: number;
  /** Rules clauses with no record read and no ability: the unit says `unit: no clause record`. */
  unitsNoRecord: number;
  /** An ability whose face is not its unit's: kept off that unit (never bundle across faces). */
  faceMismatch: number;
  /** A unit carrying more than one record with the same clause id (a duplicate id in a stored answer). */
  duplicateIds: number;
  /** Units with a `cost`; with `mana`; steps with `may`, a stored unless-pays, a fixed / X / opponents amount, and an amount or payer left unread. */
  withCost: number; withMana: number; stepsMay: number; stepsUnless: number; stepsAmountFixed: number; stepsAmountX: number; stepsAmountOpponents: number; stepsAmountUnread: number; stepsUnlessUnread: number;
  /** Abilities that are the cost's or a put's state rather than a step (`Unit.costAbilities`). */
  costAbilities: number;
  /** Modal headers whose unit now holds `modes`, and the mode clauses folded into them; headers whose choice words are not read (`modal: choose unread`, the modes stay units), and the mode units they leave. */
  withModes: number; modeClauses: number; modesUnparsed: number; modeUnitsUnparsed: number;
  /** Units of a costed mode family (escalate, entwine; spree's `+ {cost}` clauses): flagged `later: additional-cost`. */
  modeCosted: number;
  /** Units whose residue check found nothing (`read.complete`). */
  readComplete: number;
  /** Units that function on the stack (`functionsIn`), by the self-cast trigger and by the own-cost modifier; steps whose object is the card itself; units with a `trigger`, and of those, a self one. */
  stackUnits: number; stackBySelfCast: number; stackByOwnCost: number; selfSteps: number; triggerUnits: number; selfTriggers: number;
}
const noCounts = (): UnitCounts => ({ units: 0, keywordUnits: 0, cardLevelUnit: false, abilities: 0, attributed: 0, unattributedInUnit: 0, noClause: 0, unknownClause: 0, splitIdMapped: 0, twinMapped: 0, twinMerged: 0, twinByContent: 0, recordsNoSegment: 0, unitsNoRecord: 0, faceMismatch: 0, duplicateIds: 0, withCost: 0, withMana: 0, stepsMay: 0, stepsUnless: 0, stepsAmountFixed: 0, stepsAmountX: 0, stepsAmountOpponents: 0, stepsAmountUnread: 0, stepsUnlessUnread: 0, costAbilities: 0, withModes: 0, modeClauses: 0, modesUnparsed: 0, modeUnitsUnparsed: 0, modeCosted: 0, readComplete: 0, stackUnits: 0, stackBySelfCast: 0, stackByOwnCost: 0, selfSteps: 0, triggerUnits: 0, selfTriggers: 0 });

/** Words that make an amount a count of something printed in the sentence, not the number a record states. */
const AMOUNT_COUNT_WORDS = /\bfor each\b|\bequal to\b|\btwice\b|\bthat many\b|\bnumber of\b|\bup to\b|\bhalf\b/i;
const VERB_WORD_EXTRA: Readonly<Record<string, RegExp>> = { "add-counter": /\bcounters?\b/i, damage: /\bdeals?\b|\bdamage\b/i, "deal-damage": /\bdeals?\b|\bdamage\b/i, "remove-counter": /\bremove\b/i, tap: /\btaps?\b/i };
/** E5b-F4: how many more lands "play an additional land this turn" lets you play, or undefined for any other play. CEILING: a count is the words "a", "an", "one", "two", "three" or a digit; "an additional land on each of your turns" (a static, no "this turn") is no one-shot step. */
const ADDITIONAL_LANDS = /^(a|an|one|two|three|\d+) additional lands?$/i;
const LAND_COUNT: Readonly<Record<string, number>> = { a: 1, an: 1, one: 1, two: 2, three: 3 };
export function additionalLands(object: string | undefined, sentence: string): number | undefined {
  const m = ADDITIONAL_LANDS.exec((object ?? "").trim());
  if (m === null || !/\bthis turn\b/i.test(sentence)) return undefined;
  const k = m[1]!.toLowerCase();
  return LAND_COUNT[k] ?? Number(k);
}

/** E5b-F4: the land a put takes from your hand, as `Step.object`, or undefined. The put's ability states it on its `enters` emit: `{control: you, token: null, fromZone: hand, owner: you, type: land}` (and `entersTapped` where printed). Anything beyond those keys (a subtype, a mana value, a colour, "basic") is another class this does not carry, so the object stays unset and the unit stays unread. CEILING: a plain "land card" only. Measured 2026-12-19 over the 31,295 derived cards: 18 units on 18 cards become complete (3 spells: Growth Spiral, Eureka Moment, Lessons from Life; 15 activated, triggered or modal units: Broken Bond, Gretchen Titchwillow, Walking Atlas ...), 24 more lose `filter: no object` and stay unread for another reason. */
const HAND_LAND_IGNORED: ReadonlySet<string> = new Set(["control", "token", "fromZone", "owner", "entersTapped"]);
export function handLandOf(made: readonly Ability[]): SubjectFilter | undefined {
  const subjects = made.flatMap((a) => (a.emits ?? []).filter((e) => e.verb === "enters" && e.subject !== undefined).map((e) => e.subject as unknown as Record<string, unknown>));
  if (subjects.length !== 1) return undefined;
  const s = subjects[0]!;
  if (s.fromZone !== "hand" || s.owner !== "you" || s.control !== "you" || (s.token !== null && s.token !== undefined)) return undefined;
  const rest = Object.entries(s).filter(([k, v]) => !HAND_LAND_IGNORED.has(k) && v !== undefined && v !== null && v !== false);
  return rest.length === 1 && rest[0]![0] === "type" && rest[0]![1] === "land" ? { control: "you", token: null, type: "land" } : undefined;
}

/** E5b-F6 T10 (CR 701.21a): the class of our permanents a sacrifice step names, as `Step.object`, or undefined. A sacrifice effect has no effect subject (`effect.kind` is ""): the class is on its `sacrifice` emit, `{control: you, token: null, type}`. Anything beyond the type (another, a subtype, a colour, a mana value, "attacking"), another player's sacrifice (`control: opp`, `edict`) and the card itself (`self`) are other readings, so the object stays unset and the unit stays unread. CEILING: a plain type word only (a string, or a list of them: "a creature or planeswalker"). Measured 2026-12-20 over the 31,295 derived cards: 224 units over the corpus read gain a sacrifice object (222 lose `filter: no object`, 2 lose `bundle: duplicate step`), 36 of them become complete (listed and checked against oracle text, E5b-F6 T10 commit); every other sacrifice step keeps no object and stays unread. */
const SACRIFICE_IGNORED: ReadonlySet<string> = new Set(["control", "token"]);
export function sacrificeClassOf(made: readonly Ability[]): SubjectFilter | undefined {
  // A step whose ability states a class of its own (`effect.subject`: "sacrifice all artifacts") keeps that reading.
  if (made.some((a) => a.effect?.subject !== undefined && Object.keys(a.effect.subject).length > 0)) return undefined;
  const subjects = made.flatMap((a) => (a.emits ?? []).filter((e) => e.verb === "sacrifice" && e.subject !== undefined).map((e) => e.subject as unknown as Record<string, unknown>));
  if (subjects.length === 0 || new Set(subjects.map((s) => JSON.stringify(s))).size !== 1) return undefined;
  const s = subjects[0]!;
  if (s.control !== "you" || (s.token !== null && s.token !== undefined)) return undefined;
  const rest = Object.entries(s).filter(([k, v]) => !SACRIFICE_IGNORED.has(k) && v !== undefined && v !== null && v !== false);
  if (rest.length !== 1 || rest[0]![0] !== "type") return undefined;
  const type = rest[0]![1];
  if (typeof type === "string") return { control: "you", token: null, type };
  if (Array.isArray(type) && type.length > 0 && type.every((t) => typeof t === "string")) return { control: "you", token: null, type: type as string[] };
  return undefined;
}

/** E5b-F5: where in your own library a put says the cards go: `top`, `bottom`, both ("both on top of your library or both on the bottom of your library": the player's choice), or undefined (an Nth-from-the-top, another player's library). */
const ON_TOP = /\bon top of your library\b|\bon top(?! of)\b/i;
const ON_BOTTOM = /\bon the bottom of your library\b/i;
export function libraryPosition(sentence: string): "top" | "bottom" | "either" | undefined {
  const top = ON_TOP.test(sentence), bottom = ON_BOTTOM.test(sentence);
  if (top && bottom) return /\bboth on top of your library or both on the bottom of your library\b/i.test(sentence) ? "either" : undefined;
  return top ? "top" : bottom ? "bottom" : undefined;
}
/** E5b-F5 T4a: how many cards "look at the top three cards of your library, then put them back in any order" leaves in place, or undefined (another count, another verb after the look: "put one into your hand"). CEILING: a count is the words "two", "three", "four", "five" or a digit; "the top X cards" stays unread. */
const TOP_CARDS = /^the top (two|three|four|five|\d+) cards of your library$/i;
const COUNT_WORD: Readonly<Record<string, number>> = { two: 2, three: 3, four: 4, five: 5 };
export function topCardsBack(object: string | undefined, sentence: string): number | undefined {
  const m = TOP_CARDS.exec((object ?? "").trim());
  if (m === null || !/\bthen put them back in any order\b/i.test(sentence)) return undefined;
  const k = m[1]!.toLowerCase();
  return COUNT_WORD[k] ?? Number(k);
}
/** E5b-F5 T4a: the card a tutor found ("put that card on top", "put it on top of your library"). */
const FOUND_CARD = /^(?:(?:that|the) card|it)(?: on top(?: of your library)?)?$/i;
/** E5b-F5: how many cards "two cards from your hand" names (the stored amount is missing on some records, so the words are read). CEILING: a count is the words "a", "an", "one", "two", "three" or a digit; "X cards" and "any number of cards" stay unread. */
const HAND_CARDS = /^(a|an|one|two|three|\d+) cards? from your hand$/i;
export function handCardCount(object: string | undefined): number | undefined {
  const m = HAND_CARDS.exec((object ?? "").trim());
  if (m === null) return undefined;
  const k = m[1]!.toLowerCase();
  return LAND_COUNT[k] ?? Number(k);
}

/** The sentence of `text` that prints the `nth` action of `verb` (the whole text when the verb has no word or no sentence holds it). */
export function sentenceOf(text: string, verb: string, nth: number): string {
  const v = VERB_ALIAS[verb] ?? verb;
  const re = VERB_WORD[v] ?? VERB_WORD_EXTRA[v];
  if (!re || text === "") return text;
  const sentences = text.split(/(?<=[.!?])\s+/).filter((x) => re.test(x));
  return sentences.length === 0 ? text : sentences[Math.min(nth, sentences.length - 1)]!;
}
/** E5b-F6 T9 (CR 701.9b): the sentence discards a card at random: one discard verb, and "at random" after it ("discard a card at random", "discard two cards at random"). A sentence with two discards ("discard a card, then discard a card at random") is not claimed: which one is random is not read. */
const RANDOM_DISCARD = /\bdiscards? [^.;]*?\bat random\b/i;
export function randomDiscard(sentence: string): boolean {
  return RANDOM_DISCARD.test(sentence) && (sentence.match(/\bdiscards?\b/gi) ?? []).length === 1;
}
/** What a printed "reveal" may name for the unit to carry it as a plain step: the card or cards the clause just searched for or took ("reveal it", "reveal them", "reveal that card", "reveal those cards", "reveal the card(s)"). */
const REVEAL_BACK_REFERENCES: readonly string[] = ["it", "them", "that card", "those cards", "the card", "the cards"];
/** Whether the nth printed "reveal" of a clause text reveals a back-reference and is unconditional ("you MAY reveal ..." is an optional step the form would have to carry as `may`). String scans only. */
function plainReveal(text: string, nth: number): boolean {
  const lower = text.toLowerCase();
  let from = 0;
  for (let seen = 0; ; seen++) {
    let at = -1;
    for (let k = from; k < lower.length; k++) {
      if (lower.startsWith("reveal", k) && (k === 0 || !/[a-z]/.test(lower[k - 1]!))) { at = k; break; }
    }
    if (at < 0) return false;
    let end = at + "reveal".length;
    if (lower[end] === "s") end++;
    if (seen === nth) {
      if (/[a-z]/.test(lower[end] ?? " ")) return false;
      if (lower.slice(Math.max(0, at - 4), at) === "may ") return false;
      const rest = lower.slice(end).trimStart();
      return REVEAL_BACK_REFERENCES.some((w) => rest.startsWith(w) && !/[a-z]/.test(rest[w.length] ?? " "));
    }
    from = end;
  }
}
/**
 * CF1b round 2 (#1993): THE REVEAL STEPS of one record. `canonicalize` drops `reveal` from every record, so the grammar's reading (`ReadEntry.reading`, in printed order) is the only place the verb survives. Each reading `reveal` becomes a step positioned
 * after the step of the reading verb before it (matched against the record's kept verbs, in order), else before the first kept step. A reveal that is not a plain back-reference (a hand, the top card, another player's reveal, "may reveal") is a step with
 * `unread: ["reveal object"]`, so the residue names `op: reveal` and the unit is not complete. CEILING: the reveal is a bare step (no object, no zone, no actor): nothing downstream reads it yet.
 */
function revealStepsOf(reading: NonNullable<ReadEntry["reading"]> | undefined, text: string, kept: readonly { verb: string; step: Step }[]): { step: Step; prev: Step | undefined; next: Step | undefined; pos: number }[] {
  if (!reading || !reading.some((x) => x.verb === "reveal")) return [];
  const out: { step: Step; prev: Step | undefined; next: Step | undefined; pos: number }[] = [];
  let j = 0, nth = 0;
  for (const x of reading) {
    if (x.verb === "reveal") {
      const actorIsYou = x.actor === undefined || ((x.actor.scope === undefined || x.actor.scope === "you") && (x.actor.control === undefined || x.actor.control === "you"));
      const step: Step = { op: "reveal" };
      if (!actorIsYou || !plainReveal(text, nth)) step.unread = ["reveal object"];
      out.push({ step, prev: j > 0 ? kept[j - 1]!.step : undefined, next: kept[j]?.step, pos: j });
      nth++;
    } else if (j < kept.length && (VERB_ALIAS[x.verb] ?? x.verb) === kept[j]!.verb) j++;
  }
  return out;
}

/** A search that names more than one card to find ("a Forest card and a Plains card", "an Aura card and/or an Equipment card", "a Plains card, an Island card, a Swamp card, and a Mountain card"): the target is cut at the printed
 *  ", reveal" / ", put" / ", then" and split on ", ", " and/or " and " and "; more than one piece naming a card is several cards. "an Aura, Equipment, or Spacecraft card" is one card of three kinds, "an instant card or a card with flash" one of two.
 *  Words split with no regex (a split on a regex alternation is a CodeQL-prone shape). */
export function searchesSeveralCards(sentence: string): boolean {
  const lower = sentence.toLowerCase();
  const at = lower.indexOf(" for ", Math.max(0, lower.indexOf("search")));
  if (at < 0) return false;
  let target = lower.slice(at + 5);
  for (const stop of [", reveal", ", put", ", then", " and put", ".", ";"]) { const i = target.indexOf(stop); if (i >= 0) target = target.slice(0, i); }
  const pieces = target.split(", ").flatMap((x) => x.split(" and/or ")).flatMap((x) => x.split(" and "));
  return pieces.filter((x) => x.split(" ").some((w) => w === "card" || w === "cards")).length > 1;
}
/** How many unclaimed puts a SPLIT PUT accounts for: a search for exactly two cards ("up to two basic land cards") whose text prints "the other", and the unit's puts into the hand (the step "the other" is). 0 for any other unit. */
export function splitPutCount(facts: readonly { step: Step }[], text: string): number {
  if (!/\bthe other\b/i.test(text)) return 0;
  const two = facts.some((f) => f.step.op === "search" && f.step.amount !== undefined && "fixed" in f.step.amount && f.step.amount.fixed === 2);
  return two ? facts.filter((f) => f.step.op === "put" && f.step.to === "hand").length : 0;
}
/** The number of cards a search names after "up to" ("search your library for up to two basic land cards"), when it is a worded or digit number; undefined for "up to X" and for any other count. Words are split with no regex (CodeQL-prone shape). */
export function upToSearchCount(sentence: string): number | undefined {
  const lower = sentence.toLowerCase();
  const at = lower.indexOf(" for up to ", Math.max(0, lower.indexOf("search")));
  if (at < 0) return undefined;
  const word = lower.slice(at + 11).split(" ")[0] ?? "";
  const n = /^\d{1,2}$/.test(word) ? Number(word) : NUMBER_WORDS[word];
  return n !== undefined && n >= 1 ? n : undefined;
}
/** An enters-with sentence whose subject is not the card itself: "that creature enters with X additional +1/+1 counters" (Communal Brewing), "each other Vehicle and creature enters with ...". "it" is the card only after a clause that names the card
 *  ("If this creature was kicked, it enters with ..."). Subjects it cannot place are not self either. */
export function entersWithNotSelf(text: string, cardName: string): boolean {
  const short = cardName.split(",")[0]!.toLowerCase();
  for (const sent of text.split(/(?<=[.!?])\s+/)) {
    const m = /(^|[\s,])((?:this [a-z]+|that [a-z]+|each [a-z ]+?|another [a-z]+|it|~)) enters(?: the battlefield)? with\b/i.exec(sent);
    if (!m) continue;
    const subject = m[2]!.toLowerCase();
    if (/^this /.test(subject) || subject === "~") continue;
    if (subject === "it") { if (mentionsSelf(sent.slice(0, m.index)) || (short !== "" && sent.toLowerCase().slice(0, m.index).includes(short))) continue; return true; }
    return true;
  }
  return false;
}

export interface UnitsInput {
  /** The FINAL `CardTags.abilities`: a step's `abilities` index it. */
  abilities: readonly Ability[];
  /** Per ability (same index), the action that made it, where `deriveAbilities` knew; `undefined` for an ability it did not note (an implied one, or one a later pass rebuilt). */
  slotOf: readonly (ReadSlot | undefined)[];
  /** Every clause record read, in record order. */
  read: readonly ReadEntry[];
  clauseKinds: Readonly<Record<number, ClauseKind>>;
  clauseFaces?: Readonly<Record<number, number>>;
  clauseParents?: Readonly<Record<number, number>>;
  clauseTwins?: Readonly<Record<number, number>>;
  /** Clause id -> the verbs the clause's own cost performs (`Clause.costActions`) and the clause text: what `settleCost` needs to take them off the steps. */
  clauseCostActions?: Readonly<Record<number, readonly string[]>>;
  /** Clause id -> the clause's printed cost (`Clause.cost`): its items, with their objects, decide which step is the cost (`settleCostStrict`). */
  clauseCosts?: Readonly<Record<number, string>>;
  clauseTexts?: Readonly<Record<number, string>>;
  /** Clause id -> the segmenter's marker: a modal spell's header has no text of its own, its words ("Choose two") are the marker. */
  clauseMarkers?: Readonly<Record<number, string>>;
  /** The modal headers `segment()` found (`modalHeaderIds`): a mode whose parent is not one is a mode of an ability word, Tiered or a chapter. */
  modalHeads?: ReadonlySet<number>;
  /** The records came from the grammar's own reading (`DeriveInput.readings`): their order is the printed order, so `order: unverified` is for the model path alone. */
  fromGrammar?: boolean;
  /** The card's name, for a clause that names the card itself instead of "this creature". */
  cardName?: string;
  /** `unclaimed` and `unknownTriggers` as derive recorded them: the shipped shards drop `unclaimed`, so `read` carries them. */
  unclaimedAt?: readonly { clause: number | string; verb?: string }[];
  unknownTriggers?: readonly string[];
  /** `paymentOf` for an unless-pays cost ("{1}", "sacrifice a creature"); undefined when the words are not a cost it reads. */
  paymentOf?: (cost: string) => Payment | undefined;
  /** A trigger grammar event as the engine's verb (`normalizeTriggerVerb`, derive.ts); absent = no qualified trigger header is read (`trigger-header.ts`). */
  triggerVerbOf?: (event: string) => string | null;
  /** CR 605.1a for a unit's activated abilities: derive's own group test (`manaAbilityGroup`), so `stampManaRider` and `Unit.mana` cannot disagree. */
  isManaGroup?: (group: readonly Ability[], clause: number) => boolean;
}

interface Draft { clause: number; steps: Step[]; unread: string[]; entries: number; abilities: Ability[]; costAbilities: number[]; /** Abilities that got a step of their own for want of an action (`ownStep`). */ ownSteps: number }

/** One keyword with no argument ("flash", "convoke", "first strike"): no digit, cost, quote or verb. */
const BARE_KEYWORD = /^[a-z]{3,20}(?: [a-z]{3,20})?$/;
/** CF3a (CR 702.8a; cycling, CR 702.29): the faces that PRINT Flash or a cycling ability, from the card's keyword lines (segment kind `keyword`, or an `ability` segment that is only a list of bare keywords: "Flash; convoke"), as the face form's keyword record. A keyword line is a list ("Flash", "Flying, flash"); reminder text is already cut from the clause text.
 *  A flash grant ("You may cast spells as though they had flash") is an `ability` clause, not a keyword line, so it marks nothing. */
export function faceKeywords(clauseKinds: Readonly<Record<number, ClauseKind>>, clauseTexts: Readonly<Record<number, string>> | undefined, clauseFaces: Readonly<Record<number, number>> | undefined): FaceForm[] {
  const faces = new Map<number, FaceKeyword[]>();
  for (const id of Object.keys(clauseKinds).map(Number).sort((a, b) => a - b)) {
    const items = (clauseTexts?.[id] ?? "").split(/[,;\n]/).map((k) => k.trim().toLowerCase());
    // "Flash; convoke" (Angel of Salvation) segments as an `ability`, not a `keyword`: a list of bare keywords is a keyword line either way; so is "Artifact landcycling {2}" (Sojourner's Companion), which the source lists as no keyword
    if (clauseKinds[id] !== "keyword" && !(clauseKinds[id] === "ability" && (items.every((k) => BARE_KEYWORD.test(k)) || items.every((k) => cyclingOf(k) !== undefined)))) continue;
    const face = clauseFaces?.[id] ?? 0, has = faces.get(face) ?? [];
    if (items.includes("flash") && !has.some((k) => k.name === "flash")) has.push({ name: "flash" });
    for (const item of items) { const c = cyclingOf(item); if (c !== undefined) has.push(c); }
    if (has.length > 0) faces.set(face, has);
  }
  return [...faces].sort(([a], [b]) => a - b).map(([face, keywords]) => ({ face, keywords }));
}

const NO_OBJECT = "filter: no object";
/** What the residue says of a clause that is only an additional cost, all of it about the cost. */
const COST_CLAUSE_UNREAD: ReadonlySet<string> = new Set(["later: additional-cost", "kind: static-effect", "op: pay", "filter: no object"]);
export function buildUnits(input: UnitsInput): { units: Unit[]; counts: UnitCounts; faces: FaceForm[] } {
  const { abilities, slotOf, read, clauseKinds, clauseFaces, clauseParents, clauseTwins, clauseTexts, clauseMarkers, clauseCosts } = input;
  const counts = noCounts();
  counts.abilities = abilities.length;
  const drafts = new Map<number, Draft>();
  const draftOf = (clause: number): Draft => { let d = drafts.get(clause); if (!d) { d = { clause, steps: [], unread: [], entries: 0, abilities: [], costAbilities: [], ownSteps: 0 }; drafts.set(clause, d); } return d; };
  const flag = (d: Draft, reason: string): void => { if (!d.unread.includes(reason)) d.unread.push(reason); };
  // The card-level unit (clause 0): abilities no printed clause owns, and records with no printed clause.
  const orphan = (): Draft => draftOf(0);
  for (const id of Object.keys(clauseKinds).map(Number)) if (RULES_KINDS.has(clauseKinds[id]!)) draftOf(id);

  /** A clause id (an ability's or a record's) as the segment clause it belongs to: the id itself, a textless twin's printed clause, or a normalizer split's integer part ("2.1" -> 2). */
  const resolve = (key: number | string): { clause: number; via?: "twin" | "split" } | null => {
    const n = typeof key === "number" ? key : Number(key);
    if (!Number.isFinite(n)) return null;
    if (Number.isInteger(n)) {
      if (clauseKinds[n] !== undefined) return { clause: n };
      const twin = clauseTwins?.[n];
      return twin !== undefined && clauseKinds[twin] !== undefined ? { clause: twin, via: "twin" } : null;
    }
    const whole = Math.trunc(n);
    return clauseKinds[whole] !== undefined ? { clause: whole, via: "split" } : null;
  };

  // ---- the steps: each record's actions, in record order, once per record (a record visited twice, a mode under two header triggers, is one record).
  /** Per record: its unit's draft, and per action index the step it made (a number), `"cost"` for a verb that is the unit's cost or a put's state, or undefined for no action (`none`). */
  const stepAt = new Map<ReadEntry, { draft: Draft; at: (number | "cost" | undefined)[] }>();
  /** The reveal steps (`revealStepsOf`) to put before / after a step when the draft is finished: step indices (`at`, `Step.abilities`) are positions in `d.steps`, so a reveal is never spliced into it. */
  const revealBefore = new Map<Step, Step[]>();
  const revealAfter = new Map<Step, Step[]>();
  /** The record action each step came from, for the amount, may and unless read below. */
  const actionOfStep = new Map<Step, { action: Action; entry: ReadEntry; /** Which of the record's actions of this verb it is (0 = the first): the sentence it was printed in. */ nth: number }>();
  const firstOfClause = new Map<number, ReadEntry>();
  /** Per record: the live verbs (aliased, the cost's taken off) in stored order, and the records each clause read: what the order check compares. */
  const recordVerbs = new Map<ReadEntry, string[]>();
  const readingOf = new Map<ReadEntry, NonNullable<ReadEntry["reading"]>>();
  /** Per record: its printed clause text, for the sentence a step's amount, unless and self are judged on. */
  const entryText = new Map<ReadEntry, string>();
  const entriesOf = new Map<number, ReadEntry[]>();
  const opsOf = (e: ReadEntry): string[] => e.actions.filter((a) => !NO_ACTION.has(a.verb ?? "other")).map((a) => JSON.stringify(opOf(a.verb ?? "other")));
  for (const e of read) {
    const r = resolve(e.id);
    const d = r ? draftOf(r.clause) : orphan();
    if (!r) { counts.recordsNoSegment++; flag(d, "unit: record has no printed clause"); }
    const prior = r ? firstOfClause.get(r.clause) : undefined;
    // A textless twin that repeats its printed clause's actions adds no steps: its abilities are attributed to the partner's.
    // CEILING: the merge is on EQUAL ops only (same ops in the same order, after the alias table). A twin with other ops is appended as steps of the partner's unit and flagged: `twinClauseOf` trusts its word-overlap guess for the face, not for the content.
    if (r?.via === "twin" && prior && opsOf(prior).join() === opsOf(e).join() && prior.actions.length === e.actions.length) {
      counts.twinMapped++; counts.twinMerged++;
      stepAt.set(e, stepAt.get(prior)!);
      continue;
    }
    if (r?.via === "twin") { counts.twinMapped++; counts.twinByContent++; flag(d, "unit: twin record mapped by content"); }
    if (r && !prior) firstOfClause.set(r.clause, e);
    d.entries++;
    if (r) entriesOf.set(r.clause, [...(entriesOf.get(r.clause) ?? []), e]);
    // The clause's cost verbs and a put's tapped state are no steps (`settleCost`, shared with the census).
    // CEILING: an action whose verb is `none` (a keyword line filed as an action) is no step and keeps no position among the steps; `Step.abilities` and `settleCost` index the live actions only, so it is invisible to both.
    const liveAt = e.actions.map((a, i) => i).filter((i) => !NO_ACTION.has(e.actions[i]!.verb ?? "other"));
    const verbs = liveAt.map((i) => { const v = e.actions[i]!.verb ?? "other"; return VERB_ALIAS[v] ?? v; });
    const objects = liveAt.map((i) => String(e.actions[i]!.object ?? ""));
    const settled = settleCostStrict(verbs, objects, liveAt.map((i) => e.actions[i]!.self === true), r ? clauseCosts?.[r.clause] ?? "" : "", r ? clauseTexts?.[r.clause] ?? "" : "", liveAt.map((i) => String(e.actions[i]!.amount ?? "")));
    if (settled.unsettled) flag(d, "cost: unsettled");
    if (r) entryText.set(e, clauseTexts?.[r.clause] ?? "");
    recordVerbs.set(e, verbs.filter((_, k) => !settled.gone.has(k)));
    // CF1b: the grammar's reading lists the cost's verbs and the put's "tapped" too; the order check compares what the unit's steps are, so each verb the unit settled away (a cost, a tapped state) is taken out of the reading once.
    if (e.reading) {
      const rest = e.reading.map((x) => ({ ...x }));
      verbs.forEach((v, k) => { if (!settled.gone.has(k)) return; const at = rest.findIndex((x) => (VERB_ALIAS[x.verb] ?? x.verb) === v); if (at >= 0) rest.splice(at, 1); });
      readingOf.set(e, rest);
    }
    const at: (number | "cost" | undefined)[] = e.actions.map(() => undefined);
    liveAt.forEach((i, k) => {
      if (settled.gone.has(k)) { at[i] = "cost"; return; }
      const a = e.actions[i]!;
      const step: Step = opOf(a.verb ?? "other");
      at[i] = d.steps.length;
      d.steps.push(step);
      actionOfStep.set(step, { action: a, entry: e, nth: verbs.slice(0, k).filter((v) => v === verbs[k]).length });
    });
    if (settled.tapState) {
      const putLike = liveAt.map((i, k) => ({ i, k })).filter(({ k }) => !settled.gone.has(k) && ["put", "return", "create", "search"].includes(verbs[k]!));
      const put = putLike.find(({ k }) => verbs[k] === "put") ?? putLike[0];
      if (put) d.steps[at[put.i] as number]!.state = { tapped: true };
    }
    // CF1b round 2: the printed "reveal it" is a step of its own, in the order the grammar read it (CR 701.20). No record carries it (`canonicalize` drops the verb), so it comes from the reading.
    const reveals = revealStepsOf(readingOf.get(e), entryText.get(e) ?? "", liveAt.map((i, k) => k).filter((k) => !settled.gone.has(k)).map((k) => ({ verb: verbs[k]!, step: d.steps[at[liveAt[k]!] as number]! })));
    if (reveals.length > 0) {
      const rv = [...(recordVerbs.get(e) ?? [])];
      reveals.forEach((r, n) => {
        rv.splice(r.pos + n, 0, "reveal");
        if (r.prev) revealAfter.set(r.prev, [...(revealAfter.get(r.prev) ?? []), r.step]);
        else if (r.next) revealBefore.set(r.next, [...(revealBefore.get(r.next) ?? []), r.step]);
        else d.steps.push(r.step);
      });
      recordVerbs.set(e, rv);
    }
    stepAt.set(e, { draft: d, at });
  }

  // ---- the abilities: onto the step that made them, else a step of their own with a reason.
  const stepIndices = new Map<Step, number[]>();
  const attach = (step: Step, i: number): void => { const l = stepIndices.get(step) ?? []; l.push(i); stepIndices.set(step, l); };
  const faceOf = (clause: number): number => clauseFaces?.[clause] ?? 0;
  /** An ability that no action made: its own step, `other` unless it is a `""` ability whose event is an action by another name (EMIT_ACTION). */
  /** The steps an ability made for want of any action (`ownStep`): a modal header's own are its `headerAbilities`, not a first mode's. */
  const own = new Set<Step>();
  const ownStep = (a: Ability): Step => {
    const emitted = a.effect?.kind === "" ? (a.emits ?? []).map((e) => EMIT_ACTION[e.verb] ?? VERB_ALIAS[e.verb]).find((v) => v !== undefined) : undefined;
    if (emitted !== undefined) return opOf(emitted);
    return { op: "other", verb: a.effect?.kind || (a.emits ?? [])[0]?.verb || "ability" };
  };
  abilities.forEach((a, i) => {
    const slot = slotOf[i];
    const placed = slot ? stepAt.get(slot.entry) : undefined;
    const at = placed && slot && slot.action >= 0 ? placed.at[slot.action] : undefined;
    let home: Draft | undefined;
    if (a.clause === undefined) { counts.noClause++; home = orphan(); flag(home, "bundle: unattributed ability"); }
    else {
      const r = resolve(a.clause);
      if (!r) { counts.unknownClause++; home = orphan(); flag(home, "bundle: unattributed ability"); }
      else {
        if (r.via === "split") counts.splitIdMapped++;
        // The record's own unit wins over the ability's clause id (a twin's abilities are numbered by the twin).
        home = placed && at !== undefined ? placed.draft : draftOf(r.clause);
        if (home.clause !== 0 && (a.face ?? 0) !== faceOf(home.clause)) { counts.faceMismatch++; home = orphan(); flag(home, "bundle: unattributed ability"); }
        else if (r.via === "twin" && !(placed && at !== undefined)) counts.twinMapped++;
      }
    }
    home.abilities.push(a);
    if (home.clause !== 0 && placed && at !== undefined && placed.draft === home) {
      // CF1b round 3: a cost record states no effect (every other cost record has effect.kind ""): one that does (Steelshaper Apprentice's bounce) states the cost twice.
      if (at === "cost") { home.costAbilities.push(i); counts.costAbilities++; if ((abilities[i]!.effect?.kind ?? "") !== "") flag(home, "cost: unsettled"); return; }
      attach(home.steps[at]!, i); counts.attributed++; return;
    }
    if (home.clause !== 0) { counts.unattributedInUnit++; flag(home, "bundle: unattributed ability"); }
    const mine = ownStep(a);
    own.add(mine); home.ownSteps++;
    home.steps.push(mine);
    attach(mine, i);
  });

  // ---- what a step says beyond its op: `may`, a stored unless-pays, and the amount (fixed, X, the number of opponents), from the record action derive read.
  const finishStep = (step: Step, from: { action: Action; entry: ReadEntry; nth: number } | undefined, made: readonly Ability[], indices: number[] | undefined, granted: boolean): Step => {
    const out: Step = { ...step };
    if (from) {
      const { action, entry } = from;
      const text = entryText.get(entry) ?? "";
      const sentence = sentenceOf(text, action.verb ?? "other", from.nth);
      // THE CARD ITSELF, where the action grammar READ it so (`Action.self`), never from the stored words. A quoted grant's "this creature" is the grantee (the segmenter's `granted` clause): it is no self step. An enters-with whose subject is
      // "that creature" / "it" of a cast trigger / "each ..." is another object's counters (Communal Brewing): not self, though the grammar's reading says so.
      if (action.self === true && !granted && !(["add-counter", "other"].includes(out.op) && entersWithNotSelf(text, input.cardName ?? ""))) { out.object = "self"; counts.selfSteps++; }
      if (action.optional === true) { out.may = true; counts.stepsMay++; }
      // E5b-F6 T10: "sacrifice a land", "sacrifice a permanent": the class of the permanent, off the sacrifice emit.
      if (out.op === "sacrifice" && out.object === undefined) { const f = sacrificeClassOf(made); if (f !== undefined) out.object = f; }
      if (action.unless?.cost) {
        const payer = payerOf(action.unless.payer, entry.triggerControl);
        // An unless-pays is the printed word "unless" bound to THIS step's sentence; "you may pay X. If you do, ..." and "sacrifice a creature or pay {3}" are not it.
        if (!/\bunless\b/i.test(sentence)) { (out.unread ??= []).push("unless unbound"); }
        else if (payer) {
          out.when = { kind: "unless-pays", payer, cost: input.paymentOf?.(action.unless.cost) ?? { other: [action.unless.cost] } };
          counts.stepsUnless++;
        } else { (out.unread ??= []).push("unless payer"); counts.stepsUnlessUnread++; }
      }
      // CF1b: the zones a put prints, written only where the sentence says them in your own words ("put a land card from your hand onto the battlefield", "put that card into your hand").
      // "Put THIS CARD from your hand onto the battlefield" is an ability that works from the hand (CR 113.6): it stays `zone: hand` until the form carries where an ability functions (CF3).
      // CEILING: only a put, only the hand as source or destination (and the library, where a position is stated). A put INTO the library carries `Step.position` (top, bottom, either) where the words say on top / on the bottom (E5b-F5); an Nth-from-the-top, another player's library and a put with no stated count stay unread, a library source after a search is the search's own result, and the graveyard / exile / stack stay `zone: <zone>` in the residue: their steps carry no zone.
      if (out.op === "put") {
        if (action.fromZone === "hand" && /\bfrom your hand\b/i.test(sentence) && !/\bthis card\b/i.test(sentence)) {
          out.from = "hand";
          // E5b-F4: the class of the card taken out of the hand, read off the `enters` emit the put made ("a land card from your hand": a land card, owner you, from the hand). Only a plain land is carried: any other qualifier stays unread.
          const f = handLandOf(made);
          if (f !== undefined) out.object = f;
        }
        if (action.toZone === "hand" && /\b(?:into|to|in) your hand\b/i.test(sentence)) out.to = "hand";
        // E5b-F5 T4a: the top cards of your library put back where they were (CR 701.20e: Ponder), and the card a tutor found put on top after the shuffle (CR 701.24b, CR 701.24g).
        if (action.fromZone === "library" && action.toZone === "library") {
          const n = topCardsBack(action.object, sentence);
          if (n !== undefined) { out.from = "library"; out.to = "library"; out.position = "top"; out.amount = { fixed: n }; }
          else if (FOUND_CARD.test((action.object ?? "").trim()) && libraryPosition(sentence) === "top") { out.to = "library"; out.position = "top"; }
        }
        // E5b-F5: cards put from your hand onto your own library, where the words say where (on top, on the bottom, or the player's choice of the two) and how many.
        if (out.from === "hand" && action.toZone === "library") {
          const pos = libraryPosition(sentence);
          const n = handCardCount(action.object);
          if (pos !== undefined && n !== undefined) { out.to = "library"; out.position = pos; out.amount = { fixed: n }; }
        }
      }
      if (out.op === "discard" && randomDiscard(sentence)) out.random = true;
      if (out.op !== "other" && out.op !== "add-mana") {
        let amt = amountOf(action.amount, made);
        // An amount counted from the sentence ("for each ...", "equal to", "twice X", "that many", "the number of", "up to", "where X is ...") is not the number the record states: a count of opponents where the sentence is "For each opponent, <verb>",
        // else unread, never the record's N.
        if (amt !== undefined && amt !== "unread" && !("count" in amt)) {
          const first = sentence.trim();
          if (/^for each opponent(?: you have)?,/i.test(first) && (action.amount ?? "").trim() !== "" && /^(?:1|one)$/i.test((action.amount ?? "").trim())) amt = { count: "opponents" };
          else if (/^for each\b/i.test(first) || AMOUNT_COUNT_WORDS.test(sentence) || ("x" in amt && /\bwhere x is\b/i.test(text))) amt = "unread";
        }
        // CF1b: "Search your library for a Forest card and a Plains card" is a search for TWO cards; the record's amount of 1 is the search, not the cards found.
        if (out.op === "search" && searchesSeveralCards(sentence)) amt = "unread";
        // E5b-F2: "search your library for up to two basic land cards" is a search for up to TWO cards (CR 701.23a; the player may find fewer, 701.23b): the worded number after "up to" is the count and the step says `upTo`. "up to X" stays counted.
        else if (out.op === "search" && amt === "unread") {
          const n = upToSearchCount(sentence);
          if (n !== undefined) { amt = { fixed: n }; out.upTo = true; }
        }
        if (amt === "unread") { (out.unread ??= []).push("counted amount"); counts.stepsAmountUnread++; }
        else if (amt) {
          out.amount = amt;
          if ("fixed" in amt) counts.stepsAmountFixed++; else if ("x" in amt) counts.stepsAmountX++; else counts.stepsAmountOpponents++;
        }
      }
      // E5b-F4: "You may play an additional land this turn" is one more land play for the turn (CR 305.2), an effect that ends at the cleanup (CR 611.2a, 514.2). The stored verb is `play`, which is also a cast ("you may play that card"), so the step is a land play only where the action's object IS the additional land and the sentence states the turn.
      if (out.op === "other" && out.verb === "play") {
        const n = additionalLands(action.object, sentence);
        if (n !== undefined) { delete out.verb; out.op = "land-play"; out.amount = { fixed: n }; out.duration = "end-of-turn"; }
      }
    }
    if (indices) out.abilities = indices;
    return out;
  };

  /** The steps of a draft, finished (amount, may, unless, self), with the abilities each made. */
  const finish = (d: Draft, sink: StepFact[], drop?: ReadonlySet<Step>): Step[] => d.steps.filter((s) => !drop?.has(s)).flatMap((s) => [...(revealBefore.get(s) ?? []), s, ...(revealAfter.get(s) ?? [])]).map((s) => {
    const idx = stepIndices.get(s);
    const mine = idx ? [...new Set(idx)].sort((x, y) => x - y) : undefined;
    const made = (mine ?? []).map((i) => abilities[i]!);
    const out = finishStep(s, actionOfStep.get(s), made, mine, clauseKinds[d.clause] === "granted");
    sink.push({ step: out, ...(actionOfStep.get(s) ? { action: actionOfStep.get(s)!.action } : {}), made, own: own.has(s) });
    return out;
  });

  // ---- the modal headers (CR 700.2): a header's mode clauses are ONE unit on the header's clause id, `modes` holding each mode's steps in printed order.
  const kidsOf = new Map<number, number[]>();
  for (const id of Object.keys(clauseKinds).map(Number).sort((x, y) => x - y)) {
    const parent = clauseParents?.[id];
    if (clauseKinds[id] === "mode" && parent !== undefined && drafts.has(parent) && drafts.has(id)) kidsOf.set(parent, [...(kidsOf.get(parent) ?? []), id]);
  }
  const modal = new Map<number, { choice: NonNullable<ReturnType<typeof chooseOf>>; kids: Draft[]; headerOwn: Set<Step> }>();
  for (const [head, ids] of kidsOf) {
    const hd = drafts.get(head)!;
    const kids = ids.map((id) => drafts.get(id)!);
    // The header's words: a modal spell's header has no text of its own (its marker is "Choose two"); a trigger or activated header prints them in its text.
    const words = (clauseKinds[head] === "modal" ? clauseMarkers?.[head] : clauseTexts?.[head]) ?? "";
    const choice = chooseOf(words, kids.length);
    const headerSteps = hd.steps.filter((x) => !own.has(x));
    if (!choice) { counts.modesUnparsed++; counts.modeUnitsUnparsed += kids.length; continue; }
    // A header with steps of its own (a record's actions on the header clause) or a mode on another face has no one-unit reading: kept as units, said so.
    if (headerSteps.length > 0 || kids.some((k) => faceOf(k.clause) !== faceOf(head))) { counts.modesUnparsed++; counts.modeUnitsUnparsed += kids.length; continue; }
    modal.set(head, { choice, kids, headerOwn: new Set(hd.steps) });
    // The header's own ability (face a dilemma, CR 700.2's reminder) is the header's by right (`headerAbilities`): it is not an ability no action made, unless a mode has one too.
    if (hd.ownSteps === hd.steps.length && !kids.some((k) => k.unread.includes("bundle: unattributed ability"))) hd.unread = hd.unread.filter((x) => x !== "bundle: unattributed ability");
    counts.withModes++; counts.modeClauses += kids.length;
    for (const k of kids) {
      if (k.entries === 0 && k.abilities.length === 0) { counts.unitsNoRecord++; flag(hd, "unit: no clause record"); }
      for (const r of k.unread) flag(hd, r);
      hd.abilities.push(...k.abilities); hd.costAbilities.push(...k.costAbilities); hd.entries += k.entries;
    }
  }
  const absorbed = new Set([...modal.values()].flatMap((m) => m.kids.map((k) => k.clause)));
  // A COSTED MODE (escalate, entwine: a cost keyword line beside the header; spree: each mode printed "+ {cost}") is a cost the modes do not carry yet.
  const costedKeyword = Object.values(clauseTexts ?? {}).some((t) => /^(?:escalate|entwine)\b/i.test(t.trim()));
  const costedMode = (d: Draft): boolean => /^\+\s*\{/.test((clauseTexts?.[d.clause] ?? "").trim()) || (costedKeyword && (modal.has(d.clause) || kidsOf.has(d.clause)));

  // ---- the units: one per draft, by clause id, the card-level unit last.
  // CEILING: `kindOf` takes the FIRST ability's kind (a replacement flag first): a clause whose abilities differ in kind (a spell's cast trigger, a static beside an activated ability under one id) is read as its first. The residue check does not yet compare them.
  const kindOf = (d: Draft, seen = new Set<number>()): UnitKind => {
    if (d.abilities.some((a) => a.replacement === true || a.replacementResult === true)) return "replacement";
    const fromAbility = d.abilities.map((a) => KIND_OF_ABILITY[a.kind]).find((k) => k !== undefined);
    if (fromAbility) return fromAbility;
    const types = read.filter((e) => resolve(e.id)?.clause === d.clause).map((e) => KIND_OF_TYPE[e.abilityType ?? ""]).find((k) => k !== undefined);
    if (types) return types;
    const seg = clauseKinds[d.clause];
    if (seg === "mode" && !seen.has(d.clause)) {
      const parent = clauseParents?.[d.clause];
      const p = parent !== undefined ? drafts.get(parent) : undefined;
      if (p) return kindOf(p, new Set([...seen, d.clause]));
    }
    return (seg !== undefined ? KIND_OF_SEGMENT[seg] : undefined) ?? "static";
  };
  /** WHERE THE UNIT'S ABILITIES FUNCTION when not the battlefield: a trigger on casting the card itself (CR 113.6k: a trigger condition that cannot trigger from the battlefield functions in every zone it can trigger from), and an own-cost modifier ("This spell costs {1} less", CR 113.6d: it modifies what that particular object costs to cast, so it functions on the stack), function on the stack. Other zones wait for CF3. */
  const stackOf = (d: Draft): "cast" | "cost" | undefined => {
    if (d.abilities.some((a) => a.kind === "triggered" && a.trigger?.verbs.includes("cast") && a.trigger.subject.self === true)) return "cast";
    if (d.abilities.some((a) => (a.effect.kind === "cost-reduction" || a.effect.kind === "tax") && a.effect.subject?.self === true && a.effect.subject.type === "spell")) return "cost";
    return undefined;
  };
  const CONTROL_WHO: Readonly<Record<string, Who>> = { you: "you", opponent: "each-opponent", opp: "each-opponent", any: "each-player" };
  const controlsOf = (d: Draft): Set<string> => new Set(read.filter((e) => resolve(e.id)?.clause === d.clause && e.triggerControl !== undefined).map((e) => e.triggerControl!));
  /** A trigger whose control the card form cannot map (an unknown value, or two) loses its actor: the unit says so rather than reading as "you". */
  const actorUnmapped = (d: Draft): boolean => { const c = controlsOf(d); return c.size > 1 || (c.size === 1 && CONTROL_WHO[[...c][0]!] === undefined); };
  const triggerOf = (d: Draft): Unit["trigger"] | undefined => {
    const trig = d.abilities.filter((a) => a.kind === "triggered" && a.trigger);
    if (trig.length === 0) return undefined;
    const events = [...new Set(trig.flatMap((a) => a.trigger!.verbs as string[]))];
    const self = trig.every((a) => a.trigger!.subject.self === true);
    const controls = controlsOf(d);
    const actor = controls.size === 1 ? CONTROL_WHO[[...controls][0]!] : undefined;
    // E5b-F7 T11 (CR 603.2, 603.2c): "Whenever this creature or another enchantment you control enters" is stored as one ability per subject, the card itself and the class. Exactly those two subjects, over the same events, make ONE trigger that hears either.
    const subjects = [...new Set(trig.map((a) => JSON.stringify(a.trigger!.subject)))];
    const verbsKey = (a: Ability): string => [...a.trigger!.verbs].sort().join();
    const union = !self && subjects.length === 2 && subjects.filter((x) => (JSON.parse(x) as { self?: true }).self === true).length === 1 && trig.every((a) => a.trigger!.subject.other !== true && verbsKey(a) === verbsKey(trig[0]!));
    return { events, ...(self ? { self: true as const } : {}), ...(union ? { union: true as const } : {}), ...(actor ? { actor } : {}) };
  };
  // ---- what the card says that no one clause owns: keyword clauses with a parameter (the keyword table is CF3's), and derive's own refusal channels.
  const rulesIds = new Set(Object.keys(clauseKinds).map(Number).filter((id) => RULES_KINDS.has(clauseKinds[id]!)));
  const idOf = (c: number | string): number | undefined => (typeof c === "number" && Number.isInteger(c) ? c : typeof c === "string" && /^\d+$/.test(c) ? Number(c) : undefined);
  const unclaimedIds = new Set((input.unclaimedAt ?? []).flatMap((u) => { const id = idOf(u.clause); return id === undefined ? [] : [id]; }));
  /** Per clause: the verbs of the actions nothing claimed ("tap it" after a put is the put's tapped state, `Step.state`, so a unit that carries the state is not unread for it). */
  const unclaimedVerbs = new Map<number, string[]>();
  for (const u of input.unclaimedAt ?? []) { const id = idOf(u.clause); if (id !== undefined) unclaimedVerbs.set(id, [...(unclaimedVerbs.get(id) ?? []), u.verb ?? ""]); }
  const cardUnclaimed = (input.unclaimedAt?.length ?? 0) > 0 && ![...unclaimedIds].some((id) => rulesIds.has(id));
  const cardUnknownTriggers = (input.unknownTriggers?.length ?? 0) > 0;
  const keywordsOf = new Map<number, string[]>();
  for (const id of Object.keys(clauseKinds).map(Number).sort((x, y) => x - y)) {
    const text = clauseTexts?.[id] ?? "";
    if (clauseKinds[id] !== "keyword" || !KEYWORD_PARAM.test(text)) continue;
    const name = /^[a-z]+/i.exec(text.trim())?.[0].toLowerCase() ?? "keyword";
    keywordsOf.set(id, [...(keywordsOf.get(id) ?? []), name]);
  }
  const orphanKeywords = [...keywordsOf].filter(([id]) => !(drafts.get(id) && (drafts.get(id)!.steps.length > 0 || drafts.get(id)!.abilities.length > 0))).flatMap(([, names]) => names);
  if (cardUnknownTriggers || cardUnclaimed || orphanKeywords.length > 0) orphan();

  const units: Unit[] = [];
  const cardNames = [input.cardName ?? "", (input.cardName ?? "").split(",")[0]!];
  for (const d of [...drafts.values()].sort((x, y) => (x.clause === 0 ? 1 : 0) - (y.clause === 0 ? 1 : 0) || x.clause - y.clause)) {
    if (absorbed.has(d.clause)) continue;
    const seg = clauseKinds[d.clause];
    const rules = seg !== undefined && RULES_KINDS.has(seg);
    if (d.clause !== 0 && !rules && d.steps.length === 0 && d.abilities.length === 0) continue;
    if (d.clause !== 0 && !rules) counts.keywordUnits++;
    if (d.clause !== 0 && d.entries === 0 && d.abilities.length === 0) { counts.unitsNoRecord++; flag(d, "unit: no clause record"); }
    if (d.clause === 0 && d.steps.length === 0 && !(cardUnknownTriggers || cardUnclaimed || orphanKeywords.length > 0)) continue;
    if (d.entries > 1) counts.duplicateIds++;
    const m = modal.get(d.clause);
    if (costedMode(d)) { counts.modeCosted++; flag(d, "later: additional-cost"); }
    const facts: StepFact[] = [];
    const steps = finish(d, facts, m?.headerOwn);
    const modes = m ? { ...m.choice, modes: m.kids.map((k) => finish(k, facts)) } : undefined;
    const headerAbilities = m ? [...m.headerOwn].flatMap((x) => stepIndices.get(x) ?? []) : [];
    const face = d.clause === 0 ? 0 : faceOf(d.clause);
    // The cost is the payment the unit's abilities were stamped with (`paymentOf`, derive): every ability of an activated clause carries the same one. Activated abilities only.
    const payment = d.abilities.find((a) => a.kind === "activated" && a.payment !== undefined)?.payment;
    const cost = payment === undefined ? undefined : unitCostOf(payment);
    const manaGroup = d.clause !== 0 && input.isManaGroup !== undefined ? d.abilities.filter((a) => a.kind === "activated") : [];
    const mana = manaGroup.length > 0 && kindOf(d) === "activated" && input.isManaGroup!(manaGroup, d.clause);
    if (cost) counts.withCost++;
    if (mana) counts.withMana++;
    const stack = d.clause === 0 ? undefined : stackOf(d);
    if (stack) { counts.stackUnits++; if (stack === "cast") counts.stackBySelfCast++; else counts.stackByOwnCost++; }
    const triggerBase = d.clause === 0 ? undefined : triggerOf(d);
    if (triggerBase) { counts.triggerUnits++; if (triggerBase.self) counts.selfTriggers++; }
    // The residue check: the clauses the unit stands for (a modal header and its modes), what each read, and what the unit carries.
    const clauses = d.clause === 0 ? [] : [d.clause, ...(m ? m.kids.map((k) => k.clause) : [])];
    // CF3a: the limits the printed riders state (`limits.ts`), and the restriction sentences they consumed cut from the text the residue check reads.
    const unitKind = kindOf(d);
    const lim = readLimits(clauses.map((c) => clauseTexts?.[c] ?? ""), unitKind, triggerBase !== undefined, mana || input.triggerVerbOf === undefined ? undefined : (words) => ifOf(words, input.triggerVerbOf!));
    const loyalty = unitKind === "activated" && cost?.loyalty !== undefined;
    const limits = loyalty || lim.limits ? { ...lim.limits, ...(loyalty ? { loyalty: true as const } : {}) } : undefined;
    const firstEach = triggerBase !== undefined && clauses.some((c) => firstEachTurnOf(clauseTexts?.[c] ?? ""));
    const trigger = triggerBase ? { ...triggerBase, ...lim.trigger, ...(firstEach ? { firstEachTurn: true as const } : {}) } : undefined;
    const parts: PartFacts[] = clauses.map((c, pi) => ({
      text: lim.texts[pi]!, ...(input.clauseCosts?.[c] ? { cost: input.clauseCosts[c] } : {}), ...(input.clauseMarkers?.[c] ? { marker: input.clauseMarkers[c] } : {}), ...(entriesOf.get(c)?.[0]?.abilityType ? { abilityType: entriesOf.get(c)![0]!.abilityType! } : {}),
      records: (entriesOf.get(c) ?? []).map((e) => ({ verbs: recordVerbs.get(e) ?? [], ...(e.reading ? { reading: readingOf.get(e) ?? e.reading } : {}) })),
    }));
    const parent = clauseParents?.[d.clause];
    const kinds: string[] = [];
    if (seg === "chapter" || seg === "granted" || seg === "level") kinds.push(`kind: ${seg}`);
    if (seg === "mode" && parent !== undefined) kinds.push(input.modalHeads?.has(parent) ? "kind: modal" : "kind: nonmodal-mode");
    if (!m && kidsOf.has(d.clause) && input.modalHeads?.has(d.clause)) kinds.push("kind: modal");
    const storedTriggers = d.abilities.flatMap((a) => (a.kind === "triggered" && a.trigger ? [a.trigger] : []));
    const residue: ResidueFacts = {
      kinds, parts, steps: facts, abilities: d.abilities, fromGrammar: input.fromGrammar === true, flags: d.unread, limitReasons: lim.unread, firstEachTurn: firstEach,
      keywords: d.clause === 0 ? orphanKeywords : keywordsOf.get(d.clause) ?? [],
      derive: {
        unclaimed: d.clause === 0 ? cardUnclaimed : clauses.some((c) => {
          // E5b-F2: "search ... for up to two basic land cards, put one onto the battlefield tapped and the other into your hand": the unit holds the put "the other" names (its step `to: hand`), so that one unclaimed put is the step's own, not a missed action.
          let splitPuts = splitPutCount(facts, clauseTexts?.[c] ?? "");
          return (unclaimedVerbs.get(c) ?? []).some((v) => {
            if (v === "tap" && facts.some((f) => f.step.state?.tapped === true)) return false;
            if (v === "put" && splitPuts > 0) { splitPuts--; return false; }
            return true;
          });
        }),
        refused: d.abilities.some((a) => a.claimsNothing === "refused-trigger"),
        unknownTriggers: d.clause === 0 && cardUnknownTriggers,
      },
      selfPlaced: trigger?.self === true || JSON.stringify(cost ?? {}).includes('"self":true'),
      cardNames, structured: m !== undefined || d.costAbilities.length > 0 || headerAbilities.length > 0, isCardLevel: d.clause === 0, unitCost: cost, selfTrigger: trigger?.self === true, triggerUnion: trigger?.union === true, triggerEvents: trigger?.events?.length ?? 0, actorUnmapped: d.clause !== 0 && trigger !== undefined && actorUnmapped(d),
      headerRead: d.clause !== 0 && input.triggerVerbOf !== undefined && (headerReadWhole(clauseTexts?.[d.clause] ?? "", input.cardName ?? "", trigger, storedTriggers, input.triggerVerbOf) || headerPrinted(clauseTexts?.[d.clause] ?? "", trigger, storedTriggers)),
      afterLevel: d.clause !== 0 && Object.keys(clauseTexts ?? {}).some((k) => Number(k) < d.clause && (/^level \d/i.test((clauseTexts?.[Number(k)] ?? "").trim()) || clauseKinds[Number(k)] === "level" || /^level\b/i.test(clauseMarkers?.[Number(k)] ?? "")) && (clauseFaces?.[Number(k)] ?? 0) === (clauseFaces?.[d.clause] ?? 0)),
    };
    const plain = residueOf(residue);
    // A PUT THAT REPEATS ITS SEARCH'S WORDS is asked for only where the unit has an object nothing accounts for, and the unit says so (`UnitRead.foundPut`): whoever must not see the reading yet can take it back.
    const again = plain.includes(NO_OBJECT) ? residueOf({ ...residue, foundPuts: true }) : plain, foundPut = plain.includes(NO_OBJECT) && !again.includes(NO_OBJECT), unread = foundPut ? again : plain;
    // THE SPELL'S ADDITIONAL COST (#1993, CR 118.8): the clause is a cost and nothing else, so what it records is no step. The residue's words for it (its place, "pay", an object the filter words do not hold) are answered by the exact reading; any other reason keeps it unread.
    const additional = seg === "ability" && m === undefined && cost === undefined && trigger === undefined && unread.every((r) => COST_CLAUSE_UNREAD.has(r)) ? additionalCostOf(clauseTexts?.[d.clause] ?? "", input.cardName) : undefined;
    const readAs = additional === undefined ? unread : [];
    const costOf = additional === undefined ? d.costAbilities : [...new Set([...d.costAbilities, ...steps.flatMap((s) => s.abilities ?? [])])];
    if (readAs.length === 0) counts.readComplete++;
    // The face's printed words have us choose a creature type: "the chosen type" is that one.
    const typed = choosesCreatureType(Object.entries(clauseTexts ?? {}).filter(([k]) => (clauseFaces?.[Number(k)] ?? 0) === (face ?? 0)).map(([, t]) => t).join("\n"));
    // THE HEADER READ WHOLE (`trigger-form.ts`): kept when the clause with a plain header in its place has no reason left. A modal trigger's header is its own clause up to the choice (CR 700.2), and every mode under it must be read too.
    const formed = unitKind === "triggered" && input.triggerVerbOf !== undefined && (clauses.length === 1 || m !== undefined) && kinds.length === 0 && unread.some((r) => r === "cond: trigger" || r === "cond: if") ? triggerFormOf(parts[0]!.text, input.cardName ?? "", trigger, storedTriggers, input.triggerVerbOf, typed) : undefined;
    const ofSelf = formed?.form.self === true;
    const header = formed !== undefined && residueOf({ ...residue, parts: [{ ...parts[0]!, text: formed.plain }, ...parts.slice(1)], headerRead: true, triggerEvents: 1, selfTrigger: ofSelf, selfPlaced: residue.selfPlaced === true || ofSelf, foundPuts: foundPut }).every((r) => r === HEADER_READ) ? formed.form : undefined;
    // OUR SHARE OF A CLAUSE THAT NAMES OTHER PLAYERS (`our-share.ts`): its steps are made from the printed words, all of them, so what the records say of it (their order, an action nothing claimed) is not asked; every other reason still keeps it unread (each flag of the unit among them: a cost not settled, a clause no record was found for), and so does a header no reader holds.
    // A search for up to N basic lands in words of its own (`land-search.ts`) is read the same way, and so is a clause of ours alone with a counted number of cards.
    const readable = unread.length > 0 && kinds.length === 0;
    // The ability of a word chosen as the permanent enters (Outpost Siege) is read where it exiles cards to play; whoever plays the card chooses that word.
    const anchor = kinds.length === 1 && kinds[0] === "kind: nonmodal-mode" && parent !== undefined ? anchorOf(clauseTexts?.[parent] ?? "", parts[0]!.text) : undefined;
    /** The one ability in quotation marks the clause gives. */
    const givenBy = (c: number): string | undefined => { const l = Object.keys(clauseTexts ?? {}).filter((k) => clauseParents?.[Number(k)] === c && clauseKinds[Number(k)] === "granted"); return l.length === 1 ? clauseTexts![Number(l[0])] : undefined; };
    // A card of our library or of our graveyard put into the hand (`library-take.ts`, `graveyard-take.ts`) is read last: a clause one of the others reads keeps its reading.
    // Of a "choose one", the mode that draws by a number of our board, where one alone does.
    // An ability used from the hand (`from-hand.ts`): the effect is judged without the cost and the ability word, which say where it is used from.
    const hand = readable && clauses.length === 1 && unitKind === "activated" && unread.includes("zone: functions") && !(face ?? 0) ? fromHandOf(parts[0]!.text, cost, steps) : undefined;
    const shared: (CountedReading & { plain: string; as?: Step[]; own?: true } & Partial<Conditioned>) | undefined = hand !== undefined ? hand : readable && m !== undefined ? drawingMode(m.choice, parts.slice(1).map((p) => p.text), unitKind, cardNames) ?? exilingMode(m.choice, parts.slice(1).map((p) => p.text), unitKind) : readable && clauses.length === 1 && (unitKind === "spell" || unitKind === "activated" || unitKind === "triggered") ? ((unread.includes(WHO_UNREAD) ? ourShareOf(parts[0]!.text, unitKind, cardNames) ?? graveyardTakeOf(parts[0]!.text, unitKind) ?? countedDrawOf(parts[0]!.text, unitKind) ?? libraryPilesOf(parts[0]!.text, unitKind) : landSearchOf(parts[0]!.text, unitKind) ?? ourShareOf(parts[0]!.text, unitKind, cardNames) ?? libraryPilesOf(parts[0]!.text, unitKind) ?? libraryTakeOf(parts[0]!.text, unitKind, typed, cardNames) ?? graveyardTakeOf(parts[0]!.text, unitKind, typed) ?? exilePlayOf(parts[0]!.text, unitKind) ?? countedDrawOf(parts[0]!.text, unitKind)) ?? (unitKind === "triggered" && header === undefined ? conditionedOf(parts[0]!.text, steps) : undefined) ?? effectIfOf(parts[0]!.text, unitKind, steps, typed, givenBy(d.clause))) : anchor !== undefined && (unitKind === "triggered" || unitKind === "activated") ? exilePlayOf(anchor, unitKind) : undefined;
    let counted: CountedReading | undefined;
    if (shared !== undefined) {
      const stepHeader = shared.header !== undefined, form = stepHeader || unitKind !== "triggered" || input.triggerVerbOf === undefined ? undefined : triggerFormOf(shared.plain, input.cardName ?? "", shared.loose === true ? undefined : trigger, shared.loose === true ? [] : storedTriggers, input.triggerVerbOf, typed);
      const { cost: _paid, marker: _word, ...bare } = parts[0]!, part: PartFacts = { ...(hand === undefined ? parts[0]! : bare), text: form?.plain ?? shared.plain, records: [] }, self = form === undefined ? residue.selfTrigger === true : form.form.self === true;
      const left = residueOf({
        ...residue, ...(anchor === undefined ? {} : { kinds: [] }), parts: [part], steps: shared.own === true ? residue.steps.flatMap((x) => { const like = shared.like?.find(([was]) => was === x.step)?.[1]; return like !== undefined ? [{ ...x, step: like }] : shared.steps.includes(x.step) ? [x] : []; }) : (shared.as ?? shared.steps).map((step) => ({ step, made: [], own: false })), fromGrammar: true, derive: { unclaimed: false, refused: residue.derive.refused && !stepHeader, unknownTriggers: false },
        ...(stepHeader || form !== undefined ? { headerRead: true, triggerEvents: 1, selfTrigger: self, selfPlaced: residue.selfPlaced === true || self, actorUnmapped: false } : {}),
      });
      // A search's step holds the class the words give it, and its put takes the cards found: both are the one sentence `land-search.ts` read, so no record is asked for them.
      const objects = shared.as === undefined && shared.steps[0]!.op === "search";
      // A condition after the event (CR 603.4) stands in the header alone: it is kept also where the event itself is one the unit's own trigger holds.
      if (left.every((r) => r === HEADER_READ || (objects && r === NO_OBJECT))) { const h = shared.header ?? (form !== undefined && (form.form.if !== undefined || (left.includes(HEADER_READ) && residue.headerRead !== true)) ? form.form : undefined); counted = { ...(shared.from === undefined ? {} : { from: shared.from }), ...(shared.less === undefined ? {} : { less: shared.less }), steps: shared.steps, ...(h === undefined ? {} : { header: h }), ...(shared.cost === undefined ? {} : { cost: shared.cost }), ...(shared.each === undefined ? {} : { each: true as const }), ...(shared.mode === undefined ? {} : { mode: shared.mode }), ...(shared.beside === undefined ? {} : { beside: shared.beside }), ...(shared.exiled === undefined ? {} : { exiled: true as const }), ...(shared.gained === undefined ? {} : { gained: shared.gained }), ...(shared.needs === undefined ? {} : { needs: shared.needs }) }; }
    }
    if (unitKind === "static" && clauses.length === 1 && readable && SKIPS_DRAW.test(parts[0]!.text.trim())) counted = { steps: [], skips: "draw-step" };
    // "Choose one. If you control a commander as you cast this spell, you may choose both instead": the two modes, read from the header's unit.
    if (counted === undefined && m === undefined && unitKind === "spell" && kidsOf.has(d.clause) && input.modalHeads?.has(d.clause)) {
      const will = willOf(clauseTexts?.[d.clause] ?? "", kidsOf.get(d.clause)!.map((c) => clauseTexts?.[c] ?? ""));
      // Where one of the two draws by a number and the other is none of ours to read, the one that draws.
      const draws = will !== undefined ? undefined : commanderMode(clauseTexts?.[d.clause] ?? "", kidsOf.get(d.clause)!.map((c) => clauseTexts?.[c] ?? ""), cardNames);
      if (will !== undefined) counted = { both: will.first, steps: will.steps }; else if (draws !== undefined) counted = draws;
    }
    units.push({
      clause: d.clause, ...(face ? { face } : {}), kind: unitKind, ...(stack ? { functionsIn: ["stack" as const] } : {}), ...(trigger ? { trigger } : {}), ...(cost ? { cost } : {}), ...(additional ? { additional } : {}),
      ...(costOf.length > 0 ? { costAbilities: [...costOf].sort((x, y) => x - y) } : {}),
      ...(headerAbilities.length > 0 ? { headerAbilities: [...new Set(headerAbilities)].sort((x, y) => x - y) } : {}),
      ...(mana ? { mana: true as const } : {}),
      ...(limits ? { limits } : {}), ...(header ? { header } : {}), ...(counted ? { counted } : {}),
      ...(modes ? { modes } : {}), steps: additional === undefined ? steps : [],
      read: { complete: readAs.length === 0, unread: readAs, ...(foundPut && additional === undefined ? { foundPut: true as const } : {}) },
    });
  }
  counts.units = units.length;
  counts.cardLevelUnit = units.some((u) => u.clause === 0);
  return { units, counts, faces: faceKeywords(clauseKinds, clauseTexts, clauseFaces) };
}

/** The units of a row whose abilities were filtered AFTER `deriveCardTags` (derive-worker's `folded`: the keyword-grant twin fold runs on the winner of the grammar switch, never before it). A step's `abilities` index the list
 *  it was built against, so each is re-pointed at the same ability object in `after`; an ability the fold dropped leaves its step (the step is the clause's, the dropped one was a JSON-identical twin). */
export function reindexUnits(units: readonly Unit[], before: readonly Ability[], after: readonly Ability[]): Unit[] {
  if (before.length === after.length && before.every((a, i) => a === after[i])) return units as Unit[];
  const now = new Map<Ability, number>(after.map((a, i) => [a, i]));
  const to = before.map((a) => now.get(a));
  /** An ability list re-pointed: sorted, distinct, the dropped ones gone. */
  const map = (xs: readonly number[]): number[] => [...new Set(xs.flatMap((i) => (to[i] === undefined ? [] : [to[i]!])))].sort((x, y) => x - y);
  const step = (s: Step): Step => {
    if (!s.abilities) return s;
    const kept = map(s.abilities);
    const { abilities: _a, ...rest } = s;
    return kept.length > 0 ? { ...rest, abilities: kept } : rest;
  };
  return units.map((u) => {
    const cost = u.costAbilities ? map(u.costAbilities) : [], header = u.headerAbilities ? map(u.headerAbilities) : [];
    // the same key order `buildUnits` writes
    return {
      clause: u.clause, ...(u.face ? { face: u.face } : {}), kind: u.kind, ...(u.functionsIn ? { functionsIn: u.functionsIn } : {}), ...(u.trigger ? { trigger: u.trigger } : {}), ...(u.cost ? { cost: u.cost } : {}), ...(u.additional ? { additional: u.additional } : {}),
      ...(cost.length > 0 ? { costAbilities: cost } : {}), ...(header.length > 0 ? { headerAbilities: header } : {}), ...(u.mana ? { mana: u.mana } : {}),
      ...(u.limits ? { limits: u.limits } : {}), ...(u.header ? { header: u.header } : {}), ...(u.counted ? { counted: { ...u.counted, steps: u.counted.steps.map(step) } } : {}),
      ...(u.modes ? { modes: { ...u.modes, modes: u.modes.modes.map((m) => m.map(step)) } } : {}), steps: u.steps.map(step), read: u.read,
    };
  });
}
