/** CLAUSES COMPILED FROM THE CARD FORM (spec 2.4, 2.9; unit E5b task T1, #1993): one `ClauseDef` per printed clause the engine could run, read off the card's `CardTags.units` (never a matcher view: the steps' `abilities` indices are right only on the FULL tags).
 *  NOTHING RUNS THESE YET. T1 compiles them; the engine's behaviour does not move.
 *
 *  A UNIT BECOMES A CLAUSEDEF ONLY WHEN ALL OF THESE HOLD, and `skipped` says the FIRST that failed (this order):
 *    1. the segment is a plain `ability` (mode, modal, chapter, granted and level stay `kind: <kind>`; a unit that is a modal header says `kind: modal`; E5b-F7 T13 carries a plain "choose one" whole, as the one mode the policy chooses (`ClauseDef.modes`), a "choose one or more" of a card read for tokens as the modes the pilot takes (`ClauseDef.fewer`), and every other shape keeps the reason);
 *    2. the unit is a spell, a triggered or an activated ability (`kind: static` / `kind: replacement` otherwise);
 *    3. it is no MANA unit: an activated mana ability, or a unit whose every action is add-mana (a ritual, a landfall trigger), stays on the mana-line path (class `mana`, not a gap);
 *    4. `read.complete` (derive's own reading gap: the first `read.unread`);
 *    5. `engineReasons` is empty (`unit-gaps.ts`: trigger verb, action verb, cost the engine does not pay);
 *    6. every action is on E5b's list: draw, add-mana, search, put / return (to the hand or the battlefield), untap, add-counter, gain-life, lose-life, mill, discard, sacrifice, `shuffle` (the end of every search) `scry` / `surveil` (events that no-op the library: CEILING below) and `reveal` (the "reveal it" a tutor prints: CEILING below). a `create` runs when `tokens.ts` marks it, and is `action: create (E7a)` otherwise;
 *       cost-modify is `action: cost-modify (not in T1)`;
 *    7. the trigger waits for no other seat (`trigger: actor <who>`), uses no trigger field the filter list lacks (`trigger: <field>`) and its subject filter is on the evaluated list (`object.ts`);
 *    8. every step is carried whole: no `who`, `chooser`, `when` or `duration` (`step: <field>`), an amount that is fixed, X or a count over an evaluated filter, an object filter on the evaluated list, a search whose destination the put agrees with.
 *  A unit with no printed link, `read.complete`, is by construction a unit whose links the structure carries (`may`, `unless`, `for each`); the ones `ClauseDef` does not carry (`when`) are refused in 8.
 *
 *  Where an object filter lives: `Step.object` is only `"self"`; the class the step acts on is the `effect.subject` of the abilities the step made (`Step.abilities` indexes `CardTags.abilities`), the trigger's is the `trigger.subject` of the clause's triggered ability.
 *  Pure and browser-safe (imports only the tagger's schema and segmenter). */
import type { SubjectFilter } from "@edh-seer/tagger";
import { segment } from "@edh-seer/tagger/segment";
import type { Ability, Amount, CountName, ExilePlay, GraveyardTake, HeaderIf, LibraryLook, Op, Payment, Step, Unit, Who, Zone } from "@edh-seer/tagger/schema";
import type { DeckCard } from "../../types.js";
import { activationExtra, engineUnits, spellCostOf, type ExtraCost, type SpellCost } from "./extra-cost.js";
import { TURN_STEPS } from "./events.js";
import { E5B_TRIGGER_VERBS, asksOf, counterCostOf, type CounterCost, type SharedUnit, type TriggerAsks, engineReasons, runsModes, stepVerb, stepsOf } from "./unit-gaps.js";
import { MODE_OPS, chooseMode, landsPutBy, unrunnable } from "./clause-exec.js";
import { askable } from "./more-triggers.js";
import { boardGateOf, type BoardGate } from "../../gate.js";
import { limitOn } from "./conditions.js";
import { filterGaps, isOfChosenType } from "./object.js";
import { ASSUMES_HANDS, ASSUMES_PILES, ASSUMES_TOP, COUNTS, countable, givesCards, kindOnly, OPPONENT_TOP, ofBoard, tell } from "./counts.js";
import { throwsHand } from "./wheels.js";
import { isArtifactKind, type TokenKind } from "./token-kinds.js";
import type { TokenStep } from "./tokens.js";
import { cutOf, type CostCut } from "./cost-reducer.js";

/** The actions a ClauseDef step may be (the ops of the brief's list, plus `shuffle`). */
// CEILING: a `scry` or `surveil` step compiles and, when run, EMITS its event and leaves the library as it is (owner-approved, spec survey 2 S2-6; surveil gets a real policy before E7c). Measured 2026-12-17 over the 277 decks: 82 compiled clauses hold one (82 distinct cards).
// CEILING: a `reveal` step (the "reveal it" a tutor prints, carried by CF1b round 2) compiles and, when run, EMITS nothing and leaves every zone as it is. The engine has no reveal event: the 8 consumers of a `reveal` event (schema.ts, AC11 batch 2) are NOT fired by a simulated tutor, as they are not by the real one today. Measured 2026-12-17 over the 277 decks: 199 units on 198 distinct cards carry a reveal step, 13 of them read complete, 12 compiled clauses (12 distinct cards) hold one.
// CEILING: a `land-play` step ("You may play an additional land this turn", E5b-F4) raises the turn's land plays by its amount (CR 305.2) and the effect ends with the turn (CR 611.2a, 514.2): the engine resets the allowance at the start of our next turn, not at the cleanup, which no land play lies between. A spell's only: a trigger that grants it is not run (`unrunnable`). Measured 2026-12-19: 2 cards of the 277 decks run it (Explore 18 slots, Urban Evolution 5); 4 more cards read a land-play step but stay refused for another unit (Escape to the Wilds, Kiora the Crashing Wave, Kellan, Enter the Unknown); the Adventure halves (Beanstalk Wurm, Beorn) are never run (CR 716.4, `ADVENTURE_FACE`).
export const CLAUSE_OPS: ReadonlySet<Op> = new Set<Op>(["draw", "add-mana", "search", "put", "return", "untap", "add-counter", "gain-life", "lose-life", "mill", "discard", "sacrifice", "shuffle", "scry", "surveil", "reveal", "land-play", "proliferate"]);
/** Ops whose step acts on an OBJECT (a card or a permanent), so its class is read off the step's abilities. The others act on a player (draw, mill, life, discard, mana) or on the library (shuffle). */
const OBJECT_OPS: ReadonlySet<Op> = new Set<Op>(["search", "put", "return", "untap", "add-counter", "sacrifice"]);
const SEGMENT_RULES = new Set(["ability", "mode", "modal", "chapter", "granted", "level"]);
/** Trigger events whose subject is an object (a permanent or a spell); the others (upkeep, end-step, draw, discard, gain-life, lose-life, land-play) name a player or a step. */
const TRIGGER_FIELDS_OK: ReadonlySet<string> = new Set(["verbs", "subject"]);

export type ClauseAmount = { fixed: number } | { x: true } | { all: true } | { count: SubjectFilter | CountName; plus?: number; times?: number };
export interface ClauseStep {
  op: Op;
  amount?: ClauseAmount;
  /** The class the step acts on: `"self"` (the card itself), or a filter on the evaluated list. Absent: a player, or the step's own previous object ("it"). */
  object?: SubjectFilter | "self";
  from?: Zone;
  /** The destination of a put (default the battlefield) or a return (default the hand), made explicit; also a search's, from its ability. */
  to?: Zone;
  state?: { tapped?: true };
  target?: true;
  upTo?: true;
  /** Of a step that gives cards of the hand: all it asks or none (`Step.whole`), and what may be sacrificed in place of the card (`Step.or`). */
  whole?: true;
  or?: SubjectFilter;
  /** What the cards a search finds have in common (`Step.share`). */
  share?: "land-type";
  /** What each card a search finds has to be, one card for each (`Step.each`). */
  each?: SubjectFilter[];
  /** THE TOP OF THE LIBRARY, looked at, revealed or milled, and which of the cards go where (`Step.look`): all of it is this one step, a put from the library to the hand. */
  look?: LibraryLook;
  /** THE TOP CARDS OF THE LIBRARY, EXILED, AND WE MAY PLAY THEM (`Step.exile`); beside `look`, the one of its takes that goes there. */
  exile?: ExilePlay;
  /** THE CARDS OF OUR GRAVEYARD that come back to the hand, or to the top of the library (`Step.back`). `target`: chosen as the spell is cast, or the ability goes on the stack (`ClauseDef.aims`). */
  back?: GraveyardTake & { /** They share a creature type we choose as we take them (Grave Sifter, Aphetto Dredging): the one that gives most (`bestOfKind`, legacy.ts). */ ofKind?: true; /** One of these brings a card more ("if it's a Zombie card, draw a card"), so it is taken first where it is worth taking. */ first?: SubjectFilter[] };
  may?: true;
  /** One card that satisfies one of these may be discarded in place of the cards of the discard (`Step.instead`). */
  instead?: SubjectFilter[];
  /** A discard whose card the game picks at random (CR 701.9b). */
  random?: true;
  /** How long the step's effect lasts: only a `land-play` carries one (its extra land play ends with the turn, CR 611.2a). */
  duration?: "end-of-turn";
  /** Where in the library a put into it goes (CR 401.4): only a `put` into the library carries one (`top`, `bottom`, or `either`, the player's choice). */
  position?: "top" | "bottom" | "either";
  /** How many objects the step reaches (lifted from the object filter's `scope`): `target` one chosen, `each` / `all` every object that satisfies the filter. */
  scope?: "target" | "each" | "all";
  /** The kind of counter an add-counter step puts ("+1/+1", "charge", "loyalty"), read off the step's `counter-added` emit. */
  counter?: string;
  /** The kind of token a `create` makes: only of a card read for tokens (`withTokens`). */
  token?: TokenKind;
  /** Run only where this is true, or with `not` only where it is false, as the step is reached (`Step.on`; `StepIf`). */
  on?: NonNullable<Step["on"]>;
}
/** WHAT AN ACTIVATED CLAUSE NEEDS OF THE PILOT AND THE LEDGER (the "activations run" unit, #1993): made only for a unit whose whole cost and every limit the engine can pay and honour (`activationReasons`, unit-gaps.ts), so a def that carries one is an activation that may run. */
export interface ActivationFacts {
  /** The mana it costs ("{3}{U}"), absent when it costs none. */
  mana?: string;
  /** {T} (CR 107.5: a permanent already tapped cannot pay it; CR 302.6: nor can a creature we have not controlled since our turn began). */
  tap: boolean;
  /** It sacrifices the permanent itself. */
  sacrificeSelf: boolean;
  /** The most lands its own steps put onto the battlefield. The pilot's fact: a mana source is given up (`sacrificeSelf`) only for at least as many lands (owner ruling 2026-12-21: never sacrifice a mana source to draw). The plan refuses nothing for it. */
  landsPut: number;
  /** The counters of its own it costs, or its loyalty: `ClausePlan.enters` says how many it comes with. */
  counters?: CounterCost;
  /** The rest of its cost, all of it paid (`activationExtra`): absent when it is mana, {T}, the permanent itself and its counters alone. */
  extra?: ExtraCost;
  /** At most this many uses a turn. */
  perTurn?: number;
  timing?: "sorcery" | "your-turn";
  /** "Activate only if you control ...", as a board count. */
  gate?: BoardGate;
  /** "Activate only if you created a token this turn" (of a run that makes tokens alone). */
  tokenMade?: true;
  /** ... any other condition the game answers (`condHolds`, legacy.ts). */
  on?: HeaderIf;
}
export interface ClauseDef {
  /** `<card>#<clause>` */
  id: string;
  card: string;
  clause: number;
  face?: number;
  kind: "spell" | "triggered" | "activated" | "static";
  /** A static line that makes our spells cost less (`cost-reducer.ts`), the one thing a `static` clause is run for: it has no step. */
  cuts?: CostCut;
  /** "Skip your draw step." (CR 614.10): a static line that is run for that, beside a trigger of our upkeep that brings the cards instead (Damia, Sage of Stone); of any other card it is not run, and the card is judged as before. */
  skips?: "draw-step";
  /** The events the clause listens for (a triggered clause); empty otherwise. */
  listen: string[];
  /** The trigger watches the card itself. With a `filter` as well it is a UNION: the card's own event OR that of another object satisfying the filter (CR 603.2), one firing per event (CR 603.2c). */
  self: boolean;
  actor: Who | undefined;
  /** The trigger's subject filter, when it says more than "the card itself". */
  filter?: SubjectFilter;
  functionsIn?: Zone[];
  steps: ClauseStep[];
  cost?: Payment & { mana?: string };
  /** Present on every activated clause that compiles, and on no other (see `ActivationFacts`). */
  activation?: ActivationFacts;
  /** Some step is optional ("you may"). */
  may: boolean;
  /** A TRIGGERED clause that asks for a payment as it resolves (`more-triggers.ts`: "you may pay {1}. If you do, ...", "you may discard a card. If you do, ..."): `steps` are what the payment buys, and none of them runs without it. One of the two. */
  pay?: { mana: string } | { discard: 1 } | { sacrifice: SubjectFilter } | { /** As much as the life that was gained, or any part of it as mana ("you may pay {X}, where X is less than or equal to the amount of life you gained"): the steps count what was paid. */ gained: "mana" | "life" };
  /** What the trigger asks beside its event and its filter (`more-triggers.ts`): a count, a batch, a condition, a limit. Absent when nothing. */
  asks?: TriggerAsks;
  /** #1993: some step moves a counted number (`counts.ts`). */
  counted?: true;
  /** What it draws depends on the hand or the board of the moment, so it is told only then. */
  moves?: true;
  /** It draws, or finds lands, by a number of our board: held until that is `LEAST` where it costs mana (`counts.ts`). */
  least?: true;
  /** A mode of "Choose one. If you control a commander as you cast this spell, you may choose both instead" (Jeska's Will): run only where we control one. The other mode is the card's mana (`compile.ts`). */
  both?: true;
  /** It has targets, cards of our graveyard (`ClauseStep.back`; CR 115.1). */
  aims?: true;
  /** Its X is the one its spell is cast for, and the cost has this many {X}: the spell is cast last, for as much as is left (`xFor`, `legacy.ts`). */
  x?: number;
  /** It throws our hand away (`wheels.ts`); `each`: and so does every other player theirs, and draws. */
  wheel?: true;
  each?: true;
  /** What a counted number of it assumes of the opponents. */
  assumes?: string;
  /** CF1's `modes` (E5b-F7 T13, CR 700.2): a plain "choose one" the engine can run. `modes` are the modes whose steps COMPILE (a mode with a step outside the list, a token for one, is not in it), in printed order; `chosen` is the one the policy takes (`chooseMode`, clause-exec.ts), and `steps` IS that mode's steps, so every reader of `steps` sees what runs. Choose two, "one or more", escalate, entwine and spree are never filled. */
  modes?: { choose: number; upTo?: true; min?: 1; modes: ClauseStep[][]; chosen?: number };
  /** A "CHOOSE ONE OR MORE" (CR 700.2, CR 700.2d; `SharedUnit.many`): `steps` are those of every mode that runs, in printed order, and these are the same clause with fewer of them, in the order they are asked in (`modesNow`, legacy.ts): the modes are wanted in printed order and one that makes a creature last (owner ruling 2026-12-26: "Treasure and card"), so a set with a mode more wanted comes before one without it. The last is the one mode that costs the least life, for one must be chosen ("only the Treasure when life is low"). Absent where one mode runs. */
  fewer?: readonly ClauseDef[];
  /** ... and of one with a mode that makes a creature: the clause that prints the mode, and the same clause without it, which is the one that is run in a deck with no use for that creature (owner ruling 2026-12-26; `tokenUses`). */
  creature?: { clause: number; without: ClauseDef };
  /** The spell exiles itself as it resolves (`CountedReading.exiled`). */
  exiled?: true;
  /** REBOUND: cast from the hand it is exiled as it resolves, and cast again for nothing at our next upkeep (CR 702.88a). Set where the reader names that second cast (`CAST_AGAIN`). */
  rebound?: true;
  /** It is cast only with a creature somewhere to aim at (`CountedReading.needs`; CR 601.2c). */
  needs?: "creature";
  /** What of it is not run, by the clause that prints it, and why: a row each of the not-run list. The modes of it that are never taken; or, on the clause itself, what it does beside its number (`SharedUnit.beside`). */
  leftOut?: { clause: number; reason: string }[];
}
export interface Skipped { card: string; clause: number; /** The first reason, in the module's order. */ reason: string; /** Every reason the unit has (`read.unread`, then the engine's), `reason` first: what a fix has to clear for the unit to compile. */ all: string[]; /** `mana`: the mana-line path's, no gap. */ class: "unhandled" | "mana"; verbs: string[] }
export interface Compiled {
  defs: ClauseDef[]; skipped: Skipped[];
  /** The mandatory additional cost of the card, read or not (`spellCostOf`). A read one is no clause that runs: it is the `cost` of the card's spell clauses. */
  cost?: SpellCost;
}

const reasonOf = (r: string): string => r;
/** The skip reason of an Adventure half (CR 716.4). */
export const ADVENTURE_FACE = "face: adventure";

/** The abilities a step made, in index order. */
const abilitiesOf = (dc: DeckCard, s: Step): Ability[] => (s.abilities ?? []).map((i) => dc.tags!.abilities[i]).filter((a): a is Ability => a !== undefined);

function amountOf(a: Amount | undefined): ClauseAmount | string | undefined {
  if (a === undefined) return undefined;
  if ("fixed" in a) return { fixed: a.fixed };
  if ("x" in a) return { x: true };
  if ("count" in a) {
    if (a.count === "opponent-top") return { fixed: OPPONENT_TOP };
    if (typeof a.count !== "string") { const g = filterGaps(kindOnly(a.count)); if (g.length > 0) return g[0]!; }
    return { count: a.count, ...(a.plus === undefined ? {} : { plus: a.plus }), ...(a.times === undefined ? {} : { times: a.times }) };
  }
  return "amount: that-many";
}

/** Why a mode of a "choose one or more" (`ClauseDef.leftOut`) is not run though the others are: the creature token it makes is one whose words the engine does not know whole (`kindOf`, tokens.ts), so none is made and the life for it is not paid. One it knows is a mode like the others (`ClauseDef.creature`). */
export const CREATURE_MODE = "mode: makes a creature token, which is not made";
/** ... and of one whose creature no card of the deck has a use for (`ClauseDef.creature`), so the life for it is not paid. */
export const CREATURE_IDLE = "mode: makes a creature token the deck has no use for";
/** What a mode taken with others may do: each of these is done by itself, so the modes run one after the other as one list of steps (CR 608.2c), and what costs us is life alone, which `ClauseDef.fewer` is weighed by. */
const MANY_OPS: ReadonlySet<Op> = new Set<Op>(["create", "draw", "gain-life", "lose-life"]);
/** `def` with the modes `wanted` (places in `modes`, the most wanted first) and with each smaller set of them (`ClauseDef.fewer`). The steps of a set are in printed order. */
function manyOf(def: ClauseDef, modes: readonly ClauseStep[][], wanted: readonly number[]): ClauseDef {
  const take = (set: readonly number[]): ClauseDef => ({ ...def, steps: [...set].sort((a, b) => a - b).flatMap((i) => modes[i]!) }), n = wanted.length;
  // The set as a number, the most wanted mode its highest bit: a higher number is a set more wanted.
  const sets = Array.from({ length: (1 << n) - 1 }, (_, k) => (1 << n) - 1 - k).map((bits) => wanted.filter((_, k) => (bits & (1 << (n - 1 - k))) !== 0));
  const loses = wanted.map((i) => tell(modes[i]!).loses), least = wanted[loses.indexOf(Math.min(...loses))]!, whole = take(sets[0]!);
  if (n > 1) { const fewer = sets.slice(1).map(take); whole.fewer = [...fewer, fewer[sets.findIndex((s) => s.length === 1 && s[0] === least) - 1]!]; }
  return whole;
}
/** The kind a `create` of a card read for tokens makes (`tokens.ts`). */
const tokenOf = (s: Step): TokenKind | undefined => (s as TokenStep).token;
/** The first of `verbs`, the ones of `list`, that is no op a clause carries. A `create` is one where every one of the list has its kind. */
const outsideOf = (list: readonly Step[], verbs: readonly string[]): string | undefined => verbs.find((v) => !(CLAUSE_OPS as ReadonlySet<string>).has(v) && !(v === "create" && list.every((s) => s.op !== "create" || tokenOf(s) !== undefined)) && v !== "exile-play");

/** The conditions a step may hang on that the run answers as it reaches it (`ExecEnv.holds`). */
const STEP_IFS: ReadonlySet<string> = new Set(["control", "yard", "blessing", "counters", "shown", "did"]);
/** One step as a ClauseStep, or the reason it is not carried. */
function stepOf(dc: DeckCard, u: Unit, s: Step, text: string): ClauseStep | string {
  const token = tokenOf(s);
  if (!CLAUSE_OPS.has(s.op) && token === undefined && s.exile === undefined) return `action: ${stepVerb(s, text, true) ?? s.op}`;
  // CEILING: an add-mana step in a unit that is no mana ability has no colours or amount in the card form (Rapturous Moment's "Add {U}{U}{R}{R}{R}"), so such a unit is refused rather than run as a free spell. Measured 2 clauses over the 31,295 derived cards (2026-12-17).
  if (s.op === "add-mana") return "step: mana unread";
  for (const f of ["who", "chooser", "when", "duration"] as const) if (s[f] !== undefined && !(f === "duration" && s.op === "land-play" && s.duration === "end-of-turn")) return `step: ${f}`;
  if (s.unread !== undefined && s.unread.length > 0) return `step: unread ${s.unread[0]}`;
  if (s.on !== undefined && !STEP_IFS.has(s.on.if.kind)) return "step: a condition of its own";
  const out: ClauseStep = { op: s.op };
  if (s.on !== undefined) { const gap = s.on.if.kind === "shown" ? s.on.if.of.flatMap(filterGaps)[0] : undefined; if (gap !== undefined) return gap; out.on = s.on; }
  if (token !== undefined) out.token = token;
  const amt = amountOf(s.amount);
  if (typeof amt === "string") return amt;
  if (amt !== undefined) out.amount = amt;
  if (s.from !== undefined) out.from = s.from;
  if (s.state !== undefined) out.state = s.state;
  if (s.target === true) out.target = true;
  if (s.upTo === true) out.upTo = true;
  if (s.whole === true) out.whole = true;
  if (s.or !== undefined) { const gap = filterGaps(s.or)[0]; if (gap !== undefined) return gap; out.or = s.or; }
  if (s.share !== undefined) out.share = s.share;
  if (s.each !== undefined) { const gap = s.each.flatMap(filterGaps)[0]; if (gap !== undefined) return gap; out.each = s.each; }
  if (s.look !== undefined) {
    const gap = [...(s.look.until ?? []), ...s.look.takes.flatMap((t) => t.of ?? [])].flatMap(filterGaps)[0];
    if (gap !== undefined) return gap;
    out.look = s.look;
  }
  if (s.exile !== undefined) out.exile = s.exile;
  if (s.instead !== undefined) { const gap = s.instead.flatMap(filterGaps)[0]; if (gap !== undefined) return gap; out.instead = s.instead; }
  if (s.back !== undefined) {
    const of = s.back.of ?? [], ofKind = of.length > 0 && of.every(isOfChosenType), asked = ofKind ? of.map(({ chosenType: _t, chosenKind: _k, ...f }): SubjectFilter => f) : of;
    const gap = asked.flatMap(filterGaps)[0];
    if (gap !== undefined) return gap;
    out.back = ofKind ? { ...s.back, of: asked, ofKind: true } : s.back;
  }
  if (s.may === true) out.may = true;
  if (s.random === true && s.op === "discard") out.random = true;
  if (s.op === "land-play") out.duration = "end-of-turn";
  if (s.op === "put" && s.to === "library" && s.position !== undefined) out.position = s.position;
  if (s.op === "put") out.to = s.to ?? "battlefield";
  else if (s.op === "return") out.to = s.to ?? "hand";
  else if (s.to !== undefined) out.to = s.to;
  if (s.op === "add-counter") {
    // The kind is on the counter-added emit the step's abilities made; a step with none is refused. CEILING: a step whose abilities name two kinds takes none. Measured 0 clauses refused over the 31,295 derived cards (2026-12-17).
    const kinds = new Set(abilitiesOf(dc, s).flatMap((a) => (a.emits ?? []).filter((e) => e.verb === "counter-added" && typeof e.subject?.counter === "string").map((e) => e.subject!.counter as string)));
    if (kinds.size !== 1) return "step: counter kind unread";
    out.counter = [...kinds][0]!;
  }
  if (s.object === "self") out.object = "self";
  // E5b-F5: the cards put from the hand onto the library are any cards of the hand, chosen by the policy, and the top cards of the library put back are the library's own: no class (the ability's subject says only where they come from).
  else if (s.op === "put" && s.to === "library" && (s.from === "hand" || s.from === "library")) { if (s.object !== undefined) return "step: put to library object"; }
  else if (s.op === "put" && s.from === "hand" && typeof s.object === "object" && s.object !== null && !("index" in s.object) && s.object.ref === undefined) {
    // E5b-F4: the class a put takes out of your hand is the step's own filter (a land card), not an ability's subject.
    const gaps = filterGaps(s.object);
    if (gaps.length > 0) return gaps[0]!;
    out.object = s.object;
  } else if ((s.op === "sacrifice" || s.op === "search" || s.op === "untap") && typeof s.object === "object" && s.object !== null && !("index" in s.object) && s.object.ref === undefined) {
    // E5b-F6 T10 (CR 701.21a): the class of our permanents the step names itself ("sacrifice a land"), off the sacrifice emit; and the class of a search derive read from the words (`Unit.counted`).
    const gaps = filterGaps(s.object);
    if (gaps.length > 0) return gaps[0]!;
    out.object = s.object;
  } else if (OBJECT_OPS.has(s.op) && s.object === undefined) {
    const subjects = abilitiesOf(dc, s).map((a) => a.effect?.subject).filter((x): x is SubjectFilter => x !== undefined);
    if (subjects.length > 1 && new Set(subjects.map((x) => JSON.stringify(x))).size > 1) return "step: object differs between abilities";
    const f = subjects[0];
    if (f !== undefined) {
      const gaps = filterGaps(f);
      if (gaps.length > 0) return gaps[0]!;
      const { ref: _ref, ...rest } = f;
      if (f.self === true) out.object = "self"; else out.object = rest as SubjectFilter;
      // THE QUANTIFIER: "untap all lands", "a counter on each artifact creature", "untap target permanent". `all` / `each` with no stated amount of an untap or a sacrifice is ALL of them.
      if (f.scope !== undefined) {
        out.scope = f.scope;
        if (f.scope === "target") out.target = true;
        else if (out.amount === undefined && (s.op === "untap" || s.op === "sacrifice")) out.amount = { all: true };
      }
    }
  } else if (typeof s.object === "object" && s.object !== null) return "step: object ref";
  void u;
  return out;
}

/** The trigger of a triggered unit: its filter and the first reason it cannot be carried. */
function triggerOf(dc: DeckCard, u: Unit): { filter?: SubjectFilter; union?: true; reason?: string } {
  const abs = dc.tags!.abilities.filter((a) => a.clause === u.clause && a.kind === "triggered" && (u.face === undefined ? a.face === undefined || a.face === 0 : a.face === u.face));
  const triggers = abs.map((a) => a.trigger).filter((t): t is NonNullable<Ability["trigger"]> => t !== undefined);
  if (triggers.length === 0) return {};
  // E5b-F7 T11 (CR 603.2, 603.2c): "this creature or another enchantment you control" is ONE trigger on the card itself or on an object of the class: the unit says so (`trigger.union`) and its abilities hold the two subjects, the card's own (`self`) and the class's, which is the filter.
  if (u.trigger?.union === true) {
    const subjects = [...new Map(triggers.map((t) => [JSON.stringify(t.subject), t.subject])).values()];
    const cls = subjects.filter((x) => x.self !== true);
    if (subjects.length !== 2 || cls.length !== 1) return { reason: "trigger: subjects differ" };
    const filter = cls[0]!;
    for (const t of triggers) for (const k of Object.keys(t)) if (!TRIGGER_FIELDS_OK.has(k) && (t as unknown as Record<string, unknown>)[k] !== undefined) return { reason: `trigger: ${k}` };
    const gaps = filterGaps(filter);
    if (gaps.length > 0) return { reason: gaps[0]! };
    const { ref: _ref, ...rest } = filter;
    return { filter: rest as SubjectFilter, union: true };
  }
  if (new Set(triggers.map((t) => JSON.stringify(t.subject))).size > 1) return { reason: "trigger: subjects differ" };
  for (const t of triggers) for (const k of Object.keys(t)) if (!TRIGGER_FIELDS_OK.has(k) && (t as unknown as Record<string, unknown>)[k] !== undefined) return { reason: `trigger: ${k}` };
  const subject = triggers[0]!.subject;
  const gaps = filterGaps(subject);
  if (gaps.length > 0) return { reason: gaps[0]! };
  if (u.trigger?.self === true || subject.self === true) return {};
  // Only a subject that names more than the owner's seat is a filter ("control: you" alone is the actor). `token: null` names nothing; "a token you control" and "a nontoken permanent" do.
  const { control, token, ...rest } = subject;
  void control;
  return typeof token === "boolean" || Object.keys(rest).length > 0 ? { filter: subject } : {};
}

/** The facts of an activated unit `activationReasons` refused nothing of. `landsPut` waits for the steps. */
function activationOf(u: Unit, extra: ExtraCost | undefined): ActivationFacts {
  const out: ActivationFacts = { tap: u.cost?.tap === true, sacrificeSelf: (u.cost?.sacrifice ?? []).some((o) => o.subject.self === true), landsPut: 0 };
  if (extra !== undefined) out.extra = extra;
  if (u.cost?.mana !== undefined) out.mana = u.cost.mana;
  if (u.limits?.perTurn !== undefined) out.perTurn = u.limits.perTurn;
  if (u.limits?.timing === "sorcery" || u.limits?.timing === "your-turn") out.timing = u.limits.timing;
  const counters = counterCostOf(u.cost);
  if (counters !== undefined) out.counters = counters;
  // CR 606.3: a main phase of our own turn, with the stack empty. Once a turn for the permanent and not for the ability, so it is no `perTurn`.
  if (counters?.loyalty === true) out.timing = "sorcery";
  const gate = u.limits?.if === undefined ? null : boardGateOf(u.limits.if);
  if (gate !== null) out.gate = gate;
  if (u.limits?.tokenMade === true) out.tokenMade = true;
  const on = limitOn(u.limits);
  if (on !== undefined) out.on = on.kind === "cast" ? { ...on, subject: askable(["cast"], on.subject) } : on;
  return out;
}

const RE_CHARS = /[.*+?^${}()|[\]\\]/g;
/** DOES THE TEXT OFFER THE SUBTYPES AS ALTERNATIVES ("a basic Swamp, Mountain, or Forest card"), joined by commas and "or"? A filter's list is read as "any of these" (`objectSatisfies`), but "a Spider Hero card" names ONE card that has both, and derive stores the same list for it. */
export function subtypesOffered(subtypes: readonly string[], text: string): boolean {
  const any = `(?:${subtypes.map((x) => x.replace(RE_CHARS, "\\$&")).join("|")})`;
  return new RegExp(`\\b${any}(?:(?:, or |, | or )(?:an? )?${any}){${subtypes.length - 1}}\\b`, "i").test(text);
}

type Seg = ReturnType<typeof segment>[number];
/** What the reader writes beside a spell with rebound it has read: `ClauseDef.rebound` plays it, so it is no row of the not-run list. */
export const CAST_AGAIN = "the second cast out of exile";
/** Why the ability of a word that is not chosen (`wordOf`) is no clause of the permanent: a row of the not-run list. */
export const OTHER_WORD = "declined: the other word is chosen as it enters";
/** Why the mode that does not draw, of a "choose one" that is both with a commander of ours (Will of the Temur), is not run: no reader holds it. */
export const OTHER_MODE = "unit: the other mode, with a commander";
const BOTH_MODES = /you may choose both instead/i;
/** THE WORD WE CHOOSE as the permanent enters ("choose Khans or Dragons", Outpost Siege): the one whose ability exiles cards to play, the only kind read. */
const wordOf = (segs: readonly Seg[], units: readonly Unit[]): Seg | undefined => segs.find((g) => g.kind === "mode" && units.find((x) => x.clause === g.id)?.steps.some((s) => s.exile !== undefined) === true);
/** WHAT IS READ WITH ANOTHER CLAUSE, and is no clause of its own: the two modes of "choose both", in their header (`SharedUnit.both`); the choice of a word (`wordOf`), and the ability of the other word, which the permanent never has (`OTHER_WORD`). */
export function elsewhere(segs: readonly Seg[], units: readonly Unit[]): (g: Seg) => boolean {
  const word = wordOf(segs, units);
  /** The mode its header is read for alone ("choose one. If you control a commander ...": the mode that draws); the other, which a commander gives us too, has its row there (`OTHER_MODE`). */
  const takenMode = (g: Seg): boolean => { const u = units.find((x) => x.clause === g.parentId) as SharedUnit | undefined; return u?.mode !== undefined && u.modes === undefined && (segs.filter((x) => x.kind === "mode" && x.parentId === g.parentId)[u.mode] === g || BOTH_MODES.test(segs.find((x) => x.id === g.parentId)?.text ?? "")); };
  return (g) => (g.kind === "mode" && (units.find((x) => x.clause === g.parentId) as SharedUnit | undefined)?.both === true) || (g.kind === "mode" && takenMode(g)) || (word !== undefined && g !== word && (g.id === word.parentId || (g.kind === "mode" && g.parentId === word.parentId)));
}

/** Compile one card's units (an activated clause the engine can pay and limit carries its `ActivationFacts`): the ClauseDefs, and why each other unit did not become one. Rules clauses only; a keyword or reminder clause and the card-level unit (clause 0) are neither. */
export function compileClausesDetailed(dc: DeckCard): Compiled {
  const defs: ClauseDef[] = [], skipped: Skipped[] = [];
  const tags = dc.tags;
  if (tags === null || tags.units === undefined) return { defs, skipped };
  const units = engineUnits(dc), spellCost = spellCostOf(dc);
  const name = dc.card.name;
  const segs = segment(dc.card.oracleText ?? "", [...(dc.card.keywords ?? [])], dc.card.typeLine ?? "");
  const word = wordOf(segs, units), readElsewhere = elsewhere(segs, units);
  for (const seg of segs) {
    if (!SEGMENT_RULES.has(seg.kind) || readElsewhere(seg)) continue;
    const u = units.find((x) => x.clause === seg.id);
    if (u === undefined) continue;
    const text = seg.text;
    const verbs = stepsOf(u).map((s) => stepVerb(s, text, true)).filter((v): v is string => v !== null);
    const paid = activationExtra(u);
    const skip = (reason: string, cls: "unhandled" | "mana" = "unhandled"): void => {
      const all = [reasonOf(reason), ...u.read.unread, ...engineReasons(u, text, true, paid)].filter((r, i, a) => a.indexOf(r) === i);
      skipped.push({ card: name, clause: seg.id, reason: reasonOf(reason), all, class: cls, verbs });
    };
    // CR 716.4: an adventurer card has only its normal characteristics everywhere but on the stack as an Adventure, so casting the creature runs none of the Adventure half's clauses (`clause-plan.ts` reads the skip as no refusal of the creature). Omen cards share the `adventure` layout and their rule reads the same, so the skip holds for them too.
    // CEILING: the engine casts a card, never "as an Adventure" (or an Omen), so that half is never run. Measured 2026-12-19 over the 277 decks: 39 cards / 62 slots carry a skipped half (56 Adventure slots, 6 Omen slots on 4 cards); 3 cards / 5 slots ran that half before E5b-F4 and are now lost (Beanstalk Giant 3, Young Blue Dragon 1, Foulmire Knight 1); corpus: 159 adventure-layout cards, 13 of them Omen.
    if (dc.card.layout === "adventure" && (u.face ?? 0) !== 0) { skip(ADVENTURE_FACE); continue; }
    if (u.additional !== undefined) continue; // the spell's cost (`spellCost`), no clause of its own
    // E5b-F7 T13 (CR 700.2): a plain "choose one" (a trigger's header, or a modal spell's) is carried; every other modal shape stays `kind: modal`.
    // CEILING: a modal unit is READ as a whole (derive's residue is per unit, not per mode), so one unread mode refuses the card even when another mode could run (The Mightstone and Weakstone: the -5/-5 mode is `op: modify-pt`, its draw mode runs). Measured 2026-12-20 over the 277 decks: 1 card / 3 slots.
    const oneOf = runsModes(u), many = (u as SharedUnit).many === true;
    // The ability of a word chosen as the permanent enters (Outpost Siege), read where it exiles cards to play: no other ability of the card is run beside it.
    if (seg.kind !== "ability" && !(seg.kind === "modal" && (oneOf || (u as SharedUnit).mode !== undefined)) && !(seg.kind === "mode" && u.steps.some((s) => s.exile !== undefined))) { skip(`kind: ${seg.kind}`); continue; }
    const cuts = u.kind === "static" ? cutOf(dc, u, seg) : undefined;
    if (cuts !== undefined) { defs.push({ id: `${name}#${seg.id}`, card: name, clause: seg.id, kind: "static", cuts, listen: [], self: false, actor: "you", steps: [], may: false }); continue; }
    if ((u as SharedUnit).skips !== undefined) { defs.push({ id: `${name}#${seg.id}`, card: name, clause: seg.id, kind: "static", skips: "draw-step", listen: [], self: false, actor: "you", steps: [], may: false }); continue; }
    if (u.kind === "static" || u.kind === "replacement") { skip(`kind: ${u.kind}`); continue; }
    if (u.modes !== undefined && !oneOf) { skip("kind: modal"); continue; }
    if ((u.mana === true || (verbs.length > 0 && verbs.every((v) => v === "add-mana")))) { skip("mana: mana line", "mana"); continue; }
    if (!u.read.complete) { skip(u.read.unread[0] ?? "unit: unread"); continue; }
    const eng = engineReasons(u, text, true, paid)[0];
    if (eng !== undefined) { skip(eng); continue; }
    if (u.steps.length === 0 && u.modes === undefined) { skip("unit: no step"); continue; }
    // A modal unit's verbs are its modes' (one is chosen, so the others need not be on the list): each mode is judged below.
    const outside = u.modes !== undefined ? undefined : outsideOf(u.steps, verbs);
    if (outside !== undefined) { skip(outside === "create" ? "action: create (E7a)" : `action: ${outside} (not in T1)`); continue; }
    if (u.kind === "triggered" && u.trigger !== undefined && u.trigger.events.some((e) => !E5B_TRIGGER_VERBS.has(e) && !(asksOf(u) !== undefined && TURN_STEPS.has(e)))) { skip(`trigger: ${u.trigger.events.join(", ")}`); continue; }
    if (u.kind === "triggered" && u.trigger?.actor !== undefined && u.trigger.actor !== "you") { skip(`trigger: actor ${u.trigger.actor}`); continue; }
    if (u.functionsIn !== undefined && u.functionsIn.some((z) => z !== "stack" && z !== "battlefield")) { skip(`zone: functions ${u.functionsIn.join(", ")}`); continue; }
    const tr = u.kind === "triggered" ? triggerOf(dc, u) : {};
    if (tr.reason !== undefined) { skip(tr.reason); continue; }
    /** One list of steps as ClauseSteps, or the first reason it does not compile: each step is carried whole, and a search agrees with the put that follows it. */
    const compileSteps = (list: readonly Step[]): ClauseStep[] | string => {
      const out: ClauseStep[] = [];
      for (const s of list) { const r = stepOf(dc, u, s, text); if (typeof r === "string") return r; out.push(r); }
      // A search's destination is the ability's `toZone`; the put that follows it takes the default. They must agree, else the unit says two things.
      const search = list.find((s) => s.op === "search");
      const toZones = search === undefined ? [] : abilitiesOf(dc, search).map((a) => a.toZone).filter((z) => z !== undefined);
      const put = out.find((s) => s.op === "put" || s.op === "return");
      if (toZones.length > 0 && put !== undefined && put.to !== toZones[0]) return `zone: search to ${toZones[0]}, put to ${put.to}`;
      if (search !== undefined && put === undefined) return "zone: search with no put";
      // A SEARCH CARRIES WHERE ITS FOUND CARD GOES (CF1b: the put's `Step.to` is written from the printed words): a tutor to the hand says `to: hand` on the search itself, the fetch of a land `to: battlefield`.
      const searchDef = out.find((s) => s.op === "search");
      if (searchDef !== undefined && put !== undefined && searchDef.to === undefined) searchDef.to = put.to;
      return out;
    };
    const def: ClauseDef = {
      id: `${name}#${seg.id}`, card: name, clause: seg.id, kind: u.kind, listen: u.kind === "triggered" ? [...(u.trigger?.events ?? [])] : [],
      self: u.trigger?.self === true || tr.union === true, actor: u.trigger?.actor, steps: [], may: false,
    };
    if (u.face !== undefined) def.face = u.face;
    if (tr.filter !== undefined) def.filter = tr.filter;
    if (u.functionsIn !== undefined) def.functionsIn = [...u.functionsIn];
    if (u.cost !== undefined) def.cost = u.cost;
    // Only `trustedCard` and `countedCard` write a cost on a trigger: no stored triggered unit has one.
    if (u.kind === "triggered" && u.cost !== undefined) def.pay = u.cost.mana !== undefined ? { mana: u.cost.mana } : u.cost.sacrifice !== undefined ? { sacrifice: u.cost.sacrifice[0]!.subject as SubjectFilter } : { discard: 1 };
    if ((u as SharedUnit).gained !== undefined) def.pay = { gained: (u as SharedUnit).gained! };
    const asks = asksOf(u);
    if (asks !== undefined && Object.keys(asks).length > 0) def.asks = asks;
    // Before the modes are judged: a mode of an activation is run like any other (`unrunnable`).
    if (u.kind === "activated") def.activation = activationOf(u, typeof paid === "string" ? undefined : paid);
    if ((u as SharedUnit).beside?.includes(CAST_AGAIN) === true) def.rebound = true;
    if ((u as SharedUnit).beside !== undefined) def.leftOut = (u as SharedUnit).beside!.filter((v) => v !== CAST_AGAIN).map((v) => ({ clause: seg.id, reason: `unit: ${v}` }));
    if ((u as SharedUnit).mode !== undefined && BOTH_MODES.test(seg.text)) def.leftOut = segs.filter((g) => g.kind === "mode" && g.parentId === seg.id).flatMap((g, k) => (k === (u as SharedUnit).mode ? [] : [{ clause: g.id, reason: OTHER_MODE }]));
    if (seg === word) def.leftOut = segs.filter((g) => g !== word && g.kind === "mode" && g.parentId === word.parentId).map((g) => ({ clause: g.id, reason: OTHER_WORD }));
    if (u.modes === undefined) {
      const r = compileSteps(u.steps);
      if (typeof r === "string") { skip(r); continue; }
      def.steps = r; def.may = r.some((x) => x.may === true);
    } else {
      // E5b-F7 T13 (CR 700.2; CR 700.2a; CR 700.2b): the modes that compile, and of those the ones the engine can run whole; the policy takes one (`chooseMode`). A mode that does not compile or run is never chosen.
      const modes: ClauseStep[][] = [], candidate: boolean[] = [], left: NonNullable<ClauseDef["leftOut"]> = [];
      const printed = many ? segs.filter((g) => g.kind === "mode" && g.parentId === seg.id).map((g) => g.id) : [];
      const from: number[] = [];
      let why: string | undefined;
      for (const [i, m] of u.modes.modes.entries()) {
        const mv = m.map((x) => stepVerb(x, text, true)).filter((v): v is string => v !== null);
        const out = outsideOf(m, mv);
        const r: ClauseStep[] | string = out !== undefined ? (out === "create" ? "action: create (E7a)" : `action: ${out} (not in T1)`) : m.length === 0 ? "unit: no step" : compileSteps(m);
        if (many) {
          // A creature token whose words the engine does not know whole (`kindOf`, tokens.ts) has no kind.
          const born = m.some((x) => x.op === "create" && (x as { token?: string }).token === undefined && abilitiesOf(dc, x).some((a) => (a.emits ?? []).some((e) => [e.subject?.type ?? []].flat().includes("creature"))));
          const no = born ? CREATURE_MODE : typeof r === "string" ? r : unrunnable({ ...def, steps: r }) ?? (r.every((x) => MANY_OPS.has(x.op) && x.may !== true && x.amount !== undefined && "fixed" in x.amount) ? undefined : "mode: not one that is taken with others");
          if (no === undefined) { modes.push(r as ClauseStep[]); from.push(printed[i] ?? seg.id); } else { why ??= no; left.push({ clause: printed[i] ?? seg.id, reason: no }); }
          continue;
        }
        if (typeof r === "string") { why ??= r; continue; }
        const probe = unrunnable({ ...def, steps: r });
        const drawback = r.find((x) => !MODE_OPS.has(x.op));
        if (probe !== undefined) why ??= probe; else if (drawback !== undefined) why ??= `mode: ${drawback.op} costs us`;
        modes.push(r); candidate.push(probe === undefined && drawback === undefined);
      }
      if (many && modes.length > 0) {
        if (left.length > 0) def.leftOut = left;
        const makes = (i: number): boolean => modes[i]!.some((x) => x.token !== undefined && !isArtifactKind(x.token)), all = modes.map((_, i) => i), born = all.filter(makes), rest = all.filter((i) => !makes(i));
        const whole = manyOf(def, modes, [...rest, ...born]);
        if (born.length > 0 && rest.length > 0) whole.creature = { clause: from[born[0]!]!, without: manyOf(def, modes, rest) };
        defs.push(whole);
        continue;
      }
      const chosen = chooseMode(modes, candidate);
      if (chosen < 0) { skip(`kind: modal (no mode can be run: ${why ?? "no mode"})`); continue; }
      def.steps = modes[chosen]!; def.may = def.steps.some((x) => x.may === true);
      def.modes = { choose: 1, modes, chosen };
    }
    // CEILING: asked of an activated search only: a spell's or a trigger's search with such a list still finds a card with either subtype. The list itself is derive's to fix. Measured 2026-12-21 over the 32,606 tagged cards: 1 activated clause that would run is refused by it (Radioactive Spider), and the five Panoramas, the only others that list several, are not.
    if (def.activation !== undefined) { const find = def.steps.find((x) => x.op === "search"), f = find?.each === undefined ? find?.object : undefined; if (f !== undefined && f !== "self" && Array.isArray(f.subtype) && f.subtype.length > 1 && !subtypesOffered(f.subtype, text)) { skip("filter: subtypes named together"); continue; } }
    // A LOOT THAT COSTS CARDS (Bazaar of Baghdad: draw two, discard three) is no draw, and the pilot has no measure of when it is worth it.
    // CEILING: refused, so the card is not used at all, where a player with cards to spare would. Measured 2026-12-22 over the 32,606 tagged cards: 3 abilities, two of them on cards that would run (Bazaar of Baghdad, Magus of the Bazaar), in none of the 277 decks.
    if (def.activation !== undefined) { const n = def.steps.every((x) => (x.op !== "draw" && x.op !== "discard") || countable(x.amount)) ? tell(def.steps) : undefined; if (n !== undefined && n.discards > n.draws && !def.steps.some(throwsHand)) { skip("step: discards more than it draws"); continue; } }
    if (def.activation !== undefined) def.activation.landsPut = landsPutBy(def.steps);
    if ((u as SharedUnit).both === true) def.both = true;
    if ((u as SharedUnit).exiled === true) def.exiled = true;
    if ((u as SharedUnit).x !== undefined) { def.x = (u as SharedUnit).x!; def.counted = true; }
    if (u.steps.some((x) => x.amount !== undefined && "count" in x.amount && x.amount.count === "opponent-top")) def.assumes = ASSUMES_TOP;
    if ((u as SharedUnit).needs !== undefined) def.needs = (u as SharedUnit).needs!;
    const brings = def.steps.find((x) => x.op === "draw" && x.on?.if.kind === "shown" && x.on.not !== true)?.on!.if;
    for (const x of def.steps) {
      if (x.back !== undefined && brings?.kind === "shown") x.back = { ...x.back, first: brings.of };
      if (x.on !== undefined) { def.counted = true; if (x.op === "draw") { def.moves = true; if (x.on.if.kind === "did" && def.steps.some(givesCards)) def.least = true; } }
      if (x.back !== undefined && x.target === true) def.aims = true;
      if (x.look?.split !== undefined) def.assumes = ASSUMES_PILES;
      if (x.amount === undefined || !("count" in x.amount)) continue;
      def.counted = true;
      if (x.op === "draw" && x.amount.count !== "opponents") def.moves = true;
      if ((x.op === "draw" || x.op === "search") && (ofBoard(x.amount.count) || WAITS.has(x.amount.count) || def.steps.some(givesCards)) && !def.steps.some(throwsHand)) def.least = true;
      if (typeof x.amount.count === "string" && COUNTS[x.amount.count] === "assumed") def.assumes = ASSUMES_HANDS;
      if (throwsHand(x)) { def.wheel = true; if ((u as SharedUnit).each === true) def.each = true; }
    }
    defs.push(def);
  }
  // A skipped draw step with no card in its place is a drawback the pilot has no measure of.
  const skipAt = defs.findIndex((d) => d.skips !== undefined);
  if (skipAt >= 0 && !defs.some((d) => d.listen.includes("upkeep") && !d.self && d.pay === undefined && (tell(d.steps).draws + tell(d.steps).takes) > 0)) {
    const [d] = defs.splice(skipAt, 1);
    skipped.push({ card: name, clause: d!.clause, reason: "kind: static", all: ["kind: static"], class: "unhandled", verbs: [] });
    skipped.sort((a, b) => a.clause - b.clause);
  }
  // AN ADDITIONAL OR ALTERNATIVE COST IS A SIBLING CLAUSE ("As an additional cost to cast this spell, discard a card." is clause 1, the effect clause 2): the unit that prints the cost cannot compile (`later: additional-cost`), and the
  // effect clause on its own is a FREE spell, not what the card does. Every other clause of such a card is refused too.
  // A cost the form holds is carried (`Compiled.cost`), so only one that is not read comes here.
  // CEILING: refuse the whole card rather than carry the cost. Measured 42 clauses refused over the 31,295 derived cards (2026-12-17).
  const COST = /^later: (?:additional|alternative)-cost$/;
  const costly = units.some((u) => u.read.unread.some((r) => COST.test(r)));
  if (costly && defs.length > 0) {
    for (const d of defs) skipped.push({ card: name, clause: d.clause, reason: "later: additional-cost (sibling clause)", all: ["later: additional-cost (sibling clause)"], class: "unhandled", verbs: d.steps.map((x) => x.op) });
    skipped.sort((a, b) => a.clause - b.clause);
    defs.length = 0;
  }
  const paid = spellCost?.extra === undefined ? undefined : units.find((u) => u.clause === spellCost.clause)!.additional;
  if (paid !== undefined) for (const d of defs) if (d.kind === "spell") d.cost = paid;
  // AN "INSTEAD" SIBLING REPLACES THE BASE CLAUSE ("Draw two cards. If you control a Mountain, draw three cards instead."): the sibling unit reads `link: instead` and does not compile, and the base clause alone would play the non-instead branch every time. The whole card is refused, as for a cost.
  // CEILING: refuse the whole card rather than carry the replacement (the form has no `otherwise` link on a clause yet, CF2). Measured 2026-12-17: 4 cards of the 277 decks change class (Far Wanderings kept -> lost; The Eighth Doctor, Aang's Journey, Cleric Class gained -> neither); 32 corpus cards hold a compiled def next to an instead sibling.
  // Each activated ability is a whole of its own (CR 602.1), so what one says "instead" of is in it; and a win on an empty library, or a search for more, replaces no clause here.
  // A static line that makes our spells cheaper is an ability of its own, which a replacement beside it says nothing of (The Water Crystal; CR 614.1a): it stays, and the replacement is judged as any other half of the card.
  const instead = units.some((u) => u.kind !== "activated" && u.read.unread.includes("link: instead") && !NO_INSTEAD.test(segs.find((g) => g.id === u.clause)?.text ?? ""));
  const beside = defs.filter((d) => d.cuts === undefined);
  if (instead && beside.length > 0) {
    for (const d of beside) skipped.push({ card: name, clause: d.clause, reason: "link: instead (sibling clause)", all: ["link: instead (sibling clause)"], class: "unhandled", verbs: d.steps.map((x) => x.op) });
    skipped.sort((a, b) => a.clause - b.clause);
    defs.splice(0, defs.length, ...defs.filter((d) => d.cuts !== undefined));
  }
  return { defs, skipped, ...(spellCost === undefined ? {} : { cost: spellCost }) };
}

/** The counts of no board a spell that draws by them waits for too. */
const WAITS: ReadonlySet<unknown> = new Set(["colors-spent", "graveyard-creatures"]);
/** An "instead" that takes nothing from the clause beside it: a win for a draw from an empty library, or a search for more of the same lands (Far Wanderings, Nissa's Pilgrimage), which is not made (`harmless.ts`). */
const NO_INSTEAD = /^(?:if you would draw a card while your library has no cards in it, you win the game instead|(?:threshold — )?if there are seven or more cards in your graveyard, instead search your library for up to three basic land cards, put them onto the battlefield tapped, then shuffle|(?:spell mastery — )?if there are two or more instant and\/or sorcery cards in your graveyard, search your library for up to three basic Forest cards instead of two)\.$/i;
/** The card's ClauseDefs, in clause order. */
export const compileClauses = (dc: DeckCard): ClauseDef[] => compileClausesDetailed(dc).defs;
