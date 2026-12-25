/** THE RESIDUE CHECK (CF1 task 4; spec 2.9, #1993): what a unit's printed clause says that the unit does not carry as structure. `Unit.read.complete` is true only when this finds nothing, and `read.unread` holds the reasons,
 *  in THIS fixed order and a closed vocabulary (the card form is a refusal channel: an unread word is a reason, never a guess):
 *
 *   1. `kind: chapter | granted | level | modal | nonmodal-mode | after-level | static-effect`   a unit kind nobody builds; a modal header whose choice is unread (its modes stay units, each says `kind: modal`); a mode clause under a header that chooses nothing (an ability word, Tiered, a chapter)
 *   2. `link: may | if-did | for-each | unless | otherwise | instead | or`   a printed lexicon token with no structure, COUNTED PER TOKEN (two "may"s and one optional step is unread; so is an optional step with no printed "may"). `then` is order only and never a reason. `or`: an unless-pays the record states and the words do not
 *   2b. `cond: if | trigger | roll | marker`   a printed "if" / "as long as" no step carries (the if-did lexicon's tokens are the links'); a trigger header whose subject says more than `Unit.trigger` holds. `cond: trigger (header read whole)` in the place of `cond: trigger` (#1993): every word of the header is in the unit's own trigger and the trigger grammar reads the same (`trigger-header.ts`); it is a reason still, until a reader asks for it
 *   3. `order: unverified`   a model-sourced unit of two or more steps whose stored action order the grammar's reading (or the printed words) does not confirm
 *   4. `op: <verb> | energy | note | open | remove-from-combat | set-life | pay | move-counter | mana-unread`   a step with no `Op` (the stored verb; a stored "other" is `op: other`)
 *   5. `unit: no clause record` / `unit: record has no printed clause` / `unit: twin record mapped by content` / `unit: no step` (a stepless unit that is not a bare keyword list), `bundle: unattributed ability` / `bundle: duplicate step`   the bundle half's own reasons
 *   5b. `cost: unsettled | unsplit | energy | exert | words left over`   a step shares a verb with the unit's printed cost and no cost item took it by object: kept as a step, not guessed away. `words left over` (#1993): the printed sacrifice, discard or life says more than `Unit.cost` holds ("at random", "nonblack"; `costWordsLeftOver`), said only when no other cost reason stands
 *   6. `keyword: <name> | splice`   a keyword clause with a parameter (cost, number): the keyword table is CF3's
 *   7. `derive: unclaimed` / `derive: refused-trigger` per clause, `derive: unknownTriggers` on the card-level unit   derive's own refusal channels (the shipped shards drop `unclaimed`, so `read` carries it)
 *   8. `who: another player performs`   an action another player performs (`whoPerforms`, the census's words)
 *   9. `self: unplaced | other source`   the effect names the card itself and no step, cost or trigger took self
 *  10. `later: additional-cost | alternative-cost | timing-limit | untap-denial | mode-cost | choice | random | cost-change | timing | entry-state | token-definition | delayed | duration | counted amount | mana-restriction`   CF3 / CF5 fields no unit carries yet
 *  10b. `limits: condition | activator | per-combat | timing unread`   CF3a: a restriction sentence ("Activate only ...", "This ability triggers only ...", "Do this only once each turn") is read into `Unit.limits` / `Unit.trigger` (`limits.ts`) and cut from the text
 *       this check reads; what the fields cannot hold is named here, narrower than the `later: timing-limit` it replaces: an "only if" the gate parse does not read, WHO may activate, a per-combat count, a timing outside the closed set. `later: timing-limit`
 *       stays for what no restriction sentence consumes (an ability word's reminder, "Once each turn, you may ..." in a static).
 *  11. `zone: <zone> | functions`   a zone the records state that no step carries (`Step.from` / `to` are written for a put from or into the hand only, CF1b)
 *  12. `filter: <field> | shared-controller | target unread | no object | counter kind`   a subject qualifier outside the ObjectFilter list (spec 2.9)
 *
 *  Coverage reasons (`action:`, `unit:` of the engine, `trigger:`) are the ENGINE's, not derive's, and stay out of `read`.
 *  CEILING: a header is plain by an allow-list of shapes, not by a reading (one that is not is read whole by `trigger-header.ts`, or unread); the other reasons are word tests (`if`, `during`, `until`, `at random`, ...), not parses; `zone` and `filter` are conservative, not exhaustive: `zone` reads only the zones of put / return / exile steps (draw, search, shuffle, mill, scry, counters, life and the like have theirs implied), and `filter` reads the
 *  subject of the abilities a step made; an object the records state in free text and in no subject field is not seen. */
import crKeywords from "./cr-keywords.json" with { type: "json" };
import { mentionsSelf } from "./self-reference.js";
import { objectVerdict } from "./residue-object.js";
import type { Action } from "../canonicalize.js";
import type { Ability, Step } from "../schema.js";
import { withoutFirstEachTurn } from "./limits.js";
import { costWordsLeftOver } from "./payment.js";
import { COUNTED, DURATION, HEADER_READ, LINK_RES, laterNeedsOf, orderCheck, whoPerforms } from "./census-shared.js";

// ---- the words the CARD FORM refuses on top of the census's tables (precision review of CF1, 2026-12-17). Units-side only: the census (`census-shared.ts`) keeps its own words, so E5c's snapshot does not move.
/** A schema field whose ABSENCE has a meaning (no `who` is you, no `when` is unconditional, no `duration` is permanent) is carried or refused, never omitted. Players other than you performing a verb the census's WHO_RE does not list. */
const WHO_EXTRA = /\bany number of target players\b|\ba player of your choice\b|\bhave (?:that|target|an?|each) (?:player|opponent)\b|\beach player (?:with|who|that)\b|\b(?:that|target|each) (?:player|opponent)(?: who [^,.]*?)? (?:gets|get|takes|loses|chooses|may|can|exiles|goes|skips|controls|casts|plays|sacrifices|discards|draws|mills|reveals|puts|returns|creates)\b|\b(?:their|its|that creature's|that permanent's) (?:controller|owner) (?:chooses|may)\b|\beach (?:other )?(?:player|opponent) (?:gets|takes|chooses|may|casts|plays|skips|reveals)\b/i;
/** Another player performs a verb of this text. The drain exemption is gone: `Step.who` is never written, so "that player loses 2 life" would read as yours (CF2 owns who). */
export function whoWords(text: string, abilityType?: string): boolean {
  const effect = abilityType === "triggered" ? text.replace(/^(?:when|whenever|at)\b[^,]*,\s*/i, "") : text;
  return whoPerforms(text, abilityType, undefined, false).step !== null || WHO_EXTRA.test(effect);
}
/** A printed condition no step carries: `Step.when` is written only for an unless-pays, so an "if" / "as long as" the if-did lexicon does not consume is a condition read as none. Reminder text is not rules text. */
const IF_DID_TOKENS = new RegExp(LINK_RES.find(([n]) => n === "if-did")![1].source + "|\\bif not,", "gi");
export function condIf(text: string): boolean {
  const t = text.replace(/\([^)]*\)/g, " ").replace(IF_DID_TOKENS, " ");
  return /\bif\b|\bas long as\b/i.test(t);
}
/** Durations the census table lacks: "until this creature leaves the battlefield", "until an opponent becomes the monarch" (any "until"). */
export const DURATION_EXTRA = /\buntil\b|\bduring (?:your|that player's|each) next\b|\bnext turn\b/i;
/** "You may choose not to untap this artifact": a denial, not an untap. */
const UNTAP_DENIAL = /\bchoose not to untap\b|\b(?:doesn't|don't|won't|can't|cannot|does not|do not) untap\b|\bnot untap\b|\buntaps? only\b|\bskip (?:their |your |each |every )?(?:[a-z]+ )?untap steps?\b/i;
/** A mana ability's rider: "Spend this mana only to cast ...". */
const MANA_RESTRICTION = /\bspend (?:this|that|the) mana only\b|\bspend only\b|\bmana can't be spent\b|\bthis mana (?:can|may) (?:only|be spent)\b/i;
/** A counted amount in words the census table lacks (a fraction of a total, "the number of"). */
const COUNTED_EXTRA = /\b(?:a|one) (?:third|half|quarter) of\b|\bhalf (?:of )?(?:their|your|his|its|the)\b|\bthe number of\b|\bequal to\b|\btwice\b|\bx (?:plus|minus|times)\b|\b(?:its|their|those|all) counters\b/i;
/** A trigger header is READ (complete) only when it is one of these plain shapes, which `Unit.trigger` {events, self, actor} holds exactly: the card's own plain event, "you cast a spell", "a player / an opponent casts a spell", "at the beginning of your
 *  upkeep". Every other header (a qualifier, a type word, "enchanted creature", "combat damage", a number, a zone, "first", "the end step") says more than the unit carries, so it is unread: an ALLOW-list, since a deny-list of qualifier words kept missing the next one. */
const SELF_EVENT_RE = /^(?:enters(?: the battlefield)?|attacks|dies|is put into a graveyard from the battlefield|leaves the battlefield|blocks|becomes tapped|becomes untapped|is turned face up)$/;
const HEADER_OTHER = [
  /^(?:when|whenever) you (?:cast (?:a spell|this spell)|draw a card|gain life|attack|discard a card)$/i,
  /^(?:when|whenever) (?:a player|an opponent) (?:casts a spell|draws a card)$/i,
  /^at the beginning of (?:your (?:upkeep|end step|draw step)|combat on your turn)$/i,
];
/** E5b-F7 T11 (CR 603.2, 603.6a): the tail of a UNION header, "this creature or another enchantment you control enters": the card's own event or another object's, one trigger (CR 603.2c). At most one qualifier (`nontoken`, `legendary`), then ONE card type or ONE subtype (a capitalised word), "you control" and an enters or a dies.
 *  CEILING: only that shape is read. A longer class ("your team controls", "with power 2 or less", "creature or artifact"), a class of any player's objects (no "you control"), another event (leaves, is turned face up, enters from a graveyard) and a union of two different events stay `cond: trigger`. Measured 2026-12-20 over the corpus: 247 cards print "this or another" in a trigger header; 117 units lose `cond: trigger` (37 of them become complete, 19 of those in the 277 decks). */
const UNION_TAIL = /^ or another (?:(?:nontoken|legendary) )?(?:(?:creature|artifact|enchantment|land|planeswalker|permanent|battle)|[A-Z][a-z]+) you control (?:enters(?: the battlefield)?|dies)$/;
export function triggerQualified(text: string, names: readonly string[] = [], union = false, firstEachTurn = false): boolean {
  const body = text.replace(/^[^—]{1,30}—\s*/, "");
  const m = /^(?:when|whenever|at)\b[^,]*/i.exec(body);
  if (m === null) return false;
  // CF3a: "... for the first time each turn" is carried by `Unit.trigger.firstEachTurn`; the rest of the header is judged against the plain shapes.
  const header = (firstEachTurn ? withoutFirstEachTurn(m[0].trim()) : m[0]).trim();
  if (HEADER_OTHER.some((re) => re.test(header))) return false;
  const lower = header.toLowerCase();
  for (const lead of ["when ", "whenever "]) {
    if (!lower.startsWith(lead)) continue;
    const rest = lower.slice(lead.length);
    const subjects = ["this "].concat(names.filter((n) => n !== "").map((n) => n.toLowerCase()));
    for (const subj of subjects) {
      if (!rest.startsWith(subj)) continue;
      let tail = rest.slice(subj.length);
      if (subj === "this ") { const sp = tail.indexOf(" "); if (sp < 0) continue; tail = tail.slice(sp); }
      // tail: " enters", " enters or attacks"
      const events = tail.trim().split(" or ");
      if (events.every((e) => SELF_EVENT_RE.test(e.trim()))) return false;
      // The union the unit carries (`Unit.trigger.union`): read only when the unit says so, so a header the grammar read as the card alone stays unread.
      if (union && UNION_TAIL.test(header.slice(header.length - tail.length))) return false;
    }
  }
  return true;
}
/** Entry states no step carries ("tapped and attacking", "enter untapped"). */
const ENTRY_STATE = /\btapped and attacking\b|\band attacking\b|\benters? (?:the battlefield )?untapped\b|\bcreates?\b[^.]*?\btapped\b/i;
/** An energy payment ("Pay {E}{E}") is a cost the unit does not carry. */
/** A die-roll table row ("1—9 | Tap that creature."): conditional on the roll. */
const ROLL_ROW = /^\d+(?:[—–-]\d+)?\+? ?\|/;
/** An ability that changes its own cost ("This ability costs {1} less to activate"). */
const COST_CHANGE = /\bthis ability costs\b/i;
/** "during each other player's untap step", "during your turn": a timing no step carries. */
const DURING = /\bduring\b/i;
/** An exert cost: the creature then does not untap, which no step carries. */
const EXERT = /\bexert\b/i;
/** A random pick is not the player's choice. */
const RANDOM = /\bat random\b|\brandom(?:ly)?\b/i;
/** The words a random discard step (`Step.random`) accounts for. */
const RANDOM_DISCARD = /\bdiscards? [^.;]*?\bat random\b/gi;
const ENERGY_COST = /\bpay (?:x |\w+ )?(?:\{E\})+/i;
/** A mode's weight ("{P} - ", Spree's "+ {1}{R} - ") is a cost the unit does not carry. */
const MODE_COST = /^\+? ?(?:\{[^{}]+\})+ ?[—–-] /;
/** An effect that refers back to a choice ("the chosen type", "choose a color"). */
const CHOICE = /\bchosen\b|\bchoose (?:a|an) (?:color|colour|creature type|card type|basic land type|card name|nonland card name|number|player|opponent)\b|\bchoose (?:artifact|creature|land)\b/i;
/** A constraint across the targets. */
const SHARED_CONTROLLER = /\bcontrolled by (?:different|the same|two different) players?\b/i;
/** A delayed timing inside an effect ("at end of combat", "at the beginning of the next end step"). */
const DELAYED = /\bat (?:the )?(?:beginning of|end of) (?:the )?(?:next |that |each |your )?(?:turn|combat|end step|upkeep|[a-z]+ step)\b|\bat end of (?:turn|combat)\b|\bat the beginning of the next\b|[.;] (?:when|whenever)\b(?! you do)|[a-z] (?:when|whenever) (?!you do\b)/i;
/** An ability that works from another zone: its cost names "this card" ("Reveal this card from your hand"); absent `functionsIn` reads as the battlefield. */
const FROM_OTHER_ZONE = /\bthis card\b[^:]*:/i;
/** A clause whose only words are a keyword list, no parameter: the one stepless unit that is complete. */
const BARE_KEYWORDS = /^[a-z][a-z ,;]*$/i;
/** Only the keywords that never take a parameter are a complete stepless unit; "Offering", "Partner with", "Space sculptor" and "Enchant" lines are refused by name. */
const bareList = (t: string): boolean => BARE_KEYWORDS.test(t) && t.toLowerCase().split(/[,;]/).every((k) => BARE_OK.has(k.trim()) || /^enchant (?:creature|land|permanent|artifact|player)$/.test(k.trim()));
/** A sentence whose verb no op reads ("Note the number and kind of counters"). */
/** A printed "reveal" / "reveals" (CR 701.20); "revealed" is a state, not the action. */
const REVEAL_PRINTED = /\breveals?\b/i;
const UNREAD_VERB = /\bnote (?:the|that)\b/i;
/** A delayed trigger's own header ("At the beginning of the next end step"): the trigger fires once, not at every one. */
const DELAYED_HEADER = /\b(?:the )?next (?:end step|turn|upkeep|combat|main phase|draw step)\b/i;
/** Activation limits the census's timing-limit words lack. */
const ACTIVATE_ONLY = /\bactivate (?:this ability )?only\b|\bonly once\b|\bonce per turn\b|^power-up —|\bno more than\b/i;
/** Ability words whose reminder text is a limit (the segmenter strips the marker, so it is tested on `Clause.marker`). */
const LIMIT_MARKER = /^(?:power-up|exhaust|forecast)$/i;
const OR_OPTION = /\b(?:discard|sacrifice|pay|exile|return|tap|put|destroy)\b[^.,;:]*\bor (?:pay|discard|sacrifice|exile|return|tap|untap|put|destroy|have)\b/i;
const OR_TOKEN = /\bcreates? an? (?:\w+ ){1,4}tokens? or an? \w/i;
/** "up to two target creatures": the step's amount would read as exactly that many (`Step.upTo` is never written yet). */
const UP_TO = /\bup to (?:\w+|\{x\}) (?:other )?(?:target )?\w|\b(?:one or two|one or more|any number of)\b (?:other )?(?:target|\w)|\ball but\b|\bthe rest\b/i;
/** Ops whose amount the schema reads as 1 when the step has none. */
const AMOUNT_OPS = new Set(["lose-life", "gain-life", "damage", "mill", "scry", "surveil", "draw", "discard"]);
/** One-shot ops: a clause typed static that holds one is a replacement or a mistyped effect, not a continuous one (a static `add-counter` is an "enters with"). */
const ONE_SHOT = new Set(["draw", "discard", "create", "return", "exile", "destroy", "tap", "untap", "scry", "surveil", "mill", "damage", "gain-life", "lose-life", "search", "shuffle", "put", "sacrifice"]);
const ESCAPES_WITH = /\bescapes with\b/i;
const CLEAVE_BRACKET = /\[/;
const MOVE_COUNTER = /\bmove (?:\S+ ){0,3}counters?\b/i;
/** A printed "pay" the step list does not hold as a `pay` ("you may pay 2 life" stored as lose-life, "pay {X}" as add-mana); "unless ... pays" is the unless-pays link. */
const PAY_PRINTED = /\bpay\b/i;
const UNLESS_PAYS = /\bunless\b[^.;]*?\bpays?\b[^.;,]*/gi;
const BIG_NUMBER = /\b(?:eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred)\b/i;
/** The words the effect gives for the mana it adds: a symbol, "any color", a type or a combination. Anything else ("different colors", "the exiled card's colors", "last noted type") is a mana line the card form cannot read. */
const MANA_PRINTED = /\{[WUBRGCSXE0-9]|\bany (?:one )?(?:color|type)\b|\bany combination\b/i;
const COST_VERB = /^(?:pay|discard|sacrifice|exile|tap|untap|return|reveal|remove|put|mill|exert|forage|collect|waterbend|earthbend|blight|behold)\b/i;
const COST_ANOTHER = /\b(?:another|other)\b/i;
const COST_ALT_QUALIFIED = /\bcard or (?:a|an|another) \S+ card\b/i;
const COST_SPELL = /\b(?:exile|sacrifice|return)\b[^,]*\bspells?\b(?! card)/i;
const DEALS = /([^.,;:]*?)\bdeals? (?:\d+|x|that much|damage)\b/gi;
const LIFE_SET = /\blife totals? becomes?\b/i;
const SPLICE = /\bsplice onto\b/i;
/** Ability words that carry no rule of their own (CR 207.2c): the clause text prints the whole condition. E5b-F6 T12 adds the 15 the list names that this set lacked (not bloodrush, channel, eminence, renew: they work from another zone; not Max speed, a keyword; a flavor word, CR 207.2d, is free too: see `markerIsFree`).  A rules term as a marker (Boast, Max speed, Visit) may be a gate the text does not print, so it is unread. */
const MARKER_FREE = /^(?:addendum|adamant|alliance|battalion|chroma|constellation|converge|council's dilemma|coven|delirium|domain|enrage|fateful hour|ferocious|formidable|grandeur|hellbent|heroic|imprint|inspired|join forces|kinship|landfall|lieutenant|magecraft|metalcraft|morbid|parley|radiance|raid|rally|revolt|spell mastery|tempting offer|threshold|undergrowth|will of the council|corrupted|descend \d+|fathomless descent|celebration|eerie|paradox|survival|valiant|void|pack tactics|exhaust|forecast|power-up|battlefront|cohort|disappear|federation|flurry|infusion|opus|repartee|rulebreaker|secret council|seek out|strange new worlds|strive|sweep|vivid)$/i;
/** Ability words that work from another zone (CR 207.2c): read by the zone, so the marker stays a gate. */
const ZONE_WORDS = new Set(["bloodrush", "channel", "eminence", "renew"]);
/** The Comprehensive Rules' own keyword titles (CR 702 keyword abilities, CR 701 keyword actions), lower-case, from `cr-keywords.json` (checked in: CI has no rules file; the test compares it with the rules text when present). Visit (CR 702.159) and Max speed (CR 702.178) are among them. */
/** CR 702 titles in the rules of 2026-11-06 that `cr-keywords.json` (rules 2026-09-25) lacks. Regenerating the JSON also adds trigger-vocabulary rows (701.72 Assimilate) a separate change owns, so the one 702 title is carried here until it is regenerated. */
const KEYWORDS_NEWER_THAN_JSON = ["Beam me up"];
export const RULES_TERMS = {
  abilities: new Set([...crKeywords.abilities, ...KEYWORDS_NEWER_THAN_JSON].map((k) => k.toLowerCase().replace(/\u2019/g, "'"))),
  actions: new Set(crKeywords.actions.map((k) => k.toLowerCase().replace(/\u2019/g, "'"))),
};
const FLAVOR_SHAPE = /^[A-Za-z' ]+$/;
/** A rules term printed with its parameter ("Reinforce X", "Suspend X", "Splice onto Arcane"): the term is the marker's head. A flavor word that merely starts with one ("Protection Fighting Style", "Create Undead") is not. */
const PARAMETERISED = / (?:x|\d+|onto \w+)$/i;
/** A modal header that names who chooses ("An opponent chooses one"): the choice is a rule the segmenter keeps as a marker. */
const CHOOSER = /\bchooses?\b/i;
const ROMAN = /^[ivxlcdm]+$/i;
/** A clause marker that gates nothing: an ability word (CR 207.2c) or a flavor word (CR 207.2d: "no special rules meaning ... not listed in the Comprehensive Rules"). A rules term (a CR 702 keyword such as Max speed, Boast, Visit, or "To solve" of CR 702.169; a CR 701 action), a zone-function ability word, a chapter numeral or a level label is not free. */
export function markerIsFree(marker: string): boolean {
  const m = marker.trim().replace(/\u2019/g, "'");
  if (MARKER_FREE.test(m)) return true;
  const k = m.toLowerCase();
  if (!FLAVOR_SHAPE.test(m) && !PARAMETERISED.test(m)) return false;
  const head = k.replace(PARAMETERISED, "");
  if (head !== k && (RULES_TERMS.abilities.has(head) || RULES_TERMS.actions.has(head))) return false;
  if (CHOOSER.test(m) || k === "to solve" || ROMAN.test(m) || ZONE_WORDS.has(k) || RULES_TERMS.abilities.has(k) || RULES_TERMS.actions.has(k)) return false;
  return true;
}
const DISTRIBUTE = /\bdistribute\b|\bdivided\b|\bdivide\b/i;
const OPEN_ATTRACTION = /\bopen an attraction\b/i;
const FROM_COMBAT = /\bfrom combat\b/i;
const BARE_OK = new Set(["flying", "first strike", "double strike", "deathtouch", "defender", "haste", "hexproof", "indestructible", "lifelink", "menace", "reach", "trample", "vigilance", "flash", "fear", "intimidate", "shroud", "skulk", "infect", "wither", "horsemanship", "shadow", "changeling", "devoid", "prowess", "undying", "persist", "cascade", "convoke", "delve", "improvise", "storm"]);
const PARAM_KEYWORD = /^(?:.+ offering|partner with .+|space sculptor)$/i;
const NUMBER_WORDS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twenty: 20, thirty: 30, forty: 40, fifty: 50 };
// the clause text drops reminder text, and these ability words' reminders are the limit (Power-up and Exhaust: "Activate each ... ability only once"; Forecast: "Activate only during your upkeep and only once each turn")

/** The clause records a part of a unit read (a unit is one clause, or a modal header and its modes). */
export interface PartFacts {
  text: string; abilityType?: string;
  /** The printed activation cost ("{2}{W}, Reveal this card from your hand"), which is not in `text`. */
  cost?: string;
  /** The ability word the segmenter stripped ("Exhaust", "Forecast"): its reminder text is the limit. */
  marker?: string;
  /** Per record of the clause: the live action verbs, aliased, with the cost's taken off (what `orderCheck` compares), and the grammar's reading of it. */
  records: { verbs: string[]; reading?: readonly { verb: string; actor?: { scope?: string; control?: string } }[] }[];
}
export interface StepFact { step: Step; action?: Action; made: readonly Ability[]; /** Made by no action (`ownStep`). */ own: boolean }

export interface ResidueFacts {
  /** Reasons the caller decided from the clause structure (kind), in order. */
  kinds: string[];
  parts: PartFacts[];
  steps: StepFact[];
  abilities: readonly Ability[];
  fromGrammar: boolean;
  /** Reasons the bundle half collected (`unit:`, `bundle:`, and a costed mode's `later: additional-cost`). */
  flags: readonly string[];
  keywords: readonly string[];
  derive: { unclaimed: boolean; refused: boolean; unknownTriggers: boolean };
  /** Self the unit already carries: the trigger watches the card itself, or the cost names it. */
  selfPlaced: boolean;
  cardNames: readonly string[];
  /** The unit holds a modal header's modes, a cost ability or a header's own ability: not a unit with nothing in it. */
  structured: boolean;
  isCardLevel: boolean;
  /** The unit's cost (`Ability.payment`), for the printed-amount check. */
  unitCost?: unknown;
  /** CF3a: the narrower unread reasons of the unit's restriction sentences (`readLimits`), already in their order. The texts in `parts` have those sentences cut. */
  limitReasons?: readonly string[];
  /** CF3a: the unit's trigger carries `firstEachTurn` ("... for the first time each turn" ends its header). */
  firstEachTurn?: boolean;
  /** Take a put that repeats the words of the search right before it for a put of the cards found (`residue-object.ts`). */
  foundPuts?: boolean;
  /** The unit's trigger watches the card itself. */
  selfTrigger?: boolean;
  /** The unit's trigger is a union of the card itself and a class of other objects (`Unit.trigger.union`). */
  triggerUnion?: boolean;
  /** How many events the unit's trigger names (`Unit.trigger.events`); a triggered clause with none read nothing of its header. */
  triggerEvents?: number;
  /** Every word of the qualified header is in the unit's own trigger and the grammar reads the same thing (`trigger-header.ts`). */
  headerRead?: boolean;
  /** The trigger's control is a value `CONTROL_WHO` does not map (or two), so `Unit.trigger.actor` was dropped. */
  actorUnmapped?: boolean;
  /** A `level` segment of the same face comes before this clause: its level range is a gate the unit does not carry. */
  afterLevel?: boolean;
}

const BUNDLE_ORDER = ["unit: no clause record", "unit: record has no printed clause", "unit: twin record mapped by content", "bundle: unattributed ability"] as const;
const LATER_ORDER = ["later: additional-cost", "later: alternative-cost", "later: timing-limit"] as const;
/** Steps whose zones are implied by the verb (draw is library to hand, a search is of the library, a counter is on the battlefield): no `zone` reason for them. */
const ZONE_FREE = new Set(["draw", "discard", "search", "shuffle", "mill", "scry", "surveil", "add-counter", "remove-counter", "add-mana", "gain-life", "lose-life", "damage", "sacrifice", "destroy", "create", "tap", "untap", "pay"]);
/** SubjectFilter fields the ObjectFilter list (self, other, control, types, notTypes, subtypes, supertypes, token, colours, stats, tapped, counter, keyword, zone) holds, plus the fields that only say how many (`scope`). */
const FILTER_OK = new Set(["type", "notType", "allTypes", "subtype", "notSubtype", "colors", "notColors", "colorCount", "allColors", "self", "other", "control", "token", "tapped", "keyword", "notKeyword", "legendary", "basic", "snow", "zone", "fromZone", "scope", "stats", "power", "toughness", "manaValue", "counter", "counters"]);

const present = (v: unknown): boolean => v !== undefined && v !== null && v !== false;

/** CF1b round 3: the printed words of a search for ALTERNATIVE cards ("an instant card or a card with flash", "a creature card or a land card"). String scans, no regex. */
// CEILING: the alternative is found by the words " card or " after "search" and a subject holding two kinds of qualifier (type + keyword); "a green or blue creature card" (colours + type, one object) has no " card or " and is not touched, but "a land card or a creature card" with a type AND a subtype in one subject would be refused. Measured 2 units refused over the 35,018 cards (2026-12-17).
function alternativeCards(text: string): boolean {
  const lower = text.toLowerCase();
  const at = lower.indexOf(" card or ");
  return at >= 0 && lower.indexOf("search") >= 0 && lower.indexOf("search") < at;
}
/** How many KINDS of qualifier a search subject holds (type, subtype, keyword, colour, supertype ...), `anyOf` aside: 0 when it is a disjunction. */
function conjoinedKinds(subject: Record<string, unknown> | undefined): number {
  if (subject === undefined || subject["anyOf"] !== undefined) return 0;
  return ["type", "subtype", "keyword", "colors", "supertype", "legendary", "basic", "notType", "notSubtype"].filter((k) => { const v = subject[k]; return v !== undefined && v !== null && v !== false && !(Array.isArray(v) && v.length === 0); }).length;
}
const POINTS_AT_IT: ReadonlySet<string> = new Set(["add-counter", "remove-counter", "untap", "tap", "sacrifice", "exile", "destroy"]);
// CEILING: guard D matches the pronoun against the whole clause text, not the step's own sentence, and only for "it" ("them", "that creature" are not read), after any step that names the card. Measured over the 35,018 cards (2026-12-17): 46 units hit, 1 effective (Grimgrin, Corpse-Born).
const PRONOUN_STEP = /\b(?:on|to|untap|tap|sacrifice|exile|destroy) it\b/i;

/** How many printed "may"s the steps need: a printed "may" covers one MAXIMAL RUN of consecutive `may` steps ("you may A and B" makes B optional too, owner ruling #1214). */
export function mayRuns(steps: readonly { may?: boolean }[]): number {
  let runs = 0;
  for (let i = 0; i < steps.length; i++) if (steps[i]!.may === true && (i === 0 || steps[i - 1]!.may !== true)) runs++;
  return runs;
}
/** `link: may`, judged both ways. Each printed "may" covers one or more consecutive optional steps, so a reading is consistent iff runs <= tokens <= may steps. An optional step with no printed "may" (Thirst for Discovery's "unless you discard") leaves tokens < runs; a printed "may" no step carries leaves tokens > may steps. */
export const mayLink = (tokens: number, mays: readonly boolean[]): boolean => tokens < mayRuns(mays.map((may) => ({ may }))) || tokens > mays.filter((m) => m).length;

/** An act of the clause is another player's. The reason stays where `Unit.counted` holds our share of the clause. */
export const WHO_UNREAD = "who: another player performs";
export function residueOf(f: ResidueFacts): string[] {
  const out: string[] = [...f.kinds];
  if (f.afterLevel === true) out.push("kind: after-level");
  const text = f.parts.map((p) => p.text).join(" ");
  const steps = f.steps.map((s) => s.step);
  if (!f.structured && f.parts.some((p) => p.abilityType === "static") && steps.some((s) => ONE_SHOT.has(s.op))) out.push("kind: static-effect");
  const ov = objectVerdict(f.steps, text, f.cardNames, f.selfTrigger === true, f.foundPuts === true);

  // 2. links, per token
  const carried: Record<string, number> = { unless: steps.filter((s) => s.when?.kind === "unless-pays").length, "for-each": steps.filter((s) => s.amount !== undefined && "count" in s.amount).length };
  for (const [name, re] of LINK_RES) {
    if (name === "then") continue;
    const tokens = (text.match(re) ?? []).length;
    // `may` is judged both ways, by RUNS of `may` steps (E5b-F1): see `mayLink`.
    if (name === "may" ? mayLink(tokens, steps.map((s) => s.may === true)) : tokens > (carried[name] ?? 0)) out.push(`link: ${name}`);
  }
  // an unless-pays the record states and the sentence does not print ("you may pay {4}. If you do, ..." with "If you do" already a reason; "sacrifice a creature or pay {3}")
  if (steps.some((s) => s.unread?.includes("unless unbound")) && !out.includes("link: if-did")) out.push("link: or");
  if ((OR_OPTION.test(text) || OR_TOKEN.test(text)) && !out.includes("link: or")) out.push("link: or");
  // B: a step that is no search pointing at a `search` record (a second, ownerless search the clause never prints).
  if (f.steps.some((sf) => sf.step.op !== "search" && sf.made.some((a) => a.effect?.kind === "search"))) out.push("link: record mismatch");

  // 2b. a printed condition (after the links: "if you do" is the lexicon's), and a trigger header's qualifier
  if (condIf(text) || ESCAPES_WITH.test(text)) out.push("cond: if");
  if (f.parts.some((p) => ROLL_ROW.test(p.text.trim()))) out.push("cond: roll");
  const headers = f.parts.filter((p) => p.abilityType === "triggered" && triggerQualified(p.text, f.cardNames, f.triggerUnion === true, f.firstEachTurn === true));
  if ((headers.length > 0 && !(f.headerRead === true && headers.length === 1 && headers[0] === f.parts[0])) || (f.kinds.length === 0 && !f.isCardLevel && f.parts.some((p) => p.abilityType === "triggered") && (f.triggerEvents ?? 1) === 0) || f.actorUnmapped === true) out.push("cond: trigger");
  else if (headers.length > 0) out.push(HEADER_READ);
  // an ability word that is not known to be gate-free (Boast, Max speed, Visit, a flavour label) may hold a condition the text does not print
  if (f.kinds.length === 0 && f.parts.some((p) => p.marker !== undefined && p.marker !== "" && !/^choose\b/i.test(p.marker) && !markerIsFree(p.marker))) out.push("cond: marker");

  // 3. order: a model-sourced unit of two or more steps
  if (!f.fromGrammar && steps.length >= 2) {
    const unverified = f.steps.some((s) => s.own) || f.parts.some((p) => p.records.some((r) => {
      if (r.verbs.length < 2) return false;
      const o = orderCheck(r.verbs, p.text, r.reading);
      return !o.comparable || o.same !== true;
    }));
    if (unverified) out.push("order: unverified");
  }

  // 4. ops, 5. the bundle's own
  for (const s of steps) if (s.op === "other") { const r = `op: ${s.verb ?? "other"}`; if (!out.includes(r)) out.push(r); }
  if (UNREAD_VERB.test(text)) out.push("op: note");
  // CF1b round 2: a printed reveal the unit does not carry as a plain step (another player's, a hand, the top card, "may reveal", or none read at all) is an event the unit omits.
  if ((steps.some((s) => s.op === "reveal" && s.unread?.includes("reveal object")) || (REVEAL_PRINTED.test(text) && !steps.some((s) => s.op === "reveal"))) && !out.includes("op: reveal")) out.push("op: reveal");
  if (LIFE_SET.test(text)) out.push("op: set-life");
  if (MOVE_COUNTER.test(text)) out.push("op: move-counter");
  if (PAY_PRINTED.test(text.replace(UNLESS_PAYS, " ")) && !steps.some((s) => s.op === "pay")) out.push("op: pay");
  if (steps.some((s) => s.op === "add-mana") && text.trim() !== "" && !MANA_PRINTED.test(text)) out.push("op: mana-unread");
  if (OPEN_ATTRACTION.test(text) && !out.includes("op: open")) out.push("op: open");
  if (FROM_COMBAT.test(text) && steps.some((s) => s.op === "remove-counter") && !out.includes("op: remove-from-combat")) out.push("op: remove-from-combat");
  // {E} is energy (no "add"): an add-mana step beside it is a misread
  if (steps.some((s) => s.op === "add-mana") && /\{E\}/.test(text) && !/\badd\b/i.test(text)) out.push("op: energy");
  for (const r of BUNDLE_ORDER) if (f.flags.includes(r)) out.push(r);
  // a unit with no step carries nothing: complete only for a bare keyword list (no parameter)
  if (!f.isCardLevel && steps.length === 0 && (!f.structured || f.parts.some((p) => p.abilityType === "activated" || p.abilityType === "triggered")) && !f.kinds.some((k) => k === "kind: modal") && !f.parts.every((p) => bareList(p.text.replace(/\([^)]*\)/g, "").trim()))) {
    const named = f.parts.map((p) => p.text.replace(/\([^)]*\)/g, "").trim()).filter((t) => PARAM_KEYWORD.test(t)).map((t) => /offering$/i.test(t) ? "offering" : /^partner/i.test(t) ? "partner" : "space sculptor");
    if (named.length > 0 && named.length === f.parts.length) for (const n of new Set(named)) out.push(`keyword: ${n}`);
    else out.push("unit: no step");
  }
  // two steps equal but for their abilities: two abilities of a multi-event trigger, read as both at each event
  if (!f.structured && steps.some((s, i) => steps.some((t, j) => j > i && t.op === s.op && JSON.stringify({ ...t, abilities: 0 }) === JSON.stringify({ ...s, abilities: 0 })))) out.push("bundle: duplicate step");
  // a cost amount the record states that is not the printed number ("Remove fifty charge counters" stored as 1)
  const printedCount = (c: string): number | undefined => { const m = /\bremove (\w+)\b/i.exec(c); const n = m ? NUMBER_WORDS[m[1]!.toLowerCase()] : undefined; return n; };
  const costRecord = (f.unitCost ?? {}) as { removeCounter?: { amount?: string }[] };
  const costText = f.parts.map((p) => p.cost ?? "").join(" ");
  const amountMismatch = (costRecord.removeCounter ?? []).some((rc) => { const n = printedCount(costText); return n !== undefined && rc.amount !== undefined && rc.amount !== String(n); });
  if (f.flags.includes("cost: unsettled") || amountMismatch) out.push("cost: unsettled");
  // a static unit whose text still has a cost colon outside quotes: an ability whose cost was never split off
  const costItems = ((f.unitCost ?? {}) as { other?: unknown }).other;
  const costWording = (Array.isArray(costItems) && costItems.some((x) => typeof x === "string" && !COST_VERB.test(x.trim()))) || (COST_ANOTHER.test(costText) && !JSON.stringify(f.unitCost ?? {}).includes('"other":true')) || COST_ALT_QUALIFIED.test(costText);
  if (costWording || f.parts.some((p) => p.abilityType === "static" && !ROLL_ROW.test(p.text.trim()) && !p.text.includes("|") && /:/.test(p.text.replace(/"[^"]*"/g, "")))) out.push("cost: unsplit");
  if (EXERT.test(text) || f.parts.some((p) => EXERT.test(p.cost ?? ""))) out.push("cost: exert");
  if (ENERGY_COST.test(text) || f.parts.some((p) => ENERGY_COST.test(p.cost ?? ""))) out.push("cost: energy");
  if (f.unitCost !== undefined && !out.some((r) => r.startsWith("cost: ")) && f.parts.some((p) => p.cost !== undefined && costWordsLeftOver(p.cost, f.cardNames[0]))) out.push("cost: words left over");
  for (const k of f.keywords) out.push(`keyword: ${k}`);
  if (CLEAVE_BRACKET.test(text) && !out.includes("keyword: cleave")) out.push("keyword: cleave");
  if (SPLICE.test(`${text} ${f.parts.map((p) => `${p.cost ?? ""} ${p.marker ?? ""}`).join(" ")}`)) out.push("keyword: splice");
  for (const k of ov.keywordValues) if (!out.includes(`keyword: ${k}`)) out.push(`keyword: ${k}`);

  // 7. derive's own channels
  if (f.derive.unclaimed) out.push("derive: unclaimed");
  if (f.derive.refused) out.push("derive: refused-trigger");
  if (f.derive.unknownTriggers) out.push("derive: unknownTriggers");

  // 8. who
  if (f.parts.some((p) => whoPerforms(p.text, p.abilityType, p.records.flatMap((r) => r.reading ?? []), false).step !== null || whoWords(p.text, p.abilityType))) out.push(WHO_UNREAD);

  // 9. self: the EFFECT names the card (a trigger's head is the trigger's), and nothing took it
  // A quoted grant's "this creature" is the grantee (its unit is already `kind: granted`); an additional cost's "this spell" only says what the cost is paid for.
  const effects = f.parts.map((p) => (p.abilityType === "triggered" ? p.text.replace(/^(?:when|whenever|at)\b[^,]*,\s*/i, "") : p.text).replace(/\bas an additional cost to cast this spell\b/gi, ""));
  const namesCard = (t: string): boolean => mentionsSelf(t) || t.includes("~") || f.cardNames.some((n) => n !== "" && t.toLowerCase().includes(n.toLowerCase()));
  const dealer = (t: string): boolean => { for (const m of t.matchAll(DEALS)) { const who = m[1]!.trim().toLowerCase().replace(/^(?:then|and|when|whenever|if)\s+/, ""); if (who === "" || who === "it" || who.startsWith("this ") || who === "~" || f.cardNames.some((n) => n !== "" && who === n.toLowerCase())) continue; return true; } return false; };
  const otherDealer = effects.some(dealer);
  if (!f.kinds.includes("kind: granted") && effects.some(namesCard) && !f.selfPlaced && !steps.some((s) => s.object === "self")) out.push("self: unplaced");

  if (ov.selfUnplaced && !out.includes("self: unplaced")) out.push("self: unplaced");
  if (otherDealer) out.push("self: other source");
  // D: "... and put a +1/+1 counter on it" after a step that names the card itself: the pronoun is the card, and neither the step nor its record says so.
  if (f.steps.some((sf, i) => PRONOUN_STEP.test(text) && POINTS_AT_IT.has(sf.step.op) && sf.step.object === undefined && sf.step.target !== true && f.steps.slice(0, i).some((p) => p.step.object === "self") && sf.made.length > 0 && !sf.made.some((a) => a.effect?.subject?.self === true || (a.emits ?? []).some((e) => e.subject?.self === true)))) out.push("self: pronoun");

  // 10. later
  const later = new Set([...f.parts.flatMap((p) => laterNeedsOf(p.text)).map((n) => `later: ${n}`), ...f.flags.filter((x) => x.startsWith("later: "))]);
  if (ACTIVATE_ONLY.test(text) || f.parts.some((p) => LIMIT_MARKER.test(p.marker ?? ""))) later.add("later: timing-limit");
  for (const r of LATER_ORDER) if (later.has(r)) out.push(r);
  if (UNTAP_DENIAL.test(text)) out.push("later: untap-denial");
  // E5b-F6 T9: a "discard ... at random" the discard step carries (`Step.random`, CR 701.9b) is read; any other random word in the clause (a random order, an opponent chosen at random) stays unread.
  if (RANDOM.test(steps.some((s) => s.op === "discard" && s.random === true) ? text.replace(RANDOM_DISCARD, " ") : text)) out.push("later: random");
  if (COST_CHANGE.test(text)) out.push("later: cost-change");
  if (DURING.test(text)) out.push("later: timing");
  if (f.parts.some((p) => MODE_COST.test(p.text.trim()))) out.push("later: mode-cost");
  if (CHOICE.test(text)) out.push("later: choice");
  if (ENTRY_STATE.test(text)) out.push("later: entry-state");
  if (ov.tokenDef) out.push("later: token-definition");
  if (DELAYED_HEADER.test(text) || f.parts.some((p) => DELAYED.test(p.abilityType === "triggered" ? p.text.replace(/^(?:when|whenever|at)\b[^,]*,\s*/i, "") : p.text))) out.push("later: delayed");
  // E5b-F4: the "this turn" of "play an additional land this turn" is the land-play step's own `duration` (end-of-turn, CR 611.2a), so it is carried; any other duration word stays.
  const durationText = steps.some((s) => s.op === "land-play" && s.duration === "end-of-turn") ? text.replace(/\badditional lands? this turn\b/gi, " ") : text;
  if (DURATION.test(durationText) || DURATION_EXTRA.test(durationText)) out.push("later: duration");
  // a counted amount is carried only when a step actually holds the count: an ability that scales is not a step that does
  const carriesCount = steps.some((s) => s.amount !== undefined && "count" in s.amount);
  if (steps.some((s) => s.unread?.includes("counted amount")) || ((COUNTED.test(text) || COUNTED_EXTRA.test(text)) && !carriesCount) || DISTRIBUTE.test(text) || (UP_TO.test(text) && !steps.some((s) => s.upTo === true)) || BIG_NUMBER.test(text) || f.steps.some((sf) => !sf.own && AMOUNT_OPS.has(sf.step.op) && sf.step.amount === undefined)) out.push("later: counted amount");

  // 10b. a spend restriction is a rider no step carries
  const clauseText = text;
  if (MANA_RESTRICTION.test(clauseText)) out.push("later: mana-restriction");
  // CF3a: what a restriction sentence says that `Unit.limits` / `Unit.trigger` do not hold.
  for (const r of f.limitReasons ?? []) out.push(r);

  if (f.parts.some((p) => p.abilityType === "activated" && FROM_OTHER_ZONE.test(`${p.cost ?? ""}: ${p.text}`.replace(/^: /, "")) && /\bthis card\b/i.test(p.cost ?? "")) || f.parts.some((p) => /^forecast$/i.test(p.marker ?? ""))) out.push("zone: functions");

  // 11. zones: only where a step's verb does not imply them
  const zones = new Set<string>();
  for (const sf of f.steps) {
    if (!sf.action || ZONE_FREE.has(sf.step.op)) continue;
    const a = sf.action;
    // a put out of the library after a search is the search's own result; a return to the hand and an exile to exile are the verb's default
    for (const [z, side] of [[a.fromZone, "from"], [a.toZone, "to"]] as const) {
      if (!z || z === "battlefield") continue;
      // CF1b: a zone the step carries (`Step.from` / `Step.to`, written from the printed words) is no residue
      if ((side === "from" ? sf.step.from : sf.step.to) === z) continue;
      if (sf.step.op === "return" && side === "to" && z === "hand") continue;
      if (sf.step.op === "exile" && side === "to" && z === "exile") continue;
      if (sf.step.op === "put" && side === "from" && z === "library" && steps.some((s) => s.op === "search")) continue;
      zones.add(z);
    }
  }
  // CF1b round 3 E: a return whose destination is carried nowhere (not on the step, not a bounce record, not a `toZone`) defaults to the hand in the clauses; the records do not say so.
  if (f.steps.some((sf) => sf.step.op === "return" && sf.step.to === undefined && sf.made.length > 0 && !sf.made.some((a) => a.toZone !== undefined || a.effect?.kind === "bounce"))) zones.add("destination");
  if (COST_SPELL.test(costText)) zones.add("stack");
  for (const z of [...zones].sort()) out.push(`zone: ${z}`);

  // 12. filters
  const filters = new Set<string>();
  for (const sf of f.steps) for (const a of sf.made) {
    const subject = a.effect?.subject as Record<string, unknown> | undefined;
    if (!subject) continue;
    for (const [k, v] of Object.entries(subject)) {
      if (!present(v) || FILTER_OK.has(k)) continue;
      // "it" back to the sentence's own object is the step order, not a qualifier; a back-reference to the trigger's object is not carried yet
      if (k === "ref" && v === "sentence") continue;
      filters.add(k);
    }
  }
  for (const k of [...filters].sort()) out.push(`filter: ${k}`);
  // C: "<a> card or a <b> card" read as one filter holding both (an instant WITH flash): two kinds of qualifier in one subject and no `anyOf`. Two values of ONE qualifier ("Forest or Island card": subtype [forest, island]) are the either-or reading and stay.
  if (f.steps.some((sf) => sf.step.op === "search" && sf.made.some((a) => alternativeCards(text) && conjoinedKinds(a.effect?.subject as Record<string, unknown> | undefined) >= 2))) out.push("filter: or read as and");
  if (SHARED_CONTROLLER.test(text)) out.push("filter: shared-controller");
  if (ov.targetUnread) out.push("filter: target unread");
  if (ov.noObject) out.push("filter: no object");
  if (ov.counterKind) out.push("filter: counter kind");
  return out;
}
