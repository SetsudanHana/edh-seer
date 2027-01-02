/** THE FORK (spec section 4 row E1, #1997): a copy of `simulate` (`goldfish.ts`) restricted to the options-on path -- `castPlainSpells`, `xAsOne` and `discardToSeven` folded in as true -- with the frozen-only
 *  branches deleted (combat and `combatTo`, `pooled`, the colour-blind proxies and burst). `sim/entry.ts` runs this; the frozen `simulate` stays in `goldfish.ts` for the frozen report.
 *  E1 changed no behaviour. E1b (#1999) gives every game its own streams, `rng(mix(seed, game, id))`: the game stream (shuffles, mulligans), the policy stream (the fetch's pick, and every tie-break among candidates whose keys tie: the cheapest accelerant, fixer, draw or tutor of equal mana value, the tutor's target, the land drop, `choosePlain`'s last key) and the reserved opponent stream. `streams: "run"` is the old one-stream scheme (one stream, ties by hand order), kept byte for byte so `packages/instruments/src/sim-redraw-compare.ts` and `sim-engine-move.ts` can use it as the reference; `sim-engine-port.ts` pins it (the fork digest, with `pay: "ledger"`).
 *  The falsifier hooks `forceName`, `unreadAsPrinted` and `observe` stay.
 *
 *  OPEN ITEM FOR THE OWNER (E2, mana keepers): a permanent that stops mana emptying (`manaRetention`: Omnath, Locus of the Void, Leyline Tyrant, Ashling, Kruphix, ...) keeps FLOATING sources on the hold board and the end-of-turn board (`keepFloat`), but the mana a main-phase payment LEAVES in the pool (a multi-unit tap partly spent, a ritual's leftover) is not carried to the opponents' turn,
 *  and a main-phase step is not extended across phases. It affects the hold-up-2 arm of the 6 decks that name a keeper (exact-name search of the 277 decklists: calibration amarant-one-punch-is-all-i-need and otterly-awesome-spellslinger (Ashling, Flame Dancer), magda-mother-of-dragons (Leyline Tyrant); precons TemurRoar_TDC and ReignOfDragons_FDC (Leyline Tyrant), MultiverseReforged_FRC (Omnath, Locus of the Void))
 *  on turns where a multi-unit source is partly spent, AND the held-mana-up cell in BOTH arms: its phase-1 payCheck cannot split a kept source the turn partly spent. A keeper cast in the same plain-spell set as the spell it would help is not counted either (`perms` is read when the check is asked). TWO "becomes X" keepers together: the colours are OR-ed (the most permissive policy; the rules let the affected player choose ONE of several replacement effects, and no deck holds two). Not fixed here; no decision recorded. */
import type { CardTags, ManaLine } from "@edh-seer/tagger";
import type { ExilePlay, HeaderIf, LibraryTake } from "@edh-seer/tagger/schema";
import type { DeckCard } from "../../types.js";
import { castableManaCost, instantManaCost } from "../../split-cost.js";
import { COLORS } from "../../mana-audit.js";
import { boardCount, permCounts, permOf, type BoardGate, type Perm } from "../../gate.js";
import type { LandCondition } from "../../land-conditions.js";
import { DEFAULT_POD_SIZE, opponents } from "../../format.js";
import { countsAsLand } from "../../typeline.js";
import { cardLines } from "../../mana-lines.js";
import { payPips, turnPayable, variantsOf, type PaySource, type PayStep } from "../pay-ledger.js";
import { poolPayable, type Plan, type PoolStep } from "../pay-pool.js";
import { sepPayable } from "../pay-sep.js";
import { stableBoard } from "../pay-pool-fast.js";
import type { SharedGames } from "./shared-games.js";
import { replayPlan } from "../pay-replay.js";
import { orderedPayable } from "../plain-choice.js";
import { ALL, roofOver, type Many } from "./plain-choice-many.js";
import { STOP, apart, budget, orStopped, searchLimits, searchLog, spend, unspent, upTo } from "./search-limits.js";
import {
  colourMaskOf, frontTypeLine, keepsHand,
  manaOutput, opponentHandSize, parseCost, payable, pickLand, playableLines, produced, rng, seenKind,
  type Cost, type ManaOutput, type SeenKind, type TapBonus,
} from "../../goldfish.js";
import { boardMemoCheck, heldUpCheck, HELD_PAYS_FROM_RESERVE, isUnreadCard, RITUAL_NOT_PAYABLE_ALONE, tapBonusMana, unreadVanilla } from "./legacy-support.js";
import { BLESSED_AT, NOTES, START_LIFE, ascends, asksBoard, byThePrint, notesOf, tenWithAscend, type Seen } from "./conditions.js";
import { newGame, resetGame, type Game, type Permanent } from "./state.js";
import { fire, kindsOf, matchesKinds, mostOverSet, readCastTriggers, type CastTrigDef, type LiveTrig } from "./cast-trigger.js";
import { accAdd, accCount, contributes, countKey, factsOf, raises, readScaling, unitsOn, type PermFacts, type ScaleDef } from "./scaling.js";
import { compileDefs, entersTappedBy, landfallTriggerOf, type AddManaEffect, type DrawFx, type FixerDef, type ManaAbility } from "./compile.js";
import { activateFetch, playLand, type LandRules } from "./land.js";
import { commitWays, committedHeadroom, committedUnits, tapsAfter, type StepTaps, committedPayable, committedPayableCounted, committedProbe, headroomSure, lastStepAfter, lastStepPayable, replayStamped, stampStep, tapStep, type HeldStep, type HoldCosts, type HoldSpec } from "./commit.js";
import { bothOf, canPayNow, pipsCheck, unitsMax } from "./pay.js";
import { landCost, spellCostOf, type ExtraCost, type SpellCost } from "./extra-cost.js";
import { castAtInstantSpeed, fetchedCards, makeChoicePolicy, makeLandPolicy, markDeck, onlyLand, PLAIN_FX, slotFxOf, tradeTies, type CardMarks, type HeldKind, type LandPolicyEnv, type SlotFx, type TakeAsk } from "./policy.js";
import { EV_STEP_BEGIN, playRound, Step, STEP_COUNT, type TurnHooks } from "./turn.js";
import { loseLife, payLife, resetSbaStats, SBA_TOUGHNESS, sbaStats } from "./sba.js";
import { SBA_BOARD, SBA_LIBRARY, SBA_LIFE, FX_CAST_MANA, FX_CLAUSE, FX_CLAUSE_PAID, FX_LANDFALL, FX_NONE, OBJ_ABILITY, OBJ_SPELL, OBJ_TRIGGER, newStack, priority, putOnStack, queueTrigger, resetStack, resolveTop, type StackHooks, type StackSink } from "./stack.js";
import { defMakesMana, joinUnhandled } from "./unhandled.js";
import { CREATURE_IDLE, type ClauseDef, type ClauseStep } from "./clauses.js";
import { counterCostOf } from "./unit-gaps.js";
import { AS_PRINTED, moreUsed, onlyGrows, tokenUses, used, usesOf, type Sizes } from "./token-uses.js";
import { planCard, WHOLE_CARD, type ClausePlan } from "./clause-plan.js";
import { deathsOf, type Deaths } from "./half-card.js";
import { cyclerOf, type Cycler } from "./cycling.js";
import { MANA_KINDS, TOKEN_ABILITY, TOKEN_IDLE, TOKEN_KEPT, TOKEN_TEXT, diesAsMade, isArtifactKind, kindsMade, payableExactly, tokenCardOf, tokenFacts, type ExactSource, type TokenKind, type TokenRow } from "./tokens.js";
import { ownText, type Lowered } from "./own-text.js";
import { askedOf, condOf, cardFacts, countsBy, creatureTypesIn, creatureTypesOf, creatureWhile, growsItself, hearing, printedMost, raisesOthers, standing, worthOf, xInCost, type Asked } from "./more-triggers.js";
import { cutCheck, describes, lessBy, type CostCut } from "./cost-reducer.js";
import { readDeck } from "./deck-type.js";
import { hears, createDispatcher, factsOfCard, type Dispatcher, type Sub } from "./dispatch.js";
import { SPELL_EXILED } from "./harmless.js";
import { LEAST, countCheck, givesCards, leastOf, leavesFree, numberOf, ofBoard, pileOf, tell, type BoardNumber, type Facts, type Told, type TypeCount } from "./counts.js";
import { asItIsCast, profitsFromDraws, type Punisher } from "./wheels.js";
import { landOnly, PROLIFERATE_KINDS, landsPutBy, runClause, type ExecEnv } from "./clause-exec.js";
import { type ActionEventKind, EVENT_OF_VERB, EV_BEGIN_COMBAT, EV_CAST, EV_CREATE_TOKEN, EV_COUNTER_ADDED, EV_DIES, EV_DISCARD, EV_DRAW, EV_DRAW_STEP, EV_END_STEP, EV_FIRST_MAIN, EV_SECOND_MAIN, TURN_STEPS, EV_ENTERS, EV_GAIN_LIFE, EV_LEAVES, EV_LOSE_LIFE, EV_SACRIFICE, EV_SCRY, EV_SHUFFLE, EV_SURVEIL, EV_UPKEEP } from "./events.js";
import { objectSatisfies, type ObjectFacts } from "./object.js";
import type { SubjectFilter } from "@edh-seer/tagger";
import type { LegacyBaseOptions, LegacyResult } from "./legacy-types.js";
export { readCastTriggers } from "./cast-trigger.js";
export { readScaling } from "./scaling.js";
export type { LegacyTurnView, LegacyResult } from "./legacy-types.js";

/** What `infoOf` keeps on a cost: its pips as the checker reads them, its small id, and the table of the run that gave the id (`of`). */
const COST_INFO = Symbol("cost.info");
interface CostInfo { id: number; pips: readonly (number | "any")[]; /** Generic mana alone. */ any: boolean; of: Map<string, number> }
type TaggedCost = Cost & { [COST_INFO]?: CostInfo };
/** What the turn's loops ask of a card, kept ON its slot (SPEED, #1993: a read of the slot where a Map was asked millions of times a run): its permanent and its mana ability, as compiled; its record (`slotFx`); is it an instant the arm holds up (`heldInstants`)? The slots are the run's own, made with it, so what is kept is never another run's. */
const SLOT_READ = Symbol("slot.read");
interface SlotRead { perm: Perm | null; mana: ManaAbility; fx: SlotFx<DeckSlot>; /** The life its own effect takes (`CardLoss`); undefined for almost every card. */ loss: CardLoss | undefined; inst: boolean; /** What its clauses draw after the first main phase (`laterDraws`); undefined for almost every card. */ later: { def: ClauseDef; n: number }[] | undefined; /** The counting slot of its name among the priced cards (`countIdx`); -1: none. */ cell: number; /** The mana the look at what the turn left (`lateCard`) asks for it; `NEVER` for a card it never asks: a land, one with no cost, a commander, one a step of its own casts. */ late: number; /** How the pilot cycles it (`cyclers`); undefined for almost every card. */ cycler: Cycler | undefined; /** The last game in which it reached the hand (`isNew`); -1: none. */ seen: number }
/** THE LIFE A CARD'S OWN EFFECT TAKES: once, as it resolves or enters, and on each turn of ours it is out. A number where it is fixed; the clauses where it is counted, asked as they stand (`lossNow`). */
interface CardLoss { once: number; each: number; onceOf: readonly ClauseDef[]; eachOf: readonly ClauseDef[] }
/** The turns of a loss that comes back that are weighed before its card is cast (#1993, decided 2027-01-02). */
const LOSS_TURNS = 3;
/** A card's own words for a lower price (`costsLess`). */
const OWN_DISCOUNT = /\bthis spell costs [^.\n]*\bless\b|\b(?:affinity for|convoke|delve|improvise|undaunted|evoke|suspend|foretell|miracle)\b|\brather than pay this spell's mana cost\b|\bcast this spell without paying\b/i;
/** More mana than any card costs (`SlotRead.late`). */
const NEVER = 1 << 29;
/** No sources, never written to. */
const NO_SOURCES: PaySource[] = [];
/** Lists of nothing, never written to. */
const NO_CARDS: ReadonlySet<DeckSlot> = new Set();
const NO_SLOTS: DeckSlot[] = [], NO_PLACES: number[] = [];
const readOf = (s: DeckSlot): SlotRead => (s as DeckSlot & { [SLOT_READ]: SlotRead })[SLOT_READ];
/** What the run keeps ON a board array (#2004), under symbols: its content's number and the epoch of the table that gave it, and its hold boards. A board is never changed once built. */
const BOARD_ID = Symbol("board.id"), BOARD_EPOCH = Symbol("board.epoch"), BOARD_HOLD = Symbol("board.hold"), BOARD_FLOAT = Symbol("board.float");
type Tagged = readonly PaySource[] & { [BOARD_ID]?: number; [BOARD_EPOCH]?: number; [BOARD_HOLD]?: { perms: number; noTemps?: readonly PaySource[]; whole?: readonly PaySource[] }; /** Set where the board is built: does it hold a source whose mana floats (`isFloating`)? */ [BOARD_FLOAT]?: boolean };
/** TEST HOOK (#2004 round 2): when `on`, what the fork keeps beside a board is recomputed at every use and a difference throws: the board the one-pass builder makes against the reference builder's (`untappedSources` with its meta, as it was), and a board's floating flag against `isFloating` asked of every source. `checked` counts the comparisons. Off in every product call. */
/** TESTS (#1993): with `on`, every cast is asked for its additional cost: a card that has one must have been paid for since the last cast, once and in full, and a card that has none must not have been; every activation the same. No card is cast that left the hand earlier in the plain step. `casts`: casts of a card with such a cost, `acts`: activations with one. `rocks`: mana rocks given up for a card, whose cost is themselves. `paid`: payments made. `trig`: payments a resolving trigger asked for and got, each asked for the mana step or the card it took, and for the turn's plan after it. `most`: the most activations of one turn. `seen`: called with each payment once its cast or activation has asked for it (`clause`: the activated clause's id). */
export interface ExtraPayment { trial: number; turn: number; card: string; clause: string | null; discarded: string[]; sacrificed: string[]; life: number; /** Our life after it, and the nonland cards then in hand. */ left: number; hand: number }
export const extraCheck = { on: false, counters: 0, casts: 0, acts: 0, rocks: 0, paid: 0, trig: 0, most: 0, seen: null as null | ((p: ExtraPayment) => void) };
/** TESTS: the payments answered by the count alone (`headroomSure`), each asked in full beside it while a check is on. */
export const settleCheck = { sure: 0 };
/** TEST HOOK (#1993, `tokens.ts`): with `on`, every spending of Treasures is asked for again with one less by code of its own, `payableExactly`: after the taps the turn has made (`checked`; one less that pays throws; `skipped`: not read), and with the whole turn tapped anew (`whole`, `unread`; `retap`: one less would have done). As each main phase ends: `spent` Treasures sacrificed for mana, `idle` of them whose mana no payment took; of the turns with one left, `looked` were asked by the same code and `unseen` not, `waiting` leave a card the Treasures would cast (`waits` names them), `leaned` count on one for the mana saved for ramp.
 *  AND EVERY ROW OF TOKENS, each time one is made or leaves and at each step event (`rows`): no number below one, as many there as were made less those that left (`made`, `left`, of the game in progress, counted from the events), none in a zone of cards, and the counts of permanents hold just them. `declined`: the effects that made none, for too many had been made (`TOKEN_RUN`), counted with `on` or without; `most`: the most one priority made and the most that stood. */
export const tokenCheck = { on: false, rows: 0, made: 0, left: 0, declined: 0, most: { run: 0, board: 0 }, spent: 0, checked: 0, skipped: 0, whole: 0, unread: 0, retap: 0, turns: 0, idle: 0, looked: 0, unseen: 0, waiting: 0, leaned: 0, /** Clues, Foods and Bloods cracked, in the main phase and at the end step before our turn; those whose payment was asked of `payableExactly`; and the spells of X tokens cast. */ cracks: 0, late: 0, paid: 0, xSpells: 0, waits: null as null | ((w: { trial: number; turn: number; cards: string[]; treasures: number }) => void) };
/** What `castSoon` asks of the turn to come: the mana, one board a land that could be played then (`drops`, in step; none where no single land makes the board), and the rituals. */
interface NextTurn { boards: readonly (readonly PaySource[])[]; drops: readonly DeckSlot[]; rits: readonly DeckSlot[] }
/** One card cycled (`cycleCheck.seen`), as the pilot chose it: the lands of the hand, its other cards (itself among them), the lands on the battlefield, and the cards of the library. */
export interface Cycled { trial: number; turn: number; /** The turn's land drop is not made. */ drop: boolean; /** Before the turn's land drop and its spells. */ early: boolean; late: boolean; card: string; lands: string[]; spells: string[]; board: string[]; library: number }
/** TEST HOOK (#1993, `cycling.ts`): with `on`, every card cycled is followed: its cost is paid by one step of the ledger with mana that is there and not kept for an answer (`paid`: asked of `payableExactly` too), it leaves the hand for the graveyard once, and one card is drawn for it. As each main phase ends no land is left that should have been cycled (`left`: the ends asked). */
export const cycleCheck = { on: false, paid: 0, left: 0, seen: null as null | ((c: Cycled) => void) };
/** TEST HOOK (`countCheck`): how often the hand held something the turn's steps had left (`lateCard`, as `spendLeft` asks it), and how often making them again played nothing. */
export const lateLooks = { asked: 0, idle: 0 };
export const boardCheck = { on: false, checked: 0, /** Turns read as ending with no held card (#2004 round 4), each one counted whole and found to count zero. */ quiet: 0 };
/** Are two boards the same sources (what `contentOf` writes: key, amount, colours and tap bonuses, in order)? A hypothetical board that is the same as one already built is replaced by it (#2004 round 3), so every check of it is a check of the one board. */
function sameBoard(a: readonly PaySource[], b: readonly PaySource[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i]!, y = b[i]!;
    if (x === y) continue;
    if (x.key !== y.key || x.mana !== y.mana || x.colors !== y.colors) return false;
    const p = x.bonus, q = y.bonus;
    const n = p === undefined ? 0 : p.length;
    if (n !== (q === undefined ? 0 : q.length)) return false;
    for (let k = 0; k < n; k++) if (p![k]!.colors !== q![k]!.colors || !p![k]!.ifColourless !== !q![k]!.ifColourless) return false;
  }
  return true;
}
// The keys of the board's sources by index (`l3`, `r0`, `d2`): the same strings, made once.
const keyTable = (prefix: string): ((i: number) => string) => { const t: string[] = []; return (i) => { let k = t[i]; if (k === undefined) { k = `${prefix}${i}`; t[i] = k; } return k; }; };
const landKey = keyTable("l"), rockKey = keyTable("r"), dorkKey = keyTable("d");
// What `boardFor` reads of a type line (the basic land types it names, as bits, and whether it says "basic"), once per line.
const LAND_TYPES = ["plains", "island", "swamp", "mountain", "forest"] as const;
const lineReads = new Map<string, number>();
const readLine = (typeLine: string): number => {
  let v = lineReads.get(typeLine);
  if (v === undefined) {
    const line = typeLine.toLowerCase();
    v = line.includes("basic") ? 32 : 0;
    LAND_TYPES.forEach((t, i) => { if (line.includes(t)) v! |= 1 << i; });
    if (lineReads.size > 4096) lineReads.clear();
    lineReads.set(typeLine, v);
  }
  return v;
};
const boardContents = new WeakMap<readonly PaySource[], string>();
function contentOf(board: readonly PaySource[]): string {
  let s = boardContents.get(board);
  if (s === undefined) { s = board.map((x) => `${x.key}:${x.mana}:${x.colors}:${(x.bonus ?? []).map((b) => `${b.colors}${b.ifColourless ? "c" : ""}`).join("+")}`).join(","); boardContents.set(board, s); }
  return s;
}
interface SourceMeta { key: string; triggered?: boolean; bonusFor?: number; ifColourless?: boolean }
/** No cast trigger resolves outside a main phase: the phase sets the resolution (`castMana`) as it opens and this is put back as it ends. */
const NO_POOL = (_n: number): void => {};
type PayAt = 0 | 1 | 2 | 3 | 4 | 5;
const PAY_NEVER = 0, PAY_EARLY = 1, PAY_FREE = 2, PAY_PLAIN = 3, PAY_COSTED = 4, PAY_AFTER = 5;
const NO_FN = (): void => {};
const NO_FN1 = (_a: boolean): void => {};
const NO_LEAVE = (_p: unknown): void => {};
/** Every `k` of `xs`, in their order. */
const ofSize = <T,>(xs: readonly T[], k: number): T[][] => (k === 0 ? [[]] : xs.flatMap((x, i) => ofSize(xs.slice(i + 1), k - 1).map((rest) => [x, ...rest])));
const ZERO = (): number => 0;
const NO_CAST_MANA = (d: { name: string }): void => { throw new Error(`legacy: the cast trigger of ${d.name} resolved outside a main phase`); };
/** SPEED (E5b T7): THE PLAN OF A CARD, KEPT PER CARD OBJECT. `planCard` reads only the card (its tags, its printed card), `commander`, the land template and the half-card facts, and the engine reads a plan without writing to it, so the pair's second arm (and any later run on the same deck objects) takes the plan the first made.
 *  A card whose `tags` or `card` object was replaced since is planned anew. Weak: the plans go with the deck. The plan's objects key per-slot state (`searchPools`), so one object at two slots of a deck takes the memo at the first only (`plan`, below). */
const planMemo = new WeakMap<DeckCard, { tags: DeckCard["tags"]; card: DeckCard["card"]; plans: Map<string, ClausePlan> }>();
function planKept(dc: DeckCard, commander: boolean, landTemplate: string | undefined, deaths: Deaths): ClausePlan {
  let m = planMemo.get(dc);
  if (m === undefined || m.tags !== dc.tags || m.card !== dc.card) { m = { tags: dc.tags, card: dc.card, plans: new Map() }; planMemo.set(dc, m); }
  const key = `${commander ? 1 : 0}${deaths.any ? 1 : 0}${deaths.creature ? 1 : 0}${landTemplate === undefined ? "-" : `+${landTemplate}`}`;
  let pl = m.plans.get(key);
  if (pl === undefined) { pl = planCard(dc, commander, landTemplate, deaths); m.plans.set(key, pl); }
  return pl;
}
/** The marks a library card with run clauses carries (E5b T4): it draws, or finds a card for the hand, through its clauses, so the policy casts it as it casts a draw or tutor spell; the marks hold nothing to draw or find. */
const MARK_DRAW: DrawFx = { once: 0, upkeep: 0, endStep: 0, act: undefined, engine: false, enters: false };
const MARK_TUTOR: ReadonlySet<never> = new Set<never>();

interface DeckSlot {
  name: string;
  manaValue: number;
  typeLine: string;
  isLand: boolean;
  /** The card's own cost, parsed once. `null` for a land or an X cost. */
  cost: Cost | null;
  /** Costs are deduped per trial-turn on this key -- 270 distinct across all 71 decks. */
  costKey: string;
}

/** The `cond` of a land entry: it is read by nothing (see `OnBoardLand`), so every entry shares one. */
const NO_COND: LandCondition = { template: "none", subtypes: [], bounces: false };

/** A land a fetch SPELL put onto the battlefield: a land, and nothing the model knows more of (`lands` types it nothing either). */
// CEILING: not basic (a fetch may bring a basic; a gate that asks for a basic land under-claims it).
const FETCHED_LAND: Perm = { name: "", types: new Set(["land"]), subtypes: new Set(), land: true, manaValue: 0, basic: false, power: null };

/** Lands on the battlefield, as a conditional land reads them at the moment it would enter. */
// `basic`: the FRONT face's supertype, read once when the land enters -- the colour credit asks it every turn of every trial (#1213: per-turn
// it cost the two whole-simulation tests ~20%).
interface OnBoardLand { name: string; /** What `boardFor` reads of the type line (`readLine`), read once as the land is made. */ line: number; /** Read by nothing: the frozen `produced`'s row type asks for it. The compiled replacement (`compile.ts`) is what decides how a land enters. */ cond: LandCondition; enteredTurn: number; enteredTapped: boolean; typeLine: string; basic: boolean; output: ManaOutput; everyLandType: boolean; colors: number; baseColors?: number; colourGate?: BoardGate; fixer?: FixerDef; /** L2: the literal reading of a scaling tap (`scaling.ts`); absent for every other land. */ scale?: ScaleRead }

/** The board entries a permanent can carry (the row types the ledger reads): the turn each landed, the last turn it pays (a walker's minus ability runs out), what it taps for, and in which colours; a source with a board-count gate carries its
 *  output and is priced again every turn (`out`), the colours it has before the gate in `baseColors`. */
type Mana = { name?: string; floats?: true; turn: number; until?: number; mana: number; colors: number; out?: ManaOutput; baseColors?: number; colourGate?: BoardGate; paid?: number; readyFrom?: number; /** L2: the literal reading of a scaling tap. */ scale?: ScaleRead };
/** A scaling tap read literally (L2): its definition, and the units the old model gave it (`max(floor, 1)`), for the trace. */
export interface ScaleRead { def: ScaleDef; old: number }
/** A per-source bonus; landfall mana (per EVENT, not per turn); a static colour fixer on the battlefield, nonland (a land fixer rides on its `OnBoardLand`). */
type Bonus = { turn: number; need: TapBonus; colors: number };
/** `turn`: the turn the source entered; `at`: how many lands were on the battlefield then (the lands that enter after it are the ones at an index of `at` or more, CR 603.2: a trigger triggers on events after it is on the battlefield). */
type Landfall = { turn: number; at: number; mana: number; colors: number };
type Static = { turn: number; fixer: FixerDef };

/** A PERMANENT AS LEGACY KEEPS IT (E3, spec 2.2): the generic one (`card`, `tapped`, `enteredTurn`) and the entries it brought to the board arrays. `enter` is the one place an entry is pushed to a view, so each entry belongs to exactly
 *  one permanent and every view lists its entries in the order the permanents entered. A field is `undefined` when the permanent made no such entry (the shape is fixed, so the reads stay monomorphic). */
export interface Bf extends Permanent<DeckSlot> {
  land: OnBoardLand | undefined;
  perm: Perm | undefined;
  stat: Static | undefined;
  landfall: Landfall | undefined;
  bonus: Bonus | undefined;
  rock: Mana | undefined;
  dork: Mana | undefined;
  /** L1: the cast-trigger entries this permanent brought (one per line). */
  ctrig?: CastTrig[] | undefined;
  /** The turn one of its loyalty abilities was last used (CR 606.3: one a turn of each permanent). */
  loyalTurn?: number;
}
/** A cast-trigger line on the battlefield: the definition, the count of matching casts this turn since it entered (`n`, valid when `nTurn` is the turn). */
export interface CastTrig extends LiveTrig { nTurn: number }
const permanent = (card: DeckSlot | null, turn: number, tapped: boolean): Bf => ({ card, tapped, enteredTurn: turn, land: undefined, perm: undefined, stat: undefined, landfall: undefined, bonus: undefined, rock: undefined, dork: undefined, ctrig: undefined });

/** THE BOARD ARRAYS, derived whole from a battlefield: what `enter` keeps incrementally, built from scratch. The product never calls it (it is the reference the debug check compares the maintained views with). */
export interface BoardViews { lands: OnBoardLand[]; perms: Perm[]; rocks: Mana[]; dorks: Mana[]; bonuses: Bonus[]; landfalls: Landfall[]; statics: Static[]; castTrigs: CastTrig[] }
/** TEST HOOK (E3): when `on`, every step event of every game checks (1) that each board array is the one `deriveViews` makes from the battlefield, entry for entry and in order, and (2) the zones, EXACTLY: every card of the deck is in one of
 *  library, hand, command, battlefield, graveyard and exile and in no two (a commander in at most one). Off in every product call: the sink stays null. `graveyard` is the largest graveyard seen in a game, `opening` the number of games whose first event was checked. */
export const zoneCheck = { on: false, checked: 0, graveyard: 0, opening: 0, /** The battlefield of the game in progress (the live array), for a test to read beside the views. */ board: [] as readonly Bf[], /** Cards of exile we may play, each time they were looked at. */ lent: 0 };

export function deriveViews(battlefield: readonly Bf[]): BoardViews {
  const v: BoardViews = { lands: [], perms: [], rocks: [], dorks: [], bonuses: [], landfalls: [], statics: [], castTrigs: [] };
  for (const p of battlefield) {
    if (p.land !== undefined) v.lands.push(p.land);
    if (p.perm !== undefined) v.perms.push(p.perm);
    if (p.stat !== undefined) v.statics.push(p.stat);
    if (p.landfall !== undefined) v.landfalls.push(p.landfall);
    if (p.bonus !== undefined) v.bonuses.push(p.bonus);
    if (p.rock !== undefined) v.rocks.push(p.rock);
    if (p.dork !== undefined) v.dorks.push(p.dork);
    if (p.ctrig !== undefined) v.castTrigs.push(...p.ctrig);
  }
  return v;
}

function boardFor(lands: OnBoardLand[], pod: number): { lands: number; basics: number; types: Set<string>; opponents: number } {
  const types = new Set<string>();
  let basics = 0, seen = 0;
  for (const l of lands) {
    const v = l.line;
    seen |= v & 31;
    if (v & 32) basics++;
  }
  // In the order the types were met before (a land's types in the list's order, the lands in theirs): the set is read by membership and size only, and the order is kept all the same.
  if (seen !== 0) for (const l of lands) { const v = l.line; for (let i = 0; i < 5; i++) if (v & (1 << i)) types.add(LAND_TYPES[i]!); if (types.size === 5) break; }
  return { lands: lands.length, basics, types, opponents: opponents(pod) };
}

const holds = (g: BoardGate, perms: readonly Perm[]): boolean => boardCount(g, perms) >= g.need;

/** The colourless bit, above the five colours (as `goldfish.ts`'s own). */
const COLORLESS = 1 << COLORS.length;

/** THE STREAM IDS (E1b, spec section 5; r4, F18). A game's three random streams are `rng(mix(seed, game, id))`, fixed here so a later unit that draws from the opponent stream (O1) re-draws neither of the others. */
export const STREAM = { GAME: 1, POLICY: 2, OPPONENT: 3 } as const;

/** A pure integer hash of its arguments (murmur3's finaliser folded over the parts): `Math.imul`, xor and shifts only, no float and no transcendental, so it is the same on every engine. Each part is read as an unsigned 32-bit integer. */
export function mix(seed: number, game: number, streamId: number, ...more: number[]): number {
  let h = 0x9e3779b9;
  for (const part of [seed, game, streamId, ...more]) {
    h = Math.imul(h ^ (part >>> 0), 0x85ebca6b);
    h ^= h >>> 13;
    h = Math.imul(h, 0xc2b2ae35);
    h ^= h >>> 16;
  }
  return h >>> 0;
}

/** One game's streams, each a Mulberry32 seeded with `mix(seed, game, id)`. The opponent stream is reserved and unused until O1.
 *  NOTE: streams of different games can overlap. Mulberry32 has a single 2^32 cycle and each seed is a point on it, so two games' streams may start within a few hundred steps of one another (1 to 6 such pairs, within 300 steps, per 2,000-game run were measured at review); the effect is negligible. */
export function gameStreams(seed: number, game: number): { game: () => number; policy: () => number; opponent: () => number } {
  return { game: rng(mix(seed, game, STREAM.GAME)), policy: rng(mix(seed, game, STREAM.POLICY)), opponent: rng(mix(seed, game, STREAM.OPPONENT)) };
}

/** THE E2 EVENTS OF ONE GAME (Amendment 5 of #2001: PROVEN PAYMENTS). A game with none of them is PROVABLY the same game under `pay: "pool"` and `pay: "ledger"`.
 *  Every decision and every counter of a game reads the VERDICTS of the payment check (`payCheck`) and the cards the card readers price. A DIFFERING CHECK is one whose answer on the pool arm's boards (`poolPayable`) differs from the ledger's answer on the LEDGER arm's boards (the pool arm's boards differ from the ledger arm's in two places: the hold board with
 *  floating mana taken off (`holdOf`) and the end-of-turn board a mana keeper kept floating mana on (`endBoard`)). A game whose record moves holds at least one (closure, checked by the instrument). Each differing check is PROVEN, or it is unexplained:
 *   - `float`: the pool says yes and the ledger no, on the same boards. The pool's payment plan REPLAYS as legal under CR 106.4 (`sim/pay-replay.ts`, which shares no code with the checker or the ledger), carries mana between payments, and the pool asked with ONE PHASE PER PAYMENT says no.
 *   - `holdFloat` (hold-up > 0): the pool says no on the hold board with the floating sources taken off, where the ledger says yes; on the board with them left on the pool says yes with a plan that replays as legal.
 *   - `keeperHeld`: on the keeper's board the pool says yes with a plan that replays as legal; on the stripped board (as the ledger arm has it) the pool says no.
 *   - anything else is `unexplained`: a ledger yes with a pool no (`ledgerOnly`), a yes with no plan, a plan the replay refuses.
 *  `offPhase`: the hand held a card whose ungated mana is added at the beginning of upkeep or the end step (it is read as no mana under the pool: it empties at the step's end, CR 500.5), at any priced turn; the gate wants 0 of them. The trace costs extra checks (the plan, the replay, the one-phase-per-payment ask), so it is for the gate, never a product call. */
const hashOf = (h: number, s: string): number => { let x = h ^ 2166136261; for (let i = 0; i < s.length; i++) x = Math.imul(x ^ s.charCodeAt(i), 16777619); return (x ^ 59) >>> 0; };
/** One game of the stricter commit counter (`LegacyOptions.commitChecks`). */
export interface CommitGame { trial: number; /** Payment checks the game asked. */ checks: number; /** Checks hindsight said yes to and committed taps no. */ differing: number; /** Checks committed taps said yes to and hindsight no (must be 0). */ reverse: number; flagged: boolean }
export interface E2Game {
  trial: number;
  /** Checks whose answer on the pool arm's boards differs from the ledger's on the ledger arm's boards. Each is proven (below) or counted in `unexplained`. */
  differing: number;
  /** Differing checks proven FLOAT, HOLDFLOAT, KEEPERHELD (see above). */
  float: number;
  holdFloat: number;
  keeperHeld: number;
  /** Differing checks nothing proves, and every `ledgerOnly`. The gate wants 0. */
  unexplained: number;
  ledgerOnly: number;
  offPhase: boolean;
  /** Traced checks on which the verdict with the plan output on differed from the verdict with it off (no fault planted). The gate wants 0. */
  planMismatch: number;
  /** Plans replayed, and the milliseconds spent replaying them. */
  replays: number;
  replayMs: number;
  /** Floating sources the keeper rule could not split exactly (a single-variant source whose kept units differ in colour, or a source with several variants) and so left off a hold board; counted, not guessed. */
  keeperDropped: number;
  /** Permanents the game put on the battlefield that carry a static fixer, a landfall trigger or a tap bonus (counting only: the literal timings of E4b task 11 move a game only if it holds one). */
  timingCards: number;
  /** Per priced turn, what the fingerprint must also cover (a counter the entry reads that no per-game column carries): the plain spells cast by then; a hash of the commanders whose burst start fell on the turn (`fastStart`); a running hash of the (turn, card, weight) hits of `byCardCastable`. Counting only. */
  plainTurns: number[];
  fastTurns: number[];
  castableTurns: number[];
  /** Casts or activations the turn's hindsight re-asking allowed that committed taps in cast order would refuse (`LegacyOptions.commitCounter`); 0 when the counter is off. */
  commitRefused: number;
  /** The first unexplained event, described (turn, steps, pips, hold-up), for the gate's report. */
  where?: string;
}

/** MANA THAT IS NOT LOST AT THE END OF A STEP OR PHASE (CR 106.4 lets an effect stop the pool emptying). Read from the PRINTED text, narrowly (one whole ability line each); the derived tags do not carry it.
 *  `upkeepManaPersists`: an upkeep or end-step trigger whose own ability says "Until end of turn, you (they) don't lose this mana as steps and phases end" (Sakura-Tribe Springcaller, Shizuko, Caller of Autumn; Karn, Legacy Reforged has it too but its mana is restricted and refused). Such a line pays the turn's main phase, so the pool arm keeps it, as the ledger does. */
export const upkeepManaPersists = (text: string | undefined): boolean =>
  /at the beginning of (?:your|each player's) (?:upkeep|end step)[^.\n]*\badds?\b[^\n]*?\.\s*until end of turn, (?:you|they) don'?t lose this mana as steps and phases end\./i.test(text ?? "");
/** A PERMANENT THAT KEEPS MANA (CR 106.4: an effect can stop the pool emptying), read from the PRINTED text, one whole ability line each. `all` ("If you would lose unspent mana, that mana becomes colorless|black|red instead": Omnath, Locus of the Void, Kruphix, Horizon Stone, Omnath, Locus of All, Ozai) keeps EVERY unit, as `to` (the colour mask it becomes: colourless is bit 32); `all` with `to: null` ("Players don't lose unspent mana as steps and phases end": Upwelling) keeps it as it was.
 *  `mask`: "You don't lose unspent red mana as steps and phases end" (Leyline Tyrant, Electro, Ashling; green: Fangorn, Omnath, Locus of Mana) keeps only the units of those colours. */
export type Retention = { all: true; to: number | null } | { mask: number };
const RET_TO: Record<string, number> = { colorless: 32, black: 4, red: 8 };
export function manaRetention(text: string | undefined): Retention | undefined {
  const t = text ?? "";
  const conv = /^if you would lose unspent mana, that mana becomes (colorless|black|red) instead\.?$/im.exec(t);
  if (conv) return { all: true, to: RET_TO[conv[1]!.toLowerCase()]! };
  if (/^players don'?t lose unspent mana as steps and phases end\.?$/im.test(t)) return { all: true, to: null };
  const c = /^you don'?t lose unspent (white|blue|black|red|green) mana as steps and phases end\.?$/im.exec(t);
  return c ? { mask: 1 << ["white", "blue", "black", "red", "green"].indexOf(c[1]!.toLowerCase()) } : undefined;
}

/** WHAT OF A FLOATING SOURCE A KEEPER KEEPS, exactly: the units of its tap (bonus units counted: `variantsOf`) whose colour lies within the kept colours `mask` (kept as that colour) and, under a "becomes colorless|black|red" keeper (`conv`, 0 for none), every other unit as the `conv` colour. The source it leaves, `null` when no unit survives, `undefined` when it cannot be one `PaySource` exactly (several variants of tap, or kept units of different colours). NOTE the model's own ceiling stays: a source's plain units each carry the card's whole colour mask (`goldfish.ts perUse`), so two units of an R|G source are two units that may each be red. */
export function keptUnits(x: PaySource, k: { mask: number; conv: number }): PaySource | null | undefined {
  const vs = variantsOf(x);
  if (vs.length !== 1) return undefined;
  const units = vs[0]!.flatMap((u) => ((u & k.mask) !== 0 ? [u & k.mask] : k.conv !== 0 ? [k.conv] : []));
  if (units.length === 0) return null;
  if (units.some((u) => u !== units[0])) return undefined;
  return { key: x.key, mana: units.length, colors: units[0]! };
}

/** The hold-up a decision keeps: a number of generic units (the numeric `holdUp`), or under `holdUp: "held"` the set R of costs one of which the untapped whole sources must still pay (`HeldReserve`). */
interface HeldReserve { costs: HoldCosts; /** The fewest units that keep it: the shortest cost of R, with what is saved beside it. */ need: number; /** The fewest Treasures that keep it alone: the shortest cost of R they can pay (no saving beside it, no {C}); Infinity for none. */ free: number; /** The lowest cost total among R (0 when R is empty), or the saved cost's when that is more: used only to order choices, never to decide a payment. */ mv: number; /** Names R's content (0: empty), for the memo keys. */ id: number; /** Held instants in hand and none payable by the hold board. */ under: boolean; }
type Reserve = number | HeldReserve;
const holdArg = (board: readonly PaySource[], r: Reserve): HoldSpec => (typeof r === "number" ? { board, mana: r } : { board, costs: r.costs });
const countOf = (r: Reserve): number => (typeof r === "number" ? r : r.mv);
/** The costs `askOne` keeps an answer of by place; a cost numbered past it is kept by name. */
const ASK_COSTS = 1024;
/** Up to so many spells every order of a set is asked (120 of five). */
const ORDERS = 5;
const NO_FLOAT: readonly number[] = [];
const NO_RESERVE: HeldReserve = { costs: [], need: 0, free: Infinity, mv: 0, id: 0, under: false };
const UNDER_RESERVE: HeldReserve = { costs: [], need: 0, free: Infinity, mv: 0, id: 0, under: true };
/** One main phase of a game under `holdUp: "held"`, handed to `LegacyOptions.holdTrace` once the phase's casts are made: the turn's paid steps, the hold board and R as they stand then, the held instants in hand, and what the turn did. */
export interface HoldTurn { trial: number; turn: number; steps: readonly PoolStep[]; hold: { board: readonly PaySource[]; costs: HoldCosts }; heldInstants: readonly string[]; under: boolean; plays: number; landsOnBoard: number; /** The held instants in hand when the phase opened (after the turn's draw), before any cast. */ openHeld: number; /** The plain spells this game has cast through this phase (the running count `plainCast` histograms): the per-game cast count, for the H1 move's paired direction. */ plain: number }

/** What an activation is for: `ramp` puts a land onto the battlefield, `draw` draws, `tutor` finds a card for the hand, `minor` is everything else. */
export type ActClass = "ramp" | "draw" | "tutor" | "minor";
/** AN ACTIVATED CLAUSE THE PILOT MAY USE, made once per card of the deck (the "activations run" unit, #1993). */
interface ActSpec {
  def: ClauseDef;
  /** The mana it costs, or null for none. */
  cost: Cost | null;
  /** Its permanent is a creature: {T} waits for the turn after it entered (CR 302.6, 602.5a). CEILING: haste (CR 702.10) is not read, so a hasty creature waits too, an under-claim of one turn. */
  creature: boolean;
  /** When it is first looked at: 1 ramp before the spells, 2 a free draw before the spells, 0 only after them. Window 2 looks at all of them. */
  window: 0 | 1 | 2;
  cls: ActClass;
  /** Its only effects are a proliferate or counters on a class of permanents, which do nothing on a board that has none to choose. */
  board: boolean;
  /** `holdUp: "held"`: ramp its text lets us use in another player's end step, so it is not used in our main phase while a held instant is in hand. */
  waits: boolean;
  /** ...and its mana is kept for it: it gives up no mana source (a Panorama trades a land for a land: owner 2026-12-22, session reading 2). */
  saves: boolean;
  /** The order of use, the lowest first: a minor effect after everything else, one that gives up another permanent after those that do not and what waits for an empty hand (`last`) after both, then the mana it costs, then ramp, a draw, a tutor. */
  rank: number;
  /** A mana rock given up for a card, or a card discarded and the permanent given up for no more than was discarded: used only with an empty hand (`handEmpty`). */
  last: boolean;
  /** A land given up for as many cards as its conditions say, and this is all of them: for fewer only where nothing in the hand can be cast (owner ruling 2027-01-02). */
  full?: number;
  /** It discards to draw ({T}, Discard a card: Draw a card), so it is used only with a card to spare, and that card is the one given up (`tradeFor`). What waits for an empty hand (`last`) is no such trade. One that takes only a land (Trade Routes, Soul of Windgrace) is one like any other: the last land of the hand is kept. */
  trades: boolean;
  /** The life its effect takes: it is not used where that would leave less than `LIFE_FLOOR`. (What it is paid for in life is asked with its cost: `extraReady`.) */
  loses: number;
  /** The cards its steps draw (`TYPICAL`, for a number that depends on the hand). */
  draws: number;
  /** It puts a card from the top of the library into the hand (`ClauseStep.look`): not used with none there. */
  looks: boolean;
  /** THE CARDS OF OUR GRAVEYARD IT TAKES (`ClauseStep.back`), or null for none: what `backReady` asks. */
  /** It exiles cards we may play: used only where the turn can play one (`lendRoom`). */
  lends?: ExilePlay;
  yard: YardAsk | null;
  /** It counts something, so `ready` asks what it would do now (`countedReady`). */
  counted: boolean;
  /** THE NUMBERS OF OUR BOARD A DRAW THAT TAKES NO MANA COUNTS (Freyalise's -6, a card for each green creature), empty for any other: before the turn's spells it waits while one of them could raise a number (`mayGrow`; owner's rule of draws counted by what is in play), and is used after them. One that takes mana is used after them always. */
  grows: readonly BoardNumber[];
  /** The library cards its search may find, or null when it has none. */
  finds: ReadonlySet<DeckSlot> | null;
  /** It costs counters and puts a card of the hand back on the library. */
  back: boolean;
  /** THE CARDS AN ABILITY DISCARDS AFTER ITS DRAW ("{T}: Draw a card, then discard a card"), 0 for none; `random`: the game picks. Before the turn's spells it is used only with so many to spare (`mayTrade`), and each goes by `lootPick`.
   *  CEILING: one that discards first (Nahiri, the Unforgiving) waits for an empty hand (`last`), where a player with a card to spare would use it. */
  loot: number;
  random: boolean;
  /** The lands of ours the effect of one used for its loyalty alone must aim at (`loyaltyAlone`). */
  aims: number;
  /** It costs counters or loyalty: what `counterReady` asks. */
  counters?: {
    kind: string; change: number; loyalty: boolean;
    /** The place of a loyalty ability among its permanent's, the lowest first (`loyalOrder`). */
    order: number;
    /** The life its steps take, whose floor is `LIFE_FLOOR`; it makes tokens; it is a payoff worth its creature. */
    loses: number; makes: boolean; worth: boolean;
  };
}
/** A clause that takes cards of our graveyard: the step that does, and whether the clause fills the graveyard first ("mill three cards, then return ..."), so what is there now does not say what it finds. */
interface YardAsk { step: ClauseStep; fills: boolean }
const yardOf = (d: ClauseDef): YardAsk | null => { const at = d.steps.findIndex((x) => x.back !== undefined); return at < 0 ? null : { step: d.steps[at]!, fills: d.steps.slice(0, at).some((x) => x.op === "mill") }; };
/** One activated clause of one permanent on the battlefield. */
interface Act { bf: Bf; spec: ActSpec; /** Its uses on turn `usedTurn`, for a limit a turn (CR 602.5b). */ used: number; usedTurn: number }
/** The most activations of one turn. Every one uses up something the turn does not give back (`useActs`), so no turn comes near it; one that does is a defect and throws. */
const ACT_BOUND = 1000;
/** The lands that stay in hand for the turns to come, with `out` of them on the battlefield, before one is cycled (`cycleNow`): three while none or one is out, two while two or three are, one until six, then none (but see `neededNext`).
 *  CEILING: beyond that number a land is kept only for a card it lets us cast next turn; one that two lands of the hand together would cast later (seven lands and a rock out, Barren Moor and a Mountain in hand, a spell of ten) keeps neither. Measured 2026-12-29, 207 decks that cycle, 40 games of 10 turns, both arms: 178 pairs of a land and such a card beside 761 lands cycled to draw, 5 of them with six lands or more out. */
const landsKept = (out: number): number => (out < 2 ? 3 : out < 4 ? 2 : out < 6 ? 1 : 0);
/** Below so many lands on the battlefield a missed land drop costs more than what the turn would cast or keep mana for (`cycleNow`). */
const LANDS_FIRST = 4;
/** What one card of ours reads of our board, where a token of the deck may count (`tokenReads`). */
interface TokenRead { counts: BoardNumber[]; ifs: ClauseDef[]; scale: ScaleDef | undefined }
/** WHAT A TRIGGER GIVES, for the order tokens are given up in ("play as a good player would, payoffs first", owner 2026-12-27): the cards it draws, and one for each other step that brings a card (one of exile we may play too), a land, a token or its mana; 0 for one that only gains or costs life, puts counters or looks at the library. A number the board sets is taken as `tell` takes it. */
const payoffOf = (d: ClauseDef): number => tell(d.steps).draws + d.steps.filter((x) => x.op === "create" || x.op === "search" || x.op === "return" || x.op === "land-play" || x.look !== undefined || x.exile !== undefined).length;
/** Is it worth setting off at all: it does more than cost us? */
const helpsUs = (d: ClauseDef): boolean => d.steps.some((x) => x.op !== "lose-life" && x.op !== "discard" && x.op !== "sacrifice");
/** A Clue, a Food or a Blood to crack now, with how many Treasures; and what it gives: the cards, its own among them, and the lesser payoffs. */
interface Crack { r: TokenRow; treasures: number; cards: number; rest: number }
/** `extraCheck`: the steps that are no such payoff, said from the other side; a search and its `put` are one. */
const LESSER = new Set(["gain-life", "lose-life", "add-counter", "proliferate", "scry", "surveil", "mill", "discard", "sacrifice", "shuffle", "reveal", "put"]);
/** Is it one of them? A look at the library takes a card. */
const lesser = (x: ClauseStep): boolean => LESSER.has(x.op) && x.look === undefined;
/** What our triggers can hear of each of them as it is done; a step that is not here (`put`) may be heard as anything. */
const HEARD_AS: Readonly<Record<string, readonly ActionEventKind[]>> = { "gain-life": [EV_GAIN_LIFE], "lose-life": [EV_LOSE_LIFE], "add-counter": [EV_COUNTER_ADDED], proliferate: [EV_COUNTER_ADDED], scry: [EV_SCRY], surveil: [EV_SURVEIL], shuffle: [EV_SHUFFLE], discard: [EV_DISCARD], sacrifice: [EV_SACRIFICE, EV_LEAVES, EV_DIES], mill: [], reveal: [] };
/** The spell, or the ability of `src`, whose cost is being paid. */
interface PaidBy { card: DeckSlot; src: Bf | null }
/** The place of a token in that order (`placeOf`), the lowest first. */
interface Place { r: TokenRow; /** The cards what it sets off gives, and the lesser payoffs. */ cards: number; rest: number; /** One that is made again for nothing once it is gone (`comesBack`). */ again: boolean; /** 1: what we have reads less without it; 0: no less; -1: not asked. */ used: number; /** Food, then a creature by its power, then the rest. */ last: number }
const LEAVE = [EV_SACRIFICE, EV_LEAVES, EV_DIES] as const, NO_SUBS: readonly never[] = [];
/** The trigger verbs that hear what a step does, for `LATE_TOKEN`. */
const SENDS: Readonly<Record<string, readonly string[]>> = { draw: ["draw"], "gain-life": ["gain-life"], "lose-life": ["lose-life"], "add-counter": ["counter-added"], proliferate: ["counter-added"], sacrifice: ["sacrifice", "dies", "leaves"], discard: ["discard"], scry: ["scry"], surveil: ["surveil"], shuffle: ["shuffle"], put: ["enters"], return: ["enters"] };
export const LATE_TOKEN = "later: a token made after the main phase would draw a card";
/** The most times one turn makes its casting steps again (`settle`): as above, no turn comes near it. */
const SETTLE_BOUND = 1000;
/** WHEN OUR CLAUSES STOP MAKING TOKENS (`makeTokens`), so that a loop ends (Cathars' Crusade beside Scurry Oak: a creature enters, each gets a counter, the Oak makes a creature): once one priority has made `TOKEN_RUN`, or once `TOKEN_BOARD` of them stand. `tokenCheck.declined` counts what was not made. Each of those tokens may set a trigger off at once, so the stack of a deck that makes tokens holds `TOKEN_STACK`, and one priority of it resolves `TOKEN_BOUND`.
 *  CEILING: such a combination is not played out, and it wins nothing: a "you may" and a trigger that must are both stopped there. No ordinary turn comes near: the most seen in the 277 decks and in 100 random decks of makers, 100 games each and both plays, was 9 in one priority and 47 on the board. */
export const TOKEN_RUN = 100, TOKEN_BOARD = 200, TOKEN_STACK = 4096, TOKEN_BOUND = 20000;
/** The `rank` of a minor effect starts here, above every other's. */
const MINOR_RANK = 1e6;
/** The order in which the end-step spend uses activations (`stubPhase`), the cheapest first in each class: the ramp before any spell cast there, the rest after them. */
const STUB_RAMP: readonly ActClass[] = ["ramp"], STUB_REST: readonly ActClass[] = ["draw", "tutor", "minor"], STUB_CARDS: readonly ActClass[] = ["draw", "tutor"], STUB_MINOR: readonly ActClass[] = ["minor"];
/** THE ORDER OF THE LOYALTY ABILITIES OF ONE PERMANENT (owner ruling 2026-12-31): a land, a card or a token every turn it can be paid, of two such the one that adds loyalty; what gives none of the three (life, a scry) only when none of those can be paid, and then only where it costs no loyalty. Nothing is saved for a dearer one.
 *  One whose effect is not played but costs nothing (`loyaltyAlone`) stands with the lesser ones: used for its loyalty when no land, card or token can be had, the most loyalty first.
 *  THE LAST LOYALTY (owner ruling 2026-12-31) is spent on a land, a card or a token only where no lesser ability can add some (`addsLoyalty`): Elspeth Tirel makes Soldiers, adds two, makes Soldiers, and stays.
 *  TWO CARDS FIRST (owner ruling 2027-01-02, "Draw two when we can"): one that gives two cards or more now and costs no loyalty goes before one that adds loyalty for a single card or token (`loyalRank`; Tezzeret, Artifice Master with three artifacts); else the one that adds loyalty.
 *  CEILING: opponents never attack a planeswalker, which flatters every one that adds. */
const loyalOrder = (cls: ActClass, makes: boolean, change: number): number => (cls === "minor" && !makes ? 1000 : 0) - change * 10 + (cls === "ramp" ? 0 : cls === "draw" ? 1 : cls === "tutor" ? 2 : 3);
/** Why the pilot never uses an activation the engine can run: the reasons of the not-run list. */
const DECLINED_SOURCE = "declined: gives up a mana source", DECLINED_MINOR = "declined: gives up the permanent for a minor effect";
/** Counters, or loyalty, for life or a scry: where they do something else for the card. */
const DECLINED_COUNTER = "declined: spends a counter for a minor effect", DECLINED_LOYALTY = "declined: spends loyalty for a minor effect", DECLINED_LOYALTY_MANA = "declined: its mana ability spends the loyalty";
/** Solemnity. CEILING: such a card of ours is taken to be out from the start. */
const NO_COUNTERS = "declined: another card of the deck lets no counter be put";
/** The ability does nothing for us but take life or cards. */
const DECLINED_HARM = "declined: only costs us";
/** Why a card or an ability with a sacrifice cost is never used in this deck: no other card of it is one the pilot would give up (`fodder`). */
const DECLINED_FODDER = "declined: the deck holds nothing the pilot would sacrifice for it";
/** The deck holds some of them, but fewer than one payment asks for (The Gold Saucer's two artifacts). */
const DECLINED_FEW = "declined: the deck holds fewer permanents the pilot would sacrifice than it asks for";
/** The highest mana value of a real card the pilot sacrifices for a cost (owner ruling 2026-12-22, item 4). */
const FODDER_MV = 2;
/** Why the pilot leaves an activation alone whose cost beside mana buys a minor effect only (owner ruling 2026-12-22, "keep the permanent"; its reach over a card and life is a session reading). */
const declinedMinor = (x: ExtraCost): string => (x.sacrifice !== undefined ? "declined: sacrifices another permanent for a minor effect" : x.discard !== undefined ? "declined: discards a card for a minor effect" : "declined: pays life for a minor effect");
/** Added to the `rank` of an ability that gives up a permanent for its card: used after every one that does not. */
const GIVES_UP_RANK = 1000;
/** A cost that counts the colours of a commander nobody has cannot be paid (CR 903.4f). */
const NO_COMMANDER = "cost: no commander to count the colours of";
/** Life is paid for cards only while it stays at this or more (owner ruling 2026-12-23, item 3). */
const LIFE_FLOOR = 10;
/** The record of a card that waits for life: what one that waits for its other cost has. */
const LIFE_WAITS: SlotFx<DeckSlot> = { ...PLAIN_FX, plain: false, extra: null };
/** So many sources of mana short of its cost, a payoff is one a few turns will cast (`keptPayoff`). */
const SOON = 2;
/** THE SOURCES OF MANA AFTER WHICH A LAND IS WORTH LESS THAN AN UNKNOWN CARD, where they pay for all we hold (the session's reading of "extra lands"): a six-drop, or two spells of three. */
const MANA_ENOUGH = 6;
/** The mana left to play a card we may play this turn alone: a card of the decks costs about three. Measured 2027-01-01 over the 46 decks that exile cards, 400 games: with three in place of two 0.18 more casts and 0.8 more mana value cast in a game that moves, and 0.12 fewer cards seen; with four 0.18, 0.95 and 0.33. */
const LEND_LEFT = 3;
/** The cost of an activation that costs no mana. */
const NO_COST: Cost = { total: 0, pips: [] };


export type LegacyOptions = Omit<LegacyBaseOptions, "holdUp"> & {
  /** THE HOLD-UP (spec 2.7). A number: that many generic units are kept makeable from whole untapped sources (0 greedy, 2 the product's OLD arm). `"held"` (H1; only with `pay: "pool"` and committed taps): at each main-phase decision the reserve is the set R of the cheapest held instants in hand the untapped board can pay (`reserveNow`), and a payment is allowed iff untapped whole sources can still pay one of them.
   *  UNDER `"held"` THE END STEP BEFORE OUR NEXT TURN IS PLAYED TOO (H2, #1993; owner rulings 2026-12-22). While a held instant is in hand, payable or not, ramp waits for it: it is not cracked in the main phase unless its text limits it to sorcery timing or to our turn (`ActSpec.waits`), and the mana of the ramp that gives up no mana source is kept for it (`reserveNow`). From the first turn whose main phase had a held instant in hand, the seat-turn stub (seat 3's end step) uses activated abilities and casts instants and cards with flash that are not held, with every source the turn left untapped (`stubPhase`). A numeric hold-up does none of this. */
  holdUp?: number | "held";
  /** TEST AND INSTRUMENT HOOK (counting only; changes nothing): called once per priced main phase, after its casts. `heldInstants`, `hold.costs` and `under` are filled under `holdUp: "held"` only. */
  holdTrace?: (g: HoldTurn) => void;
  /** `"perGame"` (default): each game draws from its own streams (`gameStreams`), so the arms of a pair hold the same hands. `"run"`: the pre-E1b scheme, ONE stream for the run shared by the game and the policy, kept only so `sim-redraw-compare.ts` can measure the move; it adds no behaviour beyond the choice of stream. */
  streams?: "perGame" | "run";
  /** HOW A PAYMENT IS CHECKED (E2; owner ruling 2026-12-07, "follow rule 106.4, drop the exact ledger"). `"pool"` (default): CR 106.4's mana pool, `sim/pay-pool.ts`: a tapped source's units float to later payments of the same phase, the pool empties at the phase's end. `"ledger"`: the pre-E2 whole-source-to-one-payment ledger (`sim/pay-ledger.ts`), byte for byte the fork as it was, kept as the reference arm of `sim-redraw-compare` and of `sim-engine-move`'s old arm, and pinned byte for byte by the fork digest of `sim-engine-port.ts` (`--bank` / `--against`), until the ledger is retired. */
  pay?: "pool" | "ledger";
  /** E2 ATTRIBUTION TRACE (spec section 5, G-move): called once per game, after it, with the E2 events its trace holds. COUNTING ONLY: it changes nothing in the game but that no activated ability is used (`actsPlayed`), and with it unset nothing is computed (no second check, no extra memo work). See `E2Game`. */
  e2Trace?: (g: E2Game) => void;
  /** TEST-ONLY: FRESH vs MEMO. Every hit of every memo the game keeps (do-nothing, held-mana-up, `asked`, the ritual reach, the order and choice memos) is recomputed and compared with the stored answer; a difference throws, naming the memo and its key. Run it with the trace OFF: with the trace on, the memos that outlive a game are cleared per game and a key defect cannot show. */
  memoCheck?: boolean;
  /** TEST-ONLY (needs `e2Trace`): plants a fault in the pool checks the TRACE asks (never the game's own check): `fault` is `PoolOpts.fault` (1 colour-blind, 2 mana reaching an earlier payment, 3 mana crossing a phase), `force` makes the traced verdict on the asked boards that value with no plan; `on` picks the checks: "asked" (the pool arm's boards), "old" (the ledger arm's boards the pool arm's check is also asked on, and the pool asked there), "sep" (the one-phase-per-payment asks), "all". It shows a wrong pool answer is counted UNEXPLAINED. */
  e2Fault?: { fault?: 1 | 2 | 3; force?: boolean; on?: "asked" | "old" | "sep" | "all" };
  /** E2 REAL-BOARD SAMPLE (needs `e2Trace`; counting only): called with every traced check on which the pool arm's answer AGREES with the ledger's (on the ledger arm's boards) and some board holds a source making two or more units or carrying a bonus, so the instrument can send a sample of them to the explicit-tap reference (`pay-reference-board.ts`). The arguments are the check as asked and the pool's verdict; they are never mutated by the engine. */
  e2Sample?: (steps: readonly PoolStep[], hold: { board: readonly PaySource[]; mana: number }, verdict: boolean) => void;
  /** E2 COMMIT COUNTER (report-only, spec 2.7 "Today is different (A3b)"; needs `e2Trace`, which delivers it as `commitRefused`). A SHADOW of the turn's payments that decides nothing: each payment the game makes is also made by COMMITTED TAPS, sources chosen at that payment, least flexible first (fewest colours, then most units), the units a tap makes left in a pool for the later payments of the turn, and a source tapped stays tapped. A payment the game made (`canAfford` re-asked one joint matching over the whole turn with hindsight and allowed it) that the committed taps cannot pay from the pool's leftover and the untapped sources, hold-up kept, is counted and is not committed. Sizes unit E4b. Off: nothing is computed. */
  commitCounter?: boolean;
  /** THE STRICTER COMMIT COUNTER (E4b, `commit.ts`; counting only, decides nothing, needs no trace): EVERY payment check the game asks (`payCheck`: the canAfford of an accelerant, the plain choice's order and relaxed checks, the held and do-nothing checks, the hold-up ones) is also asked of committed taps in cast order (`committedPayable`), on the same steps and hold-up.
   *  A check today's hindsight says yes to and committed taps say no to is DIFFERING; the reverse is `reverse` (it must be 0: committed taps are one way the pool arm may pay). Delivered per game to `commitTrace`. The shared answer memos are cleared per game while it is on, so every game asks its own checks. Off: one boolean test per check, nothing allocated. */
  commitChecks?: boolean;
  /** HOW THE TAPS ARE CHOSEN (E4b, spec 2.7 "committed taps"). `"hindsight"`: every payment check is asked of the pool (`poolPayable`), which may re-choose every earlier tap of the turn. `"committed"` (default under `pay: "pool"`, owner ruling 2026-12-11 "flip now", #1993 E4b task 10): each check's verdict is `committedPayable` (`commit.ts`) on exactly the steps and hold-up the check is asked, whole sources tapped at each payment and never taken back; the hold-up is the check's hold board. `pay: "ledger"` forces hindsight. With `e2Trace` the trace counters still compare the pool and the ledger (they describe hindsight); the game is answered by committed taps. The function is chosen once per call, no guard per site. */
  taps?: "hindsight" | "committed";
  /** Per game, after it (needs `commitChecks`). `flagged` is `differing > 0`. */
  commitTrace?: (g: CommitGame) => void;
  /** FALSIFIER HOOK (E1b), counting only: called once per game with the names of the kept opening hand and of the library behind it, before the first turn. Changes nothing in the game. */
  observeOpen?: (g: { trial: number; hand: readonly string[]; library: readonly string[] }) => void;
  /** L1 (#1993, owner r3 Q6a): cast-trigger mana is mana. A permanent with a derived mana line `source: "trigger"`, `trigger.event: "cast"` ("Whenever you cast a spell, add {R}": Birgi) adds it when a spell WE cast matches, AFTER that spell is paid (CR 603.3), to pay every later payment of the phase; it empties with the phase (CR 106.4) unless the card ("Until end of turn, you don't lose this mana") or a keeper says otherwise. Default false: the frozen-parity paths never set it. Needs `pay: "pool"` and no trace. */
  castTriggerMana?: boolean;
  /** TEST HOOK (E5a, counting only): every stack event (`stack.ts`): an object put on the stack, one that resolves, a trigger that triggers and waits, a state-based action check. Changes nothing in the game; `null` (the product) costs one compare per event. */
  stackTrace?: StackSink;
  /** TEST HOOK (counting only): every event a step emits (`emit`), every trigger it fires (`fire`: `card` the event's subject, `clause` the subscribed clause's id), every step run (`step`), every payment a resolving trigger asks for (`pay`: `event` 1 when it is made and `card` the spells the turn's plan still had to cast, 0 when not and `card` why), and the end of a triggered clause's resolution (`resolve-end`), with the hand size, our life and the library and graveyard sizes at that moment. */
  clauseTrace?: (e: { trial: number; turn: number; kind: "emit" | "fire" | "step" | "resolve-end" | "pay" | "discard" | "to-library" | "aim" | "back" | "proliferate" | "look" | "lend" | "spoil"; event: number; card: string; clause?: string; hand: number; life: number; lib: number; gy: number }) => void;
  /** L1 ATTRIBUTION HOOK (counting only): called at every firing, with the trial, the turn, the card that fired, the spell cast, its place among the turn's casts (0 first) and the units added. */
  castTriggerTrace?: (e: { trial: number; turn: number; source: string; spell: string; castIndex: number; units: number }) => void;
  /** L2 (#1993, owner r3): a scaling mana tap is read literally (`scaling.ts`): it adds the count as it stands on the sim's battlefield at the payment (Gaea's Cradle with no creature adds 0), where the old model gave `max(floor, 1)`. Default false: the frozen-parity paths never set it. Needs `pay: "pool"` and no trace. */
  scalingLiteral?: boolean;
  /** TEST-ONLY: as every main phase opens, the first source of the board is tapped by a tap step (`tapStep`, commit.ts), as an ability's {T} would, so a test can have one stand before the payments of the turn. */
  tapAtOpen?: boolean;
  /** L2 ATTRIBUTION HOOK (counting only): called at every payment step and when the turn's mana is counted with, for each literally read scaling source of the board that the payment could use and whose literal units differ from the old value, the trial, the turn, the card, its literal units and the old ones. */
  scalingTrace?: (e: { trial: number; turn: number; source: string; units: number; old: number; /** "pay": a payment TAPPED the source and its units differ from the old value; "board": the source stood on the battlefield when the turn's mana was counted (its units may or may not differ). */ kind: "pay" | "board" }) => void;
  /** ATTRIBUTION HOOK (counting only): the cards a player sees that no event of `clauseTrace` names: every card of each hand of seven the mulligans look at ("seven", before one is put on the bottom), and what a search found, by where it goes. `turn` is 0 before the first turn. Called before the card moves. A hook is wrapped around the engine's own function as the run is set up, so without it nothing is asked. */
  sightTrace?: (e: { trial: number; turn: number; how: "seven" | "found-hand" | "found-battlefield" | "found-library"; card: string }) => void;
  /** L2 HELPER HOOK (counting only): called once per plain-spell candidate that the plain choice marks a HELPER OF A SCALING COUNT, with the read scaling sources whose count the candidate raises (CR 605.3b: sources on the battlefield that can still tap this turn). */
  scalingHelp?: (e: { trial: number; turn: number; card: string; sources: readonly string[]; /** The plain step pays runs of spells jointly (a reserve is kept). */ joint: boolean; /** Every candidate of the step is marked a helper (`scaleMix`). */ mix: boolean }) => void;
  /** THE PAIR'S SHARED GAMES (`shared-games.ts`, set by `simulatePair` alone): the greedy arm writes down what each game counted, the hold-up arm reads the games no held instant ever reached and does not play them again. */
  share?: SharedGames;
  /** TEST HOOK (E1b): replaces `gameStreams` under `streams: "perGame"`, so a test can hold the game stream fixed and vary only the policy stream (or count the draws of each). Never set by a product call. */
  streamsFor?: (seed: number, game: number) => { game: () => number; policy: () => number; opponent: () => number };
};

export function simulateLegacy(deckIn: readonly DeckCard[], opts: LegacyOptions): LegacyResult {
  // `alsoPrice` cards are COSTED but never SHUFFLED IN. A commander is not in the library (CR 903.6)
  // and yet "can I cast my commander on turn six" is the one question a reader looks for by name.
  // They are excluded from `payableShareAt`, which is a share OF THE DECK.
  const trials = opts.trials ?? 20_000;
  const turns = opts.turns ?? 8;
  // UNDER `castPlainSpells` AN UNREAD CARD IS VANILLA (`unreadVanilla`; unit 4.5d): the deck and the commanders this call reads are the vanilla readings. The frozen path reads the cards as they came.
  const vanillaUnread = opts.unreadAsPrinted !== true;
  // THE CARDS AS THE RUN READS THEM (`readCard`, `more-triggers.ts`), once per card: a clause that counts, or that names several players, as derive read it for our seat ("each player draws a card": only our share is played), and the trusted trigger headers.
  // The deck is read as a whole for the creature type it chooses (`deck-type.ts`) and for tokens: a trigger that hears only tokens can fire where some card of it makes one.
  const allIn = readDeck(deckIn, opts.alsoPrice), readIn = allIn.slice(0, deckIn.length), pricedIn = opts.alsoPrice && allIn.slice(deckIn.length);
  const read0: readonly DeckCard[] = vanillaUnread ? readIn.map(unreadVanilla) : readIn;
  const alsoPrice0: readonly DeckCard[] | undefined = vanillaUnread ? pricedIn?.map(unreadVanilla) : pricedIn;
  // UPKEEP AND END-STEP MANA IS LOST AT THE STEP'S END (E2, spec 2.7 A3a; CR 106.4: the pool empties at the end of each step and phase, 500.5). Under the pool a line "at the beginning of your upkeep / end step, add ..." is read as NO mana line: nothing in an upkeep or an end step is paid
  // (the seats are inert), so that mana can pay no main-phase spell and cannot be held for the opponents' turn. goldfish.ts prices it as a dork that pays from the next turn (`classifyAccelerant`'s `late`, `isPhaseTrigger`), and stays so: the fork drops the line from its own copy of the card, so every reader
  // (`classifyAccelerant`, `manaOutput`, `manaFloats`, `landfallOf`) reads a card without it. A main-phase trigger line (`event: "main-phase"`: Coalition Relic, Hulking Raptor) is untouched: it is added in the main phase and pays there. `pay: "ledger"` keeps the line (byte for byte the fork as it was).
  const offLine = (l: ManaLine): boolean => l.source === "trigger" && (l.trigger?.event === "upkeep" || l.trigger?.event === "end-step");
  const poolArm = opts.pay !== "ledger";
  const dropOff = (dc: DeckCard): DeckCard => {
    if (!poolArm || !dc.tags?.manaLines?.some(offLine) || upkeepManaPersists(dc.card.oracleText)) return dc;
    const { manaLines: _m, ...rest } = dc.tags as CardTags & { manaLines?: ManaLine[] };
    const kept = dc.tags.manaLines.filter((l) => !offLine(l));
    return { ...dc, tags: (kept.length > 0 ? { ...rest, manaLines: kept } : rest) as CardTags };
  };
  // The names of the cards that carry such a line the model would have played (E2 trace, `E2Game.offPhase`): read from the cards as they were, before the line is dropped.
  const offNames = new Set<string>();
  if (opts.e2Trace) for (const dc of [...read0, ...(alsoPrice0 ?? [])]) if (!upkeepManaPersists(dc.card.oracleText) && playableLines(dc, read0, true).some(offLine)) offNames.add(dc.card.name);
  // THE PERMANENTS THAT KEEP MANA (`manaRetention`), by name: the hold board keeps a floating source while one is on the battlefield.
  const retainers = new Map<string, Retention>();
  for (const dc of [...deckIn, ...(opts.alsoPrice ?? [])]) { const r = manaRetention(dc.card.oracleText); if (r) retainers.set(dc.card.name, r); }
  const deck: readonly DeckCard[] = poolArm ? read0.map(dropOff) : read0;
  const alsoPrice: readonly DeckCard[] | undefined = poolArm ? alsoPrice0?.map(dropOff) : alsoPrice0;
  // THE DECK A GATE IS JUDGED AGAINST (owner 2026-10-13): the library AND the commander, which is a card of the deck (`gate.ts`).
  const gateDeck: readonly DeckCard[] = alsoPrice && alsoPrice.length > 0 ? [...deck, ...alsoPrice] : deck;
  const pod = opts.podSize ?? DEFAULT_POD_SIZE;
  const seed0 = opts.seed ?? 1;
  // THE STREAMS (E1b): set at the top of each game. `gameRand` draws the shuffles, the mulligans and the forced card's slot; `policyRand` the policy's random picks (the fetch's pool offset, the fetched land taken from the library).
  const runRand = opts.streams === "run" ? rng(seed0) : undefined;
  let gameRand: () => number = runRand ?? (() => 0);
  let policyRand: () => number = runRand ?? (() => 0);
  const heldMode = opts.holdUp === "held";
  const castFlag = opts.castTriggerMana === true;
  if (castFlag && (opts.pay === "ledger" || opts.e2Trace !== undefined || opts.commitChecks === true || opts.commitCounter === true)) throw new Error("simulateLegacy: castTriggerMana is asked of the pool arm only (no ledger arm, no e2 trace, no commit counters)");
  const scaleFlag = opts.scalingLiteral === true;
  // Hindsight taps too: which source a payment of the turn tapped (`scaleTapsNow`) and the step-by-step order search (`scaleOrdered`) replay the turn as committed taps do, and a hindsight check may re-choose every tap.
  if (scaleFlag && (opts.pay === "ledger" || opts.taps === "hindsight" || opts.e2Trace !== undefined || opts.commitChecks === true || opts.commitCounter === true)) throw new Error("simulateLegacy: scalingLiteral is asked of the pool arm under committed taps only (no ledger arm, no hindsight taps, no e2 trace, no commit counters)");
  /** THE ACTIVATIONS (#1993; owner rulings 2026-12-21): the pilot uses the activated abilities of a card's plan in WINDOW 1, before the spells (`ActSpec.window`): ramp that gives up no mana source, then draws that cost no mana; and in WINDOW 2, after them, everything else with the mana left, cheapest first, the minor effects (a scry, a counter, life, a mill, a proliferate) last.
   *  CEILING: only the product's payment check knows an ability's {T}, a step of the committed payments (`tapStep`), so the reference arms (ledger pay, hindsight taps, the E2 trace, the commit counters) use no activated ability: their games are those of a pilot who never activates one, and with a trace or a counter on, a deck that holds one plays another game than without. A card's other clauses run in every arm, a half card's too, and a spell's extra cost is paid in every arm. Their not-run list (`reportUnhandled`) does not say so: `plan` declines nothing there, and an activation it never sees reads as handled. */
  const actsPlayed = opts.pay !== "ledger" && opts.taps !== "hindsight" && opts.e2Trace === undefined && opts.commitChecks !== true && opts.commitCounter !== true;
  /** L1: the cast-trigger lines of each slot that has any (beside the slot, not a field of it: the slot's field count only falls, `deckslot-fields.test.ts`). Empty when the flag is off. */
  const castDefs = new Map<DeckSlot, CastTrigDef[]>();
  if (heldMode && (opts.pay === "ledger" || opts.taps === "hindsight" || opts.e2Trace !== undefined || opts.commitChecks === true || opts.commitCounter === true)) throw new Error('simulateLegacy: holdUp "held" is asked of committed taps under pay "pool" only (no ledger arm, no hindsight, no e2 trace, no commit counter)');
  /** The numeric hold-up; 0 under "held", where every site reads `reserveNow()` instead. */
  const holdUp: number = heldMode ? 0 : (opts.holdUp as number | undefined) ?? 0;
  // THE PAYMENT CHECK (E2). EVERY PAYMENT SITE BELOW IS IN THE TURN'S MAIN PHASE (accelerants, fixers, investments, draw and tutor casts, engine activations, rituals, plain spells and the commander burst are all cast or activated at main-phase priority; none is in an upkeep or an end step), so they share ONE pool and every step carries the default phase 0.
  // THE E2 TRACE (`E2Game`): per game, off unless `e2Trace` is set. With it set each check is asked of BOTH arms (`split`, `ledgerOnly`), the answer returned is the chosen arm's, and the games' memos are cleared at the top of each game so that no verdict computed in another game hides an event from this one.
  const rec = opts.e2Trace !== undefined;
  // `memoCheck` reaches the payment checker's own memo too (`pipsCheck`, pay.ts): on for this run, and as it was once the run returns.
  const pipsWas = pipsCheck.on;
  if (opts.memoCheck) pipsCheck.on = true;
  /** `memoCheck`: a recomputed answer must equal the stored one. */
  const stale = (memo: string, key: string, was: unknown, now: unknown): void => { if (JSON.stringify(was) !== JSON.stringify(now)) throw new Error(`goldfish: stale ${memo} memo hit: stored ${JSON.stringify(was)}, recomputed ${JSON.stringify(now)}, key ${key}`); };
  const e2 = { differing: 0, float: 0, unexplained: 0, ledgerOnly: 0, offPhase: false, holdFloat: 0, planMismatch: 0, replays: 0, replayMs: 0, commitRefused: 0, keeperDropped: 0, timingCards: 0, keeperHeld: 0, plainTurns: [] as number[], fastTurns: [] as number[], castableTurns: [] as number[], turn: 0, where: undefined as string | undefined };
  /** A hold board `holdOf` filtered, and the board it came from (the trace's `holdFloat` asks the check again on the original). */
  const heldFrom = new WeakMap<readonly PaySource[], readonly PaySource[]>();
  /** An end-of-turn board a keeper changed (`endBoard`), and the board with every floating source stripped as the ledger arm has it: the trace's `keeperHeld` asks the check again on the stripped one. */
  const strippedOf = new WeakMap<readonly PaySource[], readonly PaySource[]>();
  type Hold = { board: readonly PaySource[]; mana: number };
  const numHold = (h: HoldSpec): Hold => { if ("costs" in h) throw new Error("legacy: a cost-set hold reached a check that takes a number"); return h; };
  const multiUnit = (x: PaySource): boolean => x.mana >= 2 || (x.bonus?.length ?? 0) > 0;
  /** The pool's answer to a check ON THE TRACE'S BEHALF, with the plan it found (plan output on). With no fault planted the verdict is pinned equal to the plain call's (`planMismatch`). `where` says which kind of ask it is, for a planted fault (`e2Fault`). */
  const traced = (steps: readonly PoolStep[], hold: Hold, where: "asked" | "old" | "sep", plain: boolean | undefined): { v: boolean; plan?: Plan } => {
    const f = opts.e2Fault;
    const on = f !== undefined && ((f.on ?? "asked") === "all" || (f.on ?? "asked") === where);
    const o: { out?: Plan } = {};
    const v = poolPayable(steps, hold, { plan: o, ...(on && f.fault !== undefined ? { fault: f.fault } : {}) });
    if (on && f.force !== undefined) return { v: f.force };
    if (!on && v !== (plain ?? poolPayable(steps, hold))) e2.planMismatch++;
    return o.out !== undefined ? { v, plan: o.out } : { v };
  };
  /** Does the pool's plan for this check replay as legal under CR 106.4 (`pay-replay.ts`)? Returns how many units it carried between payments, or -1 when it does not replay. */
  const replayed = (steps: readonly PoolStep[], hold: Hold, r: { v: boolean; plan?: Plan }): number => {
    if (!r.v || r.plan === undefined) return -1;
    const t0 = performance.now();
    const res = replayPlan(steps, hold, r.plan);
    e2.replays++; e2.replayMs += performance.now() - t0;
    return res.bad === undefined ? res.carried : -1;
  };
  /** The pool with ONE PHASE PER PAYMENT (`sepPayable`, `pay-sep.ts`: the same answer as `poolPayable` on phases 0,1,2,..., by a DP over the tapped set; the pool's own search explodes on a real board of 16 sources and 7 payments). `e2Fault` on "sep"/"all" can force its verdict; a solver `fault` has nothing to plant in it and is not applied. */
  const sepAnswer = (steps: readonly PoolStep[], hold: Hold): boolean => {
    const f = opts.e2Fault;
    const w = f?.on ?? "asked";
    if (f !== undefined && f.force !== undefined && (w === "all" || w === "sep")) return f.force;
    return sepPayable(steps, hold);
  };
  /** FLOAT, proven: a plan that replays as legal and carries mana between payments, and the pool with one phase per payment says no. */
  const floatProven = (steps: readonly PoolStep[], hold: Hold, r: { v: boolean; plan?: Plan }): boolean =>
    replayed(steps, hold, r) > 0 && !sepAnswer(steps, hold);
  const committedTaps = opts.taps !== "hindsight" && opts.pay !== "ledger";
  const payCheckBase: (steps: readonly PoolStep[], hold: HoldSpec) => boolean = committedTaps && !rec ? committedPayable : !rec
    ? (opts.pay === "ledger" ? (steps, hold) => turnPayable(steps, numHold(hold)) : (steps, hold) => poolPayable(steps, numHold(hold)))
    : (steps, holdIn) => {
      const hold = numHold(holdIn);
      const real = poolPayable(steps, hold);
      const l = turnPayable(steps, hold);
      // THE CHECK THE LEDGER ARM WOULD HAVE ASKED. The pool arm's boards differ from the ledger arm's in two places: the hold board with floating mana taken off (`holdOf`; the ledger arm keeps it) and the end-of-turn board a mana keeper kept floating mana on (`endBoard`; the ledger arm strips it).
      const heldBack = heldFrom.get(hold.board);
      const origOf = (b: readonly PaySource[]): readonly PaySource[] => strippedOf.get(b) ?? b;
      const altSteps = steps.map((x) => (strippedOf.has(x.board) ? { ...x, board: strippedOf.get(x.board)! } : x));
      const altHold: Hold = { board: origOf(heldBack ?? hold.board), mana: hold.mana };
      const sameBoards = altHold.board === hold.board && altSteps.every((x, i) => x === steps[i]);
      const viaKeeper = strippedOf.has(hold.board) || (heldBack !== undefined && strippedOf.has(heldBack)) || altSteps.some((x, i) => x !== steps[i]);
      const lOld = sameBoards ? l : turnPayable(altSteps, altHold);
      const A = traced(steps, hold, "asked", real);
      if (A.v !== lOld) {
        e2.differing++;
        const bad = (why: string): void => { e2.unexplained++; if (!A.v) e2.ledgerOnly++; e2.where ??= `T${e2.turn}: ${steps.length} steps (pips ${steps.map((x) => x.pips.join(".")).join(" / ")}), hold-up ${hold.mana} on ${hold.board.length} sources, pool ${A.v}, ledger on its boards ${lOld}: ${why}`; };
        if (A.v) {
          if (sameBoards) { if (floatProven(steps, hold, A)) e2.float++; else bad("a yes whose plan does not replay as legal carrying mana, or one phase per payment also says yes"); }
          else {
            const P = traced(altSteps, altHold, "old", undefined);
            if (!P.v) { if (viaKeeper && replayed(steps, hold, A) >= 0) e2.keeperHeld++; else bad("a yes on the changed board that does not replay as legal"); }
            // The yes the sim ships is A's, on the pool arm's boards: its own plan must replay there too, or P's float on the ledger arm's (larger) boards proves nothing about it (round-5 review).
            else if (replayed(steps, hold, A) >= 0 && floatProven(altSteps, altHold, P)) e2.float++;
            else bad("a yes whose own plan does not replay as legal on its boards, or on the ledger arm's boards a plan that does not replay as legal carrying mana, or one phase per payment also says yes");
          }
        } else if (sameBoards) bad("the ledger says yes and the pool no");
        else {
          const P = traced(altSteps, altHold, "old", undefined);
          if (heldBack !== undefined && hold.mana > 0 && replayed(altSteps, altHold, P) >= 0) e2.holdFloat++;
          else bad("a no on the changed board that is not a hold-up floating source lost");
        }
      }
      else if (opts.e2Sample && (steps.some((x) => x.board.some(multiUnit)) || hold.board.some(multiUnit))) opts.e2Sample(steps, hold, A.v);
      // Traced and committed: the trace's own counters (the pool's plans against the ledger) still run, as a record of what hindsight would say; the game is answered by committed taps.
      return committedTaps ? committedPayable(steps, hold) : opts.pay === "ledger" ? l : real;
  };
  // THE STRICTER COMMIT COUNTER (`LegacyOptions.commitChecks`): every check also asked of committed taps. A shadow: the verdict returned is `payCheckBase`'s. Off, `payCheck` is `payCheckBase` itself.
  const ccOn = opts.commitChecks === true && opts.commitTrace !== undefined;
  const cc = { checks: 0, differing: 0, reverse: 0 };
  let payCheck: (steps: readonly PoolStep[], hold: HoldSpec) => boolean = !ccOn ? payCheckBase : (steps, hold) => {
    const v = payCheckBase(steps, hold);
    cc.checks++;
    const c = committedPayable(steps, hold);
    if (v && !c) cc.differing++; else if (!v && c) cc.reverse++;
    return v;
  };
  const flushCc = (trial: number): void => { if (ccOn) { opts.commitTrace!({ trial, checks: cc.checks, differing: cc.differing, reverse: cc.reverse, flagged: cc.differing > 0 }); cc.checks = 0; cc.differing = 0; cc.reverse = 0; } };
  // TIES (E1b; spec section 4 row E1b and section 2.6 item 4; owner ruling M4, "TIES: a separate random policy stream"). Where the policy's keys tie, the order among the tied candidates is a uniformly random order drawn from the game's POLICY stream, never hand order (which is the shuffle, i.e. the
  // game stream). Under `streams: "run"` nothing is drawn and the first tied candidate wins as it always did: that scheme is the old-scheme reference and stays byte for byte what it was.
  // THE BOTTOMING ORDER'S TIES (`bottomingIndex`, goldfish.ts: a land when the hand holds five or more, else the costliest nonland, the first of equals) are broken by a per-game RANK on every card: one number from the policy stream, drawn the first time the card is a candidate for
  // bottoming and kept for the rest of the game (`policy.ts`, reset at the top of each game). The end-of-turn peek (`post`) and the next cleanup read the same ranks, so they cut the same cards; neither draws a fresh number per call. Under "run" it is `bottomingIndex` itself.
  // (`policy.ts`: `discardIndex`; the ranks are the policy's, forgotten by `newGame`.)
  const tiePick = <T,>(ties: readonly T[]): T => (ties.length < 2 || runRand !== undefined ? ties[0]! : ties[Math.floor(policyRand() * ties.length)]!);
  /** `xs` in a uniformly random order from the policy stream (Fisher-Yates); unchanged under `"run"`. The first of a tied set in this order is a uniform pick from the set. */
  const policyShuffled = <T,>(xs: readonly T[]): T[] => {
    const a = xs.slice();
    if (runRand !== undefined) return a;
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(policyRand() * (i + 1)); [a[i], a[j]] = [a[j]!, a[i]!]; }
    return a;
  };
  // THE CHEAPEST NONLAND settles every mana-value restriction at once: mana that may be spent only at
  // value N or greater is worth its face in a deck holding nothing below N (roadmap O1).
  const cheapest = Math.min(Infinity, ...deck
    .filter((dc) => !countsAsLand(dc.card))
    .map((dc) => dc.card.manaValue ?? 0));
  // THE NO-OPPONENTS PRESET'S OPT-INS (rebuild unit 4.2): each defaults off, and off is the frozen path byte for byte.
  // THE ANSWER KINDS ARE THE CALLER'S, because the module that reads them (`sim/held-answers.ts`: the build roles and the interaction kinds) imports `build.ts`, whose report sorts use `localeCompare`, and the
  // entry's import graph is held free of that (`sim/transcendental.test.ts`, unit 4.1). Asking for plain-spell casting without them would cast every answer silently, so it is refused.
  if (opts.answers === undefined || opts.protection === undefined) throw new Error("simulateLegacy: it needs `answers` and `protection`, the names of the cards with an answer kind and of the protection spells (sim/held-answers.ts)");
  const dnOn = opts.doNothing !== undefined;
  const hmOn = opts.heldManaUp !== undefined;
  const liOn = opts.landsInHand !== undefined;
  const ncOn = opts.neverCastable !== undefined;
  const heldAnswers: ReadonlySet<string> = opts.answers ?? new Set<string>();
  const heldProtection: ReadonlySet<string> = opts.protection ?? new Set<string>();
  const slots: DeckSlot[] = deck.map((dc) => {
    const isLand = countsAsLand(dc.card);
    return {
      name: dc.card.name,
      manaValue: dc.card.manaValue ?? 0,
      typeLine: dc.card.typeLine ?? "",
      isLand,
      // A SPLIT CARD'S JOINED COST IS NOT A COST ANYONE PAYS — see `split-cost.ts`. Identical to
      // `manaCost` for every other card, and `costKey` follows it so the memo cannot key two
      // different costs to one answer.
      cost: isLand ? null : parseCost(castableManaCost(dc.card), true),
      costKey: castableManaCost(dc.card) ?? "",
    };
  });
  // THE POLICY'S MARKS OF EVERY CARD (E4f, `policy.ts`): accelerant and held, once per deck, beside the slots and not in them. PROTECTION IS HELD WHATEVER ITS TYPE (D1 P6: never cast under this preset, equipment and auras included); an ANSWER only as an instant or a sorcery (owner 2026-11-29).
  const marks = markDeck(deck, (i) => slots[i]!.isLand, alsoPrice ?? [], { gateDeck, vanillaUnread, answers: heldAnswers, protection: heldProtection });
  const marksOf = new Map<DeckSlot, CardMarks>();
  slots.forEach((sl, i) => marksOf.set(sl, marks.library[i]!));
  // H1: THE HELD INSTANTS under `holdUp: "held"` (the slots of held cards whose front face is an Instant, as `held` reads it): the cards that reserve mana. A held sorcery, or a held protection spell that is not an instant, reserves nothing. Empty otherwise.
  const heldInstants = new Set<DeckSlot>();
  const share = opts.share;
  if (heldMode || share !== undefined) deck.forEach((dc, i) => { if (marksOf.get(slots[i]!)!.held !== undefined && /\binstant\b/i.test(frontTypeLine(dc.card.typeLine, dc.card.layout, dc.card.keywords)) && instantManaCost(dc.card) !== undefined) heldInstants.add(slots[i]!); });
  /** WHAT A HELD CARD OF TWO HALVES IS HELD FOR (#2141): the price of its instant, where the cheaper half, which every other question reads (`DeckSlot.cost`), is not one (Hypnotic Sprite // Mesmeric Glare). `half`: the card as that half alone, for what a reducer takes off it. */
  const heldHalves = new Map<DeckSlot, { cost: Cost; half: DeckCard; less: Map<number, Cost> }>();
  deck.forEach((dc, i) => {
    const price = marksOf.get(slots[i]!)!.held === undefined ? undefined : instantManaCost(dc.card), cost = price === undefined || price === castableManaCost(dc.card) ? null : parseCost(price, true);
    if (cost !== null) heldHalves.set(slots[i]!, { cost, half: { ...dc, card: { ...dc.card, manaCost: price!, layout: "normal" } } as DeckCard, less: new Map() });
  });
  const nonlands = slots.filter((s) => !s.isLand);
  // THE MARKING (unit 4.5d): under `castPlainSpells`, the names of the unread cards (the commanders too) and of the unread lands that were read by type line (they tap off their basic land types). Absent when no card is unread, so every earlier result is what it was. Code-unit order.
  const unreadCards = vanillaUnread ? [...new Set([...deck, ...(alsoPrice ?? [])].filter(isUnreadCard).map((dc) => dc.card.name))].sort() : [];
  const unreadMark = unreadCards.length === 0 ? undefined : {
    cards: unreadCards,
    landsByType: [...new Set(deck.filter((dc) => isUnreadCard(dc) && countsAsLand(dc.card) && colourMaskOf(dc, gateDeck, true, true) !== 0).map((dc) => dc.card.name))].sort(),
  };
  // AN EXTRA IS PRICED, AND IF IT MAKES MANA IT IS ALSO PLAYED. These rows used to be cost-only --
  // `accelerant: null`, `output: 1`, `colors: 0` -- which is why a mana-producing COMMANDER
  // contributed nothing to the board it is guaranteed to be on (roadmap O1). They now read the same
  // derived mana lines a library slot does; what stays different is that it starts in the command zone (`startsInCommand`), so the commander never
  // enters the `payableShare` denominator of a deck it is not in.
  const extras: DeckSlot[] = (alsoPrice ?? []).map((dc) => {
    return {
      name: dc.card.name,
      manaValue: dc.card.manaValue ?? 0,
      typeLine: dc.card.typeLine ?? "",
      isLand: false,
      cost: parseCost(castableManaCost(dc.card), true),
      costKey: castableManaCost(dc.card) ?? "",
    };
  });
  extras.forEach((sl, i) => marksOf.set(sl, marks.commanders[i]!));
  /** Each commander's printed cost, and its cost with the tax of each earlier cast (`taxed`). */
  const printedOfCommander = new Map(extras.map((e) => [e, e.cost] as const)), taxCosts = new Map<DeckSlot, Cost[]>();
  const priced = [...nonlands, ...extras];
  /** L1: does any card of the deck or its commanders carry a cast-trigger line the model reads? With none every cast-trigger path below is skipped and the game is the flag-off game. */
  if (castFlag) {
    deck.forEach((dc, i) => { if (!slots[i]!.isLand) { const { defs } = readCastTriggers(dc); if (defs.length > 0) castDefs.set(slots[i]!, defs); } });
    (alsoPrice ?? []).forEach((dc, i) => { const { defs } = readCastTriggers(dc); if (defs.length > 0) castDefs.set(extras[i]!, defs); });
  }
  const castOn = castDefs.size > 0;
  /** L2: the scaling taps this deck reads literally, beside the slot (not a field of it: `deckslot-fields.test.ts`). Empty when the flag is off. The facts a count reads of a permanent that its `Perm` does not carry (colours, mana symbols) are kept per `Perm`, for the permanents of cards that are read. */
  const scaleDefs = new Map<DeckSlot, ScaleRead>();
  const permFacts = new WeakMap<Perm, PermFacts>();
  if (scaleFlag) {
    const read = (dc: DeckCard, sl: DeckSlot): void => { const { def } = readScaling(dc, gateDeck); if (def !== undefined) scaleDefs.set(sl, { def, old: deckDefs0(dc) }); };
    const deckDefs0 = (dc: DeckCard): number => manaOutput(dc, gateDeck, true).amount;
    deck.forEach((dc, i) => read(dc, slots[i]!));
    (alsoPrice ?? []).forEach((dc, i) => read(dc, extras[i]!));
  }
  const scaleOn = scaleDefs.size > 0;
  // A deck that reads a scaling tap literally asks its checks with the hindsight pre-check counted only (`committedPayableCounted`, the same verdict: #2027). Only where the check is `committedPayable` itself (the flag needs the pool arm under committed taps with no trace and no counter).
  if (scaleOn && payCheck === committedPayable) payCheck = committedPayableCounted;
  const factsFor = (p: Perm): PermFacts | undefined => permFacts.get(p);
  const kindCache = new Map<string, number>();
  const kindsOfSlot = (c: DeckSlot): number => { let k = kindCache.get(c.typeLine); if (k === undefined) { k = kindsOf(c.typeLine); kindCache.set(c.typeLine, k); } return k; };
  // THE COMPILED DECK (E4a, E4b; compile.ts), once per deck: the mana ability of every card and commander, the enters-tapped replacement of every land, the activation of every fetchland, the pool of every fetch spell and the effects a spell has as it resolves (E4c: a ritual's mana, a tutor's search, the lands a fetch spell puts into the hand).
  // E5b T4: A CARD'S DRAW, SEARCH AND PUT HAPPEN ONLY THROUGH THE CLAUSE ENGINE: `compileDefs` reads no draw, tutor or land-to-hand extractor of the frozen goldfish, so no def carries a draw, a tutor or a land-to-hand effect. What stays on its own path (E5b does not replace it): mana, E4a, the fetchland's activation.
  const deckDefs = compileDefs(deck, slots, opts.landsUntapped === true, { gateDeck, cheapest, vanillaUnread, landColours: opts.landColours }, { cards: alsoPrice ?? [], slots: extras });
  // `fx` is written when the records are done (`slotFx`, below); nothing asks for it before.
  for (const [s, def] of deckDefs.of) { const read: SlotRead = { perm: def.perm, mana: def.manaAbilities[0]!, fx: PLAIN_FX, inst: heldInstants.has(s), loss: undefined, later: undefined, cell: -1, late: NEVER, cycler: undefined, seen: -1 }; Object.defineProperty(s, SLOT_READ, { value: read }); }
  const manaOf = (s: DeckSlot): ManaAbility => readOf(s).mana;
  // The facts of EVERY permanent a count may meet (devotion and colours read the other cards' mana costs), only when a card of the deck is read.
  if (scaleDefs.size > 0) {
    deck.forEach((dc, i) => { const p = deckDefs.of.get(slots[i]!)!.perm; if (p !== null) permFacts.set(p, factsOf(dc)); });
    (alsoPrice ?? []).forEach((dc, i) => { const p = deckDefs.of.get(extras[i]!)!.perm; if (p !== null) permFacts.set(p, factsOf(dc)); });
  }
  /** THE PERMANENT A CARD IS ONCE IT ENTERS (E4e, the def's `perm`: CR 110.1), for a site that has no def of the card in hand already. */
  const permAt = (s: DeckSlot): Perm | null => readOf(s).perm;
  /** ... and what it becomes as it is CAST: an instant or a sorcery with a land on its back (Silundi Vision) has only its front on the stack (CR 712.8c), so it goes to the graveyard. */
  const castPerm = (s: DeckSlot): Perm | null => (s.isLand && /\b(?:Instant|Sorcery)\b/.test(s.typeLine.split("//")[0]!) ? null : permAt(s));
  /** DOES THE CARD START IN THE COMMAND ZONE (E4e, the def's `startsInCommand`: CR 408.3, 903.6)? The commanders are few (one, or two partners), so a card is asked by identity, with no lookup; a deck with no commander asks nothing. */
  const commanders: DeckSlot[] = [];
  for (const [s, def] of deckDefs.of) if (def.startsInCommand) commanders.push(s);
  const isExtra: (s: DeckSlot) => boolean = commanders.length === 0 ? () => false
    : commanders.length === 1 ? ((e0) => (s) => s === e0)(commanders[0]!)
    : commanders.length === 2 ? ((e0, e1) => (s) => s === e0 || s === e1)(commanders[0]!, commanders[1]!)
    : ((set) => (s) => set.has(s))(new Set(commanders));
  // E5b T2, T4: THE COMPILED CLAUSES. Per card of the library and per commander, `planCard` says which clauses the engine runs (a card is run WHOLE or not at all) and why each other is not; the engine subscribes and resolves exactly the plan's `run`,
  // and the report's not-run list (`unhandled.ts`) is read off the same plans, so the two cannot disagree. A card's draw, search and put happen ONLY through these clauses (`compileDefs` reads none of the extractors): no mask, no second path. `searchPools` are the library cards each search step may find.
  // A COMMANDER (#1985) runs its TRIGGERED clauses like a library card's: they subscribe as it enters (cast from the command zone, or from the hand for an accelerant commander) and go as it leaves (`leave`, including the return to the command zone). Its spell clauses do not apply (`planCard`).
  const spellDefs = new Map<DeckSlot, ClauseDef[]>();
  const trigDefs = new Map<DeckSlot, ClauseDef[]>();
  const searchPools = new Map<object, { pool: Set<DeckSlot>; names: Set<string>; /** The cards of each kind, where the search finds one for each (`ClauseStep.each`). */ each?: Set<DeckSlot>[] }>();
  /** The activated clauses the pilot may use, by card. */
  const actDefs = new Map<DeckSlot, ActSpec[]>();
  /** The activated clauses of a card's plan the pilot never uses, by card name and clause, each with the not-run list's reason (`joinUnhandled`). Written only where `plan` declines one, so the list and the pilot cannot disagree. */
  const declined = new Map<string, Map<number, string>>();
  const declineClause = (dc: DeckCard, clause: number, reason: string): void => { const m = declined.get(dc.card.name); if (m === undefined) declined.set(dc.card.name, new Map([[clause, reason]])); else m.set(clause, reason); };
  const decline = (dc: DeckCard, d: ClauseDef, reason: string): void => declineClause(dc, d.clause, reason);
  /** The cards with a mandatory additional cost, held ones too, each with its printed card and the clauses its plan runs. */
  const spellCosts = new Map<DeckSlot, { cost: SpellCost; dc: DeckCard; run: readonly ClauseDef[] }>();
  const slotFacts = new Map<DeckSlot, ObjectFacts>();
  /** The land types of a land card: its subtypes (CR 205.3i). Asked of the basic lands alone. */
  const landTypesOf = (c: DeckSlot): readonly string[] => slotFacts.get(c)!.subtypes;
  /** The facts of a card for an object test; it is `src` itself when the question is about it ("another", "this"). */
  const factsAs = (c: DeckSlot, src: DeckSlot | null): ObjectFacts => { const f = slotFacts.get(c)!; f.isSelf = c === src; return f; };
  /** SPEED (#1993): DOES `c` SATISFY `f`, as a card or a token that is not the one asking? What is read of either is written before the first game and is the same all run (`slotFacts`: the printed card, no counter and no tap), so the answer is kept for the run and nothing makes it stale. `tokenCheck` asks each again. */
  const fitsOf = new Map<SubjectFilter, Map<DeckSlot, boolean>>();
  const fits = (f: SubjectFilter, c: DeckSlot): boolean => {
    let m = fitsOf.get(f);
    if (m === undefined) fitsOf.set(f, (m = new Map()));
    let yes = m.get(c);
    if (yes === undefined) m.set(c, (yes = objectSatisfies(f, factsAs(c, null))));
    else if (tokenCheck.on && yes !== objectSatisfies(f, factsAs(c, null))) throw new Error(`legacy: ${c.name} was kept as ${yes ? "one" : "none"} of ${JSON.stringify(f)} and is not`);
    return yes;
  };
  /** THE CARDS AS THEY STAND ON OUR BOARD (`standing`), each read when it is first asked: "each creature we control" is what is a creature now, and a changeling is each kind of one (#2127). A token is what it was made as (`tokenFacts`), so `fits` answers for it. */
  const standOf = new Map<DeckSlot, ReturnType<typeof standing>>(), dcOf = new Map<DeckSlot, DeckCard>([...deck.map((dc, i) => [slots[i]!, dc] as const), ...(alsoPrice ?? []).map((dc, i) => [extras[i]!, dc] as const)]);
  const standOfCard = (c: DeckSlot): ReturnType<typeof standing> => { let s = standOf.get(c); if (s === undefined) standOf.set(c, (s = standing(dcOf.get(c)!, slotFacts.get(c)!))); return s; };
  /** IS THE CARD ONE OF THESE WHILE IT IS A CARD IN THE LIBRARY OR THE HAND, for a search, a look or a land put from the hand? There it is its front face alone (CR 712.6a: one with a land on its back is no land card, though it is played as that land) and a changeling is every creature type (CR 702.73a): `cardFacts`, read when first asked. Nothing of it changes in a run, so the answer is kept. */
  const LAND_CARD = { type: "land" } as SubjectFilter;
  const libraryFacts = new Map<DeckSlot, ObjectFacts>(), libraryFits = new Map<SubjectFilter, Map<DeckSlot, boolean>>();
  const factsInLibrary = (c: DeckSlot): ObjectFacts => { let f = libraryFacts.get(c); if (f === undefined) libraryFacts.set(c, (f = cardFacts(dcOf.get(c)!))); return f; };
  const fitsAsCard = (f: SubjectFilter, c: DeckSlot): boolean => {
    let m = libraryFits.get(f);
    if (m === undefined) libraryFits.set(f, (m = new Map()));
    let yes = m.get(c);
    if (yes === undefined) {
      m.set(c, (yes = objectSatisfies(f, factsInLibrary(c))));
    }
    return yes;
  };
  /** The cards that are a creature only after some spells of ours, and for each the spells cast since it last entered. */
  const slow = new Set([...dcOf].filter(([, dc]) => "casts" in (creatureWhile(dc) ?? {})).map(([c]) => c)), castSince = new Map<DeckSlot, number>();
  const nowOf = new Map<SubjectFilter, Map<ObjectFacts, boolean>>();
  const fitsNow = (f: SubjectFilter, c: DeckSlot, src: DeckSlot | null): boolean => {
    const s = standOfCard(c), w = s.whilst;
    let is = s.facts;
    if (w !== undefined) {
      let n = 0;
      if ("graveyard" in w) n = game.graveyard.length;
      else if ("casts" in w) n = castSince.get(c)!;
      else for (const q of game.battlefield) if (q.card !== null) for (const m of standOfCard(q.card).symbols) if ((w.mask & m) !== 0) n++;
      if (n >= ("graveyard" in w ? w.graveyard : "casts" in w ? w.casts : w.least)) is = s.met;
    }
    if (c === src) { is.isSelf = true; const yes = objectSatisfies(f, is); is.isSelf = false; return yes; }
    // SPEED: kept for the run as `fits` keeps its own: what a card is, in either of its two states, is written once.
    let m = nowOf.get(f);
    if (m === undefined) nowOf.set(f, (m = new Map()));
    let yes = m.get(is);
    if (yes === undefined) m.set(is, (yes = objectSatisfies(f, is)));
    else if (tokenCheck.on && yes !== objectSatisfies(f, is)) throw new Error(`legacy: ${c.name} was kept as ${yes ? "one" : "none"} of ${JSON.stringify(f)} and is not`);
    return yes;
  };
  deck.forEach((dc, i) => slotFacts.set(slots[i]!, factsOfCard(dc)));
  // The commanders emit cast and enters events too, so a filtered clause of the library meets them: they need facts as well.
  (alsoPrice ?? []).forEach((dc, i) => slotFacts.set(extras[i]!, factsOfCard(dc)));
  // A card object the deck holds at two slots is planned afresh for the second: the plan's step objects key `searchPools`, whose pool is per slot (it leaves the searching slot out), so two slots must not share one plan.
  const plannedHere = new Set<DeckCard>();
  /** The clauses the engine runs of each card (`own-text.ts` reads the others). */
  const ranOf = new Map<DeckSlot, ReadonlySet<number>>();
  /** The colours of the commanders' colour identity, together (CR 903.4), or undefined with no commander. */
  const commanderColours = alsoPrice === undefined || alsoPrice.length === 0 ? undefined : new Set(alsoPrice.flatMap((dc) => dc.card.colorIdentity ?? [])).size;
  /** The colours a deck like this one can spend on a spell. */
  const coloursOfDeck = commanderColours === undefined ? LEAST : Math.max(1, commanderColours);
  /** The life a cost asks for. */
  const lifeOf = (x: ExtraCost): number => (x.life === "commander-colors" ? commanderColours! : x.life ?? 0);
  const deaths = deathsOf([...readIn, ...(pricedIn ?? [])]);
  /** HALF CARDS: the cards with a skipped trigger that waits for a death, by whether it watches the card itself; null when none does. A death it would have heard stops the run (`leave`): the proof that let the clause be skipped is then wrong, and a skipped trigger must never be one that fired. */
  let deathWatch: Map<DeckSlot, boolean> | null = null;
  /** A MANA SOURCE: a land, a card with a mana ability, a tap bonus, a landfall or cast trigger that adds mana, a colour fixer. */
  const makesOrFixes = (dc: DeckCard, slot: DeckSlot): boolean => { const cd = deckDefs.of.get(slot)!; return countsAsLand(dc.card) || dc.tags?.units?.some((u) => u.mana === true) === true || cd.triggeredMana.length > 0 || cd.triggers.length > 0 || cd.statics.length > 0 || castDefs.has(slot); };
  /** THE LANDS THAT CAN MAKE MORE THAN ONE MANA, read off their mana lines as printed and not off what the engine counts (it counts a bounce land for one): a tap that nets two or more (Gruul Turf, Ancient Tomb; Temple of the False God, whatever it makes now), or that counts something (Gaea's Cradle). A line that makes Treasure counts too (Treasure Vault). A filter land nets one. */
  const bigLands = new Set<DeckSlot>();
  deckIn.forEach((dc, i) => { if (countsAsLand(dc.card) && cardLines(dc).some((l) => l.source !== "fetch" && (l.net > 1 || l.amount.scales !== null))) bigLands.add(slots[i]!); });
  /** The lands with an ability that draws (War Room, Fiery Islet): never given up as a trigger resolves (`payLand`). A spell's land is picked without this (`landsPaid`), as it was. */
  const drawLands = new Set<DeckSlot>();
  deckIn.forEach((dc, i) => { if (countsAsLand(dc.card) && dc.tags?.units?.some((u) => u.kind === "activated" && u.steps.some((x) => x.op === "draw"))) drawLands.add(slots[i]!); });
  /** A CARD THE PILOT NEVER SACRIFICES FOR A COST, whatever its mana value: a mana source (`makesOrFixes`), one with any ability that adds mana, whatever its kind and read or not (Wall of Roots, Servant of the Conduit, Priest of Forgotten Gods), and one whose static ability makes a class of spells you cast cost less (Ruby Medallion, Etherium Sculptor; Helm of Awakening, which does it for everybody), which saves the mana a source would make. Spells aimed at the card itself are none we cast (Spellwild Ouphe). A tax is no such ability, nor is a reduction of what an ability costs (an equip, Biomancer's Familiar). */
  const keptFromCosts = (dc: DeckCard, slot: DeckSlot): boolean => makesOrFixes(dc, slot)
    || dc.tags?.units?.some((u) => [...u.steps, ...(u.modes?.modes.flat() ?? [])].some((s) => s.op === "add-mana")) === true
    || (/\bspells?\b[^.\n]*\bless to cast\b/i.test(dc.card.oracleText ?? "") && dc.tags?.abilities.some((a) => a.kind === "static" && a.effect?.kind === "cost-reduction" && (a.effect.subject?.control === "you" || a.effect.subject?.control === "any") && a.effect.subject.type !== undefined && a.effect.subject.targets?.self !== true) === true);
  /** The counters a card enters with that its abilities pay with (`ClausePlan.enters`). */
  const entersOf = new Map<DeckSlot, Readonly<Record<string, number>>>();
  const noCounter = [...readIn, ...(pricedIn ?? [])].some((dc) => /^Counters can't be put on artifacts, creatures, enchantments, or lands\.$/m.test(dc.card.oracleText ?? ""));
  /** The cards of the deck that make our spells cost less while they are out (`cost-reducer.ts`). */
  const cutsOf = new Map<DeckSlot, CostCut[]>();
  /** The cards that skip our draw step while they are out (`ClauseDef.skips`). */
  const skippers = new Set<DeckSlot>();
  /** The cards that may be cast for less than they print, by their own words: the cost says nothing of how far they are from being cast. Asked only where a card of the hand is given up by it. */
  let forLess: ReadonlySet<DeckSlot> | undefined;
  const costsLess = (c: DeckSlot): boolean => (forLess ??= new Set(deck.flatMap((dc, i) => (OWN_DISCOUNT.test(dc.card.oracleText ?? "") ? [slots[i]!] : [])))).has(c);
  /** The spells that exile themselves as they resolve (`SPELL_EXILED`, `ClauseDef.exiled`). */
  const exilesItself = new Set<DeckSlot>();
  /** The spells we cast a second time at our next upkeep (`ClauseDef.rebound`). */
  const rebounds = new Set<DeckSlot>();
  const plan = (dc: DeckCard, slot: DeckSlot, i: number, commander: boolean, printed: DeckCard): void => {
    const again = plannedHere.has(dc); plannedHere.add(dc);
    const pl = dc.tags === null ? undefined : (again ? planCard : planKept)(dc, commander, deckDefs.of.get(slot)!.replacements.find((r) => r.kind === "enters-tapped")?.cond.template, deaths);
    // A card with no card form has no plan, and its cost is one nobody read: it waits (Main Event Horizon). `dc` is played as a blank (`unreadVanilla`), so its own words are asked.
    if (pl !== undefined) ranOf.set(slot, pl.ran);
    const cost = pl?.cost ?? (dc.tags?.units === undefined ? spellCostOf(printed) : undefined);
    if (cost !== undefined) spellCosts.set(slot, { cost, dc, run: pl?.run ?? [] });
    if ([...(pl?.skipped?.values() ?? [])].includes(SPELL_EXILED) || pl?.run.some((d) => d.exiled === true) === true) exilesItself.add(slot);
    if (pl?.run.some((d) => d.rebound === true) === true) rebounds.add(slot);
    for (const x of pl?.deathSkips ?? []) (deathWatch ??= new Map()).set(slot, (deathWatch.get(slot) ?? true) && x.own);
    const cuts = pl === undefined ? [] : pl.run.flatMap((d) => (d.cuts === undefined ? [] : [d.cuts]));
    if (cuts.length > 0) cutsOf.set(slot, cuts);
    const skip = pl?.run.some((d) => d.skips !== undefined) === true;
    if (skip) skippers.add(slot);
    const runnable = pl === undefined ? [] : actsPlayed && cuts.length === 0 && !skip ? pl.run : pl.run.filter((d) => d.kind !== "static" && (actsPlayed || d.kind !== "activated"));
    if (runnable.length === 0) return;
    for (const d of runnable) {
      // A search's pool is the deck's cards its filter admits (`objectSatisfies`); a search that puts onto the battlefield is land-only by its filter (`unrunnable`).
      const st = d.steps.find((x) => x.op === "search");
      if (st !== undefined) {
        const pool = new Set<DeckSlot>();
        // A LAND A SEARCH FINDS TAPS FOR MANA EVERY TURN (`landRules.make`), and a fetchland makes none: a search whose spell or ability has a cost beside mana, whose put repeats its search's words (`UnitRead.foundPut`), or that leaves a sentence out (Hour of Promise), finds another land. One with a mana ability of its own (Flagstones of Trokair, Shattered Landscape) is found.
        // CEILING: any other search may find a fetchland, which then taps for mana every turn.
        const real = landsPutBy(d.steps) > 0 && (pl!.cost !== undefined || d.activation?.extra !== undefined || d.leftOut !== undefined || dc.tags!.units!.some((u) => u.clause === d.clause && u.read.foundPut === true));
        deck.forEach((o, j) => { if (j !== i && !(real && deckDefs.of.get(slots[j]!)!.activated.length > 0 && o.tags?.units?.some((u) => u.mana === true) !== true) && fitsAsCard(st.object as SubjectFilter, slots[j]!)) pool.add(slots[j]!); });
        searchPools.set(st, { pool, names: new Set([...pool].map((x) => x.name)), ...(st.each === undefined ? {} : { each: st.each.map((f) => new Set([...pool].filter((x) => fitsAsCard(f, x)))) }) });
      }
    }
    // A card whose only clauses are activations has no trigger to keep: it is no engine (`enginesWithout`), and one whose activations are all declined is played as it was without them.
    if (runnable.some((d) => d.kind !== "activated")) {
      spellDefs.set(slot, runnable.filter((d) => d.kind === "spell"));
      // A LAND WITH A SPELL WE CAST ON ITS FRONT HAS THAT SPELL'S COST (`onlyLand`, policy.ts). One whose front we do not play is a land and nothing else.
      if (slot.isLand && spellDefs.get(slot)!.length > 0) slot.cost = parseCost(castableManaCost(dc.card), true);
      trigDefs.set(slot, runnable.filter((d) => d.kind === "triggered"));
    }
    const cd = deckDefs.of.get(slot)!;
    const source = makesOrFixes(dc, slot);
    const list: ActSpec[] = [];
    if (actsPlayed && pl!.enters !== undefined && !(noCounter && pl!.enters.loyalty === undefined)) entersOf.set(slot, pl!.enters);
    // The loyalty its mana ability adds, where it has one: the two are one use a turn.
    const manaLoyalty = source ? Math.max(-Infinity, ...(dc.tags!.units ?? []).flatMap((u) => (u.steps.some((x) => x.op === "add-mana") && counterCostOf(u.cost)?.loyalty === true ? [counterCostOf(u.cost)!.change] : []))) : -Infinity;
    for (const d of runnable) {
      const a = d.activation;
      if (a === undefined) continue;
      const c = a.mana === undefined ? null : parseCost(a.mana), cost = c === null || c.total === 0 ? null : c, search = d.steps.find((x) => x.op === "search");
      const { draws, takes } = tell(d.steps), gives = draws + takes;
      // NEVER GIVE UP A MANA SOURCE for less than a land, but for A MANA ROCK THAT DRAWS (Mind Stone, Commander's Sphere), WITH AN EMPTY HAND (owner rulings 2026-12-21, item 2, and 2026-12-22, item 2). The ruling names rocks: a land that would draw (Fiery Islet) is kept, and so is a commander.
      const rock = source && a.sacrificeSelf && gives > 0 && !commander && !countsAsLand(dc.card);
      // TWO CARDS FOR ONE (Insolent Neonate discards a card and gives itself up to draw one) is card disadvantage while a card of the hand could be cast; with an empty hand it turns a spare land and the permanent into a card, as the rock's draw does.
      // A card thrown away before the draw is the same trade ("+1: Discard a card, then draw a card"), and the effect asks for no spare one.
      const thrown = a.counters !== undefined && d.wheel !== true && !d.steps.some(givesCards) && draws > 0 && d.steps.findIndex((x) => x.op === "discard") >= 0 && d.steps.findIndex((x) => x.op === "discard") < d.steps.findIndex((x) => x.op === "draw");
      const last = rock || thrown || (!source && a.sacrificeSelf && a.extra?.discard !== undefined && gives <= a.extra.discard.n);
      // A LAND THAT DRAWS BY WHAT WE CONTROL (Roadside Reliquary: a card for an artifact, one for an enchantment) goes for both of its cards, or for one where nothing in the hand can be cast (`ActSpec.full`). The exception to the ruling above (owner ruling 2027-01-02, "For two cards"); every other land is kept.
      const full = source && a.sacrificeSelf && countsAsLand(dc.card) && d.steps.length > 1 && d.steps.every((x) => x.op === "draw" && x.on?.if.kind === "control") ? d.steps.length : undefined;
      if (source && a.sacrificeSelf && a.landsPut < 1 && !last && full === undefined) { decline(dc, d, DECLINED_SOURCE); continue; }
      // AN INVESTING SOURCE'S PUT IS THE INVESTMENT STEP'S (`ManaOutput.estimated.invest`), never an activation as well. It is played there, so it is not declined.
      if (cd.manaAbilities[0]!.output.estimated?.invest !== undefined && d.steps.some((x) => x.op === "add-counter")) continue;
      let cls: ActClass = a.landsPut > 0 ? "ramp" : gives > 0 ? "draw" : search !== undefined ? "tutor" : "minor";
      // KEEP THE PERMANENT (owner ruling 2026-12-22): it is not sacrificed when a minor effect is all it gets (Bottle Gnomes for 3 life). What the card's own trigger gives as it leaves counts too: Nutrient Block's draws a card, so it is a draw.
      // CEILING: only the card's own trigger is read; one of another permanent that would draw as this one dies does not make the sacrifice worth it.
      if (cls === "minor" && a.sacrificeSelf) {
        const own = slotFacts.get(slot)!; own.isSelf = true;
        const parting = runnable.filter((x) => x.kind === "triggered" && x.pay === undefined && x.listen.some((v) => v === "leaves" || v === "sacrifice" || (v === "dies" && (x.self || own.types.includes("creature")))) && (x.self || x.filter === undefined || objectSatisfies(x.filter, own))).flatMap((x) => x.steps);
        if (parting.some((x) => x.op === "draw" || x.look !== undefined)) cls = "draw"; else if (parting.some((x) => x.op === "search")) cls = "tutor"; else { decline(dc, d, DECLINED_MINOR); continue; }
      }
      // What only costs us ("Each player loses 1 life", our share of it) is never used. A trigger or a spell with such an effect has it.
      if (d.steps.every((x) => x.op === "lose-life" || x.op === "discard")) { decline(dc, d, DECLINED_HARM); continue; }
      if (a.extra?.life === "commander-colors" && commanderColours === undefined) { decline(dc, d, NO_COMMANDER); continue; }
      // CEILING: only the ability's own steps are read: a trigger that would draw as the victim dies or the card is discarded does not make a minor effect worth it. Measured 2026-12-23 over the 277 decks: no card with such an ability has a trigger of its own that runs and draws or finds a card.
      if (a.extra !== undefined && cls === "minor") { decline(dc, d, declinedMinor(a.extra)); continue; }
      const ramp = cls === "ramp", makes = d.steps.some((x) => x.op === "create"), k = a.counters;
      if (k !== undefined && k.loyalty !== true && noCounter) { decline(dc, d, NO_COUNTERS); continue; }
      // A planeswalker whose mana takes loyalty: how much is left of it is not kept.
      if (k?.loyalty === true && manaLoyalty > -Infinity && manaLoyalty < 0) { decline(dc, d, DECLINED_LOYALTY_MANA); continue; }
      // A COUNTER IS GIVEN FOR A CARD, A LAND OR A TOKEN; for less only where it does nothing else (Glistener Seer's oil), and then with mana or {T}, so that what puts it back ends.
      if (k !== undefined && k.change < 0 && cls === "minor" && !makes) {
        if (k.loyalty === true) { decline(dc, d, DECLINED_LOYALTY); continue; }
        if (k.kind === "+1/+1" || (!a.tap && cost === null) || runnable.some((x) => x !== d && x.activation?.counters?.kind === k.kind && x.steps.some((y) => y.op === "draw" || y.op === "search" || y.op === "create" || y.look !== undefined))) { decline(dc, d, DECLINED_COUNTER); continue; }
      }
      // The {T} of a mana source takes the mana the spells may want, so a source's own abilities wait for window 2. Looting ({T} and a discard for a card) is before the spells when it costs no mana, and only with a card to spare then (`trades`); every other cost beside mana is paid after them.
      // A card of the hand put back (Aminatou: draw, then one on top of the library) is the one the spells of the turn leave.
      const back = k !== undefined && d.steps.some((x) => x.op === "put" && x.from === "hand" && x.to === "library");
      const discards = d.wheel !== true && !thrown && d.steps.findIndex((x) => x.op === "draw") < d.steps.findIndex((x) => x.op === "discard") ? tell(d.steps).discards : 0, random = d.steps.some((x) => x.random === true);
      // Cards we may play this turn alone are exiled before the spells, while there is mana for them.
      const lends = d.steps.find((x) => x.exile !== undefined)?.exile, thisTurn = lends !== undefined && lends.until !== "next-turn" && lends.until !== "exiled" && !source && !last;
      const window = thisTurn ? 2 : back || (discards > 0 && random) || (source && !(k?.loyalty === true && k.change > manaLoyalty)) ? 0 : ramp ? 1 : gives > 0 && cost === null && (a.extra === undefined || (a.tap && !a.sacrificeSelf && a.extra.sacrifice === undefined && a.extra.life === undefined)) ? 2 : 0;
      // What waits for an empty hand by its own words (Sea Gate Wreckage) goes before the abilities that would fill it.
      const rank = (cls === "minor" ? MINOR_RANK : 0) - (a.on?.kind === "hand" && a.on.most !== undefined ? GIVES_UP_RANK / 2 : 0) + (last ? 2 * GIVES_UP_RANK : a.extra?.sacrifice !== undefined ? GIVES_UP_RANK : 0) + (cost?.total ?? 0) * 4 + (ramp ? 0 : cls === "draw" ? 1 : 2);
      // A use whose every step may find nothing to act on is asked of the board each time (`idle`).
      const board = d.steps.every((x) => x.op === "proliferate" || (x.op === "add-counter" && x.object !== "self"));
      list.push({ def: d, board, ...(full === undefined ? {} : { full }), cost, creature: permAt(slot)?.types.has("creature") === true, window, cls, waits: ramp && a.timing === undefined, saves: ramp && a.timing === undefined && !source, rank, last, trades: gives > 0 && a.extra?.discard !== undefined && !last, draws, looks: d.steps.some((x) => x.look !== undefined || x.exile !== undefined), ...(lends === undefined ? {} : { lends }), yard: yardOf(d), counted: d.counted === true, loses: tell(d.steps).loses, grows: window === 2 ? d.steps.flatMap((x) => (x.op === "draw" && x.amount !== undefined && "count" in x.amount && ofBoard(x.amount.count) ? [x.amount.count] : [])) : [], finds: search === undefined ? null : searchPools.get(search)!.pool, back, loot: draws > 0 ? discards : 0, random, aims: 0, ...(k === undefined ? {} : { counters: { kind: k.kind, change: k.change, loyalty: k.loyalty === true, order: loyalOrder(cls, makes, k.change), loses: tell(d.steps).loses, makes, worth: cls !== "minor" } }) });
    }
    // An ability that adds loyalty, used for that alone: a cost and no step.
    if (list.length > 0) for (const x of pl!.alone ?? []) {
      const def: ClauseDef = { id: `${dc.card.name}#${x.clause}`, card: dc.card.name, clause: x.clause, kind: "activated", listen: [], self: false, actor: "you", may: false, steps: [], activation: { tap: false, sacrificeSelf: false, landsPut: 0, timing: "sorcery", counters: { kind: "loyalty", change: x.change, loyalty: true } } };
      list.push({ def, board: false, cost: null, creature: false, window: 0, cls: "minor", waits: false, saves: false, rank: MINOR_RANK, last: false, trades: false, draws: 0, looks: false, yard: null, counted: false, loses: 0, grows: [], finds: null, back: false, loot: 0, random: false, aims: x.lands, counters: { kind: "loyalty", change: x.change, loyalty: true, order: loyalOrder("minor", false, x.change), loses: 0, makes: false, worth: false } });
    }
    if (list.length > 0) actDefs.set(slot, list);
  };
  deck.forEach((dc, i) => plan(dc, slots[i]!, i, false, readIn[i]!));
  (alsoPrice ?? []).forEach((dc, i) => plan(dc, extras[i]!, -1, true, pricedIn![i]!));
  /** OUR SPELLS COST LESS WHILE ONE OF THEM IS OUT. For each, the spells of the deck it describes, asked once. A deck with none, or with none that describes a card of it (`cutOn` false), asks nothing of this anywhere, and its costs are fixed for the run.
   *  EVERY QUESTION OF WHAT A CARD COSTS READS ITS SLOT (`DeckSlot.cost`), which is written as one enters or leaves (`reprice`), as the commander tax is: whether it can be paid, the plain choice, the reserve for a held answer, the turn after, an X, a card looked at in the library or the graveyard. The memos of a payment are kept by what the cost is, not by whose.
   *  CEILING: what the deck's mana makes castable by turn (`byCardCastable`, `payableShare`, the commander's start, `neverCastable`) and the mulligan ask the printed cost, as they do with the tax. */
  const cutsBy = new Map<DeckSlot, readonly (readonly [number, readonly DeckSlot[]])[]>(), cutCard = new Map<DeckSlot, DeckCard>(), cutPrinted = new Map<DeckSlot, Cost>(), cutCosts = new Map<DeckSlot, Map<number, Cost>>();
  if (cutsOf.size > 0) {
    for (const [cards, sl] of [[deck, slots], [alsoPrice ?? [], extras]] as const) cards.forEach((dc, i) => { const c = sl[i]!; if (c.cost !== null) { cutCard.set(c, dc); cutPrinted.set(c, c.cost); } });
    for (const [c, cuts] of cutsOf) { const l = cuts.map((x) => [x.n, [...cutCard].filter(([, dc]) => describes(x, dc)).map(([d]) => d)] as const).filter(([, of]) => of.length > 0); if (l.length > 0) cutsBy.set(c, l); }
  }
  const cutOn = cutsBy.size > 0;
  /** THE CARDS OF THE LIBRARY THE PILOT CYCLES, or uses from the hand in another way (`cyclerOf`); of the held answers only one that finds a land (`cycleNow`); a deck with none asks one boolean. */
  const cyclers = new Map<DeckSlot, Cycler>();
  readIn.forEach((dc, i) => { const x = cyclerOf(dc); if (x !== undefined && (x.finds || marksOf.get(slots[i]!)!.held === undefined)) { cyclers.set(slots[i]!, x); readOf(slots[i]!).cycler = x; } });
  /** The clauses of those that are no cycling. */
  const handDefs = [...cyclers.values()].flatMap((x) => (x.hand === undefined ? [] : [x.def]));
  /** THE TOKENS THIS DECK MAKES (`tokens.ts`): each kind as the one card the events about a token of it name, for every clause that hears it, asked with the deck's own cards before the first game, and as the permanent the counts of our board read. Empty for a deck no clause of which makes any. */
  const tokenSlots = new Map<TokenKind, DeckSlot>(), tokenPairs: (readonly [DeckSlot, DeckCard])[] = [], tokenPerms = new Map<TokenKind, Perm>();
  const runDefs = (): ClauseDef[] => [...spellDefs.values(), ...trigDefs.values(), ...[...actDefs.values()].map((l) => l.map((x) => x.def)), handDefs].flat();
  // A MODE THAT MAKES A CREATURE NO CARD OF THE DECK HAS A USE FOR is not taken (`ClauseDef.creature`; owner ruling 2026-12-26: "only if the deck uses creatures"), and its row says so; in the others each trigger asks whether one is at hand (`creatureUsed`). A use is what `tokenUses` says one is, asked of the clauses that run.
  const mercenaries = [...trigDefs.values()].flat().filter((d) => d.creature !== undefined);
  if (mercenaries.length > 0) {
    const cast = <T>(m: ReadonlyMap<DeckSlot, T>): T[] => [...m].filter(([c]) => marksOf.get(c)?.held === undefined).map(([, x]) => x), run = [...cast(spellDefs), ...cast(trigDefs), ...cast(actDefs).map((l) => l.map((x) => x.def))].flat(); // a held card is never cast
    const uses = tokenUses([...readIn, ...(pricedIn ?? [])], cast(spellCosts).map((x) => x.cost), run), idle = new Set(mercenaries.filter((d) => ![...kindsMade([d])].some((k) => !isArtifactKind(k) && uses(k))));
    for (const d of idle) declined.set(d.card, (declined.get(d.card) ?? new Map<number, string>()).set(d.creature!.clause, CREATURE_IDLE));
    if (idle.size > 0) for (const [slot, ds] of trigDefs) if (ds.some((d) => idle.has(d))) trigDefs.set(slot, ds.map((d) => (idle.has(d) ? d.creature!.without : d)));
  }
  for (const kind of kindsMade(runDefs())) {
    const dc = tokenCardOf(kind), sl: DeckSlot = { name: dc.card.name, manaValue: 0, typeLine: dc.card.typeLine!, isLand: false, cost: null, costKey: "" };
    tokenSlots.set(kind, sl); tokenPairs.push([sl, dc]); slotFacts.set(sl, { ...tokenFacts(kind) });
    if (MANA_KINDS.has(kind)) continue;
    const perm = permOf(dc)!;
    tokenPerms.set(kind, perm);
    if (scaleDefs.size > 0) permFacts.set(perm, factsOf(dc));
  }
  /** A TOKEN MADE AFTER THE FIRST MAIN PHASE THAT SETS OFF A DRAW: Kinbinding's Kithkin at combat beside Mister Fantastic. The cards of a turn are counted as that phase ends (`laterDraws`), and what a token brings about later is not foreseen, so the clause of such a step that makes it is not run and is named in the not-run list. ONE A LATER STEP ONLY REACHES runs (`mainOnly`): Alandra's second draw of the turn, Merry's artifact that enters.
   *  CEILING: that one makes its token up to the end of the first main phase and none after it, until our next turn begins, though the card would: the draw the token brings is then not counted as one of the turn. The clause is not named in the not-run list. Of the 277 decks two hold such a clause; in two more a clause of combat itself stays out.
   *  Asked of the clauses alone, before the first game: is it reached from a step after the main phase (`reach`), and does its token reach a draw, or a condition or a number of a draw of those steps? */
  const mainOnly = new Set<ClauseDef>();
  if (tokenSlots.size > 0) {
    const all = [...new Set([...trigDefs.values()].flat())], drawn = (d: ClauseDef): boolean => d.steps.some((x) => x.op === "draw"), late = (d: ClauseDef): boolean => ["begin-combat", "second-main", "end-step"].some((v) => d.listen.includes(v));
    const pairs = new Map(tokenPairs), heard = hearing(all, tokenPairs), hears = (d: ClauseDef, k: TokenKind): boolean => (!d.self || d.filter !== undefined) && ["enters", ...(diesAsMade(k) ? ["dies", "leaves"] : [])].some((v) => d.listen.includes(v) && (heard.get(d)?.[EVENT_OF_VERB[v]!]?.has(tokenSlots.get(k)!) ?? true));
    const reach = (from: readonly ClauseDef[]): ReadonlySet<ClauseDef> => { const to = new Set(from); for (const d of to) for (const x of d.steps) for (const e of all) if ((SENDS[x.op] ?? []).some((v) => e.listen.includes(v)) || (x.token !== undefined && !mainOnly.has(d) && hears(e, x.token))) to.add(e); return to; };
    const asksOf = (d: ClauseDef, k: TokenKind): boolean => { const s = tokenSlots.get(k)!; return late(d) && drawn(d) && (((d.asks?.if?.kind === "control" || (d.asks?.if?.kind === "happened" && d.asks.if.what === "entered")) && askedOf(d, [[s, pairs.get(s)!]], new Set<DeckSlot>()).cond!.size > 0) || (d.asks?.if?.kind === "happened" && d.asks.if.what === "token") || d.steps.some((x) => x.amount !== undefined && "count" in x.amount && ofBoard(x.amount.count) && worthOf(x.amount.count, pairs.get(s)!) !== undefined)); };
    const draws = (d: ClauseDef): boolean => d.steps.some((x) => x.token !== undefined && (all.some((e) => asksOf(e, x.token!)) || [...reach(all.filter((e) => hears(e, x.token!)))].some(drawn)));
    for (const d of [...reach(all.filter(late))].filter((e) => !late(e) && draws(e))) mainOnly.add(d);
    // Asked with those silent: a token only they hear sets off no draw.
    const no = new Set(all.filter((d) => late(d) && draws(d)));
    if (no.size > 0) for (const [slot, ds] of trigDefs) {
      for (const d of ds) if (no.has(d)) declined.set(d.card, (declined.get(d.card) ?? new Map<number, string>()).set(d.clause, LATE_TOKEN));
      const left = ds.filter((d) => !no.has(d));
      if (left.length === 0) trigDefs.delete(slot); else trigDefs.set(slot, left);
    }
  }
  /** Can a spell of the deck give a Treasure up for its cost? The ones that pay its mana are then not there for that, so more of them offered is not always better (`withTreasure`). */
  const manaFood = [...tokenSlots.keys()].some((k) => MANA_KINDS.has(k)) && [...spellCosts.values()].some((x) => x.cost.waits === undefined && x.cost.extra?.sacrifice !== undefined && !landCost(x.cost.extra));
  /** Can a clause of the deck give a Treasure up? One that is still to pay for a spell of the turn is then not left standing (`putOff`). */
  const manaTaken = [...tokenSlots].some(([k, s]) => MANA_KINDS.has(k) && runDefs().some((d) => d.steps.some((x) => x.op === "sacrifice" && x.object !== "self" && fits(x.object as SubjectFilter, s))));
  /** WHAT THE PILOT GIVES UP FOR A SACRIFICE COST (owner ruling 2026-12-22, item 4): the creatures and artifacts of the library with mana value `FODDER_MV` or less, none of `keptFromCosts` and no commander, each with its place in the order, the lowest first: the mana value, then, among equals, a card that sacrifices itself for a land or a card (Wayfarer's Bauble) last, by its printed units, whether the engine runs the ability or not (Soul-Guide Lantern). A token, whatever it is, comes before them all (`pickVictim`). Empty for a deck with no such cost: nothing asks. */
  const fodder = new Map<DeckSlot, number>();
  const wantsFodder = [...spellCosts.values()].some((x) => x.cost.waits === undefined && x.cost.extra?.sacrifice !== undefined && !landCost(x.cost.extra)) || [...actDefs.values()].some((l) => l.some((s) => s.def.activation!.extra?.sacrifice !== undefined));
  if (wantsFodder) {
    const cashesIn = (dc: DeckCard): boolean => dc.tags?.units?.some((u) => u.kind === "activated" && u.cost?.sacrifice?.some((o) => o.subject.self === true) === true && [...u.steps, ...(u.modes?.modes.flat() ?? [])].some((s) => s.op === "draw" || s.op === "search" || (s.op === "put" && s.to === "hand"))) === true;
    deck.forEach((dc, i) => {
      const slot = slots[i]!, f = slotFacts.get(slot)!, accel = marksOf.get(slot)?.accel;
      if (f.manaValue > FODDER_MV || !(f.types.includes("creature") || f.types.includes("artifact")) || keptFromCosts(dc, slot) || (accel != null && accel.kind !== "land-fetch")) return;
      fodder.set(slot, f.manaValue * 2 + (cashesIn(dc) || actDefs.get(slot)?.some((s) => s.def.activation!.sacrificeSelf) === true ? 1 : 0));
    });
    /** Could the deck ever pay it? A cost it cannot is no choice at all, and the not-run list says so. A token some clause can make pays it, however many it asks for: `born`, the kinds of the clauses that run and whose own cost can be paid, worked out in rounds, so that what only a spell with such a cost makes does not pay for that spell alone. */
    const feeds = (x: ExtraCost, kinds: ReadonlySet<TokenKind>): boolean => { for (const k of kinds) if (objectSatisfies(x.sacrifice!.filter, factsAs(tokenSlots.get(k)!, null))) return true; return false; };
    const born = new Set<TokenKind>();
    const hopeless = (x: ExtraCost | undefined, self: DeckSlot): string | undefined => {
      if (x?.sacrifice === undefined || landCost(x) || feeds(x, born)) return undefined;
      let n = 0;
      for (const s of fodder.keys()) if (s !== self && objectSatisfies(x.sacrifice.filter, factsAs(s, null))) n++;
      return n >= x.sacrifice.n ? undefined : n === 0 ? DECLINED_FODDER : DECLINED_FEW;
    };
    if (tokenSlots.size > 0) {
      const costs = new Map<ClauseDef, [ExtraCost | undefined, DeckSlot]>();
      for (const [slot, l] of actDefs) for (const s of l) if (s.def.activation!.extra !== undefined) costs.set(s.def, [s.def.activation!.extra, slot]);
      for (const [slot, x] of spellCosts) for (const d of x.run) if (d.kind !== "activated") costs.set(d, [x.cost.extra, slot]);
      const makers = runDefs().filter((d) => d.steps.some((s) => s.token !== undefined));
      for (let was = -1; was !== born.size;) { was = born.size; for (const k of kindsMade(makers.filter((d) => { const c = costs.get(d); return c === undefined || hopeless(...c) === undefined; }))) born.add(k); }
    }
    for (const [slot, x] of spellCosts) {
      const why = x.cost.waits !== undefined || marksOf.get(slot)?.held !== undefined ? undefined : hopeless(x.cost.extra, slot);
      if (why === undefined) continue;
      x.cost = { ...x.cost, waits: why };
      declineClause(x.dc, x.cost.clause, why);
      for (const d of x.run) decline(x.dc, d, `${WHOLE_CARD}${why}`);
    }
    for (const [slot, l] of actDefs) {
      const left = l.filter((s) => { const why = hopeless(s.def.activation!.extra, slot); if (why === undefined) return true; declined.set(s.def.card, (declined.get(s.def.card) ?? new Map<number, string>()).set(s.def.clause, why)); return false; });
      if (left.length === 0) actDefs.delete(slot); else if (left.length < l.length) actDefs.set(slot, left);
    }
  }
  // A LAND-FETCH ACCELERANT IS ONE ONLY IF SOMETHING OF IT THAT RUNS FINDS A LAND: a spell or triggered clause, or an ability the pilot may use, so it is asked after the declines and after the costs no card of the deck can pay. A card with none would be cast ahead of the plain spells, paid for, and fetch nothing (Heaped Harvest, whose life gain runs and whose search does not).
  // It loses the mark and falls to the plain step. (A mana accelerant, a rock or a dork, keeps its mark: E2 owns the pool.) The mark objects are one per card and shared with `marks`, so `anyAccel` below sees the change.
  const findsLand = (d: ClauseDef): boolean => landsPutBy(d.steps) > 0;
  for (const [slot, m] of marksOf) if (m.accel !== null && m.accel.kind === "land-fetch" && !(spellDefs.get(slot)?.some(findsLand) || trigDefs.get(slot)?.some(findsLand) || actDefs.get(slot)?.some((x) => findsLand(x.def)))) m.accel = null;
  // E5c: THE UNHANDLED JOIN, once per run, outside the trial loop, after the plans (it takes what the pilot declines from them): each card's own units (`CardTags.units`) against the verbs `compileDefs` compiled for it. Only with `reportUnhandled`; nothing per game.
  // WHAT MAKES MANA IN THIS CALL (not what `manaOutput` defaults to: every def carries `{amount: 1}`): a land that taps for mana; a nonland the engine marks a rock or a dork (`marksOf(...).accel`; a `land-fetch` mark runs only its fetch); a nonland with a cast-trigger line when `castTriggerMana` is on for THIS call (`castDefs`, filled only then).
  const makesMana = (sl: DeckSlot): boolean => (sl.isLand ? defMakesMana(deckDefs.of.get(sl)!) : ((a) => a !== null && a.kind !== "land-fetch")(marksOf.get(sl)!.accel) || castDefs.has(sl));
  const unhandledFields = opts.reportUnhandled !== true ? undefined : joinUnhandled([
    ...readIn.map((dc, i) => ({ dc, def: deckDefs.of.get(slots[i]!)!, mana: makesMana(slots[i]!), ...(cyclers.get(slots[i]!)?.hand === undefined ? {} : { hand: cyclers.get(slots[i]!)!.def }) })),
    ...(pricedIn ?? []).map((dc, i) => ({ dc, def: deckDefs.of.get(extras[i]!)!, mana: makesMana(extras[i]!), commander: true })),
  ], declined, deaths);
  /** THE TRIGGERS THAT ASK FOR A PAYMENT (`ClauseDef.pay`): the mana each asks for (null: a discard, or a land given up), by clause; empty for a deck with none, and then nothing below is asked. */
  const payCosts = new Map<ClauseDef, Cost | null>();
  for (const ds of trigDefs.values()) for (const d of ds) if (d.pay !== undefined) payCosts.set(d, "mana" in d.pay ? parseCost(d.pay.mana) : null);
  /** {1}, {2}, ...: what is paid of a life gained (`ClauseDef.pay`, "gained"). */
  const generic = new Map<number, Cost>(), genericOf = (n: number): Cost => { let c = generic.get(n); if (c === undefined) generic.set(n, (c = parseCost(`{${n}}`)!)); return c; };
  /** Does a clause take a card of those it mills for mana and life (`LibraryTake.pay`; Ripples of Undeath)? */
  const takePays = [...trigDefs.values()].some((l) => l.some((d) => d.steps.some((x) => x.look?.takes.some((k) => k.pay !== undefined) === true)));
  /** Is the turn's plan followed (`planNow`)? Such a trigger asks for it, and so does an ability that discards to draw (`ActSpec.trades`). */
  const payOn = payCosts.size > 0 || takePays || [...actDefs.values()].some((l) => l.some((s) => s.trades || s.loot > 0));
  /** The ones that ask for a creature of a small power or toughness, and the cards that may break what it prints: a creature that may enter bigger, a permanent that may make it so. A trigger is not heard where one of them says so.
   *  CEILING: any such permanent of ours out silences the trigger for every creature, the ones it does not reach or leaves small included. Measured 2026-12-24: over the 7 decks with Mentor of the Meek (200 games, both arms) it asks for its payment 393 times, 588 without this. */
  const smallOnly = new Set<ClauseDef>([...trigDefs.values()].flat().filter((d) => d.filter?.stats?.some((p) => p.op === "lte" && p.metric !== "mana-value") === true));
  const growers = new Set<DeckSlot>(), raisers = new Set<DeckSlot>();
  // The printed cards (`readIn`): one with no card form is played as a blank, and its words may still make it bigger.
  if (smallOnly.size > 0) for (const [cards, of] of [[readIn, slots], [pricedIn ?? [], extras]] as const) cards.forEach((dc, i) => { if (growsItself(dc.card)) growers.add(of[i]!); if (raisesOthers(dc.card)) raisers.add(of[i]!); });
  /** WHAT OF OURS DOES NOT STAY, OR NOT AS BIG, BY WORDS THE ENGINE DOES NOT PLAY (`own-text.ts`): the permanents that may leave by their own text, which are never what "if you control ..." asks for; and, for a trigger that asks for a creature of so much power or toughness or more (`bigOnly`) and a condition that asks for a power, the ones that make our creatures smaller. Asked only for a deck with such a trigger. */
  const triggers = [...new Set([...trigDefs.values()].flat())];
  /** The clauses with a condition of their own: a trigger's "if ..." and an ability's "activate only if ..." (`conditions.ts`). */
  const conditioned = [...triggers.filter((d) => d.asks?.if !== undefined), ...[...actDefs.values()].flatMap((l) => l.map((x) => x.def)).filter((d) => d.activation?.on !== undefined)];
  /** The conditions of single steps (`ClauseStep.on`). */
  const stepIfs = new Set<HeaderIf>([...spellDefs.values(), ...trigDefs.values(), ...[...actDefs.values()].map((l) => l.map((x) => x.def))].flatMap((l) => l.flatMap((d) => d.steps.flatMap((x) => (x.on === undefined ? [] : [x.on.if])))));
  const bigOnly = new Map<ClauseDef, Lowered>(triggers.flatMap((d) => { const least = (m: string): number => Math.max(-Infinity, ...(d.filter?.stats ?? []).filter((p) => p.metric === m && p.op !== "lte" && p.op !== "lt").map((p) => (p.value ?? Infinity) + (p.op === "gt" ? 1 : 0))), x = { power: least("power"), toughness: least("toughness") }; return x.power > -Infinity || x.toughness > -Infinity ? [[d, x] as const] : []; }));
  const leavers = new Set<DeckSlot>(), lowerers = new Map<DeckSlot, Lowered>();
  /** THE NUMBERS OF OUR BOARD some clause of the deck counts (`BoardNumber`), and what each card is worth to each; empty for every other deck. */
  const boardCounts = new Map<BoardNumber, Map<DeckSlot, number>>();
  /** The creature types of each card and token, where a clause counts the type it chooses. */
  const kindred = new Map<DeckSlot, readonly string[] | "all">();
  for (const ds of [...spellDefs.values(), ...trigDefs.values(), ...[...actDefs.values()].map((l) => l.map((s) => s.def))]) for (const d of ds) if (d.counted === true) for (const x of d.steps) if (x.amount !== undefined && "count" in x.amount && ofBoard(x.amount.count)) boardCounts.set(x.amount.count, new Map());
  for (const { hand } of cyclers.values()) if (hand?.less !== undefined) boardCounts.set(hand.less, new Map());
  if (bigOnly.size > 0 || boardCounts.size > 0 || conditioned.some((d) => asksBoard((d.asks?.if ?? d.activation?.on)!)) || [...stepIfs].some(asksBoard)) for (const [cards, of] of [[readIn, slots], [pricedIn ?? [], extras]] as const) cards.forEach((dc, i) => {
    const slot = of[i]!, { leaves, low } = ownText(dc, ranOf.get(slot) ?? new Set<number>());
    if (leaves) leavers.add(slot);
    if (low.power < Infinity || low.toughness < Infinity) lowerers.set(slot, low);
  });
  // A permanent that may be gone by its own text counts for nothing, but an Island (a land is played as it is).
  // A token is asked as a card is.
  const worthIn = (n: BoardNumber, worth: Map<DeckSlot, number>, slot: DeckSlot, dc: DeckCard): void => { const w = worthOf(n, dc); if (w === undefined) return; worth.set(slot, w); if (typeof n !== "string" && n.chosenType === true) kindred.set(slot, creatureTypesOf(dc)); };
  for (const [n, worth] of boardCounts) {
    for (const [cards, of] of [[readIn, slots], [pricedIn ?? [], extras]] as const) cards.forEach((dc, i) => { if (n === "islands" || !leavers.has(of[i]!)) worthIn(n, worth, of[i]!, dc); });
    for (const [slot, dc] of tokenPairs) worthIn(n, worth, slot, dc);
  }
  /** The mana value of a commander of ours: always on the battlefield or in the command zone here; the dearest of two. */
  /** THE CARDS OUR CLAUSES EXILE THAT WE MAY PLAY (`ClauseStep.exile`; CR 611.2a, 601.3): each waits in `game.hand` among the cards it may be played beside, for a land is chosen and a spell cast there, with the last turn of ours it may be played on (`Infinity`: as long as it stays exiled). It is in exile all the same: no discard, wheel, hand count, cost or cut to seven sees it (`outside`). One its window leaves behind goes to `Game.exile` for good (`lapse`). */
  const lent = new Map<DeckSlot, number>();
  const lendsOf = (d: ClauseDef): ExilePlay | undefined => d.steps.find((x) => x.exile !== undefined)?.exile;
  const lendOn = [...spellDefs.values(), ...trigDefs.values(), ...[...actDefs.values()].map((l) => l.map((x) => x.def))].some((l) => l.some((d) => lendsOf(d) !== undefined));
  /** Is it in `game.hand` and no card of our hand: a commander that waits there for its mana, a card in exile? */
  const outside: (c: DeckSlot) => boolean = lendOn ? (c) => isExtra(c) || lent.has(c) : isExtra;
  const commanderWorth = Math.max(0, ...extras.map((x) => x.manaValue));
  /** Does the deck hold an activation the pilot may use? A deck with none asks nothing more. */
  const actOn = actDefs.size > 0;
  /** WHAT THE TURN'S HAND LOOPS ASK OF A CARD, read off its def once per deck (speed: the loops run for every hand card of every turn, so a site takes ONE lookup and reads fields, never a lookup per question): its static fixer, its ritual (E4c, `compile.ts`: what it adds as it resolves),
   *  its tutor (the library cards its search may find), and `plain` for a card with none of the three. Every card without one shares `PLAIN_FX`. */
  const slotFx = slotFxOf(deckDefs.of, marksOf);
  // E5b T4: THE POLICY'S CAST ORDER STAYS (a draw or tutor spell is cast ahead of the plain spells, rule 3b), but the record that says so is no extractor's: a library card whose run clauses draw, or search for a card to the hand, carries a marker with nothing to draw or find (the cast reads the record for the order only).
  let anyAfter = false, anyMade = false, anyLeast = false, anyXCommander = false;
  /** Is the X of a spell a number of tokens alone, or does it draw or find lands too? */
  const xKind = (ds: readonly ClauseDef[]): "x" | "made" => (ds.some((d) => d.x !== undefined && d.steps.some((s) => s.op !== "create" && s.amount !== undefined && "x" in s.amount)) ? "x" : "made");
  /** THE CARDS THAT TAKE SOMETHING OF OUR GRAVEYARD AS THEY ARE CAST, a spell or a permanent as it enters: cast by the rule of `LEAST`'s kind (`enough`), which asks the graveyard (`backWorthCast`). Of a card with a land on its back only the spell (Bala Ged Recovery).
   *  CEILING: a commander that does is cast as any commander, into an empty graveyard too: it is no card of the hand that waits. None of the 277 decks has one but Dogmeat, Ever Loyal, which fills the graveyard itself. */
  /** `also`: the spell draws a card or makes something beside. */
  const yardCast = new Map<DeckSlot, YardAsk & { spell: boolean; also: boolean }>();
  const netOf = (d: ClauseDef): number => { const n = tell(d.steps); return n.draws + n.takes - n.discards; };
  /** The spells whose number is the colours of mana spent on them (converge: Painful Truths). */
  const byColours = new Set<DeckSlot>();
  /** The lands with a spell we play on their front (Valakut Awakening). A land's own trigger is no such spell. */
  /** THE COMMANDERS THAT ARE CAST WITH THE DRAW CARDS (owner's rule: payoffs first), by the same reading as a card of the library; they keep their record, which no step of the hand reads. */
  const drawCmds = new Set<DeckSlot>();
  const drawsSoon = (ds: readonly ClauseDef[]): boolean => ds.some((d) => (d.pay === undefined || ("discard" in d.pay && d.self)) && (d.kind === "spell" || (d.self && d.listen.length === 1 && d.listen[0] === "enters") || d.listen.includes("upkeep") || d.listen.includes("end-step") || d.listen.some((v) => TURN_STEPS.has(v))) && netOf(d) > (d.pay === undefined ? 0 : 1));
  const findsCard = (ds: readonly ClauseDef[]): boolean => ds.some((d) => d.steps.some((x) => x.op === "search" && x.to === "hand"));
  for (const [slot, ds] of [...spellDefs, ...trigDefs]) {
    if (isExtra(slot)) {
      // A commander waits for its X as a card of the hand does (Gadwick, the Wizened): cast from the command zone after the turn's other plays (`castAfter`), no candidate of the plain step.
      if (ds.some((d) => d.x !== undefined)) { const after = xKind(ds); slotFx.set(slot, { ...PLAIN_FX, plain: false, after }); marksOf.get(slot)!.accel = null; anyXCommander = true; if (after === "x") anyAfter = true; else anyMade = true; }
      else if ((drawsSoon(ds) || findsCard(ds)) && !ds.some((d) => d.least === true)) drawCmds.add(slot);
      continue;
    }
    // A DRAW CARD IS ONE THAT DRAWS MORE THAN IT DISCARDS, as `drawOf` nets it (a loot is 0), and only for the events `drawOf` reads (a cast, the card's own enters, an upkeep or end step; a draw on dies or leaves does not make a draw card): the same classification, so a net-zero loot is a plain spell.
    // A clause that is paid for as it resolves (`ClauseDef.pay`): a discard counts as one, on the card's own enters alone (Bitter Reunion, two for one); a draw for mana is one the pilot may decline.
    // A CARD CAST AFTER THE TURN'S OTHER PLAYS: a wheel, an X spell that draws or finds lands, and a draw of as many cards as the hand holds that takes as many back. It is nothing else to any step before them, ramp neither.
    const after = ds.some((d) => d.wheel === true && asItIsCast(d)) ? "wheel" as const : ds.some((d) => d.x !== undefined) ? xKind(ds) : ds.some((d) => d.kind === "spell" && d.moves === true && netOf(d) <= 0) ? "loot" as const : undefined;
    if (after !== undefined) {
      const { held } = slotFx.get(slot)!;
      if (held !== undefined) continue;
      slotFx.set(slot, { ...PLAIN_FX, plain: false, after });
      marksOf.get(slot)!.accel = null;
      if (after === "made") anyMade = true; else anyAfter = true;
      continue;
    }
    // One that untaps the lands that paid for it (Frantic Search) is cast with the draws, for the mana is there again.
    const draws = drawsSoon(ds) || ds.some((d) => d.kind === "spell" && d.steps.some((x) => x.op === "untap")), finds = findsCard(ds);
    if (ds.some((d) => d.steps.some((x) => x.amount !== undefined && "count" in x.amount && x.amount.count === "colors-spent"))) byColours.add(slot);
    // A SPELL THAT EXILES CARDS WE MAY PLAY is a draw card that waits until they can be played (`lendsNow`).
    const lends = lendOn && ds.some((d) => d.kind === "spell" && lendsOf(d) !== undefined);
    const taking = ds.find((d) => d.steps.some((x) => x.back !== undefined) && (d.kind === "spell" || (!slot.isLand && d.self && d.listen.includes("enters"))));
    if (taking !== undefined) yardCast.set(slot, { ...yardOf(taking)!, spell: taking.kind === "spell", also: ds.some((d) => d.kind === "spell" && d.steps.some((x) => x.op === "draw" || x.op === "create")) });
    const least = taking !== undefined || lends || ds.some((d) => d.needs !== undefined) || ds.some((d) => d.least === true && d.kind === "spell");
    if (!draws && !finds && !least) continue;
    const r = slotFx.get(slot)!;
    if (least && r.held === undefined) { anyLeast = true; slotFx.set(slot, { ...r, draw: r.accel === null ? MARK_DRAW : r.draw, plain: false, least: true }); continue; }
    slotFx.set(slot, { ...r, draw: draws ? r.draw ?? MARK_DRAW : r.draw, tutor: finds ? r.tutor ?? MARK_TUTOR : r.tutor, plain: false });
  }
  // A PLANESWALKER THAT DRAWS AS IT COMES IS A DRAW CARD (owner's rule: payoffs first): the ability it uses on the turn it is cast, of those its printed loyalty pays for the first of `loyalOrder`, draws more than it discards, before the spells. One that costs loyalty too (Mu Yanling, two cards): it does then what a draw spell of its mana value does.
  // A commander that draws and puts a card back (Aminatou, the Fateshifter) uses it after the spells of its turn, and is a payoff like any: the sooner it is there, the more turns it draws on.
  // CEILING: one whose first ability makes tokens or finds a land carries no mark, nor does one of the library that puts a card back.
  for (const [slot, l] of actDefs) {
    const r = slotFx.get(slot)!, has = entersOf.get(slot)?.loyalty;
    if (has === undefined || r.held !== undefined || r.after !== undefined || r.draw !== undefined) continue;
    const first = l.filter((x) => x.counters?.loyalty === true && has + x.counters.change >= 0).sort((a, b) => a.counters!.order - b.counters!.order)[0];
    if (first !== undefined && first.cls === "draw" && first.def.activation!.on === undefined && (first.window === 2 || (isExtra(slot) && first.back)) && first.def.wheel !== true && netOf(first.def) > 0) { if (isExtra(slot)) drawCmds.add(slot); else slotFx.set(slot, { ...r, draw: MARK_DRAW, plain: false }); }
  }
  // EXTRA COSTS: a card that waits for its cost loses every mark, so no step looks at it; one that can be paid keeps the marks that say when it is cast, and is never plain: the plain choice weighs mana alone, and two of its spells could want the same card. A held card keeps its record: it is never cast.
  // CEILING: a held instant's own additional cost is not asked when it is reserved or counted as held with mana up (Bitter Triumph), and a commander or a ritual with a mandatory cost is never cast, a cost the engine can pay included (the plan says so of each). Measured 2026-12-23 over the 277 decks: no commander has one, and one ritual does (Culling the Weak, 4 slots).
  for (const [slot, { cost }] of spellCosts) {
    const f = slotFx.get(slot)!;
    if (f.held !== undefined) continue;
    const extra = cost.waits !== undefined || cost.extra === undefined ? null : cost.extra;
    // One played as the land on its back (Kazuul's Fury) is no card that waits.
    if (extra === null && slot.isLand) continue;
    slotFx.set(slot, extra === null ? { ...PLAIN_FX, plain: false, extra } : { ...f, plain: false, extra });
  }
  /** Does a clause of the deck take cards of the graveyard? A deck with none asks nothing more. */
  const yardOn = [handDefs, ...spellDefs.values(), ...trigDefs.values(), ...[...actDefs.values()].map((l) => l.map((x) => x.def))].some((l) => l.some((d) => d.steps.some((x) => x.back !== undefined)));
  const anyExtra = [...slots, ...extras].some((c) => slotFx.get(c)!.extra !== undefined);
  /** THE CARD WAITS: it is never cast, so no choice counts it as something we can cast (the keep, the land and the fetch, the tutor, the commander). It is still a card of the hand: a discard may take it, by the rule it takes any card.
   *  CEILING: what the result says of mana alone still counts it: `byCardCastable` and `neverCastable` ask whether its mana can be paid, `payableShareAt` counts it among the nonlands, the cards seen are split by its mana value, and mana that is good only from value N up is judged against the deck's cheapest nonland, this one included (measured 2026-12-23 over the 277 decks: 87 hold a card that waits, and in none is it the cheapest nonland). */
  // SPEED (#1993): most decks with a cost that is paid hold no card that waits, and then nothing is looked up (the land choice asks it of every hand card). `slotFx` is not changed after this line.
  for (const [s, fx] of slotFx) readOf(s).fx = fx;
  /** THE CARDS WHOSE EFFECT COSTS US LIFE (#1993, decided 2027-01-02): none is cast while that would take us under `LIFE_FLOOR`, what it takes each turn counted for `LOSS_TURNS` turns with what our permanents already take each turn (`lifeThere`). Until then it waits like a card whose other cost cannot be paid, so every choice that asks what we can cast reads it as one we cannot, and it is asked again each time.
   *  A clause that runs a part of itself takes its cheapest (`fewer`); one that comes back and asks for a payment first ("you may pay {2}. If you do, ...") takes none, for we need not pay. One of a spell for X, or cast only from a count up (`least`), has the floor where its number is chosen.
   *  CEILING: a loss by another event (a creature dies, combat) is not weighed, nor what a count grows to later; and a life gained is not either. Measured 2027-01-02 over the 277 decks: 69 of them hold a card that is asked (128 slots), and 14 slots lose life when something dies. */
  const losesOf = (ds: readonly ClauseDef[], when: (d: ClauseDef) => boolean): [number, ClauseDef[]] => {
    const l = ds.filter((d) => d.x === undefined && !(d.kind === "spell" && d.least === true) && when(d)).map((d) => d.fewer?.at(-1) ?? d).filter((d) => d.steps.some((x) => x.op === "lose-life")), counted = l.filter((d) => d.counted === true);
    return [l.reduce((n, d) => n + (d.counted === true ? 0 : tell(d.steps).loses), 0), counted];
  };
  /** The life that is always enough: no card of the deck is asked while we have it. */
  let lifeSure = LIFE_FLOOR;
  let lossOn = false;
  for (const s of [...slots, ...extras]) {
    const r = readOf(s), ds = [...(spellDefs.get(s) ?? []), ...(trigDefs.get(s) ?? [])];
    if (ds.length === 0 || r.fx.held !== undefined || s.cost === null) continue;
    const [once, onceOf] = losesOf(ds, (d) => d.kind === "spell" || (d.self && d.listen.includes("enters"))), [each, eachOf] = losesOf(ds, (d) => d.kind !== "spell" && d.pay === undefined && d.listen.some((v) => v === "upkeep" || v === "end-step" || TURN_STEPS.has(v)));
    if (once + each === 0 && onceOf.length + eachOf.length === 0) continue;
    r.loss = { once, each, onceOf, eachOf };
    lossOn = true;
    lifeSure += onceOf.length + eachOf.length > 0 ? Infinity : once + LOSS_TURNS * each;
  }
  /** Is the life there for it? Said once the game is there to ask (`lifeThere`). */
  let lifeFor: (c: DeckSlot) => boolean = () => true;
  /** Is it kept in the hand for the life it would cost? */
  const lifeWaits: (c: DeckSlot) => boolean = lossOn ? (c) => { const l = readOf(c).loss; return l !== undefined && !lifeFor(c); } : () => false;
  const fixedWaits = anyExtra && [...slots, ...extras].some((c) => slotFx.get(c)!.extra === null), anyWaiting = fixedWaits || lossOn;
  const waiting: (c: DeckSlot) => boolean = !anyWaiting ? () => false : !lossOn ? (c) => readOf(c).fx.extra === null : (c) => readOf(c).fx.extra === null || lifeWaits(c);
  /** A card with an additional cost that no earlier step casts: neither ramp, draw, tutor nor fixer. */
  const costedOther = (f: SlotFx<DeckSlot>): boolean => f.extra != null && f.after === undefined && f.accel === null && f.draw === undefined && f.tutor === undefined && !f.fixer;
  const anyCostedOther = anyExtra && slots.some((c) => costedOther(slotFx.get(c)!));
  /** WHAT MAY BE CAST AT THE END STEP BEFORE OUR TURN (`stubPhase`), and in which step of the spend: an instant or a card with flash (`castAtInstantSpeed`) that is not held (H1: never cast), no ritual (owner 2026-12-05: only for the spell it pays for) and no land; as the policy marks it, "ramp", "draw" (it draws or finds a card for the hand) or "plain". A card the engine cannot read is cast as a plain spell with no effect, as it is in the main phase. Empty for every other deck and arm.
   *  CEILING: a permanent with flash and an additional cost waits for our main phase (no deck card is one the engine can pay for), a commander with flash waits for it too, a card that may be cast "as though it had flash" does too (Leyline of Anticipation's grant and Rout's own are not read), and so does a colour fixer with flash. Measured 2026-12-22 over the 277 decks: 0 commanders have flash, 0 fixers have it, and 24 names print such a permission in 42 slots. */
  const late = new Map<DeckSlot, "ramp" | "draw" | "plain" | "x" | "made">();
  if (heldMode && heldInstants.size > 0) deck.forEach((dc, i) => {
    const sl = slots[i]!, r = slotFx.get(sl)!;
    if (sl.cost === null || r.held !== undefined || r.ritual !== undefined || r.fixer || r.extra === null || (r.after !== undefined && r.after !== "x" && r.after !== "made") || costedOther(r) || !castAtInstantSpeed(dc)) return;
    late.set(sl, r.after === "x" || r.after === "made" ? r.after : r.accel !== null ? "ramp" : r.draw !== undefined || r.tutor !== undefined ? "draw" : "plain");
  });
  // What one that searches may find, as for a clause's own search (`searchPools`): the step names no zone, so the land is the land policy's choice, asked for the colours we miss (`landCycled`).
  for (const { def } of cyclers.values()) if (def.steps[0]!.op === "search") { const pool = new Set(slots.filter((x) => fitsAsCard(def.steps[0]!.object as SubjectFilter, x))); searchPools.set(def.steps[0]!, { pool, names: new Set([...pool].map((x) => x.name)) }); }
  /** The searches of their landcycling (`landCycled`). */
  const landFinds = new Set([...cyclers.values()].filter((x) => x.finds).map((x) => x.def.steps[0]!));
  const cyclesOn = cyclers.size > 0;
  /** The end-step spend in this run: the arm holds up, and the deck has a held instant and something to spend mana on at the end step. Every other deck and arm asks one boolean. */
  const spendOn = heldMode && heldInstants.size > 0 && (actOn || cyclesOn || late.size > 0 || tokenSlots.has("clue") || tokenSlots.has("food") || tokenSlots.has("blood"));
  /** Does the deck hold a ritual at all (a card of the library; a commander is never read as one in hand)? A deck with none never looks a card up (the lookups are in the turn's hot loops). */
  const anyRitual = slots.some((c) => slotFx.get(c)!.ritual !== undefined);
  const anyTutor = slots.some((c) => slotFx.get(c)!.tutor !== undefined);
  const anyFixer = slots.some((c) => slotFx.get(c)!.fixer);
  const anyDraw = slots.some((c) => slotFx.get(c)!.draw !== undefined);
  /** THE DISPATCHER: one per run (a match queues the clause's trigger, CR 603.2; it goes on the stack at the next priority, CR 603.3). */
  const clauseTraceOn = opts.clauseTrace !== undefined;
  let fireHook: (sub: Sub<DeckSlot>, kind: number, card: DeckSlot | null) => void = (): void => {};
  /** `countCheck`: the printed card of each card and token, to count a kind again from its type line (`printedMost`). */
  const printedOf = new Map<DeckSlot, DeckCard["card"]>(countCheck.on ? [...readIn.map((dc, i) => [slots[i]!, dc.card] as const), ...(pricedIn ?? []).map((dc, i) => [extras[i]!, dc.card] as const), ...tokenPairs.map(([s, dc]) => [s, dc.card] as const)] : []);
  /** Which cards each filtered clause hears, asked of every card once, before the first game. */
  const heardBy = trigDefs.size === 0 ? undefined : hearing(triggers, [...readIn.map((dc, i) => [slots[i]!, dc] as const), ...(pricedIn ?? []).map((dc, i) => [extras[i]!, dc] as const), ...tokenPairs]);
  /** THE TOKENS OF THE DECK THE PILOT CRACKS (`TOKEN_ABILITY`), each with what it costs: a Food only where a clause of the deck hears the life or the sacrifice. */
  const cracks = new Map<TokenKind, { cost: Cost; def: ClauseDef; discard: boolean }>();
  for (const [kind, x] of TOKEN_ABILITY) {
    const s = tokenSlots.get(kind);
    if (s !== undefined && (kind !== "food" || triggers.some((d) => !d.self && helpsUs(d) && (d.listen.includes("gain-life") || LEAVE.some((e) => d.listen.some((v) => EVENT_OF_VERB[v] === e) && (heardBy?.get(d)?.[e]?.has(s) ?? true)))))) cracks.set(kind, { cost: parseCost(x.mana)!, def: x.def, discard: x.discard === true });
  }
  const cracksOn = cracks.size > 0;
  // A token whose own ability is not played says so in the not-run list, once a kind; a creature token has none.
  if (tokenSlots.size > 0) for (const kind of kindsMade(runDefs())) if (isArtifactKind(kind) && !MANA_KINDS.has(kind) && !cracks.has(kind)) unhandledFields?.unhandled.push({ card: tokenSlots.get(kind)!.name, clause: 1, sentence: TOKEN_TEXT[kind], sentenceCount: 1, reason: kind === "food" ? TOKEN_KEPT : TOKEN_IDLE, class: "benefit" });
  /** WHAT THE TRIGGERS ASK BESIDE THEIR EVENT (`ClauseDef.asks`): per clause, the cards its count and its condition need. A deck with none asks `asksOn` and keeps no count. */
  const asked = new Map<ClauseDef, Asked<DeckSlot>>();
  const allOurs = (): (readonly [DeckSlot, DeckCard])[] => [...readIn.map((dc, i) => [slots[i]!, dc] as const), ...(pricedIn ?? []).map((dc, i) => [extras[i]!, dc] as const), ...tokenPairs];
  for (const d of new Set([...triggers.filter((x) => x.asks !== undefined), ...conditioned])) asked.set(d, askedOf(d, allOurs(), leavers));
  /** ... and what the condition of a step does. */
  const stepAsked = new Map<HeaderIf, Asked<DeckSlot>>([...stepIfs].map((on) => [on, condOf(on, allOurs(), leavers)] as const));
  const asksOn = asked.size > 0;
  /** What the game writes down for a condition (`NOTES`), as bits; 0 in a deck that asks for nothing of it. And the cards that give us the city's blessing. */
  const noted = [...conditioned.map((d) => (d.asks?.if ?? d.activation?.on)!), ...stepIfs].reduce((m, on) => m | notesOf(on), 0);
  const blessers = new Set<DeckSlot>((noted & NOTES.blessing) === 0 ? [] : [...readIn.flatMap((dc, i) => (ascends(dc) ? [slots[i]!] : [])), ...(pricedIn ?? []).flatMap((dc, i) => (ascends(dc) ? [extras[i]!] : []))]);
  /** The clauses of a card that trigger as it is cast itself (Kozilek, the Great Distortion): it is no permanent yet, so nothing of it is subscribed. */
  const castOwn = new Map<DeckSlot, ClauseDef[]>([...trigDefs].flatMap(([s, ds]) => { const own = ds.filter((d) => d.self && d.filter === undefined && d.listen.includes("cast")); return own.length === 0 ? [] : [[s, own] as const]; }));
  /** WHAT OF OURS READS THE TOKENS ON THE BOARD, by the card on the battlefield (`out`) or in the hand (`hand`: a spell, or what a card does as it enters), for the order they are given up in (`placeOf`): the numbers a clause counts, the conditions "if you control", and the mana that scales. Undefined for a deck none of whose kinds is read.
   *  CEILING: a condition of a mana source or of an activation ("activate only if you control a creature") is no reader here. */
  /** What makes a token only while we control none of its kind, at no cost ("if you control no Snakes": Ophiomancer, Jadar), by the permanent that says so: the tokens it makes and the cards that count as one. */
  const remakes = new Map<DeckSlot, readonly { makes: ReadonlySet<TokenKind>; one: ReadonlyMap<DeckSlot, number> }[]>();
  for (const [slot, ds] of trigDefs) {
    const l = ds.flatMap((d) => { const on = d.asks?.if, one = asked.get(d)?.cond; if (on?.kind !== "control" || on.none !== true || d.pay !== undefined || one === undefined) return []; const makes = new Set([...kindsMade([d])].filter((k) => one.has(tokenSlots.get(k)!))); return makes.size === 0 ? [] : [{ makes, one }]; });
    if (l.length > 0) remakes.set(slot, l);
  }
  const tokenReads = ((): { out: ReadonlyMap<DeckSlot, TokenRead>; hand: ReadonlyMap<DeckSlot, TokenRead> } | undefined => {
    if (tokenPairs.length === 0) return undefined;
    const out = new Map<DeckSlot, TokenRead>(), hand = new Map<DeckSlot, TokenRead>();
    const at = (m: Map<DeckSlot, TokenRead>, s: DeckSlot): TokenRead => { let r = m.get(s); if (r === undefined) m.set(s, (r = { counts: [], ifs: [], scale: undefined })); return r; };
    const read = (m: Map<DeckSlot, TokenRead>, s: DeckSlot, d: ClauseDef): void => {
      for (const x of d.steps) { const n = x.amount !== undefined && "count" in x.amount ? x.amount.count : undefined; if (n !== undefined && ofBoard(n) && tokenPairs.some(([k]) => boardCounts.get(n)?.has(k))) at(m, s).counts.push(n); }
      if (d.asks?.if?.kind === "control" && d.asks.if.none !== true && tokenPairs.some(([k]) => asked.get(d)!.cond!.has(k))) at(m, s).ifs.push(d);
    };
    for (const [s, ds] of spellDefs) for (const d of ds) read(hand, s, d);
    for (const [s, ds] of trigDefs) for (const d of ds) read(d.self && (d.listen.includes("enters") || d.listen.includes("cast")) ? hand : out, s, d);
    for (const [s, l] of actDefs) for (const x of l) read(out, s, x.def);
    for (const [s, { def }] of scaleDefs) if ([...tokenPerms.values()].some((p) => contributes(def.rule, p, factsFor))) at(out, s).scale = def;
    return out.size + hand.size === 0 ? undefined : { out, hand };
  })();
  /** THE USES EACH CARD HAS FOR A TOKEN (`usesOf`), for the two choices made by them, the creature of a mode (`ClauseDef.creature`) and the least X of a spell that makes tokens (`usedInPlay`): in the hand (`hand`: the cost and the clauses of a card still to come) or on the battlefield (`out`: what it did as it came is done; `there`: the same but for what it hears come, which `usedInPlay` asks of the game, and without a trigger that asks for mana, which `cardsOf` counts, or one that is no help). Undefined in a deck that makes no token. */
  const usesAt = tokenSlots.size === 0 ? undefined : (() => {
    type Uses = Record<"hand" | "out" | "there", ReturnType<typeof usesOf>>;
    const kept = new Map<string, Map<DeckSlot, Uses>>();
    return (c: DeckSlot, as: Sizes): Uses => {
      const key = as === AS_PRINTED ? "" : `${as.raised} ${as.power} ${as.toughness}`;
      let at = kept.get(key);
      if (at === undefined) kept.set(key, (at = new Map()));
      let u = at.get(c);
      if (u === undefined) {
        // A trigger that is silent beside what makes our creatures bigger or smaller (`sizeUnsure`) is no use now.
        const own = (trigDefs.get(c) ?? []).filter((d) => { const big = bigOnly.get(d); return !(as.raised && smallOnly.has(d)) && (big === undefined || (as.power >= big.power && as.toughness >= big.toughness)); });
        const acts = (actDefs.get(c) ?? []).map((x) => x.def), scale = scaleDefs.get(c), rules = scale === undefined ? [] : [scale.def.rule], cost = spellCosts.get(c)?.cost, held = marksOf.get(c)?.held !== undefined;
        const stays = own.filter((d) => !(d.self && d.filter === undefined && (d.listen.includes("enters") || d.listen.includes("cast"))));
        // One that only makes us give a creature up is a use where the same card gives something for it (Smothering Abomination: a card).
        const paysBack = stays.some((d) => helpsUs(d) && d.listen.some((v) => LEAVE.some((e) => EVENT_OF_VERB[v] === e))), feeds = (d: ClauseDef): boolean => paysBack && d.steps.some((x) => x.op === "sacrifice" && x.object !== undefined && x.object !== "self");
        at.set(c, (u = {
          hand: usesOf(held ? { costs: [], run: [], rules: [] } : { costs: cost?.waits === undefined ? [cost?.extra] : [], run: [...(spellDefs.get(c) ?? []), ...own, ...acts], rules }, true, as.power),
          out: usesOf({ costs: [], run: [...stays, ...acts], rules }, false, as.power),
          there: usesOf({ costs: [], run: [...stays.filter((d) => d.pay === undefined && (helpsUs(d) || feeds(d))), ...acts], rules }, true, as.power),
        }));
      }
      return u;
    };
  })();
  /** SPEED (#1993): COULD THE CARD EVER HAVE A USE for a token of the kind, whatever stands? Asked once a card of its uses beside permanents that change no size (`AS_PRINTED`): what makes creatures bigger or smaller only takes uses away, and the tokens out only serve them. Most cards have none, and are asked nothing more (`usesMore`; `tokenCheck` asks all the same). */
  const everUsed = { hand: new Map<TokenKind, Map<DeckSlot, boolean>>(), out: new Map<TokenKind, Map<DeckSlot, boolean>>(), there: new Map<TokenKind, Map<DeckSlot, boolean>>() };
  const mayUse = (side: "hand" | "out" | "there", kind: TokenKind, c: DeckSlot): boolean => {
    let of = everUsed[side].get(kind);
    if (of === undefined) everUsed[side].set(kind, (of = new Map<DeckSlot, boolean>()));
    let ever = of.get(c);
    if (ever === undefined) of.set(c, (ever = used(usesAt!(c, AS_PRINTED)[side](kind))));
    return ever;
  };
  /** The creatures a clause makes, listed once a clause. */
  const creaturesMade = new Map<ClauseDef, TokenKind[]>();
  const creaturesOf = (d: ClauseDef): TokenKind[] => { let ks = creaturesMade.get(d); if (ks === undefined) creaturesMade.set(d, (ks = [...kindsMade([d])].filter((k) => !isArtifactKind(k)))); return ks; };
  /** Does a clause of the deck trigger at this step? The engine emits a step's event only then. */
  const listensAt = (verb: string): boolean => triggers.some((d) => d.listen.includes(verb));
  const firstMainOn = listensAt("first-main"), drawStepOn = listensAt("draw-step"), combatOn = listensAt("begin-combat"), secondMainOn = listensAt("second-main");
  /** The clauses that may draw after our first main phase and are not in `endDrawN`: at combat, at the second main phase, and at the end step under a condition. */
  const laterDraw = (d: ClauseDef): boolean => d.pay === undefined && (d.listen.includes("begin-combat") || d.listen.includes("second-main") || (d.listen.includes("end-step") && (d.asks !== undefined || d.moves === true))) && d.steps.some((x) => x.op === "draw");
  let laterDrawOn = false;
  /** WHEELS (`wheels.ts`): does the deck hold a card or an ability that waits for the end of the turn's plays? And our permanents that work for us as an opponent draws, asked only then. */
  /** THE {X} OF EACH COST: every such spell is priced with X = 1 (`parseCost`), but its mana value has none. */
  const xCount = new Map<DeckSlot, number>();
  deck.forEach((dc, i) => { const k = slots[i]!.isLand ? 0 : xInCost(dc); if (k > 0) xCount.set(slots[i]!, k); });
  if (anyXCommander) opts.alsoPrice!.forEach((dc, i) => { const k = xInCost(dc); if (k > 0) xCount.set(extras[i]!, k); });
  /** What the cost of an X spell is with X = n, made once per spell and n. */
  const xCosts = new Map<DeckSlot, Cost[]>();
  /** In a deck with reducers: what the cards out take off each cost by their sum, what comes off it of that, and the tax on it. */
  const cutSum = new Map<DeckSlot, number>(), cutOff = new Map<DeckSlot, number>(), cutTax = new Map<DeckSlot, number>();
  /** The cost of `c` now with so much generic mana more in it (an X). */
  const cutTotal = (c: DeckSlot, more: number): number => { const tax = (cutTax.get(c) ?? 0) + more; return cutPrinted.get(c)!.total + tax - lessBy(cutCard.get(c)!, tax, cutSum.get(c) ?? 0); };
  /** What is off the cost of `c` now: 0 in a deck with no reducer. */
  const offNow = (c: DeckSlot): number => (cutOn ? cutOff.get(c) ?? 0 : 0);
  /** What a held card asks for now, in the hand or at the end of the turn. */
  const heldCostOf = (c: DeckSlot): Cost | null => {
    const h = heldHalves.size === 0 ? undefined : heldHalves.get(c);
    if (h === undefined) return c.cost;
    const n = cutOn ? lessBy(h.half, 0, cutSum.get(c) ?? 0) : 0;
    if (n === 0) return h.cost;
    let cost = h.less.get(n);
    if (cost === undefined) h.less.set(n, (cost = { total: h.cost.total - n, pips: h.cost.pips }));
    return cost;
  };
  /** What the mana `c` gives us is worth: its cost as it would be with no reducer. */
  const worthNow = (c: DeckSlot): number => c.cost!.total + offNow(c);
  /** The cost of `c` written anew (CR 601.2f: the tax first, then the reductions). */
  const reprice = (c: DeckSlot): void => {
    const was = cutPrinted.get(c)!, total = cutTotal(c, 0), r = readOf(c);
    let costs = cutCosts.get(c);
    if (costs === undefined) cutCosts.set(c, (costs = new Map([[was.total, was]])));
    let cost = costs.get(total);
    if (cost === undefined) costs.set(total, (cost = { total, pips: was.pips }));
    c.cost = cost;
    cutOff.set(c, was.total + (cutTax.get(c) ?? 0) - total);
    if (r.late !== NEVER) r.late = total;
    if (xCosts.size !== 0) xCosts.delete(c);
  };
  /** One of ours has entered (1) or left (-1). Says whether any cost has moved, kept as a count (`cutMoved`). */
  let cutMoved = 0;
  const cutBy = (by: DeckSlot, sign: 1 | -1): void => { for (const [n, of] of cutsBy.get(by)!) for (const c of of) { cutSum.set(c, (cutSum.get(c) ?? 0) + sign * n); reprice(c); } cutMoved++; };
  /** The printed costs again, as a game begins. */
  const uncut = (): void => { const all = new Set([...cutSum.keys(), ...cutTax.keys()]); cutSum.clear(); cutTax.clear(); for (const c of all) reprice(c); cutMoved = 0; };
  const xCost = (c: DeckSlot, n: number): Cost => {
    let l = xCosts.get(c);
    if (l === undefined) xCosts.set(c, (l = []));
    return (l[n] ??= { total: cutOn ? cutTotal(c, xCount.get(c)! * (n - 1)) : c.cost!.total + xCount.get(c)! * (n - 1), pips: c.cost!.pips });
  };
  const afterOn = anyAfter || [...actDefs.values()].some((l) => l.some((s) => s.def.wheel === true));
  const punishers = new Map<DeckSlot, Punisher & { /** The cards of the deck that answer `needs`. */ with?: ReadonlySet<DeckSlot> }>();
  if (afterOn) {
    const all = [[deckIn, slots], [opts.alsoPrice ?? [], extras]] as const;
    for (const [cards, of] of all) cards.forEach((dc, i) => {
      const x = of[i]!.isLand ? undefined : profitsFromDraws(dc.card);
      if (x === undefined) return;
      const needs = x.needs;
      punishers.set(of[i]!, needs === undefined ? x : { ...x, with: new Set(all.flatMap(([cs, os]) => cs.flatMap((d, k) => (objectSatisfies({ colors: [needs.colour], ...(needs.type === "permanent" ? {} : { type: needs.type }) } as SubjectFilter, cardFacts(d)) ? [os[k]!] : [])))) });
    });
  }
  for (const [s, ds] of trigDefs) {
    const later = ds.filter(laterDraw).map((def) => ({ def, n: tell(def.steps).draws }));
    if (later.length > 0) { readOf(s).later = later; laterDrawOn = true; }
  }
  const disp: Dispatcher<DeckSlot> = createDispatcher<DeckSlot>({
    heard: (d) => heardBy?.get(d),
    fire: (sub, kind, card) => fireHook(sub, kind, card),
  });
  /** E4f: the marks. A commander may be an accelerant (it is cast from the hand it starts in then, `extras`); none is ever held. */
  const anyAccel = marks.library.some((m) => m.accel !== null) || marks.commanders.some((m) => m.accel !== null);
  const anyHeld = marks.library.some((m) => m.held !== undefined);
  const fxRaw: (s: DeckSlot) => SlotFx<DeckSlot> = lossOn ? (s) => { const r = readOf(s); return r.loss === undefined || lifeFor(s) ? r.fx : LIFE_WAITS; } : (s) => readOf(s).fx;
  for (const [s] of deckDefs.of) { const r = readOf(s), f = r.fx; if (s.cost !== null && !isExtra(s) && f.held === undefined && f.after === undefined && f.ritual === undefined) r.late = s.cost.total; }
  /** The cheapest commander, which the look asks too, and the cheapest card of the deck it ever asks. */
  const bossLow = cutOn && extras.length > 0 ? 0 : Math.min(NEVER, ...extras.map((e) => e.cost?.total ?? NEVER));
  const deckLow = cutOn ? 0 : Math.min(bossLow, ...[...deckDefs.of.keys()].map((s) => readOf(s).late));
  /** A deck with no fixer, ritual, tutor, draw, accelerant or held card never looks a card up. */
  const fxOf: (s: DeckSlot) => SlotFx<DeckSlot> = anyRitual || anyTutor || anyFixer || anyDraw || anyAccel || anyHeld || anyExtra || anyAfter || anyMade || anyLeast || lossOn ? fxRaw : () => PLAIN_FX;
  /** Is the card held (E4f, `policy.ts`: an answer or a protection spell, never cast)? A deck with none never looks a card up. */
  const heldOf: (s: DeckSlot) => HeldKind | undefined = anyHeld ? (s) => readOf(s).fx.held : () => undefined;
  /** THE COMMANDERS THAT CAN GIVE UP THEMSELVES as they enter ("When Commander Greven il-Vec enters, sacrifice a creature"), with what each asks for (`onlyItself`). One that also gains by its own casting, coming or leaving is none. */
  const selfGivers = new Map<DeckSlot, SubjectFilter | "self">();
  for (const e of extras) {
    const defs = trigDefs.get(e) ?? [], gives = defs.filter((d) => d.self && d.listen.includes("enters") && d.pay === undefined && d.asks === undefined).flatMap((d) => d.steps).find((x) => x.op === "sacrifice" && x.may !== true && x.object !== undefined);
    if (gives === undefined || (gives.object !== "self" && !objectSatisfies(gives.object!, factsAs(e, e)))) continue;
    if (!defs.some((d) => d.self && helpsUs(d) && d.listen.some((v) => [EV_CAST, EV_ENTERS, ...LEAVE].some((k) => EVENT_OF_VERB[v] === k)))) selfGivers.set(e, gives.object!);
  }
  /** The commanders that are accelerants (they start in the hand, not the command zone): few, so a commander is asked by identity, with no lookup. */
  const accelExtras = extras.filter((e) => marksOf.get(e)!.accel !== null);
  const isExtraAccel: (s: DeckSlot) => boolean = accelExtras.length === 0 ? () => false : accelExtras.length === 1 ? ((a0) => (s) => s === a0)(accelExtras[0]!) : (s) => accelExtras.includes(s);
  const ritualAt: (s: DeckSlot) => AddManaEffect | undefined = anyRitual ? (s) => readOf(s).fx.ritual : () => undefined;
  const tutorAt: (s: DeckSlot) => ReadonlySet<DeckSlot> | undefined = anyTutor ? (s) => readOf(s).fx.tutor : () => undefined;
  /** The colour mask of each mana a ritual adds on turn `turn`: its printed units, or one of the colour per card in an opponent's assumed hand. */
  const addsOfRitual = (r: AddManaEffect, turn: number): number[] => r.units ?? Array<number>(opponentHandSize(turn)).fill(r.perOppCard!);
  // THE DECK'S COLOUR WEIGHT (owner 2026-12-06; used by a fetch's choice, under `castPlainSpells` only): per colour, the number of coloured pips across every nonland card's cost and the commander's (a hybrid pip counts for each of its colours), computed once per deck. A land's weight is the sum over its colours,
  // so a dual land of the two heaviest colours outweighs either basic.
  const colourWeight = Array<number>(COLORS.length).fill(0);
  for (const sl of priced) if (!waiting(sl)) for (const pip of sl.cost?.pips ?? []) for (let i = 0; i < COLORS.length; i++) if ((pip & (1 << i)) !== 0) colourWeight[i]!++;
  const landWeight = (x: DeckSlot): number => { const colors = manaOf(x).colors; return colourWeight.reduce((n, w, i) => n + ((colors & (1 << i)) !== 0 ? w : 0), 0); };
  // THE BOARD-COUNT GATES IN THIS DECK (owner 2026-10-13: timed turn by turn). The game counts the permanents it puts onto the battlefield -- the lands it plays, the rocks and dorks and draw spells it casts, a fetched land, the plain spells the ledger paid for --
  // and a source's gate holds on a turn when `need` of the permanents the gate names are out. The fork has no proxy for a permanent the model does not cast: under the options the plain step IS the cast.
  const boardGates = [...new Map([...slots, ...extras].flatMap((x) => [manaOf(x).output.gated?.gate, manaOf(x).colourGate]).filter((g): g is BoardGate => g !== undefined).map((g) => [JSON.stringify(g), g] as const)).values()];
  // A PROBABILITY IS PER CARD, NOT PER COPY (roadmap N1). `byCardHits` keys on NAME, so a deck
  // running 30 Dragon's Approach accumulated 30 hits per trial-turn and printed 2,934%. The event
  // "this card is castable" is a property of the board and the COST, which every copy shares, so it
  // is counted on the first slot of each name and skipped on the rest. `affordable` below still
  // counts every copy, deliberately: that share really is 30 castable cards of 99.
  const seenName = new Set<string>();
  const countsForByCard = priced.map((s) => { const first = !seenName.has(s.name); seenName.add(s.name); return first; });

  // EVERY PRICED SLOT IS ITS OWN CLASS: casting and discard give a non-accelerant nonland a second channel (unit 4.2), so pooling is off under the options and each slot's cell is its own samples.
  // (So the cells are walked by slot, not by class: see `heldIdx`.)

  const manaAt: number[][] = Array.from({ length: turns }, () => [] as number[]);
  const kinds: SeenKind[] = ["land", "cheap", "dear"];
  const kindOf = (c: DeckSlot): SeenKind => seenKind(c.isLand, c.manaValue);
  const copies: Record<SeenKind, number> = { land: 0, cheap: 0, dear: 0 };
  for (const sl of slots) copies[kindOf(sl)]++;
  const game: Game<DeckSlot, Bf> = newGame<DeckSlot, Bf>();
  // THE STACK (E5a, `stack.ts`), one for the run, emptied per trial. Spells and activated abilities go on it as they are cast or activated and resolve at once (nobody responds); the trace sink is the test's.
  const stk = newStack(...(tokenSlots.size > 0 ? [TOKEN_STACK, TOKEN_BOUND] : []));
  stk.sink = opts.stackTrace ?? null;
  // STATE-BASED ACTIONS (`sba.ts`): a deck none of whose permanents a check can act on never asks for one at an enter, which is every deck today; the counters of the run start from zero and name the cards the toughness check leaves alone (A3f).
  resetSbaStats();
  const sbaOn = deckDefs.sbaMask !== 0;
  sbaStats.exempt = deckDefs.sbaExempt.map((c) => c.name).sort();
  /** THE POLICY'S CHOICES (E4f, `policy.ts`), one for the run: the discard, the accelerant, fixer, draw and tutor picks, the plain choice's call. The stream is read live (`policyRand` is set at the top of each game). */
  /** CAN THE COST BESIDE MANA OF `c`, A CARD OF THE HAND OR A PERMANENT WHOSE ABILITY IS ASKED FOR, BE PAID NOW: enough other cards to discard, enough permanents to sacrifice, and life that stays at `LIFE_FLOOR` or more (a cost of 0 life can always be paid: CR 118.3b). (A land pays only once the turn's land is down, which every place that asks sees to: `castAccelerants` plays a drawn land first. `extraCheck` asks it.) */
  /** The tokens of ours made and gone so far, as a number: what is kept of them is good while it stands. */
  let tokenVer = 0;
  /** SPEED (#1993): HOW MANY OF OUR TOKENS A COST THAT ASKS FOR `f` COULD TAKE, and how many of those are Treasures; kept until a token is made or leaves (`tokenVer`, which only rises: a new game begins with none, and its first is made). `tokenCheck` counts again. */
  const fitting = new Map<SubjectFilter, { ver: number; n: number; mana: number }>();
  const tokensFor = (f: SubjectFilter): { ver: number; n: number; mana: number } => {
    let k = fitting.get(f);
    if (k === undefined) fitting.set(f, (k = { ver: -1, n: 0, mana: 0 }));
    if (k.ver === tokenVer && !tokenCheck.on) return k;
    let n = 0, mana = 0;
    for (const r of game.tokens) if (fits(f, tokenSlots.get(r.kind)!)) { n += r.n; if (MANA_KINDS.has(r.kind)) mana += r.n; }
    if (k.ver === tokenVer && (k.n !== n || k.mana !== mana)) throw new Error(`legacy: ${k.n} token(s) and ${k.mana} Treasure(s) were kept for ${JSON.stringify(f)} at T${game.turn}, and there are ${n} and ${mana}`);
    k.ver = tokenVer; k.n = n; k.mana = mana;
    return k;
  };
  const extraReady = (c: DeckSlot, extra: ExtraCost | null, src: Bf | null = null): boolean => {
    if (extra === null) return false;
    const d = extra.discard, s = extra.sacrifice;
    if (d !== undefined) {
      let n = 0;
      for (const h of game.hand) if (h !== c && !outside(h) && (d.land !== true || fitsAsCard(LAND_CARD, h))) n++;
      if (n < d.n) return false;
    }
    if (s !== undefined && landCost(extra)) {
      let n = 0;
      for (const p of game.battlefield) if (p.land !== undefined && objectSatisfies(s.filter, factsAs(p.card!, null))) n++;
      if (n < s.n || landsBack(c) < s.n) return false;
    } else if (s !== undefined) {
      let n = 0;
      // The Treasures offered for mana are used up by it.
      if (game.tokens.length !== 0) { const k = tokensFor(s.filter); n = k.n - Math.min(offered, k.mana); }
      if (n < s.n && (anyToken || src === null || handEmpty())) { const real = src === null || handEmpty(); for (const p of game.battlefield) if (mayGiveUp(p, s.filter, src, real)) n++; }
      if (n < s.n) return false;
    }
    const life = lifeOf(extra);
    return life === 0 || game.life - life >= LIFE_FLOOR;
  };
  /** The lands the spell `c` would put onto the battlefield from the library as it stands. */
  const landsBack = (c: DeckSlot): number => landsOf(spellDefs.get(c) ?? []);
  /** The lands these clauses would, together. */
  const landsOf = (ds: readonly ClauseDef[]): number => ds.reduce((n, d) => {
    const find = d.steps.find((x) => x.op === "search"), most = landsPutBy(d.steps);
    if (find === undefined || most === 0) return n;
    const pool = searchPools.get(find)!.pool;
    let left = 0;
    for (const x of game.library) if (pool.has(x) && ++left === most) break;
    return n + left;
  }, 0);
  /** AN EMPTY HAND (owner rulings 2026-12-22, item 2, and 2026-12-23, item 2; what it means is a session reading): no nonland card is left in it. A land with a spell on its front is a land here as well. A held answer is a card, and so is one that waits for its cost, and one in exile we may still play next turn; a land is not, nor a commander the engine keeps there for the command zone. */
  const handEmpty = (): boolean => { for (const h of game.hand) if (!h.isLand && !isExtra(h) && !(lent.size !== 0 && (lent.get(h) ?? Infinity) <= game.turn)) return false; return true; };
  /** May the pilot sacrifice the card `p` for a cost that asks for `f` (a token of `Game.tokens` goes before any, `spareToken`): with `real` a card of `fodder`, that the printed words admit. `src`: the permanent whose ability it pays for; `real` is then the empty hand, for an ability can be used again (owner ruling 2026-12-23, item 2), where a spell is cast once.
   *  CEILING: an ability never sacrifices its own permanent for a word that would admit it (Dockside Chef is a creature): it keeps the ability, an under-claim of one card. */
  const mayGiveUp = (p: Bf, f: SubjectFilter, src: Bf | null, real: boolean): boolean => {
    if (p.card === null || p === src) return false;
    const facts = slotFacts.get(p.card)!;
    if (!facts.token && !(real && fodder.has(p.card))) return false;
    return facts.token ? fits(f, p.card) : fitsNow(f, p.card, null);
  };
  /** SPEED (#1993): does any card of the run carry the token fact? With none, and no real card allowed, nothing can be given up and the battlefield is not walked. */
  const anyToken = deck.some((_, i) => slotFacts.get(slots[i]!)!.token);
  /** How many Treasures stand on the board as an offer to pay with (`offer`, in the main phase); 0 outside a question. */
  let offered = 0;
  /** THE HELD ANSWER AND A VICTIM THE MANA COUNTS, set by each main phase (`holdAfter` there): is the reserve still payable once the cost is paid? `reserveKept` (`extraCheck`): is it, now that it has been? */
  let staysPayable: (c: DeckSlot, extra: ExtraCost) => boolean = () => true;
  let enough: (c: DeckSlot) => boolean = () => false;
  let reserveKept: () => boolean = () => true;
  /** The next land given up for the cost of a spell whose mana is paid, its place in the turn's payments already renamed (`landsPaid`, `renameGone`); set by each main phase. */
  let giveLand: (f: SubjectFilter, keep?: ReadonlySet<DeckSlot>) => Bf | undefined = () => undefined;
  const choices = makeChoicePolicy<DeckSlot>({
    game, defs: deckDefs.of, fxOf, extraReady, staysPayable: (c, x) => staysPayable(c, x), enough: (c) => enough(c), commanders: extras, any: { accel: anyAccel, fixer: anyFixer, drawOrTutor: anyDraw || anyTutor },
    runStream: runRand !== undefined, rand: () => policyRand(), shuffled: policyShuffled, tiePick, check: opts.memoCheck === true, ...(cutOn ? { priceOf: (c: DeckSlot) => c.manaValue - offNow(c) } : {}), ...(lendOn ? { ends: (c: DeckSlot) => lent.get(c) ?? Infinity } : {}),
  });
  const deckSet = new Set<DeckSlot>(slots);
  const seenSum: Record<SeenKind, number[]> = { land: Array(turns).fill(0), cheap: Array(turns).fill(0), dear: Array(turns).fill(0) };
  // Per priced turn, the histogram of plain spells cast by then, the end step after it included (`OptionsOnResult.plainCast`): holes are zeros, filled in at the end.
  const plainRows: number[][] = Array.from({ length: turns }, () => [] as number[]);
  // Per priced turn, the histogram of cards available by its end (`SimulateResult.cardsAvailable`), and per game with "perGame".
  const availRows: number[][] = Array.from({ length: turns }, () => [] as number[]);
  const availGames: number[][] = Array.from({ length: turns }, () => [] as number[]), againGames: number[][] = Array.from({ length: turns }, () => [] as number[]);
  const availBottomed: number[] = [];
  // DO-NOTHING TURNS (`SimulateResult.doNothing`): the games per series and priced turn, the per-game codes with "perGame", and the memo of "is this one cost payable alone on this board" (a pure function of the board's content, kept across games).
  const dnRows = { a: Array<number>(turns).fill(0), b: Array<number>(turns).fill(0), c: Array<number>(turns).fill(0), cmd: Array<number>(turns).fill(0) };
  const dnGames: number[][] = Array.from({ length: turns }, () => [] as number[]);
  const dnPay: number[][] = Array.from({ length: turns }, () => [] as number[]);
  const dnOther: { trial: number; turn: number; cards: string[] }[] = [];
  const dnMemo = new Map<number | string, boolean>();
  // H1 (`holdUp: "held"`): per priced turn, the games whose turn was under-reserved (a held instant in hand and none payable by the hold board), and per game with `doNothing: "perGame"`. R's content is named by `reserveIds`, for memo keys.
  const urRows = Array<number>(turns).fill(0);
  const urGames: number[][] = Array.from({ length: turns }, () => [] as number[]);
  const fhTurn = Array<number>(trials).fill(0), fsTurn = Array<number>(trials).fill(0);
  const reserveIds = new Map<string, HeldReserve>();
  const dnHeld: number[][] = Array.from({ length: turns }, () => [] as number[]);
  // INTERACTION HELD WITH MANA UP (`SimulateResult.heldManaUp`): the games per priced turn, the count histograms, the per-game values with "perGame", and the memo of "is this one cost payable after the turn's steps on this board".
  const hmRows = { answer: Array<number>(turns).fill(0), protection: Array<number>(turns).fill(0), answerCount: Array.from({ length: turns }, () => [] as number[]), protectionCount: Array.from({ length: turns }, () => [] as number[]) };
  const hmGames = { answer: [] as number[][], protection: [] as number[][], answerCount: [] as number[][], protectionCount: [] as number[][], answerInHand: [] as number[][], protectionInHand: [] as number[][], standingKept: [] as number[][] };
  for (const k of Object.keys(hmGames) as (keyof typeof hmGames)[]) for (let i = 0; i < turns; i++) hmGames[k].push([]);
  const hmMemo = new Map<string, boolean>();
  // LANDS IN HAND AGAINST CASTABLE SPELLS (`SimulateResult.landsInHand`): the histograms per priced turn, and per game with "perGame".
  const liLands: number[][] = Array.from({ length: turns }, () => [] as number[]);
  const liCast: number[][] = Array.from({ length: turns }, () => [] as number[]);
  const liJoint: number[][][] = Array.from({ length: turns }, () => [] as number[][]);
  const liGames = { lands: [] as number[][], castable: [] as number[][], activations: [] as number[][], seen: [] as number[][], played: [] as number[][], discarded: [] as number[][] };
  for (const k of Object.keys(liGames) as (keyof typeof liGames)[]) for (let i = 0; i < turns; i++) liGames[k].push([]);
  // CARDS NEVER CASTABLE (`SimulateResult.neverCastable`): per priced card name, the games that saw it and the games it was never payable in.
  /** Games by counting slot, and the slots in the order they were first seen. */
  const ncSeen: number[] = Array(priced.length).fill(0), ncNever: number[] = Array(priced.length).fill(0), ncOrder: number[] = [];
  const ncPerDeck: number[] = [];
  const ncGames: number[] = [];
  // No combat in the fork (`combatTo` is not an option), so no turn is played past `turns` and the result's `killTurns` is empty, as `simulate` returns it without `combatTo`.
  const killTurns: { one: number[]; table: number[] } = { one: [], table: [] };
  const fastFirst = new Map<string, number[]>(extras.map((e) => [e.name, Array(turns).fill(0)]));
  const payableShareAt: number[][] = Array.from({ length: turns }, () => [] as number[]);
  // PAYABLE SHARE IN 5% BINS (`payableShareBins`, 4.8a): per turn, 21 integer counts; bin b = floor(20 * affordable / n) in integer arithmetic, so a share that is an exact multiple of 0.05 lands in its own bin whatever the float of `affordable / n` is. Only with the option.
  const psbOn = opts.payableShareBins === true;
  const psBins: number[][] = Array.from({ length: turns }, () => new Array<number>(21).fill(0));
  const byCardHits = new Map<string, number[]>();
  const byCardCastHits = new Map<string, number[]>();
  const heldHits = new Map<string, number[]>();
  for (const s of priced) {
    if (!byCardHits.has(s.name)) byCardHits.set(s.name, Array(turns).fill(0));
    if (!byCardCastHits.has(s.name)) byCardCastHits.set(s.name, Array(turns).fill(0));
    if (!heldHits.has(s.name)) heldHits.set(s.name, Array(turns).fill(0));
  }

  const forceTurn = opts.forceTurn ?? 0;
  // FORCED MODE shuffles only the prefix a short trial can consume: 7 + turn draws, plus at most one
  // library removal per fetch SLOT in the deck (each fires once) -- an exact bound, so the partial
  // Fisher-Yates prefix is a uniform permutation prefix and never reads unshuffled tail.
  // A TUTOR SEARCHES THE WHOLE LIBRARY, so a partly shuffled one would hand it the unshuffled tail in
  // deck order (review): with a tutor in the deck, forced mode shuffles it all.
  // A deck with a runnable clause shuffles it all: a clause's draws and searches can outrun the prefix.
  const prefixK = opts.forceName !== undefined && !(spellDefs.size + trigDefs.size + actDefs.size > 0) && !slots.some((s) => tutorAt(s) !== undefined)
    ? Math.min(slots.length, 7 + forceTurn + deckDefs.fetchSlots + 1)
    : slots.length;
  // THE CHEAPEST COMMANDER, for the keep rule's "a play by turn 3".
  const commanderMv = Math.min(Infinity, ...extras.filter((e) => !waiting(e)).map((e) => e.manaValue));
  /** DOES A CARD OF THE LIBRARY LIE WHERE A LOOK OR A PUT LEFT IT, on top or on the bottom? Only then does a shuffle change what is known of the order, and only then does it move a card or draw a random number (`reshuffle`; CR 701.24a). */
  let stacked = false;
  const mixAll = (library: DeckSlot[]): void => {
    for (let i = library.length - 1; i > 0; i--) {
      const j = Math.floor(gameRand() * (i + 1));
      [library[i], library[j]] = [library[j]!, library[i]!];
    }
  };
  const reshuffle = (): void => { if (stacked) { stacked = false; mixAll(game.library); } };
  const shuffled = (): DeckSlot[] => {
    const library = [...slots];
    stacked = false;
    if (prefixK >= library.length) {
      // Fisher-Yates against the seeded generator, so a run is reproducible card-for-card.
      mixAll(library);
    } else {
      for (let i = 0; i < prefixK; i++) {
        const j = i + Math.floor(gameRand() * (library.length - i));
        [library[i], library[j]] = [library[j], library[i]];
      }
    }
    if (opts.forceName !== undefined) {
      // Conditioning by construction, IN EACH CANDIDATE SHUFFLE, so the keep decision sees the forced
      // card when it is in the seven (review: placing it after the keep skipped the selection a cheap
      // card makes). The other cards stay a uniform shuffle; moving it to a uniform slot among the
      // first 7+turn is the conditional law of "drawn by turn" for that shuffle.
      const at = library.findIndex((s) => s.name === opts.forceName);
      const target = Math.floor(gameRand() * (7 + forceTurn));
      const [x] = library.splice(at, 1);
      library.splice(target, 0, x!);
    }
    return library;
  };
  const keeps = (h: readonly DeckSlot[]): boolean => keepsHand(
    h.filter((c) => c.isLand).length,
    Math.min(Infinity, ...h.filter((c) => !c.isLand && !waiting(c)).map((c) => c.manaValue)),
    commanderMv,
  );
  // AMORTISED STATE (#2004). None of it is read by a decision: each is a cheaper name for something the run already asked for, and the answers are the ones it had.
  // A COST, ONCE: its pips as the checker reads them (`payPips`) and a small id for the memo keys (equal costs share one, as the keys' `total|pips` text did). A cost that is absent is its mana value as generic, one object per value.
  const costIds = new Map<string, number>();
  // SPEED (#1993): the answer rides on the cost object itself, under a symbol (as a board's number does, `BOARD_ID`), with the run's table beside it: a cost another run tagged is read anew. Under `memoCheck` the tag is made again at every use and compared.
  // `askOne`'s kept answers: per cost, the state it was last asked in and the answer. `askEra` counts the main phases and end-step looks of the run, so a state of an earlier one is never this one's.
  const askPlain = new Float64Array(ASK_COSTS).fill(-1), yesPlain = new Uint8Array(ASK_COSTS), askOffered = new Float64Array(ASK_COSTS).fill(-1), yesOffered = new Uint8Array(ASK_COSTS);
  let askEra = 0;
  /** The end-of-turn look at the held cards (`heldManaUp`): per cost, the look it was asked in and the answer (`hmEra * 2 + answer`; the first look is 1). */
  const hmKept = new Int32Array(ASK_COSTS);
  let hmEra = 0;
  const infoOf = (c: Cost): CostInfo => {
    let x = (c as TaggedCost)[COST_INFO];
    if (x === undefined || x.of !== costIds || opts.memoCheck) {
      const was = x !== undefined && x.of === costIds ? x : undefined;
      const k = `${c.total}|${c.pips.join(",")}`;
      let id = costIds.get(k);
      if (id === undefined) { id = costIds.size; costIds.set(k, id); }
      if (was !== undefined) { if (was.id !== id || was.pips.join(",") !== payPips(c.total, c.pips).join(",")) throw new Error(`legacy: the kept reading of the cost ${k} is stale`); return was; }
      const pips = payPips(c.total, c.pips);
      x = { id, pips, any: pips.every((p) => p === "any"), of: costIds };
      // Not enumerable: a copy of the cost (a spread, `Object.assign`) or a deep comparison of it never carries the tag.
      Object.defineProperty(c, COST_INFO, { value: x, writable: true, configurable: true });
    }
    return x;
  };
  const genericCosts = new Map<number, Cost>();
  const costOf = (mv: number, cost: Cost | null | undefined): Cost => {
    if (cost) return cost;
    let c = genericCosts.get(mv);
    if (c === undefined) { c = { total: mv, pips: [] }; genericCosts.set(mv, c); }
    return c;
  };
  // A BOARD'S CONTENT, AS A SMALL NUMBER: the memos kept across games are keyed on what a board holds (`contentOf`), and the number stands for that text (the same text, the same number). The table is emptied only between games, with the memos that hold its numbers.
  // (The number and the hold board below ride on the board array itself, under a symbol: a WeakMap did the same at several times the cost per question. `idEpoch` retires the numbers of an emptied table.)
  let idEpoch = 0;
  const contentIds = new Map<string, number>();
  const idOfBoard = (b: readonly PaySource[]): number => {
    const tagged = b as Tagged;
    if (tagged[BOARD_ID] !== undefined && tagged[BOARD_EPOCH] === idEpoch) return tagged[BOARD_ID];
    const text = contentOf(b);
    let id = contentIds.get(text);
    if (id === undefined) { id = contentIds.size; contentIds.set(text, id); }
    tagged[BOARD_ID] = id; tagged[BOARD_EPOCH] = idEpoch;
    return id;
  };
  // THE HOLD BOARD OF A BOARD, ONCE (`heldBoard`, in the turn): a board is never changed after it is built and nothing a hold board reads changes under it but a keeper entering (`perms`), so the answer is kept per board.
  // DIRECT (the pool arm of a product call): the checker is cheap enough that a question is asked again rather than looked up by the board's content across games; the memos within a turn stay. The ledger arm, the trace and `memoCheck` keep every memo as it was.
  const direct = poolArm && !rec && opts.memoCheck !== true;
  const aloneNow = new Map<number, boolean>();
  /** `aloneNow` for a cost-set reserve (`holdUp: "held"`), keyed on the text of the reserve, the cost and which board pays. */
  const aloneHeld = new Map<string, boolean>();
  /** No board gate in the deck, and (L2) no literally read scaling source on the battlefield: nothing reads `perms`. A source entering turns it off for the rest of the game (`enter`); it is reset with each game. */
  let noGates = boardGates.length === 0;
  // Does a permanent count for some board gate of the deck (the plain choice's `helps`)? Asked of the same few permanents every turn.
  const permHelps = new Map<Perm, boolean>();
  const helpsPerm = (q: Perm): boolean => { let h = permHelps.get(q); if (h === undefined) { h = boardGates.some((g) => permCounts(g, q)); permHelps.set(q, h); } return h || (scaleLive > 0 && scaleRaise(q)); };
  /** L2: does this permanent raise the count of a read scaling source that is on the battlefield and can still tap this turn (CR 605.3b)? Set by each main phase (`scaleRaise` there, with the rule); asked only while a read source stands (`scaleLive`): with none, no board reads `perms` for a count. */
  let scaleRaise: (q: Perm) => boolean = () => false;
  /** The literally read scaling taps on this game's battlefield. */
  let scaleLive = 0;
  /** Those sources' readings, and a version that moves when a permanent enters that raises the count of one of them: with no board gate in the deck, the real board reads `perms` only through them, so its memo (`ledgerBoard`) is kept across every other permanent (before, every entering permanent rebuilt the board once a source stood). */
  const scaleStanding: ScaleDef[] = [];
  let scaleVer = 0;
  /** THE COUNT OF EACH STANDING SOURCE, KEPT AS THE BATTLEFIELD GROWS (#2027; `accAdd`, scaling.ts): one number per entry of `scaleStanding`, over the permanents that have really entered (`permsReal` of `perms`: a hypothetical board pushes its permanents after them and takes them off again). Negative: the count cannot be kept (scaling.ts) and is read from scratch. */
  const scaleAcc: number[] = [];
  let permsReal = 0;
  const gatesOn = boardGates.length > 0;
  // THE PRICED CARDS' CELLS, by index instead of by name: the rows of the three hit tables, the cost each is priced at, and its cost key as a small number.
  // SPEED (#1993): one flat table each, a row of `turns` cells a name (`rowAt`: where a card's row starts), written every turn for every card seen and copied into the maps once, as the run ends.
  const rowNames = [...heldHits.keys()], rowOfName = new Map(rowNames.map((n, k) => [n, k * turns] as const));
  const rowAt = Int32Array.from(priced, (x) => rowOfName.get(x.name)!);
  const heldN = new Int32Array(rowNames.length * turns), hitN = new Int32Array(heldN.length), castN = new Int32Array(heldN.length);
  const writeRows = (): void => { rowNames.forEach((n, k) => { for (const [map, from] of [[heldHits, heldN], [byCardHits, hitN], [byCardCastHits, castN]] as const) { const row = map.get(n)!; for (let i = 0; i < turns; i++) row[i]! += from[k * turns + i]!; } }); };
  // What a card costs in the counts of what the mana makes castable: its printed cost, whatever the commander tax of the game (`taxed`).
  const printedCost = priced.map((x) => x.cost), priceOf = priced.map((x) => x.cost?.total ?? x.manaValue);
  const costKeyIds = new Map<string, number>();
  const costKeyOf = priced.map((x) => { let id = costKeyIds.get(x.costKey); if (id === undefined) { id = costKeyIds.size; costKeyIds.set(x.costKey, id); } return id; });
  /** Per cost, the turn it was last asked on and the answer (`castEra * 2 + answer`; the first turn is 1), so nothing is emptied between turns. */
  const castableNow = new Int32Array(costKeyIds.size);
  let castEra = 0;
  // The counting slot of each priced name (`countsForByCard`), for the cards a game has seen; and the non-extra priced costs, for `affordable`.
  const countIdx = new Map<string, number>();
  priced.forEach((x, i) => { if (countsForByCard[i]) countIdx.set(x.name, i); });
  for (const s of [...slots, ...extras]) readOf(s).cell = countIdx.get(s.name) ?? -1;
  // The names a game has seen, for the two that read them: the observer and the forced mode.
  const namesSeen = opts.observe !== undefined || opts.forceName !== undefined;
  const shareCosts = nonlands.map((x) => x.cost?.total ?? x.manaValue).sort((a, b) => a - b);
  const isHeld = new Uint8Array(priced.length);
  // The counting slots `byCardCastable`'s cell has been a hit for in this game (`neverCastable`).
  const everPaid = new Uint8Array(priced.length);
  // Is a type line's front face Basic? Asked at every land drop of every game, of the deck's few type lines.
  const basicLines = new Map<string, boolean>();
  const isBasicLine = (typeLine: string): boolean => { let b = basicLines.get(typeLine); if (b === undefined) { b = /\bbasic\b/i.test(typeLine.split(" // ")[0]!.split(/\s[—–-]\s/)[0]!); basicLines.set(typeLine, b); } return b; };
  const flushE2 = (trial: number): void => { if (rec) { const { turn: _t, ...g } = e2; opts.e2Trace!({ trial, ...g }); e2.differing = 0; e2.float = 0; e2.planMismatch = 0; e2.replays = 0; e2.replayMs = 0; e2.unexplained = 0; e2.ledgerOnly = 0; e2.offPhase = false; e2.holdFloat = 0; e2.commitRefused = 0; e2.keeperDropped = 0; e2.timingCards = 0; e2.keeperHeld = 0; e2.plainTurns = []; e2.fastTurns = []; e2.castableTurns = []; e2.where = undefined; } };
  // THE GAME'S SCOPE, MADE ONCE PER RUN (#2036). Every closure a game runs (`take`, `drawCards`, `enter`, the land rules and policy, the step handlers, the main phase) is made here, once, and reads the game's state from the `let`s of this block; the trial loop at its end resets that state for each game, in the order the game always set it up, and makes no closure.
  // A game's collections are still made new for each game (`lands = []`), so nothing a game hands out is changed by the next one. Before, all of this was built again for every game (and the main phase's part for every turn): under tsx each closure made also paid esbuild's keep-names helper (`__name`, a `defineProperty`), a third of a run's time.
  {
    let t = 0;
    const sight = opts.sightTrace;
    const seeOff = sight !== undefined ? (h: readonly DeckSlot[]): void => { for (const c of h) sight({ trial: t, turn: 0, how: "seven", card: c.name }); } : (h: readonly DeckSlot[]): void => { if (rec) for (const c of h) if (offNames.has(c.name)) e2.offPhase = true; };
    // EVERY CARD THIS TRIAL HAS SEEN, and it never forgets one (T18b). "Still in hand" is the wrong
    // condition and it inverted the answer on exactly the cards a deck is happiest to draw: rule 3
    // casts accelerants greedily, so `Sol Ring` had already LEFT the hand by the time the cell below
    // was scored and read as held in 5 trials of 2,000 -- not 8% of them, which is what a singleton
    // in an opening seven actually is. A zero-mana rock read 0 and would have printed 0%.
    let drawn = new Set<string>();
    let heldIdx: number[] = [];
    const holdCell = (i: number): void => {
      if (i < 0 || isHeld[i] === 1) return;
      isHeld[i] = 1;
      let at = heldIdx.length;
      heldIdx.push(i);
      for (; at > 0 && heldIdx[at - 1]! > i; at--) heldIdx[at] = heldIdx[at - 1]!;
      heldIdx[at] = i;
    };
    const saw = (c: DeckSlot): void => { if (namesSeen) drawn.add(c.name); holdCell(readOf(c).cell); };
    /** DIFFERENT CARDS SEEN (#2147): a copy counts the first time it reaches the hand in a game. One put back on the library and drawn again (Brainstorm) is no new card, and neither is one that comes back from the graveyard or the battlefield; one milled and then returned is. */
    const isNew = (c: DeckSlot): boolean => { const r = readOf(c); if (r.seen === t) return false; r.seen = t; return true; };
    // Counted per COPY, not per name: forty Mountains share a name.
    let seenNow: Record<SeenKind, number> = { land: 0, cheap: 0, dear: 0 };
    /** THE GAME IS BEING WRITTEN DOWN for the other arm (`SharedGames`): the greedy arm of a pair, until a held instant reaches the hand. `note` appends one number. */
    let noting = false;
    const log = share === undefined ? [] : share.log;
    let logN = 0;
    const note = (n: number): void => { log[logN++] = n; };
    // Every copy that has reached the hand, once: the kept hand here, then each `take` (the commander in the hand for its mana is added after this line and never counted).
    let avail: number;
    /** How often a copy that had been there came to the hand again (`cardsAvailableAgain`). */
    let again = 0;
    // THE LAND LEDGER (`landsInHand`, falsifier F2): every land that has reached the hand (kept hand, draws, tutors, land-to-hand spells), the land drops, and the lands the cleanup cut. Counting only.
    let landsSeen: number, landsPlayed: number, landsDiscarded: number;
    let startedAt = new Set<string>();
    /** The cards that have reached the hand (`take`), and how many had when the plain step last looked at it (`lateCard`). */
    let took = 0, tookPlain = 0;
    // The plain spells this game has cast so far (`castPlainSpells`).
    let plainCount = 0;
    // THE COMMANDERS CAST FROM THE COMMAND ZONE (unit 4.5e, `castPlainSpells` only): on the battlefield for the rest of the game, so they leave `liveCommanders`.
    let cmdCast = new Set<DeckSlot>();
    /** A commander cast leaves the command zone (`game.command`). */
    const leaveCommand = (c: DeckSlot): void => { const k = game.command.indexOf(c); if (k >= 0) game.command.splice(k, 1); };
    const tookIt = (c: DeckSlot): void => { took++; saw(c); if (isNew(c)) { seenNow[kindOf(c)]++; avail++; } else again++; if (c.isLand) landsSeen++; };
    const take = (c: DeckSlot): void => { if (noting && readOf(c).inst) noting = false; if (rec && offNames.has(c.name)) e2.offPhase = true; game.hand.push(c); tookIt(c); };
    /** A CARD OF THE LIBRARY IS EXILED, AND WE MAY PLAY IT: it waits where it can be chosen, until the window ends (`lent`). It is a card seen, as one that reached the hand is (`cardsAvailable`), where the words let it be played: of "choose one" the one chosen, and no land by "cast" (CR 701.18b).
     *  An answer we hold is of use while the opponents' turns are still to come, and is gone at once where it is not.
     *  CEILING: a card with a land on its back is a land to the engine, so by "cast" it is lost though its front is a spell; "you may cast" a land appears on one card of the 277 decks (Apex of Power, 2 slots). */
    const lend = (c: DeckSlot, p: ExilePlay): void => {
      if (p.how === "cast" && c.isLand) { spoil(c); return; }
      const over = stubOn || game.step >= Step.End, last = p.until === "exiled" ? Infinity : p.until === "next-turn" || (p.until === "end-step" && over) ? game.turn + 1 : over ? game.turn - 1 : game.turn;
      castSeen.delete(c); proxied.delete(c);
      sight?.({ trial: t, turn: game.turn, how: "found-hand", card: c.name });
      if (last < game.turn || (fxRaw(c).held !== undefined && last <= game.turn)) { tookIt(c); if (c.isLand) landsDiscarded++; spoil(c); return; }
      lent.set(c, last);
      take(c);
      if (clauseTraceOn) opts.clauseTrace!({ life: game.life, lib: game.library.length, gy: game.graveyard.length, trial: t, turn: game.turn, kind: "lend", event: last === Infinity ? -1 : last - game.turn, card: c.name, hand: game.hand.length });
    };
    /** It stays in exile for good. */
    const spoil = (c: DeckSlot): void => {
      game.exile.push(c);
      if (clauseTraceOn) opts.clauseTrace!({ life: game.life, lib: game.library.length, gy: game.graveyard.length, trial: t, turn: game.turn, kind: "spoil", event: 0, card: c.name, hand: game.hand.length });
    };
    /** THE WINDOWS THAT END: as the turn does (CR 514.2), and for an answer we hold as its last turn of ours begins, for no opponent's turn comes after it (`held`). */
    const lapse = (held: boolean): void => {
      for (const [c, last] of lent) if (last <= game.turn && (!held || fxRaw(c).held !== undefined)) { lent.delete(c); game.hand.splice(game.hand.indexOf(c), 1); if (c.isLand) landsDiscarded++; spoil(c); }
    };
    // A FRACTIONAL DRAW (a gated draw at its weight, `drawOf`) is carried across the game and paid out as the whole cards it adds up to. The carry STARTS at a stratified offset, (t + 0.5) / trials, so a lone
    // 0.5 draw pays in exactly the half of the games whose offset reaches it and the expectation over the trials is exact (owner ruling 2026-10-27). No random number is spent, and a whole draw leaves the carry at its
    // offset (floor(offset + n) = n for an offset below 1), so a deck with no gated draw plays byte for byte as before.
    let drawCarry: number;
    let hmPredicted: DeckSlot[] | null = null;
    /** E5b T2: ONE EVENT EMITTED, to the dispatcher (and the test trace). */
    const emit = (kind: number, card: DeckSlot | null): void => {
      if (clauseTraceOn) opts.clauseTrace!({ life: game.life, lib: game.library.length, gy: game.graveyard.length, trial: t, turn: game.turn, kind: "emit", event: kind, card: card?.name ?? "", hand: game.hand.length });
      // What is not said to happen together (`together`) is a batch of its own (CR 603.2c).
      if (asksOn && batchDepth === 0) batchNo++;
      emitted++;
      if (noted !== 0) { writeDown(kind, card); if (countCheck.on && (noted & NOTES.blessing) !== 0) sawTen ||= tenWithAscend(ofOurs().map((p) => p.card)); }
      disp.emit(kind, card);
    };
    /** Every event of the run so far: a mark that something moved (`tradeFor`). */
    let emitted = 0;
    /** THE TURN AS THE TRIGGERS COUNT IT (`asks`): a number of its own for every turn a player takes that we act in (ours, and the one whose end step `stubPhase` plays), the spells cast in it in order, the cards drawn and the times life was gained. All of it is reset as a turn begins (`newTurn`), and only a deck that asks keeps it.
     *  The spells and the cards of the whole turn count, those before the permanent came included ("your second spell each turn" is a fact of the turn). */
    let turnNo = 0, drawsNow = 0, gainsNow = 0;
    let castNow: DeckSlot[] = [];
    const newTurn = (): void => { turnNo++; drawsNow = 0; gainsNow = 0; castNow = []; gainedNow = 0; lostNow = 0; lifeThen = game.life; leftYard = false; if (noted !== 0) { enteredNow.length = 0; diedNow.length = 0; countedNow.length = 0; } };
    /** ... and what its conditions ask of it (`HeaderIf`): the life gained (and, for the tests, lost, and what we had), whether a card left our graveyard, and, by `noted`, what entered, what died and what had a counter put on it. `blessed`: we have the city's blessing, for the rest of the game (CR 702.131b). */
    let gainedNow = 0, lostNow = 0, lifeThen = START_LIFE, leftYard = false, blessed = false;
    const enteredNow: DeckSlot[] = [], diedNow: DeckSlot[] = [], countedNow: DeckSlot[] = [];
    const writeDown = (kind: number, card: DeckSlot | null): void => {
      if (card === null) return;
      if (kind === EV_DIES) { if ((noted & NOTES.died) !== 0) diedNow.push(card); return; }
      if (kind === EV_COUNTER_ADDED) { if ((noted & NOTES.counter) !== 0) countedNow.push(card); return; }
      if (kind !== EV_ENTERS) return;
      if ((noted & NOTES.entered) !== 0) enteredNow.push(card);
      // The count of our permanents rises only as one enters.
      if ((noted & NOTES.blessing) !== 0 && !blessed && game.battlefield.length + game.tokens.reduce((n, r) => n + r.n, 0) >= BLESSED_AT && game.battlefield.some((p) => p.card !== null && blessers.has(p.card))) blessed = true;
    };
    /** The batch an event belongs to (CR 603.2c: one trigger for what happens at the same time), and how many `together`s are open. An event outside one is a batch of its own.
     *  Of the brackets, one is reached by triggers that run today: a cost of several cards or permanents (`payExtra`; Bankrupt in Blood gives up two creatures, which Vengeful Townsfolk hears once). The others (the lands of one search, a step or a cleanup that discards several, a step that sacrifices several) have a side that does not run yet, and are kept because that side is only an unread effect away: without the bracket it would trigger once a card, silently. The tokens of one `create` are one batch (`makeTokens`). */
    let batchNo = 0, batchDepth = 0;
    const together = (on: boolean): void => { if (!asksOn) return; if (on) { if (batchDepth++ === 0) batchNo++; } else batchDepth--; };
    /** The kind of counter being put; null as proliferate puts one of every kind the permanent has. */
    let counterPut: string | null = null;
    /** Is a permanent of ours out that may make a creature smaller than this? `gone`: the card of the event, which counts too as it dies (Exemplar of Strength may have shrunk itself). */
    const lowered = (power: number, toughness: number, gone: DeckSlot | null = null): boolean => {
      const by = (c: DeckSlot | null): boolean => { const low = c === null ? undefined : lowerers.get(c); return low !== undefined && (low.power < power || low.toughness < toughness); };
      return lowerers.size > 0 && (by(gone) || game.battlefield.some((p) => by(p.card)));
    };
    /** IS A TRIGGER THAT ASKS FOR A SMALL OR A BIG CREATURE SILENT NOW, whatever `card` prints: one of ours out may make it bigger, or smaller, or its own text does (`smallOnly`, `bigOnly`)? Asked as an event is heard, and by every look at what one would set off (`wouldSet`). */
    const sizeUnsure = (d: ClauseDef, kind: number, card: DeckSlot | null): boolean => {
      if (smallOnly.size > 0 && smallOnly.has(d) && card !== null && (growers.has(card) || game.battlefield.some((p) => p.card !== null && p.card !== card && raisers.has(p.card)))) return true;
      const big = lowerers.size === 0 || kind === EV_CAST || kind === EV_DISCARD ? undefined : bigOnly.get(d);
      return big !== undefined && lowered(big.power, big.toughness, card);
    };
    /** What of ours the event of `card` would set off as the board stands. */
    const wouldSet = (kind: number, card: DeckSlot): readonly Sub<DeckSlot>[] => (disp.heard(kind) ? disp.wouldHear(kind, card).filter((x) => !sizeUnsure(x.def, kind, card)) : NO_SUBS);
    /** What the permanents out do to the size of our creatures, for the uses of a token (`usesAt`). */
    const sizesNow = (): Sizes => {
      if (smallOnly.size === 0 && lowerers.size === 0) return AS_PRINTED;
      const out: Sizes = { raised: false, power: Infinity, toughness: Infinity };
      for (const p of game.battlefield) if (p.card !== null) { if (raisers.has(p.card)) out.raised = true; const low = lowerers.get(p.card); if (low !== undefined) { out.power = Math.min(out.power, low.power); out.toughness = Math.min(out.toughness, low.toughness); } }
      return out;
    };
    /** IS THE CONDITION TRUE NOW (`TriggerAsks.if`, CR 603.4; `ActivationFacts.on`, CR 602.5)? `about`: the card of the event, for one that asks its name. Asked of the battlefield and the turn as they are.
     *  CEILING: a power is the printed one with the +1/+1 and -1/-1 counters our own clauses put; an anthem, an Equipment or a pump raises none, so "power 4 or greater" is said too seldom (a missing card). Beside a permanent of ours that makes our creatures smaller (`lowerers`) it is false, whichever creature that one reaches, and one that may leave by its own text (`leavers`) never counts; a creature such an effect would kill still does where no power is asked ("if you control a creature"). A token counts by its kind, each of its row. Measured 2026-12-24 over the 277 decks: 4 clauses in 20 slots ask a power, 62 decks hold a clause of this kind; over those 62 (200 games, both arms) the condition was asked 2,044 times at an upkeep or end step and was false 1,065 times, 148 of them with a permanent out that raises others. */
    const condHolds = (d: ClauseDef, card: DeckSlot, about: DeckSlot | null = null): boolean => {
      const is = holdsNow(d, card, about);
      if (countCheck.on) checkCond((d.asks?.if ?? d.activation?.on)!, card, about, is);
      return is;
    };
    /** IS THE CONDITION OF A STEP TRUE NOW (`ClauseStep.on`), for the card `src`? One question for what a clause will draw (`factsNow`) and for the step as it is reached (`runClause`). */
    const stepHolds = (on: HeaderIf, src: DeckSlot | null): boolean => {
      const is = ifHolds(on, stepAsked.get(on)!, src, null);
      if (countCheck.on) checkCond(on, src, null, is);
      return is;
    };
    /** The card a look left on top of the library, which the same look would find there again. */
    let keptTop: DeckSlot | null = null;
    /** The card the clause that is resolving has shown from the top of the library, or brought back from the graveyard (`HeaderIf` "shown"). */
    let shownNow: DeckSlot | null = null;
    /** A spell that is resolving is still on the stack (CR 608.2n), and lies in our graveyard here. */
    const onStack = (src: DeckSlot | null): DeckSlot | null => (src !== null && permAt(src) === null ? src : null);
    /** `countCheck`: the same condition from the printed cards and the zones alone (`byThePrint`). */
    const ofOurs = (card: DeckSlot | null = null): Seen["out"] => [...game.battlefield.flatMap((p) => (p.card === null ? [] : [{ card: printedOf.get(p.card)!, counters: p.counters, own: p.card === card, fresh: p.enteredTurn === game.turn && !stubOn, token: false }])), ...game.tokens.flatMap((r) => Array.from({ length: r.n }, () => ({ card: printedOf.get(tokenSlots.get(r.kind)!)!, counters: r.counters, own: false, fresh: r.enteredTurn === game.turn && !stubOn, token: true })))];
    const ourBosses = countCheck.on ? new Set(commanders.map((c) => c.name)) : new Set<string>();
    let sawTen = false;
    const checkCond = (on: HeaderIf, card: DeckSlot | null, about: DeckSlot | null, is: boolean): void => {
      const print = (c: DeckSlot): DeckCard["card"] => printedOf.get(c)!;
      const said = byThePrint(on, {
        out: ofOurs(card), commanders: ourBosses, ten: sawTen,
        yard: game.graveyard.filter((c) => c !== onStack(card)).map(print), hand: on.kind === "hand" ? handNow() : 0, life: game.life, from: lifeThen, lost: lostNow, about: about?.name, shown: shownNow === null ? undefined : print(shownNow),
      });
      if (said === undefined) return;
      countCheck.conditions++;
      if (said.how === "exact" ? said.holds !== is : said.how === "most" ? is && !said.holds : said.holds && !is) throw new Error(`legacy: ${card?.name} asks ${JSON.stringify(on)} at T${game.turn}: ${is} by the engine and ${said.holds} by the printed cards`);
    };
    const holdsNow = (d: ClauseDef, card: DeckSlot, about: DeckSlot | null): boolean => ifHolds((d.asks?.if ?? d.activation?.on)!, asked.get(d), card, about);
    const ifHolds = (on: HeaderIf, of: Asked<DeckSlot> | undefined, card: DeckSlot | null, about: DeckSlot | null): boolean => {
      if (on.kind === "counters") return game.battlefield.some((p) => p.card === card && (p.counters?.[on.counter] ?? 0) >= on.need);
      if (on.kind === "shown") { const c = shownNow; return c !== null && on.of.some((f) => fitsAsCard(f, c)); }
      if (on.kind === "did") throw new Error("legacy: what a clause did is its own to say (`runClause`)");
      if (on.kind === "untapped") return game.battlefield.some((p) => p.card === card && !p.tapped);
      if (on.kind === "commander") return game.battlefield.some((p) => p.card !== null && isExtra(p.card) && !leavers.has(p.card));
      if (on.kind === "hand") { const n = handNow(); return (on.need === undefined || n >= on.need) && (on.most === undefined || n <= on.most); }
      if (on.kind === "life") return game.life >= START_LIFE + on.over;
      if (on.kind === "gained") return gainedNow >= on.need;
      if (on.kind === "blessing") return blessed;
      if (on.kind === "happened" && on.what === "token") return tokenTurn === (stubOn ? game.turn + 0.5 : game.turn);
      if (on.kind === "happened" && on.what === "left-graveyard") return leftYard;
      const { cond, types } = of!;
      let n = 0;
      if (on.kind === "yard") {
        const self = onStack(card);
        if (on.kinds === true) { const seen = new Set<string>(); for (const c of game.graveyard) if (c !== self) for (const x of types!.get(c) ?? []) seen.add(x); return seen.size >= on.need; }
        for (const c of game.graveyard) if (c !== self && (cond === undefined || cond.has(c))) n++;
        return n >= on.need;
      }
      const which = cond!;
      if (on.kind === "unique") return about === null || !(game.battlefield.some((p) => p.card !== null && p.card !== about && p.card.name === about.name && which.has(p.card)) || game.graveyard.some((c) => c.name === about.name && types!.has(c)));
      if (on.kind === "happened") return (on.what === "entered" ? enteredNow : on.what === "died" ? diedNow : countedNow).some((c) => which.has(c) && !(on.other === true && c === card));
      if (on.kind === "same-name" || on.kind === "names") {
        const by = new Map<string, number>();
        for (const p of game.battlefield) if (p.card !== null && which.has(p.card)) by.set(p.card.name, (by.get(p.card.name) ?? 0) + 1);
        return on.kind === "names" ? by.size >= on.need : [...by.values()].some((k) => k >= on.need);
      }
      if (on.kind === "cast") { for (const c of castNow) if (which.has(c)) n++; return n >= on.need; }
      const least = on.minPower ?? on.minToughness, kind = on.counter;
      if (least !== undefined && lowered(on.minPower ?? -Infinity, on.minToughness ?? -Infinity)) return false;
      // CR 704.5q: of +1/+1 and -1/-1 counters the ones left are asked.
      const has = (cs: Record<string, number> | undefined): boolean => kind === undefined || (cs?.[kind] ?? 0) > (kind === "+1/+1" ? cs?.["-1/-1"] ?? 0 : 0);
      for (const p of game.battlefield) {
        const size = p.card === null || (on.other === true && p.card === card) ? undefined : which.get(p.card);
        if (size !== undefined && has(p.counters) && (least === undefined || size + (p.counters?.["+1/+1"] ?? 0) - (p.counters?.["-1/-1"] ?? 0) >= least)) n++;
      }
      for (let i = 0; i < game.tokens.length; i++) {
        const r = game.tokens[i]!, size = which.get(tokenSlots.get(r.kind)!);
        if (size !== undefined && has(r.counters) && (least === undefined || sizeOf(r, size) >= least)) n += r.n;
      }
      return on.none === true ? n === 0 : n >= on.need;
    };
    /** DOES THE EVENT TRIGGER A CLAUSE THAT ASKS MORE (`TriggerAsks`; `peek`: would it, with nothing spent)? The count, the kind of counter, the condition and "do this only once" first; a batch and "triggers only once each turn" are spent only by an ability that does trigger. */
    const answers = (sub: Sub<DeckSlot>, kind: number, peek = false, about: DeckSlot | null = null): boolean => {
      const d = sub.def, a = d.asks!;
      if (a.nth !== undefined) {
        let n = kind === EV_DRAW ? drawsNow : kind === EV_GAIN_LIFE ? gainsNow : 0;
        if (kind === EV_CAST) {
          const of = sub.heard?.[EV_CAST], unsure = asked.get(d)!.unsure;
          for (const c of castNow) { if (unsure !== undefined && unsure.has(c)) return false; if (d.filter === undefined || of!.has(c)) n++; }
        }
        if (n !== a.nth) return false;
      }
      if (a.counter !== undefined && (counterPut === null ? (game.battlefield.find((p) => p.card === sub.card)?.counters?.[a.counter] ?? 0) === 0 : counterPut !== a.counter)) return false;
      if (a.if !== undefined && !condHolds(d, sub.card, about)) return false;
      // CR 603.2h: an ability whose action may be done once each turn triggers only while it has not been.
      if (a.doOnce === true && sub.done === turnNo) return false;
      if (peek) return a.oncePerTurn !== true || sub.fired !== turnNo;
      if (a.batch === true) { if (sub.batch === batchNo) return false; sub.batch = batchNo; }
      if (a.oncePerTurn === true) { if (sub.fired === turnNo) return false; sub.fired = turnNo; }
      return true;
    };
    /** THE CARDS REALLY IN OUR HAND: no commander that waits there for its mana (it is in the command zone), and in the plain step none it has cast or discarded already, which it leaves there until it ends (set with the main phase's block). Under `countCheck` counted again from the other zones. */
    let handCount: () => number = () => { let n = 0; for (const c of game.hand) if (!outside(c)) n++; return n; };
    /** `countCheck`: the cards cast this turn, and those on their way to the library as the plain step ends: in no zone the count can see. */
    const castSeen = new Set<DeckSlot>();
    const handNow = (): number => {
      const n = handCount();
      if (countCheck.on) {
        const away = new Set<DeckSlot>([...game.library, ...game.graveyard, ...game.exile, ...lent.keys(), ...castSeen]);
        for (const p of game.battlefield) if (p.card !== null) away.add(p.card);
        let again = 0;
        for (const s of slots) if (!away.has(s)) again++;
        if (again !== n) throw new Error(`legacy: ${n} cards are counted in the hand at T${game.turn}, and the other zones leave ${again}`);
        countCheck.hands++;
      }
      return n;
    };
    /** The X of the X spell that is being cast and resolves (`castX`), 0 outside it: a creature that enters any other way has an X of 0 (CR 107.3m). */
    let xNow = 0;
    /** A NUMBER OF OUR BOARD, now. A power is asked with the -1/-1 counters our own clauses put on it, and beside a permanent of ours that makes our creatures smaller it is no more than what that one leaves (`lowerers`). */
    /** Whose ability asks now, for a count of "other" permanents. */
    let asker: DeckSlot | null = null;
    /** A permanent that is not there yet and will be as its own clause counts (`lossNow`). */
    let coming: DeckSlot | null = null;
    /** HOW MANY PERMANENTS OF A KIND ARE OURS, cards and tokens (`TypeCount`). With "power 4 or greater" a power is the printed one with the counters on the permanent, and what makes our creatures smaller is asked as it is of a greatest power; "of the type chosen": of the creature type most of them have. What a permanent is, is asked in one place, `worthOf`, of a card and of a token alike. */
    const kindNow = (f: TypeCount): number => {
      const worth = boardCounts.get(f)!, least = f.stats?.[0]?.value, by = f.chosenType === true ? new Map<string, number>() : undefined;
      if (least !== undefined && lowerers.size > 0 && game.battlefield.some((p) => p.card !== null && (lowerers.get(p.card)?.power ?? Infinity) < least)) return 0;
      let n = 0;
      const one = (c: DeckSlot, k: number, has: Record<string, number> | undefined): void => {
        const w = worth.get(c), of = by === undefined ? undefined : kindred.get(c)!;
        if (w === undefined || (f.other === true && c === asker) || (least !== undefined && w + (has?.["+1/+1"] ?? 0) - (has?.["-1/-1"] ?? 0) < least)) return;
        if (of === undefined || of === "all") n += k; else for (const t of of) by!.set(t, (by!.get(t) ?? 0) + k);
      };
      // CR 704.5q: a +1/+1 and a -1/-1 counter take each other away, which the engine does not do, so the ones left are asked, of a card and of a token.
      const kind = f.counter, holds = (x: { counters?: Record<string, number> }): boolean => (x.counters?.[kind!] ?? 0) > (kind === "+1/+1" ? x.counters?.["-1/-1"] ?? 0 : 0);
      const on = kind === undefined ? game.battlefield : game.battlefield.filter(holds), made = kind === undefined ? game.tokens : game.tokens.filter(holds);
      for (const p of on) if (p.card !== null) one(p.card, 1, p.counters);
      for (const r of made) one(tokenSlots.get(r.kind)!, r.n, r.counters);
      if (coming !== null && kind === undefined) one(coming, 1, undefined);
      const all = by === undefined ? n : n + Math.max(0, ...by.values());
      if (countCheck.on) {
        const out = [...on.flatMap((p) => (p.card === null ? [] : [printedOf.get(p.card)!])), ...made.flatMap((r) => Array.from({ length: r.n }, () => printedOf.get(tokenSlots.get(r.kind)!)!)), ...(coming === null ? [] : [printedOf.get(coming)!])], most = printedMost(f, out);
        if (all > most) throw new Error(`legacy: ${all} permanents are counted at T${game.turn} for ${JSON.stringify(f)}, and by their type lines there are ${most}`);
        countCheck.kinds++;
      }
      return all;
    };
    const boardNow = (n: BoardNumber): number => {
      if (typeof n !== "string") return kindNow(n);
      if (n === "commander-mana-value") return commanderWorth;
      const worth = boardCounts.get(n)!, by = countsBy(n);
      let most = 0;
      for (const p of game.battlefield) {
        const w = p.card === null ? undefined : worth.get(p.card);
        if (w !== undefined) most = by === "one" ? most + w : Math.max(most, by === "power" ? w - (p.counters?.["-1/-1"] ?? 0) : w);
      }
      for (const r of game.tokens) {
        const w = worth.get(tokenSlots.get(r.kind)!);
        if (w !== undefined) most = by === "one" ? most + w * r.n : Math.max(most, by === "power" ? w - countersOf(r, "-1/-1") : w);
      }
      if (by === "power" && lowerers.size > 0) for (const p of game.battlefield) { const low = p.card === null ? undefined : lowerers.get(p.card); if (low !== undefined) most = Math.max(0, Math.min(most, low.power)); }
      return most;
    };
    /** The rough mana count (`observe`) of a spell cast: its mana value, and the mana paid for its X. */
    const spent = (c: DeckSlot, x = 1): number => cutOn && c.cost !== null ? (xCount.has(c) ? xCost(c, x) : c.cost).total : c.manaValue + (xCount.size === 0 ? 0 : (xCount.get(c) ?? 0) * x);
    /** What a count is asked of now, with `hand` cards in ours. */
    const factsNow = (hand: number, oppHand = opponentHandSize(game.turn)): Facts => ({ hand, oppHand, discarded: 0, drawn: 0, board: boardNow, x: xNow, spent: spentNow, yard: yardCreatures, paid: paidNow, gives: (most, each, whole) => cardsGiven(most, each, whole).length, givesUp: (of) => (spareArtifact(of) === undefined ? 0 : 1), holds: (on) => (on.kind === "shown" ? undefined : stepHolds(on, asker)) });
    /** What the trigger that is resolving was paid with (`ClauseDef.pay`, "gained"), 0 for any other, and the life the last gain or loss moved. */
    let paidNow = 0, lifeMoved = 0;
    /** The mana already promised as our first main phase begins (`takePaid`): the first payment of the turn's ledger. */
    let dueMana = 0;
    /** The colours of mana the spell that is resolving was paid with, or that one not cast yet could be (`mostColours`). */
    let spentNow = 0;
    /** ... and how much mana that was: no more colours than that can be in it, for a cost made less. */
    let spentTotal = 0;
    const CREATURE: SubjectFilter = { control: "you", token: null, type: "creature" };
    const yardCreatures = (): number => game.graveyard.reduce((n, c) => n + (fitsAsCard(CREATURE, c) ? 1 : 0), 0);
    /** Does it cost more than `SOON` above the mana we have, by its printed cost and its own words, or more life than we can spare? */
    const isFar = (c: DeckSlot): boolean => !c.isLand && ((c.cost !== null && costOf(c.manaValue, c.cost).total > lands.length + rocks.length + dorks.length + SOON && !costsLess(c)) || (lossOn && lifeWaits(c)));
    /** THE CARDS OF THE HAND GIVEN FOR NEW ONES, up to `most` (the owner's rule: play as a good player would): those worth less than an unknown card. That is an extra land, one more than the land drops still open and the last of the hand (or than those alone, with `MANA_ENOUGH`), and a card that costs more than `SOON` above the mana we have; never a held answer or a payoff soon cast (`keptPayoff`). Where each brings more than one card (`each`) and none is so, the card of least use all the same. */
    const cardsGiven = (most: number, each: number, whole = false): DeckSlot[] => {
      let pool = game.hand.filter((c) => c !== asker && !outside(c) && plainProtect?.has(c) !== true && plainGone?.has(c) !== true && !(heldMode && heldInstants.has(c)) && !keptPayoff(c));
      const out: DeckSlot[] = [], open = Math.max(0, game.landsAllowed - game.landsPlayed), mana = lands.length + rocks.length + dorks.length;
      // With mana for a whole turn, and for everything we hold, the next land is one more than we need too.
      const keep = open + (mana >= MANA_ENOUGH && [...pool, ...liveCommanders()].every((c) => c.cost === null || costOf(c.manaValue, c.cost).total <= mana) ? 0 : 1);
      while (out.length < most) {
        const n = pool.filter((c) => c.isLand).length, land = pool.filter(onlyLand), far = pool.filter(isFar);
        const c = n > keep && land.length > 0 ? land[land.length > 1 ? choices.tradeIndex(land, land.length) : 0]! : far.length > 0 ? far[choices.discardIndex(far)]! : undefined;
        if (c === undefined) break;
        out.push(c); pool = pool.filter((x) => x !== c);
      }
      if (out.length === 0 && each > 1 && most > 0 && pool.length > 0) out.push(leastUseful(pool));
      // All of them or none ("you may discard two cards. If you do, ..."): with fewer to spare none goes.
      return whole && out.length < most ? [] : out;
    };
    /** The token given up in place of a card of the hand (Chandra, Spark Hunter: "sacrifice an artifact or discard a card"; owner ruling 2026-12-22, tokens first), or undefined: the card goes. A Treasure is a mana and stays, and so does a card, for a card we can spare costs us less. */
    const spareArtifact = (of: SubjectFilter): TokenRow | undefined => { const r = spareTokens(of, 1)[0]; return r === undefined || MANA_KINDS.has(r.kind) ? undefined : r; };
    /** What the clause would do now, with `more` cards in the hand by then. */
    const tellNow = (d: ClauseDef, more = 0, by = asker): Told => { if (d.counted !== true) return tell(d.steps); const was = asker; asker = by; const t = tell(d.steps, factsNow(handNow() + more)); asker = was; return t; };
    /** What these clauses of `c` take, counted now; `c` itself among our permanents where it is one that is not cast yet, and no card of our hand then. */
    const lossNow = (c: DeckSlot, fixed: number, of: readonly ClauseDef[], out: boolean): number => {
      if (of.length === 0) return fixed;
      const was = coming, asked = asker, facts = factsNow(handCount() - (game.hand.includes(c) && !outside(c) ? 1 : 0));
      coming = out || permAt(c) === null ? null : c; asker = c;
      const n = of.reduce((k, d) => k + tell(d.steps, facts).loses, fixed);
      coming = was; asker = asked;
      return n;
    };
    /** The life the next turn of each of our permanents takes. Cards alone: the tokens the sim makes are those of `TokenKind`, none of them a copy of a card, and none takes life. */
    const lossEachTurn = (): number => { let n = 0; for (const p of game.battlefield) { const l = p.card === null ? undefined : readOf(p.card).loss; if (l !== undefined) n += lossNow(p.card!, l.each, l.eachOf, true); } return n; };
    /** The life our end step is about to take, each clause after the draws of those before it. */
    const endLoss = (): number => {
      let n = 0, more = 0;
      for (const p of game.battlefield) for (const d of (p.card === null ? undefined : trigDefs.get(p.card)) ?? []) if (d.listen.includes("end-step") && d.pay === undefined && d.asks === undefined) { const t = tellNow(d, more, p.card); n += t.loses; more += t.draws; }
      return n;
    };
    /** The life left once these, cast together, have taken what they take, `LOSS_TURNS` turns of it. */
    const lifeAfter = (of: readonly DeckSlot[]): number => {
      let once = 0, each = 0;
      for (const c of of) { const l = readOf(c).loss; if (l !== undefined) { once += lossNow(c, l.once, l.onceOf, false); each += lossNow(c, l.each, l.eachOf, false); } }
      return game.life - once - (each === 0 ? 0 : LOSS_TURNS * (each + lossEachTurn()));
    };
    /** Is the life there for all of them? Cards that take none ask for none, whatever we have. */
    const lifeThere = (of: readonly DeckSlot[]): boolean => game.life >= lifeSure || !of.some((c) => readOf(c).loss !== undefined) || lifeAfter(of) >= LIFE_FLOOR;
    lifeFor = (c) => lifeThere([c]);
    /** The lands the library still holds of those the clause's search may find. */
    const landsLeft = (d: ClauseDef): number => { const s = d.steps.find((x) => x.op === "search"); if (s === undefined) return 0; const names = searchPools.get(s)!.names; let n = 0; for (const c of game.library) if (c.isLand && names.has(c.name)) n++; return n; };
    /** DOES IT DRAW, OR FIND, ENOUGH NOW (`LEAST`)? What a search asks for is found only while the library holds it. And no more than the library holds, for life we can spare (`LIFE_FLOOR`). */
    const enoughOf = (d: ClauseDef, by: DeckSlot | null = null, least = leastOf(d)): boolean => { const t = tellNow(d, 0, by); return t.draws + (t.finds === 0 ? 0 : Math.min(t.finds, landsLeft(d))) >= least && t.draws <= game.library.length && (t.loses === 0 || game.life - t.loses >= LIFE_FLOOR); };
    enough = (c) => (spellDefs.get(c) ?? []).every((d) => d.needs === undefined || creatureThere()) && (!byColours.has(c) || (spentNow = mostColours(c)?.n ?? 0) > 0) && (spellDefs.get(c) ?? []).every((d) => d.least !== true || enoughOf(d, d.steps.some(givesCards) ? c : null, leastOf(d, Math.min(coloursOfDeck, c.cost?.total ?? 0), c.isLand))) && (!lendOn || lendsNow(c)) && (!yardOn || backWorthCast(c));
    /** IS THERE A CREATURE TO AIM AT (CR 601.2c): one of ours, or an opponent's. CEILING: the three seats do nothing here, and are taken to have one from our fourth turn on, and none before. Measured 2027-01-02 over the 277 decks: 1 card, 4 slots. */
    const creatureThere = (): boolean => game.turn >= 4 || game.battlefield.some((p) => p.card !== null && fitsNow(CREATURE, p.card, null)) || game.tokens.some((r) => fits(CREATURE, tokenSlots.get(r.kind)!));
    /** THE MOST COLOURS OF MANA THE SPELL CAN BE PAID WITH NOW, and the cost that says so: the main phase's to say. */
    let mostColours: (c: DeckSlot) => { n: number; cost: Cost } | undefined = () => undefined;
    /** Do we control a commander? */
    const bossOut = (): boolean => game.battlefield.some((p) => p.card !== null && isExtra(p.card));
    /** IS A SPELL THAT EXILES CARDS WE MAY PLAY CAST NOW: where the mana it leaves can play them (`lendRoom`), and, of one that exiles them only beside a commander of ours (Jeska's Will), with one out. */
    const lendsNow = (c: DeckSlot): boolean => (spellDefs.get(c) ?? []).every((d) => { const p = lendsOf(d); return p === undefined || ((d.both !== true || bossOut()) && game.library.length > 0 && lendRoom(p, (c.cost?.total ?? c.manaValue) - (ritualAt(c) === undefined ? 0 : addsOfRitual(ritualAt(c)!, game.turn).length))); });
    /** Would the mana left once `price` is paid play a card exiled this way? The main phase's to say. */
    let lendRoom: (p: ExilePlay, price: number) => boolean = () => false;
    /** The turn has made its other plays: only now is a wheel looked at. `any`: could it be used, wanted or not (`payableAtOpen`)? */
    let wheeling: boolean | "any" = false;
    let wheelWanted: (d: ClauseDef, thrown: number, by: DeckSlot | Act) => boolean = () => false;
    /** IS A COUNTED ABILITY WORTH ITS USE NOW? A wheel by the owner's rule. Any other when the library holds what it draws, and when the life its count takes leaves `LIFE_FLOOR` (Castle Locthwain; the floor every payment of life has, owner 2026-12-22). */
    const countedReady = (a: Act): boolean => {
      const d = a.spec.def;
      if (d.wheel === true) return wheeling === "any" || (wheeling && wheelWanted(d, handNow(), a));
      if (d.least === true && a.spec.cost !== null) return enoughOf(d, a.bf.card);
      // Nothing of the kind it counts is out: a use for nothing.
      const was = asker;
      asker = a.bf.card;
      const none = d.steps.every((x) => x.amount !== undefined && "count" in x.amount && typeof x.amount.count !== "string" && kindNow(x.amount.count) === 0);
      asker = was;
      if (none) return false;
      const told = tellNow(d, 0, a.bf.card);
      return told.draws <= game.library.length && (told.loses === 0 || game.life - told.loses >= LIFE_FLOOR);
    };
    /** The cards the clauses of `laterDraw` will draw this turn, asked at the end of the first main phase (a peek, with `endDrawN`).
     *  CEILING: the conditions are read as the board stands then, and a draw that only another trigger of the later steps sets off (a +1/+1 counter put at combat, on Exemplar of Light or on the creature an end step asks a power of) is not seen, so `cardsAvailable` and `heldManaUp` of that turn may miss it; the game itself draws it. (A TOKEN those steps make sets off none: `LATE_TOKEN`.) Measured 2026-12-24 over the same 62 decks and games, with `heldUpCheck` on: the hand counted was the hand of the cleanup every time; in random decks of odd cards it was not in 6 of 390. */
    const laterDraws = (): number => {
      let n = 0;
      for (const p of game.battlefield) {
        const later = p.card === null ? undefined : readOf(p.card).later;
        if (later !== undefined) for (const { def, n: k } of later) if (def.asks?.if === undefined || condHolds(def, p.card!)) n += def.moves === true ? tellNow(def, endDrawN + n, p.card).draws : k;
      }
      return n;
    };
    /** A DRAW: one `draw` event per card drawn (CR 121.2: cards are drawn one at a time), emitted as each is taken so a trigger it sets off is queued at that moment (CR 603.2). */
    const drawCardsEv = (n: number): void => {
      drawCarry += n;
      const whole = Math.floor(drawCarry + 1e-9);
      drawCarry -= whole;
      let k = 0;
      for (; k < whole && game.library.length > 0; k++) { const c = game.library.shift()!; take(c); drawsNow++; emit(EV_DRAW, c); }
      if (k < whole) { sbaStats.emptyDraws += whole - k; stk.sbaDirty |= SBA_LIBRARY; }
    };
    fireHook = (sub, kind, card): void => {
      if (sizeUnsure(sub.def, kind, card)) return;
      if (asksOn && sub.def.asks !== undefined && !answers(sub, kind, false, card)) return;
      if (asksOn && sub.def.asks?.if?.kind === "unique") sub = { ...sub, about: card! };
      if (clauseTraceOn) opts.clauseTrace!({ life: game.life, lib: game.library.length, gy: game.graveyard.length, trial: t, turn: game.turn, kind: "fire", event: kind, card: card?.name ?? "", clause: sub.def.id, hand: game.hand.length });
      if (payOn && sub.def.pay !== undefined && "gained" in sub.def.pay) sub = { ...sub, gained: lifeMoved };
      if (payOn && sub.def.pay !== undefined) { stk.paying = true; queueTrigger(stk, FX_CLAUSE_PAID, sub); } else queueTrigger(stk, FX_CLAUSE, sub);
      if (sub.def.aims === true) stk.aiming = true;
    };
    /** The cards the end steps of the permanents out will draw (a peek for `cardsAvailable` and `heldManaUp`, which count a turn's end-step draw at that turn): per game. */
    let endDrawN = 0;
    const drawCards = drawCardsEv;
    let lands: OnBoardLand[] = [];
    // The lands as a conditional land reads them (`boardFor`), kept while no land has entered: `lands` only grows, and an entry is never changed.
    let landsReadAt = -1;
    let landsRead: ReturnType<typeof boardFor> | undefined;
    const landsBoard = (): ReturnType<typeof boardFor> => { if (landsReadAt !== lands.length) { landsRead = boardFor(lands, pod); landsReadAt = lands.length; } return landsRead!; };
    // THE PERMANENTS ON THE BATTLEFIELD, as a board-count gate reads them (see `boardGates`), and the proxies already counted in them.
    let perms: Perm[] = [];
    /** The kept count of the standing source `k` on `perms` as it stands: the permanents really out, and those a hypothetical board has pushed after them. */
    const accNow = (k: number): number => {
      const d = scaleStanding[k]!;
      let a = scaleAcc[k]!;
      for (let i = permsReal; i < perms.length && a >= 0; i++) a = accAdd(d.rule, a, countKey(d.rule, perms[i]!, factsFor, d.name));
      return a;
    };
    // L2: the units a scaling tap adds on the board as it stands (`perms`, which a hypothetical board of `boardAfter` pushes onto: it is counted with the permanents it adds). A standing source reads its kept count; a source not standing yet (it is priced as it enters) and a count that cannot be kept are counted from scratch. `boardCheck` (tests) counts both ways and throws on a difference.
    const scaleNow = (r: ScaleRead): number => {
      const d = r.def;
      const k = scaleStanding.indexOf(d);
      const a = k < 0 ? -1 : accNow(k);
      if (a < 0) return unitsOn(d, perms, factsFor);
      const n = d.fixed + accCount(d.rule, a);
      const units = d.base > n ? d.base : n;
      if (boardCheck.on) { boardCheck.checked++; if (units !== unitsOn(d, perms, factsFor)) throw new Error(`legacy: the kept count of ${d.name} gives ${units} units and the board counted from scratch ${unitsOn(d, perms, factsFor)}`); }
      return units;
    };
    /** `raises` (scaling.ts) of the board as it stands, from the kept count where there is one: the count with the permanent's key added is more than the count. */
    const raisesNow = (d: ScaleDef, q: Perm): boolean => {
      const k = scaleStanding.indexOf(d);
      if (k >= 0) {
        const a = accNow(k);
        const b = a < 0 ? -1 : accAdd(d.rule, a, countKey(d.rule, q, factsFor, d.name));
        if (b >= 0) {
          const up = accCount(d.rule, b) > accCount(d.rule, a);
          if (boardCheck.on) { boardCheck.checked++; if (up !== raises(d.rule, perms, q, factsFor, d.name)) throw new Error(`legacy: the kept count of ${d.name} says ${q.name} ${up ? "raises" : "does not raise"} it and the board counted from scratch says otherwise`); }
          return up;
        }
      }
      return raises(d.rule, perms, q, factsFor, d.name);
    };
    let proxied = new Set<DeckSlot>();
    // THE BOARD ARRAYS BELOW ARE VIEWS OF `game.battlefield` (E3): `enter` is the only thing that pushes to them, and a view lists its entries in the order the permanents entered.
    let rocks: Mana[] = [];
    let dorks: Mana[] = [];
    // A PER-SOURCE BONUS, kept beside the sources rather than among them: it makes OTHER permanents
    // produce more, so it has no mana of its own to add (roadmap O2).
    let bonuses: Bonus[] = [];
    // Landfall mana is per EVENT, not per turn: it pays for each land that entered THIS turn, which
    // is the land drop and anything a fetch put down beside it.
    let landfalls: Landfall[] = [];
    // STATIC COLOUR FIXERS ON THE BATTLEFIELD, nonland (a land fixer rides on its `OnBoardLand`) (#1115).
    let statics: Static[] = [];
    // L1: the cast-trigger lines on the battlefield, in the order they entered.
    let castTrigs: CastTrig[] = [];
    /** The activations of the permanents out: the short list the windows look through, by `rank`, then in the order the permanents entered. `enter` adds to it and `leave` takes from it. */
    let acts: Act[] = [];
    /** The kept counts with one more permanent, before it is among `perms`. */
    const countIn = (q: Perm): void => {
      let moved = false;
      for (let k = 0; k < scaleStanding.length; k++) {
        const d = scaleStanding[k]!;
        const a = scaleAcc[k]!;
        const b = accAdd(d.rule, a, countKey(d.rule, q, factsFor, d.name));
        // Does it raise the count (`raises`, of the permanents before it)? From the kept count where there is one.
        if (!moved) {
          const up = b >= 0 ? accCount(d.rule, b) > accCount(d.rule, a) : raises(d.rule, perms, q, factsFor, d.name);
          if (boardCheck.on && b >= 0) { boardCheck.checked++; if (up !== raises(d.rule, perms, q, factsFor, d.name)) throw new Error(`legacy: the kept count of ${d.name} says ${q.name} ${up ? "raises" : "does not raise"} it as it enters and the board counted from scratch says otherwise`); }
          if (up) moved = true;
        }
        scaleAcc[k] = b;
      }
      if (moved) scaleVer++;
    };
    /** A PERMANENT ENTERS (CR 400.1, 403): onto the battlefield and into every view it has an entry for. `priced` runs once the permanent is on the battlefield and in `lands`, `perms` and `statics` and before its mana rows are pushed: a source's amount is read from the board it stands on (`produced`), itself included. */
    const enter = (p: Bf, priced?: () => void): void => {
      game.battlefield.push(p);
      if (cutOn && p.card !== null && cutsBy.has(p.card)) cutBy(p.card, 1);
      const with_ = p.card === null || entersOf.size === 0 ? undefined : entersOf.get(p.card);
      if (with_ !== undefined) p.counters = { ...with_ };
      // E5b T2: the permanent's triggered clauses subscribe as it enters, and the enters event is about it (CR 603.6a: the newcomer is checked for its own enters trigger too).
      if (p.card !== null) {
        const tl = trigDefs.get(p.card);
        if (tl !== undefined) for (const d of tl) { disp.subscribe(d, p.card); if (d.listen.includes("end-step") && d.pay === undefined && d.asks === undefined && d.moves !== true) endDrawN += tell(d.steps).draws; }
        if (slow.has(p.card)) castSince.set(p.card, 0);
        emit(EV_ENTERS, p.card);
        // CR 122.6: a counter it enters with is one put on it.
        if (with_ !== undefined) for (const k in with_) { counterPut = k; emit(EV_COUNTER_ADDED, p.card); }
      }
      if (p.land !== undefined) {
        lands.push(p.land);
        // EVERY LANDFALL PERMANENT ALREADY ON THE BATTLEFIELD TRIGGERS for this land (CR 603.2): it waits for the next priority (CR 603.3), after the land play or the spell or ability that put it there.
        for (let li = 0; li < landfalls.length; li++) queueTrigger(stk, FX_LANDFALL, landfalls[li]!);
      }
      if (p.perm !== undefined) {
        // L2: a permanent that raises the count of no standing read source leaves the board as it was (`raises`, of the permanents before it: exact); one that raises one moves the version the real board's memo is kept on (`ledgerBoard`). A source that enters changes the board's arrays, which the memo reads too.
        if (scaleLive > 0) countIn(p.perm);
        perms.push(p.perm);
        permsReal = perms.length;
      }
      if (p.stat !== undefined) statics.push(p.stat);
      if (priced !== undefined) priced();
      if (p.landfall !== undefined) landfalls.push(p.landfall);
      if (p.bonus !== undefined) bonuses.push(p.bonus);
      if (rec && (p.stat !== undefined || p.landfall !== undefined || p.bonus !== undefined)) e2.timingCards++;
      if (p.rock !== undefined) rocks.push(p.rock);
      if (p.dork !== undefined) dorks.push(p.dork);
      const entered = scaleOn ? p.land?.scale ?? p.rock?.scale ?? p.dork?.scale : undefined;
      if (entered !== undefined) {
        scaleLive++; noGates = false;
        // The count of the source that enters, over every permanent out (itself among them: it was pushed above).
        const d = entered.def;
        let a = 0;
        for (let i = 0; i < permsReal && a >= 0; i++) a = accAdd(d.rule, a, countKey(d.rule, perms[i]!, factsFor, d.name));
        scaleStanding.push(d); scaleAcc.push(a);
      }
      if (sbaOn && p.card !== null && (deckDefs.of.get(p.card)!.sba & SBA_TOUGHNESS) !== 0) stk.sbaDirty |= SBA_BOARD;
      const defs = castOn && p.card !== null ? castDefs.get(p.card) : undefined;
      if (defs !== undefined) { p.ctrig = defs.map((def) => ({ def, n: 0, nTurn: -1 })); castTrigs.push(...p.ctrig); }
      if (actOn && p.card !== null) { const l = actDefs.get(p.card); if (l !== undefined) for (const spec of l) { let i = acts.length; while (i > 0 && acts[i - 1]!.spec.rank > spec.rank) i--; acts.splice(i, 0, { bf: p, spec, used: 0, usedTurn: 0 }); } }
    };
    // E5b T3: A PERMANENT LEAVES THE BATTLEFIELD (CR 700.4, 701.21).
    /** The mana the board makes on the NEXT turn, without `skip`: the lands, rocks and dorks as `production` prices them, summoning sickness applied (CR 302.6: a dork that entered this turn works next turn). The §2.6 proxy's first key (P(next)).
     *  CEILING: a landfall trigger, a tap bonus and a floating source are not in it (they need a land entering or a tap to be read), and a scaling tap is read on the board as it stands, with `skip` still on it. A comparison of two options, not a payment. */
    const nextMana = (skip: Bf | null): number => {
      const T = game.turn + 1;
      const ls = skip !== null && skip.land !== undefined ? lands.filter((l) => l !== skip.land) : lands;
      const ps = skip !== null && skip.perm !== undefined ? perms.filter((q) => q !== skip.perm) : perms;
      let n = 0;
      for (const l of ls) { const m = l.scale !== undefined ? scaleNow(l.scale) : produced(l.output, ls, ps, T, l.enteredTurn, false); if (m > 0) n += m; }
      for (const r of rocks) { if (r === skip?.rock || (r.until !== undefined && T > r.until)) continue; const m = r.scale !== undefined ? scaleNow(r.scale) : r.out ? produced(r.out, ls, ps, T, r.turn, false, r.readyFrom) : r.mana; if (m > 0) n += m; }
      for (const d of dorks) { if (d === skip?.dork || d.turn >= T || (d.until !== undefined && T > d.until)) continue; const m = d.scale !== undefined ? scaleNow(d.scale) : d.out ? produced(d.out, ls, ps, T, d.turn, false, d.readyFrom) : d.mana; if (m > 0) n += m; }
      return n;
    };
    /** The engines the board keeps without `skip`: our permanents with at least one clause run (the §2.6 proxy's third key). */
    const enginesWithout = (skip: Bf): number => { let n = 0; for (const q of game.battlefield) if (q !== skip && q.card !== null && trigDefs.has(q.card)) n++; return n; };
    /** The cards the option draws as it leaves (spec 2.6 key 2, "cards in hand plus cards drawn by the option"): the draws of its OWN clauses that listen to dies, leaves or a sacrifice and hear its own leaving (self, or a class it satisfies; an untyped dies is a creature).
     *  CEILING: only the candidate's own clauses count. A draw another permanent's clause makes when it leaves, a discard or a life loss it sets off, and what a draw finds are not read (the proxy looks one step, not the stack). Measured 2026-12-18 over the 277 decks: 0 run cards hold a sacrifice clause, so no real option differs on this key; only a synthetic deck does (clause-zones.test.ts). */
    const drawsOnLeave = (q: Bf): number => {
      const tl = q.card === null ? undefined : trigDefs.get(q.card);
      if (tl === undefined) return 0;
      const f = slotFacts.get(q.card!)!;
      f.isSelf = true;
      let n = 0;
      for (const d of tl) {
        if (d.pay !== undefined || !d.listen.some((v) => v === "dies" || v === "leaves" || v === "sacrifice")) continue;
        if (!d.self && d.filter !== undefined && !objectSatisfies(d.filter, f)) continue;
        if (!d.self && !d.listen.some((v) => v === "leaves" || v === "sacrifice") && (d.filter === undefined || (d.filter.type === undefined && d.filter.allTypes === undefined)) && !f.types.includes("creature")) continue;
        n += tellNow(d).draws;
      }
      return n;
    };
    /** THE SACRIFICE CHOICE (spec 2.6): the option whose state, read right after it, is lexicographically best on (P(next), cards in hand plus the cards it draws, engines); never a commander while another choice is legal. A tie keeps the FIRST on the battlefield (today's tie-break).
     *  CEILING: the tie-break is board order, not the policy stream: E1b (the separate stream, spec 5) changes it. */
    const chooseSacrifice = (cands: Bf[]): Bf => {
      const pool = cands.some((q) => !isExtra(q.card!)) ? cands.filter((q) => !isExtra(q.card!)) : cands;
      let best = pool[0]!, bm = -1, bc = -1, be = -1;
      for (const q of pool) {
        const m = nextMana(q), c = game.hand.length + drawsOnLeave(q), e = enginesWithout(q);
        if (bm < 0 || m > bm || (m === bm && (c > bc || (c === bc && e > be)))) { best = q; bm = m; bc = c; be = e; }
      }
      return best;
    };
    /** The board's views after a permanent left: rebuilt whole from the battlefield (`deriveViews`, the reference `zoneCheck` compares with), in place of `enter`'s incremental pushes. A landfall trigger counts the lands that entered AFTER it (`at`, an index into `lands`): a land that left from before it moves it down one. */
    let boardChanged: () => void = NO_FN;
    const resync = (p: Bf): void => {
      // SPEED (E5b T7): a permanent with no entry in any view (a played fetchland, sacrificed to its own activation: `landRules.make` gives it none) leaves every view as it is, so nothing is rebuilt; the turn's memos are told all the same (`boardChanged`), as they always were.
      if (p.land === undefined && p.perm === undefined && p.stat === undefined && p.landfall === undefined && p.bonus === undefined && p.rock === undefined && p.dork === undefined && p.ctrig === undefined) { boardChanged(); return; }
      const li = p.land !== undefined ? lands.indexOf(p.land) : -1;
      const v = deriveViews(game.battlefield);
      lands = v.lands; policyEnv.lands = lands; landsReadAt = -1;
      perms = v.perms; rocks = v.rocks; dorks = v.dorks; bonuses = v.bonuses; landfalls = v.landfalls; statics = v.statics; castTrigs = v.castTrigs;
      if (li >= 0) {
        // A land that entered THIS turn after a landfall permanent and leaves takes its trigger out of the ledger's count (`enteredSince`), though the trigger resolved: counted here so `boardCheck` holds the ledger to the right number.
        if (p.land!.enteredTurn === game.turn) { let g = 0; for (const f of landfalls) if (f.at <= li) g++; if (g > 0) { if (lfGoneTurn !== game.turn) { lfGoneTurn = game.turn; lfGoneN = 0; } lfGoneN += g; } }
        for (const f of landfalls) if (f.at > li) f.at--;
      }
      for (const r of game.tokens) { const q = tokenPerms.get(r.kind); if (q !== undefined) for (let k = 0; k < r.n; k++) perms.push(q); }
      recount();
      boardChanged();
    };
    /** The kept counts, over the permanents out as they now stand (one has left). */
    const recount = (): void => {
      permsReal = perms.length;
      if (scaleOn) {
        scaleStanding.length = 0; scaleAcc.length = 0; scaleLive = 0;
        for (const q of game.battlefield) {
          const sc = q.land?.scale ?? q.rock?.scale ?? q.dork?.scale;
          if (sc === undefined) continue;
          scaleLive++;
          const d = sc.def;
          let a = 0;
          for (let i = 0; i < permsReal && a >= 0; i++) a = accAdd(d.rule, a, countKey(d.rule, perms[i]!, factsFor, d.name));
          scaleStanding.push(d); scaleAcc.push(a);
        }
        scaleVer++;
      }
    };
    /** HALF CARDS (`deathWatch`): `c`, a card or a token, has left; no trigger that was skipped would have heard it. */
    const mourn = (c: DeckSlot): void => { for (const [w, own] of deathWatch!) if (w === c || (!own && /\bCreature\b/.test(c.typeLine) && game.battlefield.some((b) => b.card === w))) throw new Error(`legacy: ${c.name} left the battlefield, and ${w.name}'s trigger on that was skipped as one that cannot fire`); };
    /** How many permanents of ours, tokens too, have left this game: a plan of payments made before one did is asked again (`plainStep`). */
    let leftN = 0;
    /** Told of a permanent a clause gives up, before it leaves (null for a token): the turn's payments are written again with the keys the sources will have (`movesKeys`; `seeLeave` while the plain step casts its set). */
    let leaving: (p: Bf | null) => void = NO_LEAVE;
    /** A PERMANENT LEAVES the battlefield for its owner's graveyard (CR 700.4; a sacrifice, CR 701.21a, first). It leaves its views, then the events are emitted -- sacrifice, leaves, dies -- while its subscriptions still stand, so its own clause and every other that listens meets them
     *  (CR 603.10a: leaves-the-battlefield abilities look back in time); then its subscriptions go and a draw engine it was stops drawing.
     *  CEILING: a source that leaves in the middle of a turn is still counted in the phase's `pool`, and the mana a landfall permanent added for a land that entered this turn and then left is no longer priced (`enteredSince` counts lands on the board). The first is checked against the ledger before anything is paid; the last needs a landfall permanent, a land played after it and a sacrifice of that land in one turn. Measured 2027-01-01: 3 cards in 5 of the 277 decks run a sacrifice clause (Perilous Research, Roiling Regrowth, Smothering Abomination). */
    const leave = (p: Bf, sacrificed: boolean): void => {
      const at = game.battlefield.indexOf(p);
      if (at < 0) return;
      game.battlefield.splice(at, 1);
      leftN++;
      if (acts.length !== 0) acts = acts.filter((a) => a.bf !== p);
      const c = p.card;
      if (c !== null) game.graveyard.push(c);
      if (cutOn && c !== null && cutsBy.has(c)) cutBy(c, -1);
      resync(p);
      if (c === null) return;
      if (deathWatch !== null) mourn(c);
      if (sacrificed) emit(EV_SACRIFICE, c);
      emit(EV_LEAVES, c);
      emit(EV_DIES, c);
      disp.unsubscribe(c);
      const tl = trigDefs.get(c);
      if (tl !== undefined) for (const d of tl) if (d.listen.includes("end-step") && d.pay === undefined && d.asks === undefined && d.moves !== true) endDrawN -= tell(d.steps).draws;
      // CR 903.9a: a commander put into a graveyard goes back to the command zone as a state-based action (its owner may; the policy always does), and is cast again from there. A commander the engine keeps in the hand for its mana returns to the hand, which is its stand-in for the command zone.
      if (isExtra(c)) {
        game.graveyard.splice(game.graveyard.lastIndexOf(c), 1);
        leftYard = true;
        cmdCast.delete(c);
        taxCommander(c);
        // It is cast again from the command zone: it enters again, and its clauses subscribe again (the plain step's `proxied` counts a card once it has entered).
        proxied.delete(c);
        if (isExtraAccel(c)) game.hand.push(c); else game.command.push(c);
      }
    };
    /** THE COMMANDER TAX (CR 903.8): {2} more for each time this game it was cast from the command zone. It comes back there only by leaving the battlefield (`leave`), one cast each time, and every question of what it costs reads the slot.
     *  CEILING: the plain step casts the most mana it can, and the tax counts as mana cast. Measured 2026-12-28 over the 277 decks (40 games of 10 turns, tokens off and on): 21,697 casts of a commander, and none ever left the battlefield, so none paid a tax. */
    const taxed = new Map<DeckSlot, number>();
    const taxCommander = (c: DeckSlot): void => {
      const n = (taxed.get(c) ?? 0) + 1, was = printedOfCommander.get(c)!;
      taxed.set(c, n);
      if (was === null) return;
      if (cutOn) { cutTax.set(c, 2 * n); reprice(c); return; }
      let costs = taxCosts.get(c);
      if (costs === undefined) taxCosts.set(c, (costs = []));
      c.cost = costs[n] ??= { total: was.total + 2 * n, pips: was.pips };
      if (xCosts.size !== 0) xCosts.delete(c);
    };
    const untax = (): void => { for (const c of taxed.keys()) if (!cutOn) { c.cost = printedOfCommander.get(c)!; if (xCosts.size !== 0) xCosts.delete(c); } taxed.clear(); };
    /** The number the next token of this game gets. */
    let tokenN = 0;
    /** THE TREASURES OF OURS (and Gold), counted: 0 in every deck that makes none, and then nothing below is asked. */
    let tokenMana = 0;
    /** Those Treasures as sources (`manaTokens`), null when it must be read again; and the source of each number. */
    let tokenSources: PaySource[] | null = null;
    const tokenSourceAt: PaySource[] = [];
    /** The tokens the priority `tokensIn` has made. */
    let tokensRun = 0, tokensIn = -1;
    /** Is the first main phase of the turn over, and does the clause that resolves make no token then (`mainOnly`)? */
    let mainOver = false, noToken = false;
    /** The turn the last token was made on (a half more at the end step after it, which is another player's), for "only if you created a token this turn". */
    let tokenTurn = -1;
    /** `n` TOKENS ENTER (CR 111.1, 701.7a), all at the same time (one batch, CR 603.2c): one row, and for each its two events. */
    const makeTokens = (kind: TokenKind, n: number): void => {
      if (n <= 0 || noToken) return;
      if (stk.resolved === 0 || tokensIn !== stk.run) { tokensIn = stk.run; tokensRun = 0; }
      const out = game.tokens.reduce((k, r) => k + r.n, 0);
      if (tokensRun >= TOKEN_RUN || out >= TOKEN_BOARD) { tokenCheck.declined++; return; }
      tokensRun += n;
      tokenTurn = stubOn ? game.turn + 0.5 : game.turn;
      if (tokenCheck.on) { const m = tokenCheck.most; m.run = Math.max(m.run, tokensRun); m.board = Math.max(m.board, out + n); }
      game.tokens.push({ kind, n, first: tokenN, tapped: false, enteredTurn: game.turn });
      tokenVer++;
      tokenN += n;
      // One more source for what is paid from here on: no board made before it is one of these.
      if (MANA_KINDS.has(kind)) { tokenMana += n; tokenSources = null; boardChanged(); }
      const c = tokenSlots.get(kind)!, q = tokenPerms.get(kind);
      if (q !== undefined) {
        for (let k = 0; k < n; k++) { if (scaleLive > 0) countIn(q); perms.push(q); }
        permsReal = perms.length;
        if (!noGates) boardChanged();
      }
      together(true);
      for (let k = 0; k < n; k++) { if (tokenCheck.on) tokenCheck.made++; emit(EV_CREATE_TOKEN, c); emit(EV_ENTERS, c); }
      together(false);
      // CR 704.5f: asked once the effect that made it is done (CR 704.3), for it may put a counter on it.
      if (slotFacts.get(c)!.toughness! <= 0) stk.sbaDirty |= SBA_BOARD;
      if (tokenCheck.on) checkRows();
    };
    const countersOf = (r: TokenRow, kind: string): number => r.counters?.[kind] ?? 0;
    /** What a printed number of a token comes to with its counters. */
    const sizeOf = (r: TokenRow, printed: number): number => printed + countersOf(r, "+1/+1") - countersOf(r, "-1/-1");
    /** A TOKEN LEAVES, the last of its row, sacrificed or not: its events are a card's (`leave`), and it is nowhere after them (CR 111.7, 704.5d). */
    const giveToken = (r: TokenRow, sacrificed = true): void => {
      if (--r.n === 0) game.tokens.splice(game.tokens.indexOf(r), 1);
      tokenVer++; leftN++;
      if (MANA_KINDS.has(r.kind)) { tokenMana--; tokenSources = null; boardChanged(); }
      const c = tokenSlots.get(r.kind)!, q = tokenPerms.get(r.kind);
      // A deck with a keeper of mana knows its board by the number of permanents: one that entered since the board was made is as many again.
      if (q !== undefined) { perms.splice(perms.lastIndexOf(q), 1); recount(); if (!noGates || retainers.size > 0) boardChanged(); }
      if (deathWatch !== null) mourn(c);
      if (sacrificed) emit(EV_SACRIFICE, c);
      emit(EV_LEAVES, c); emit(EV_DIES, c);
      if (tokenCheck.on) { tokenCheck.left++; checkRows(); }
    };
    /** CR 704.5f: THE CREATURE TOKENS WITH TOUGHNESS 0 OR LESS DIE, all at once (CR 704.3); no sacrifice.
     *  CEILING: a toughness is the printed one with the counters our own clauses put. A permanent of ours that makes our creatures smaller kills no token here, as it kills no card (`condHolds`), and one that makes them bigger does not save a 0/0. */
    const tokensDie = (): void => {
      const dead = game.tokens.filter((r) => sizeOf(r, slotFacts.get(tokenSlots.get(r.kind)!)!.toughness ?? 1) <= 0);
      together(true);
      for (const r of dead) for (let k = r.n; k > 0; k--) giveToken(r, false);
      together(false);
    };
    /** `tokenCheck`: the rows of tokens as they stand (see there). */
    const checkRows = (): void => {
      tokenCheck.rows++;
      const n = game.tokens.reduce((k, r) => k + r.n, 0), mine = new Set(tokenSlots.values()), want = new Map<Perm, number>();
      for (const p of game.battlefield) if (p.perm !== undefined) want.set(p.perm, (want.get(p.perm) ?? 0) + 1);
      for (const r of game.tokens) { const q = tokenPerms.get(r.kind); if (q !== undefined) want.set(q, (want.get(q) ?? 0) + r.n); }
      for (const q of perms) want.set(q, (want.get(q) ?? 0) - 1);
      const zone = [game.hand, game.library, game.graveyard, game.exile, game.command].some((z) => z.some((c) => mine.has(c))) || game.battlefield.some((p) => p.card !== null && mine.has(p.card));
      if (game.tokens.some((r) => !(r.n > 0)) || n !== tokenCheck.made - tokenCheck.left || zone || [...want.values()].some((k) => k !== 0)) throw new Error(`legacy: the tokens of T${game.turn} do not add up: ${JSON.stringify(game.tokens)}, ${tokenCheck.made} made and ${tokenCheck.left} left${zone ? ", one of them in a zone of cards" : ""}, ${perms.length} permanents counted`);
    };
    /** THE NUMBERS OF OUR BOARD THAT WHAT WE HAVE READS (`tokenReads`), with `rows` for our tokens: the units of each mana source that scales, whether each condition holds, each count. */
    const readsWith = (rows: TokenRow[], board: readonly Perm[]): number[] => {
      const out: number[] = [], was = game.tokens;
      game.tokens = rows;
      const ask = (r: TokenRead | undefined, c: DeckSlot): void => { if (r === undefined) return; for (const n of r.counts) out.push(boardNow(n)); for (const d of r.ifs) out.push(condHolds(d, c) ? 1 : 0); if (r.scale !== undefined) out.push(unitsOn(r.scale, board, factsFor)); };
      for (const p of game.battlefield) if (p.card !== null) ask(tokenReads!.out.get(p.card), p.card);
      for (const c of game.hand) ask(tokenReads!.hand.get(c), c);
      game.tokens = was;
      return out;
    };
    /** Our tokens and the permanents of our counts, without those of `gone`. */
    const without = (gone: readonly TokenRow[]): [TokenRow[], Perm[]] => {
      const board = [...perms], rows = game.tokens.map((r) => ({ ...r, n: r.n - gone.reduce((k, x) => k + (x === r ? 1 : 0), 0) })).filter((r) => r.n > 0);
      for (const r of gone) { const at = board.lastIndexOf(tokenPerms.get(r.kind)!); if (at >= 0) board.splice(at, 1); }
      return [rows, board];
    };
    /** Our tokens as `moreUsed` asks of them: a Treasure is mana, and none of them. */
    const outNow = (): { kind: TokenKind; n: number; power: number }[] => game.tokens.filter((r) => !MANA_KINDS.has(r.kind)).map((r) => ({ kind: r.kind, n: r.n, power: powerOf(r) ?? 0 }));
    /** Has the card a use for one more (`moreUsed`), beside our tokens and what sizes our creatures now: both are read once a question (`usesOut` undefined as it opens), and only for a card that may have one (`mayUse`). */
    let usesOut: ReturnType<typeof outNow> | undefined, usesAs = AS_PRINTED;
    const usesMore = (side: "hand" | "out" | "there", kind: TokenKind, c: DeckSlot): boolean => {
      const may = mayUse(side, kind, c);
      if (!may && !tokenCheck.on) return false;
      if (usesOut === undefined) { usesOut = outNow(); usesAs = sizesNow(); }
      const is = moreUsed(usesAt!(c, usesAs)[side], kind, usesOut);
      if (is && !may) throw new Error(`legacy: ${c.name} has a use for a ${kind} at T${game.turn}, and as printed it has none`);
      return is;
    };
    /** HAS A PERMANENT OF OURS A USE FOR ONE MORE TOKEN OF THIS KIND: it triggers as one is made or enters, asked of the game, for a trigger may have had its turn; or a use of the shared rule (`moreUsed`, token-uses.ts): an ability of it gives one up, it counts it, or it asks for one and none is out.
     *  One that asks for mana as the token enters (Mentor of the Meek) is a use where that mana is there too, which `cardsOf` says of each X.
     *  CEILING: one whose text the engine does not run (an anthem, a drain) is none. */
    const usedInPlay = (kind: TokenKind): boolean => {
      const s = tokenSlots.get(kind)!;
      if ([EV_CREATE_TOKEN, EV_ENTERS].some((e) => wouldSet(e, s).some((x) => x.def.pay === undefined && helpsUs(x.def) && !onlyGrows(x.def) && (x.def.asks === undefined || answers(x, e, true, s))))) return true;
      usesOut = undefined;
      return game.battlefield.some((p) => p.card !== null && usesMore("there", kind, p.card));
    };
    /** Does what we have read less without this token (`tokenReads`)? */
    const readLess = (r: TokenRow): boolean => { if (tokenReads === undefined) return false; const was = readsWith(...without([])); return was.length > 0 && readsWith(...without([r])).some((x, i) => x < was[i]!); };
    const powerOf = (r: TokenRow): number | undefined => { const p = slotFacts.get(tokenSlots.get(r.kind)!)!.power; return p === undefined ? undefined : sizeOf(r, p); };
    /** The triggers of ours that `r` sets off as it goes, in the order they are queued. */
    const setOff = (r: TokenRow, gone: readonly TokenRow[], chosen: readonly TokenRow[]): readonly Sub<DeckSlot>[] => (!LEAVE.some((e) => disp.heard(e)) ? NO_SUBS : LEAVE.flatMap((e) => wouldSet(e, tokenSlots.get(r.kind)!).filter((s) => {
      const a = s.def.asks, set = (by: readonly TokenRow[]): boolean => by.some((x) => hears(s, e, tokenSlots.get(x.kind)!));
      // What the tokens before it set off for the whole turn, or for the whole batch, it does not set off again. (No effect that runs sacrifices several, so the batch is a cost's.)
      return a === undefined || (answers(s, e, true, tokenSlots.get(r.kind)!) && !(a.batch === true && set(chosen)) && !((a.oncePerTurn === true || a.doOnce === true) && set([...gone, ...chosen])));
    })));
    /** Does what `d` does change what the turn can do, or set off anything of ours? */
    const stirs = (d: ClauseDef): boolean => payoffOf(d) > 0 || d.steps.some((x) => HEARD_AS[x.op] === undefined || HEARD_AS[x.op]!.some((e) => disp.heard(e)));
    /** How many of the payments that what `tokens` sets off asks for are surely made, the first of them in their order: none but as the cost `by` is paid. */
    const paidOf = (tokens: readonly TokenRow[], gone: readonly TokenRow[], by: PaidBy | null): number => {
      if (by === null || payCosts.size === 0) return 0;
      const subs = tokens.flatMap((r, i) => setOff(r, gone, tokens.slice(0, i))), pays = subs.filter((s) => s.def.pay !== undefined);
      // A card drawn or a token made before the payment is asked for may be one the turn wants the mana for, and so may what else is set off then.
      const other = (s: Sub<DeckSlot>): boolean => stirs(s.def);
      if (pays.length === 0 || subs.some((s) => s.def.pay === undefined && other(s)) || (by.src === null && (disp.wouldHear(EV_CAST, by.card).some((s) => s.def.pay !== undefined || other(s)) || (castOn && game.battlefield.some((p) => p.card !== null && castDefs.has(p.card)))))) return 0;
      return surelyPaid(pays.map((s) => s.def), tokens, by);
    };
    /** Is it the last of what a permanent of ours asks for none of, so that one more is made for nothing once it is gone (`remakes`)? `gone` and `chosen` are off the board already. A cost that takes that permanent as well takes every token it can before it, so no order is asked then. */
    const comesBack = (r: TokenRow, gone: readonly TokenRow[], chosen: readonly TokenRow[]): boolean => remakes.size > 0 && game.battlefield.some((p) => p.card !== null && (remakes.get(p.card)?.some((m) => m.makes.has(r.kind)
      && game.battlefield.reduce((n, q) => n + (q.card !== null && m.one.has(q.card) ? 1 : 0), 0) + game.tokens.reduce((n, x) => n + (m.one.has(tokenSlots.get(x.kind)!) ? x.n : 0), 0) - [...gone, ...chosen].filter((x) => m.one.has(tokenSlots.get(x.kind)!)).length === 1) ?? false));
    /** ITS PLACE IN THE ORDER THEY ARE GIVEN UP IN (`tokens.ts`), the lowest first: the payoffs it would set off, by what they give (`payoffOf`), the most first; whether it is made again for nothing (`comesBack`); whether what we have reads less without it; then Food, a creature by its power, the rest. */
    const placeOf = (r: TokenRow, gone: readonly TokenRow[], chosen: readonly TokenRow[], by: PaidBy | null): Place => {
      let cards = 0, rest = 0;
      const subs = setOff(r, gone, chosen);
      // A payoff that costs mana is one only where that is there, after what the tokens before it set off was paid.
      let paid = subs.some((s) => s.def.pay !== undefined) ? paidOf([...chosen, r], gone, by) - paidOf(chosen, gone, by) : 0;
      for (const s of subs) {
        if (s.def.pay !== undefined && paid-- <= 0) continue;
        const worth = payoffOf(s.def);
        if (worth > 0) cards += worth; else rest++;
      }
      return { r, cards, rest, again: comesBack(r, gone, chosen), used: -1, last: r.kind === "food" ? -Infinity : powerOf(r) ?? Infinity };
    };
    /** Is `a` before `b` in that order? What we have reads less without each of them is asked only where the payoffs are alike, once each, and what it reads with both (`now`) once a choice. */
    const before = (a: Place, b: Place, away: readonly TokenRow[], now: { reads: number[] | undefined }): boolean => {
      if (a.cards !== b.cards) return a.cards > b.cards;
      if (a.rest !== b.rest) return a.rest > b.rest;
      if (a.again !== b.again) return a.again;
      if (tokenReads !== undefined) {
        const reads = (now.reads ??= readsWith(...without(away)));
        if (reads.length > 0) {
          for (const p of [a, b]) if (p.used < 0) p.used = readsWith(...without([...away, p.r])).some((x, i) => x < reads[i]!) ? 1 : 0;
          if (a.used !== b.used) return a.used < b.used;
        }
      }
      return a.last < b.last;
    };
    /** The token of ours to be given up for `f`, the oldest of the lowest place, one that makes mana after every other; every sacrifice asks here. `gone`: the ones given up already, of the rows as they stand; `chosen`: those chosen before it for the same cost; `by`: the cost being paid, null for a look or an effect. No place is asked while there is one kind to choose from. */
    const spareToken = (f: SubjectFilter, gone: readonly TokenRow[] = [], chosen: readonly TokenRow[] = [], by: PaidBy | null = null): TokenRow | undefined => {
      let best: TokenRow | undefined, at: Place | undefined, lost: TokenRow[] | undefined, now: { reads: number[] | undefined } | undefined;
      const away = gone.length === 0 ? chosen : [...gone, ...chosen];
      for (const r of game.tokens) {
        if (!fits(f, tokenSlots.get(r.kind)!) || (away.length > 0 && r.n <= away.reduce((n, x) => n + (x === r ? 1 : 0), 0))) continue;
        if (best === undefined) { best = r; continue; }
        const mana = MANA_KINDS.has(best.kind);
        if (mana !== MANA_KINDS.has(r.kind)) { if (mana) { best = r; at = undefined; } continue; }
        if (r.kind === best.kind && powerOf(r) === powerOf(best)) continue;
        // A place is the kind's and the power's: one that was not taken for another is not taken now.
        if (lost !== undefined && lost.some((x) => x.kind === r.kind && powerOf(x) === powerOf(r))) continue;
        at ??= placeOf(best, gone, chosen, by);
        const to = placeOf(r, gone, chosen, by);
        if (before(to, at, away, (now ??= { reads: undefined }))) { (lost ??= []).push(best); best = r; at = to; } else (lost ??= []).push(r);
      }
      return best;
    };
    /** The tokens a cost of `n` permanents takes, chosen before any goes; fewer where there are no more. */
    const spareTokens = (f: SubjectFilter, n: number, gone: readonly TokenRow[] = [], by: PaidBy | null = null): TokenRow[] => {
      const out: TokenRow[] = [];
      while (out.length < n) { const r = game.tokens.length === 0 ? undefined : spareToken(f, gone, out, by); if (r === undefined) break; out.push(r); }
      return out;
    };
    /** `extraCheck`: the `n` tokens of ours `f` admits that are to go, said again from the ruling and not by `placeOf`: the payoffs are counted from the cards on the battlefield, those that only gain or lose life, put counters or look at the library apart, and each token is really taken off the board to see what reads less. Undefined where a trigger asks more than its event: then nothing is said. */
    const inOrder = (f: SubjectFilter, n: number, by: PaidBy | null): string[] | undefined => {
      const leave = [EV_SACRIFICE, EV_LEAVES, EV_DIES], rows = [...game.tokens], many = rows.map((r) => r.n), was = perms, out: string[] = [], kinds: TokenKind[] = [];
      const ours = game.battlefield.flatMap((p) => (p.card === null ? [] : (trigDefs.get(p.card) ?? []))).filter((d) => !sizeUnsure(d, EV_LEAVES, null) && (!d.self || d.filter !== undefined) && d.listen.some((v) => leave.includes(EVENT_OF_VERB[v]!)));
      if (ours.some((d) => d.asks !== undefined)) return undefined;
      // What makes one only where we have none: a token whose going makes that true comes back.
      const free = game.battlefield.flatMap((p) => (p.card === null ? [] : (trigDefs.get(p.card) ?? []).flatMap((d) => (d.pay === undefined && d.asks?.if?.kind === "control" && d.asks.if.none === true ? [[d, p.card!] as const] : []))));
      const take = (r: TokenRow, by: number): void => { r.n -= by; game.tokens = rows.filter((x) => x.n > 0); perms = [...was]; rows.forEach((x, i) => { for (let k = x.n; k < many[i]!; k++) { const at = perms.indexOf(tokenPerms.get(x.kind)!); if (at >= 0) perms.splice(at, 1); } }); };
      const verbs = new Set(game.battlefield.flatMap((p) => (p.card === null ? [] : (trigDefs.get(p.card) ?? []).flatMap((d) => d.listen))));
      const leads = (d: ClauseDef): boolean => d.steps.some((x) => !LESSER.has(x.op) || x.op === "put" || (x.op === "proliferate" ? verbs.has("counter-added") : x.op === "add-counter" ? verbs.has("counter-added") : x.op === "sacrifice" ? ["sacrifice", "leaves", "dies"].some((v) => verbs.has(v)) : verbs.has(x.op)));
      /** `ask` with every token still there. */
      const whole = (ask: () => number): number => { const left = rows.map((x) => x.n), of = game.tokens, p = perms; rows.forEach((x, i) => { x.n = many[i]!; }); game.tokens = rows; perms = was; const n = ask(); rows.forEach((x, i) => { x.n = left[i]!; }); game.tokens = of; perms = p; return n; };
      const groupOf = (k: TokenKind): number => (isArtifactKind(k) ? (k === "food" ? 0 : k === "treasure" || k === "gold" ? 3 : 2) : 1);
      while (out.length < n) {
        const all = game.tokens.filter((r) => objectSatisfies(f, factsAs(tokenSlots.get(r.kind)!, null))).map((r) => {
          // As they are queued: what hears a sacrifice, then what hears the token leave, then what hears it die.
          const hear = (k: TokenKind): ClauseDef[] => leave.flatMap((e) => ours.filter((d) => d.listen.some((v) => EVENT_OF_VERB[v] === e) && heardBy?.get(d)?.[e]?.has(tokenSlots.get(k)!) !== false));
          // Of the triggers that ask for mana, as many as the mana left pays for: with those of the tokens before it, less what those take. One that draws, or that something else of ours hears, is the last, and beside another such none is sure.
          const due = (kinds: readonly TokenKind[], left: readonly Perm[]): number => {
            const ds = kinds.flatMap(hear), costs = ds.filter((d) => d.pay !== undefined), first = costs.findIndex(leads);
            return by === null || costs.length === 0 || ds.some((d) => d.pay === undefined && leads(d)) || (by.src === null && game.battlefield.some((p) => p.card !== null && (castDefs.has(p.card) || (trigDefs.get(p.card) ?? []).some((d) => d.listen.includes("cast") && heardBy?.get(d)?.[EV_CAST]?.has(by.card) !== false && (d.pay !== undefined || leads(d)))))) ? 0 : whole(() => manaPays(costs.slice(0, first < 0 ? undefined : first + 1), by, was, left));
          };
          take(r, 1);
          const without = [...perms];
          take(r, -1);
          const heard = hear(r.kind), asks = heard.filter((d) => d.pay !== undefined), sets = asks.length === 0 ? heard : [...heard.filter((d) => d.pay === undefined), ...asks.slice(0, Math.max(0, due([...kinds, r.kind], without) - due(kinds, perms)))], small = sets.filter((d) => d.steps.every(lesser)).length;
          const big = sets.flatMap((d) => d.steps).reduce((k, x) => k + (lesser(x) ? 0 : x.op === "draw" ? tell([x]).draws : 1), 0);
          const before = tokenReads === undefined ? [] : readsWith(game.tokens, perms);
          take(r, 1);
          const after = tokenReads === undefined ? [] : readsWith(game.tokens, perms);
          const yes = free.map(([d, c]) => holdsNow(d, c, null));
          take(r, -1);
          const again = free.some(([d, c], i) => yes[i]! && !holdsNow(d, c, null) && d.steps.some((x) => x.token === r.kind));
          return { r, big, small, again, kept: before.some((x, i) => x > after[i]!), group: groupOf(r.kind), power: isArtifactKind(r.kind) ? 0 : Number(tokenCardOf(r.kind).card.power) + (r.counters?.["+1/+1"] ?? 0) - (r.counters?.["-1/-1"] ?? 0) };
        });
        all.sort((a, b) => Number(a.group === 3) - Number(b.group === 3) || b.big - a.big || b.small - a.small || Number(b.again) - Number(a.again) || Number(a.kept) - Number(b.kept) || a.group - b.group || a.power - b.power);
        if (all[0] === undefined) break;
        out.push(named(all[0].r));
        kinds.push(all[0].r.kind);
        take(all[0].r, 1);
      }
      rows.forEach((r, i) => { r.n = many[i]!; });
      game.tokens = rows; perms = was;
      return out;
    };
    /** `extraCheck`: one of them as `inOrder` writes it. */
    const named = (r: TokenRow): string => `${r.kind} ${powerOf(r) ?? 0}`;
    /** WHAT THE COST `x` TAKES AS THE BOARD STANDS: tokens (one entry each), then cards (`pickVictim`). */
    const victimsOf = (x: ExtraCost, src: Bf | null): { tokens: TokenRow[]; cards: Bf[] } => {
      const tokens: TokenRow[] = [], cards: Bf[] = [], s = x.sacrifice, real = src === null || handEmpty();
      // The Treasures offered for the mana are gone before the cost is paid.
      const gone: TokenRow[] = [];
      if (offered > 0) for (const r of game.tokens) if (MANA_KINDS.has(r.kind)) for (let k = 0; k < r.n && gone.length < offered; k++) gone.push(r);
      if (s !== undefined) tokens.push(...spareTokens(s.filter, s.n, gone));
      if (s !== undefined) for (let k = tokens.length; k < s.n; k++) {
        const p = pickVictim(s.filter, src, real, cards);
        if (p !== undefined) cards.push(p);
      }
      return { tokens, cards };
    };
    /** How many Treasures the cost of the spell `c` takes beside the ones that pay its mana. */
    const manaEaten = (c: DeckSlot): number => { const x = manaFood ? fxOf(c).extra : undefined; return x == null || x.sacrifice === undefined || landCost(x) ? 0 : victimsOf(x, null).tokens.reduce((n, r) => n + (MANA_KINDS.has(r.kind) ? 1 : 0), 0); };
    // LAND PLAY AND THE LAND POLICY (E4a), built once per run (the policy reads the game's lands through `policyEnv.lands`, set for each game by the trial loop). THE RULES SIDE (`land.ts`) moves the cards; `make` is the entry: the replacement (`compile.ts`: enters tapped, CR 614.12) is applied on the board as it stands BEFORE the land, and the permanent carries the entry the views read.
    // A fetchland that is PLAYED brings no land entry: it is sacrificed to its own activation at once, and the land it finds is what stands there (a land that is FOUND always brings one).
    const landRules: LandRules<DeckSlot, Bf> = {
      make: (card, effectTapped, fetched) => {
        const def = deckDefs.of.get(card)!;
        const tapped = effectTapped || entersTappedBy(def, landsBoard());
        const bf = permanent(card, game.turn, tapped);
        if (fetched || def.activated.length === 0) {
          const m = def.manaAbilities[0]!;
          bf.land = { name: card.name, line: readLine(card.typeLine), cond: NO_COND, enteredTurn: game.turn, enteredTapped: tapped, typeLine: card.typeLine, basic: isBasicLine(card.typeLine), output: m.output, everyLandType: m.everyLandType, colors: m.colors, baseColors: m.baseColors, colourGate: m.colourGate, fixer: def.statics[0], scale: scaleDefs.get(card) };
          if (fetched) bf.perm = def.perm ?? FETCHED_LAND; else if (def.perm) bf.perm = def.perm;
        }
        return bf;
      },
      enter,
      landsOnBoard: () => lands.length,
      shuffle: reshuffle,
    };
    if (sight !== undefined) { const make = landRules.make; landRules.make = (card, tapped, fetched) => { if (fetched) sight({ trial: t, turn: game.turn, how: "found-battlefield", card: card.name }); return make(card, tapped, fetched); }; }
    // E5b T3: a fetchland's sacrifice is a real leave (events, views, subscriptions), paid at activation.
    landRules.sacrifice = (p) => leave(p, true);
    // WHAT THE PLAYER NEEDS NOW, for a fetch's choice (owner 2026-12-06): the pips of everything available to them -- the nonland cards in hand (a commander in the hand for its mana among them), the commander in the command zone, and the activations the sim prices (an engine's, an investment's),
    // costed as `payableAtOpen` costs them.
    // (Built once per run: they read `game.turn`, so the closure is made once and no per-turn closure is stored.)
    // THE ONE ANSWER TO "WHAT CAN THE PLAYER USE NOW", read by `payableAtOpen` and `needPips` alike so the two cannot drift: the commanders still to cast (an accelerant commander that left the hand is on the battlefield, cast), and the priced activations
    // that can be paid this turn -- an engine's (a delayed one only from the turn after it came), and an investment's (not before its source's turn, and a tapping put not by a dork cast this turn).
    const stillToCast = (e: DeckSlot): boolean => !(isExtraAccel(e) && !game.hand.includes(e)) && !cmdCast.has(e) && !waiting(e) && !(selfGivers.size !== 0 && onlyItself(e));
    /** WOULD IT ENTER ONLY TO GIVE UP ITSELF? Then it stays in the command zone, as a good player would keep it, unless something of ours in play gains by its coming or its going.
     *  CEILING: a creature cast in the same plain step is not seen; the turn's steps are made again once it is there (`giverWaits`). And a commander that makes mana is cast from the hand by an earlier step, which does not ask this. */
    const onlyItself = (e: DeckSlot): boolean => {
      const f = selfGivers.get(e);
      if (f === undefined) return false;
      if (f !== "self" && (game.battlefield.some((q) => q.card !== null && q.card !== e && fitsNow(f, q.card, e)) || game.tokens.some((k) => fits(f, tokenSlots.get(k.kind)!)))) return false;
      return ![EV_CAST, EV_ENTERS, ...LEAVE].some((k) => wouldSet(k, e).some((x) => helpsUs(x.def) && (x.def.asks === undefined || answers(x, k, true, e))));
    };
    const giverWaits = (): boolean => { for (const e of selfGivers.keys()) if (!cmdCast.has(e) && onlyItself(e)) return true; return false; };
    // SPEED (#1993): a deck of one commander or none makes no list (it is asked several times a turn, and no caller changes the list it gets).
    const loneCommander: readonly DeckSlot[] = extras.length === 1 ? [extras[0]!] : [], noCommander: readonly DeckSlot[] = [];
    const liveCommanders = (): readonly DeckSlot[] => (extras.length > 1 ? extras.filter(stillToCast) : extras.length === 1 && stillToCast(extras[0]!) ? loneCommander : noCommander);
    /** The end-step spend is being made (`stubPhase`). */
    let stubOn = false;
    /** `holdUp: "held"`: THE FIRST TURN OF THIS GAME ON WHICH A HELD INSTANT WAS IN HAND AT ANY POINT OF THE MAIN PHASE THAT READS IT (`firstHeldSeen`): as it opens, at a decision (`reserveNow`, `holdsNow`) or as it ends; 0 while there was none. A phase that opens with one and discards it (Faithless Looting) is one, though `firstHeldTurn` names a later turn or none. Before it the arm is greedy's, so the end-step spend does nothing. */
    let heldSeen = 0;
    /** WOULD IT DO NOTHING? Every step is a proliferate with no permanent it could choose (`execEnv.proliferate`: one with counters, none of a kind that hurts it), or counters on a class of which none is out. */
    const idle = (a: Act): boolean => {
      const acts = (x: ClauseDef["steps"][number], c: DeckSlot, cs: Record<string, number> | undefined, token = false): boolean => {
        if (x.op !== "proliferate") return token ? fits(x.object as SubjectFilter, c) : fitsNow(x.object as SubjectFilter, c, a.bf.card);
        let any = false;
        for (const k in cs) if (cs[k]! > 0) { if (!PROLIFERATE_KINDS.has(k)) return false; any = true; }
        return any;
      };
      return a.spec.def.steps.every((x) => !game.battlefield.some((q) => q.card !== null && acts(x, q.card, q.counters)) && !game.tokens.some((r) => acts(x, tokenSlots.get(r.kind)!, r.counters, true)));
    };
    /** Would a creature with these counters live (CR 704.5f)?
     *  CEILING: its printed toughness and its counters alone; an anthem of ours that would keep it alive is not read. */
    const livesWith = (c: DeckSlot, plus: number, minus: number): boolean => { const f = slotFacts.get(c)!; return !f.types.includes("creature") || (f.toughness !== undefined && f.toughness + plus - minus > 0); };
    /** Can a lesser loyalty ability of `p` add loyalty now? `ready` is asked without its counters, whose question asks this one. */
    const addsLoyalty = (p: Bf): boolean => acts.some((b) => { const k = b.spec.counters; return b.bf === p && k?.loyalty === true && k.change > 0 && b.spec.cls === "minor" && !k.makes && b.spec.aims <= lands.length && (k.loses === 0 || game.life - k.loses >= LIFE_FLOOR) && ready(b, true); });
    /** The cards it gives now, those it throws away taken off, and the tokens it makes. */
    const yieldOf = (a: Act): { cards: number; tokens: number } => { const d = a.spec.def, t = tellNow(d, 0, a.bf.card), f = factsNow(handNow()); return { cards: t.draws + t.takes + t.finds - t.discards, tokens: d.steps.reduce((n, x) => n + (x.op === "create" ? (x.amount === undefined ? 1 : numberOf(x.amount, f)) : 0), 0) }; };
    /** The place of a loyalty ability among those of its permanent (`loyalOrder`), one that gives two cards or more now and costs no loyalty just before the first of them that gives a single card or token (owner ruling 2027-01-02). One that costs some stands behind it anyway. */
    const loyalRank = (a: Act): number => {
      const k = a.spec.counters!;
      if (k.change < 0 || a.spec.cls !== "draw" || yieldOf(a).cards < 2) return k.order;
      return acts.reduce((n, b) => { const o = b.spec.counters; if (b.bf !== a.bf || b === a || o?.loyalty !== true || (b.spec.cls === "minor" && !o.makes)) return n; const y = yieldOf(b); return y.cards + y.tokens > 1 ? n : Math.min(n, o.order - 0.5); }, k.order);
    };
    /** Is there nothing in the hand that could be cast this turn or next? A held answer that could be is a card like any other. */
    const deadHand = (): boolean => { if (handEmpty()) return true; const hand = game.hand.filter((c) => !isExtra(c)), { soon } = soonOf(hand); return !hand.some((c) => !c.isLand && soon(c)); };
    /** CAN THE COUNTERS IT COSTS BE PAID, as they are on the permanent now (CR 118.3, 606.6), and should they be? One loyalty ability a turn of each permanent (CR 606.3), the first of `loyalOrder` that can be used. */
    const counterReady = (a: Act, k: NonNullable<ActSpec["counters"]>): boolean => {
      const p = a.bf, cs = p.counters;
      if ((cs?.[k.kind] ?? 0) + k.change < 0 || (k.loyalty && p.loyalTurn === game.turn) || (k.loses > 0 && game.life - k.loses < LIFE_FLOOR)) return false;
      if (k.kind === "+1/+1" && k.change < 0) {
        const f = slotFacts.get(p.card!)!;
        if (f.types.includes("creature") && (f.toughness === undefined || (!k.worth && !livesWith(p.card!, cs![k.kind]! + k.change, cs!["-1/-1"] ?? 0)))) return false;
      }
      // What a full board makes no more of (`TOKEN_BOARD`) is worth no counter, and a trigger that puts it back would pay without end.
      if (k.makes && game.tokens.length !== 0 && game.tokens.reduce((n, r) => n + r.n, 0) >= TOKEN_BOARD) return false;
      if (a.spec.aims > lands.length || (k.loyalty && cs![k.kind]! + k.change === 0 && addsLoyalty(p))) return false;
      if (k.loyalty) for (const b of acts) if (b.bf === p && b.spec.counters?.loyalty === true && loyalRank(b) < loyalRank(a) && ready(b)) return false;
      return true;
    };
    /** IS THIS ACTIVATION THERE TO BE USED NOW, its mana aside? What it asks of the permanent (untapped, no summoning sickness: CR 107.5, 302.6; its uses this turn; its board gate) and of the library (something to find, enough to draw: a use for nothing, or a draw from an empty library, is declined), and of the board where the effect needs something on it (`idle`). */
    const ready = (a: Act, asideCounters = false): boolean => {
      const s = a.spec, p = a.bf, d = s.def.activation!, turn = game.turn;
      if (s.last && !handEmpty()) return false;
      // It would show the card it left there and did not take.
      if (keptTop !== null && s.looks && game.library[0] === keptTop && s.def.steps.some((x) => x.look?.may === true)) return false;
      if (s.full !== undefined) { const n = tellNow(s.def, 0, p.card).draws; if (n < s.full && !deadHand()) return false; }
      // The end-step spend is on another player's turn: a use there does not count against this turn's, but it is still our turn `turn` for summoning sickness (CR 302.6: since OUR most recent turn began).
      if (d.tap && (p.tapped || (s.creature && p.enteredTurn >= turn))) return false;
      if (d.perTurn !== undefined && a.usedTurn === (stubOn ? turn + 0.5 : turn) && a.used >= d.perTurn) return false;
      if (s.counters !== undefined && !asideCounters && !counterReady(a, s.counters)) return false;
      if (s.loses > 0 && !s.counted && s.counters === undefined && game.life - s.loses < LIFE_FLOOR) return false;
      // What it gives up first, by the count of what is out: the questions below walk the board and the library.
      if (d.extra !== undefined && !extraReady(p.card!, d.extra, p)) return false;
      if (d.gate !== undefined && !holds(d.gate, perms)) return false;
      if (d.on !== undefined && !condHolds(s.def, p.card!)) return false;
      if (d.tokenMade === true && tokenTurn !== (stubOn ? turn + 0.5 : turn)) return false;
      if ((s.counted ? !countedReady(a) : s.draws > game.library.length) || (s.looks && game.library.length === 0) || (s.lends !== undefined && !lendRoom(s.lends, (s.cost?.total ?? 0) + ([d.extra?.sacrifice?.filter.subtype ?? []].flat().includes("treasure") ? d.extra!.sacrifice!.n : 0))) || (s.board && idle(a)) || (s.yard !== null && !backReady(a, s.yard))) return false;
      return s.finds === null || game.library.some((c) => s.finds!.has(c));
    };
    /** `act`: the entry is an activation of `acts` (whose mana is asked with its own tap, `canUse`); absent on an investment. `name` and `kind` label it where a ritual would pay it. An activation the pilot always declines (Fiery Islet's draw) is on no list. */
    const liveActivations = (): { label: string; name: string; kind: string; cost: Cost; act?: Act }[] => {
      const out: { label: string; name: string; kind: string; cost: Cost; act?: Act }[] = [];
      for (let k = 0; k < rocks.length + dorks.length; k++) {
        const r = k < rocks.length ? rocks[k]! : dorks[k - rocks.length]!;
        const inv = r.out?.estimated?.invest;
        if (!inv || r.paid === undefined || r.paid >= inv.activations || r.turn > game.turn) continue;
        if (inv.taps && r.turn >= game.turn && dorks.includes(r)) continue;
        out.push({ label: "an investment (activation)", name: r.name ?? "an investing source", kind: "investment", cost: costOf(inv.mana, r.out!.estimated!.investCost) });
      }
      for (const a of acts) if (ready(a)) { const name = a.bf.card!.name; out.push({ label: `${name} (activation)`, name, kind: "activation", cost: a.spec.cost ?? NO_COST, act: a }); }
      return out;
    };
    const needPips = (but?: DeckSlot): number[] => {
      const out: number[] = [];
      for (const c of game.hand) if (c !== but && c.cost && !waiting(c)) out.push(...c.cost.pips);
      for (const e of liveCommanders()) if (!game.hand.includes(e) && e.cost) out.push(...e.cost.pips);
      for (const x of liveActivations()) out.push(...x.cost.pips);
      return out;
    };
    const policyEnv: LandPolicyEnv<DeckSlot> = {
      game, defs: deckDefs.of, lands, landsBoard,
      // THE COLOURS A SOURCE MAKES WITH THE BOARD AS IT STANDS: a gated source (Thornspire Verge's green) makes its gated colours only once its gate holds, and the player choosing a land knows it -- a land whose colour is not yet there is not the colour it was credited for.
      nowColors: (x) => (x.colourGate && x.baseColors !== undefined && !holds(x.colourGate, perms) ? x.baseColors : x.colors),
      manaOf, needPips, ...(anyWaiting ? { waits: waiting } : {}), ...(handDefs.length === 0 ? {} : { later: (c: DeckSlot) => readOf(c).cycler?.hand !== undefined }), runStream: runRand !== undefined, rand: () => policyRand(), shuffled: policyShuffled, tiePick, landWeight,
    };
    const policy = makeLandPolicy(policyEnv);
    /** The colours our cards ask for (`needPips`) that no land of ours gives, on the board or in the hand: each once, as the bits that pay for it. */
    const missingColours = (): number[] => {
      let have = 0;
      for (const l of lands) have |= policyEnv.nowColors(l);
      for (const x of game.hand) if (x.isLand) have |= policyEnv.nowColors(manaOf(x));
      return [...new Set(needPips())].filter((p) => (p & have) === 0);
    };
    /** THE LAND A CYCLING FINDS (owner's rule: play as a good player would): the one that gives the most of the colours no land of ours gives, the hand's lands counted too, for they are played before or beside it; of equals, and so too where no colour is missing or no land gives one, one that enters untapped, while a land may still be played this turn; and among those left the land policy's choice, which a fetch spell makes (`chooseFetched`). */
    const landCycled = (names: ReadonlySet<string>): DeckSlot | undefined => {
      const missing = missingColours();
      const open = !stubOn && game.landsPlayed < game.landsAllowed;
      if (missing.length === 0 && !open) return policy.chooseFetched(names, 0).bf;
      let most = 0, best = new Set<string>();
      const asked = new Set<string>();
      for (const x of game.library) {
        if (!x.isLand || !names.has(x.name) || asked.has(x.name)) continue;
        asked.add(x.name);
        const bits = policyEnv.nowColors(manaOf(x)), n = missing.filter((p) => (p & bits) !== 0).length;
        const score = 2 * n + (open && !entersTappedBy(deckDefs.of.get(x)!, landsBoard()) ? 1 : 0);
        if (score > most) { most = score; best = new Set(); }
        if (score === most) best.add(x.name);
      }
      return policy.chooseFetched(best, 0).bf;
    };

    // THE TURN IS THE STEP LOOP (E3, `turn.ts`): each part of what this loop did at the top of a turn and in its body now runs as the handler of the step the rules put it in. The handlers are built once per run and
    // close over the game's state (this block's `let`s); the turn's own state lives in the main phase's block (`mainPhase`), which is the whole of the old body. Read in the order the steps run.
    const hooks: TurnHooks = { handlers: new Array<null | (() => void)>(STEP_COUNT).fill(null), stub: null, sink: null };
    /** The cast triggers' resolution, set by the turn's main phase (it adds to that turn's `temps`), and the landfall triggers resolved so far this game. */
    let castMana: (d: CastTrigDef) => void = NO_CAST_MANA;
    let lfResolved = 0;
    /** E5b T3: the landfall triggers of this turn whose land has since left (`resync`), so `boardCheck` can count what the ledger no longer does. */
    let lfGoneTurn = -1, lfGoneN = 0;
    // E5b T2: what a clause that resolves OUTSIDE the main phase's own code (an upkeep trigger, a draw-step trigger) cannot reach: the main phase sets these as it opens and they are put back as it ends. `addPool`: mana a land a clause put onto the battlefield untapped adds to the phase's.
    let addPool: (n: number) => void = NO_POOL;
    /** E5b-F4 T7 (CR 305.2): a spell's clause raised this turn's land plays and the land is not yet played; the spell's own clauses have all run when `runSpell` plays it (`dropExtra`, set by the main phase as it opens). */
    let extraLandAsked = false;
    let dropExtra: () => void = NO_FN;
    /** E5b-F4 T5: a spell's clause puts a land card from the hand onto the battlefield (CR 305.4); set by the main phase as it opens, with `dropExtra`. */
    let putLand: (tapped: boolean) => void = NO_FN1;
    let productionNow: () => number = ZERO;
    /** WHERE THE MAIN PHASE STANDS, for a trigger that asks for a payment as it resolves: outside it (no ledger is open), before the plain step, casting its free spells, casting its chosen spells, after it with the spells that cost more than mana, and with every spell of the turn cast. */
    let payAt: PayAt = PAY_NEVER;
    /** THE PAYMENT A RESOLVING TRIGGER ASKS FOR (CR 118.12): made or not, once for this resolution; true when it was made. Set by the main phase's block, once per run. */
    let payFor: (sub: Sub<DeckSlot>) => boolean = () => false;
    /** MAY A CARD BE TAKEN FOR THIS PRICE, AND IS IT (`LibraryTake.pay`)? Set by the turn's block. */
    let takePaid: (price: NonNullable<LibraryTake["pay"]>, from: readonly DeckSlot[]) => boolean = () => false;
    /** Can the mana of our first main phase, as it begins, cast this commander? Set by the turn's block. */
    let castFromZone: (c: DeckSlot) => boolean = () => false;
    /** HOW MANY OF THE PAYMENTS `ds`, asked for in this order once the cost `by` is paid with `tokens`, are surely made, the first of them; and the same said by `extraCheck`, by the sources alone (`was` and `now`: the permanents of our counts before and after). Both set by the main phase's block, and 0 outside a main phase, where nothing is paid. */
    let surelyPaid: (ds: readonly ClauseDef[], tokens: readonly TokenRow[], by: PaidBy) => number = ZERO;
    let manaPays: (ds: readonly ClauseDef[], by: PaidBy, was: readonly Perm[], now: readonly Perm[]) => number = ZERO;
    // THE PLAIN STEP'S HAND: its casts are indices into the hand, so a clause's discard cannot move a card there. `plainProtect` are the cards the step may cast (never discarded), `plainGone` the cards discarded mid-step, taken out of the hand when the step ends.
    // CEILING: a discard inside the plain step never takes a card the step could cast, and takes nothing when every card of the hand is one. Measured 2026-12-18 over the 277 decks (554 runs x 100 games, flag on): 2 discard clauses run in the plain step, on 2 cards (Faithless Looting, a net-zero loot the old extractors do not read as a draw: 1,142 discards; Bellowing Crier, whose enters trigger resolves in the plain step: 31); 1,173 discards in all, every one in the plain step, none found the hand empty.
    // SPEED (E5b T7): `plainProtect` is asked, not built: it answers from the step's own lists (`plain`, `ritualsIn`, the hand's first `handN` cards, none of which moves inside the step), and `plainGone` is one set per run, emptied when a step used it. Neither is made per turn.
    let plainProtect: { has(c: DeckSlot): boolean } | null = null;
    let plainGone: Set<DeckSlot> | null = null;
    /** E5b-F4: the land plays and hand puts a plain-step spell asks for. The step addresses the hand by index (`slotAt(i)`, `cast.has(i)`), so a land cannot leave the hand while it runs: they wait here and are made the moment the step ends, after its casts and discards have left the hand. */
    const plainLater: (() => void)[] = [];
    /** A card of the hand is discarded (CR 701.9a). `event`, for the trace: 1 in the plain step, 4 at random, 8 as a cost. */
    const discardCard = (out: DeckSlot, event: number): void => {
      if (clauseTraceOn) opts.clauseTrace!({ life: game.life, lib: game.library.length, gy: game.graveyard.length, trial: t, turn: game.turn, kind: "discard", event, card: out.name, hand: game.hand.length });
      if (plainGone !== null) plainGone.add(out); else game.hand.splice(game.hand.indexOf(out), 1);
      game.graveyard.push(out);
      if (out.isLand) landsDiscarded++;
      emit(EV_DISCARD, out);
    };
    /** `extraCheck`: the triggers counted on to be paid for as the last cost was paid (`paidOf`), until each has been. */
    let promised: ClauseDef[] = [];
    /** The payment made since the last cast or activation (`extraCheck`): what was discarded, what was sacrificed and the life paid for it. */
    let extraPaid: { card: DeckSlot; cards: DeckSlot[]; gone: Bf[]; tokens: TokenKind[]; /** `extraCheck`: the tokens given up and those that were to be, `inOrder`. */ order: [string[], string[] | undefined]; life: number } | null = null;
    /** The card given up for a cost that asks for `f` when no token is (`spareToken`), of those `mayGiveUp` allows: a token first, then the order of `fodder`, and among equals the sacrifice choice every clause makes (`chooseSacrifice`). */
    const pickVictim = (f: SubjectFilter, src: Bf | null, real: boolean, but: readonly Bf[] = []): Bf | undefined => {
      let best: Bf[] = [], at = Infinity;
      for (const p of game.battlefield) {
        if (!mayGiveUp(p, f, src, real) || but.includes(p)) continue;
        const r = slotFacts.get(p.card!)!.token ? -1 : fodder.get(p.card!)!;
        if (r < at) { best = [p]; at = r; } else if (r === at) best.push(p);
      }
      return best.length < 2 ? best[0] : chooseSacrifice(best);
    };
    /** THE COST BESIDE MANA `x` OF `c` IS PAID, once, after its mana and before the spell is cast (CR 601.2h, 601.2i) or the ability is on the stack (CR 602.2b), a spell out of the hand already. `extraReady` said it can be. The cards are those of `trade` where the ability discards to draw (`tradeFor`), else those an effect would take (`leastUseful`, #2147), each chosen as it goes, of the lands when only a land pays; the permanents are tokens while one will do, a Treasure last of them (`spareToken`; owner ruling 2026-12-26), then `pickVictim`'s, one after another. `sole`: the source is no part of the cost itself. What a payment triggers waits for the caller's priority, above the spell (CR 603.3).
     *  The mana was paid from the board as it stood with them (CR 601.2h). None of them is a source, so no step of the ledger names one, but for a LAND: that one has made its mana this turn (`giveLand`), and what is left of it stays in the pool. */
    const payExtra = (c: DeckSlot, x: ExtraCost | null | undefined = fxOf(c).extra, src: Bf | null = null, sole = true, trade?: readonly DeckSlot[]): void => {
      if (x == null || extraPaid !== null) throw new Error(`legacy: ${c.name} is cast at T${game.turn} with ${x == null ? "a cost nothing pays" : "a payment left over"}`);
      // The spell is out of the hand and in no zone yet: a count of the hand asked for a payment beside this one knows it.
      if (countCheck.on && src === null) castSeen.add(c);
      const d = x.discard, life = lifeOf(x), real = src === null || handEmpty(), was = extraCheck.on ? { hand: game.hand.length, field: game.battlefield.length } : undefined;
      // At the end step before our turn no land can be played (CR 305.3), so the turn's land play is no longer open.
      if (extraCheck.on && !stubOn && d?.land === true && game.landsPlayed < game.landsAllowed) throw new Error(`legacy: ${c.name} discards a land at T${game.turn} with a land drop open`);
      const cards: DeckSlot[] = [], gone: Bf[] = [], tokens: TokenKind[] = [], by: PaidBy | null = d === undefined && life === 0 && sole ? { card: c, src } : null, spare = x.sacrifice === undefined || landCost(x) ? [] : spareTokens(x.sacrifice.filter, x.sacrifice.n, [], by);
      const order: [string[], string[] | undefined] = [extraCheck.on ? spare.map(named) : [], extraCheck.on && x.sacrifice !== undefined && !landCost(x) ? inOrder(x.sacrifice.filter, x.sacrifice.n, by) : []];
      if (extraCheck.on && payCosts.size > 0) {
        if (promised.length > 0) throw new Error(`legacy: ${promised[0]!.id} was counted on as a cost was paid, and never asked for its mana`);
        if (spare.length === x.sacrifice?.n) promised = spare.flatMap((r, i) => setOff(r, [], spare.slice(0, i))).map((s) => s.def).filter((q) => q.pay !== undefined).slice(0, paidOf(spare, [], by));
      }
      together(true);
      if (d !== undefined) for (let k = 0; k < d.n; k++) {
        const from = game.hand.filter((h) => !outside(h) && (d.land !== true || fitsAsCard(LAND_CARD, h)));
        if (from.length === 0) throw new Error(`legacy: ${c.name} at T${game.turn}: its cost beside mana cannot be paid (CR 601.2h)`);
        const out = trade?.[k] ?? leastUseful(from);
        if (extraCheck.on && src === null && from.includes(c)) throw new Error(`legacy: ${c.name} is in the hand at T${game.turn} as its own cost is paid`);
        if (extraCheck.on && heldMode && heldInstants.has(out) && from.some((h) => !heldInstants.has(h))) throw new Error(`legacy: ${out.name}, an answer held up, is discarded as a cost of ${c.name} at T${game.turn} with another to give`);
        cards.push(out);
        discardCard(out, 8);
      }
      if (x.sacrifice !== undefined) for (let k = 0; k < x.sacrifice.n; k++) {
        const r = spare[k];
        if (r !== undefined) { tokens.push(r.kind); giveToken(r); continue; }
        const p = landCost(x) ? giveLand(x.sacrifice.filter) : pickVictim(x.sacrifice.filter, src, real);
        if (p === undefined) throw new Error(`legacy: ${c.name} at T${game.turn}: its cost beside mana cannot be paid (CR 601.2h)`);
        gone.push(p);
        leave(p, true);
      }
      together(false);
      if (was !== undefined && (was.hand - game.hand.length !== (d?.n ?? 0) || was.field - game.battlefield.length !== (x.sacrifice?.n ?? 0) - tokens.length)) throw new Error(`legacy: ${c.name} at T${game.turn}: the hand went from ${was.hand} to ${game.hand.length} and the battlefield from ${was.field} to ${game.battlefield.length} as its cost was paid`);
      if (life > 0) {
        if (!payLife(game, stk, life, true)) throw new Error(`legacy: ${c.name} at T${game.turn}: ${life} life cannot be paid from ${game.life}`);
        lostNow += life;
        emit(EV_LOSE_LIFE, c);
      }
      if (extraCheck.on && life > 0 && game.life < LIFE_FLOOR) throw new Error(`legacy: ${c.name} at T${game.turn}: ${life} life was paid and ${game.life} is left`);
      if (extraCheck.on && !landCost(x) && !reserveKept()) throw new Error(`legacy: ${c.name} at T${game.turn}: a held answer was payable before its cost was paid and is not after it (${[...tokens, ...gone.map((p) => p.card!.name)].join(", ")} given up)`);
      extraCheck.paid++;
      extraPaid = { card: c, cards, gone, tokens, order, life };
    };
    /** `extraCheck`: is what was sacrificed what the ruling allows, asked of the permanents themselves and not of `fodder`: enough of them, each a token or a creature or artifact of mana value `FODDER_MV` or less that the words admit, no source of mana, no commander, `self` not among them, and nothing cheaper left standing. */
    const victimsRight = (gone: readonly Bf[], tokens: readonly TokenKind[], order: readonly [readonly string[], readonly string[] | undefined], x: ExtraCost, self: DeckSlot): boolean => {
      const s = x.sacrifice;
      if (s === undefined) return gone.length + tokens.length === 0;
      // The tokens: those of `inOrder` as the payment began, and a card only once there is none.
      const could = landCost(x) ? 0 : tokens.length + game.tokens.reduce((k, r) => k + (objectSatisfies(s.filter, factsAs(tokenSlots.get(r.kind)!, null)) ? r.n : 0), 0);
      if (order[0].length !== tokens.length || tokens.length !== Math.min(could, s.n) || (order[1] !== undefined && order[0].join() !== order[1].join())) return false;
      // A land: that it made mana this turn, and that no basic did in its place, is asked as it is picked (`giveLand`); that as many came back, once the spell has resolved.
      if (landCost(x)) return gone.length === s.n && gone.every((p) => p.land !== undefined && !bigLands.has(p.card!) && objectSatisfies(s.filter, factsAs(p.card!, self)) && !game.battlefield.includes(p));
      const ok = (p: Bf): boolean => {
        if (p.card === null || p.card === self || isExtra(p.card) || p.land !== undefined || p.rock !== undefined || p.dork !== undefined || p.bonus !== undefined || p.landfall !== undefined || p.stat !== undefined || (p.ctrig !== undefined && p.ctrig.length > 0) || !objectSatisfies(s.filter, factsAs(p.card, self))) return false;
        const f = slotFacts.get(p.card)!;
        return f.token || (f.manaValue <= FODDER_MV && (f.types.includes("creature") || f.types.includes("artifact")));
      };
      const worth = (p: Bf): number => { const f = slotFacts.get(p.card!)!; return f.token ? -1 : f.manaValue; };
      const dearest = Math.max(...gone.map(worth));
      return gone.length + tokens.length === s.n && new Set(gone).size === gone.length && gone.every((p) => ok(p) && !game.battlefield.includes(p) && game.graveyard.includes(p.card!)) && game.battlefield.every((p) => !ok(p) || !fodder.has(p.card!) || standOfCard(p.card!).whilst !== undefined || worth(p) >= dearest);
    };
    /** `extraCheck`: what the activated clause `d` costs beside mana, {T} and its own permanent; a printed part the engine did not carry over is a defect. */
    const printedExtra = (d: ClauseDef): ExtraCost | undefined => {
      const c = d.cost, x = d.activation!.extra;
      if ((c?.life !== undefined || c?.lifeCount !== undefined || (c?.discard?.length ?? 0) > 0 || (c?.sacrifice ?? []).some((o) => o.subject.self !== true)) !== (x !== undefined)) throw new Error(`legacy: ${d.id} is used and its printed cost is not the one that is paid`);
      return x;
    };
    /** `extraCheck`: `p` has been given up for its own ability `d`. It is gone, and when it was a source of mana and brought no land the hand was empty. */
    const checkRock = (p: Bf, d: ClauseDef): void => {
      const source = p.land !== undefined || p.rock !== undefined || p.dork !== undefined;
      if (game.battlefield.includes(p) || (source && d.activation!.landsPut < 1 && ((p.land !== undefined && !(d.steps.length > 1 && d.steps.every((x) => x.on !== undefined))) || (p.land === undefined && !handEmpty())))) throw new Error(`legacy: ${d.id} is used at T${game.turn} with ${game.hand.filter((h) => !h.isLand).map((h) => h.name).join(", ") || "no card"} in the hand, and its permanent ${game.battlefield.includes(p) ? "stays" : "is gone"}`);
      if (!source || d.activation!.landsPut > 0) return;
      extraCheck.rocks++;
      extraCheck.seen?.({ trial: t, turn: game.turn, card: p.card!.name, clause: d.id, discarded: [], sacrificed: [p.card!.name], life: 0, left: game.life, hand: game.hand.reduce((n, h) => n + (h.isLand || isExtra(h) ? 0 : 1), 0) });
    };
    /** `extraCheck`: the cast of `c`, or its activated clause `d`, is the one the payment was for. */
    const checkExtra = (c: DeckSlot, d?: ClauseDef): void => {
      const x = d === undefined ? fxOf(c).extra : printedExtra(d), p = extraPaid;
      if (x === undefined ? p !== null : x === null || p === null || p.card !== c || p.cards.length !== (x.discard?.n ?? 0) || (x.discard?.land === true && p.cards.some((q) => !fitsAsCard(LAND_CARD, q))) || p.life !== lifeOf(x) || !victimsRight(p.gone, p.tokens, p.order, x, c) || (d !== undefined && p.gone.some((q) => !slotFacts.get(q.card!)!.token) && game.hand.some((h) => !h.isLand && !isExtra(h) && (lent.get(h) ?? Infinity) > game.turn)))
        throw new Error(`legacy: ${c.name} is ${d === undefined ? "cast" : `used (${d.id})`} at T${game.turn} with ${p === null ? "no payment" : `${p.cards.length} card(s) discarded and ${[...p.tokens, ...p.gone.map((q) => q.card?.name)].join(", ") || "nothing"} sacrificed and ${p.life} life paid for ${p.card.name}`}`);
      if (x === undefined) return;
      if (d === undefined) extraCheck.casts++; else extraCheck.acts++;
      extraCheck.seen?.({ trial: t, turn: game.turn, card: c.name, clause: d?.id ?? null, discarded: p!.cards.map((q) => q.name), sacrificed: [...p!.tokens.map((k) => tokenSlots.get(k)!.name), ...p!.gone.map((q) => q.card!.name)], life: p!.life, left: game.life, hand: game.hand.reduce((n, h) => n + (h.isLand || isExtra(h) ? 0 : 1), 0) });
    };
    /** `n` counters on each token of a row, with an event for each. One that makes it smaller asks for a check (CR 704.5f). */
    const countRow = (r: TokenRow, kind: string, n: number, event = true): void => {
      const cs = (r.counters ??= {});
      cs[kind] = (cs[kind] ?? 0) + n;
      if (kind === "-1/-1") stk.sbaDirty |= SBA_BOARD;
      if (event) for (let k = r.n; k > 0; k--) emit(EV_COUNTER_ADDED, tokenSlots.get(r.kind)!);
    };
    /** The cards of the hand the turn can still cast, while an ability that puts one back resolves (`activate`): another goes while there is one. Null otherwise. */
    let putKeeps: ((c: DeckSlot) => boolean) | null = null;
    /** What the turn could cast now of these, while our main phase runs; null at any other time. */
    let castable: ((c: DeckSlot) => boolean) | null = null;
    /** THE CARD AN EFFECT MAKES US DISCARD, or a cost that is no trade (owner ruling 2026-12-24; where one must go, #2147): an extra land, one more than the land drops still open and the last one of the hand; then the dearest card that cannot be cast now, which is the one castable last; then what could be cast; then a payoff a few turns will cast (`keptPayoff`), and a held answer only when nothing else is left.
     *  CEILING: the soonest cast is told by the mana value alone: a cheap card of a colour our lands do not make is kept before a dear one of a colour they do. */
    const leastUseful = (pool: readonly DeckSlot[]): DeckSlot => {
      const free = heldMode ? pool.filter((c) => !heldInstants.has(c)) : pool;
      if (free.length === 0) return pool[choices.discardIndex(pool)]!;
      const lands = free.filter((c) => c.isLand), open = Math.max(0, game.landsAllowed - game.landsPlayed);
      if (lands.length > 1 + open && lands.some(onlyLand)) return lands[choices.tradeIndex(lands, lands.length)]!;
      const late = free.filter((c) => !keptPayoff(c)), from = late.length > 0 ? late : free, idle = from.filter((c) => (!c.isLand || open === 0) && (c.cost === null || castable === null || !castable(c))), of = idle.length > 0 ? idle : from;
      return of[choices.discardIndex(of)]!;
    };
    /** WHAT A CARD OF THE HAND IS WORTH beside the others, where one goes or two do: nothing for an extra land, little for a card far from being cast, and then more the more it costs; a held answer or a payoff soon cast more than any two others. */
    const worthInHand = (c: DeckSlot, hand: readonly DeckSlot[]): number => {
      if ((heldMode && heldInstants.has(c)) || keptPayoff(c)) return 40;
      if (onlyLand(c)) return hand.filter((x) => x.isLand).length > 1 + Math.max(0, game.landsAllowed - game.landsPlayed) ? 0 : 6;
      return isFar(c) ? 2 : 6 + c.manaValue;
    };
    /** UNTAP UP TO `n` LANDS: the main phase's to do, which knows what was tapped. */
    let untapLands: (n: number) => void = () => {};
    /** The lands the clause that is resolving has still to untap: what we discard first is chosen with their mana counted (`castable`). */
    let dueUntap = 0;
    /** The card an ability's own discard takes, while it resolves (`activate`), of those the hand may give (`ActSpec.loot`). Null otherwise. */
    let lootPick: ((pool: readonly DeckSlot[]) => DeckSlot) | null = null;
    /** The land of these that covers the most colours wanted: the fetch's choice, of cards that need not be in the library. */
    const landOf = (from: readonly DeckSlot[]): DeckSlot | undefined => policy.chooseFetched(new Set(from.map((c) => c.name)), 0, undefined, from).bf;
    /** A PERMANENT THAT GOES ON GIVING CARDS, LANDS OR TOKENS ("payoffs first"): a trigger of it that may fire again and gives one (`payoffOf`), or an ability that is more than a minor one and does not give it up. */
    const isPayoff = (c: DeckSlot): boolean => (trigDefs.get(c) ?? []).some((d) => (!d.self || d.filter !== undefined || d.listen.some((v) => TURN_STEPS.has(v) || v === "upkeep" || v === "end-step")) && payoffOf(d) > 0) || (actDefs.get(c) ?? []).some((a) => a.cls !== "minor" && !a.def.activation!.sacrificeSelf);
    /** PAYOFFS FIRST IN WHAT WE THROW AWAY (the owner's rule: play as a good player would, payoffs first): a card that goes on giving (`isPayoff`) and that a few turns will cast, for it costs at most `SOON` mana more than we have sources of mana. It is never to spare for a discard we may make or not (`spareCards`). */
    const keptPayoff = (c: DeckSlot): boolean => !c.isLand && c.cost !== null && costOf(c.manaValue, c.cost).total <= lands.length + rocks.length + dorks.length + SOON && isPayoff(c) && !(lossOn && lifeWaits(c));
    /** THE CARD CUT AS THE TURN ENDS with more than seven (CR 514.1): the mulligan's order (`discardIndex`) over the cards that are no payoff soon cast (`keptPayoff`), and over all of them only where there is no other. */
    const cutIndex = (hand: readonly DeckSlot[]): number => {
      const late = hand.filter((c) => !keptPayoff(c));
      return late.length === 0 || late.length === hand.length ? choices.discardIndex(hand) : hand.indexOf(late[choices.discardIndex(late)]!);
    };
    /** Does it give cards or mana: an accelerant, or a spell or a permanent with a clause that puts a card into our hand or finds one? */
    const givesMore = (c: DeckSlot): boolean => fxOf(c).accel !== null || [...(spellDefs.get(c) ?? []), ...(trigDefs.get(c) ?? []), ...(actDefs.get(c) ?? []).map((a) => a.def)].some((d) => { const t = tell(d.steps); return t.draws + t.takes + t.finds > 0; });
    /** The mana the next turn makes, and whether a card could be cast this turn or next: the main phase's to say (`soonOf`). */
    let soonOf: (hand: readonly DeckSlot[]) => Pick<TakeAsk<DeckSlot>, "mana" | "soon" | "useful" | "missing">;
    /** Does it give a card, a land or a token for a land of ours that enters? Its mana is no reason here: mana enough is what `useful` asks first. */
    const likesLands = (c: DeckSlot): boolean => (trigDefs.get(c) ?? []).some((d) => d.listen.includes("enters") && d.filter !== undefined && landOnly(d.filter) && payoffOf(d) > 0);
    /** What `ChoicePolicy.taken` asks, of the game as it stands: the lands of the hand against the drops there are, one more this turn if it is still to come, and the next turn's. */
    const takeAsk = (): TakeAsk<DeckSlot> => {
      const hand = game.hand.filter((c) => !isExtra(c) && (plainGone === null || !plainGone.has(c)));
      return { short: hand.reduce((n, c) => n + (c.isLand ? 1 : 0), 0) < (game.landsPlayed < game.landsAllowed ? 2 : 1), landOf, payoff: isPayoff, gives: givesMore, ...soonOf(hand) };
    };
    /** OF CARDS ONE OF WHICH WE MAY PLAY THIS TURN, the one to take (`taken`'s order, among those the turn can still play: a land with a land play left, a spell with the mana there is); undefined where none is. */
    const bestNow = (from: readonly DeckSlot[]): DeckSlot | undefined => { const now = from.filter((c) => (c.isLand && game.landsPlayed < game.landsAllowed) || (castable !== null && castable(c))); return now.length === 0 ? undefined : choices.taken(now, takeAsk()); };
    /** With none the turn can play, one we want less than the best of them. */
    const spareOf = (from: readonly DeckSlot[]): DeckSlot => { const best = choices.taken(from, takeAsk()); return from.find((c) => c !== best) ?? from[0]!; };
    // A CARD OF OUR GRAVEYARD COMES BACK (`ClauseStep.back`).
    /** The turn each card last came back. A CARD COMES BACK ONCE A TURN, and that is why a turn ends whatever returns what (Myr Retriever beside another, an outlet, and creatures that cost nothing): every use and every cast spends something the turn does not give back (`useActs`, `settle`), and what comes back to be spent again is at most each card of the deck once more.
     *  CEILING: so a loop that a player would repeat is played once for each of its cards, and a card cast, returned and gone again in one turn is no target of the next card that returns one. Measured over the 97 decks with such a card (400 games of ten turns): it kept 65 cards of the turn from coming back again, in 48 of 38,800 games. */
    const backAt = new Map<DeckSlot, number>();
    /** THE TARGETS CHOSEN and not yet asked for: those of a trigger by its place on the stack (`Stack.depth` once it is off it), those of a spell by its card (`at` -1). */
    const aimed: { at: number; card: DeckSlot | null; cards: readonly DeckSlot[] }[] = [];
    /** The targets of the clause that is running; null for one that has none. */
    let aimNow: readonly DeckSlot[] | null = null;
    /** THE CARDS OF OUR GRAVEYARD THE STEP MAY TAKE, for the card `src`: not the spell itself, which is on the stack until it has resolved (CR 608.2n) and stands in our graveyard here, nor one that another spell or ability still to resolve is aimed at (two that trigger together are aimed at two cards), but where it takes all there are. */
    const yardFor = (step: ClauseStep, src: DeckSlot | null): DeckSlot[] => {
      const { of, other, ofKind } = step.back!, not = src !== null && (other === true || permAt(src) === null) ? src : null;
      const may = game.graveyard.filter((c) => c !== not && backAt.get(c) !== game.turn && (of === undefined || of.some((f) => fitsAsCard(f, c))) && ((step.target !== true && step.back!.n === "all") || !aimed.some((a) => a.cards.includes(c))));
      return ofKind === true ? bestOfKind(step, may) : may;
    };
    /** A spell that takes a card of the graveyard: of two such, each could bring back the other, one card for one. */
    const onlyBrings = (c: DeckSlot): boolean => yardCast.get(c)?.spell === true;
    const brings = (from: DeckSlot[]): DeckSlot[] => { const but = from.filter((c) => !onlyBrings(c)); return but.length > 0 ? but : from; };
    /** THE CREATURE TYPE CHOSEN AS THE CARDS ARE TAKEN (Grave Sifter, Aphetto Dredging; owner's rule: as a good player would): everything there is face up, so it is the type that gives most, and these are its cards, a changeling among those of every type.
     *  First a type with a card worth taking by the rule every such card is held by (`backWorth`), so that the card is not held for a type it would not choose; then the one with more cards, for each is a card, up to the number taken; then the one with more of them worth taking; then the greater mana values together; then the alphabet. */
    const bestOfKind = (step: ClauseStep, from: readonly DeckSlot[]): DeckSlot[] => {
      const by = new Map<string, DeckSlot[]>(), every: DeckSlot[] = [], most = step.back!.n === "all" ? Infinity : step.back!.n;
      for (const c of from) { const types = creatureTypesIn(factsInLibrary(c)); if (types === "all") every.push(c); else for (const t of types) by.set(t, [...(by.get(t) ?? []), c]); }
      let best = every, mark: readonly number[] = [-1];
      const good = new Set(from.filter((c) => backWorth([c])));
      for (const t of [...by.keys()].sort()) {
        const has = by.get(t)!, cards = from.filter((c) => has.includes(c) || every.includes(c)), fine = cards.filter((c) => good.has(c)).length;
        const now = [Math.min(1, fine), Math.min(most, cards.length), Math.min(most, fine), cards.reduce((n, c) => n + c.manaValue, 0)], at = now.findIndex((n, i) => n !== mark[i]);
        if (at >= 0 && now[at]! > (mark[at] ?? -1)) { best = cards; mark = now; }
      }
      return best;
    };
    /** Is one of them worth taking (`ChoicePolicy.worth`)? */
    const backWorth = (from: readonly DeckSlot[]): boolean => { const may = from.filter((c) => !onlyBrings(c)); return may.length > 0 && choices.worth(may, takeAsk()); };
    /** What it is for: a card put on top of the library is DRAWN INSTEAD OF ANOTHER, so of those only one that costs more than the average card there, a land as nothing. */
    const betterOf = (step: ClauseStep, from: readonly DeckSlot[]): readonly DeckSlot[] => { if (step.to !== "library" || from.length === 0) return from; const mean = game.library.reduce((n, c) => n + (onlyLand(c) ? 0 : c.manaValue), 0) / Math.max(1, game.library.length); return from.filter((c) => !onlyLand(c) && c.manaValue > mean); };
    /** WHICH OF THEM, the best first (`ChoicePolicy.taken`): as many as the step takes. One for the top of the library that we may leave out is only a card worth it (`betterOf`). */
    const chosenOf = (step: ClauseStep, from: readonly DeckSlot[]): DeckSlot[] => {
      const left = from.slice(), out: DeckSlot[] = [], n = step.back!.n === "all" ? left.length : Math.min(step.back!.n, left.length), choosy = step.to === "library" && (step.may === true || step.upTo === true);
      // Every one there is: nothing to choose, and an order only for the library.
      if (n === left.length && step.to !== "library") return left;
      const ask = takeAsk();
      while (out.length < n) {
        const better = betterOf(step, left), may = brings(better.length > 0 ? [...better] : left);
        if (choosy && (better.length === 0 || may.some(onlyBrings) || !choices.worth(may, ask))) break;
        const more = step.back!.first === undefined ? [] : may.filter((x) => step.back!.first!.some((f) => fitsAsCard(f, x))), of = more.length > 0 && choices.worth(more, ask) ? more : may;
        const c = of.length === 1 ? of[0]! : choices.taken(of, ask)!;
        left.splice(left.indexOf(c), 1); out.push(c);
      }
      return out;
    };
    /** THE TARGETS OF A CLAUSE THAT HAS SOME, chosen as its spell is cast or its ability goes on the stack (CR 601.2c, 602.2b, 603.3d); none where there are fewer than it asks for. */
    const aimOf = (d: ClauseDef, src: DeckSlot | null): readonly DeckSlot[] => {
      const { step } = yardOf(d)!, from = yardFor(step, src), cards = from.length < (step.back!.least ?? 1) ? NO_SLOTS : chosenOf(step, from);
      if (clauseTraceOn) opts.clauseTrace!({ life: game.life, lib: game.library.length, gy: game.graveyard.length, trial: t, turn: game.turn, kind: "aim", event: from.length, card: cards.map((c) => c.name).join(" | "), clause: d.id, hand: game.hand.length });
      return cards;
    };
    /** A spell is being cast: its targets, before any cost but its mana is paid. It has left the hand and is in no zone the check can see. */
    const aimSpell = (c: DeckSlot): void => { if (countCheck.on) castSeen.add(c); for (const d of spellDefs.get(c) ?? []) if (d.aims === true) aimed.push({ at: -1, card: c, cards: aimOf(d, c) }); };
    /** The targets kept for the trigger that left the place `at`, or for the spell `card`. */
    const aimKept = (at: number, card: DeckSlot | null): readonly DeckSlot[] | null => { const k = aimed.findIndex((a) => (card === null ? a.at === at : a.card === card)); return k < 0 ? null : aimed.splice(k, 1)[0]!.cards; };
    /** MAY A CARD THAT TAKES SOMETHING OF OUR GRAVEYARD AS IT IS CAST BE CAST NOW (owner's rule)? Not a spell with nothing to take, but one that may have no target (CR 115.6) and does more (`also`). Held while nothing there is worth taking and something else can be cast; else cast.
     *  One that fills the graveyard first is cast as any other. A spell that could only bring back a spell of its own kind is not cast for it, unless it does more: the one card would buy the other, and nothing else. */
    const backWorthCast = (c: DeckSlot): boolean => {
      const y = yardCast.get(c);
      if (y === undefined || y.fills) return true;
      const from = yardFor(y.step, c);
      if (y.spell && ((y.step.upTo !== true && from.length < (y.step.back!.least ?? 1)) || (!y.also && from.every(onlyBrings)))) return false;
      return backWorth(betterOf(y.step, from)) || !elseCast(c);
    };
    /** Could another card of the hand, or a commander, be cast now? One that waits for the graveyard too only where something there is worth taking. Set by the main phase's block; outside it nothing is cast. */
    let elseCast: (c: DeckSlot | null) => boolean = () => false;
    /** IS AN ABILITY THAT TAKES SOMETHING OF OUR GRAVEYARD WORTH ITS USE? For a card worth taking; for any card, where it asks for no more than mana, {T} or loyalty it adds; and one that adds loyalty and may have no target, always. To the top of the library only a card worth taking.
     *  One that is not for a card worth taking, or is for the top of the library, waits while anything else can be cast (`backWaits`): that is asked where a use is paid for (`canUse`), for `ready` is asked in the middle of a land play too, when the board cannot say what is payable. */
    const backReady = (a: Act, y: YardAsk): boolean => {
      const v = a.spec.def.activation!, adds = a.spec.counters?.loyalty === true && a.spec.counters.change > 0;
      if (y.fills) return game.library.length > 0;
      const from = yardFor(y.step, a.bf.card);
      if (adds && y.step.upTo === true) return true;
      if (from.length < (y.step.back!.least ?? 1)) return false;
      return backWorth(betterOf(y.step, from)) || (y.step.to === "hand" && !v.sacrificeSelf && v.extra === undefined && (a.spec.counters === undefined || adds));
    };
    const backWaits = (a: Act, y: YardAsk): boolean => !y.fills && !(y.step.upTo === true && a.spec.counters?.loyalty === true && a.spec.counters.change > 0) && (y.step.to === "library" || !backWorth(yardFor(y.step, a.bf.card))) && elseCast(null);
    /** E5b T2: THE EXECUTOR'S GAME (`clause-exec.ts`), built once per run. */
    const execEnv: ExecEnv<DeckSlot> = {
      draw: (): void => { const at = drawsNow; drawCards(1); ownDraws += drawsNow - at; },
      // E5b-F4 T7 (CR 305.2, 305.2a): one more land may be played this turn; `turn.ts` resets the allowance at the start of our next turn (the effect ends with this one, CR 611.2a, 514.2).
      extraLand: (n: number): void => { game.landsAllowed += n; extraLandAsked = true; },
      putFromHand: (step): void => { const tapped = step.state?.tapped === true && opts.landsUntapped !== true; putLand(tapped); },
      // E5b-F5 (CR 401.4): N cards of the hand go onto the library, each chosen as the cleanup's discard chooses (the card the hand can best spare, over the cards no cast of the plain step needs); the first chosen goes deepest, so the last chosen is the next card drawn.
      // CEILING: in the plain step the cards are chosen and claimed as the spell resolves but reach the library when the step ends (`plainLater`), so a draw by a later spell of the same step cannot take one back. With fewer spare cards than asked the step puts the spare ones only. A put that says "either" (Dream Cache) goes to the bottom: the cards the hand can best spare are not wanted again. Measured 2026-12-19 over the 277 decks (554 runs x 100 games, flag on): 707 library puts run (Brainstorm 527, Brainsurge 107, Riverwise Augur 41, Dream Cache 32; 1,414 cards), all in the main phase's draw casts: 0 in the plain step, so `plainLater` is unreached here; 0 found fewer cards than asked.
      putOnLibrary: (n: number, top: boolean): void => {
        for (let k = 0; k < n; k++) {
          let pool = game.hand.filter((c) => !outside(c) && (plainProtect === null || !plainProtect.has(c)) && (plainGone === null || !plainGone.has(c)));
          if (putKeeps !== null) { const keeps = putKeeps, spare = pool.filter((c) => !keeps(c)); if (spare.length > 0) pool = spare; }
          if (pool.length === 0) return;
          const out = pool[choices.discardIndex(pool)]!;
          if (clauseTraceOn) opts.clauseTrace!({ life: game.life, lib: game.library.length, gy: game.graveyard.length, trial: t, turn: game.turn, kind: "to-library", event: (top ? 1 : 0) + (plainGone !== null ? 2 : 0), card: out.name, hand: game.hand.length });
          const move = (): void => { stacked = true; if (top) game.library.unshift(out); else game.library.push(out); };
          if (plainGone !== null) { plainGone.add(out); if (countCheck.on) { castSeen.add(out); plainLater.push(() => { castSeen.delete(out); }); } plainLater.push(move); } else { game.hand.splice(game.hand.indexOf(out), 1); move(); }
        }
      },
      // The cards are chosen together, before any moves (CR 608.2c). No spell that puts them in the library is cast in the plain step (`slotFx`: a draw card).
      giveUp: (of): boolean => { const r = spareArtifact(of); if (r !== undefined) giveToken(r); return r !== undefined; },
      give: (most, each, to, whole): void => {
        for (const c of cardsGiven(most, each, whole)) {
          if (to === "graveyard") { discardCard(c, plainProtect !== null ? 1 : 0); continue; }
          if (clauseTraceOn) opts.clauseTrace!({ life: game.life, lib: game.library.length, gy: game.graveyard.length, trial: t, turn: game.turn, kind: "to-library", event: 0, card: c.name, hand: game.hand.length });
          game.hand.splice(game.hand.indexOf(c), 1); game.library.push(c); stacked = true;
        }
      },
      // ONE CARD OF THE KIND IN PLACE OF SEVERAL (Thirst for Knowledge; the owner's rule: play as a good player would): the one of least worth, unless it is worth more than the others together.
      discardUnless: (n, of): void => {
        const pool = game.hand.filter((c) => !outside(c) && plainProtect?.has(c) !== true && plainGone?.has(c) !== true), pick = lootPick ?? leastUseful, event = plainProtect !== null ? 1 : 0;
        const one = pool.filter((c) => of.some((f) => fitsAsCard(f, c))).sort((a, b) => worthInHand(a, pool) - worthInHand(b, pool))[0], out: DeckSlot[] = [];
        while (out.length < Math.min(n, pool.length)) out.push(pick(pool.filter((c) => !out.includes(c))));
        if (one !== undefined && worthInHand(one, pool) <= out.reduce((s, c) => s + worthInHand(c, pool), 0)) { discardCard(one, event); return; }
        for (const c of out) discardCard(c, event);
      },
      untap: (n): void => { dueUntap = 0; untapLands(n); },
      spent: () => spentNow,
      yard: yardCreatures,
      paid: () => paidNow,
      hand: handNow,
      oppHand: () => opponentHandSize(game.turn),
      board: boardNow,
      x: () => xNow,
      shuffle: reshuffle,
      // A spell is put into the graveyard before its clauses run here; in a library in random order no place is known, so one at random is as good as a shuffle (`runClause` asks for that beside it).
      shuffleIn: (card) => { const at = game.graveyard.lastIndexOf(card); if (at < 0) return; game.graveyard.splice(at, 1); game.library.splice(Math.floor(gameRand() * (game.library.length + 1)), 0, card); if (countCheck.on) castSeen.delete(card); },
      // Every card at once (CR 701.9a). Never in the plain step, whose spells are still to be cast from the hand: no clause that throws it away is run there (`castAfter`, `unrunnable`).
      discardHand: (): void => {
        if (plainGone !== null) throw new Error(`legacy: the hand is thrown away in the plain step of T${game.turn}`);
        for (const c of game.hand.filter((x) => !outside(x))) discardCard(c, 0);
      },
      discard: (): void => {
        const pool = game.hand.filter((c) => !outside(c) && (plainProtect === null || !plainProtect.has(c)) && (plainGone === null || !plainGone.has(c)));
        if (pool.length === 0) { if (clauseTraceOn) opts.clauseTrace!({ life: game.life, lib: game.library.length, gy: game.graveyard.length, trial: t, turn: game.turn, kind: "discard", event: plainProtect !== null ? 1 : 0, card: "", hand: game.hand.length }); return; }
        // Over the cards the hand can spare; an ability's own is the trade's.
        const out = (lootPick ?? leastUseful)(pool);
        if (countCheck.on && heldMode && heldInstants.has(out) && pool.some((c) => !heldInstants.has(c))) throw new Error(`legacy: ${out.name}, an answer held up, is discarded for a card at T${game.turn} with another to give`);
        discardCard(out, plainProtect !== null ? 1 : 0);
      },
      // E5b-F6 T9 (CR 701.9a, 701.9b): a discard at random. Same pool as the chosen discard (a card the plain step casts is never taken), but the card is drawn by the GAME stream, the stream of the shuffles and the mulligans; every other draw from it is made before the first turn, so none is moved.
      // CEILING: the pool is the hand without the cards the plain step may cast (`plainProtect`), so a random discard in the plain step never takes a card that step casts, which the rules would allow; and the cards in the pool are drawn from equally whatever they are. Measured 2026-12-19 over the 277 decks (554 runs x 100 games, flag on): 126 random discards run (Desperate Ravings 71, Gamble 55), all in the main phase's draw and tutor casts: 0 in the plain step (so the protected pool is unreached here), 0 found an empty hand.
      discardRandom: (): void => {
        const pool = game.hand.filter((c) => !outside(c) && (plainProtect === null || !plainProtect.has(c)) && (plainGone === null || !plainGone.has(c)));
        if (pool.length === 0) { if (clauseTraceOn) opts.clauseTrace!({ life: game.life, lib: game.library.length, gy: game.graveyard.length, trial: t, turn: game.turn, kind: "discard", event: (plainProtect !== null ? 1 : 0) + 4, card: "", hand: game.hand.length }); return; }
        const out = pool[Math.floor(gameRand() * pool.length)]!;
        discardCard(out, (plainProtect !== null ? 1 : 0) + 4);
      },
      search: (step) => {
        const sp = searchPools.get(step)!;
        // The tutor's choice for the hand, the land policy's for the battlefield: the code a tutor and a fetch spell already use.
        if (landFinds.has(step)) return landCycled(sp.names);
        return step.to === "hand" || step.to === "library" ? choices.tutored(sp.pool, productionNow) : policy.chooseFetched(sp.names, 0).bf;
      },
      // A SEARCH FOR UP TO N LANDS (CR 701.23a, 701.23b; E5b-F2): the land policy's choice of up to N, the cards it would send to the hand first and the battlefield card last (the same call, with `n - 1` for the hand, a split fetch spell makes). Nothing leaves the library until the put.
      searchN: (step, n) => {
        const { names, each } = searchPools.get(step)!, got = fetchedCards(policy, names, n, step.share === undefined ? undefined : landTypesOf, each);
        if (countCheck.on) {
          sought = got;
          // Two kinds, tried by every pair: two different cards, one for each, wherever the library holds such two; else one of either.
          const as = (x: DeckSlot, y: DeckSlot): boolean => x !== y && fitsAsCard(step.each![0]!, x) && fitsAsCard(step.each![1]!, y), lib = game.library;
          if (each !== undefined && (got.length === 2 ? !as(got[0]!, got[1]!) && !as(got[1]!, got[0]!) : lib.some((x) => lib.some((y) => as(x, y))) || (got.length === 0 && lib.some((x) => searchPools.get(step)!.pool.has(x))))) throw new Error(`legacy: a search for one of each of two kinds found ${got.map((c) => c.name).join(", ") || "nothing"} at T${game.turn}`);
        }
        return got;
      },
      put: (card, step) => {
        game.library.splice(game.library.indexOf(card), 1);
        if (step.to === "hand") { take(card); return; }
        // E5b-F5 T4a (CR 701.24b, CR 701.24g): the found card goes back on top, after the shuffle, so the next draw takes it.
        if (step.to === "library") { game.library.unshift(card); stacked = true; return; }
        const bf = landRules.make(card, step.state?.tapped === true && opts.landsUntapped !== true, true);
        enter(bf);
        if (!bf.tapped) addPool(1);
      },
      // The targets chosen before that are still there (CR 608.2b), or the step's own choice now. To the top of the library the first chosen goes on top.
      back: (step, src): void => {
        const cards = aimNow === null ? chosenOf(step, yardFor(step, src)) : aimNow.filter((c) => game.graveyard.includes(c)), top = step.to === "library";
        shownNow = cards[0] ?? null;
        for (const c of cards) {
          game.graveyard.splice(game.graveyard.indexOf(c), 1);
          leftYard = true;
          backAt.set(c, game.turn);
          // It is cast again as a new object (CR 400.7): what the turn and the plain step noted of the last time is gone.
          castSeen.delete(c); proxied.delete(c);
          sight?.({ trial: t, turn: game.turn, how: top ? "found-library" : "found-hand", card: c.name });
          // Discarded in the plain step it still stands in the hand's list, where the step left it (`plainGone`).
          if (!top) { if (plainGone !== null && plainGone.delete(c)) tookIt(c); else take(c); }
        }
        if (top && cards.length > 0) { game.library.unshift(...cards); stacked = true; }
        if (clauseTraceOn) opts.clauseTrace!({ life: game.life, lib: game.library.length, gy: game.graveyard.length, trial: t, turn: game.turn, kind: "back", event: top ? 2 : 1, card: cards.map((c) => c.name).join(" | "), clause: src?.name ?? "", hand: game.hand.length });
      },
      // The cards stay in the library until each is moved: the takes in printed order, then the rest, which are the top of it, all together.
      exile: (p, n): void => {
        const cards = game.library.splice(0, n);
        sought = cards;
        if (p.choose !== undefined && cards.length > 1) { const c = bestNow(cards) ?? choices.taken(cards, takeAsk())!; for (const x of cards) if (x !== c) spoil(x); lend(c, p); return; }
        for (const c of cards) lend(c, p);
      },
      look: (at, exile): void => {
        const lib = game.library, fits = (of: readonly SubjectFilter[], c: DeckSlot): boolean => of.some((f) => fitsAsCard(f, c));
        let k = at.n ?? 0;
        if (at.until !== undefined) { while (k < lib.length && !fits(at.until, lib[k]!)) k++; k++; }
        const left = lib.slice(0, k), top: DeckSlot[] = [], fetches: { p: Bf; tapped: boolean }[] = [];
        if (clauseTraceOn) opts.clauseTrace!({ life: game.life, lib: lib.length, gy: game.graveyard.length, trial: t, turn: game.turn, kind: "look", event: left.length, card: left.map((c) => c.name).join(" | "), hand: game.hand.length });
        const taken: string[] = [];
        let got = 0;
        // TWO PILES: the cards ranked as they would be taken one after another, and those of our pile into the hand.
        if (at.split !== undefined) {
          const rest = left.slice(), best: DeckSlot[] = at.split === "blind" ? rest.splice(0) : [], had = countCheck.on ? handNow() : 0;
          while (rest.length > 0) { const c = rest.length === 1 ? rest[0]! : choices.taken(rest, takeAsk())!; rest.splice(rest.indexOf(c), 1); best.push(c); }
          const ours = pileOf(at.split, best.length, at.n).map((i) => best[i]!);
          for (const c of ours) {
            if (clauseTraceOn) taken.push(`hand: ${c.name}`);
            left.splice(left.indexOf(c), 1); lib.splice(lib.indexOf(c), 1);
            sight?.({ trial: t, turn: game.turn, how: "found-hand", card: c.name }); take(c);
          }
          if (countCheck.on && (new Set(ours).size !== ours.length || handNow() !== had + ours.length || (best.length === at.n && ours.length !== tell([{ op: "put", look: at }]).takes))) throw new Error(`legacy: of ${best.length} cards in two piles ${ours.length} went into the hand at T${game.turn}`);
        }
        for (const x of at.takes) {
          if (x.orElse === true && got > 0) continue;
          if (x.pay !== undefined && !takePaid(x.pay, left)) continue;
          const may = x.of === undefined ? left.slice() : left.filter((c) => fits(x.of!, c)), n = x.n === "all" ? may.length : Math.min(x.n, may.length);
          // Several lands put down by one sentence come at the same time.
          if (n > 1 && x.to === "battlefield") together(true);
          for (got = 0; got < n; got++) {
            // With no more of them than it may take there is nothing to choose.
            const c = may.length === n - got ? may[0]! : x.to === "exile" ? bestNow(may) ?? spareOf(may) : x.to === "battlefield" ? landOf(may)! : choices.taken(may, takeAsk())!;
            if (clauseTraceOn) taken.push(`${x.to ?? "hand"}: ${c.name}`);
            may.splice(may.indexOf(c), 1); left.splice(left.indexOf(c), 1);
            if (x.to !== "library") lib.splice(lib.indexOf(c), 1);
            if (x.to === undefined) { sight?.({ trial: t, turn: game.turn, how: "found-hand", card: c.name }); take(c); }
            else if (x.to === "exile") lend(c, exile!);
            else if (x.to === "library") { sight?.({ trial: t, turn: game.turn, how: "found-library", card: c.name }); top.push(c); }
            else {
              const tapped = x.tapped === true && opts.landsUntapped !== true, fetch = policy.chooseActivation(c) !== null, p = landRules.make(c, tapped, !fetch);
              enter(p);
              if (fetch) fetches.push({ p, tapped }); else if (!p.tapped) addPool(1);
            }
          }
          if (n > 1 && x.to === "battlefield") together(false);
        }
        // The rest, where the words say. In a random order, or in any: the library was shuffled and which card was taken did not depend on where it lay, so the order they lie in is a random one as it is.
        // Back on top in the order they are wanted, chosen while they all still lie in the library (`handNow` counts every zone).
        // One we need not put into the graveyard stays where it is when we would take it (`ChoicePolicy.worth`).
        const stays = at.may === true && left.length > 0 && choices.worth(left, takeAsk());
        if (stays) keptTop = left[0]!;
        if (at.rest === "top" || stays) while (left.length > 0) { const c = left.length === 1 ? left[0]! : choices.taken(left, takeAsk())!; left.splice(left.indexOf(c), 1); top.push(c); }
        lib.splice(0, left.length + top.length);
        if (at.rest === "graveyard") game.graveyard.push(...left); else if (at.rest === "exile") for (const c of left) spoil(c); else lib.push(...left);
        lib.unshift(...top);
        if (top.length > 0 || (at.rest === "bottom" && left.length > 0)) stacked = true;
        if (clauseTraceOn) opts.clauseTrace!({ life: game.life, lib: lib.length, gy: game.graveyard.length, trial: t, turn: game.turn, kind: "look", event: -1, card: taken.join(" | "), hand: game.hand.length });
        // A FETCHLAND goes for its land once the look is done, as one that is played does. CEILING: with no priority between, so what its coming sets off waits until the land is found; and one put down tapped, which could not be used before our next turn, goes at once and its land comes tapped. Measured 2026-12-31 over the 277 decks, 400 games in both plays: 354 fetchlands of 29,182 cards taken.
        for (const { p, tapped } of fetches) {
          const act = policy.chooseActivation(p.card!)!;
          landRules.sacrifice!(p);
          const found = activateFetch(game, p, p.tapped || tapped ? { ...act, effect: { ...act.effect, tapped: true, untapsAt: undefined } } : act, landRules, policy, true);
          if (found !== null && !found.tapped) addPool(1);
        }
      },
      together,
      emit: (kind): void => { emit(kind, null); },
      reveal: (): void => { shownNow = game.library[0] ?? null; },
      holds: stepHolds,
      sacrifice: (step, n, src): void => {
        if (step.object === "self") {
          const me = src === null ? undefined : game.battlefield.find((q) => q.card === src);
          if (me !== undefined) { leaving(me); leave(me, true); }
          return;
        }
        const f = step.object as SubjectFilter;
        // CR 701.21a: a permanent we control, one at a time, each chosen on the board the one before left. CR 609.3: with none that matches, nothing happens.
        together(true);
        for (let k = 0; k < n; k++) {
          // A token goes before any card.
          const token = game.tokens.length === 0 ? undefined : spareToken(f);
          if (token !== undefined) { leaving(null); giveToken(token); continue; }
          // What it is now: a god whose devotion is not met is no creature to give up (#2134).
          const cands = game.battlefield.filter((q) => q.card !== null && fitsNow(f, q.card, src));
          if (cands.length === 0) break;
          const p = cands.length === 1 ? cands[0]! : chooseSacrifice(cands);
          leaving(p); leave(p, true);
        }
        together(false);
      },
      // CEILING: a counter changes nothing else yet: no +1/+1 counter moves a power or a toughness (combat comes with O2, E7c reads toughness for the SBA) beyond what an ability costs (`payCounters`). Measured 2026-12-18 over the 277 decks (554 runs x 100 games, flag on): 5 cards run an add-counter clause (Archangel of Thune, Victory's Envoy, Ajani's Pridemate, Lorescale Coatl, Bloodthirsty Aerialist), 267 counters put.
      addCounter: (step, n, src): void => {
        const f = step.object as SubjectFilter | "self";
        const to = f === "self" ? game.battlefield.filter((q) => q.card === src && src !== null) : game.battlefield.filter((q) => q.card !== null && fitsNow(f, q.card, src));
        counterPut = step.counter!;
        // The tokens of the class, each of them; taken before the first event, as the cards are.
        const rows = f === "self" ? [] : game.tokens.filter((r) => fits(f, tokenSlots.get(r.kind)!));
        for (const q of to) { const cs = (q.counters ??= {}); cs[step.counter!] = (cs[step.counter!] ?? 0) + n; emit(EV_COUNTER_ADDED, q.card); }
        for (const r of rows) countRow(r, step.counter!, n);
      },
      // E5b-F6 T8 (CR 701.34a): proliferate. The permanents of ours that carry counters, none of them a kind that hurts the holder, each get one more of every kind they have. The set is taken before any counter is added, so an event cannot change what is chosen.
      proliferate: (): void => {
        const chosen: Bf[] = [];
        for (const q of game.battlefield) {
          const cs = q.counters;
          if (cs === undefined || q.card === null) continue;
          let any = false, hurt = false;
          for (const k in cs) if (cs[k]! > 0) { any = true; if (!PROLIFERATE_KINDS.has(k)) hurt = true; }
          if (any && !hurt) chosen.push(q);
          else if (any && clauseTraceOn) opts.clauseTrace!({ life: game.life, lib: game.library.length, gy: game.graveyard.length, trial: t, turn: game.turn, kind: "proliferate", event: 2, card: q.card.name, clause: Object.keys(cs).join("|"), hand: game.hand.length });
        }
        const rows = game.tokens.filter((r) => { const has = Object.keys(r.counters ?? {}).filter((k) => r.counters![k]! > 0); return has.length > 0 && has.every((k) => PROLIFERATE_KINDS.has(k)); });
        counterPut = null;
        for (const q of chosen) { const cs = q.counters!; for (const k in cs) if (cs[k]! > 0) cs[k]!++; if (clauseTraceOn) opts.clauseTrace!({ life: game.life, lib: game.library.length, gy: game.graveyard.length, trial: t, turn: game.turn, kind: "proliferate", event: 0, card: q.card!.name, clause: Object.keys(cs).join("|"), hand: game.hand.length }); emit(EV_COUNTER_ADDED, q.card); }
        for (const r of rows) for (const k in r.counters) if (r.counters[k]! > 0) countRow(r, k, 1, false);
        for (const r of rows) for (let k = r.n; k > 0; k--) emit(EV_COUNTER_ADDED, tokenSlots.get(r.kind)!);
        if (chosen.length + rows.length === 0 && clauseTraceOn) opts.clauseTrace!({ life: game.life, lib: game.library.length, gy: game.graveyard.length, trial: t, turn: game.turn, kind: "proliferate", event: 1, card: "", hand: game.hand.length });
      },
      create: makeTokens,
      life: (delta, src): void => {
        if (delta === 0) return;
        if (delta > 0) game.life += delta; else loseLife(game, stk, -delta);
        lifeMoved = delta;
        if (delta > 0) { gainsNow++; gainedNow += delta; } else lostNow -= delta;
        emit(delta > 0 ? EV_GAIN_LIFE : EV_LOSE_LIFE, src);
      },
      // CEILING: a mill emits no event: E5b's trigger list (`E5B_TRIGGER_VERBS`) has no verb that listens to one, so nothing could hear it; the cards go to the graveyard one by one (CR 701.17a), and a library of fewer than `n` mills what is there (CR 609.3). Measured 2026-12-18 over the 277 decks: 2 cards run a mill clause (Stitcher's Supplier, Mire Triton); 0 hold a clause that listens to a mill.
      mill: (n): void => { for (let k = 0; k < n && game.library.length > 0; k++) game.graveyard.push(game.library.shift()!); },
      step: (d, st): void => { if (clauseTraceOn) opts.clauseTrace!({ life: game.life, lib: game.library.length, gy: game.graveyard.length, trial: t, turn: game.turn, kind: "step", event: 0, card: st.op, clause: d.id, hand: game.hand.length }); },
    };
    if (sight !== undefined) { const put = execEnv.put; execEnv.put = (card, step) => { if (step.to !== "battlefield") sight({ trial: t, turn: game.turn, how: step.to === "hand" ? "found-hand" : "found-library", card: card.name }); put(card, step); }; }
    /** `countCheck`: what the later steps of this turn are told to draw, as the main phase ends (-1: nothing was asked), and what they have drawn since. A clause with a condition is left out: the board may answer it otherwise by then (`laterDraws`). */
    let lateTold = -1, lateDrew = 0;
    /** ... the cards the search of the clause that is resolving chose, or those it exiled for us to play, and how many of an X spell's have left the library by its end. */
    let sought: readonly DeckSlot[] = [], xFound = 0, /** ... and how many of X there were to move as it resolved, and the tokens it made. */ xMoves = 0, xMade = 0;
    /** `countCheck`: the cards the clause that is resolving has drawn, and those an X spell has drawn for its X. */
    let ownDraws = 0, xDrew = 0;
    const toldLater = (d: ClauseDef): boolean => d.kind === "triggered" && d.moves !== true && d.pay === undefined && d.asks?.if === undefined && d.listen.some((v) => v === "end-step" || v === "begin-combat" || v === "second-main");
    /** THE MODES A "CHOOSE ONE OR MORE" TAKES NOW (`ClauseDef.fewer`; owner ruling 2026-12-26): the most wanted of them whose life together leaves `LIFE_FLOOR` and whose cards the library holds, else the cheapest alone, which is not refused for life: one must be chosen.
     *  Asked as the ability resolves, not as it goes on the stack (CR 700.2b): two of them that trigger together are then weighed one after the other, as a player who counts both would. */
    /** HAS A CARD AT HAND A USE FOR THE CREATURE `d` MAKES (owner ruling 2026-12-27): one in the hand or on the battlefield, or a commander in the command zone that this turn's mana casts (`castFromZone`)? Not while the tokens out serve it (`moreUsed`; a Treasure is mana, and none of them).
     *  CEILING: each card is asked alone and of our tokens only, so of two spells that each give a creature up the second finds the first's token enough, and a creature CARD that would serve as well is not looked at. Nor is it asked whether a card in the hand can be cast soon, or ever. */
    const creatureUsed = (d: ClauseDef): boolean => {
      const kinds = creaturesOf(d);
      usesOut = undefined;
      const by = (c: DeckSlot, side: "hand" | "out"): boolean => kinds.some((k) => usesMore(side, k, c));
      return game.battlefield.some((p) => p.card !== null && by(p.card, "out")) || game.hand.some((c) => by(c, "hand")) || liveCommanders().some((c) => !game.hand.includes(c) && by(c, "hand") && castFromZone(c));
    };
    const modesNow = (of: ClauseDef): ClauseDef => { const d = of.creature === undefined || creatureUsed(of) ? of : of.creature.without; if (d.fewer === undefined) return d; const fits = (x: ClauseDef): boolean => { const at = tellNow(x); return game.life - at.loses >= LIFE_FLOOR && at.draws <= game.library.length; }; return fits(d) ? d : d.fewer.find(fits) ?? d.fewer.at(-1)!; };
    /** A CLAUSE RUNS (`runClause`). */
    const runDef = (d: ClauseDef, src: DeckSlot | null, aim: readonly DeckSlot[] | null = null): void => {
      if (d.aims === true) {
        if (aim === null) throw new Error(`legacy: ${d.id} resolves at T${game.turn} and chose no target`);
        // CR 608.2b: with no target left that is still there it does nothing, and with none chosen where one was asked for it was never on the stack (CR 603.3d). One that may have none does the rest of what it says (CR 115.6).
        if (aim.length === 0 ? yardOf(d)!.step.upTo !== true : !aim.some((c) => game.graveyard.includes(c))) return;
      }
      const was = asker, wasAim = aimNow, wasNo = noToken, untaps = d.kind === "spell" ? d.steps.find((x) => x.op === "untap")?.amount : undefined;
      asker = src; aimNow = aim; noToken = mainOver && mainOnly.has(d);
      if (untaps !== undefined && "fixed" in untaps) dueUntap = untaps.fixed;
      runAsked(d, src);
      asker = was; aimNow = wasAim; noToken = wasNo;
    };
    const runAsked = (d: ClauseDef, src: DeckSlot | null): void => {
      if (!countCheck.on) { runClause(d, execEnv, src); return; }
      // Nothing puts a creature on the battlefield without a cast yet, so an X nobody paid is a cast that went around `castX`.
      if (d.x !== undefined && xNow === 0) throw new Error(`legacy: ${d.id} runs at T${game.turn} and no X was paid`);
      const told = tellNow(d), had = game.library.length, outer = ownDraws, before = sought;
      // Its own draws: a land it puts from the hand may be a fetchland, whose triggers resolve before it is done (`settlePut`).
      ownDraws = 0; sought = [];
      const numbered = tokenN, refused = tokenCheck.declined;
      // The most it can move: a draw set off by its own cast may have taken a card since it was asked (`enoughOf`, `xFor`).
      const most = told.finds > 0 ? landsLeft(d) : had;
      runClause(d, execEnv, src);
      const drew = ownDraws, made = tokenN - numbered, found = sought.reduce((n, c) => n + (game.library.includes(c) ? 0 : 1), 0);
      ownDraws = outer; sought = before;
      if (d.x !== undefined) { xFound = found; xMade = made; xMoves = d.steps.some((x) => x.op === "create" && x.amount !== undefined && "x" in x.amount) ? (tokenCheck.declined > refused ? made : xNow) : Math.min(xNow, most); }
      if (d.x !== undefined) xDrew = drew - tell(d.steps, { ...factsNow(0), x: 0 }).draws;
      if (told.draws <= had && (told.unsure === true ? drew > told.draws : drew !== told.draws)) throw new Error(`legacy: ${d.id} was told to draw ${told.draws} at T${game.turn} and drew ${drew}`);
      if (d.least === true && d.kind === "spell" && drew + found < Math.min(leastOf(d, Math.min(coloursOfDeck, spentTotal), src?.isLand === true), most)) throw new Error(`legacy: ${d.id} is cast at T${game.turn} for ${drew + found} card(s)`);
      countCheck.clauses++;
      if (d.counted === true) { countCheck.counted++; if (told.draws <= had && told.unsure !== true && handNow() !== told.hand) throw new Error(`legacy: ${d.id} was told to leave ${told.hand} cards in the hand at T${game.turn} and left ${handNow()}`); }
      if (toldLater(d)) lateDrew += drew;
    };
    /** THE SPELLS WITH REBOUND: those being cast from the hand, and those that wait in exile for our next upkeep. */
    const boundNow = new Set<DeckSlot>();
    let bound: DeckSlot[] = [];
    const binds = (c: DeckSlot): void => { boundNow.delete(c); game.exile.push(c); bound.push(c); };
    /** CAST AGAIN OUT OF EXILE, for nothing, at the beginning of our upkeep (CR 702.88a): a cast like any other, so what listens to one hears it, and this time it goes to the graveyard. Done where the library and the life allow it (`enoughOf`) and it does something for us (`boundIdle`); else it stays in exile.
     *  The mana a trigger adds for it is lost with the step (CR 500.5), but the spell counts as one of the turn's. */
    const castBound = (c: DeckSlot): void => {
      if (!spellDefs.get(c)!.every((d) => enoughOf(d, c, 0)) || boundIdle(c)) return;
      game.exile.splice(game.exile.indexOf(c), 1);
      putOnStack(stk, OBJ_SPELL, FX_NONE, c);
      heardCast(c);
      if (castTrigs.length > 0) { for (const e of castTrigs) if (e.nTurn !== game.turn) { e.nTurn = game.turn; e.n = 0; } fire(castTrigs, kindsOfSlot(c), castsBefore, []); }
      castsBefore++;
      if ((stk.pendN | stk.sbaDirty) !== 0) priority(stk, stackHooks);
      resolveTop(stk, c);
      game.graveyard.push(c);
      runSpell(c);
      if ((stk.pendN | stk.sbaDirty) !== 0) priority(stk, stackHooks);
    };
    /** WITH NO CARD IN THE HAND a spell that throws away as many as it draws gives us nothing: what it draws is what goes, and it may cost life (Transpose). Then it is cast only where a permanent of ours hears the cast, or any discard, and gives a card, a land or a token for it.
     *  CEILING: a trigger with a condition of its own ("your second spell each turn", "if you ...") is not counted on, nor one that asks what was discarded, for nobody knows the card yet; such a cast is left out, never made for nothing. */
    const boundIdle = (c: DeckSlot): boolean => {
      if (handNow() > 0 || !spellDefs.get(c)!.every((d) => { const t = tellNow(d, 0, c); return t.draws <= t.discards && payoffOf(d) <= tell(d.steps).draws; })) return false;
      return !game.battlefield.some((p) => p.card !== null && (trigDefs.get(p.card) ?? []).some((d) => d.pay === undefined && d.asks === undefined && payoffOf(d) > 0 && ((d.listen.includes("cast") && hears({ def: d, card: p.card!, heard: heardBy?.get(d) } as Sub<DeckSlot>, EV_CAST, c)) || (d.listen.includes("discard") && !d.self && d.filter === undefined))));
    };
    /** The spells cast this turn before the main phase. */
    let castsBefore = 0;
    /** What hears that a spell is cast. */
    const heardCast = (c: DeckSlot): void => {
      if (asksOn) castNow.push(c);
      if (slow.size > 0) for (const [x, n] of castSince) castSince.set(x, n + 1);
      emit(EV_CAST, c);
      if (castOwn.size > 0) for (const def of castOwn.get(c) ?? []) fireHook({ def, card: c }, EV_CAST, c);
    };
    /** A SPELL'S OWN CLAUSES run as it resolves, in printed order (CR 608.2c); what they trigger waits for the priority after (CR 603.3). */
    const runSpell = (c: DeckSlot): void => {
      const l = spellDefs.get(c);
      if (l === undefined) return;
      // "Exile Finale of Revelation": it is in the graveyard by now, where nothing may find it.
      if (exilesItself.has(c)) { const at = game.graveyard.lastIndexOf(c); if (at >= 0) game.exile.push(...game.graveyard.splice(at, 1)); }
      // Rebound: exiled as it resolves. A spell of the plain step is still among the cards of the hand, and goes as the step ends.
      if (boundNow.has(c)) { const at = game.graveyard.lastIndexOf(c); if (at >= 0) { game.graveyard.splice(at, 1); binds(c); } }
      for (let i = 0; i < l.length; i++) if (l[i]!.both !== true || bossOut()) runDef(l[i]!, c, l[i]!.aims === true ? aimKept(-1, c) : null);
      // The extra land is played once the spell's own clauses have run (a land it draws can be the one), by the same chooser as the opening drop (CR 305.1: a land may be played in a main phase when the stack is empty, which the resolved spell has left).
      // CEILING: in the plain step the extra land is played when the step ends, not as the spell resolves, so a later spell of the same step cannot tap it. Measured 2026-12-19 over the 277 decks (554 runs x 100 games, flag on): 0 extra land plays are asked in the plain step (all 805 are in the main phase's draw and accelerant casts: Explore 641, Urban Evolution 164).
      if (extraLandAsked) { extraLandAsked = false; if (plainGone !== null) plainLater.push(dropExtra); else dropExtra(); }
    };
    /** WHAT RESOLVES OFF THE STACK AND WHAT IS CHECKED BEFORE IT (`stack.ts`), built once per run.
     *  EVERY PRIORITY OF THE TURN IS WRITTEN WITH ITS GUARD AT THE CALL SITE (`(stk.pendN | stk.sbaDirty) !== 0`, the test `priority` makes itself): nothing waits at almost every priority, so the call is skipped. (Written when the game's closures were made anew each game; they are made once per run since #2036, and whether the guard still pays was not measured again.) */
    /** `tokenCheck`: the tokens out of the kind a clause asks for none of, which it makes; -1 for any other clause. */
    const noneOut = (d: ClauseDef): number => { const on = d.asks?.if; if (on?.kind !== "control" || on.none !== true || !d.steps.some((x) => x.op === "create")) return -1; const which = asked.get(d)!.cond!; return game.tokens.reduce((n, r) => n + (which.has(tokenSlots.get(r.kind)!) ? r.n : 0), 0); };
    const stackHooks: StackHooks = {
      trigger(fx: number, src: unknown): void {
        // A LANDFALL TRIGGER (CR 603.2, 603.6a) for one land that entered. Its mana is no pool mana today: the ledger prices it from the lands that entered since the permanent did (`enteredSince`), so this counts the resolution and `boardCheck` holds the ledger to it.
        if (fx === FX_LANDFALL) lfResolved++;
        else if (fx === FX_CAST_MANA) castMana(src as CastTrigDef);
        else if (fx === FX_CLAUSE || fx === FX_CLAUSE_PAID) {
          const sub = src as Sub<DeckSlot>, aim = sub.def.aims === true ? aimKept(stk.depth, null) : null;
          // CR 603.4: the condition is asked again, and an ability whose condition is false now does nothing. "Do this only once each turn" is spent as it is done: a payment refused spends nothing, and one done since this triggered leaves nothing to do.
          const asks = asksOn ? sub.def.asks : undefined;
          if (asks === undefined || ((asks.if === undefined || condHolds(sub.def, sub.card, sub.about)) && (asks.doOnce !== true || sub.done !== turnNo))) {
            if (fx === FX_CLAUSE || payFor(sub)) { if (asks?.doOnce === true) sub.done = turnNo; const was = tokenCheck.on ? noneOut(sub.def) : -1, no = tokenCheck.declined; const had = drawsNow; runDef(modesNow(sub.def), sub.card, aim); if (sub.gained !== undefined) { if (extraCheck.on && (paidNow < 1 || paidNow > sub.gained || drawsNow - had !== paidNow)) throw new Error(`legacy: ${sub.def.id} at T${game.turn}: ${sub.gained} life was gained, ${paidNow} paid and ${drawsNow - had} card(s) drawn`); paidNow = 0; } if (was === 0 && tokenCheck.declined === no) { const now = noneOut(sub.def), want = sub.def.steps.reduce((n, x) => n + (x.op === "create" && x.amount !== undefined && "fixed" in x.amount ? x.amount.fixed : 0), 0); if (now !== want) throw new Error(`legacy: ${sub.def.id} found none at T${game.turn} and leaves ${now} of them, not ${want}`); } }
          }
          if (clauseTraceOn) opts.clauseTrace!({ life: game.life, lib: game.library.length, gy: game.graveyard.length, trial: t, turn: game.turn, kind: "resolve-end", event: 0, card: sub.card.name, clause: sub.def.id, hand: game.hand.length });
        }
        else throw new Error(`legacy: a trigger resolved (effect ${fx}) that nothing queues`);
      },
      sba(bits: number): void {
        sbaStats.checks++;
        // CR 704.5b: a player who tried to draw from an empty library loses at the next check; here the game goes on and the game is counted (ending it moves the results).
        if ((bits & SBA_LIBRARY) !== 0 && !libraryLost) { libraryLost = true; sbaStats.emptyLibraryGames++; }
        // CR 704.5a: life 0 or less. Nothing in a product game takes it down (`sba.ts`); a mandatory loss that did is counted, once a game.
        if ((bits & SBA_LIFE) !== 0 && game.life <= 0 && !lifeLost) { lifeLost = true; sbaStats.mandatoryLossGames++; }
        // CR 704.5f: no kill path is built, and no def asks (`DeckDefs.sbaMask` is 0): a deck that gets here has a permanent a check would act on, which E7c must build the removal from the views for.
        // A creature token asks for itself (`makeTokens`).
        if ((bits & SBA_BOARD) !== 0) { if (!sbaOn) tokensDie(); else throw new Error("legacy: a state-based action asked about a permanent, and no kill path is built (E5a)"); }
      },
      aim(floor: number): void {
        for (let d = stk.depth - 1; d >= floor; d--) { const sub = stk.src[d] as Sub<DeckSlot>; if ((stk.fx[d] === FX_CLAUSE || stk.fx[d] === FX_CLAUSE_PAID) && sub.def.aims === true) aimed.push({ at: d, card: null, cards: aimOf(sub.def, sub.card) }); }
      },
    };
    let libraryLost = false;
    let lifeLost = false;
    let drewLand = false;
    // UPKEEP (CR 503): it runs BEFORE the draw step, as the rules have it.
    // UNTAP (CR 502.3): the active player untaps all their permanents at once. Nothing reads `tapped` yet (legacy prices its mana from the ledger), so this moves no result.
    hooks.handlers[Step.Untap] = (): void => { mainOver = false; if (asksOn) newTurn(); for (const p of game.battlefield) p.tapped = false; };
    // A trigger of the upkeep is queued as the step begins (CR 503.1a, 603.2) and goes on the stack before the active player gets priority (CR 603.3).
    hooks.handlers[Step.Upkeep] = (): void => {
      emit(EV_UPKEEP, null);
      if ((stk.pendN | stk.sbaDirty) !== 0) priority(stk, stackHooks);
      castsBefore = 0;
      if (bound.length > 0) for (const c of bound.splice(0)) castBound(c);
    };
    // DRAW STEP (CR 504.1): one card per turn, INCLUDING turn 1. On the play there is no turn-1 draw; modelling the draw is the flattering direction by one card and is stated rather than hidden.
    hooks.handlers[Step.Draw] = (): void => {
      // "Skip your draw step" (CR 614.10): nothing of it happens, its triggers included.
      if (skippers.size > 0 && game.battlefield.some((p) => p.card !== null && skippers.has(p.card))) { drewLand = false; return; }
      // `observe.drewLand` is the card THIS draw takes (owner 2026-12-10: the G-move unit after E3's risk (g)). `drawCards(1)` always takes at least one card (the carry is never negative), and the first one it takes is the top now.
      // Before this unit it was read at the top of upkeep, so on a deck with an upkeep draw it named the card the upkeep share took instead.
      drewLand = game.library[0]?.isLand === true;
      // "At the beginning of your draw step" triggers as the step begins (CR 603.2b) and goes on the stack once the turn's card is drawn (CR 504.1, 504.2).
      if (drawStepOn) emit(EV_DRAW_STEP, null);
      drawCards(1);
      // The player receives priority in the draw step (CR 504.2), where a draw from an empty library is checked (CR 704.3).
      if ((stk.pendN | stk.sbaDirty) !== 0) priority(stk, stackHooks);
    };
    // COMBAT ON OUR TURN (CR 507) AND THE SECOND MAIN PHASE (CR 505.1a), for a deck with a trigger there. Nobody attacks and nothing is cast after the first main phase.
    // CEILING: a card drawn at combat or in the second main phase is cast next turn, and a land put into the hand there is played next turn. Measured 2026-12-24 over the 62 decks that hold such a clause (24,800 games of 10 turns): 1,857 cards drawn at combat, 702 of them lands, none at the second main phase.
    const stepOf = (kind: number) => (): void => {
      const off = e2.offPhase;
      emit(kind, null);
      if ((stk.pendN | stk.sbaDirty) !== 0) priority(stk, stackHooks);
      if (game.turn === turns) e2.offPhase = off;
    };
    if (combatOn) hooks.handlers[Step.BeginCombat] = stepOf(EV_BEGIN_COMBAT);
    if (secondMainOn) hooks.handlers[Step.Main2] = stepOf(EV_SECOND_MAIN);
    // END STEP (CR 513): an end-step trigger lands before the cleanup discard (CR 514.1). It was the top of the NEXT turn before E3 (so the last turn's never ran): every counter of the turn reads
    // the carry in the main handler, which has finished by now, so the read moments are unchanged.
    hooks.handlers[Step.End] = (): void => {
      const turn = game.turn;
      // The E2 trace's `offPhase` is read at the end of the trial (`flushE2`): a card the LAST end step draws was never seen by the old loop, so the flag is put back (risk (e)).
      const off = e2.offPhase;
      emit(EV_END_STEP, null);
      if ((stk.pendN | stk.sbaDirty) !== 0) priority(stk, stackHooks);
      if (turn === turns) e2.offPhase = off;
    };
    // CLEANUP (CR 514.1; owner 2026-11-29, CR 402.2): cut to seven in the mulligan's bottoming order, but for a payoff soon cast (`cutIndex`). A commander in `hand` for its mana is in the command zone, not the hand.
    const cutToSeven = (real: DeckSlot[]): void => {
      together(true);
      while (real.length > 7) { const out = real.splice(cutIndex(real), 1)[0]!; game.hand.splice(game.hand.indexOf(out), 1); game.graveyard.push(out); if (out.isLand) landsDiscarded++; emit(EV_DISCARD, out); }
      together(false);
    };
    hooks.handlers[Step.Cleanup] = (): void => {
      if (lent.size !== 0) lapse(false);
      if (lateTold >= 0) { if (lateDrew !== lateTold) throw new Error(`legacy: the later steps of T${game.turn} were told to draw ${lateTold} as the main phase ended and drew ${lateDrew}`); lateTold = -1; countCheck.turns++; }
      let real = game.hand.filter((c) => !outside(c));
      cutToSeven(real);
      // CEILING: the 514.3a loop discards in the cleanup's own order (`cutIndex`) and ends when the hand is at seven with nothing waiting, which a discard-then-draw trigger reaches only when the library is empty. Measured 2026-12-18: 0 cards of the 277 decks hold a discard-listening clause that draws.
      // CEILING: `heldManaUp`'s `hmPredicted` hook (below) throws if a cleanup trigger changes the hand it counted; a test hook only, and no card of the 277 decks has such a trigger (0 measured 2026-12-18).
      // CR 514.3a: a trigger the discard set off (and any state-based action) puts the active player in priority, and when the stack is empty another cleanup step follows.
      while ((stk.pendN | stk.sbaDirty) !== 0) {
        priority(stk, stackHooks);
        real = game.hand.filter((c) => !outside(c));
        cutToSeven(real);
      }
      // TEST HOOK: the hand `heldManaUp` counted at the end of the turn is the hand this cleanup has just made.
      if (hmPredicted) {
        const now = game.hand.filter((c) => !outside(c));
        if (now.length !== hmPredicted.length || now.some((c, i) => c !== hmPredicted![i])) throw new Error(`goldfish: heldManaUp counted ${hmPredicted.map((c) => c.name).join(", ")} but the cleanup left ${now.map((c) => c.name).join(", ")}`);
        hmPredicted = null;
        heldUpCheck.cleanups++;
      }
    };
    // NEVER CASTABLE, tallied at the end of the LAST turn's main phase (E3 risk (e)): that is where the old loop left the trial, before the last end step (which now runs and draws, and would add names to `heldIdx`) had a chance to.
    const tallyNever = (): void => {
      // NEVER CASTABLE: each priced name (once) that this game saw by the last priced turn, and whether `byCardCastable`'s cell was a hit for it on any turn from the one it was seen. A forced run reads only the forced card (the other cells are not computed).
      let never = 0;
      // The held counting slots, ascending (`heldIdx`): the slots the whole list's test kept, in its order.
      for (const i of heldIdx) {
        const s = priced[i]!;
        if ((opts.forceName !== undefined && s.name !== opts.forceName) || s.cost === null) continue;
        if (ncSeen[i]!++ === 0) ncOrder.push(i);
        if (everPaid[i] === 0) { ncNever[i]!++; never++; }
      }
      ncPerDeck[never] = (ncPerDeck[never] ?? 0) + 1;
      if (opts.neverCastable === "perGame") ncGames.push(never);
    };
    // PRECOMBAT MAIN (CR 505): the turn's decisions, casts and counters.
    // THE TURN'S SCOPE, MADE ONCE PER RUN (#2036): the block holds every closure the main phase calls and, as `let`s, the turn's state they share; `mainPhase` (at the block's end) is the phase itself: it sets that state anew at the point each piece was declared before, and runs the statements in the order they always ran.
    // A turn's collections are made new each turn (`ledgerSteps = []`), as they were. A closure made inside a statement or inside another closure is still made per call (`payableAtOpen`'s ritual reach); `untappedSources`', `payableAtOpen`'s and the burst's helpers are the block's own since E5b T8.
    let mainPhase: () => void;
    {
      let turn: number;
      const landSink = (kind: ActionEventKind, card: DeckSlot): void => { emit(kind, card); };
      /** A LAND IN EXILE WHOSE WINDOW ENDS IS PLAYED BEFORE ONE OF THE HAND, the one that ends first, where the colours allow: the land the policy would play instead (`at`) gives no colour asked for that neither the board nor the exiled one makes. Not one that would make no mana yet (Temple of the False God). */
      const landFirst = (at: number): number => {
        const chosen = game.hand[at]!, first = Math.min(...game.hand.filter((c) => c.isLand).map((c) => lent.get(c) ?? Infinity));
        if (first === Infinity || lent.get(chosen) === first) return at;
        const i = policy.chooseLand((c) => lent.get(c) === first), c = game.hand[i]!, needs = manaOf(c).output.needsLands;
        if (needs !== undefined && lands.length + 1 < needs) return at;
        const have = lands.reduce((m, l) => m | policyEnv.nowColors(l), policyEnv.nowColors(manaOf(c))), gives = policyEnv.nowColors(manaOf(chosen));
        return needPips(chosen).some((p) => (p & gives) !== 0 && (p & have) === 0) ? at : i;
      };
      /** A LAND THAT IS A SPELL ON ITS FRONT (Valakut Awakening) STAYS while another land of the hand is as good to play: no later to tap, and with every colour asked for that the board does not make and the other would. */
      const plainFirst = (at: number): number => {
        const chosen = game.hand[at]!, i = policy.chooseLand((c) => onlyLand(c) && !lent.has(c)), c = game.hand[i], needs = c === undefined ? undefined : manaOf(c).output.needsLands;
        if (c === undefined || (needs !== undefined && lands.length + 1 < needs)) return at;
        const late = (x: DeckSlot): boolean => entersTappedBy(deckDefs.of.get(x)!, landsBoard());
        if (late(c) && !late(chosen)) return at;
        const have = lands.reduce((m, l) => m | policyEnv.nowColors(l), policyEnv.nowColors(manaOf(c))), gives = policyEnv.nowColors(manaOf(chosen));
        return needPips(chosen).some((p) => (p & gives) !== 0 && (p & have) === 0) ? at : i;
      };
      const dropLand = (): boolean => {
        let idx = policy.chooseLand();
        if (idx < 0) return false;
        if (lent.size !== 0) idx = landFirst(idx);
        if (!onlyLand(game.hand[idx]!)) idx = plainFirst(idx);
        const played = playLand(game, idx, landRules, landSink);
        if (played === null) return false;
        if (lent.size !== 0) lent.delete(played.card!);
        landsPlayed++;
        // A LAND PLAY IS A SPECIAL ACTION (CR 116.2a): it does not use the stack, and the player receives priority after it (CR 116.3).
        if ((stk.pendN | stk.sbaDirty) !== 0) priority(stk, stackHooks);
        const act = policy.chooseActivation(played.card!);
        if (act !== null) {
          // A FETCHLAND'S ACTIVATION is an activated ability (CR 602.2): it goes on the stack, all players pass, and it resolves (CR 405.5); the player receives priority after it (CR 117.3b).
          // E5b T3: THE SACRIFICE IS A COST, paid as the ability is activated (CR 602.2b, which applies 601.2h): its events are emitted first, and the triggers they set off go on the stack above the ability and resolve before it does (CR 603.3), so before the search.
          landRules.sacrifice!(played);
          putOnStack(stk, OBJ_ABILITY, FX_NONE, played);
          if ((stk.pendN | stk.sbaDirty) !== 0) priority(stk, stackHooks);
          resolveTop(stk, played);
          activateFetch(game, played, act, landRules, policy, true);
          if ((stk.pendN | stk.sbaDirty) !== 0) priority(stk, stackHooks);
        }
        return true;
      };
      /** E5b-F4: a land a clause PUT onto the battlefield is settled as `dropLand` settles a played one (the player receives priority, a fetchland is activated at once, its sacrifice a cost paid first).
       *  It is `dropLand`'s own tail written a second time (no extra call in the land drop, the same code for the optimiser); a change to either is made to both. */
      const settlePut = (played: Bf): void => {
        if ((stk.pendN | stk.sbaDirty) !== 0) priority(stk, stackHooks);
        const act = policy.chooseActivation(played.card!);
        if (act !== null) {
          landRules.sacrifice!(played);
          putOnStack(stk, OBJ_ABILITY, FX_NONE, played);
          if ((stk.pendN | stk.sbaDirty) !== 0) priority(stk, stackHooks);
          resolveTop(stk, played);
          activateFetch(game, played, act, landRules, policy, true);
          if ((stk.pendN | stk.sbaDirty) !== 0) priority(stk, stackHooks);
        }
      };
      // E5b-F4 T5 (CR 305.4): A LAND CARD PUT ONTO THE BATTLEFIELD FROM THE HAND is no land play: the turn's land plays and the `land-play` event are untouched, the land enters as any land does (its replacement, landfall) and is settled like a played one (a fetchland is activated). The card is the land-drop policy's own pick;
      // the policy is asked only when the hand holds a land card (it draws from the policy stream whatever the hand), and with none nothing happens (CR 609.3).
      const landCard = (c: DeckSlot): boolean => c.isLand && !outside(c) && fitsAsCard(LAND_CARD, c);
      const putLandOnBoard = (tapped: boolean): void => {
        // In the plain step the hand is addressed by index, so the card is CHOSEN now (CR 609.3: the hand as it stands as the spell resolves, minus what the step discarded) and claimed (`plainGone`, so a later discard cannot take it), but it leaves the hand and enters when the step ends (`plainLater`).
        // CEILING: if the policy's pick is a card the step already discarded, the put does nothing rather than guess another land. Measured 2026-12-19 over the 277 decks (554 runs x 100 games, flag on): 0 hand puts resolve in the plain step (all 656 are in the main phase's draw and accelerant casts: Growth Spiral 475, Eureka Moment 143, Lessons from Life 38), so this branch is unreached.
        const gone = plainGone;
        if (!game.hand.some((c) => landCard(c) && (gone === null || !gone.has(c)))) return;
        const idx = policy.chooseLand(landCard);
        if (idx < 0) return;
        const card = game.hand[idx]!;
        const enter = (): void => {
          const before = production();
          const put = landRules.make(card, tapped, false);
          landRules.enter(put);
          settlePut(put);
          pool += production() - before;
        };
        if (gone === null) { game.hand.splice(idx, 1); enter(); return; }
        if (gone.has(card)) return;
        gone.add(card);
        plainLater.push(() => { enter(); });
      };
      // A land contributes unless it entered TAPPED this very turn. A rock pays the turn it lands
      // (CR 302.6); a dork waits one.
      // `meta` (the ledger, `castPlainSpells` only) is filled parallel to the result: the physical source each entry is the tap of (`key`, stable across a turn's boards), and for a tap bonus the entry it is a bonus of
      // (`bonusFor`), for mana a trigger added (landfall) `triggered`, which a tap bonus does not see.
      /** The lands that entered this turn at an index of `at` or more: the ones that entered after a landfall source did. `lands` only grows, in the order the lands entered. */
      const enteredSince = (at: number): number => { let n = 0; for (let li = at; li < lands.length; li++) if (lands[li]!.enteredTurn === turn) n++; return n; };
      // SPEED (E5b T8): `untappedSources`' three helpers (`usPush`, `usFixes`, `usNow`) are made once per run, here, not once per call (the list is built every turn, and under tsx's `keepNames` every named closure made is also a `defineProperty`); they write to the call's own lists and fixer masks through the block's `let`s, which the call sets anew as it opens.
      // The call is not re-entered (`scaleNow`, `produced`, `holds` and `enteredSince` build no list), so one set of `let`s serves it.
      let usOut: { mana: number; colors: number }[] = [], usCreature: boolean[] = [], usLandAt: (OnBoardLand | undefined)[] = [], usMeta: SourceMeta[] | undefined;
      let usFixLands = 0, usFixAll = 0, usFixBasics = 0;
      const usPush = (mana: number, colors: number, creature: boolean, land: OnBoardLand | undefined, key: string): void => { usOut.push({ mana, colors }); usCreature.push(creature); usLandAt.push(land); usMeta?.push({ key }); };
      const usFixes = (f: FixerDef): void => { if (f.covers === "all-mana") usFixAll |= f.mask; else if (f.covers === "basics") usFixBasics |= f.mask; else usFixLands |= f.mask; };
      const usNow = (r: Mana): { mana: number; colors: number } => ({
        mana: r.scale !== undefined ? scaleNow(r.scale) : r.out ? produced(r.out, lands, perms, turn, r.turn, game.landsPlayed > 0, r.readyFrom) : r.mana,
        colors: r.colourGate && r.baseColors !== undefined && !holds(r.colourGate, perms) ? r.baseColors : r.colors,
      });
      const untappedSources = (meta?: SourceMeta[]): { mana: number; colors: number }[] => {
        const out: { mana: number; colors: number }[] = [];
        // Tracked so a per-source bonus can count what it actually reads: a creature bonus pays for
        // dorks and not for lands, a colourless one for anything that taps for {C}.
        const isCreature: boolean[] = [];
        // ...and the land a source is, for a bonus that reads a land type (Nissa, Who Shakes the World: Forests). CEILING: a fetched land is typed nothing.
        const landAt: (OnBoardLand | undefined)[] = [];
        usOut = out; usCreature = isCreature; usLandAt = landAt; usMeta = meta;
        // A STATIC FIXER (Chromatic Lantern, Prismatic Omen, Urborg, Chromatic Orrery) makes every source it covers tap for its colours from the moment it is on the battlefield, the turn it is cast or enters: its effect comes from a static ability (CR 604.2), is not "locked in" and applies at any given moment to what its text says (CR 611.3a).
        // CEILING: a land with no mana ability of its own (a fetch) gains none.
        usFixLands = 0; usFixAll = 0; usFixBasics = 0;
        for (const t of statics) if (t.turn <= turn) usFixes(t.fixer);
        for (const l of lands) if (l.fixer) usFixes(l.fixer);
        usFixLands |= usFixAll;
        usFixBasics |= usFixLands;
        const fixLands = usFixLands, fixAll = usFixAll, fixBasics = usFixBasics;
        for (let li = 0; li < lands.length; li++) {
          const l = lands[li]!;
          if (l.enteredTapped && l.enteredTurn === turn) continue;
          const m = l.scale !== undefined ? scaleNow(l.scale) : produced(l.output, lands, perms, turn, l.enteredTurn, game.landsPlayed > 0);
          if (m > 0) usPush(m, (l.colourGate && l.baseColors !== undefined && !holds(l.colourGate, perms) ? l.baseColors : l.colors) | (l.basic ? fixBasics : fixLands), false, l, `l${li}`);
        }
        rocks.forEach((r, ri) => { if (r.turn <= turn && (r.until === undefined || turn <= r.until)) { const x = usNow(r); if (x.mana > 0) usPush(x.mana, x.colors | fixAll, false, undefined, `r${ri}`); } });
        dorks.forEach((d, di) => { if (d.turn < turn && (d.until === undefined || turn <= d.until)) { const x = usNow(d); if (x.mana > 0) usPush(x.mana, x.colors | fixAll, true, undefined, `d${di}`); } });
        // A TAP-REPLACEMENT PAYS PER SOURCE, NOT PER MANA: Forsaken Monument adds one {C} for every
        // permanent TAPPED for {C}, so a source making two mana off one tap is still one trigger.
        // Counted after the sources exist and never against another bonus, which is what keeps two
        // Monuments from reading each other.
        // PER LAND ENTERING THIS TURN -- the drop plus whatever a fetch found.
        landfalls.forEach((f, fi) => {
          if (f.turn > turn) return;
          const entered = enteredSince(f.at);
          if (entered === 0) return;
          // THE LEDGER KEEPS ONE ENTRY PER LAND THAT ENTERED (a fetched land's trigger comes after the spell that fetched it, so it is on the boards after it and not before); the total is the same.
          if (meta) lands.forEach((l, li) => { if (li >= f.at && l.enteredTurn === turn) { out.push({ mana: f.mana, colors: f.colors }); meta.push({ key: `f${fi}:${li}`, triggered: true }); } });
          else out.push({ mana: f.mana * entered, colors: f.colors });
        });
        const base = out.length;
        let bi = -1;
        for (const b of bonuses) {
          bi++;
          if (b.turn > turn) continue;
          let n = 0;
          for (let i = 0; i < base; i++) {
            const hit = b.need === "creature" ? isCreature[i]
              : b.need.startsWith("land:") ? landAt[i] !== undefined && (landAt[i]!.everyLandType || landAt[i]!.typeLine.toLowerCase().includes(b.need.slice(5)))
              : (out[i].colors & COLORLESS) !== 0;
            if (hit) n++;
          }
          if (meta) {
            // ONE ENTRY PER HIT SOURCE, a bonus OF that source: it is made by tapping it, and only while this bonus is on the board (`turnPayable`). Mana a trigger added is not a tap, so it is never hit.
            for (let i = 0; i < base; i++) {
              if (meta[i]!.triggered) continue;
              const hit = b.need === "creature" ? isCreature[i]
                : b.need.startsWith("land:") ? landAt[i] !== undefined && (landAt[i]!.everyLandType || landAt[i]!.typeLine.toLowerCase().includes(b.need.slice(5)))
                : (out[i]!.colors & COLORLESS) !== 0;
              if (!hit) continue;
              out.push({ mana: 1, colors: b.colors });
              // Two bonuses of one source are two sources to the payment, which knows a source by its key.
              meta.push({ key: `${meta[i]!.key}+b${bi}`, bonusFor: i, ifColourless: b.need === "colorless" });
            }
          } else if (n > 0) out.push({ mana: n, colors: b.colors });
        }
        return out;
      };
      const productionRef = (): number => untappedSources().reduce((n: number, x) => n + x.mana, 0);
      /** THE MANA THE BOARD MAKES, in one pass (#2004 round 3): the sum `productionRef` takes over `untappedSources`, read straight off the tables in the same order (lands, rocks, dorks, then each landfall trigger times the lands that entered). With a tap bonus out the list is still made (a bonus counts the sources it reads). `boardCheck` (tests) takes both sums and throws on a difference. */
      const production = (): number => {
        for (const b of bonuses) if (b.turn <= turn) return productionRef();
        let n = 0, entered = 0;
        for (let li = 0; li < lands.length; li++) {
          const l = lands[li]!;
          if (l.enteredTurn === turn) { entered++; if (l.enteredTapped) continue; }
          const m = l.scale !== undefined ? scaleNow(l.scale) : produced(l.output, lands, perms, turn, l.enteredTurn, game.landsPlayed > 0);
          if (m > 0) n += m;
        }
        for (const r of rocks) if (r.turn <= turn && (r.until === undefined || turn <= r.until)) { const m = r.scale !== undefined ? scaleNow(r.scale) : r.out ? produced(r.out, lands, perms, turn, r.turn, game.landsPlayed > 0, r.readyFrom) : r.mana; if (m > 0) n += m; }
        for (const d of dorks) if (d.turn < turn && (d.until === undefined || turn <= d.until)) { const m = d.scale !== undefined ? scaleNow(d.scale) : d.out ? produced(d.out, lands, perms, turn, d.turn, game.landsPlayed > 0, d.readyFrom) : d.mana; if (m > 0) n += m; }
        if (entered > 0) for (const f of landfalls) if (f.turn <= turn) n += f.mana * enteredSince(f.at);
        if (boardCheck.on) { boardCheck.checked++; const ref = productionRef(); if (ref !== n) throw new Error(`legacy: the one-pass production is ${n} at T${turn} and the list's is ${ref}`); }
        return n;
      };

      // Rule 3: spend on accelerants, cheapest first, greedily. THIS RULE DOES NEARLY ALL THE WORK,
      // and it is what makes every output a ceiling: the owner's own decks hold mana up for
      // interaction, and this one never does.
      //
      // THE TIE-BREAK AT EQUAL MANA VALUE IS HAND ORDER, i.e. the shuffle (roadmap N18). A rock and a
      // dork both costing two produce different boards -- the rock pays the turn it lands per
      // CR 302.6, the dork waits -- so which one goes first is a POLICY choice, and in a module whose
      // whole thesis is that the policy IS the model it is stated rather than left implicit. It is
      // not a defect: the order is uniformly random across trials, so it averages rather than biases,
      // and preferring the rock would be a THIRD policy arm, not a fix.
      let pool: number;
      const poolAdder = (n: number): void => { pool += n; };
      // THE PLAYS OF THIS TURN (`doNothing`): every spell cast and every activation the sim reads, counted where it is made.
      let plays = 0;
      // THE TURN'S LEDGER (`castPlainSpells`; owner ruling 2026-12-05). Under the options every payment of the turn -- accelerants, fixers, draw and tutor casts, investments, engine activations, plain spells -- is one
      // step of ONE exact, time-ordered matching (`ledgerPayable`): a cost may use only mana that existed when it was paid, and its colours, and the hold-up, are asked of the same sources as everything before it.
      // The colour-blind `pool` gate stays on the frozen path only (`canAfford` below); `pool` is still kept, for what reads it after (the burst, the proxies, the combat).
      // EVERY STEP IS PAID AGAINST THE BOARD AS IT STOOD THEN: `paid` takes the board's snapshot at the moment the payment is made (before the card it pays for enters), and `canAfford` asks `turnPayable` whether the steps so far,
      // this one against the board as it stands, and the hold-up could all be paid. A source the board did not have at a step cannot pay it; a gate counts the permanents there were; a bonus counts if it was out.
      // UNDER `pay: "pool"` (E2, the default) THE SAME STEPS ARE ASKED OF `poolPayable` (CR 106.4: a unit a tap made pays a LATER step of the same phase; 500.5: the pool empties at the phase's end): every step of this array is in the turn's main phase (phase 0, the default), and the one payment made in another phase is the held card's at the end of the turn (`phase: 1`, below).
      let ledgerSteps: HeldStep[] = [];
      /** THE RESERVE THE PLAIN STEP BEING COMMITTED WAS DECIDED UNDER (`PR`); null outside it, where the reserve as it stands is the one the payment was asked under. */
      let stampR: Reserve | null = null;
      /** THE HOLD BOARD THE PLAIN STEP'S CHOICE JUDGED ITS PAYMENTS ON (the board after every permanent of the set is out: `orderPays`, `relaxedPays`); null outside it. A permanent a gate counts can turn on a source the reserve leans on, so the taps are decided on this board, not on the one before the cast. */
      let stampHold: readonly PaySource[] | null = null;
      /** A PAYMENT MADE. Under "held" the step carries the taps it was committed with (spec 2.7: tapped permanents are state, never re-planned), decided under the reserve it was asked under; the numeric arms push it bare and every check re-plans it, as before. */
      /** L2 ATTRIBUTION (counting only), PAYMENTS: a read scaling source that a payment step TAPPED (the step's committed taps) and whose units on that step's board differ from the old value. A source that was merely on the battlefield is no use of it. */
      const traceTapped = (board: readonly PaySource[], tapped: readonly string[]): void => {
        for (const key of tapped) {
          const idx = Number(key.slice(1));
          const sc = key[0] === "l" ? lands[idx]?.scale : key[0] === "r" ? rocks[idx]?.scale : key[0] === "d" ? dorks[idx]?.scale : undefined;
          if (sc === undefined) continue;
          const units = board.find((x) => x.key === key)?.mana;
          if (units !== undefined && units !== sc.old) opts.scalingTrace!({ trial: t, turn, source: sc.def.name, units, old: sc.old, kind: "pay" });
        }
      };
      /** L2 ATTRIBUTION (counting only), THE BOARD: every read scaling source on the battlefield where the turn's mana is counted (`made`), the units it reads there. */
      const traceBoard = (): void => {
        const on = (r: { scale?: ScaleRead | undefined; turn: number; until?: number }, dork: boolean): void => {
          const s0 = r.scale;
          if (s0 === undefined || !(dork ? r.turn < turn : r.turn <= turn) || (r.until !== undefined && turn > r.until)) return;
          opts.scalingTrace!({ trial: t, turn, source: s0.def.name, units: scaleNow(s0), old: s0.old, kind: "board" });
        };
        for (const l of lands) if (l.scale !== undefined && !(l.enteredTapped && l.enteredTurn === turn)) opts.scalingTrace!({ trial: t, turn, source: l.scale.def.name, units: scaleNow(l.scale), old: l.scale.old, kind: "board" });
        for (const r of rocks) on(r, false);
        for (const d of dorks) on(d, true);
      };
      /** Counting only: the committed taps of the numeric (greedy) arms, which stamp none, worked out as the held arm's are, so a payment's use of a source is named the same way. */
      let traceSteps: HeldStep[] = [];
      const pushStep = (board: PaySource[], pips: readonly (number | "any")[]): void => {
        if (!heldMode) {
          if (opts.scalingTrace !== undefined && scaleOn && pips.length > 0) { const st = stampStep(traceSteps, board, pips, board, []); traceSteps.push(st); if (st.taps !== undefined) traceTapped(board, st.taps.tapped); }
          ledgerSteps.push({ board, pips });
          return;
        }
        const R = stampR ?? reserveNow();
        const st = stampStep(ledgerSteps, board, pips, stampHold ?? heldBoard(board, true), typeof R === "number" ? [] : R.costs);
        if (opts.memoCheck && pips.length > 0 && st.taps === undefined) throw new Error(`legacy: a committed step of ${pips.length} pip(s) could not be stamped with taps at T${turn} (a later check would re-plan it)`);
        ledgerSteps.push(st);
        if (scaleOn && st.taps !== undefined) for (const k of st.taps.tapped) scaleTapped.add(k);
        if (opts.scalingTrace !== undefined && scaleOn && st.taps !== undefined) traceTapped(board, st.taps.tapped);
      };
      // L2: WHICH SPELLS HELP A SCALING COUNT (CR 605.3b: a mana ability resolves at once, so its count is read on the battlefield as it stands at the payment). A spell's permanent helps only if some read scaling source that is ON THE BATTLEFIELD and CAN STILL TAP THIS TURN counts more with it out: `raises` (scaling.ts) of the board as it stands, which is exact for every later board of the turn too (a count has diminishing returns, see there).
      // A source can still tap when a payment could use it: it is on the board a step is paid against (`buildBoard`: not a land that entered tapped this turn, not a summoning-sick creature, not past its last turn) and no payment of this turn has tapped it. A rule of the deck whose source is not out, a source that counts only its own power, a tapped or summoning-sick source: none marks a spell.
      // THE TAPS THE TURN HAS MADE. Under "held" every paid step carries its taps (`pushStep`). The greedy arm (a numeric hold-up of 0) stamps none, but every check replays the turn's bare steps in order by `commitStep` with nothing to keep, each a function of the steps before it alone: the same taps `stampStep` gives with no reserve, worked out here when a mark is asked (`scaleTapsNow`). Under any other numeric hold-up a step's taps follow the hold board of the check that replays it, so no source is known tapped (every one on the board counts: a conservative yes).
      // A tapped source stays on every board (a board lists the sources, the steps' taps take them away), with the units the hypothetical boards give it without the spells that no longer help: no payment can use it, and the pool's pre-check (`committedPayable`) only loses units it could not have had from a tap the turn already made on an earlier, smaller board.
      let scaleTapped = new Set<string>();
      let shadowSteps: HeldStep[] = [];
      let shadowAt: number, shadowOk: boolean;
      /** The last step of the turn that was read. */
      let shadowLast: PayStep | undefined;
      const scaleTapsNow = (): void => {
        // A look at a turn that is not played (`planNow`, `asCast`) adds steps to a copy of the turn's, and they are not the turn's: the taps are read again.
        if (shadowAt > 0 && shadowLast !== ledgerSteps[shadowAt - 1]) { shadowSteps = []; shadowAt = 0; shadowOk = !heldMode && holdUp === 0; scaleTapped.clear(); lvT = -1; }
        while (shadowOk && shadowAt < ledgerSteps.length) {
          const s0 = shadowLast = ledgerSteps[shadowAt++]!;
          // A tap step (an ability's {T}) taps its source as a payment does, and the order search starts from these steps; any other step with no pips does nothing.
          if (s0.pips.length === 0) { if (s0.taps !== undefined && s0.taps.tapped.length > 0) { shadowSteps.push(s0); for (const k of s0.taps.tapped) scaleTapped.add(k); } continue; }
          const st = stampStep(shadowSteps, s0.board, s0.pips, s0.board, []);
          // A step the turn paid replays: if it did not, nothing is known tapped.
          if (st.taps === undefined) { shadowOk = false; scaleTapped.clear(); break; }
          shadowSteps.push(st);
          for (const k of st.taps.tapped) scaleTapped.add(k);
        }
        if (opts.memoCheck && shadowOk) { const again = new Set(replay(ledgerSteps).flatMap((x) => (x as HeldStep).taps?.tapped ?? [])); if (again.size !== scaleTapped.size || [...again].some((k) => !scaleTapped.has(k))) throw new Error(`legacy: the sources the turn has tapped are kept as ${[...scaleTapped].join(",")} at T${turn} and its steps tap ${[...again].join(",")}`); }
      };
      /** The read scaling sources on the battlefield that can still tap this turn, with their keys; rebuilt when a source or a permanent enters or a payment taps. */
      let liveScale: { def: ScaleDef; key: string }[] = [];
      let lvL = -1, lvR = -1, lvD = -1, lvP = -1, lvT = -1;
      let scaleRaiseMemo = new Map<Perm, boolean>();
      const scaleLiveNow = (): readonly { def: ScaleDef; key: string }[] => {
        scaleTapsNow();
        if (lvL === lands.length && lvR === rocks.length && lvD === dorks.length && lvP === perms.length && lvT === scaleTapped.size) return liveScale;
        lvL = lands.length; lvR = rocks.length; lvD = dorks.length; lvP = perms.length; lvT = scaleTapped.size;
        liveScale = [];
        scaleRaiseMemo.clear();
        for (let li = 0; li < lands.length; li++) { const l = lands[li]!; if (l.scale !== undefined && !(l.enteredTurn === turn && l.enteredTapped) && !scaleTapped.has(landKey(li))) liveScale.push({ def: l.scale.def, key: landKey(li) }); }
        for (let ri = 0; ri < rocks.length; ri++) { const r = rocks[ri]!; if (r.scale !== undefined && r.turn <= turn && (r.until === undefined || turn <= r.until) && !scaleTapped.has(rockKey(ri))) liveScale.push({ def: r.scale.def, key: rockKey(ri) }); }
        for (let di = 0; di < dorks.length; di++) { const d = dorks[di]!; if (d.scale !== undefined && d.turn < turn && (d.until === undefined || turn <= d.until) && !scaleTapped.has(dorkKey(di))) liveScale.push({ def: d.scale.def, key: dorkKey(di) }); }
        return liveScale;
      };
      const scaleRaiseTurn = (q: Perm): boolean => {
        const live = scaleLiveNow();
        if (live.length === 0) return false;
        let h = scaleRaiseMemo.get(q);
        if (h === undefined) { h = false; for (const x of live) if (raisesNow(x.def, q)) { h = true; break; } scaleRaiseMemo.set(q, h); }
        return h;
      };
      /** `holdUp: "held"`: a decision of this phase found held instants in hand and none payable (`reserveNow`). */
      let underTurn = false;
      /** A CHECK ASKS AND CHANGES NOTHING: what a question notes of the turn (`reserveNow`: `underTurn`, `heldSeen`) is as it was after it. Every check that asks what the turn did not goes through here. */
      const look = <A>(ask: () => A): A => { const under = underTurn, seen = heldSeen, was = ask(); underTurn = under; heldSeen = seen; return was; };
      // Mana the turn's own payments added that is not a tap (an investment's refund), as one-shot sources born with the payment.
      let refunds: PaySource[] = [];
      // Mana a RITUAL cast this turn added (owner 2026-12-05): one source per mana, born with the ritual's payment, usable by every payment after it. Temporary: it is not on the hold-up's board, for it is gone by the time the turn ends.
      let temps: PaySource[] = [];
      // L1, CAST-TRIGGER MANA: the spells cast this turn (all of them: "your first spell each turn" counts every one), and the firing of the battlefield's cast triggers for a spell just PAID. The units are born into `temps` (in `castMana`, at the cast trigger's resolution, not in `onCast`) (the ritual's shape: one source per mana, usable by every payment after it)
      // with key `c<n>`: floating (`isFloating`), so the phase empties them (CR 106.4) and no hold board or end-of-turn board has them, except through a keeper of mana (`keepFloat`). Birgi's "until end of turn, you don't lose this mana" is gone by the opponents' turn, where the held instant is cast. The trigger resolves ABOVE the spell on the stack (CR 603.3), so this is called after the payment and before the spell enters.
      let casts = 0;
      let fired: CastTrigDef[] = [];
      /** `cutCheck`: what the cast is paid, against the cards out as they stand and the printed cost. (An X spell's is the cost of its X at 1; `countCheck` holds the X to what was paid.) */
      const checkCut = (c: DeckSlot): void => {
        cutCheck.casts++;
        if (c.cost === null) return;
        const dc = (isExtra(c) ? alsoPrice! : deck)[(isExtra(c) ? extras : slots).indexOf(c)]!, full = parseCost(castableManaCost(dc.card), true)!, tax = 2 * (taxed.get(c) ?? 0);
        const out = game.battlefield.flatMap((p) => (p.card === null ? [] : (cutsOf.get(p.card) ?? []).filter((x) => describes(x, dc)).map((x) => ({ name: p.card!.name, n: x.n })))), want = full.total + tax - lessBy(dc, tax, out.reduce((n, x) => n + x.n, 0));
        if (c.cost.total !== want || c.cost.pips.join() !== full.pips.join() || c.manaValue !== (dc.card.manaValue ?? 0)) throw new Error(`legacy: ${c.name} is cast at T${turn} for ${c.cost.total} mana, and with ${out.map((x) => x.name).join(", ") || "no reducer"} out it costs ${want}`);
        if (want < full.total + tax) cutCheck.cut++;
        cutCheck.seen?.({ trial: t, turn, card: c.name, mv: c.manaValue, paid: want, full: full.total + tax, out: out.map((x) => x.name), at: cutCheck.casts });
      };
      const onCast = (c: DeckSlot): void => {
        if (extraCheck.on) { checkExtra(c); if (plainGone !== null && plainGone.has(c)) throw new Error(`legacy: ${c.name} is cast at T${turn} after it left the hand`); }
        extraPaid = null;
        if (countCheck.on) { castSeen.add(c); if (readOf(c).loss !== undefined && lifeAfter([c]) < LIFE_FLOOR) throw new Error(`legacy: ${c.name} is cast at T${turn} at ${game.life} life and takes us to ${lifeAfter([c])}`); }
        if (cutCheck.on) checkCut(c);
        if (rebounds.size > 0 && rebounds.has(c) && !lent.has(c)) boundNow.add(c);
        if (lent.size !== 0) lent.delete(c);
        heardCast(c);
        if (!castOn) return;
        if (castTrigs.length > 0) {
          for (const e of castTrigs) if (e.nTurn !== turn) { e.nTurn = turn; e.n = 0; }
          fired.length = 0;
          fire(castTrigs, kindsOfSlot(c), casts, fired);
          // THE CAST TRIGGERS TRIGGER as the spell is cast (CR 601.2i) and wait; the caller's priority puts them on the stack above the spell, where they resolve (CR 603.3): `castMana`.
          for (let k = 0; k < fired.length; k++) queueTrigger(stk, FX_CAST_MANA, fired[k]!);
        }
        lastCast = c;
        casts++;
      };
      /** A CAST TRIGGER RESOLVES (L1): it adds its mana, one unit each, to `temps`, in the order the triggers were put on the stack, which is the order they fired. `lastCast` is the spell it is above. */
      let lastCast: DeckSlot | null = null;
      const castManaTurn = (d: CastTrigDef): void => {
        for (let k = 0; k < d.mana; k++) temps.push({ key: `c${temps.length}`, mana: 1, colors: d.colors });
        opts.castTriggerTrace?.({ trial: t, turn, source: d.name, spell: lastCast!.name, castIndex: casts - 1, units: d.mana });
      };
      // MANA THAT FLOATS rather than waits on an untapped permanent (CR 106.4: the pool empties at the end of each step and phase), each kind and why: a ritual's mana (`temps`, spent in the step it was made); an investment's refund (`refunds`, the same); a landfall trigger's mana (`f<n>:<n>`, made when a land entered this turn);
      // a planeswalker's loyalty ability (main phase only, CR 606.3) and a phase trigger's mana (made at the beginning of a main phase, upkeep or end step and empty at its end), both marked `floats` (`manaFloats`). Every other source of `untappedSources` is a permanent that taps at instant speed (a land, a rock, a dork, a tap bonus riding on one) and stays untapped through the turn's end.
      // CHECKED, NOT FLOATING OR NOT READ: `ManaLine.timing` is read by no matcher code; `restriction`, an unread line, `cost.sacrificeSelf` and a resource-paid cost are refused by `playableLines`; a `trigger` line is accepted only as landfall, a phase trigger or a tap-replacement (`tapped-for-mana`, made with the tap); a `gate` is a board condition, not a timing.
      const isFloating = (x: PaySource): boolean => {
        if ((temps.length > 0 && temps.includes(x)) || (refunds.length > 0 && refunds.includes(x))) return true;
        // The patterns are asked only of a key whose first letter could match them (102 f, 114 r, 100 d).
        const c0 = x.key.charCodeAt(0);
        if (c0 === 102) return /^f\d+:\d+$/.test(x.key);
        return (c0 === 114 || c0 === 100) && /^[rd]\d+$/.test(x.key) && (c0 === 114 ? rocks : dorks)[Number(x.key.slice(1))]?.floats === true;
      };
      // THE HOLD-UP IS SPENT OUTSIDE OUR MAIN PHASE, so under the pool only WHOLE UNTAPPED SOURCES can be on its board: no floating mana reaches the opponents' turn (CR 106.4: the pool empties at the end of each step and phase; 500.5). `holdOf` takes the floating kinds (`isFloating`: a ritual's mana, an investment's
      // refund, a landfall trigger's mana, a loyalty or main-phase trigger source) off a hold board. They still PAY main-phase steps, whose boards keep them. Under `pay: "ledger"` the board is as it was (a refund or a landfall add could be reserved). E2 trace `holdFloat`: a removal where the hold-up asked for mana.
      /** THE KEEPERS ON THE BATTLEFIELD (`manaRetention`): `pass` (Upwelling: nothing is lost), else the colours kept as they are (`mask`) and the colour every other unit becomes (`conv`, 0: lost). Undefined when none. Read from `perms`, so a keeper cast this turn counts from its cast. */
      const keeperState = (): { pass: boolean; mask: number; conv: number } | undefined => {
        if (retainers.size === 0) return undefined;
        let k: { pass: boolean; mask: number; conv: number } | undefined;
        for (const q of perms) {
          const r = retainers.get(q.name);
          if (r === undefined) continue;
          k ??= { pass: false, mask: 0, conv: 0 };
          if ("mask" in r) k.mask |= r.mask; else if (r.to === null) k.pass = true; else k.conv |= r.to;
        }
        return k;
      };
      /** The part of the keeper state a verdict depends on, for the memo keys (a memo kept across games must not reuse an answer from a game without the keeper). */
      const keeperKey = (): string => { const k = keeperState(); return k === undefined ? "" : k.pass ? "|kP" : `|k${k.mask}.${k.conv}`; };
      /** THE FLOATING MANA THAT SURVIVES TO THE END OF THE TURN, exactly: with no keeper none; Upwelling all of it; else the units whose colour lies within the kept colours (as that colour) and, under a "becomes colorless|black|red" keeper, every other unit as that colour (bonus units counted). A source with several variants, or whose kept units differ in colour, cannot be one `PaySource` exactly: it is left off and counted (`keeperDropped`). */
      /** Does the board hold floating mana? A board the builder made says so itself (`BOARD_FLOAT`); any other is asked source by source. */
      const anyFloating = (b: readonly PaySource[]): boolean => {
        const f = (b as Tagged)[BOARD_FLOAT];
        if (f === undefined) return b.some(isFloating);
        if (boardCheck.on) { boardCheck.checked++; if (f !== b.some(isFloating)) throw new Error(`legacy: a board's floating flag is ${f} and its sources say otherwise`); }
        return f;
      };
      const keepFloat = (b: readonly PaySource[]): readonly PaySource[] => {
        if (!anyFloating(b)) return b;
        const k = keeperState();
        if (k === undefined) return b.filter((x) => !isFloating(x));
        if (k.pass) return b;
        return b.flatMap((x) => {
          if (!isFloating(x)) return [x];
          const kept = keptUnits(x, k);
          if (kept === undefined) { if (rec) e2.keeperDropped++; return []; }
          return kept === null ? [] : [kept];
        });
      };
      /** THE BOARD AT THE END OF OUR TURN (the held-mana-up check and its `standing` twin): the pool arm applies the keeper rule (`keepFloat`); the ledger arm, byte for byte the fork as it was (and the frozen `simulate`, which knows no keeper), strips every floating source. A pool-arm board that differs from the strip is an E2 event (`keeperHeld`). */
      const endBoard = (b: readonly PaySource[]): readonly PaySource[] => {
        if (!anyFloating(b)) return b;
        const strip = b.filter((x) => !isFloating(x));
        if (!poolArm) return strip;
        const kept = keepFloat(b);
        // A keeper that keeps everything (Upwelling) hands back `b` itself, which is also the board payments are made on: registering `b` would make every payment on it read as a keeper's. A COPY is registered, and only when the board really differs from the strip.
        if (!rec || (kept.length === strip.length && kept.every((x, i) => x === strip[i]))) return kept;
        const out = kept === b ? b.slice() : kept;
        strippedOf.set(out, strip);
        return out;
      };
      // THE HOLD-UP IS SPENT OUTSIDE OUR MAIN PHASE: `holdOf` is the hold board of a pool-arm check (`keepFloat`); the ledger arm's board is as it was.
      const holdOf = (b: readonly PaySource[], _mana: number): readonly PaySource[] => {
        if (!poolArm) return b;
        const out = keepFloat(b);
        if (rec && out !== b) heldFrom.set(out, b);
        return out;
      };
      // TREASURE PAYS (owner rulings 2026-12-26; `tokens.ts`): a Treasure counts like one more land that is used up. One is spent when that casts a card, or a dearer set of cards, than the turn's other mana does; and of all the numbers that do, the fewest.
      // EACH STEP OF THE MAIN PHASE CHOOSES FROM THE OTHER MANA FIRST, and only then with Treasures, one, two and so on (`withTreasure`; the plain spells as one set, `morePlain`). Ramp, fixers and draws keep their place before the plain spells, so they take a Treasure before those do. The plain step takes the set of the largest total mana value, with the fewest Treasures for that total: it may be another set than the one without, not one card more.
      // CEILING: neither is what casts the most cards. Counted by the review of 2026-12-26 over the 79 of the 277 decks that make a token, 100 games of 10 turns, both arms: in 15 of 129 Treasure spendings on ramp or a draw a plain card that the other mana alone could have cast was in hand, and no such card was cast that turn; of 1,425 by the plain step 421 cast as many cards as without and 9 fewer.
      // AN OFFERED OR SACRIFICED TREASURE IS ONE UNIT OF ANY COLOUR ON THE BOARD A PAYMENT IS MADE FROM (`temps`, as a ritual's mana is: it floats, so it pays for what comes after it in this phase and for nothing kept), with a key of its own (`z<number>`) no board before it has.
      // THE HOLD BOARD LISTS EVERY TREASURE NOT SACRIFICED, OFFERED ONES TOO (`holdTokens`), under the same keys: one source is tapped for the payment or kept for the held instant, never both, as a land is. So one more offered never takes the answer's mana away: a payment that can be made with k of them can be made with k + 1, and asking with all of them first settles whether any number will do.
      // CEILING: "as few as possible" is said of the payment, after the taps the turn has made; those stand, for later payments, the answer kept and what has resolved were decided on them. Tapped another way for the turn's earlier payments, the lands would have done with one less in 7 of 1,514 spendings of those 79 decks and in 339 of 35,000 of 100 random decks of makers (`tokenCheck.retap`, 2026-12-26, 100 games of 10 turns, both arms).
      // NOT PAID WITH A TREASURE, by name: an activated ability of a card (not ruled; a Clue's is, `crackNow`), an X spell (not ruled), what a trigger asks for (`payFor`), an investment, and what the end step before our next turn casts (`stubPhase`: it is not our turn).
      // CEILING: ramp kept for the end step (`ActSpec.saves`) is saved on the same hold board, so its mana can be counted on a Treasure that no ability is paid with; the ramp then waits a turn. Measured 2026-12-26, 277 decks, 100 games of 10 turns, both arms: 7 turns of 554,000 (`tokenCheck.leaned`).
      /** Was one spent this turn? */
      let cracked = false;
      /** The cards cycled this turn, the end step before the next aside. */
      let cycledN = 0;
      /** Our Treasures from the `from`th to before the `to`th, as sources, in the order they are spent. SPEED (#1993): the list is kept until one is made or sacrificed (`tokenSources`), and a number is one source for the run: its key says all there is of it. */
      const manaTokens = (from: number, to: number): readonly PaySource[] => {
        if (tokenSources === null) {
          tokenSources = [];
          for (const r of game.tokens) if (MANA_KINDS.has(r.kind)) for (let j = r.first + r.n - 1; j >= r.first; j--) tokenSources.push(tokenSourceAt[j] ??= { key: `z${j}`, mana: 1, colors: COLORLESS - 1 });
        }
        return from === 0 && to >= tokenSources.length ? tokenSources : tokenSources.slice(from, to);
      };
      /** A board payments are made from, with the Treasures it does not list yet. The board itself in every deck without one. */
      const plusTokens = (b: readonly PaySource[]): readonly PaySource[] => (tokenMana === offered ? b : b.concat(manaTokens(offered, tokenMana)));
      /** A hold board (nothing floats on it, so no offer is on it) with every Treasure not sacrificed. */
      const holdTokens = (b: readonly PaySource[]): readonly PaySource[] => (tokenMana === 0 ? b : b.concat(manaTokens(0, tokenMana)));
      /** `k` Treasures offered, instead of the ones offered before. Nothing else is born into `temps` while an offer stands. */
      /** SPEED (#1993): THE BOARD WITH `k` OFFERED is the board without, `offerBase`, and `k` sources more, and it is kept with its version (`offerBoards`) while `offerBase` stands: every step of the phase asks with the same numbers, and an answer kept for a board (`askOne`) is found again. A Treasure made or spent, or anything else a board reads, makes a new board and so a new `offerBase`.
       *  Its hold board is that of `offerBase`: it lists every Treasure whatever is offered (`holdTokens`), and an offer is no permanent. So the reserve is the same reserve (`reserveNow` reads the hold board, the steps and the hand), and one more payment can have one pip more for each offered (`committedHeadroom` counts the units of the sources not tapped; no step has tapped one that is not spent). Where all are offered the two boards are the same sources, and one array says so to the checker (`lastStepPayable`). `boardMemoCheck` and `boardCheck` build and count both again. */
      const offer = (k: number): void => {
        if (k === offered) return;
        if (offered === 0) {
          const now = ledgerBoard();
          if (now !== offerBase) { offerBase = now; offerVer = boardVer; offerBoards.length = 0; }
          if (counts) offerRoom = roomOf(now);
        }
        temps.length -= offered;
        for (const x of manaTokens(0, k)) temps.push(x);
        offered = k;
        let b = offerBase, ver = offerVer;
        if (k > 0) {
          let o = offerBoards[k];
          if (o === undefined) {
            const made: PaySource[] = offerBase.concat(manaTokens(0, k));
            (made as Tagged)[BOARD_FLOAT] = true;
            o = offerBoards[k] = { board: stableBoard(made), ver: ++lastVer };
            if (!rec && heldMode) { const h = heldBoard(offerBase, true); (made as Tagged)[BOARD_HOLD] = { perms: retainers.size === 0 ? 0 : perms.length, noTemps: k === tokenMana && sameBoard(h, made) ? made : h }; }
          }
          b = o.board; ver = o.ver;
        }
        boardMemo = b; boardVer = ver; boardOk = true; sgT = temps.length;
        if (counts) {
          room = offerRoom + k; roomVer = ver; roomSteps = ledgerSteps.length;
          if (boardCheck.on) { boardCheck.checked++; if (committedHeadroom(ledgerSteps, b) !== room) throw new Error(`legacy: the room with ${k} Treasure(s) offered at T${turn} is not ${room}`); }
        }
      };
      let offerBase: PaySource[] = [], offerVer = 0, offerRoom = 0;
      const offerBoards: ({ board: PaySource[]; ver: number } | undefined)[] = [];
      /** The fewest Treasures with which a card of the hand that passes `is` could be paid for by the count alone (`roomNow`), one at least; 0 when all of them are too few for each, the reserve kept (`needOf`: with all offered it is paid from the same board). No smaller number is asked: every answer would be a no, and a card refused for its mana is asked nothing more (nothing is drawn from the policy's stream). */
      const fewest = (is: (c: DeckSlot) => boolean): number => {
        const most = counts ? Math.max(0, roomNow()) : Infinity;
        let k = Infinity, need = -1;
        for (const c of game.hand) if (!onlyLand(c)) {
          const n = infoOf(costOf(c.manaValue, c.cost)).pips.length - most;
          if (n >= k || n > tokenMana || !is(c)) continue;
          if (need < 0) { const R = look(reserveNow); need = typeof R === "number" ? 0 : R.need; }
          if (n + need <= tokenMana) k = n < 1 ? 1 : n;
        }
        return k === Infinity ? 0 : k;
      };
      /** THE ONES OFFERED ARE SACRIFICED; their mana stays where the offer put it. What hears it waits for the next priority, after the spell is cast (CR 603.3). `pips`: what they are spent on, for the check. */
      const crack = (pips: readonly (number | "any")[] | null, c: DeckSlot | null = null): void => {
        const n = offered;
        if (tokenCheck.on) look(() => checkFewest(pips, c));
        offered = 0; pool += n; cracked = true;
        for (let k = 0; k < n; k++) giveToken(game.tokens.find((r) => MANA_KINDS.has(r.kind))!);
      };
      /** `pick` again with the fewest Treasures that make it find a card of the hand, which are then sacrificed; -1 when no number does. `pick` must ask of a card only what more mana cannot undo. `is`: the cards it looks at. */
      const withTreasure = (pick: () => number, is: (c: DeckSlot) => boolean): number => {
        if (tokenMana === 0 || stubOn) return -1;
        const least = fewest(is);
        if (least === 0) {
          if (tokenCheck.on) { offer(tokenMana); const i = look(pick); offer(0); if (i >= 0) throw new Error(`legacy: ${game.hand[i]!.name} is castable with a Treasure at T${turn}, and the count says none is`); }
          return -1;
        }
        offer(tokenMana);
        // One offered is one less to give up (`manaFood`), so there a "no" with all of them says nothing of fewer. The count (`least`) is of the mana alone and holds there too.
        if (pick() >= 0 || manaFood) for (let k = tokenCheck.on ? 1 : least; k <= tokenMana; k++) {
          offer(k);
          const i = pick();
          if (i >= 0 && k < least) throw new Error(`legacy: ${game.hand[i]!.name} is castable with ${k} Treasure(s) at T${turn}, and the count says ${least}`);
          if (i >= 0) { const c = game.hand[i]!; crack(infoOf((byColours.has(c) ? mostColours(c)?.cost : undefined) ?? costOf(c.manaValue, c.cost)).pips, c); return i; }
        }
        offer(0);
        return -1;
      };
      /** A WHEEL WITH TREASURES. Whether we want one depends on what it leaves (a card the Treasures left would cast next turn is worth keeping, `handBad`), so each is asked once, with the fewest that pay for it, and not again with more. */
      const wheelTreasure = (): number => {
        const asked = new Set<DeckSlot>(), could = (c: DeckSlot): boolean => fxOf(c).after === "wheel" && !asked.has(c) && c.cost !== null && canAfford(c.manaValue, c.cost);
        for (let k = 0; k <= tokenMana; k++) {
          offer(k);
          const i = k === 0 ? -1 : choices.chooseCheapest((c) => could(c) && okAfter(c));
          if (i >= 0) { const c = game.hand[i]!; crack(infoOf(costOf(c.manaValue, c.cost)).pips, c); return i; }
          for (const c of game.hand) if (could(c)) asked.add(c);
        }
        offer(0);
        return -1;
      };
      /** What each step that asks for a Treasure looks at in the hand, its mana aside (`policy.ts`). */
      const IS_ACCEL = (c: DeckSlot): boolean => fxOf(c).accel !== null, IS_FIXER = (c: DeckSlot): boolean => fxOf(c).fixer, IS_DRAW = (c: DeckSlot): boolean => { const f = fxOf(c); return f.draw !== undefined || f.tutor !== undefined; }, IS_COSTED = (c: DeckSlot): boolean => costedOther(fxOf(c)), IS_LOOT = (c: DeckSlot): boolean => fxOf(c).after === "loot";
      /** Ramp, draws and fixers may ask for a Treasure now (`drawStep`: after they have been cast from the other mana). */
      let treasureOn = false;
      /** Is there a card our mana with every Treasure would cast now? Asked after the plain step, for a Treasure made since: the steps are made again for it, and one the other mana casts is cast with no Treasure. */
      const treasureCasts = (): boolean => {
        if (tokenMana === 0) return false;
        // By the count alone first (`fewest`), of the mana: what a cost gives up beside it takes no less. The reserve is read where a card is asked for, refused or not (`heldSeen`, `underTurn`).
        const most = counts ? Math.max(0, roomNow()) + tokenMana : Infinity;
        let need = -1;
        const may = (c: DeckSlot): boolean => {
          if (!treasureCard(c, true)) return false;
          const n = infoOf(costOf(c.manaValue, c.cost)).pips.length;
          if (n === 0) return true;
          if (need < 0) { const R = reserveNow(); need = typeof R === "number" ? 0 : R.need; }
          return n + need <= most;
        };
        const none = !game.hand.some((c) => !isExtra(c) && may(c)) && !liveCommanders().some(may);
        if (none && !tokenCheck.on) return false;
        const would = (c: DeckSlot): boolean => treasureCard(c) && canAfford(c.manaValue, c.cost) && (!manaFood || fxOf(c).extra == null || staysPayable(c, fxOf(c).extra!));
        let any = false;
        for (let k = tokenMana; k > 0 && !any; k = manaFood ? k - 1 : 0) { offer(k); any = none ? look(() => game.hand.some((c) => !isExtra(c) && would(c)) || liveCommanders().some(would)) : game.hand.some((c) => !isExtra(c) && would(c)) || liveCommanders().some(would); }
        offer(0);
        if (none && any) throw new Error(`legacy: a card is castable with a Treasure at T${turn}, and the count says none is`);
        return any;
      };
      /** May a step of the main phase cast this card, its mana aside, and with a Treasure? `unoffered`: asked with none of them offered yet, when a spell counted by the colours of its mana cannot be told (the Treasure may be one of them). */
      const treasureCard = (c: DeckSlot, unoffered = false): boolean => { const f = fxRaw(c); return c.cost !== null && f.held === undefined && f.after === undefined && f.ritual === undefined && (f.least === undefined || (unoffered && byColours.has(c)) || enough(c)) && (f.extra === undefined || extraReady(c, f.extra)); };
      /** May what the cost of `c` gives up move the mana of another source? */
      const victimCounts = (c: DeckSlot): boolean => { const x = fxOf(c).extra; return x?.sacrifice !== undefined && !landCost(x) && (boardGates.length > 0 || scaleLive > 0); };
      /** THE MANA OF THE TURN FOR AN EXACT PAYMENT, in play for a loot's card (`fitsBeside`) and in the tests' checks (`tokenCheck`, `countCheck`, `cycleCheck`): `payableExactly` (tokens.ts) reads it, which shares nothing with the engine's payment code: what the taps made so far left in the pool, the sources not tapped, and our Treasures, of which `pay` may pay and all may be kept but the `eaten` a cost beside mana takes. Undefined where it does not read the turn: a tap bonus, a numeric hold-up, a saved ramp ability. */
      const exactMana = (pay: number, eaten = 0): { from: ExactSource[]; holds: HoldCosts } | undefined => {
        const board = ledgerBoard(), hold = heldBoard(board, true), R = reserveNow(), steps = stamped(), holds: HoldCosts = typeof R === "number" ? [] : R.costs;
        if (steps === null || (typeof R === "number" && R > 0) || holds.some((c) => c.also !== undefined) || board.some((x) => x.bonus !== undefined)) return undefined;
        const gone = new Set(manaTokens(0, tokenMana).map((x) => x.key)), kept = new Set(hold.map((x) => x.key));
        let left: readonly number[] = [];
        for (const s of steps) if (s.taps !== undefined) { for (const k of s.taps.tapped) gone.add(k); if (s.pips.length > 0) left = s.taps.pool; }
        const from: ExactSource[] = left.map((colors) => ({ mana: 1, colors, pay: 0, hold: false }));
        for (const x of board) if (!gone.has(x.key)) from.push({ mana: x.mana, colors: x.colors, pay: 0, hold: kept.has(x.key) });
        for (const x of hold) if (!gone.has(x.key) && !board.some((y) => y.key === x.key)) from.push({ mana: x.mana, colors: x.colors, pay: Infinity, hold: true });
        for (let k = 0; k < tokenMana - eaten; k++) from.push({ mana: 1, colors: COLORLESS - 1, pay: k < pay ? 0 : Infinity, hold: true });
        return { from, holds };
      };
      /** As `crack` is about to spend `offered`: would one less do? For the payment after the taps the turn has made, never (it throws); for the whole turn, every payment of it tapped anew from the board it was made on, `retap` counts it. `pips` null: a set that is not one payment (a ritual, a cast trigger, a permanent a count reads), not asked. */
      const checkFewest = (pips: readonly (number | "any")[] | null, c: DeckSlot | null): void => {
        tokenCheck.spent += offered;
        // What its cost takes beside mana is not there to be kept; where a count reads what that is (`holdAfter`) the hold is another board, and it is not asked.
        // With one less offered it may take another one.
        offered--;
        const eaten = c === null ? 0 : manaEaten(c);
        offered++;
        const now = pips === null || (c !== null && victimCounts(c)) ? undefined : exactMana(offered - 1, eaten), ok = now === undefined ? undefined : payableExactly(now.from, [pips!], now.holds);
        if (ok === undefined) { tokenCheck.skipped++; return; }
        tokenCheck.checked++;
        if (ok) throw new Error(`legacy: ${offered} Treasure(s) are spent at T${turn} on ${pips!.length} pip(s), and ${offered - 1} would do: ${JSON.stringify({ pips, ...now })}`);
        // THE WHOLE TURN: a source is there from the first board that lists it, whatever the turn tapped it for; the {T} of an ability stays made.
        const steps = [...stamped()!, { board: ledgerBoard(), pips: pips! }], mine = new Set(manaTokens(0, tokenMana).map((x) => x.key)), kept = new Set(heldBoard(ledgerBoard(), true).map((x) => x.key)), at = new Map<string, { x: PaySource; from: number }>(), tapped = new Set<string>();
        let same = true;
        for (const [i, s] of steps.entries()) {
          if (s.pips.length === 0) { for (const k of (s as HeldStep).taps?.tapped ?? []) tapped.add(k); continue; }
          for (const x of s.board) { const y = at.get(x.key); if (y === undefined) at.set(x.key, { x, from: i }); else if (y.x.mana !== x.mana || y.x.colors !== x.colors || x.bonus !== undefined) same = false; }
        }
        const from: ExactSource[] = [];
        for (const [k, { x, from: pay }] of at) if (!tapped.has(k) && !mine.has(k)) from.push({ mana: x.mana, colors: x.colors, pay, hold: kept.has(k) });
        for (const x of heldBoard(ledgerBoard(), true)) if (!at.has(x.key) && !tapped.has(x.key) && !mine.has(x.key)) from.push({ mana: x.mana, colors: x.colors, pay: Infinity, hold: true });
        for (let k = 0; k < tokenMana - eaten; k++) from.push({ mana: 1, colors: COLORLESS - 1, pay: k < offered - 1 ? steps.length - 1 : Infinity, hold: true });
        const whole = same ? payableExactly(from, steps.map((s) => s.pips), now!.holds) : undefined;
        if (whole === undefined) tokenCheck.unread++; else { tokenCheck.whole++; if (whole) tokenCheck.retap++; }
      };
      /** The same hook as a main phase ends: no Treasure was spent twice, none is still offered, how many made mana no payment took, and whether a card waits that they would cast (`waiting`): one of the hand or the command zone that the mana left pays for with some number of our Treasures and not with none, the held answer kept. */
      const checkTreasure = (): void => {
        tokenCheck.turns++;
        const mine = temps.filter((x) => x.key.startsWith("z")).map((x) => x.key), used = new Set((stamped() ?? []).flatMap((s) => s.taps?.tapped ?? []));
        if (offered !== 0 || new Set(mine).size !== mine.length || mine.some((k) => manaTokens(0, tokenMana).some((x) => x.key === k)) || tokenMana !== game.tokens.reduce((n, r) => n + (MANA_KINDS.has(r.kind) ? r.n : 0), 0)) throw new Error(`legacy: the Treasures of T${turn} do not add up: ${mine.join(",")} spent, ${tokenMana} left, ${offered} offered`);
        for (const k of mine) if (!used.has(k)) tokenCheck.idle++;
        if (tokenMana === 0) return;
        const R = reserveNow(), all = exactMana(tokenMana), none = exactMana(0);
        if (all === undefined || none === undefined) tokenCheck.unseen++;
        else {
          tokenCheck.looked++;
          // A cost that is more than mana is asked for with the same number offered (`staysPayable`): a land to give up must have made its mana, a Treasure that pays for the spell is not there to be given up, and the held answer stays payable without what is given up.
          const costReady = (c: DeckSlot, k: number): boolean => { const x = fxRaw(c).extra; if (x == null) return true; offer(k); const ok = extraReady(c, x) && staysPayable(c, x); offer(0); return ok; };
          const waits = [...game.hand.filter((c) => !isExtra(c)), ...liveCommanders()].filter((c) => {
            if (!treasureCard(c)) return false;
            const p = [infoOf(costOf(c.manaValue, c.cost)).pips];
            if (payableExactly(all.from, p, all.holds) !== true || payableExactly(none.from, p, none.holds) === true) return false;
            // What its cost takes beside mana, of the Treasures not offered, is not there to be kept.
            const eaten = (k: number): number => { offer(k); const n = manaEaten(c); offer(0); return n; };
            for (let k = 1; k <= tokenMana; k++) { const some = exactMana(k, eaten(k))!; if (payableExactly(some.from, p, some.holds) === true && costReady(c, k)) return true; }
            return false;
          });
          if (waits.length > 0) { tokenCheck.waiting++; tokenCheck.waits?.({ trial: t, turn, cards: waits.map((c) => c.name), treasures: tokenMana }); }
        }
        if (typeof R !== "number" && R.costs.some((c) => c.also !== undefined) && !committedProbe(ledgerSteps, { board: heldBoard(ledgerBoard(), true).filter((x) => !x.key.startsWith("z")), costs: R.costs })) tokenCheck.leaned++;
      };
      /** No card of the deck keeps mana (`manaRetention`). With one a permanent more makes a new board: a hold board reads the keepers that are out. */
      const noKeepers = retainers.size === 0;
      let boardOk = false;
      /** The version of the board as it stands, and the last one given. */
      let boardVer = 0, lastVer = 0;
      let sgL = 0, sgR = 0, sgD = 0, sgB = 0, sgF = 0, sgS = 0, sgP = 0, sgV = 0, sgN = 0, sgT = 0;
      let boardMemo: PaySource[] = [];
      /** `boardMemoCheck`: the keepers of mana out when it was made. */
      let sgK = "";
      const sigNow = (): string => `${lands.length},${rocks.length},${dorks.length},${bonuses.length},${landfalls.length},${statics.length},${perms.length},${refunds.length},${temps.length}`;
      /** THE BOARD IN ONE PASS: what `buildBoardRef` makes (the sources of `untappedSources` with their meta, the tap bonuses hung on the source they ride), read straight off the tables, with no list in between. The same sources in the same order with the same keys, amounts, colours and bonuses;
       *  `boardCheck` (tests) builds both at every call and throws on a difference. It also says whether any source floats (`BOARD_FLOAT`): a refund, a ritual's mana, a landfall trigger's, a rock or dork marked `floats`. */
      const buildBoard = (): PaySource[] => {
        let fixLands = 0, fixAll = 0, fixBasics = 0;
        for (const t of statics) if (t.turn <= turn) { const f = t.fixer; if (f.covers === "all-mana") fixAll |= f.mask; else if (f.covers === "basics") fixBasics |= f.mask; else fixLands |= f.mask; }
        for (const l of lands) if (l.fixer) { const f = l.fixer; if (f.covers === "all-mana") fixAll |= f.mask; else if (f.covers === "basics") fixBasics |= f.mask; else fixLands |= f.mask; }
        fixLands |= fixAll;
        fixBasics |= fixLands;
        let anyBonus = false;
        for (const b of bonuses) if (b.turn <= turn) { anyBonus = true; break; }
        const out: PaySource[] = [];
        // What a tap bonus reads of each source, kept only when one is out: is it a creature, and the land it is.
        const isCreature: boolean[] = [];
        const landAt: (OnBoardLand | undefined)[] = [];
        let floats = refunds.length > 0 || temps.length > 0;
        let entered = 0;
        for (let li = 0; li < lands.length; li++) {
          const l = lands[li]!;
          if (l.enteredTurn === turn) { entered++; if (l.enteredTapped) continue; }
          const m = l.scale !== undefined ? scaleNow(l.scale) : produced(l.output, lands, perms, turn, l.enteredTurn, game.landsPlayed > 0);
          if (m > 0) {
            out.push({ key: landKey(li), mana: m, colors: (l.colourGate && l.baseColors !== undefined && !holds(l.colourGate, perms) ? l.baseColors : l.colors) | (l.basic ? fixBasics : fixLands) });
            if (anyBonus) { isCreature.push(false); landAt.push(l); }
          }
        }
        for (let ri = 0; ri < rocks.length; ri++) {
          const r = rocks[ri]!;
          if (!(r.turn <= turn && (r.until === undefined || turn <= r.until))) continue;
          const mana = r.scale !== undefined ? scaleNow(r.scale) : r.out ? produced(r.out, lands, perms, turn, r.turn, game.landsPlayed > 0, r.readyFrom) : r.mana;
          if (mana > 0) {
            out.push({ key: rockKey(ri), mana, colors: (r.colourGate && r.baseColors !== undefined && !holds(r.colourGate, perms) ? r.baseColors : r.colors) | fixAll });
            if (r.floats === true) floats = true;
            if (anyBonus) { isCreature.push(false); landAt.push(undefined); }
          }
        }
        for (let di = 0; di < dorks.length; di++) {
          const d = dorks[di]!;
          if (!(d.turn < turn && (d.until === undefined || turn <= d.until))) continue;
          const mana = d.scale !== undefined ? scaleNow(d.scale) : d.out ? produced(d.out, lands, perms, turn, d.turn, game.landsPlayed > 0, d.readyFrom) : d.mana;
          if (mana > 0) {
            out.push({ key: dorkKey(di), mana, colors: (d.colourGate && d.baseColors !== undefined && !holds(d.colourGate, perms) ? d.baseColors : d.colors) | fixAll });
            if (d.floats === true) floats = true;
            if (anyBonus) { isCreature.push(true); landAt.push(undefined); }
          }
        }
        // The sources so far are taps; a landfall trigger's mana (one entry per land that entered) is not, so no tap bonus rides it.
        const taps = out.length;
        if (entered > 0) for (let fi = 0; fi < landfalls.length; fi++) {
          const f = landfalls[fi]!;
          if (f.turn > turn) continue;
          for (let li = f.at; li < lands.length; li++) if (lands[li]!.enteredTurn === turn) { out.push({ key: `f${fi}:${li}`, mana: f.mana, colors: f.colors }); floats = true; }
        }
        if (anyBonus) for (const b of bonuses) {
          if (b.turn > turn) continue;
          const landType = b.need.startsWith("land:") ? b.need.slice(5) : undefined;
          for (let i = 0; i < taps; i++) {
            const hit = b.need === "creature" ? isCreature[i]
              : landType !== undefined ? landAt[i] !== undefined && (landAt[i]!.everyLandType || landAt[i]!.typeLine.toLowerCase().includes(landType))
              : (out[i]!.colors & COLORLESS) !== 0;
            if (!hit) continue;
            const x = out[i]!;
            const one = { colors: b.colors, ifColourless: b.need === "colorless" };
            if (x.bonus === undefined) x.bonus = [one]; else (x.bonus as { colors: number; ifColourless: boolean }[]).push(one);
          }
        }
        const board = refunds.length === 0 && temps.length === 0 ? out : out.concat(refunds, temps);
        (board as Tagged)[BOARD_FLOAT] = floats;
        if (boardCheck.on) {
          boardCheck.checked++;
          const ref = buildBoardRef();
          if (contentOf(ref) !== contentOf(board)) throw new Error(`legacy: the one-pass board differs from the reference at T${turn}: ${contentOf(board)} / ${contentOf(ref)}`);
          if (floats !== ref.some(isFloating)) throw new Error(`legacy: the built board's floating flag is ${floats} at T${turn} and its sources say otherwise`);
        }
        return board;
      };
      const buildBoardRef = (): PaySource[] => {
        const meta: SourceMeta[] = [];
        const src = untappedSources(meta);
        const out: PaySource[] = [];
        const at = new Map<number, PaySource>();
        src.forEach((x, i) => { if (meta[i]!.bonusFor === undefined) { const ps: PaySource = { key: meta[i]!.key, mana: x.mana, colors: x.colors }; out.push(ps); at.set(i, ps); } });
        src.forEach((x, i) => {
          const m = meta[i]!;
          if (m.bonusFor === undefined) return;
          const target = at.get(m.bonusFor)!;
          target.bonus = [...(target.bonus ?? []), { colors: x.colors, ifColourless: m.ifColourless === true }];
        });
        return out.concat(refunds, temps);
      };
      // THE BOARD IS MEMOISED ON THE LENGTHS OF THE ARRAYS IT READS. That is sound only because a turn changes the board by PUSHING to them (the land drop, a cast, a refund) and never by changing an entry in place; `boardMemoCheck`
      // (a test turns it on, `goldfish-plain.test.ts`) rebuilds the board on every hit and throws if the memo differs, which pins the assumption. The hypothetical boards of the plain choice reset the memo around themselves.
      /** `known` in the place of `built`, a board found to be the same sources (`sameBoard`); `boardCheck` (tests) writes both out and compares them. */
      const sameAs = (built: PaySource[], known: PaySource[]): PaySource[] => {
        if (boardCheck.on) { boardCheck.checked++; if (contentOf(built) !== contentOf(known)) throw new Error(`legacy: two boards taken for the same differ at T${turn}: ${contentOf(built)} / ${contentOf(known)}`); }
        return known;
      };
      const ledgerBoard = (): PaySource[] => {
        // The permanents are read only by a board gate (`boardGates`: a gated amount, a gated colour), so in a deck with none a permanent entering leaves the board as it is.
        if (boardOk && lands.length === sgL && rocks.length === sgR && dorks.length === sgD && bonuses.length === sgB && landfalls.length === sgF && statics.length === sgS && (noGates || (gatesOn ? perms.length === sgP : scaleVer === sgV)) && (noKeepers || perms.length === sgP) && refunds.length === sgN && temps.length === sgT) {
          if (boardMemoCheck.on && keeperKey() !== sgK) throw new Error(`legacy: the board kept at T${turn} was made with other keepers of mana than are out now`);
          if (boardMemoCheck.on && contentOf(buildBoard()) !== contentOf(boardMemo)) throw new Error(`goldfish: the ledger's board memo is stale at ${sigNow()}: something changed a board in place`);
          return boardMemo;
        }
        boardOk = true;
        boardVer = ++lastVer;
        if (boardMemoCheck.on) sgK = keeperKey();
        sgL = lands.length; sgR = rocks.length; sgD = dorks.length; sgB = bonuses.length; sgF = landfalls.length; sgS = statics.length; sgP = perms.length; sgV = scaleVer; sgN = refunds.length; sgT = temps.length;
        // A board is never changed once built (the memo above rests on it too), so the checker may keep its compiled form (`stableBoard`).
        boardMemo = stableBoard(buildBoard());
        return boardMemo;
      };
      /** THE GATES IN PLAY THAT ARE NOT MET (SPEED, #1993): of the sources on the battlefield, those whose amount or colours wait for more permanents than are out. Read once per real board (`boardVer`, which moves with every source and, in a deck with a gate, with every permanent). */
      let shut: BoardGate[] = [], shutVer = -1;
      const shutGates = (): readonly BoardGate[] => {
        ledgerBoard();
        if (shutVer === boardVer) return shut;
        shutVer = boardVer; shut = [];
        const see = (g: BoardGate | undefined): void => { if (g !== undefined && !shut.includes(g) && !holds(g, perms)) shut.push(g); };
        for (const l of lands) { see(l.output.gated?.gate); see(l.colourGate); }
        for (const r of rocks) { see(r.out?.gated?.gate); see(r.colourGate); }
        for (const d of dorks) { see(d.out?.gated?.gate); see(d.colourGate); }
        return shut;
      };
      /** Do the permanents pushed onto `perms` after the real ones leave the board as it stands? Yes when they open none of the gates in play: a gate asks for so many permanents or more, so one that is met stays met, and nothing else a board is built from reads `perms` but a scaling tap (then: not said). The gates are read before the push (`shutGates`). */
      const opensNone = (gates: readonly BoardGate[]): boolean => {
        if (scaleLive > 0) return false;
        for (let k = 0; k < gates.length; k++) if (holds(gates[k]!, perms)) return false;
        if (boardCheck.on) sameAs(buildBoard(), boardMemo);
        return true;
      };
      /** THE HOLD BOARD OF `b`, kept per board (`holdMemo`): `holdOf` of the board, its ritual mana taken off first when `dropTemps`. Under the trace it is computed afresh every time, as it was (the trace's maps are keyed on the arrays). */
      const heldBoard = (b: readonly PaySource[], dropTemps: boolean): readonly PaySource[] => {
        if (rec) return holdTokens(holdOf(dropTemps ? b.filter((x) => !temps.includes(x)) : b, holdUp));
        const np = retainers.size === 0 ? 0 : perms.length;
        let m = (b as Tagged)[BOARD_HOLD];
        if (m === undefined || m.perms !== np) { m = { perms: np }; (b as Tagged)[BOARD_HOLD] = m; }
        if (dropTemps) return (m.noTemps ??= stableBoard(holdTokens(holdOf(temps.length === 0 ? b : b.filter((x) => !temps.includes(x)), holdUp))));
        return (m.whole ??= stableBoard(holdTokens(holdOf(b, holdUp))));
      };
      // THE RESERVE OF THE DECISION (H1, `holdUp: "held"`; spec 2.7). Recomputed at every decision that reads the hold-up, on the hand and the board as they stand: the held instants in hand whose printed cost (with {X} at 1) the hold board
      // (the whole untapped persistent sources, `heldBoard`, an empty pool) can pay; R is every one of them at the lowest cost total, and the rule is existential, so equal costs need no tie-break. Held instants in hand and none payable: R is empty
      // and the turn is under-reserved (counted once at the end of the phase). No held instant in hand: R is empty and the arm plays as greedy. Numeric `holdUp`: the number, no work.
      // THE SAVING (H2; owner ruling 2026-12-22 item 2) is part of the reserve. While a held instant is in hand, the ramp that waits and gives up no mana source (`ActSpec.saves`), out and ready, is taken in `rank` order, and the longest prefix whose summed cost the untapped board can pay is kept payable. THE TWO OVERLAP: each cost of R carries the saved cost as `also`, which the same untapped sources must be able to pay, asked apart (`HoldCost`), never the sum.
      // It is read off the board and the permanents at every decision, as R is, so ramp cast this turn is saved for once it is out. Nothing payable: nothing saved.
      // CEILING: a mana source that ramps without being sacrificed would be withheld and not saved for (its own tap could not pay for it, which the saving does not say). Measured 2026-12-22 over the tagged corpus: 21 cards hold a runnable ramp activation, 11 of them mana sources, and every one of those is sacrificed.
      let resMemo = new Map<string, HeldReserve>();
      /** What was payable as the turn opened is asked of the reserve alone, the saving left out (`payableAtOpen`): the saving is a choice of what to spend on, not mana the arm lacks. */
      let saveOff = false;
      /** The last reading of `reserveNow` with no saving in it, and what it was read of; `resBoard` null: none is kept. */
      const resIds: number[] = [];
      let resN = 0, resBoard: readonly PaySource[] | null = null, resSteps: readonly PayStep[] = [], resAt = 0, resLast: PayStep | undefined, resKept: HeldReserve = NO_RESERVE;
      const holdsNow = (): boolean => { for (const c of game.hand) if (readOf(c).inst) { if (heldSeen === 0) heldSeen = turn; return true; } return false; };
      /** Can `pips` be kept on the hold board `hb` beside the steps the turn has made? SPEED (#1993): before the first step the board's own count is the whole answer. `boardCheck` asks both. */
      const keepable = (pips: readonly (number | "any")[], hb: readonly PaySource[]): boolean => {
        if (!canPayNow(pips, hb)) return false;
        if (ledgerSteps.length === 0 && !boardCheck.on) return true;
        const ok = committedProbe(ledgerSteps, { board: hb, costs: [pips] });
        if (boardCheck.on) { boardCheck.checked++; if (ledgerSteps.length === 0 && !ok) throw new Error(`legacy: a cost of ${pips.length} the board pays alone at T${turn} is not kept before the first step`); }
        return ok;
      };
      const reserveNow = (): Reserve => {
        if (!heldMode) return holdUp;
        // At the end step before our turn nothing is kept back: every untapped source may be spent (owner 2026-12-07), and our untap follows.
        if (stubOn) return NO_RESERVE;
        // One pass over the hand says both what R is made of and whether a held instant is there at all (`holdsNow`'s question): the costs of the held instants (`resIds`), and whether they are those of the last reading.
        let holds = false, nIds = 0, asLast = true;
        for (const c of game.hand) if (readOf(c).inst) { holds = true; const cost = heldCostOf(c); if (!isExtra(c) && cost !== null) { const id = infoOf(cost).id; if (resIds[nIds] !== id) { asLast = false; resIds[nIds] = id; } nIds++; } }
        if (nIds !== resN) { asLast = false; resN = nIds; }
        let saves: Act[] | undefined;
        if (spendOn && acts.length !== 0 && !saveOff && holds) { if (heldSeen === 0) heldSeen = turn; for (const a of acts) if (a.spec.saves && a.spec.cost !== null && ready(a)) (saves ??= []).push(a); }
        if (nIds === 0 && saves === undefined) { resBoard = null; return NO_RESERVE; }
        if (heldSeen === 0) heldSeen = turn;
        const live = ledgerBoard(), at = ledgerSteps.length;
        // The reserve is read off the hold board, which an offer of Treasures does not change (`offer`).
        const board = offered === 0 ? live : offerBase, ver = offered === 0 ? boardVer : offerVer;
        // `again`: what it says, compared below under the checks.
        let again: HeldReserve | undefined;
        // SPEED (#1993): THE LAST READING AGAIN, when nothing it reads has moved: the same costs in the hand, no saving then or now, the same board (a board is one object while it stands), and the same steps (the list, its length and its last step: a list only grows).
        if (asLast && saves === undefined && board === resBoard && ledgerSteps === resSteps && at === resAt && (at === 0 || ledgerSteps[at - 1] === resLast)) {
          if (!opts.memoCheck && !boardCheck.on) { if (resKept.under) underTurn = true; return resKept; }
          again = resKept;
        }
        let key = "";
        for (let i = 0; i < nIds; i++) key += `${resIds[i]},`;
        let k = `${ver}|${ledgerSteps.length}|${key}`;
        if (saves !== undefined) for (const a of saves) k += `+${infoOf(a.spec.cost!).id}`;
        let r = resMemo.get(k);
        if (r === undefined || opts.memoCheck) {
          const was = r;
          const hb = heldBoard(board, true);
          let low = Infinity;
          const costs: HoldCosts[number][] = [];
          const seen: number[] = [];
          for (const c of game.hand) {
            const cost = heldCostOf(c);
            if (!heldInstants.has(c) || isExtra(c) || cost === null) continue;
            // CEILING: a held instant is reserved at its PRINTED mana cost, {X} at 1, less what our permanents take off it now (`cost-reducer.ts`); alternative costs (CR 118.9: Fierce Guardianship, Force of Will) and a card's own "costs less" are not read, so the reserve can be larger than what the player would pay. Waits for CF3.
            const info = infoOf(cost);
            // A cost counts only if the turn's committed steps and it are payable TOGETHER (the Island a {U} step tapped cannot also be the reserve): the spec reads R off the board the steps leave. The whole board paying it alone is the quick no.
            if (cost.total > low || !keepable(info.pips, hb)) continue;
            if (cost.total < low) { low = cost.total; costs.length = 0; seen.length = 0; }
            if (!seen.includes(info.id)) { seen.push(info.id); costs.push(info.pips); }
          }
          let also: readonly (number | "any")[] | undefined;
          let alsoText = "";
          if (saves !== undefined) for (const a of saves) {
            const info = infoOf(a.spec.cost!);
            const sum = also === undefined ? info.pips : [...also, ...info.pips];
            if (!keepable(sum, hb)) break;
            also = sum; alsoText += `+${info.id}`;
          }
          if (costs.length === 0 && also === undefined) r = key === "" ? NO_RESERVE : UNDER_RESERVE;
          else {
            // Held instants in hand and none payable is under-reserved with a saving kept or without.
            const under = costs.length === 0 && key !== "";
            if (seen.length > 1) seen.sort((a, b) => a - b);
            const text = seen.length === 1 && alsoText === "" ? String(seen[0]) : `${seen.join(",")}${alsoText}${under ? "u" : ""}`;
            r = reserveIds.get(text);
            if (r === undefined) {
              const kept: HoldCosts = also === undefined ? costs : costs.length === 0 ? [also] : costs.map((c) => Object.assign(c.slice(), { also }));
              r = { costs: kept, need: Math.min(...kept.map((c) => Math.max(c.length, c.also?.length ?? 0))), free: Math.min(...kept.map((c) => (c.also === undefined && c.every((p) => p === "any" || (p & (COLORLESS - 1)) !== 0) ? c.length : Infinity))), mv: Math.max(costs.length === 0 ? 0 : low, also === undefined ? 0 : also.length), id: reserveIds.size + 1, under };
              reserveIds.set(text, r);
            }
          }
          if (was !== undefined) stale("reserve", k, { id: was.id, costs: was.costs, under: was.under }, { id: r.id, costs: r.costs, under: r.under });
          resMemo.set(k, r);
        }
        // MEMOCHECK: the committed steps replay under the reserve just read (a reserve that refused a step already paid would make every later check fail silently); an empty reserve replays under no hold.
        if (opts.memoCheck) { const bad = replayStamped(ledgerSteps); if (bad !== -1) throw new Error(`legacy: step ${bad} of the committed steps does not replay under the reserve it was decided under, at T${turn}`); }
        if (opts.memoCheck && !committedProbe(ledgerSteps, { board: heldBoard(board, true), costs: r.costs })) throw new Error(`legacy: the committed steps do not replay under the reserve at T${turn} (under ${r.under}, costs ${JSON.stringify(r.costs)}, ${ledgerSteps.length} steps)`);
        if (r.under) underTurn = true;
        if (again !== undefined && again !== r) throw new Error(`legacy: the last reserve read is not the one there is at T${turn}`);
        if (saves !== undefined) resBoard = null; else { resBoard = board; resSteps = ledgerSteps; resAt = at; resLast = ledgerSteps[at - 1]; resKept = r; }
        return r;
      };
      // The same question is asked again after every cast that left the board and the steps as they were (a card too dear stays too dear), so the answer is kept for the board, the steps and the cost it was asked of.
      const asked = new Map<string, boolean>();
      /** SPEED (#1993): THE MOST PIPS ONE MORE PAYMENT CAN HAVE on the board and after the steps as they stand, by the count alone (`committedHeadroom`, with its proof; the hold is left out, so it refuses less). A cost of more is a "no", whatever its colours, and is not asked: that is most of the hand on an early turn.
       *  The board's version and the number of steps name the state, as they do for `asked`. Only under committed taps, which the proof is about. */
      let roomVer = -1, roomSteps = -1, room = 0;
      const counts = committedTaps && !rec && !ccOn;
      const roomNow = (): number => roomOf(ledgerBoard());
      /** SPEED (#1993): no less than `roomNow` and what the Treasures make, read off the count last made where the board is still the one it was made on: each payment since took its pips from that count, for a source tapped takes its units off it and leaves in the pool at most what is not spent. */
      const lateMost = (): number => {
        if (!counts) return NEVER;
        const board = ledgerBoard();
        if (roomVer !== boardVer || roomSteps > ledgerSteps.length) return NEVER;
        let n = room;
        for (let i = roomSteps; i < ledgerSteps.length; i++) n -= ledgerSteps[i]!.pips.length;
        if (boardCheck.on) { boardCheck.checked++; if (committedHeadroom(ledgerSteps, board) > n) throw new Error(`legacy: at most ${n} pip(s) are said to be left at T${turn} after ${ledgerSteps.length} step(s), and the count says more`); }
        return Math.max(0, n) + tokenMana;
      };
      /** The same, for a caller that has just read the board as it stands. */
      const roomOf = (board: PaySource[]): number => {
        if (roomVer !== boardVer || roomSteps !== ledgerSteps.length) { room = committedHeadroom(ledgerSteps, board); roomVer = boardVer; roomSteps = ledgerSteps.length; }
        else if (boardCheck.on && committedHeadroom(ledgerSteps, board) !== room) throw new Error(`legacy: the kept room ${room} at T${turn} after ${ledgerSteps.length} step(s) is stale`);
        return room;
      };
      const over = (pips: number): boolean => counts && pips > roomNow();
      /** SPEED (#1993): is that count the answer itself: a cost of generic mana, nothing kept back, and `headroomSure` (commit.ts)? */
      const countSays = (ci: CostInfo, R: Reserve, board: PaySource[]): boolean => ci.any && (typeof R === "number" ? R <= 0 : R.costs.length === 0) && headroomSure(ledgerSteps, board);
      /** TESTS (`boardCheck`, `memoCheck`): what the whole check says of a cost the count pays. */
      const sureIs = (ci: CostInfo, ok: boolean): void => { settleCheck.sure++; if (!ok) throw new Error(`legacy: a cost of ${ci.pips.length} generic mana that the count pays at T${turn} is not paid after ${ledgerSteps.length} step(s)`); };
      /** The count's "no". `yes`: what the check says of the same payment, asked under `memoCheck` only. */
      const refuse = (yes: boolean): false => { if (yes) throw new Error(`legacy: a payment the count refuses is made at T${turn} (at most ${room} pip(s) after ${ledgerSteps.length} step(s))`); return false; };
      /** SPEED (#1993): THE TURN'S FIRST PAYMENT, asked of the last-step check outright: with no step before it nothing is tapped and the pool is empty, so there is no state to replay and no list of steps to make (`committedPayable` of the one step comes to this call). `boardCheck` asks both. */
      const payFirst = (pips: readonly (number | "any")[], board: readonly PaySource[], hold: readonly PaySource[], R: Reserve): boolean => {
        // A trigger of the land drop may have been paid for before the snapshot asks (`payFor`).
        if (ledgerSteps.length !== 0) return payCheck([...ledgerSteps, { board, pips }], holdArg(hold, R));
        if (!counts || pips.length === 0) return payCheck([{ board, pips }], holdArg(hold, R));
        const ok = lastStepPayable(pips, board, NO_FLOAT, hold, typeof R === "number" ? R : R.costs);
        if (boardCheck.on) { boardCheck.checked++; if (payCheck([{ board, pips }], holdArg(hold, R)) !== ok) throw new Error(`legacy: a first payment asked outright at T${turn} is answered ${ok}`); }
        return ok;
      };
      /** WHAT OF `R` A PAYMENT IS HELD TO: nothing where the Treasures that are not offered pay one of its costs alone. They are on the hold board and on no board a payment is made from, so they stand whatever it taps. */
      const owedOf = (R: Reserve): Reserve => (tokenMana !== offered && typeof R !== "number" && R.free <= tokenMana - offered ? NO_RESERVE : R);
      /** TESTS (`boardCheck`, `memoCheck`): the same question asked outright, the whole reserve kept on the hold board. */
      const wholly = (steps: readonly PayStep[], board: readonly PaySource[], R: Reserve, ok: boolean): boolean => { if (payCheck(steps, holdArg(heldBoard(board, true), R)) !== ok) throw new Error(`legacy: a payment at T${turn} is answered ${ok} with ${tokenMana} Treasure(s), ${offered} offered, and the whole reserve says otherwise`); return ok; };
      /** The units `R` needs that are on the board as it stands, at least: the Treasures not offered are beside it. */
      const needOf = (R: Reserve): number => (typeof R === "number" ? 0 : Math.max(0, R.need - tokenMana + offered));
      /** The hold board of `b` for a check under `R`; where nothing is kept none is read, and none is made. */
      const holdFor = (b: readonly PaySource[], R: Reserve): readonly PaySource[] => ((typeof R === "number" ? R <= 0 : R.costs.length === 0) && direct ? b : heldBoard(b, true));
      /** SPEED (#1993): ONE COST AFTER THE TURN'S STEPS, ON THE BOARD AS IT STANDS, UNDER THE RESERVE `R`: `canAfford`'s question, which the snapshot asks of the same cards as the turn opens (`alone`) and the plain choice of a set of one (`payableSet`), so the three keep one answer.
       *  `R` is the hold-up of the arm or the reserve a decision reads; its number says what it holds (`HeldReserve.id`; 0, nothing). */
      const askOne = (ci: CostInfo, held: Reserve): boolean => {
        const board = ledgerBoard();
        // SPEED (#1993): one place a cost, holding the last state it was asked in and the answer: the turn's phase (`askEra`), the board's version, the steps and the reserve. A state that does not fit goes by the map below.
        const at = ledgerSteps.length, R = owedOf(held);
        if (counts && direct && ci.id < ASK_COSTS && at < 256 && boardVer < 256 && (typeof held === "number" || held.id < 1024)) {
          // The count says no of the cost alone, or of the cost and what is kept (`committedHeadroom`: the units of both come from the pool and the sources not tapped, and the hold board has no other but the Treasures not offered).
          if (ci.pips.length + needOf(held) > roomOf(board)) return boardCheck.on ? wholly([...ledgerSteps, { board, pips: ci.pips }], board, held, false) : false;
          const state = ((askEra * 256 + boardVer) * 256 + at) * 1024 + (typeof held === "number" ? 0 : held.id);
          // With Treasures offered the answers have a place of their own: the board without them is asked again after.
          const askAt = offered === 0 ? askPlain : askOffered, askYes = offered === 0 ? yesPlain : yesOffered;
          const hit = askAt[ci.id] === state;
          if (hit && !boardCheck.on) return askYes[ci.id] === 1;
          // It said no "no" above, and of generic mana with nothing kept it is the whole answer (a Clue's {2}, asked after each of the turn's plays). Under the checks the payment is asked all the same.
          const sure = countSays(ci, R, board);
          if (sure && !boardCheck.on) { askAt[ci.id] = state; askYes[ci.id] = 1; return true; }
          const ok = at === 0 ? payFirst(ci.pips, board, holdFor(board, R), R) : payCheck([...ledgerSteps, { board, pips: ci.pips }], holdArg(holdFor(board, R), R));
          if (sure) sureIs(ci, ok);
          if (hit) { boardCheck.checked++; if (ok !== (askYes[ci.id] === 1)) throw new Error(`legacy: the kept answer of cost ${ci.id} at T${turn} after ${at} step(s) is stale`); }
          askAt[ci.id] = state; askYes[ci.id] = ok ? 1 : 0;
          return boardCheck.on ? wholly([...ledgerSteps, { board, pips: ci.pips }], board, held, ok) : ok;
        }
        if (over(ci.pips.length)) return refuse(opts.memoCheck === true && payCheck([...ledgerSteps, { board, pips: ci.pips }], holdArg(holdFor(board, R), R)));
        // Keyed on the board's CONTENT, not its lengths: the steps before are append-only, so their count identifies them.
        // DIRECT: the board's version in this turn stands for its content and the keepers out (a rebuilt board is asked again).
        // The hold board lists every Treasure, this one the ones offered, so their number is said beside the content.
        // THE RESERVE IS PART OF THE KEY under "held" (it moves with the hand and the board inside a phase); a numeric hold-up is one number for the run and is not.
        const key = `${direct ? `v${boardVer}` : `${keeperKey()}${idOfBoard(board)}${tokenMana === 0 ? "" : `z${tokenMana}`}`}|${ledgerSteps.length}|${ci.id}|r${typeof held === "number" ? 0 : held.id}`;
        let ok = asked.get(key);
        if (ok === undefined || opts.memoCheck) { const was = ok; ok = payCheck([...ledgerSteps, { board, pips: ci.pips }], holdArg(holdFor(board, R), R)); if (was !== undefined) stale("asked", key, was, ok); if (opts.memoCheck && R !== held) wholly([...ledgerSteps, { board, pips: ci.pips }], board, held, ok); if (opts.memoCheck && counts && countSays(ci, R, board)) sureIs(ci, ok); asked.set(key, ok); }
        return ok;
      };
      const canAfford = (mv: number, cost?: Cost | null): boolean => {
        const c = costOf(mv, cost);
        // A COST OF NOTHING SPENDS NO MANA, so the hold-up cannot stop it (owner 2026-12-05; the plain step's `freeFirst` casts it the same way). Under the options only: `castPlain` returned above for the frozen path.
        if (c.total <= 0 && c.pips.length === 0) return true;
        return askOne(infoOf(c), reserveNow());
      };
      // THE COMMIT COUNTER'S SHADOW (`LegacyOptions.commitCounter`): the turn's payments again, made by committed taps. `shTapped` the sources tapped so far, `shPool` the colours of the units they made that no payment has used. Nothing here is read by the game.
      const commitOn = rec && opts.commitCounter === true;
      let shTapped = new Set<string>();
      let shPool: number[] = [];
      const bits = (m: number): number => { let n = 0; for (; m; m &= m - 1) n++; return n; };
      /** The most units one tap of `x` can make, as the colours of each (the variant with the most units). */
      const mostOf = (x: PaySource): number[] => variantsOf(x).reduce((a, v) => (v.length > a.length ? v : a), [] as number[]);
      /** Pay `pips` with committed taps on `board`, keeping `holdUp` makeable from the whole sources left. True and committed, or false and nothing changed. */
      const shadowPay = (board: readonly PaySource[], pips: readonly (number | "any")[]): boolean => {
        const pool = shPool.slice(), tapped = new Set(shTapped);
        const takeUnit = (mask: number | "any"): boolean => {
          let best = -1;
          for (let i = 0; i < pool.length; i++) if ((mask === "any" || (pool[i]! & mask) !== 0) && (best < 0 || bits(pool[i]!) < bits(pool[best]!))) best = i;
          if (best < 0) return false;
          pool.splice(best, 1);
          return true;
        };
        // COMMITTED TAPS, least flexible first (fewest colours, then most units). The hold-up is kept: a candidate whose tap would leave the untapped sources short of it is skipped when another candidate can pay (a committed player keeps a Sol Ring up and taps the Forests).
        // TWO OPTIMISTIC BIASES, both toward fewer refusals (so the count is a floor): the colour of a unit is chosen at the spend, not at the tap (a unit of a multi-colour source can be any colour it makes), and after a refusal the shadow goes on with the next payment as if the refused one had been paid.
        const leftCap = (without: PaySource): number => holdOf(board.filter((x) => !temps.includes(x) && !tapped.has(x.key) && x !== without), 0).reduce((n, x) => n + mostOf(x).length, 0);
        const tapFor = (mask: number | "any"): boolean => {
          const cands = board.filter((x) => !tapped.has(x.key) && mostOf(x).length > 0 && (mask === "any" || variantsOf(x).some((v) => v.some((u) => (u & mask) !== 0))));
          cands.sort((a, b) => bits(a.colors) - bits(b.colors) || mostOf(b).length - mostOf(a).length);
          const pick = holdUp > 0 ? (cands.find((x) => leftCap(x) >= holdUp) ?? cands[0]) : cands[0];
          if (pick === undefined) return false;
          tapped.add(pick.key);
          // The variant that has a unit of the colour wanted and, of those, the most units.
          const vs = variantsOf(pick).filter((v) => mask === "any" || v.some((u) => (u & mask) !== 0));
          pool.push(...vs.reduce((a, v) => (v.length > a.length ? v : a)));
          return true;
        };
        const coloured = pips.filter((p): p is number => p !== "any").sort((a, b) => bits(a) - bits(b));
        for (const m of coloured) if (!takeUnit(m) && !(tapFor(m) && takeUnit(m))) return false;
        for (let k = pips.length - coloured.length; k > 0; k--) if (!takeUnit("any") && !(tapFor("any") && takeUnit("any"))) return false;
        if (holdUp > 0) {
          const left = holdOf(board.filter((x) => !temps.includes(x) && !tapped.has(x.key)), 0);
          if (left.reduce((n, x) => n + mostOf(x).length, 0) < holdUp) return false;
        }
        for (const k of tapped) shTapped.add(k);
        shPool = pool;
        return true;
      };
      const paidCost = (mv: number, cost?: Cost | null): void => {
        const c = costOf(mv, cost);
        if (c.total <= 0) return;
        if (commitOn && !shadowPay(ledgerBoard(), infoOf(c).pips)) e2.commitRefused++;
        pushStep(ledgerBoard(), infoOf(c).pips);
      };
      /** The mana of a spell is paid; one with a cost beside it under the hold board that cost will leave (`holdAfter`). */
      const paid = (c: DeckSlot): void => {
        const x = anyExtra ? fxOf(c).extra : undefined;
        if (x == null) { paidCost(c.manaValue, c.cost); if (yardOn) aimSpell(c); return; }
        owed = heldMode ? reserveNow() : null;
        stampHold = holdAfter(x);
        if (stampHold !== null) stampR = owed;
        paidCost(c.manaValue, c.cost);
        stampR = null; stampHold = null;
        if (yardOn) aimSpell(c);
      };
      /** A PERMANENT GIVEN UP FOR A COST CAN FEED A SOURCE THE HELD ANSWER NEEDS (Gaea's Cradle counts the Memnite; a gate asks for three artifacts). The hold board as it stands once the permanents of `x` are gone, or null when nothing is held back or it is the board as it stands. Free for a deck without both: no counted or gated source out, or no reserve, and nothing is built. The payment is then judged and its taps chosen on that board, so the answer stays payable or the cost is not paid.
       *  Only what the pilot would give up (`victimsOf`) is asked: another choice of victim is not tried. A TREASURE IS ITSELF MANA THE ANSWER MAY NEED, so one given up is off the hold board. SO ARE THE ONES OFFERED for the mana (`offer`), all of which are sacrificed for it: elsewhere the fewest are offered and none is left over to be kept, but here one offered may be what leaves a card and no Treasure to be given up, and it would pay for nothing and be counted as kept. `src`: the permanent whose ability it is, which takes a card only with an empty hand, and a token at any time. */
      const holdAfter = (x: ExtraCost, src: Bf | null = null): readonly PaySource[] | null => {
        if (!heldMode || x.sacrifice === undefined || landCost(x) || (boardGates.length === 0 && scaleLive === 0 && tokenMana === 0)) return null;
        const R = reserveNow();
        if (typeof R === "number" || R.costs.length === 0) return null;
        const { tokens, cards } = victimsOf(x, src), eaten = tokens.reduce((n, r) => n + (MANA_KINDS.has(r.kind) ? 1 : 0), 0), h = tokens.length - eaten + cards.length === 0 ? null : holdWithout(cards, tokens);
        if (offered + eaten === 0) return h;
        const off = new Set(manaTokens(0, offered + eaten).map((y) => y.key));
        return stableBoard((h ?? heldBoard(ledgerBoard(), true)).filter((y) => !off.has(y.key)));
      };
      /** The hold board as it stands without `gone`, or null when it is the same sources. A LAND among them keeps its place (its key is in the turn's payments, and as many come back, so a count of lands does not fall) and gives up what it does for the others: its own type in a count, its colour fixing. */
      const holdWithout = (gone: readonly Bf[], tokens: readonly TokenRow[] = []): readonly PaySource[] | null => {
        const now = ledgerBoard(), was = perms, wasLands = lands, acc = scaleAcc.slice();
        perms = perms.slice();
        for (const p of gone) if (p.perm !== undefined) perms.splice(perms.indexOf(p.perm), 1);
        for (const r of tokens) { const q = tokenPerms.get(r.kind); if (q !== undefined) perms.splice(perms.lastIndexOf(q), 1); }
        if (gone.some((p) => p.land?.fixer !== undefined)) lands = lands.map((l) => { if (!gone.some((p) => p.land === l)) return l; const { fixer: _f, ...rest } = l; return rest; });
        // The kept counts are of the permanents that are out: these boards are counted from scratch.
        scaleAcc.fill(-1);
        const after = buildBoard();
        perms = was; lands = wasLands;
        for (let k = 0; k < acc.length; k++) scaleAcc[k] = acc[k]!;
        return sameBoard(after, now) ? null : heldBoard(stableBoard(after), true);
      };
      /** THE TURN'S PAYMENTS WITH THEIR TAPS: under "held" every step carries them; the greedy arm stamps none, so they are worked out as every check replays them (`stampStep` with nothing kept). Null under any other hold-up, whose taps follow the check that asks. */
      const stamped = (): HeldStep[] | null => {
        if (heldMode) return ledgerSteps;
        if (holdUp !== 0) return null;
        const out: HeldStep[] = [];
        for (const s of ledgerSteps) out.push(s.pips.length === 0 ? s : stampStep(out, s.board, s.pips, s.board, []));
        return out;
      };
      /** A LAND GIVEN UP (Harrow, Crop Rotation; owner ruling 2026-12-23, item 1): one already tapped for mana this turn, so what it would still have made this turn is nothing, a basic before any other, and among those the sacrifice choice every clause makes. `steps`: the turn's payments with their taps, the spell's own among them. One tapped for an ability's {T} made no mana and is kept. A land that can itself make more than one mana is never given up (session reading of the ruling's "basics first"; a tap bonus of another permanent is not the land's own).
       *  CEILING: the choice is among the lands already tapped, so a nonbasic that makes one mana can go while an untapped basic stands. Measured 2026-12-23 over the 277 decks (both arms x 100 games): 17 of 383 lands given up (Exotic Orchard, Mossfire Valley, Haunted Mire, Command Tower and three more). */
      const landsPaid = (f: SubjectFilter, n: number, steps: readonly HeldStep[], keep?: ReadonlySet<DeckSlot>): Bf[] => {
        const tapped = new Set<string>(), out: Bf[] = [];
        for (const s of steps) if (s.pips.length > 0) for (const k of s.taps?.tapped ?? []) tapped.add(k);
        let from = game.battlefield.filter((p) => p.land !== undefined && !p.tapped && !bigLands.has(p.card!) && keep?.has(p.card!) !== true && tapped.has(landKey(lands.indexOf(p.land))) && objectSatisfies(f, factsAs(p.card!, null)));
        while (out.length < n && from.length > 0) {
          const basics = from.filter((p) => p.land!.basic), pool = basics.length > 0 ? basics : from, p = pool.length === 1 ? pool[0]! : chooseSacrifice(pool);
          out.push(p); from = from.filter((q) => q !== p);
        }
        return out;
      };
      /** UP TO `n` OF THE LANDS TAPPED FOR MANA THIS TURN ARE UNTAPPED (Frantic Search), those that make the most first: each can make its mana once more this turn.
       *  CEILING: that mana floats from then on, as a ritual's does, so it pays for the rest of the turn and for no answer held up after it, and the spell itself is cast only for mana the answer can spare. Nothing at the end step before our turn, when they untap all the same. */
      let freed: { key: string; land: OnBoardLand }[] = [];
      /** Can it be cast once the clause that is resolving has untapped its lands (`dueUntap`)? */
      const affordsSoon = (c: DeckSlot): boolean => {
        if (dueUntap === 0) return canAfford(c.manaValue, c.cost);
        const was = temps, wasPool = pool, wasFreed = freed;
        temps = was.slice(); freed = freed.slice();
        untapLands(dueUntap);
        const ok = canAfford(c.manaValue, c.cost);
        temps = was; pool = wasPool; freed = wasFreed;
        boardStale();
        return ok;
      };
      untapLands = (n): void => {
        if (stubOn) return;
        const tapped = new Set((stamped() ?? []).flatMap((s) => (s.pips.length > 0 ? s.taps?.tapped ?? [] : []))), ours = new Set(lands.map((_, i) => landKey(i)));
        // The turn before this one left its floating mana behind, and the names of it with it.
        if (!temps.some((x) => x.key.startsWith("u"))) freed = [];
        // One whose mana floats still was untapped and not tapped again, so it is no land to untap now.
        const still = new Set(freed.flatMap((x) => (!tapped.has(x.key) && temps.some((y) => y.key === x.key) && lands.includes(x.land) ? [landKey(lands.indexOf(x.land))] : [])));
        const from = ledgerBoard().filter((x) => tapped.has(x.key) && ours.has(x.key) && !still.has(x.key)).sort((a, b) => unitsMax(b) - unitsMax(a) || bits(b.colors) - bits(a.colors)).slice(0, n);
        for (const x of from) { const key = `u${freed.length}`; freed.push({ key, land: lands[Number(x.key.slice(1))]! }); temps.push({ ...x, key }); pool += unitsMax(x); }
        if (countCheck.on) for (const l of lands) { const two = freed.filter((x) => x.land === l && !tapped.has(x.key)); if (two.length > 1) throw new Error(`legacy: a land untapped at T${turn} and not tapped since is untapped again`); }
        if (from.length > 0) boardStale();
      };
      const colourCosts = new Map<string, Cost>();
      mostColours = (c) => {
        const cost = c.cost;
        if (cost === null) return undefined;
        for (let n = 5; n > 0; n--) for (let set = 1; set < 32; set++) {
          // The printed pips are of colours of the set, and each colour of it beside theirs takes one of the rest.
          if (bits(set) !== n || cost.pips.some((p) => (p & set) === 0)) continue;
          let own = 0;
          for (const p of cost.pips) own |= p & set;
          const more = [1, 2, 4, 8, 16].filter((b) => (set & b) !== 0 && (own & b) === 0);
          if (more.length > cost.total - cost.pips.length) continue;
          const key = `${c.name}:${set}:${cost.total}`;
          let paidAs = colourCosts.get(key);
          if (paidAs === undefined) colourCosts.set(key, (paidAs = { total: cost.total, pips: [...cost.pips, ...more] }));
          if (canAfford(c.manaValue, paidAs)) return { n, cost: paidAs };
        }
        return undefined;
      };
      let landN = 0;
      giveLand = (f, keep) => {
        const p = landsPaid(f, 1, stamped() ?? [], keep)[0];
        if (p !== undefined) renameGone(p, `y${landN++}`);
        return p;
      };
      /** Will a land that paid for `c` or for something before it be there to give up, and does the held answer stay payable without it? The spell's own payment is made as `pushStep` will make it. */
      const landReady = (c: DeckSlot, x: ExtraCost): boolean => {
        const before = stamped(), s = x.sacrifice!;
        if (before === null || c.cost === null) return false;
        const R = reserveNow(), costs = typeof R === "number" ? [] : R.costs, board = ledgerBoard(), pips = infoOf(c.cost).pips;
        const steps = c.cost.total <= 0 ? before : [...before, stampStep(before, board, pips, heldMode ? heldBoard(board, true) : board, costs)];
        if (steps.length > 0 && steps[steps.length - 1]!.pips.length > 0 && steps[steps.length - 1]!.taps === undefined) return false;
        const gone = landsPaid(s.filter, s.n, steps);
        if (gone.length < s.n) return false;
        if (costs.length === 0) return true;
        const h = holdWithout(gone);
        return h === null || committedProbe(steps, holdArg(h, R));
      };
      /** The reserve the payment being made was asked under (`reserveKept`). */
      let owed: Reserve | null = null;
      reserveKept = () => owed === null || typeof owed === "number" || owed.costs.length === 0 || committedProbe(ledgerSteps, holdArg(heldBoard(ledgerBoard(), true), owed));
      staysPayable = (c, x) => { if (landCost(x)) return landReady(c, x); const h = holdAfter(x); return h === null || payCheck(c.cost === null || c.cost.total <= 0 ? ledgerSteps : [...ledgerSteps, { board: ledgerBoard(), pips: infoOf(c.cost).pips }], holdArg(h, reserveNow())); };
      // SPEED (E5b T8): `payableAtOpen`'s three helpers (`boardWith`, `askWith`, `alone`) are made once per run, here, not once per turn (under tsx's `keepNames` every named closure made is also a `defineProperty`); what they shared as the snapshot's locals (its board, the boards `boardWith` made and the answers asked on them) they read through the block's `let`s, which `payableAtOpen` sets anew as it opens.
      // `payableAtOpen` is not re-entered, so one set serves it; the two collections are emptied when a snapshot used them, not made anew.
      let paoBoard: PaySource[] = [];
      const paoWithPerm = new Map<Perm, PaySource[]>();
      /** The distinct boards `boardWith` made in this snapshot, and the answers asked with one of them as the hold board: the cost, which board pays, the hold board (its place in `paoWithBoards`) and the reserve say it all. */
      const paoWithBoards: PaySource[][] = [];
      let paoAloneWith: Map<string, boolean> | undefined;
      /** The board as it stands with `perm` on it, as the plain step's `boardAfter` builds it: the hold-up of a PLAIN spell is asked of the board AFTER the spell enters, so a permanent a board gate counts can turn a gated source on and pay the reserve. The real `perms` and board memo are left as they were. */
      const boardWith = (perm: Perm): PaySource[] => {
        if (!helpsPerm(perm)) return paoBoard;
        let out = paoWithPerm.get(perm);
        if (out !== undefined) return out;
        // Built beside the real board's memo, which is left as it was (the board, the permanents and the hold-up are the same for every question of this snapshot).
        const n = perms.length, gates = direct ? shutGates() : undefined;
        perms.push(perm);
        const asIs = gates !== undefined && opensNone(gates);
        if (!asIs) out = buildBoard();
        perms.length = n;
        if (asIs) { paoWithPerm.set(perm, paoBoard); return paoBoard; }
        out = out!;
        // The permanent turned no gate: the board is the board as it stands (the same sources), and is asked as that one.
        if (direct && sameBoard(out, paoBoard)) out = sameAs(out, paoBoard);
        else {
          // The same sources as the board another permanent of this snapshot made (#2027: every Elf in hand raises an Elf count by one) is that board: one object, so the answers asked on it are kept once (`paoAloneWith`).
          let known: PaySource[] | undefined;
          if (direct) for (const b of paoWithBoards) if (sameBoard(out, b)) { known = b; break; }
          if (known !== undefined) out = sameAs(out, known); else { out = stableBoard(out); paoWithBoards.push(out); }
        }
        paoWithPerm.set(perm, out);
        return out;
      };
      const askWith = (ci: { id: number; pips: readonly (number | "any")[] }, onBoard: readonly PaySource[], holdBoard: readonly PaySource[], hb: readonly PaySource[], reserve: Reserve): boolean => {
        const w = paoWithBoards.indexOf(holdBoard as PaySource[]);
        // A hold board `boardWith` did not make is asked outright, as every such question was.
        if (w < 0) return payFirst(ci.pips, onBoard, hb, reserve);
        const k = `${ci.id}|${onBoard === paoBoard ? 0 : 1}|${w}|${typeof reserve === "number" ? reserve : `r${reserve.id}`}`;
        let v = (paoAloneWith ??= new Map()).get(k);
        if (v === undefined) { v = payFirst(ci.pips, onBoard, hb, reserve); paoAloneWith.set(k, v); }
        return v;
      };
      const alone = (c: Cost | null | undefined, reserve: Reserve, enters?: Perm | null, on?: readonly PaySource[]): boolean => {
        if (!c) return false;
        // A COST OF NOTHING spends nothing, so the reserve is not touched: payable whatever the board (the plain step casts it the same way, `freeFirst`; the ledger would ask the board for the hold-up even so).
        if (c.total <= 0 && c.pips.length === 0) return true;
        const onBoard = on ?? paoBoard;
        const ci = infoOf(c);
        // The snapshot opens before any payment but those of the land drop's triggers, which `roomNow` counts, so on its own board the count is the one of the state (`roomNow`), whatever the hold board.
        if (direct && counts && onBoard === paoBoard && ci.pips.length > roomOf(paoBoard)) return false;
        const holdBoard = enters ? boardWith(enters) : onBoard;
        // THE BOARD AS IT STANDS, WITH THE ARM'S OWN HOLD: the question `canAfford` asks a moment later (no ritual mana is out as the turn opens, so the hold board is the same).
        const asOne = onBoard === paoBoard && holdBoard === onBoard && (typeof reserve !== "number" || reserve === holdUp);
        if (direct && asOne) return askOne(ci, reserve);
        // THE KEY IS WHAT THE VERDICT READS: the board paid from, the hold board AFTER `holdOf` took the floating mana off it (which sources float depends on the game, `isFloating` reads the dork and rock tables), the reserve and the cost.
        const hb = heldBoard(holdBoard, false);
        if (direct) {
          // Within this snapshot the board, the standing board and the hold boards are fixed, so the cost, the reserve and which of the two boards pays say it all; a hold board a permanent changed is asked outright.
          if (typeof reserve !== "number") {
            if (holdBoard !== onBoard) return askWith(ci, onBoard, holdBoard, hb, reserve);
            // The reserve is one for the whole snapshot (`aloneNow` is cleared with it), so it is not in the key; which board pays and the cost are.
            const hk = `${ci.id}|${onBoard === paoBoard ? 0 : 1}`;
            let hv = aloneHeld.get(hk);
            if (hv === undefined) { hv = payFirst(ci.pips, onBoard, hb, reserve); aloneHeld.set(hk, hv); }
            return hv;
          }
          if (holdBoard !== onBoard) return askWith(ci, onBoard, holdBoard, hb, reserve);
          if (!(reserve >= 0 && reserve < 64 && Number.isInteger(reserve))) return payFirst(ci.pips, onBoard, hb, reserve);
          const k = (ci.id * 64 + reserve) * 2 + (onBoard === paoBoard ? 0 : 1);
          let v = aloneNow.get(k);
          if (v === undefined) { v = payFirst(ci.pips, onBoard, hb, reserve); aloneNow.set(k, v); }
          return v;
        }
        // The same key as a number where it fits (two board numbers, the reserve, the cost's): it does, for every deck measured.
        if (ledgerSteps.length !== 0) return payCheck([...ledgerSteps, { board: onBoard, pips: ci.pips }], holdArg(hb, reserve));
        const idA = idOfBoard(onBoard), idB = idOfBoard(hb);
        const key: number | string = typeof reserve !== "number" ? `${idA}|h${idB}|r${reserve.id}|${ci.id}` : idA < 65536 && idB < 65536 && reserve >= 0 && reserve < 64 && Number.isInteger(reserve) && ci.id < 8192 ? ((idA * 65536 + idB) * 64 + reserve) * 8192 + ci.id : `${idA}|h${idB}|${reserve}|${ci.id}`;
        let ok = dnMemo.get(key);
        if (ok === undefined || opts.memoCheck) {
          const was = ok;
          if (dnMemo.size > 20_000) dnMemo.clear();
          ok = payCheck([{ board: onBoard, pips: ci.pips }], holdArg(hb, reserve));
          if (was !== undefined) stale("do-nothing", String(key), was, ok);
          dnMemo.set(key, ok);
          if (opts.memoCheck && ((asOne && askOne(ci, reserve) !== ok) || (ok && onBoard === paoBoard && over(ci.pips.length)))) throw new Error(`legacy: the snapshot at T${turn} says ${ok} of a cost and the turn's own question says otherwise`);
        }
        return ok;
      };
      /** Can this held card be paid for from `on`, a board with our Treasures on it? */
      const heldPays = (c: DeckSlot, on: readonly PaySource[]): boolean => { const cost = heldCostOf(c); return cost !== null && payFirst(infoOf(cost).pips, on, on, 0); };
      // EVERYTHING THE TURN COULD PAY FOR, each read ALONE on the board as it stands (`doNothing`, spec D1 3.4). A card whose cost is null is not payable; a non-held thing is paid from what the hold-up leaves, a held card per `HELD_PAYS_FROM_RESERVE`.
      // The commander counts while it is in the command zone (a mana-making one is a hand card until it is cast), and every activation the sim reads: an engine's, and an investment's.
      // `waits` (`ActSpec.waits`): ramp the main phase will leave for the end step is payable ABOVE the reserve. With nothing played it is cracked there, which is a play of this turn; ramp only the reserve could pay is not (owner 2026-11-29).
      const payableAtOpen = (): { any: boolean; held: boolean; heldBits: number; standingHeld: DeckSlot[]; other: string[]; commander: boolean; ritual: boolean; cards: number; activations: number; waits: boolean; /** A card is payable that is kept on purpose: a wheel, for the end of the turn's plays (`castAfter`), or a draw that would draw too little (`LEAST`). */ wheel: boolean } => {
        const board = ledgerBoard();
        if (aloneNow.size !== 0) aloneNow.clear();
        if (aloneHeld.size !== 0) aloneHeld.clear();
        saveOff = true;
        let waits = false, wheel = false;
        const waiting = spendOn && holdsNow();
        const HR = reserveNow();
        paoBoard = board; if (paoWithPerm.size !== 0) paoWithPerm.clear(); if (paoWithBoards.length !== 0) paoWithBoards.length = 0; paoAloneWith = undefined;
        const heldReserve: Reserve = HELD_PAYS_FROM_RESERVE ? 0 : HR;
        // THE SAME HELD CARDS ON THE UNTAPPED PERMANENTS ALONE, mana a landfall trigger made left out (it floats and is gone by the end of the turn, CR 106.4): what the end-of-turn count can still see (bits 4 and 8).
        const bare = endBoard(board), standing = stableBoard(bare);
        // A held card may be paid with our Treasures; what is not held is asked without them, as the turn is planned. The two boards with them are made for the first held card asked.
        let full: readonly PaySource[] | null = null, fullStanding: readonly PaySource[] = standing;
        let held = false, ritualPayable = false, heldBits = 0;
        // HOW MANY of the payable things are cards (a held card, a plain or other card, a commander) and how many activations, for `landsInHand` (spec D1 3.7: C(T)); the booleans above are what these add up to.
        let nCards = 0, nActs = 0, nRitSpells = 0;
        const standingHeld: DeckSlot[] = [];
        const other: string[] = [];
        // Does the hand hold a ritual that is not held? Without one the ritual search below has nothing to look at.
        let handRitual = false;
        for (const c of game.hand) {
          if (onlyLand(c) || isExtra(c)) continue;
          // ONE LOOKUP A CARD (a deck with no fixer, ritual, tutor or draw looks none up): the card's ritual, tutor, fixer and draw.
          const fx = fxOf(c);
          if (fx.extra !== undefined && !(extraReady(c, fx.extra) && staysPayable(c, fx.extra!))) continue;
          // Kept for the end of the turn's plays on purpose (`castAfter`), or until it draws enough (`LEAST`): payable, a card of C(T) like any other, but no policy gap, so `other` does not name it.
          if (fx.after !== undefined || (fx.least !== undefined && !enough(c))) { if (alone(c.cost, HR)) { wheel = true; nCards++; } continue; }
          const special = !!(fx.accel || fx.draw);
          if (RITUAL_NOT_PAYABLE_ALONE && fx.held === undefined && fx.ritual !== undefined) { handRitual = true; if (alone(c.cost, HR)) ritualPayable = true; continue; }
          if (fx.held !== undefined && tokenMana !== 0 && full === null) { full = stableBoard(plusTokens(board)); fullStanding = bare === board ? full : stableBoard(holdTokens(bare)); }
          if (fx.held !== undefined) { const cost = heldCostOf(c); if (full === null ? alone(cost, heldReserve) : heldPays(c, full)) { held = true; nCards++; heldBits |= fx.held === "answer" ? 1 : 2; if (full === null ? alone(cost, heldReserve, undefined, standing) : fullStanding === full || heldPays(c, fullStanding)) { heldBits |= fx.held === "answer" ? 4 : 8; standingHeld.push(c); } } }
          // A PLAIN spell is asked for its hold-up on the board after it enters (the plain step's `boardAfter`); every other step asks the board as it stands (`canAfford`).
          else if (alone(c.cost, HR, !special && fx.tutor === undefined && !fx.fixer && fx.extra === undefined ? permAt(c) ?? undefined : undefined)) { other.push(c.name); nCards++; }
        }
        for (const x of liveActivations()) {
          if (x.act !== undefined ? canUse(x.act, true) : alone(x.cost, HR)) { other.push(x.label); nActs++; if (waiting && x.act?.spec.waits === true) waits = true; }
        }
        // An ability that wheels is on no list of `liveActivations` before the turn's end (`countedReady`); payable, it is counted as every activation is, and not named either.
        if (afterOn) { wheeling = "any"; for (const a of acts) if (a.spec.def.wheel === true && canUse(a)) { wheel = true; nActs++; } wheeling = false; }
        let commander = false;
        const cmds = liveCommanders();
        let nCmd = 0;
        // A commander the plain step casts (not a hand card) is asked for its hold-up on the board AFTER it enters, as a plain spell is (unit 4.5e): a permanent a board gate counts can turn a gated source on and pay the reserve.
        for (const e of cmds) if (alone(e.cost, HR, !isExtraAccel(e) ? permAt(e) ?? undefined : undefined)) { if (anyXCommander && fxRaw(e).after !== undefined) wheel = true; else commander = true; nCmd++; }
        // RITUAL MANA FOR WHAT THE PLAIN STEP DOES NOT BUY (see `RITUAL_NOT_PAYABLE_ALONE`): every set of net-gain rituals in hand and every order of one, as `burstFits` asks it of the commander -- the rituals paid in turn from the board and the mana the ones before them made, the target
        // last against the board and all it made -- so the counter considers whatever ritual set and order the plain step itself would.
        // A deck with no ritual never has one in hand, so none of this is set up for it (`boardCheck`, tests: the hand is looked at all the same and must hold none).
        if (boardCheck.on && !anyRitual) { boardCheck.checked++; if (game.hand.some((c) => fxRaw(c).ritual !== undefined)) throw new Error(`legacy: a deck read as having no ritual holds one in game.hand at T${turn}`); }
        if (RITUAL_NOT_PAYABLE_ALONE && anyRitual) {
          const rits = !handRitual ? [] : game.hand.filter((c) => {
            if (c.isLand || isExtra(c) || heldOf(c) !== undefined || c.cost === null) return false;
            const r = ritualAt(c);
            return r !== undefined && addsOfRitual(r, turn).length > c.manaValue - offNow(c);
          });
          const addsOf = (r: DeckSlot): number[] => addsOfRitual(ritualAt(r)!, turn);
          const subsets: number[][] = [[]];
          for (let i = 0; i < rits.length; i++) for (const sub of subsets.slice()) subsets.push([...sub, i]);
          subsets.sort((x, y) => x.length - y.length);
          const reached = new Map<string, DeckSlot[] | null>();
          /** The rituals (in the order found) whose mana pays `target`, or null. */
          const reaches = (target: Cost | null | undefined, enters?: Perm | null, own: string | null = null): DeckSlot[] | null => {
            if (!target || rits.length === 0) return null;
            // The hold-up of a PLAIN spell is asked of the board AFTER the spell enters (as `alone` and the plain step's `boardAfter` do); every other target is asked of the board as it stands.
            const holdBoard = enters ? boardWith(enters) : board;
            // SPEED (#1993): what the snapshot holds fixed (its board, the reserve, the rituals of the hand, the keepers out) is not in the key: `reached` goes with the snapshot.
            const key = `${holdBoard === board ? "" : `h${contentOf(holdBoard)}|`}${own === null ? "" : `own ${own}|`}${infoOf(target).id}`;
            const known = reached.get(key);
            if (known !== undefined && !opts.memoCheck) return known;
            const born = (i: number): PaySource[] => addsOf(rits[i]!).map((colors, k) => ({ key: `dn${i}.${k}`, mana: 1, colors }));
            const tp = payPips(target.total, target.pips);
            let out: DeckSlot[] | null = null;
            for (const R of subsets) {
              if (R.length === 0) continue;
              const items = R.map((i) => ({ i, ritual: true, helps: false }));
              const pays = (order: readonly { i: number }[]): boolean => {
                const steps: PayStep[] = own === null ? ledgerSteps.slice() : [...ledgerSteps, tapStep(board, own)];
                let b: PaySource[] = board;
                for (const x of order) { steps.push({ board: b, pips: payPips(rits[x.i]!.cost!.total, rits[x.i]!.cost!.pips) }); b = [...b, ...born(x.i)]; }
                return payCheck([...steps, { board: b, pips: tp }], holdArg(holdTokens(holdOf(holdBoard, holdUp)), HR));
              };
              // The turn's own steps are left out: it asks less, and only ever says no (`pays` answers).
              const relaxed = (set: readonly { i: number }[]): boolean => {
                const b = [...board, ...set.flatMap((x) => born(x.i))];
                return payCheck([...(own === null ? [] : [tapStep(board, own)]), ...set.map((x) => ({ board: b, pips: payPips(rits[x.i]!.cost!.total, rits[x.i]!.cost!.pips) })), { board: b, pips: tp }], holdArg(holdTokens(holdOf(holdBoard, holdUp)), HR));
              };
              const found = orderedPayable(items, pays, relaxed);
              if (found) { out = found.map((x) => rits[x.i]!); break; }
            }
            if (known !== undefined) stale("ritual reach", key, known?.map((r) => r.name) ?? null, out?.map((r) => r.name) ?? null);
            reached.set(key, out);
            return out;
          };
          const label = (rs: DeckSlot[]): string => rs.map((r) => r.name).join(" + ");
          if (rits.length > 0) {
            for (const c of game.hand) {
              if (onlyLand(c) || isExtra(c)) continue;
              const fx = fxOf(c);
              if (fx.held !== undefined || fx.ritual !== undefined || (fx.extra !== undefined && !extraReady(c, fx.extra))) continue;
              if (!(fx.accel || fx.draw !== undefined || fx.tutor !== undefined || fx.fixer) || alone(c.cost, HR)) continue;
              const r = reaches(c.cost);
              if (r) { other.push(`${label(r)} -> ${c.name}`); nCards++; }
            }
            // PLAIN SPELLS ONLY A RITUAL PAYS FOR (`landsInHand`'s C(T) only; owner 2026-12-05: a ritual counts when its mana is used): the spell and the rituals that reach it are cards of C(T), and nothing else reads them -- `other`, the booleans and the do-nothing series are as they were.
            const ritCards = new Set<DeckSlot>();
            for (const c of game.hand) {
              if (c.isLand || isExtra(c)) continue;
              const fx = fxOf(c);
              if (fx.held !== undefined || fx.accel !== null || !fx.plain) continue;
              const q = permAt(c) ?? undefined;
              if (alone(c.cost, HR, q)) continue;
              const r = reaches(c.cost, q);
              if (r) { nRitSpells++; for (const x of r) ritCards.add(x); }
            }
            nRitSpells += ritCards.size;
            for (const x of liveActivations()) {
              // An activation of a source on the board pays with its own tap made first, as `canUse` asks it.
              const own = x.act === undefined ? null : actKey(x.act);
              if (x.act !== undefined ? canUse(x.act, true) : alone(x.cost, HR)) continue;
              const r = reaches(x.cost, undefined, own);
              if (r) { other.push(`${label(r)} -> ${x.name} (${x.kind})`); nActs++; }
            }
            for (const e of cmds) { const enters = !isExtraAccel(e) ? permAt(e) ?? undefined : undefined; if (!alone(e.cost, HR, enters) && reaches(e.cost, enters)) { commander = true; nCmd++; } }
          }
        }
        saveOff = false;
        return { waits, wheel, any: held || other.length > 0 || commander || wheel, held, heldBits, standingHeld, other, commander, ritual: ritualPayable, cards: nCards + nCmd + nRitSpells, activations: nActs };
      };
      // A LAND MAY BE PLAYED ANY TIME IN YOUR MAIN PHASE (CR 305.1, 505.6b), so under `castPlainSpells` a turn whose land drop was unused (nothing to play when it opened) plays a land that reaches the hand later in the turn -- a land-to-hand spell's, a draw's --
      // as soon as the cards that can put one there have been cast, with the same chooser as the opening drop. It follows the opening drop and the count point of `landsInHand` / `doNothing` (the hand as the turn opened, after the opening drop): a land dropped here is on the board
      // before the next turn's count and is not in this turn's. The frozen path has one drop, at the top.
      /** The land is played once the cards exiled first are seen (`exileFirst`). */
      let dropWaits = false;
      const lateDrop = (): boolean => {
        // No land is played at the end step before our turn (CR 305.1: a main phase of ours).
        if (stubOn || dropWaits || game.landsPlayed >= game.landsAllowed || !game.hand.some((c) => c.isLand)) return false;
        const before = production();
        if (!dropLand()) return false;
        pool += production() - before;
        return true;
      };
      const castAccelerants = (): void => { for (;;) {
        // A HELD CARD IS NEVER CAST (#1973, D1 P5, P6), whatever else it does; `held` is set only under the options, so the frozen path never sees it. Equal mana value: `tiePick`.
        // At the end step before our turn: the ramp that may be cast there, and one card a call (`stubPhase` looks again from the top).
        let best = stubOn ? choices.chooseCheapest(lateRamp) : choices.chooseAccelerant(canAfford);
        // NOTHING MORE IS AFFORDABLE: a land that reached the hand this turn may be played now (once: `lateDrop` has its own guard), and it may make an accelerant payable that the loop has already passed over.
        if (best < 0) { if (lateDrop()) continue; if (treasureOn) best = withTreasure(() => choices.chooseAccelerant(canAfford), IS_ACCEL); if (best < 0) break; }
        const cast = game.hand.splice(best, 1)[0];
        plays++;
        pool -= spent(cast);
        const landsWere = lands.length;
        paid(cast);
        if (anyExtra && fxOf(cast).extra !== undefined) payExtra(cast);
        // THE SPELL IS CAST (CR 601.2i): on the stack, its cast triggers above it, and when all players pass it resolves (CR 405.5).
        putOnStack(stk, OBJ_SPELL, FX_NONE, cast);
        onCast(cast);
        if ((stk.pendN | stk.sbaDirty) !== 0) priority(stk, stackHooks);
        resolveTop(stk, cast);
        const castFx = fxOf(cast);
        const a = castFx.accel!;
        const castDef = deckDefs.of.get(cast)!;
        const cm = castDef.manaAbilities[0]!;
        const tapTrigger = castDef.triggeredMana[0];
        const landTrigger = landfallTriggerOf(castDef)?.effect;
        // THE CAST CARD ENTERS when it is a permanent or brings a row to a view (a fetch spell that is neither is a sorcery: it resolves and leaves, and what it fetches enters below). Its mana is priced once it stands on the board.
        const bf = permanent(cast, turn, false);
        if (castDef.statics.length > 0) bf.stat = { turn, fixer: castDef.statics[0]! };
        if (castDef.perm) bf.perm = castDef.perm;
        let mana = 0;
        const price = (): void => {
        const scaleRead = scaleDefs.get(cast);
        mana = scaleRead !== undefined ? scaleNow(scaleRead) : produced(cm.output, lands, perms, turn, turn, game.landsPlayed > 0);
        const gated = {
          // AN INVESTING SOURCE carries its game's payments so far (`paid`) and, once the last is made, the turn it is ready from (`readyFrom`).
          ...(cm.output.estimated?.invest ? { paid: 0 } : {}),
          // A LANDS-COUNTED GATE (Sceptre of Eternal Glory) is priced every turn too: the source is re-priced against the lands on the board, not frozen at its cast-turn value.
          ...(cm.output.gated || cm.output.speed || cm.output.estimated || cm.output.needsLands !== undefined ? { out: cm.output } : {}),
          ...(cm.colourGate && cm.baseColors !== undefined ? { colourGate: cm.colourGate, baseColors: cm.baseColors } : {}),
        };
        // A PER-SOURCE BONUS BRINGS NO MANA OF ITS OWN, so it goes to `bonuses` INSTEAD of the source
        // lists -- adding it to both would pay it once for existing and once per source.
        // THE LANDFALL TRIGGER (`compile.ts`: `TriggerDef`, `enters` of a land, adds mana) triggers on the lands that enter AFTER it is on the battlefield, from the turn it is cast (CR 603.2: "Whenever a game event or game state matches a triggered ability's trigger event, that ability automatically triggers"; a permanent's triggered abilities see events once it has entered): `at` is the land count then.
        if (landTrigger !== undefined) {
          bf.landfall = { turn, at: lands.length, mana: landTrigger.mana, colors: landTrigger.colors };
        }
        // THE TAP BONUS (a triggered mana ability, CR 605.1b, `compile.ts`) is on the board from the turn it enters: it triggers when a permanent is tapped for mana, and the bonus permanent itself need not tap (a creature's own summoning sickness bars only its own {T} abilities, CR 302.6).
        else if (tapTrigger !== undefined) {
          bf.bonus = { turn, need: tapTrigger.need, colors: tapTrigger.colors };
        }
        // CEILING: a GATED rock's pool credit (`pool += mana`) is priced ONCE, at the moment it is cast, from the permanents on the board then (`produced`). An enabler cast LATER THE SAME
        // TURN (a Dragon after Mox Jasper) does not add that turn's mana to the pool: the rock pays from the next turn on, when `produced` is asked again. An under-claim by at most
        // the rock's amount on its cast turn, the safe direction. Karsten and the audit never see it (their closed form counts it from the turn after).
        else if (a.kind === "rock") bf.rock = { name: cast.name, ...(cm.floats ? { floats: true as const } : {}), turn, mana, colors: cm.colors, ...gated, ...(scaleRead !== undefined ? { scale: scaleRead } : {}), ...(cm.output.turns !== undefined ? { until: turn + cm.output.turns - 1 } : {}) };
        else if (a.kind === "dork") bf.dork = { name: cast.name, ...(cm.floats ? { floats: true as const } : {}), turn, mana, colors: cm.colors, ...gated, ...(scaleRead !== undefined ? { scale: scaleRead } : {}), ...(cm.output.turns !== undefined ? { until: turn + cm.output.turns } : {}) };
        };
        if (bf.stat !== undefined || bf.perm !== undefined || landTrigger !== undefined || tapTrigger !== undefined || a.kind === "rock" || a.kind === "dork") enter(bf, price); else { price(); game.graveyard.push(cast); }
        if (bf.rock !== undefined) pool += mana;
        // E5b T2: THE CARD'S OWN SPELL CLAUSES run as it resolves, after it has entered; what they and its enters trigger set off waits for the priority below.
        runSpell(cast);
        // THE SPELL HAS RESOLVED (CR 608.2n): the player receives priority (CR 117.3b).
        if ((stk.pendN | stk.sbaDirty) !== 0) priority(stk, stackHooks);
        if (extraCheck.on && castFx.extra != null && landCost(castFx.extra) && (lands.length < landsWere || !reserveKept())) throw new Error(`legacy: ${cast.name} gave up a land at T${turn}: ${landsWere} lands before it and ${lands.length} after${reserveKept() ? "" : ", and a held answer is no longer payable"}`);
        if (stubOn) break;
      } };
      /** The key of a permanent's mana on the board as it stands, or null when it is no source there. A source that is sacrificed without {T} is asked for the same way (its mana is not used for its own ability, and the hold-up must not count on it): no card that runs has that shape but a mana rock, which `actKey` leaves out. */
      const sourceKey = (p: Bf): string | null => {
        let i: number;
        const key = p.land !== undefined ? ((i = lands.indexOf(p.land)) < 0 ? null : landKey(i)) : p.rock !== undefined ? ((i = rocks.indexOf(p.rock)) < 0 ? null : rockKey(i)) : p.dork !== undefined ? ((i = dorks.indexOf(p.dork)) < 0 ? null : dorkKey(i)) : null;
        return key !== null && ledgerBoard().some((x) => x.key === key) ? key : null;
      };
      /** THE TURN'S PAYMENTS, BEFORE A SOURCE LEAVES: a source's key is its place in its view (`l3`), so when `p` goes the ones after it move down and the next to enter takes a place the turn may have tapped. Every step is written again with the keys the sources will have, and `p`'s own under a name nothing takes (it stays on the boards it stood on). The same sources tapped, the same pools.
       *  CEILING: a numeric hold-up above 0, which no product arm asks, sorts sources by key, so its replay may choose other taps than before. And outside the plain step a source that is given up is not tapped first for its mana (`inTime`). */
      const renameGone = (p: Bf, as = `x${actN}`): ((b: readonly PaySource[]) => PaySource[]) | null => {
        const at: Record<string, number> = { l: p.land === undefined ? -1 : lands.indexOf(p.land), r: p.rock === undefined ? -1 : rocks.indexOf(p.rock), d: p.dork === undefined ? -1 : dorks.indexOf(p.dork), f: p.landfall === undefined ? -1 : landfalls.indexOf(p.landfall) };
        if (at.l! < 0 && at.r! < 0 && at.d! < 0 && at.f! < 0) return null;
        const move = (n: number, gone: number): string => (gone < 0 || n < gone ? String(n) : n === gone ? as : String(n - 1));
        const rename = (key: string): string => { const m = /^([lrdf])(\d+)(?::(\d+))?$/.exec(key); return m === null ? key : `${m[1]!}${move(Number(m[2]), at[m[1]!]!)}${m[3] === undefined ? "" : `:${move(Number(m[3]), at.l!)}`}`; };
        const boards = new Map<readonly PaySource[], PaySource[]>();
        const boardOf = (b: readonly PaySource[]): PaySource[] => { let n = boards.get(b); if (n === undefined) { n = stableBoard(b.map((x) => { const key = rename(x.key); return key === x.key ? x : { ...x, key }; })); boards.set(b, n); } return n; };
        const stepOf = (st: HeldStep): HeldStep => ({ ...st, board: boardOf(st.board), ...(st.taps === undefined ? {} : { taps: { ...st.taps, tapped: st.taps.tapped.map(rename), hold: boardOf(st.taps.hold) } }) });
        ledgerSteps = ledgerSteps.map(stepOf);
        traceSteps = traceSteps.map(stepOf);
        // What is read off the steps' keys is read again.
        if (scaleTapped.size !== 0) scaleTapped.clear();
        shadowSteps = []; shadowAt = 0; shadowOk = !heldMode && holdUp === 0;
        if (heldMode && scaleOn) for (const st of ledgerSteps) if (st.taps !== undefined) for (const k of st.taps.tapped) scaleTapped.add(k);
        return boardOf;
      };
      const movesKeys = (p: Bf | null): void => { if (p !== null) renameGone(p, `s${leftN}`); };
      leaving = movesKeys;
      /** The board as it stood before the first permanent that left since the set was last asked, under the keys its sources have now; null for none. */
      let boardBefore: readonly PaySource[] | null = null;
      const seeLeave = (p: Bf | null): void => { boardBefore ??= ledgerBoard(); const to = p === null ? null : renameGone(p, `s${leftN}`); if (to !== null) boardBefore = to(boardBefore); };
      /** A MANA ABILITY IS USED WHENEVER WE HAVE PRIORITY (CR 605.3a), so a source that goes, or makes less, as a creature is given up is tapped first where the turn's set needs it, and its mana is in the pool for the rest of the phase (CR 106.4). Those sources not tapped yet become floating mana and are tapped (`tapStep`), one on no board now too: a count of creatures at none makes no mana, and does again with the next. */
      const inTime = (): PaySource[] => {
        const done = boardBefore === null ? null : stamped();
        if (done === null) return [];
        const tapped = new Set(done.flatMap((x) => x.taps?.tapped ?? [])), now = ledgerBoard();
        return boardBefore!.filter((x) => { const y = now.find((z) => z.key === x.key); return !tapped.has(x.key) && (y === undefined || unitsMax(y) < unitsMax(x) || (x.colors & ~y.colors) !== 0); });
      };
      /** Those of them, tapped. Returns how to take it back. */
      const tapInTime = (these: readonly PaySource[]): (() => void) => {
        const wasTemps = temps.length, wasSteps = ledgerSteps.length;
        for (const x of these) { temps.push({ ...x, key: `g${temps.length}` }); ledgerSteps.push(tapStep(boardBefore!, x.key)); }
        boardOk = false;
        return () => { temps.length = wasTemps; ledgerSteps.length = wasSteps; boardOk = false; };
      };
      /** The source an activation taps, or null when it taps none. A mana rock given up without {T} (Commander's Sphere) need not be untapped (CR 701.21a asks for a permanent we control, no more): what it made for a payment of this turn is spent or in the pool, and it only leaves the board (`renameGone`); with an empty hand no reserve counts on it. */
      const actKey = (a: Act): string | null => (a.spec.def.activation!.tap || a.spec.counters?.loyalty === true || (a.spec.def.activation!.sacrificeSelf && !a.spec.last) ? sourceKey(a.bf) : null);
      /** MAY THE PILOT USE THIS ACTIVATION NOW? It is there to be used (`ready`), and the turn can pay its mana, through `canAfford`, so the colours and the hold-up are the ones every payment meets.
       *  A PERMANENT THAT IS A SOURCE ON THE BOARD is asked for with its {T} as a step of its own before the mana (`tapStep`), under the reserve as it stands BEFORE the tap: asked after it, the reserve would be only what the tap leaves payable, and the ability could take the last land a held instant needs. One that makes no mana, or none now, is on no board and its {T} is `Permanent.tapped` alone.
       *  CEILING: a payment taps the least flexible source first, so a land that makes only {C} (Bonders' Enclave) is often tapped for an earlier spell and its ability refused, where a player would have paid with another land; and of sources equally flexible the first to enter is tapped, so a first {3}{U} may tap both Islands of eight lands and leave no blue for a second. An under-claim. */
      // SPEED (#1993): `isReady` says the caller has just asked `ready` (the snapshot's list, `liveActivations`), so it is not asked twice.
      const canUse = (a: Act, isReady = false): boolean => (isReady || ready(a)) && canPayUse(a) && (!(a.spec.trades || a.spec.loot > 0) || look(() => mayTrade(a))) && (a.spec.yard === null || !backWaits(a, a.spec.yard));
      const canPayUse = (a: Act): boolean => {
        const s = a.spec, key = actKey(a), x = s.def.activation!.extra;
        // A planeswalker whose mana is none now (it counts what we do not control yet) would make some later in the turn, and its one use would be gone.
        // CEILING: so its other ability waits until its mana ability makes some.
        if (key === null && s.counters?.loyalty === true && (a.bf.rock !== undefined || a.bf.dork !== undefined)) return false;
        // More pips than there is mana by the count: no board without what it gives up is made. The reserve is read all the same (`heldSeen`, `underTurn`).
        if (x !== undefined && s.cost !== null && over(infoOf(s.cost).pips.length)) { reserveNow(); return refuse(opts.memoCheck === true && canAfford(s.cost.total, s.cost)); }
        const less = x === undefined ? null : holdAfter(x, a.bf);
        if (key === null && less === null) return s.cost === null || canAfford(s.cost.total, s.cost);
        const board = ledgerBoard(), hold = holdArg(less ?? heldBoard(board, true), reserveNow());
        if (key === null) return payCheck(s.cost === null ? ledgerSteps : [...ledgerSteps, { board, pips: infoOf(s.cost).pips }], hold);
        if (!opts.memoCheck && s.cost !== null && over(infoOf(s.cost).pips.length)) return false;
        return payCheck(s.cost === null ? [...ledgerSteps, tapStep(board, key)] : [...ledgerSteps, tapStep(board, key), { board, pips: infoOf(s.cost).pips }], hold);
      };
      /** `extraCheck`: the turn each permanent last used a loyalty ability, kept apart from `Bf.loyalTurn`. */
      const loyalSeen = new WeakMap<Bf, number>();
      /** THE COUNTERS OF THE COST ARE PAID (CR 606.4): put on it, which is heard as any put there, or taken off; a planeswalker at none (CR 704.5i) and a creature it leaves at toughness 0 (CR 704.5f) go before the ability resolves, which it does all the same (CR 113.7a). */
      const payCounters = (p: Bf, k: NonNullable<ActSpec["counters"]>): void => {
        const cs = (p.counters ??= {}), left = (cs[k.kind] ?? 0) + k.change;
        if (extraCheck.on) {
          if (left < 0 || (k.loyalty && loyalSeen.get(p) === game.turn)) throw new Error(`legacy: ${p.card!.name} at T${game.turn}: ${left < 0 ? `${cs[k.kind] ?? 0} ${k.kind} counter(s) pay ${-k.change}` : "a second loyalty ability"}`);
          if (k.loyalty) loyalSeen.set(p, game.turn);
          extraCheck.counters++;
        }
        cs[k.kind] = left;
        if (k.loyalty) p.loyalTurn = game.turn;
        if (k.change > 0) { counterPut = k.kind; emit(EV_COUNTER_ADDED, p.card!); }
        if (k.loyalty ? left === 0 : k.kind === "+1/+1" && !livesWith(p.card!, left, cs["-1/-1"] ?? 0)) { renameGone(p); leave(p, false); }
      };
      /** AN ABILITY IS ACTIVATED AND RESOLVES (CR 602.2b, 601.2h): its costs are paid first, the sacrifice among them, so what the sacrifice sets off waits above the ability and resolves before it (CR 603.3), as a fetchland's does (`dropLand`); then its steps run, a land it finds chosen and made as a fetch spell's is (`execEnv`). */
      const activate = (a: Act): void => {
        const s = a.spec, d = s.def.activation!, p = a.bf;
        // Chosen as `canUse` asked for it, before anything is paid.
        const trade = s.trades ? tradeFor(a) : undefined;
        if (countCheck.on && s.trades) look(() => tradeSpared(p.card!, trade));
        const on = stubOn ? turn + 0.5 : turn;
        if (a.usedTurn !== on) { a.usedTurn = on; a.used = 0; }
        a.used++;
        plays++;
        const key = actKey(a);
        owed = heldMode && d.extra !== undefined ? reserveNow() : null;
        stampHold = d.extra === undefined ? null : holdAfter(d.extra, p);
        if (stampHold !== null) stampR = owed;
        // The payment is decided under the reserve the ability was asked under (`canUse`), as the plain step's are.
        if (key !== null) {
          stampR = reserveNow();
          const st = tapStep(ledgerBoard(), key);
          ledgerSteps.push(st);
          if (heldMode && scaleOn) scaleTapped.add(key);
          if (!heldMode && opts.scalingTrace !== undefined && scaleOn) traceSteps.push(st);
        }
        if (d.tap) p.tapped = true;
        if (s.cost !== null) { pool -= s.cost.total; paidCost(s.cost.total, s.cost); }
        stampR = null; stampHold = null;
        // Its targets, before what it gives up is gone (CR 602.2b, 601.2c): that is no target of it.
        const aim = s.def.aims === true ? aimOf(s.def, p.card) : null;
        if (d.extra !== undefined) payExtra(p.card!, d.extra, p, !d.sacrificeSelf, trade);
        if (s.counters !== undefined) payCounters(p, s.counters);
        if (d.sacrificeSelf) { renameGone(p); leave(p, true); }
        if (extraCheck.on) { checkExtra(p.card!, s.def); if (d.sacrificeSelf) checkRock(p, s.def); if (actN > extraCheck.most) extraCheck.most = actN; }
        extraPaid = null;
        putOnStack(stk, OBJ_ABILITY, FX_NONE, p);
        if ((stk.pendN | stk.sbaDirty) !== 0) priority(stk, stackHooks);
        resolveTop(stk, p);
        // CEILING: what only the next turn could cast is not kept.
        if (s.back) putKeeps = (c) => mayCast(c) && canAfford(c.manaValue, c.cost);
        if (s.loot > 0) lootPick = lootOf(p.card!);
        runDef(s.def, p.card, aim);
        putKeeps = null; lootPick = null;
        if ((stk.pendN | stk.sbaDirty) !== 0) priority(stk, stackHooks);
      };
      let actN = 0;
      /** USE EVERY ACTIVATION OF A WINDOW (0: any of them) that can be used, one at a time, the first on the list first, looking again from the top after each; true when any was. After the spells a land it brought to the hand is played at once if the turn's land play is still to be made.
       *  IT ENDS. Each use spends at least one of five things (an ability that spends none is refused by the plan, `cost: free`): the tap of a permanent, which nothing untaps before the next untap step (the one clause that untaps is a spell's, a card of the hand, and it gives the mana of the lands alone: `untapLands`); a permanent, sacrificed; a unit of mana; a counter of its own, or its permanent's one loyalty ability of the turn (a counter that comes back buys a card, or a token while the board has room: `counterReady`); or a card of the library that it draws or finds (one paid with life or a discard alone buys a card, or it is declined). All of them are finite in a turn: a source is tapped once, and a permanent or a source is new only from the hand or the library, whose cards are finite, and from the graveyard each card once a turn (`backAt`), or it is a token, which a clause may make without end. Tokens feed no use without end: a Treasure pays for a cast or for a draw; a use that gives up another permanent draws or finds a card (`declinedMinor` refuses the rest); and what a token adds to a source that scales ends with `TOKEN_BOARD`
       *  (a sacrificed commander is cast again only for mana). `ACT_BOUND` says so in code: past it the turn throws, it never spins. */
      /** Is there a card in the hand, or a commander, the mana there is now could cast that would raise a number the draw counts? The number is asked of it as it is of a permanent (`boardCounts`): one more of a kind, or a greater power.
       *  CEILING: each is asked alone, and one the plain step then leaves for a better set was waited for in vain (the draw is used all the same, after the spells). */
      const mayGrow = (a: Act): boolean => {
        const adds = (c: DeckSlot): boolean => a.spec.grows.some((n) => { const w = boardCounts.get(n)!.get(c), by = countsBy(n); return w !== undefined && (by !== "one" ? w > boardNow(n) : typeof n === "string" || w >= (n.stats?.[0]?.value ?? -Infinity)); });
        return [...game.hand.filter((c) => !isExtra(c)), ...liveCommanders()].some((c) => adds(c) && mayCast(c) && canAfford(c.manaValue, c.cost));
      };
      const useActs = (window: 0 | 1 | 2, played = false): boolean => {
        let any = false;
        for (;;) {
          let a: Act | undefined;
          // `holdUp: "held"`: the ramp that waits is left alone while a held instant is in hand; asked again after every use, which may draw one or discard it.
          const wait = spendOn && holdsNow();
          // The mana of a minor effect is a Clue's first: a card before a counter or some life. The Clue is cracked as the turn's spells are done (`spendLeft`), and every step of the turn is made again after it, this one with them.
          let clue: boolean | undefined;
          const waitsForClue = (x: Act): boolean => cracksOn && x.spec.cls === "minor" && x.spec.cost !== null && (clue ??= (crackNow()?.cards ?? 0) > 0);
          for (const x of acts) if ((window === 0 || x.spec.window === window) && !(wait && x.spec.waits) && canUse(x) && !waitsForClue(x) && !(window !== 0 && x.spec.grows.length > 0 && mayGrow(x))) { a = x; break; }
          if (a === undefined) return any;
          // A CARD WE CAN CAST GOES BEFORE AN ABILITY (owner's rule: play as a good player would), which could take its mana or discard it. The caller makes the turn's steps again; they cast it and come back here. Not before the abilities of window 1, the ramp and the free draws, which the owner puts before the spells (2026-12-21).
          if (window === 0 && (played || any) && lateCard()) return any;
          if (++actN > ACT_BOUND) throw new Error(`legacy: more than ${ACT_BOUND} activations at T${turn} (${a.bf.card!.name})`);
          if (countCheck.on && window === 0) { const left = look(stillCastable); if (left.length > 0) throw new Error(`legacy: ${a.bf.card!.name}'s ability is used at T${turn} with ${left.join(" and ")} to cast first`); }
          activate(a);
          if (window === 0) dropEvery();
          any = true;
        }
      };
      /** WINDOW 1 (owner rulings 2026-12-21): with the accelerants cast, the ramp, then the free draws; after any use the accelerants get another look (a drawn rock, a land still to play). It ends as `useActs` does: every pass but the last used an activation, and `ACT_BOUND` counts the turn's, not the pass's. */
      const windowOne = (): void => { while (useActs(1) || useActs(2)) castAccelerants(); };
      /** THE SOURCES THIS TURN'S PAYMENTS AND ABILITIES TAPPED, as the main phase ends: the entries themselves, for a permanent that leaves in our end step or cleanup moves the keys (places in the views) of the ones after it. */
      let stubTapped: unknown[] = [];
      const noteTapped = (): void => {
        stubTapped = [];
        for (const st of ledgerSteps) if (st.taps !== undefined) for (const k of st.taps.tapped) {
          const c = k.charCodeAt(0), view = c === 108 ? lands : c === 114 ? rocks : c === 100 ? dorks : undefined;
          const x = view?.[Number(k.slice(1))];
          if (x !== undefined) stubTapped.push(x);
        }
      };
      /** One activation at the end step before our turn, of the first class of `order` that has one the pilot can use, the cheapest first (`acts` is in `rank` order); true when one was used. */
      const useStub = (order: readonly ActClass[]): boolean => {
        for (const cls of order) for (const a of acts) {
          if (a.spec.cls !== cls || a.spec.def.activation!.timing !== undefined) continue;
          // Its mana first, by the count (`stubUnits`): the tap of its own source makes none of it.
          if (a.spec.cost !== null && infoOf(a.spec.cost).pips.length > stubUnits) { if (opts.memoCheck && canUse(a)) throw new Error(`legacy: ${a.bf.card!.name}'s ability is usable at the end step after T${turn} from ${stubUnits} unit(s)`); continue; }
          if (!canUse(a)) continue;
          if (++actN > ACT_BOUND) throw new Error(`legacy: more than ${ACT_BOUND} activations at the end step after T${turn} (${a.bf.card!.name})`);
          activate(a);
          return true;
        }
        return false;
      };
      /** SPEED (#1993): THE MOST UNITS THE END STEP CAN STILL MAKE, counted as the spend opens (the untapped sources of the board at their most, `unitsMax`, and what a keeper kept) and good until its first play; `Infinity` after it, and outside the spend. A cost of more pips is not payable (each pip takes a unit: `coverable`'s first test),
       *  so it is refused here and the payment check is not asked: most end steps have little mana and a hand of cards that cost more. Only ever a "no" the check gives too; under `memoCheck` the check is asked all the same and a "yes" throws. */
      let stubUnits = Infinity;
      const tooDear = (cost: Cost): boolean => {
        if (infoOf(cost).pips.length <= stubUnits) return false;
        if (opts.memoCheck && canAfford(cost.total, cost)) throw new Error(`legacy: a cost of ${infoOf(cost).pips.length} pips is payable at the end step after T${turn} from ${stubUnits} unit(s)`);
        return true;
      };
      const lateReady = (c: DeckSlot): boolean => { if (!anyExtra && !lossOn) return true; const x = fxOf(c).extra; return x === undefined || (extraReady(c, x!) && staysPayable(c, x!)); };
      const drawsEnough = (c: DeckSlot): boolean => !anyLeast || fxOf(c).least === undefined || enough(c);
      const lateRamp = (c: DeckSlot): boolean => late.get(c) === "ramp" && !tooDear(c.cost!) && lateReady(c) && drawsEnough(c) && canAfford(c.manaValue, c.cost);
      const lateDraw = (c: DeckSlot): boolean => late.get(c) === "draw" && !tooDear(c.cost!) && lateReady(c) && drawsEnough(c) && canAfford(c.manaValue, c.cost);
      const okCosted = (c: DeckSlot): boolean => { const f = fxOf(c); return costedOther(f) && c.cost !== null && extraReady(c, f.extra!) && canAfford(c.manaValue, c.cost) && staysPayable(c, f.extra!); };
      const castLateRamp = (): boolean => { const n = plays; castAccelerants(); return plays !== n; };
      /** A SPELL CAST AT THE END STEP BEFORE OUR TURN, the card at `i` of the hand: paid, cast and resolved as the main phase's draw step does it. */
      const castLate = (i: number): void => {
        const c = game.hand.splice(i, 1)[0]!;
        plays++;
        // A plain spell of this turn's row (`plainCast`), which its main phase has written: the game moves up one.
        if (late.get(c) === "plain") { const row = plainRows[turn - 1]!; row[plainCount]!--; plainCount++; row[plainCount] = (row[plainCount] ?? 0) + 1; }
        paid(c);
        if (anyExtra && fxOf(c).extra !== undefined) payExtra(c);
        putOnStack(stk, OBJ_SPELL, FX_NONE, c);
        onCast(c);
        if ((stk.pendN | stk.sbaDirty) !== 0) priority(stk, stackHooks);
        resolveTop(stk, c);
        const q = castPerm(c);
        if (q) { const bf = permanent(c, turn, false); bf.perm = q; enter(bf); } else game.graveyard.push(c);
        runSpell(c);
        if ((stk.pendN | stk.sbaDirty) !== 0) priority(stk, stackHooks);
      };
      const castLateDraw = (): boolean => { const i = choices.chooseCheapest(lateDraw); if (i < 0) return false; castLate(i); return true; };
      /** AN X SPELL TAKES WHAT IS LEFT when nothing else is payable (`xFor`), the mana the answer was kept with too: our untap follows. */
      const castLateX = (of: "x" | "made" = "x"): boolean => { const i = choices.chooseCheapest((c) => late.get(c) === of && !tooDear(xCost(c, leastX(c))) && xFor(c) > 0); if (i < 0) return false; castX(game.hand[i]!); return true; };
      /** Then a Clue, a Food or a Blood (`crackNow`), and tokens for what is left after everything. */
      const crackLate = (): boolean => { const at = crackNow(); if (at === undefined) return false; useToken(at); return true; };
      let castX: (c: DeckSlot, known?: number) => void;
      /** THE OTHER SPELLS: the set with the most total mana value the untapped sources pay, by the main phase's own choice (`choosePlainSpells`, no rituals, no commander), of which the FIRST is cast; the rest is chosen again after it, for what it drew or made may come first. Nothing is drawn from the policy stream unless a spell will be cast. */
      const castLatePlain = (): boolean => { const i = pickLate((c) => late.get(c) === "plain", true); if (i < 0) return false; castLate(i); return true; };
      /** The card `castLatePlain` casts next, by its place in the hand, among those `of` names; -1 for none. `ranked`: ties are broken by the policy's stream, which a question that casts nothing (`planLate`) must not draw from. */
      const pickLate = (of: (c: DeckSlot) => boolean, ranked: boolean): number => {
        plain = []; ritualsIn = []; cmdSlots = [];
        handN = game.hand.length;
        let can = false;
        for (let i = 0; i < handN; i++) {
          const c = game.hand[i]!;
          if (!of(c) || (lossOn && lifeWaits(c))) continue;
          const ok = !tooDear(c.cost!) && canAfford(c.manaValue, c.cost);
          // A spell that costs nothing adds nothing to the total, so the choice does not see it: it is cast first.
          if (ok && c.cost!.total <= 0) return i;
          if (ok) can = true;
          plain.push(i);
        }
        if (!can) return -1;
        // The choice's state, as the plain step sets it.
        if (addsOf.size !== 0) addsOf.clear();
        helpsBf = -1; helpsSteps = -1;
        if (hypo.size !== 0) hypo.clear(); hypoBoards = []; hypoVer = -1;
        PR = reserveNow();
        if (payMemo.size !== 0) payMemo.clear();
        jointOn = false; noJoint = false;
        if (witness.size !== 0) witness.clear();
        if (choiceMemo.size !== 0) choiceMemo.clear();
        if (noGateMemo.size !== 0) noGateMemo.clear();
        kindAt = []; ownAt = []; pipsAt = [];
        trigRoom = undefined; trigLive = undefined;
        overKinds = []; overOwn = []; overAdds = [];
        scaleAsk = undefined;
        const rankOf = ranked ? choices.plainRank(plain.length, 0, handN) : undefined;
        const scaleMix = scaleOn && scaleLive > 0 && scaleMixNow();
        const payoff = payoffWorth(plain), pick = choosePlainNow(plain.map((i) => ({ i, mv: worthIn(i, payoff), helps: scaleMix || helpsOf(i) || trigHelps(i), cmd: false })), [], rankOf);
        if (pick.spells.length === 0) return -1;
        const order = witness.get(setKey([], pick.spells));
        return order !== undefined ? order[0]!.i : Math.min(...pick.spells);
      };
      /** THE END-STEP SPEND (`holdUp: "held"`, H2, #1993; owner rulings 2026-12-07 and 2026-12-22): at seat 3's end step, after our cleanup, we get priority once seat 3 passes (CR 513.1, CR 117.3d) and use activated abilities (CR 117.1b) and cast instants and cards with flash (CR 117.1a, 702.8a; `late`). THE FIRST PAYABLE THING OF THIS LIST, again and again until nothing is: ramp (abilities, then spells), spells that draw or tutor, the other spells (`castLatePlain`), draw abilities, tutor abilities, minor effects, and an X spell for what is left; the cheapest first in each. In a deck that cracks tokens (`cracks`) the X spell, then a Clue, come before the minor effects; tokens for X come after everything.
       *  Abilities are asked through `canUse` and made by `activate`, a ramp spell is `castAccelerants`' own, and every spell is paid and put on the stack as the main phase does it, so every guard of the main phase holds. IT IS ANOTHER PLAYER'S TURN: what counts spells or uses "each turn" starts from none.
       *  THE LEDGER OPENS on a fresh list of steps: one tap step that names every source this turn tapped and every floating source still on the board (a landfall trigger's mana, a loyalty ability's), and nothing in the pool, for the main phase's mana is gone (CR 106.4, 500.5). A keeper of mana (`keeperState`) keeps what `keptUnits` says of it, as new one-shot sources. The reserve is empty.
       *  NO KEY OF MANA MADE HERE IS ONE MARKED TAPPED. A key is a source's place in its view, and the marked ones are places of the board as the stub opens. A permanent that enters is pushed at the END of its view, so its key is a place no source of that board has. One that is sacrificed as a cost moves the ones after it down, and `renameGone` moves the marked keys (`f<n>:<land>` by both its places) with them before it leaves, its own to a name nothing takes; so after any number of uses the marked keys are the marked sources, and the next to enter is past them all.
       *  Landfall mana made here is `f<n>:<land>` of a land that entered here, so past them too. The kept sources are `k<n>`, which no board builder makes.
       *  NOT HERE: a land play and an "at the beginning of your end step" trigger (no event is emitted: the step is another player's). Lands put onto the battlefield, their landfall and what enters triggers do work. It does nothing after the last turn (no turn of ours follows), nor before the first main phase that had a held instant in hand (`heldSeen`: the arms must be equal until then). */
      const stubPhase = (): void => {
        if (heldSeen === 0 || game.turn >= turns) return;
        stubOn = true;
        // Another player's turn: nothing is cast, drawn or done in it yet.
        if (asksOn) newTurn();
        let any = false;
        if (late.size !== 0) for (const c of game.hand) if (late.has(c)) { any = true; break; }
        if (!any) for (const a of acts) if (a.spec.def.activation!.timing === undefined && ready(a)) { any = true; break; }
        if (!any && cyclesOn) any = cycleLeast(false) !== NEVER;
        if (!any && cracksOn) any = game.tokens.some((r) => cracks.has(r.kind));
        if (!any) { stubOn = false; return; }
        boardChanged = boardStale;
        boardStale();
        const k = keeperState();
        const kept: PaySource[] = [];
        if (k !== undefined) {
          const spent = new Set<string>();
          let left: readonly number[] = [];
          for (const st of ledgerSteps) if (st.taps !== undefined) { for (const key of st.taps.tapped) spent.add(key); if (st.pips.length > 0) left = st.taps.pool; }
          for (const u of left) { const c = k.pass ? u : (u & k.mask) !== 0 ? u & k.mask : k.conv; if (c !== 0) kept.push({ key: `k${kept.length}`, mana: 1, colors: c }); }
          for (const x of ledgerBoard()) if (!spent.has(x.key) && isFloating(x)) { const y = k.pass ? x : keptUnits(x, k); if (y != null) kept.push({ ...y, key: `k${kept.length}` }); }
        }
        refunds = []; temps = [];
        boardStale();
        const open = ledgerBoard();
        const gone: string[] = [];
        for (const x of open) {
          const c = x.key.charCodeAt(0), view = c === 108 ? lands : c === 114 ? rocks : c === 100 ? dorks : undefined;
          if (isFloating(x) || stubTapped.includes(view?.[Number(x.key.slice(1))])) gone.push(x.key);
        }
        ledgerSteps = gone.length === 0 ? [] : [{ board: open, pips: [], taps: { tapped: gone, pool: [], hold: [], costs: [] } }];
        if (kept.length > 0) temps = kept;
        // The answers kept for the main phase's steps are not these steps', and a read scaling source is tapped here if the list says so.
        if (asked.size !== 0) asked.clear();
        askEra++;
        roomVer = -1; shutVer = -1;
        if (scaleOn) scaleTapped = new Set(gone);
        casts = 0;
        for (const e of castTrigs) e.nTurn = -1;
        if (castOn) castMana = castManaTurn;
        addPool = poolAdder; productionNow = production; putLand = putLandOnBoard;
        // The board every check of the first look is asked of (the kept mana on it, a scaling source read as it now stands), less the sources the tap step names.
        stubUnits = 0;
        for (const x of ledgerBoard()) if (!gone.includes(x.key)) stubUnits += unitsMax(x);
        // It ends: a use is counted (`useStub`), and a spell cast is a card out of the hand or the library for good. After a play the count of units is no longer the board's (`stubUnits`).
        while (useStub(STUB_RAMP) || (late.size !== 0 && (castLateRamp() || castLateDraw() || castLatePlain())) || (cracksOn ? useStub(STUB_CARDS) || (late.size !== 0 && castLateX()) || crackLate() || useStub(STUB_MINOR) : useStub(STUB_REST) || (late.size !== 0 && castLateX())) || (anyMade && late.size !== 0 && castLateX("made")) || (cyclesOn && cycleLate())) stubUnits = Infinity;
        stubUnits = Infinity;
        castMana = NO_CAST_MANA;
        addPool = NO_POOL; productionNow = ZERO; putLand = NO_FN1; boardChanged = NO_FN; extraLandAsked = false;
        stubOn = false;
      };
      if (spendOn) hooks.stub = stubPhase;
      let plain: number[] = [];
      // THE COMMANDERS IN THE COMMAND ZONE ARE CANDIDATES TOO (unit 4.5e, spec D1 P13): one still to cast (`liveCommanders`) that is not a hand card (a mana-making commander is the accelerant step's) with a cost. Indices `hand.length + k`, k the order of `extras`, and collide with none; `cmd` marks them, and at a tie in mana value and rituals the commander is cast before a hand card (owner 2026-12-05: "then the commander, then canonical order").
      // A cast commander is a permanent: its draw, tutor and fixer fields are none (`extras` carry none), and its triggered clauses run like a library card's (E5b T4, #1985).
      let cmdSlots: DeckSlot[];
      // THE PLAIN STEP'S HAND LENGTH, taken as the step opens: a commander is the index `handN + k`, and a clause's draw in the middle of the step grows `game.hand` (a discard is deferred, `plainGone`), so the commander test reads this and never the live length.
      let handN = 0;
      const slotAt = (i: number): DeckSlot => (i < handN ? game.hand[i]! : cmdSlots[i - handN]!);
      let ritualsIn: { i: number; adds: number[] }[] = [];
      const addsOf = new Map<number, number[]>();
      // A permanent changes a later step's board only if some board gate in the deck counts it (`permCounts`, as `isProxy`): nothing else reads `perms`.
      // Kept per candidate index while the battlefield and the turn's steps stand (#2027: the choice asks it of every spell of every set, and with a read scaling source out each ask reads the live sources): the hand is as it is until the picked set is cast, a mark reads the permanents out and the sources the turn's payments tapped, and a cast changes one of the two counts.
      /** Per index, the era it was read in and the answer (twice the era, and one for a yes): a new era forgets them all (SPEED, #1993: emptying the list and growing it again cost more than the answers). */
      const helpsAt: number[] = [];
      let helpsEra = 0;
      let helpsBf = -1, helpsSteps = -1;
      const helpsOf = (i: number): boolean => {
        if (helpsBf !== game.battlefield.length || helpsSteps !== ledgerSteps.length) { helpsEra++; helpsBf = game.battlefield.length; helpsSteps = ledgerSteps.length; }
        const at = helpsAt[i];
        if (at !== undefined && at >> 1 === helpsEra) return (at & 1) === 1;
        const q = permAt(slotAt(i)), h = q != null && helpsPerm(q);
        helpsAt[i] = helpsEra * 2 + (h ? 1 : 0);
        return h;
      };
      /** The board with the permanents of `cast` (hand indices, in order) added to the real one, which the real `ledgerBoard` reads from `perms`; the real `perms` is left as it was. */
      // The real board's one-entry memo is keyed by the lengths of the board's arrays, which two different hypothetical casts share, so it is reset around each hypothetical board, and the hypothetical boards are kept apart by what was cast.
      let hypo = new Map<number | string, PaySource[]>();
      // The distinct hypothetical boards of the real board as it stands: one that is the same sources as the real board, or as one of these, is that board.
      let hypoBoards: PaySource[][] = [];
      let hypoVer = -1;
      const boardAfter = (spellsCast: readonly number[]): PaySource[] => {
        if (noGates || spellsCast.length === 0) return ledgerBoard();
        const idx = spellsCast.filter(helpsOf);
        const real = ledgerBoard();
        if (idx.length === 0) return real;
        // The hypothetical boards are of the real board as it stands (`boardVer`: any change of what a board reads makes a new one); the permanents added, as bits where they fit.
        if (hypoVer !== boardVer) { hypo.clear(); hypoBoards.length = 0; hypoVer = boardVer; }
        let key: number | string = 0;
        for (const i of idx) { if (i >= 30) { key = idx.join(","); break; } key = (key as number) + (1 << i); }
        const known = hypo.get(key);
        if (known) return known;
        // Built beside the real board's memo, which is left as it was.
        spend(20 + (hypoBoards.length >> 2));
        const n = perms.length, gates = direct ? shutGates() : undefined;
        for (const i of idx) perms.push(permAt(slotAt(i))!);
        const asIs = gates !== undefined && opensNone(gates);
        let board = asIs ? real : buildBoard();
        perms.length = n;
        if (asIs) { hypo.set(key, real); return real; }
        if (direct) {
          let known: PaySource[] | undefined = sameBoard(board, real) ? real : undefined;
          for (let k = 0; known === undefined && k < hypoBoards.length; k++) if (sameBoard(board, hypoBoards[k]!)) known = hypoBoards[k];
          if (known !== undefined) board = sameAs(board, known); else hypoBoards.push(stableBoard(board));
        } else board = stableBoard(board);
        hypo.set(key, board);
        return board;
      };
      /** Is `order` (hand indices, a ritual's mana born at its own step) payable by the turn's ledger as it stands? Memoised per board, so a set asked twice is one ledger call. */
      // THE RESERVE OF THIS PLAIN STEP: the hand and the board are fixed until a cast, so every check below keeps the one R (`reserveNow`).
      let PR: Reserve;
      let payMemo = new Map<string, boolean>();
      /** H1 "held": THE SPELLS OF ONE RUN ARE ONE JOINT PAYMENT. Payability of a set of steps under committed taps is not monotone (a step's own greedy tap choice can starve a later step the set could pay), and the choice (`choosePlain`) assumes it is. With a reserve to keep (a non-empty R: with none the replay is the numeric one, which the identity of an empty hold needs), a run of consecutive plain spells that no gate counts is paid as ONE step, its pips together: a single step is decided exactly (`commitStep` is exact over tap choices), and a joint payment that pays stays payable when a pip is taken away. A ritual, and a spell a gate counts, stays a step of its own, as does every spell outside "held". */
      let jointOn: boolean;
      /** L1: the chosen set fires a cast trigger, so every spell of it is its own step (the mana a cast makes pays only the casts after it). */
      let noJoint = false;
      /** The chosen set is one payment whatever its spells are: with Treasures, where that takes fewer of them (`morePlain`). */
      let atOnce = false;
      const jointRuns = (order: readonly { i: number; ritual: boolean }[]): { i: number; ritual: boolean }[][] => {
        const out: { i: number; ritual: boolean }[][] = [];
        let run: { i: number; ritual: boolean }[] | null = null;
        for (const x of order) {
          if (!atOnce && (!jointOn || noJoint || x.ritual || helpsOf(x.i))) { out.push([x]); run = null; continue; }
          if (run === null) { run = [x]; out.push(run); } else run.push(x);
        }
        return out;
      };
      /** The pips of a joint run, in hand-index order whatever order the run was asked in: the taps of the one step are a function of the set. */
      const runPips = (g: readonly { i: number }[]): (number | "any")[] => g.slice().sort((a, b) => a.i - b.i).flatMap((x) => infoOf(costOf(slotAt(x.i).manaValue, slotAt(x.i).cost)).pips);
      /** The payments of `runs`, each against the board the ones before it leave, pushed onto `steps`; the permanents they add. */
      const runSteps = (runs: readonly (readonly { i: number; ritual: boolean }[])[], steps: PayStep[]): number[] => {
        const temp: PaySource[] = [];
        const added: number[] = [];
        for (const g of runs) {
          const base = boardAfter(added);
          const pips = g.length === 1 ? infoOf(slotAt(g[0]!.i).cost!).pips : runPips(g);
          steps.push({ board: temp.length === 0 ? base : [...base, ...temp], pips });
          for (const x of g) {
            if (x.ritual) addsOf.get(x.i)!.forEach((colors, k) => temp.push({ key: `t${temps.length}.${x.i}.${k}`, mana: 1, colors }));
            else added.push(x.i);
          }
        }
        return added;
      };
      const orderPays = (order: readonly { i: number; ritual: boolean }[]): boolean => {
        const key = `${keeperKey()}${order.map((x) => x.i).join(",")}`;
        const known = payMemo.get(key);
        if (known !== undefined && !opts.memoCheck) return known;
        if (known === undefined) spend(10 * order.length);
        const steps: PayStep[] = ledgerSteps.slice();
        const added = runSteps(jointRuns(order), steps);
        const ok = payCheck(steps, holdArg(heldBoard(boardAfter(added), true), PR));
        if (known !== undefined) stale("order", key, known, ok);
        payMemo.set(key, ok);
        return ok;
      };
      /** How many of the Treasures offered `order` is paid with. */
      const offeredTapped = (order: readonly { i: number; ritual: boolean }[]): number => {
        const steps: PayStep[] = [], hold = heldBoard(boardAfter(runSteps(jointRuns(order), steps)), true), out = ledgerSteps.slice(), of = new Set(manaTokens(0, offered).map((x) => x.key));
        for (const x of steps) out.push(stampStep(out, x.board, x.pips, hold, typeof PR === "number" ? [] : PR.costs));
        return out.slice(ledgerSteps.length).reduce((n, x) => n + (x.taps?.tapped.filter((key) => of.has(key)).length ?? 0), 0);
      };
      /** The set paid every step against the biggest board (every permanent of the set out, every ritual's mana born): looser than any order, so a set it cannot pay no order pays. */
      const relaxedPays = (set: readonly { i: number; ritual: boolean }[]): boolean => {
        spend(10 * set.length);
        const spellsIn = set.filter((x) => !x.ritual).map((x) => x.i);
        const temp: PaySource[] = [];
        for (const x of set) if (x.ritual) addsOf.get(x.i)!.forEach((colors, k) => temp.push({ key: `t${temps.length}.${x.i}.${k}`, mana: 1, colors }));
        const base = boardAfter(spellsIn);
        const board = temp.length === 0 ? base : [...base, ...temp];
        const own = set.map((x) => ({ board, pips: infoOf(slotAt(x.i).cost!).pips }));
        // "held": the spells no gate counts are one joint step, as `orderPays` pays them (`jointRuns`).
        const joint = jointOn && spellsIn.length > 1 && !spellsIn.some(helpsOf);
        const steps = [...ledgerSteps, ...(joint ? [...set.filter((x) => x.ritual).map((x) => ({ board, pips: infoOf(slotAt(x.i).cost!).pips })), { board, pips: runPips(set.filter((x) => !x.ritual)) }] : own)];
        return payCheck(steps, holdArg(heldBoard(base, true), PR));
      };
      // What the choice may pay at most: every source on the biggest board the cast could make, less the hold-up.
      // THE SOURCES THE TURN'S PAYMENTS STOOD ON ARE COUNTED TOO, each at the most it made on any of their boards (`committedHeadroom` counts them the same way): a source given up for a cost is on no board now, and one that counts permanents makes less once one is given up, and what they made before that may still be in the pool (CR 106.4).
      const mostMana = (): number => {
        const units = (x: PaySource): number => x.mana + (x.bonus?.length ?? 0), board = noGates ? ledgerBoard() : boardAfter(plain.filter(helpsOf));
        let n = trigBound() - Math.max(0, countOf(PR) - tokenMana + offered);
        for (let i = 0; i < board.length; i++) n += units(board[i]!);
        if (ledgerSteps.length > 0) {
          // SPEED (#1993): most turns have no such source, and then nothing is added: every source of every step's board is on `board` (looked for at its own place first) making no less there. Only a turn that has one builds the table. Under `memoCheck` the table is built all the same, and a sum the quick look missed throws.
          let more = false;
          let prev: readonly PaySource[] = board;
          for (let k = 0; k < ledgerSteps.length && !more; k++) {
            const b = ledgerSteps[k]!.board;
            if (b === board || b === prev) continue;
            prev = b;
            for (let i = 0; i < b.length; i++) {
              const x = b[i]!;
              let y: PaySource | undefined = board[i];
              if (y === undefined || y.key !== x.key) { y = undefined; for (let j = 0; j < board.length; j++) if (board[j]!.key === x.key) { y = board[j]; break; } }
              if (units(x) > (y === undefined ? 0 : units(y))) { more = true; break; }
            }
          }
          if (more || opts.memoCheck) {
            const was = n, most = new Map(board.map((x) => [x.key, units(x)] as const));
            for (const b of new Set(ledgerSteps.map((st) => st.board))) if (b !== board) for (const x of b) { const had = most.get(x.key) ?? 0; if (units(x) > had) { n += units(x) - had; most.set(x.key, units(x)); } }
            if (!more && n !== was) throw new Error(`legacy: the plain step's bound at T${turn} is ${n} with the sources the payments stood on and ${was} without, and the quick look found none`);
          }
        }
        return n;
      };
      /** The turn's steps with the taps each makes where nothing is kept back: each a function of the steps before it alone. As they are where one is not paid. */
      const replay = (steps: readonly PayStep[]): readonly PayStep[] => { const out: HeldStep[] = []; for (const x of steps) { const st: HeldStep = x.pips.length === 0 || (x as HeldStep).taps !== undefined ? x : stampStep(out, x.board, x.pips, x.board, []); if (st.pips.length > 0 && st.taps === undefined) return steps; out.push(st); } return out; };
      /** The name of the spells that give the same steps as `i`, where each is a step of its own (`classOf`, with the proof): null where only it does. */
      const sameSteps = (i: number, helps: boolean): string | null => {
        const slot = slotAt(i), q = permAt(slot);
        if (!helps) return `n${infoOf(slot.cost!).id}`;
        if (q == null || permHelps.get(q) !== false) return null;
        let sig = `h${infoOf(slot.cost!).id}`;
        for (const d of scaleStanding) sig += `,${countKey(d.rule, q, factsFor, d.name)}`;
        return sig;
      };
      /** WHAT THE TURN HAS TO PAY A SET WITH (#2120, `chooseMany`): the count by colour, and the walk where a set is its spells paid one by one in hand order on the board as it stands (`payableSet`): no spell changes that board or sets off a cast trigger, no payments are joined and nothing is kept back. Where they are joined or a reserve is kept there is no walk, and the roof alone (`ways`). */
      /** (Made once a choice: the searches of its sets and the choice by the count share one roof.) */
      let manyMade: Many | null | undefined;
      const manySets = (): Many | null => (manyMade === undefined ? (manyMade = manyNow()) : manyMade);
      /** The state of the walk where these sources are tapped and this is left in the pool (`manySets`). */
      let walkAt: (tapped: string[], pool: readonly number[]) => number = () => 0;
      const manyNow = (): Many | null => {
        if (!committedTaps || rec) return null;
        const bitAt = new Map<number, number>();
        for (const i of plain) if (helpsOf(i)) bitAt.set(i, 1 << Math.min(bitAt.size, 30));
        const none = typeof PR === "number" ? PR <= 0 : PR.costs.length === 0, need = typeof PR === "number" ? PR : PR.need;
        const now = ledgerBoard(), steps = none ? replay(ledgerSteps) : ledgerSteps, trig = trigBound(), boards = new Map<number, PaySource[]>(), byOut = new Map<number, Int32Array>();
        const boardOf = (out: number): PaySource[] => { let b = boards.get(out); if (b === undefined) boards.set(out, (b = out === 0 ? now : boardAfter(plain.filter((i) => ((bitAt.get(i) ?? 0) & out) !== 0)))); return b; };
        const units = (out: number): Int32Array => {
          let v = byOut.get(out);
          if (v !== undefined) return v;
          const board = boardOf(out), list = committedUnits(steps, board === now ? [now] : [now, board], none ? undefined : heldBoard(board, true));
          spend(50);
          v = new Int32Array(ALL + 1);
          for (let t = 0; t <= ALL; t++) {
            let n = trig;
            for (const u of list.units) if (t === ALL || (u.colors & t) !== 0) n += u.n;
            for (const p of list.owed) if (p === "any" ? t === ALL : (p & ~t) === 0) n--;
            v[t] = t === ALL ? n - Math.max(0, need) : n;
          }
          byOut.set(out, v);
          return v;
        };
        const how: Many = { bit: (i) => bitAt.get(i) ?? 0, units, pips: (i) => infoOf(slotAt(i).cost!).pips };
        if (atOnce || (typeof PR === "number" && !none) || plain.some(trigHelps) || steps.some((x) => x.pips.length > 0 && (x as HeldStep).taps === undefined)) return how;
        const states: StepTaps[] = [], ids = new Map<string, number>(), ways = new Map<number, Map<number | string, readonly number[]>>(), lefts = new Map<number, Map<number, number>>();
        const ofOut = <K, V>(m: Map<number, Map<K, V>>, out: number): Map<K, V> => { let x = m.get(out); if (x === undefined) m.set(out, (x = new Map())); return x; };
        const stateOf = (tapped: string[], pool: readonly number[]): number => { const key = `${tapped.sort().join(",")}|${pool.slice().sort((a, b) => a - b).join(",")}`; let id = ids.get(key); if (id === undefined) { id = states.length; ids.set(key, id); states.push({ tapped, pool, hold: [], costs: [] }); } return id; };
        const from = tapsAfter(steps), helpers = plain.filter(helpsOf);
        const alikeNow = (i: number): string => sameSteps(i, helpsOf(i)) ?? `u${i}`;
        // OF THE SETS, only where nothing is joined and nothing is kept back: else a set not paid in the order of the hand is asked of `relaxedPays`, which can refuse one an order pays, so of two sets that differ in which of a kind they hold one may be paid and the other not. (The roof is over the orders alone, and takes them as one all the same.)
        if (!jointOn && none) how.alike = alikeNow;
        // Past thirty of them two share a bit: no walk and no roof.
        if (helpers.length > 30) return how;
        stateOf(from.tapped, from.pool);
        const holdOut = (out: number): readonly PaySource[] => (none ? [] : heldBoard(boardOf(out), true));
        how.left = (out, state) => {
          const of = ofOut(lefts, out);
          let n = of.get(state);
          if (n === undefined) {
            spend(3);
            const s = states[state]!, b = boardOf(out);
            n = s.pool.length - Math.max(0, need);
            for (const x of b) if (!s.tapped.includes(x.key)) n += unitsMax(x);
            if (!none) for (const x of holdOut(out)) if (!s.tapped.includes(x.key) && !b.some((y) => y.key === x.key)) n += unitsMax(x);
            of.set(state, n);
          }
          return n;
        };
        const all = helpers.reduce((b, i) => b | bitAt.get(i)!, 0), costs = typeof PR === "number" ? [] : PR.costs;
        if (!jointOn && none) how.walk = (out, state, i) => {
          const ci = infoOf(slotAt(i).cost!), of = ofOut(ways, out), key = ci.id * 16_777_216 + state;
          let to = of.get(key);
          if (to === undefined) { spend(10); const board = boardOf(out), s = states[state]!, st = stampStep([{ board, pips: ["any"], taps: s } as HeldStep], board, ci.pips, board, []); of.set(key, (to = [st.taps === undefined ? -1 : stateOf([...s.tapped, ...st.taps.tapped], st.taps.pool)])); }
          return to[0]!;
        };
        /** A helper that brings a source of its own is no other's like: the states name that source. */
        const own = (i: number): boolean => boardOf(bitAt.get(i)!).some((x) => !now.some((y) => y.key === x.key)), names = new Map<number, string>();
        const nameOf = (i: number): string => { let v = names.get(i); if (v === undefined) names.set(i, (v = helpsOf(i) && own(i) ? `u${i}` : alikeNow(i))); return v; };
        if (how.walk !== undefined) { how.roof = roofOver(plain, how, nameOf); walkAt = stateOf; return how; }
        // UNDER THE JOINT RUNS, or a reserve. `commitWays` reads the hold board of what is out and of all that could be: a source must make the same colours on both.
        const top = new Map(boardOf(all).map((x) => [x.key, x])), sameColours = (x: PaySource): boolean => { const y = top.get(x.key); return y !== undefined && y.colors === x.colors && JSON.stringify(y.bonus) === JSON.stringify(x.bonus); };
        const runs = now.every(sameColours) && helpers.every((i) => boardOf(bitAt.get(i)!).every(sameColours)) ? runsOf(plain.filter((i) => !helpsOf(i)), how.left(all, 0), nestedNow(from.pool)) : null;
        if (runs === null) { delete how.left; return how; }
        how.ways = (out, state, pips) => {
          const of = ofOut(ways, out), key = `${state}|${pips.join()}`;
          let to = of.get(key);
          if (to === undefined) {
            const s = states[state]!, free = (b: readonly PaySource[]): readonly PaySource[] => b.filter((x) => !s.tapped.includes(x.key));
            to = [...new Set(commitWays(pips, free(boardOf(out)), s.pool, free(holdOut(out)), free(holdOut(all)), costs, spend).map((x) => stateOf([...s.tapped, ...x.tapped], x.pool)))];
            of.set(key, to);
          }
          return to;
        };
        how.roof = roofOver(plain, how, nameOf, runs);
        walkAt = stateOf;
        return how;
      };
      /** Of any two sources of the boards of this choice (or units in `pool`), do the colours of one hold the other's or share none, and has none a tap bonus? The order of the pips of a payment changes nothing then (`classOf`, with the proof). */
      const nestedNow = (pool: readonly number[]): boolean => {
        const of = new Set<number>(pool);
        for (const x of boardAfter(plain.filter(helpsOf)).concat(ledgerBoard())) { if (x.bonus !== undefined && x.bonus.length > 0) return false; of.add(x.colors); }
        for (const a of of) for (const b of of) if ((a & b) !== 0 && (a & b) !== a && (a & b) !== b) return false;
        return true;
      };
      const plainPips = (pips: readonly (number | "any")[]): boolean => pips.every((p) => p === "any" || (p & (p - 1)) === 0);
      /** What a payment of some of these spells together can ask for (`runPips`: in the order of the hand), each list once and none of more than `most` pips, the longest first. Null where the lists are too many. `nested` (`nestedNow`): of pips of one colour or any the order changes nothing, and lists that differ in it alone are one. */
      const runsOf = (spells: readonly number[], most: number, nested: boolean): readonly (readonly (number | "any")[])[] | null => {
        const lists = new Map<string, readonly (number | "any")[]>([["", []]]);
        for (const i of spells) for (const had of [...lists.values()]) {
          const pips = [...had, ...infoOf(slotAt(i).cost!).pips];
          if (nested && plainPips(pips)) pips.sort((a, b) => (a === "any" ? 64 : a) - (b === "any" ? 64 : b));
          const key = pips.join();
          if (pips.length > most || lists.has(key)) continue;
          if (lists.size > 400) return null;
          spend(1);
          lists.set(key, pips);
        }
        lists.delete("");
        return [...lists.values()].sort((a, b) => b.length - a.length);
      };
      const NO_MANY = (): null => null;
      /** WHAT A SET IS CHOSEN BY: the mana value of each card (`worthNow`). PAYOFFS FIRST (the owner's rule) where one of them costs less than that: a permanent that goes on giving (`isPayoff`) is then worth what it costs now, the most that is off any of them and one more, so that none costing as much and giving nothing more is taken for the mana off it. */
      const payoffWorth = (of: readonly number[]): number => { let n = 0; if (cutOn) for (const i of of) n = Math.max(n, offNow(slotAt(i))); return n === 0 ? 0 : n + 1; };
      const worthIn = (i: number, payoff: number): number => { const c = slotAt(i); return payoff !== 0 && isPayoff(c) ? c.cost!.total + payoff : worthNow(c); };
      /** By how much these together are worth more than they cost. */
      const cutSlack = (of: readonly { i: number; mv: number }[]): number => { let n = 0; for (const x of of) n += x.mv - slotAt(x.i).cost!.total; return n; };
      /** The most a set of these that costs no more than `mana` can be worth, by the numbers alone. */
      const mostWorth = (of: readonly { i: number; mv: number }[], mana: number): number => {
        const most = Math.max(0, mana), best = new Array<number>(most + 1).fill(0);
        for (const x of of) { const n = slotAt(x.i).cost!.total; for (let m = most; m >= n; m--) best[m] = Math.max(best[m]!, best[m - n]! + x.mv); }
        return best[most]!;
      };
      /** THE PLAIN STEP'S CHOICE under the bound `mostMana`. With `extraCheck` on it is made again under a bound no turn reaches: another answer says the bound was too low. */
      const choosePlainNow = (spells: Parameters<typeof choices.choosePlainSpells>[0], rituals: Parameters<typeof choices.choosePlainSpells>[1], rankOf: Parameters<typeof choices.choosePlainSpells>[4], floor = 0): ReturnType<typeof choices.choosePlainSpells> => {
        manyMade = undefined;
        // WITH REDUCERS OUT a set is worth more than is paid for it (`worthIn`), so the mana does not bound its worth: the most that much mana can buy does (`mostWorth`), or with a ritual in hand the mana and all that is off. The count of a big hand (`manySets`) takes the two as one and is not asked: such a choice is the search's, within its budget: measured 2027-01-01 over the 277 decks (400 games of ten turns, both plays), it ran out in 9 choices of two lists, Enduring Enchantments and Guided by Nature (twice among them), which then took the best set found.
        // WHERE THE LIFE IS NOT THERE FOR ALL OF THEM, each set is asked for it too (`lifeThere`): the best set that both the mana and the life pay. The count of a big hand knows no life, so it is not asked then either.
        const short = lossOn && !lifeThere(spells.map((x) => slotAt(x.i))), pays: typeof payableSet = short ? (r, sp) => lifeThere(sp.map(slotAt)) && payableSet(r, sp) : payableSet;
        const off = cutOn ? cutSlack(spells) : 0, many = off === 0 && !short ? manySets : NO_MANY;
        const stopped = searchLog.choices, bound = mostMana(), most = off === 0 ? bound : rituals.length === 0 ? mostWorth(spells, bound) : bound + off, pick = choices.choosePlainSpells(spells, rituals, most, pays, rankOf, floor, many);
        if (extraCheck.on) {
          const cut = searchLog.choices, all = apart(() => choices.choosePlainSpells(spells, rituals, most + 100, pays, rankOf, floor, many));
          // (A choice that spent its budget is held against nothing.)
          if (searchLog.choices !== cut || cut !== stopped) searchLog.choicesUnchecked++;
          else if (JSON.stringify(all) !== JSON.stringify(pick)) throw new Error(`legacy: the plain step at T${turn} chose ${JSON.stringify(pick)} under a bound of ${most} mana, and ${JSON.stringify(all)} is payable`);
        }
        return pick;
      };
      let witness = new Map<number | string, { i: number; ritual: boolean }[]>();
      let choiceMemo = new Map<number | string, boolean>();
      /** THE KEY OF A SET (the answer does not read the order it was asked in: `orderedPayable` starts from its own canonical order): its indices as bits where they fit, the sorted lists as text where they do not. */
      const setKey = (r: readonly number[], sp: readonly number[]): number | string => {
        let key = 0;
        for (const i of sp) { if (i >= 26) return `${r.slice().sort((a, b) => a - b).join(",")}|${sp.slice().sort((a, b) => a - b).join(",")}`; key += 1 << i; }
        for (const i of r) { if (i >= 26) return `${r.slice().sort((a, b) => a - b).join(",")}|${sp.slice().sort((a, b) => a - b).join(",")}`; key += (1 << i) * 67108864; }
        return key;
      };
      /** Do the permanents of `sp` that a gate counts leave the board as it stands, whichever of them are out? Every non-empty part of them is built (`boardAfter`, which hands back the real board for the same sources) and must be the real board; more than four such permanents are not asked (the orders are). Kept per set of them. */
      let noGateMemo = new Map<number, boolean>();
      const turnsNoGate = (sp: readonly number[]): boolean => {
        let bits = 0, h = 0;
        for (let k = 0; k < sp.length; k++) { const i = sp[k]!; if (helpsOf(i)) { if (i >= 30) return false; bits |= 1 << i; h++; } }
        if (h === 0) return true;
        if (h > 4) return false;
        let v = noGateMemo.get(bits);
        if (v === undefined) {
          const idx = sp.filter(helpsOf);
          const real = ledgerBoard();
          // With no scaling tap in play the whole set answers for its parts: a part opens no gate the whole does not, and a source its gate leaves as it was in the whole is so in the part.
          v = scaleLive > 0 || !direct || boardAfter(idx) === real;
          const parts = 1 << h, byWhole = scaleLive === 0 && direct;
          if (!byWhole || boardCheck.on) for (let m = 1; m < parts && v; m++) if (boardAfter(idx.filter((_, k) => ((m >> k) & 1) === 1)) !== real) { if (byWhole) throw new Error(`legacy: a part of a set changes the board at T${turn} and the set does not`); v = false; }
          noGateMemo.set(bits, v);
        }
        return v;
      };
      const kindOf = (r: readonly number[], sp: readonly number[]): { i: number; ritual: boolean; helps: boolean }[] => [...r.map((i) => ({ i, ritual: true, helps: false })), ...sp.map((i) => ({ i, ritual: false, helps: helpsOf(i) }))];
      // L1, CAST-TRIGGER MANA IN THE CHOICE. `mayFire(set)`: can some cast of this set make trigger mana, given the triggers on the battlefield (their counts as they stand) and the trigger permanents of the set itself (they trigger the casts AFTER them)? A set that cannot is
      // asked exactly as it was with the flag off (`orderedPayable`, joint runs). One that can is asked by `trigOrdered`: a depth-first search over the orders (the canonical order first, a prefix cut when its steps cannot be paid) that makes each cast's mana after its payment (`trigSim`).
      // The card at an index does not change while the choice is made (the hand and the command zone are as they stand until the picked set is cast), so its types, its own cast-trigger lines and the number of its pips are read once per index (#2023: `mayFire` is asked of every set the choice asks).
      let kindAt: number[] = [];
      const kindOfIdx = (i: number): number => (kindAt[i] ??= kindsOfSlot(slotAt(i)));
      let ownAt: (CastTrigDef[] | null)[] = [];
      const ownOfIdx = (i: number): CastTrigDef[] | null => { let d = ownAt[i]; if (d === undefined) { d = castDefs.get(slotAt(i)) ?? null; ownAt[i] = d; } return d; };
      let pipsAt: number[] = [];
      const pipsOfIdx = (i: number): number => (pipsAt[i] ??= infoOf(slotAt(i).cost!).pips.length);
      const mayFire = (r: readonly number[], sp: readonly number[]): boolean => {
        if (!castOn) return false;
        for (const e of castTrigs) {
          const d = e.def;
          let m = 0;
          for (const i of r) if (matchesKinds(d, kindOfIdx(i))) m++;
          for (const i of sp) if (matchesKinds(d, kindOfIdx(i))) m++;
          if (m === 0) continue;
          if (d.first) { if (casts === 0) return true; continue; }
          if (d.nth !== 0) { const n0 = e.nTurn === turn ? e.n : 0; if (n0 < d.nth && n0 + m >= d.nth) return true; continue; }
          return true;
        }
        for (const i of sp) {
          const defs = ownOfIdx(i);
          if (defs === null) continue;
          for (const d of defs) {
            if (d.first) continue;
            let m = 0;
            for (const j of r) if (matchesKinds(d, kindOfIdx(j))) m++;
            for (const j of sp) if (j !== i && matchesKinds(d, kindOfIdx(j))) m++;
            if (m > 0 && (d.nth === 0 || m >= d.nth)) return true;
          }
        }
        return false;
      };
      /** Could casting spell `i` ever matter to a trigger: it is one, it matches one standing on the battlefield, or it matches one carried by another candidate of this step (cast first, that one's trigger fires on `i`)? The choice then does not assume a smaller set pays when a bigger one does (mana made by a cast pays later casts). */
      const trigHelps = (i: number): boolean => {
        if (!castOn) return false;
        if (ownOfIdx(i) !== null) return true;
        const k = kindOfIdx(i);
        if (castTrigs.some((e) => matchesKinds(e.def, k))) return true;
        for (const j of plain) { if (j === i) continue; const ds = ownOfIdx(j); if (ds !== null && ds.some((d) => matchesKinds(d, k))) return true; }
        return false;
      };
      /** An upper bound on the mana the casts of the candidates can make, for the choice's cap (counts ignored). */
      const trigBound = (): number => {
        if (!castOn) return 0;
        const defs = castTrigs.map((e) => e.def);
        for (const i of plain) { const d = ownOfIdx(i); if (d !== null) defs.push(...d); }
        if (defs.length === 0) return 0;
        let n = 0;
        for (const d of defs) {
          let m = 0;
          for (const i of plain) if (matchesKinds(d, kindOfIdx(i))) m++;
          for (const x of ritualsIn) if (matchesKinds(d, kindOfIdx(x.i))) m++;
          n += d.first || d.nth !== 0 ? (m > 0 ? d.mana : 0) : d.mana * m;
        }
        return n;
      };
      /** THE COUNT BEFORE THE SEARCH (#2023): true when no order of the set can be paid because its pips and the hold-up number more than the mana there can be, so `trigOrdered` is not asked. Measured at 2,000 trials, both arms: of the sets the search refused, the count refuses 43,678 of 44,070 on kuja, 45,032 of 45,461 on amarant and 1,281 of 1,350 on otterly, and the order checks fall from 419,984 to 8,944 on kuja; every per-game record is what it was.
       *  SOUND BY COUNTING, not by asking the payer of a looser turn (committed taps are not monotone in their sources, so a bigger board proves nothing; a count is monotone by construction). The set is paid only if `trigSim` pays a COMPLETE order of it: the turn's steps and one step per cast, under the hold `holdArg(heldBoard(...), PR)`.
       *  With no permanent of the set that a gate counts, every board of those steps is `ledgerBoard()` as it stands (`boardAfter`) and the units born by the casts BEFORE that step, one source of one unit each: a ritual's `adds` and the units the triggers make. What the last cast makes is on no step's board.
       *  So the born units an order can spend are at most `mostOverSet` (cast-trigger.ts, with its proof), and `committedHeadroom` (commit.ts, with its proof) bounds the rest: a paid order has pips + h <= headroom + born, h being what the reserve needs at least (the numeric hold-up, or the shortest cost of R; `heldBoard` of the board is the hold board every such order is asked on).
       *  More than that: every complete order is refused, and the search answers null. Only that answer is taken here; the count never says yes.
       *  ASKED ONLY of committed taps with no trace and no commit counter (they count the checks the search makes), and never of a set with a permanent a gate counts (its boards differ by order: the search decides).
       *  L2 (a scaling tap read literally): a source's units then follow the board, so a permanent that raises the count of one that is on the battlefield and can still tap (`raises`, scaling.ts; `scaleRaise`) is a permanent a gate counts for this purpose (`helpsPerm`, and `noGates` is false once a read source has entered): such a set is never refused by the count, the search decides, and the proof above is left as it was. THE CHOICE: the headroom EXCLUDES the case, it does not take the largest board a source can reach. With no such permanent in the set, every board of the set's steps is `ledgerBoard()` as it stands, the same source objects, which is what the claim of `committedHeadroom` assumes; the boards of the turn's steps already made list the same source with the units it had then, never more than it has now (every count is monotone in the permanents, which only enter), and `committedHeadroom` takes the most over them. The turn's steps, the board, the reserve, the casts so far and the battlefield's triggers do not change during the choice, so the headroom and the live counts are read once.
       *  Under `memoCheck` the search runs all the same, and a set the count refused that an order pays throws. */
      const countOn = castOn && committedTaps && !rec && !ccOn;
      let trigRoom: number | undefined;
      let trigLive: LiveTrig[] | undefined;
      // The set as `mostOverSet` reads it, refilled per question (nothing keeps them).
      let overKinds: number[] = [], overOwn: (readonly CastTrigDef[] | undefined)[] = [], overAdds: number[] = [];
      const trigOver = (r: readonly number[], sp: readonly number[]): boolean => {
        if (!countOn) return false;
        if (!noGates) for (const i of sp) if (helpsOf(i)) return false;
        if (trigRoom === undefined) {
          const board = ledgerBoard();
          let h = 0;
          if (typeof PR === "number") h = PR; else if (PR.costs.length > 0) { h = Infinity; for (const c of PR.costs) if (c.length < h) h = c.length; }
          trigRoom = committedHeadroom(ledgerSteps, board, h > 0 ? heldBoard(board, true) : undefined) - h;
        }
        let room = trigRoom;
        for (const i of r) room -= pipsOfIdx(i);
        for (const i of sp) room -= pipsOfIdx(i);
        // Payable by count before any mana a cast makes: the search decides.
        if (room >= 0) return false;
        const kinds = overKinds, own = overOwn, adds = overAdds;
        kinds.length = 0; own.length = 0; adds.length = 0;
        for (const i of r) { kinds.push(kindOfIdx(i)); own.push(undefined); adds.push(addsOf.get(i)!.length); }
        for (const i of sp) { kinds.push(kindOfIdx(i)); own.push(ownOfIdx(i) ?? undefined); adds.push(0); }
        return room + mostOverSet((trigLive ??= castTrigs.map((e) => ({ def: e.def, n: e.nTurn === turn ? e.n : 0 }))), casts, kinds, own, adds) < 0;
      };
      /** One order of a set, paid step by step with the mana each cast makes born after its payment. Memoised per order. */
      const trigSim = (order: readonly { i: number; ritual: boolean }[], final: boolean): boolean => {
        const key = `T${final ? "F" : "P"}${keeperKey()}${order.map((x) => `${x.i}${x.ritual ? "r" : ""}`).join(",")}`;
        const known = payMemo.get(key);
        if (known !== undefined && !opts.memoCheck) return known;
        if (known === undefined) spend(10 * order.length);
        const steps = ledgerSteps.slice();
        const born: PaySource[] = [];
        const added: number[] = [];
        const live: LiveTrig[] = castTrigs.map((e) => ({ def: e.def, n: e.nTurn === turn ? e.n : 0 }));
        const got: CastTrigDef[] = [];
        let count = casts;
        for (const x of order) {
          const base = boardAfter(added);
          const c = slotAt(x.i);
          steps.push({ board: born.length === 0 ? base : [...base, ...born], pips: infoOf(c.cost!).pips });
          if (x.ritual) addsOf.get(x.i)!.forEach((colors, k) => born.push({ key: `t${temps.length + born.length}.${x.i}.${k}`, mana: 1, colors }));
          else added.push(x.i);
          got.length = 0;
          fire(live, kindOfIdx(x.i), count, got);
          count++;
          for (const d of got) for (let k = 0; k < d.mana; k++) born.push({ key: `c${temps.length + born.length}`, mana: 1, colors: d.colors });
          const own = x.ritual ? undefined : castDefs.get(c);
          if (own !== undefined) for (const d of own) live.push({ def: d, n: 0 });
        }
        // A PREFIX is judged on its steps alone (a permanent cast later can turn on a source the reserve needs, so the hold is asked of a complete order only, as `orderedPayable` does).
        const ok = payCheck(steps, final ? holdArg(heldBoard(boardAfter(added), true), PR) : { board: [], mana: 0 });
        if (known !== undefined) stale("trig-order", key, known, ok);
        payMemo.set(key, ok);
        return ok;
      };
      /** The first order of `items` that `trigSim` pays, or null. Canonical order first (rituals, then hand index); a prefix whose steps cannot be paid is cut, interchangeable siblings (the same cost and card types, nothing a gate or a trigger reads) are tried once.
       *  CEILING: at most 3000 prefixes are tried per set (L1); a set whose only paying order lies beyond that reads as unpayable. A prefix is cut on its steps alone and the hold is asked of complete orders only, so no order is missed for a reserve a later permanent would free. Measured at 2000 trials, both arms, the three in-scope decks (amarant 51636 searches, kuja 49479, otterly 1359): 0 hits (the earlier cap of 400 was hit 14, 11 and 3 times). The commander burst counter (`fastFirst`) also ignores cast-trigger mana, on purpose: it is a counter and decides nothing. */
      const trigOrdered = <T extends { i: number; ritual: boolean }>(items: readonly T[]): T[] | null => {
        const canon = items.slice().sort((a, b) => Number(b.ritual) - Number(a.ritual) || a.i - b.i);
        const used = new Array<boolean>(canon.length).fill(false);
        const sigOf = (x: T): string => x.ritual ? `r${x.i}` : (castDefs.get(slotAt(x.i)) !== undefined || helpsOf(x.i)) ? `u${x.i}` : `s${infoOf(slotAt(x.i).cost!).id}:${kindOfIdx(x.i)}`;
        let budget = 3000;
        const go = (prefix: T[]): T[] | null => {
          const tried = new Set<string>();
          for (let k = 0; k < canon.length; k++) {
            if (used[k]) continue;
            const x = canon[k]!;
            const sig = sigOf(x);
            if (tried.has(sig)) continue;
            tried.add(sig);
            if (budget-- <= 0) return null;
            const next = [...prefix, x];
            if (!trigSim(next, next.length === canon.length)) continue;
            if (next.length === canon.length) return next;
            used[k] = true;
            const r = go(next);
            used[k] = false;
            if (r !== null) return r;
          }
          return null;
        };
        return canon.length === 0 ? [] : go([]);
      };
      /** L2: `orderedPayable` FOR A SET WITH MANY HELPERS (every Elf helps Priest of Titania), the same answer and the same order found. `orderedPayable` asks every order of a set that holds a helper, each a whole payment check: n! of them when none pays (GuidedByNature_C14: 73% of the run).
       *  A CHECK OF AN ORDER is the turn's steps replayed in order (`committedPayableFresh`): the stamped ones as they were, then each step of the order by `commitStep` on the sources still untapped, with the pool, under the hold of the check, which is the same for every order of a set (the reserve R of this plain step on the hold board after EVERY permanent of the set, `orderPays`). So a step is a function of the steps before it alone, `stampStep` with that hold makes the same taps,
       *  and the last step of an order is asked as the check asks it (`lastStepAfter`, commit.ts). An order is therefore searched step by step from the taps the turn has made: a step that cannot be paid ends every order that begins so (a joint run that cannot be paid is not paid with a spell more: its one payment is exact, and a payment that pays still pays with a pip less),
       *  and what follows a prefix depends only on WHICH spells are out (the boards, `boardAfter`), the sources tapped, the pool left and the run still open: a state found to lead to no paid order is not searched again. The orders are tried in `orderedPayable`'s own order (canonical first, then by position), a cut drops only orders that are not paid, and an order other than the canonical one is returned only when the set passes `relaxedPays`, the filter `orderedPayable` puts before its permutations (it is not proven implied by a paid order under committed taps, so it is kept where it was): the first paid order is the one `orderedPayable` finds. `memoCheck` asks both and throws on a difference.
       *  #2027 (speed alone, every answer kept): the states are numbers shared by every set of the plain step, spells that cannot be told apart are one class (an order that differs only in which of two such spells comes first is asked once), a set whose pips outnumber the room of its biggest board is refused before any order (`committedHeadroom`), and a branch is left when the spells still to cast need more than the sources left can make.
       *  A set with a ritual, a numeric hold-up to keep, a turn whose steps carry no taps, or one of more than 256 classes is left to `orderedPayable`. */
      type Ordered = { i: number; ritual: boolean; helps: boolean };
      /** What the search reads of a biggest board: the room of the count before the search, the number of the state the turn's steps leave under its hold (`root`), and (read when a search follows its steps) the most units each of its sources makes and the sum of them over the sources the turn's steps left untapped. */
      interface ScaleBig { room: number; root: number; units?: Map<string, number>; free: number }
      /** A step of the search: the step, the bits of the sources it tapped (`more`: those past sixty), its pool as text, and the number of the state it leads to. */
      interface ScaleStep { st: HeldStep; lo: number; hi: number; more: bigint; pool: string; next: number }
      /** EVERYTHING THE SEARCH KEEPS FOR THE PLAIN STEP, made when a set first comes to it (#2027: a turn with no such set makes none of it). Returns the question the choice asks. */
      const scaleMake = (): ((r: readonly number[], sp: readonly number[]) => Ordered[] | null) => {
        /** The turn's steps as the search replays them (every one with its taps), or null when a step carries none; the pool they leave is that of the last stamped step with pips (a tap step names none; `stateOf`, commit.ts). The turn's steps do not change while the choice is made. */
        scaleTapsNow();
        const base: readonly HeldStep[] | null = heldMode ? (ledgerSteps.every((x) => x.pips.length === 0 || x.taps !== undefined) ? ledgerSteps : null) : shadowOk && shadowAt === ledgerSteps.length ? shadowSteps : null;
        let basePool = "";
        if (base !== null) for (let k = base.length - 1; k >= 0; k--) { const t0 = base[k]!.taps; if (t0 !== undefined && base[k]!.pips.length > 0) { basePool = t0.pool.join(","); break; } }
        const turnTaps = tapsAfter(base ?? []);
        const costs: HoldCosts = typeof PR === "number" ? [] : PR.costs;
        /** What the reserve needs at least: the shortest cost of R (0 for none). */
        let needR = 0;
        if (costs.length > 0) { needR = Infinity; for (const c of costs) if (c.length < needR) needR = c.length; }
        // A STATE OF THE SEARCH IS A NUMBER, the same number in every set of this plain step (`states`): the spells out (one bit per class and how many of it are cast), the open run, the sources the search has tapped BEFORE the open run's step (one bit a source) and the pool left there (the run's step is a function of those and its spells; the pool is the last stamped step's, `stateOf`), and under a reserve the biggest board, whose hold board the steps are decided on.
        // More than 256 classes, and the search is not run (the orders are asked in turn).
        const states = new Map<string, number>();
        const stateOfText = (text: string): number => { let id = states.get(text); if (id === undefined) { id = states.size; states.set(text, id); } return id; };
        /** A step from a state by a spell of a class (`state * 512 + class * 2`), stamped once: a step is the same step in every set that reaches the state with a spell of the class. `UNPAID`: no taps pay it. `lasts`: the same question of a LAST step, answered as the check answers it (`lastStepAfter`). */
        const steps = new Map<number, ScaleStep>();
        const lasts = new Map<number, boolean>();
        const UNPAID: ScaleStep = { st: { board: [], pips: [] }, lo: 0, hi: 0, more: 0n, pool: "", next: -1 };
        const tapBits = new Map<string, number>();
        const castBitOf: number[][] = [];
        let castBitNext = 0;
        /** THE COUNT BEFORE THE SEARCH (`committedHeadroom`, with its proof), kept per biggest board: the turn's steps, the reserve and the hold board of a board do not change while the choice is made, so the room of a board is read once. */
        const bigs = new Map<readonly PaySource[], ScaleBig>();
        const bigOf = (big: readonly PaySource[]): ScaleBig => {
          let b = bigs.get(big);
          if (b === undefined) { spend(20); b = { room: committedHeadroom(ledgerSteps, big, needR > 0 ? heldBoard(big, true) : undefined), root: stateOfText(`0.0|0.0|0|0.0|${basePool}${costs.length === 0 ? "" : `@${bigs.size}`}`), free: 0 }; bigs.set(big, b); }
          return b;
        };
        /** THE SPELLS OF A SET THAT ARE INTERCHANGEABLE, as a class number per candidate index (the hand, the board and the marks stand until a cast). Two spells of one class give the search the same steps whichever is cast: the same pips (one cost, `infoOf`), the same mark, and the same boards after them, whatever else is out.
         *  A spell that is no helper adds no permanent to a hypothetical board (`boardAfter`). A helper that no board gate counts changes a board only through the counts of the read sources on the battlefield (`buildBoard` reads `perms` for a gate and for `scaleNow`, nothing else), and each of those counts is a function of the permanents' `countKey`s alone (scaling.ts): the same keys, the same boards.
         *  A helper a board gate counts is a class of its own.
         *  UNDER THE JOINT RUNS the pips of a run are listed in hand order (`runPips`), and with them stand the units a payment leaves: so a spell of a run is a class of its own there, but where that order changes nothing (`orderless`).
         *  It changes nothing where every pip is of one colour or any, no source has a tap bonus, and of any two sources (or units in the pool) the colours of one hold the other's or share none (`nested`). PROOF. The sources tapped are those the counts keep (`commitTaps`), which read the pips as a set. Of the units made, the pips of one colour come first, each taking the narrowest that fits (`rec`). The units that can be a colour are then one inside the other, narrowest first, so no choice shuts a later pip out that another would have let in, and what is taken of the units of one set of colours is the smaller of their number and of the pips the narrower ones inside it did not pay: a number, whatever the order. The generic pips follow, in one order. */
        const nested = jointOn && nestedNow(basePool === "" ? [] : basePool.split(",").map(Number));
        const orderless = (pips: readonly (number | "any")[]): boolean => nested && plainPips(pips);
        const classAt: number[] = [];
        const classIds = new Map<string, number>();
        const classOf = (i: number, helps: boolean): number => {
          const known = classAt[i];
          if (known !== undefined) return known;
          const slot = slotAt(i);
          const sig = (jointOn && !helps && !orderless(infoOf(slot.cost!).pips) ? null : sameSteps(i, helps)) ?? `u${i}`;
          let c = classIds.get(sig);
          if (c === undefined) { c = classIds.size; classIds.set(sig, c); }
          classAt[i] = c;
          return c;
        };
        const roomOfBits = new Map<number, number>();
        /** Has this choice asked its roof (`manySets`) of an order search? Then every set after it is asked of it first. */
        let roofed = false;
        /** The dead states of the search under way: a state found to lead to no paid order of the set (`deadAt[state]` is the search's number). */
        const deadAt: number[] = [];
        let serial = 0;
        /** The first order of `canon` that `orderPays` pays, as `orderedPayable` finds it; null for none; undefined when the states cannot be named (see above). `big`: the board with every permanent of the set out. */
        const search = (canon: readonly Ordered[], big: readonly PaySource[], base: readonly HeldStep[]): Ordered[] | null | undefined => {
          // THE COUNT FIRST (`committedHeadroom`, with its proof): every board of every order lists the sources of the biggest board (every permanent of the set out), each with at most the units it has there (a count only rises with a permanent, a gate only turns on), and the hold is asked on that board's hold board. More pips than that room, with what the reserve needs at least, is a "no" for every order.
          const ofBig = bigOf(big);
          const n = canon.length;
          let left = 0;
          for (const x of canon) {
            const np = pipsOfIdx(x.i);
            // A spell with no pip is no step the check counts as its last (`committedPayableFresh`: the last step WITH pips): such a set is left to the orders asked in turn.
            if (np === 0) return undefined;
            left += np;
          }
          if (needR + left > ofBig.room) return null;
          spend(10 + n);
          const hold = heldBoard(big, true);
          // EVERYTHING AS ONE PAYMENT on the biggest board (#2120): the taps of a paid order, together, are one (each source makes there at least what it made, and the hold stands on what they leave), and one payment is decided exactly. Not paid so, no order is.
          if (n > 2 && !lastStepAfter(base, big, runPips(canon), hold, costs)) return null;
          const real = ledgerBoard();
          // ONE SPELL: its one step is the last, asked of the board as it stands.
          if (n === 1) {
            const c = classOf(canon[0]!.i, canon[0]!.helps);
            if (c >= 256) return undefined;
            const tk = ofBig.root * 512 + c * 2;
            let ok = lasts.get(tk);
            if (ok === undefined) { ok = lastStepAfter(base, real, infoOf(slotAt(canon[0]!.i).cost!).pips, hold, costs); lasts.set(tk, ok); }
            return ok ? canon.slice() : null;
          }
          // INTERCHANGEABLE SPELLS ARE TRIED ONCE (`classOf`): of the spells of one class not yet cast, only the first in hand order is tried at a point. The orders left out are those that cast a later one of the class before an earlier one: such an order has the steps of the order with the two swapped (the same pips against the same boards, in the same sequence), which comes before it and was not paid, or the search would have ended there.
          // So the cut drops only orders that are not paid, and the first paid order is the one `orderedPayable` finds. The spells cast are then, per class, its first ones: the count per class names them.
          const cls: number[] = [], prev: number[] = [];
          for (let k = 0; k < n; k++) { const c = classOf(canon[k]!.i, canon[k]!.helps); if (c >= 256) return undefined; let p = -1; for (let j = k - 1; j >= 0; j--) if (cls[j] === c) { p = j; break; } cls.push(c); prev.push(p); }
          const castCount: number[] = [];
          const chain = base.slice();
          const used = new Array<boolean>(n).fill(false);
          const pick: Ordered[] = [];
          const added: number[] = [];
          let helpersLeft = 0;
          for (const x of canon) if (x.helps) helpersLeft++;
          /** The helpers cast, as bits of their hand index (the key `boardAfter` keeps a hypothetical board under); `helpWide`: one of them has an index the bits do not hold. */
          let helpBits = 0, helpWide = 0;
          /** The open joint run (`jointRuns`): the spells no gate counts cast since the last helper, paid as the one step at the end of `chain`. `runBits`: the same spells as their bits (a class and how many of it are cast). */
          let run: number[] = [];
          let runBits = 0, runMore = 0n;
          /** The spells cast, as bits (`castBitOf`). */
          let castBits = 0, castMore = 0n;
          // The steps of the search beside `chain` (index: the place in `chain` less the turn's steps), each with the bits of every source the search has tapped up to it, its pool, and the units of the biggest board's sources tapped up to it.
          const sLo: number[] = [], sHi: number[] = [], sMore: bigint[] = [], sPool: string[] = [], sUnits: number[] = [];
          // THE COUNT AT EVERY POINT, the claim of the count before the search asked again of what is left: a step still to pay takes one unit a pip, from the pool or from a source the search has not tapped, and a source on any board of the set is on the biggest board with at most the units it has there. So the pips still to pay number at most the pool and those units; more, and no order from here stamps every step. A step that leaves less than the rest needs is not followed: only orders that are not paid are dropped.
          if (ofBig.units === undefined) {
            const done = new Set<string>();
            for (const st of base) if (st.taps !== undefined) for (const k of st.taps.tapped) done.add(k);
            ofBig.units = new Map();
            for (const x of big) { const u = unitsMax(x); ofBig.units.set(x.key, u); if (!done.has(x.key)) ofBig.free += u; }
          }
          const bigUnits = ofBig.units, room = ofBig.free;
          const bigTag = costs.length === 0 ? "" : `@${ofBig.root}`;
          const me = ++serial;
          /** THE ROOF OF WHAT IS LEFT (`roofOver`, with its proof), for a choice with a set whose orders are many: the most pips ANY order can still pay from here, less than the count above where a source that counts permanents is tapped before they are out. Asked past `searchLimits.roofAfter` points of a search, so a choice whose sets are soon settled pays nothing for it. */
          let points = 0;
          const part = canon.filter((x) => x.helps).map((x) => x.i);
          /** Not asked while a run is open: its payment is not made yet. */
          const overRoof = (): boolean => {
            const how = manySets();
            if (how?.roof === undefined || run.length > 0) return false;
            spend(2 + (pick.length >> 1));
            let out = 0;
            for (const x of pick) out |= how.bit(x.i);
            const tapped = turnTaps.tapped.slice();
            for (let k = base.length; k < chain.length; k++) tapped.push(...chain[k]!.taps!.tapped);
            return left > how.roof(part, out, walkAt(tapped, pick.length === 0 ? turnTaps.pool : chain[chain.length - 1]!.taps!.pool));
          };
          if (roofed && overRoof()) return null;
          /** `left`: the pips of the spells not yet cast. `state`: the number of the state the prefix leaves. */
          const go = (state: number): Ordered[] | null => {
            if (deadAt[state] === me) return null;
            spend(1 + (n >> 2));
            // UNDER THE JOINT RUNS, WITH EVERY HELPER OUT, the rest is one run and one payment, whatever its order: asked at once (so no run is open here: the last helper closed it, or none is begun).
            if (jointOn && helpersLeft === 0 && n - pick.length > 1) {
              const rest = canon.filter((_, k) => !used[k]);
              spend(10);
              if (lastStepAfter(chain, boardAfter(added), runPips(rest), hold, costs)) return [...pick, ...rest];
              deadAt[state] = me;
              return null;
            }
            const board = helpWide > 0 ? boardAfter(added) : helpBits === 0 ? real : (hypoVer === boardVer ? hypo.get(helpBits) : undefined) ?? boardAfter(added);
            const last = pick.length + 1 === n;
            for (let k = 0; k < n; k++) {
              if (used[k] || (prev[k]! >= 0 && !used[prev[k]!])) continue;
              const x = canon[k]!;
              const joins = jointOn && !x.helps && run.length > 0;
              const tk = state * 512 + cls[k]! * 2;
              if (last) {
                // THE LAST STEP OF AN ORDER is asked as the check asks it (`lastStepAfter`: is it payable with the reserve kept), not stamped: nothing reads its taps.
                let ok = lasts.get(tk);
                if (ok === undefined) {
                  spend(10);
                  const open = joins ? chain.pop()! : undefined;
                  ok = lastStepAfter(chain, board, joins ? runPips([...run, x.i].map((i) => ({ i }))) : infoOf(slotAt(x.i).cost!).pips, hold, costs);
                  if (open !== undefined) chain.push(open);
                  lasts.set(tk, ok);
                }
                if (!ok) continue;
                pick.push(x);
                const order = pick.slice();
                pick.pop();
                return order;
              }
              // The bit of this cast: the class and how many of it are out.
              const c = cls[k]!, ord = castCount[c] ?? 0;
              const ofClass = (castBitOf[c] ??= []);
              let bit = ofClass[ord];
              if (bit === undefined) { bit = castBitNext++; ofClass[ord] = bit; }
              // Past thirty the bits go to a bigger number (#2120: a hand of sixty cheap spells ran out of them, and one set of twenty-four was then asked in every order).
              const low = bit < 30 ? 1 << bit : 0, high = bit < 30 ? 0n : 1n << BigInt(bit - 30);
              // A spell that joins the open run replaces the run's step by the bigger one, paid from the state before the run; any other spell is a step after the steps so far.
              const open = joins ? chain.pop()! : undefined;
              const at = chain.length - base.length;
              const pLo = at > 0 ? sLo[at - 1]! : 0, pHi = at > 0 ? sHi[at - 1]! : 0, pMore = at > 0 ? sMore[at - 1]! : 0n;
              let ss = steps.get(tk);
              if (ss === undefined) {
                spend(10);
                const st = stampStep(chain, board, joins ? runPips([...run, x.i].map((i) => ({ i }))) : infoOf(slotAt(x.i).cost!).pips, hold, costs);
                if (st.taps === undefined) ss = UNPAID;
                else {
                  let lo = 0, hi = 0, more = 0n;
                  for (const key of st.taps.tapped) {
                    let b = tapBits.get(key);
                    if (b === undefined) { b = tapBits.size; tapBits.set(key, b); }
                    if (b < 30) lo |= 1 << b; else if (b < 60) hi |= 1 << (b - 30); else more |= 1n << BigInt(b - 60);
                  }
                  const pool = st.taps.pool.join(",");
                  // The state it leads to: a spell of a run leaves the state before the run as it was (the run's step is not part of it); any other step is part of the state after it.
                  const inRun = jointOn && !x.helps;
                  const text = inRun
                    ? `${castBits | low}.${castMore | high}|${joins ? runBits | low : low}.${joins ? runMore | high : high}|${pLo}|${pHi}.${pMore}|${at > 0 ? sPool[at - 1]! : basePool}${bigTag}`
                    : `${castBits | low}.${castMore | high}|0.0|${pLo | lo}|${pHi | hi}.${pMore | more}|${pool}${bigTag}`;
                  ss = { st, lo, hi, more, pool, next: stateOfText(text) };
                }
                steps.set(tk, ss);
              }
              if (ss === UNPAID) { if (open !== undefined) chain.push(open); continue; }
              const np = pipsOfIdx(x.i);
              let spent = at > 0 ? sUnits[at - 1]! : 0;
              for (const t0 of ss.st.taps!.tapped) spent += bigUnits.get(t0) ?? 0;
              if (left - np > room - spent + ss.st.taps!.pool.length) { if (open !== undefined) chain.push(open); continue; }
              const oLo = sLo[at], oHi = sHi[at], oMore = sMore[at], oPool = sPool[at], oUnits = sUnits[at];
              sLo[at] = pLo | ss.lo; sHi[at] = pHi | ss.hi; sMore[at] = pMore | ss.more; sPool[at] = ss.pool; sUnits[at] = spent;
              left -= np;
              const before = run, beforeBits = runBits, beforeMore = runMore;
              if (joins) { run = [...run, x.i]; runBits |= low; runMore |= high; } else if (jointOn && !x.helps) { run = [x.i]; runBits = low; runMore = high; } else { run = []; runBits = 0; runMore = 0n; }
              castCount[c] = ord + 1; castBits |= low; castMore |= high;
              if (x.helps) { helpersLeft--; if (x.i < 30) helpBits += 1 << x.i; else helpWide++; }
              used[k] = true; pick.push(x); chain.push(ss.st); added.push(x.i);
              if (++points > searchLimits.points) throw STOP;
              if (points > searchLimits.roofAfter) roofed = true;
              const r = roofed && overRoof() ? null : go(ss.next);
              added.pop(); chain.pop(); pick.pop(); used[k] = false;
              if (x.helps) { helpersLeft++; if (x.i < 30) helpBits -= 1 << x.i; else helpWide--; }
              castCount[c] = ord; castBits &= ~low; castMore ^= high;
              run = before; runBits = beforeBits; runMore = beforeMore;
              left += np;
              if (open !== undefined) { chain.push(open); sLo[at] = oLo!; sHi[at] = oHi!; sMore[at] = oMore!; sPool[at] = oPool!; sUnits[at] = oUnits!; }
              if (r !== null) return r;
            }
            deadAt[state] = me;
            return null;
          };
          const found = orStopped(() => go(ofBig.root));
          if (points > searchLog.most.points) searchLog.most.points = points;
          if (found === undefined) { searchLog.points++; return leadOrder(canon); }
          if (found === null) return null;
          // `orderedPayable` asks the relaxation once the canonical order is not paid, and answers none when it fails, whatever the orders say: so it is asked here of an order found that is not the canonical one (the first the search follows).
          for (let k = 0; k < n; k++) if (found[k] !== canon[k]) return relaxedPays(canon) ? found : null;
          return found;
        };
        /** A SET WITH TOO MANY ORDERS TO SEARCH (`searchLimits`): the hand's order, or the one with its helpers first, the cheapest first, or none: the two `chooseMany` walks. */
        const leadOrder = (canon: readonly Ordered[]): Ordered[] | null => {
          if (orderPays(canon)) return canon.slice();
          const order = [...canon.filter((x) => x.helps).sort((a, b) => pipsOfIdx(a.i) - pipsOfIdx(b.i) || a.i - b.i), ...canon.filter((x) => !x.helps)];
          return orderPays(order) && relaxedPays(canon) ? order : null;
        };
        /** Every order asked in turn (`orderedPayable`), up to the limit. */
        const everyOrder = (items: readonly Ordered[]): Ordered[] | null => {
          if (budget.closing) return leadOrder(items.slice().sort((a, b) => a.i - b.i));
          const found = orStopped(() => orderedPayable(items, upTo(searchLimits.orders, orderPays, (n) => { if (n > searchLog.most.orders) searchLog.most.orders = n; }), relaxedPays));
          if (found !== undefined) return found;
          searchLog.orders++;
          return leadOrder(items.slice().sort((a, b) => a.i - b.i));
        };
        /** `memoCheck`: the orders left to ask of this plain step's sets, and the sets asked. */
        let checksLeft = searchLimits.orderCheck;
        const held = new Set<string>();
        return (r, sp) => {
          const plainSet = r.length === 0 && !noJoint && !(typeof PR === "number" && PR > 0);
          // THE COUNT BEFORE ANYTHING IS BUILT (three sets in four that come here are refused by it, GuidedByNature_C14): the same count `search` opens with, asked of the set as given. Under `memoCheck` the set goes the whole way, so the answer is still held against every order asked in turn.
          let big: PaySource[] | undefined;
          if (plainSet && base !== null && !opts.memoCheck) {
            let bits = 0, wide = false, need = needR;
            for (const i of sp) { if (helpsOf(i)) { if (i < 30) bits += 1 << i; else wide = true; } need += pipsOfIdx(i); }
            if (bits !== 0 || wide) {
              // The room of the biggest board, by the helpers of the set as bits where they fit (the key `boardAfter` keeps the board under).
              let room = wide ? undefined : roomOfBits.get(bits);
              if (room === undefined) { big = boardAfter(sp); room = bigOf(big).room; if (!wide) roomOfBits.set(bits, room); }
              if (need > room) return null;
            }
          }
          const items = kindOf(r, sp);
          if (!plainSet || base === null || !items.some((x) => x.helps)) return r.length > 0 ? orderedPayable(items, orderPays, relaxedPays) : everyOrder(items);
          const canon = items.slice().sort((a, b) => a.i - b.i);
          // A search that cannot name its states as small numbers is left to every order asked in turn: the same answer.
          // A spent budget (`budgeted`): the set is one the walk paid, and only the orders it follows are asked.
          const searched = budget.closing ? leadOrder(canon) : search(canon, big ?? boardAfter(sp), base);
          const found = searched === undefined ? everyOrder(items) : searched;
          // Every order of eight spells is 40,320, each a whole check: asked once a set, and as far as `searchLimits.orderCheck` goes for the step. A set not held against all of them is counted (`searchLog.ordersUnchecked`).
          const name = canon.map((x) => x.i).join();
          if (opts.memoCheck && !held.has(name)) {
            held.add(name);
            const ref = unspent(() => orStopped(() => orderedPayable(items, upTo(checksLeft, orderPays, () => { checksLeft--; }), relaxedPays)));
            // Once the budget is spent only the lead orders are asked: another order than the first of all is no fault, a set that no order pays is.
            if (ref === undefined || budget.closing) searchLog.ordersUnchecked++; else searchLog.ordersChecked++;
            if (budget.closing && ref === null && found !== null) throw new Error(`legacy: the set ${name} is paid at T${turn} once the budget is spent, and no order of it is payable`);
            if (!budget.closing && ref !== undefined && ((ref === null) !== (found === null) || (ref !== null && found !== null && ref.map((x) => x.i).join(",") !== found.map((x) => x.i).join(",")))) throw new Error(`legacy: the step-by-step order search finds ${found === null ? "none" : found.map((x) => x.i).join(",")} at T${turn} and every order asked in turn finds ${ref === null ? "none" : ref.map((x) => x.i).join(",")}`);
          }
          return found;
        };
      };
      let scaleAsk: ((r: readonly number[], sp: readonly number[]) => Ordered[] | null) | undefined;
      // L2: PAYABILITY IS NOT MONOTONE WHERE A READ SCALING SOURCE CAN PAY, AND THE CHOICE ASSUMES IT IS. The choice prunes a chosen set that is not payable unless a later candidate `helps` (a permanent that changes a board): it assumes adding a spell that changes no board never makes an unpayable set payable. Two ways the literal reading breaks that, each a null choice (a crash) when phase 2 asks the sets in another order than phase 1:
      // (1) SEPARATE STEPS AND A SOURCE OF TWO OR MORE UNITS. Each step taps whole sources, the one making more first among the equally flexible (`commitTaps`), and what it does not use waits in the pool: {B, C} paid in turn can fail where {A, B, C} is paid, A's tap leaving B a unit so B does not tap the source C needs (seed 14 of the engine test, T5: Arbor Adherent's two units of any colour, the first {U} spell spends both).
      // The old model gave these sources one unit; with one unit or none on the biggest board the choice could reach (every helper out), the board is one the flag-off game has, and the choice is as it is there.
      // (2) A HELPER SPLITS THE JOINT RUNS (`jointRuns`: a spell a count reads is a step of its own), and a run is paid as one exact step: {A, B, Z} (A and B one run, Z the helper after it) can be payable where {B, Z} is not (ElvenEmpire_KHC trial 1165 turn 11).
      // WHERE IT IS MONOTONE, AND THE MARK IS OFF: no read source that can still tap (`scaleLiveNow`: none can pay, none is raised, the boards are fixed); under the joint runs with no helper among the candidates in a deck that reads no cast-trigger mana (every set is one joint step, and a joint payment that pays still pays with a pip less; a set that fires a cast trigger is one spell a step); with the steps separate and every such source at one unit or none.
      // Otherwise every candidate is marked a helper: nothing is pruned for want of one, the choice still prunes on the mana bound. The joint runs split by a helper that only a board GATE counts, with no read source able to pay, is the flag-off case (#2025) and is left as it is.
      // CEILING: (1) marks on the units alone. A narrower rule (only a source whose units can be of several colours, or only when another source is the one maker of a colour) is not proven, so it is not used. Measured at 2,000 trials, both arms, six decks (abzan-defenders, tribal-tribal, mono-blue-tribal-tribal, ElvenEmpire_KHC, GuidedByNature_C14, Painbow_DMC; 52,211 choices with a read source standing, the mark on in 32,985): the choice with this mark, with the mark for (2) alone, and with every candidate marked are the same set in every one. So on that sample the mark changes no answer and costs only sets asked (GuidedByNature_C14, 1,000 trials: 161,324 with it, 148,414 with (2) alone, 226,220 with every candidate marked whenever a source stands).
      const scaleHelpsAt = (i: number): boolean => { const q = permAt(slotAt(i)); return q != null && scaleRaise(q); };
      const scaleMixNow = (): boolean => {
        const live = scaleLiveNow();
        if (live.length === 0) return false;
        // Under the joint runs a set is paid in runs unless it fires a cast trigger (`noJoint` is still false while the choice asks: a set that fires is searched one spell a step by `trigOrdered`, one that does not is paid in runs even in a deck that reads cast-trigger mana). So a helper marks every candidate whatever the deck reads; and "no helper, so every set is one joint step" holds only where no set can fire.
        if (jointOn && plain.some(scaleHelpsAt)) return true;
        if (jointOn && !castOn && !plain.some(helpsOf)) return false;
        const big = boardAfter(plain.filter(helpsOf));
        for (const x of live) for (const y of big) if (y.key === x.key) { if (y.mana >= 2) return true; break; }
        return false;
      };
      /** The order a set is paid in, or null: step by step (`scaleMake`) where a source counts permanents, or where the orders are too many to ask each. */
      const inOrder = (r: readonly number[], sp: readonly number[]): { i: number; ritual: boolean }[] | null => (scaleOn && scaleLive > 0 || budget.closing || (r.length === 0 && sp.length > ORDERS) ? (scaleAsk ??= scaleMake())(r, sp) : orderedPayable(kindOf(r, sp), orderPays, relaxedPays));
      const payableSet = (r: readonly number[], sp: readonly number[]): boolean => {
        // Every answer is kept, the refusals too: phase 2 of the choice asks again what phase 1 settled.
        const key = setKey(r, sp);
        const known = choiceMemo.get(key);
        return known === undefined ? answerSet(r, sp, key, known) : opts.memoCheck ? unspent(() => answerSet(r, sp, key, known)) : known;
      };
      const answerSet = (r: readonly number[], sp: readonly number[], key: number | string, known: boolean | undefined): boolean => {
        spend(10);
        const fires = mayFire(r, sp);
        if (!fires && direct && r.length === 0 && (noGates || turnsNoGate(sp))) {
          // NO RITUAL AND NO PERMANENT THAT CHANGES A BOARD (none a gate counts, or every part of those that one counts leaves the board the same sources, `turnsNoGate`): every step of every order is paid against the board as it stands. Where no spell is one a gate counts, the order asked is the canonical one (hand index), which `orderedPayable` would find or none.
          // WHERE ONE IS, THE ORDERS ARE NOT ALIKE (#2128, n9002-83): it is a step of its own beside the joint runs (`jointRuns`), and a step paid alone may tap what a later one needs. So the set is asked as one payment, which every order comes to at best, and then of the orders. (It was answered by the canonical order with every spell a step of its own: a payment less than the runs make, and a "no" to sets the turn could pay.)
          // SPEED (#1993): the set mostly comes in ascending order already, and then it is only copied.
          const canon = sp.slice();
          for (let k = 1; k < canon.length; k++) { const i = canon[k]!; let j = k; for (; j > 0 && canon[j - 1]! > i; j--) canon[j] = canon[j - 1]!; canon[j] = i; }
          let ok: boolean;
          if (canon.length === 1) ok = askOne(infoOf(slotAt(canon[0]!).cost!), PR);
          else {
            const board = ledgerBoard(), R = owedOf(PR);
            const asked = (together: boolean): boolean => {
              const steps = ledgerSteps.slice();
              if (together) { let pips = infoOf(slotAt(canon[0]!).cost!).pips; for (let k = 1; k < canon.length; k++) pips = bothOf(pips, infoOf(slotAt(canon[k]!).cost!).pips); steps.push({ board, pips }); }
              else for (const i of canon) steps.push({ board, pips: infoOf(slotAt(i).cost!).pips });
              const yes = payCheck(steps, holdArg(holdFor(board, R), R));
              if (boardCheck.on) wholly(steps, board, PR, yes);
              return yes;
            };
            // More pips than there are units: no order pays them (`roomNow`), and that is most of the sets.
            let pips = 0;
            if (counts) for (let k = 0; k < canon.length; k++) pips += infoOf(slotAt(canon[k]!).cost!).pips.length;
            if (counts && pips > roomOf(board)) { ok = false; if (boardCheck.on && asked(true)) throw new Error(`legacy: a set of ${pips} pips is paid at T${turn} and the count says ${roomOf(board)}`); }
            else {
              // Where each spell is a step of its own the hand's order is asked first: it is mostly the answer.
              ok = asked(jointOn);
              if (!noGates && ok === jointOn && canon.some(helpsOf) && (jointOn || asked(true))) { const found = inOrder(r, sp); if (found !== null) witness.set(key, found); ok = found !== null; }
            }
          }
          if (boardCheck.on && !noGates) { boardCheck.checked++; const ref = unspent(() => orStopped(() => orderedPayable(kindOf(r, sp), upTo(searchLimits.orders, orderPays), relaxedPays))); if (ref === undefined) searchLog.ordersUnchecked++; else if ((ref !== null) !== ok) throw new Error(`legacy: a set whose permanents turn no gate is answered ${ok} at T${turn} and the orders say otherwise`); }
          choiceMemo.set(key, ok);
          return ok;
        }
        const over = fires && trigOver(r, sp);
        if (over && opts.memoCheck && unspent(() => trigOrdered(kindOf(r, sp))) !== null) throw new Error(`legacy: a set the count refuses before the order search is paid by an order at T${turn} (rituals ${r.join(",")}; spells ${sp.join(",")})`);
        const found = over ? null : fires ? trigOrdered(kindOf(r, sp)) : inOrder(r, sp);
        // The answer a direct call takes for a set of one (above) is `askOne`'s.
        if (opts.memoCheck && !fires && r.length === 0 && sp.length === 1 && (noGates || turnsNoGate(sp)) && askOne(infoOf(slotAt(sp[0]!).cost!), PR) !== (found !== null)) throw new Error(`legacy: the plain step at T${turn} says ${found !== null} of a set of one and the turn's own question says otherwise`);
        if (found) witness.set(key, found);
        if (known !== undefined) stale("choice", String(key), known, found !== null);
        choiceMemo.set(key, found !== null);
        return found !== null;
      };
      // SPEED (E5b T8): the burst's four closures (`burstBorn`, `burstPays`, `burstRelaxed`, `burstFits`) are made once per run, here, not once per turn and once more per commander asked (under tsx's `keepNames` every named closure made is also a `defineProperty`); the turn's burst (its board, steps, rituals, their mana and the subsets) and the cost asked they read through the block's `let`s, which the main phase sets before it asks.
      let bfBoard: readonly PaySource[] = [], bfSteps: PayStep[] = [], bfRituals: DeckSlot[] = [], bfAdds: number[][] = [], bfSubsets: number[][] = [], bfPips: readonly (number | "any")[] = [];
      const burstBorn = (i: number): PaySource[] => bfAdds[i]!.map((colors, k) => ({ key: `b${i}.${k}`, mana: 1, colors }));
      const burstPays = (order: readonly { i: number }[]): boolean => {
        const steps: PayStep[] = bfSteps.slice();
        let board: readonly PaySource[] = bfBoard;
        for (const x of order) {
          steps.push({ board, pips: infoOf(bfRituals[x.i]!.cost!).pips });
          board = [...board, ...burstBorn(x.i)];
        }
        return payCheck([...steps, { board, pips: bfPips }], { board: [], mana: 0 });
      };
      // The relaxation: every step against the board with every ritual's mana already born; looser than any order.
      const burstRelaxed = (set: readonly { i: number }[]): boolean => {
        const board = [...bfBoard, ...set.flatMap((x) => burstBorn(x.i))];
        return payCheck([...bfSteps, ...set.map((x) => ({ board, pips: payPips(bfRituals[x.i]!.cost!.total, bfRituals[x.i]!.cost!.pips) })), { board, pips: bfPips }], { board: [], mana: 0 });
      };
      const burstFits = (c: Cost): boolean => {
        bfPips = infoOf(c).pips;
        for (const R of bfSubsets) {
          const items = R.map((i) => ({ i, ritual: true, helps: false }));
          if (orderedPayable(items, burstPays, burstRelaxed) !== null) return true;
        }
        return false;
      };
      // SPEED (E5b T7): the two closures the phase hands out as it opens (`dropExtra`, `boardChanged`) are made once per run, here, not once per turn; they read the turn's state through the block's `let`s, as the per-turn ones did.
      /** The cards the plain step may cast (never discarded by a clause inside it): the hand cards of `plain` and of `ritualsIn`, read as the step stands. The step's lists are filled before it opens and its hand indices below `handN` do not move while it runs (a draw appends, a discard waits in `plainGone`), so this is the set the step used to build as it opened. */
      const plainKeeps = { has: (c: DeckSlot): boolean => {
        for (let k = 0; k < plain.length; k++) { const i = plain[k]!; if (i < handN && game.hand[i] === c) return true; }
        for (let k = 0; k < ritualsIn.length; k++) if (game.hand[ritualsIn[k]!.i] === c) return true;
        return false;
      } };
      const plainGoneSet = new Set<DeckSlot>();
      const dropEvery = (): void => { while (lateDrop()) { /* every land play the turn still allows */ } };
      const boardStale = (): void => { boardOk = false; lvL = -1; helpsBf = -1; };
      // SPEED (#1993): the phase's maps and sets are one of each for the run, emptied where a phase used them: most are never written to in most phases. None is handed out of the phase.
      const cast = new Set<number>(), castRituals = new Set<number>();
      /** The turn's ledger, empty, and what is kept of it. */
      // THE LEAST MANA AN EXILE OF CARDS WE MAY PLAY THIS TURN ALONE LEAVES: three (`LEND_LEFT`), or one where a land play is left and no land of ours to make it with, which one of the cards may be. What the cards already exiled for this turn cost is spoken for. Cards that last until our next turn are worth the turn's last mana.
      lendRoom = (p, price): boolean => {
        if (p.until === "next-turn" || p.until === "exiled" || (stubOn && p.until === "end-step")) return true;
        if (stubOn) return false;
        // The Treasures offered are in `roomNow` already.
        const room = roomNow() + tokenMana - offered;
        let owes = price;
        for (const [c, last] of lent) if (last <= turn && c.cost !== null && c.cost.total <= room && fxOf(c).held === undefined) owes += c.cost.total;
        return room - owes >= (game.landsPlayed < game.landsAllowed && !game.hand.some((c) => c.isLand) ? 1 : LEND_LEFT);
      };
      const openLedger = (): void => {
        boardChanged = boardStale;
        plays = 0;
        actN = 0;
        ledgerSteps = [];
        stampR = null;
        stampHold = null;
        traceSteps = [];
        if (scaleTapped.size !== 0) scaleTapped.clear();
        shadowSteps = [];
        shadowAt = 0; shadowOk = !heldMode && holdUp === 0;
        liveScale = [];
        lvL = -1; lvR = -1; lvD = -1; lvP = -1; lvT = -1;
        if (scaleRaiseMemo.size !== 0) scaleRaiseMemo.clear();
        scaleRaise = scaleRaiseTurn;
        underTurn = false;
        refunds = [];
        temps = [];
        offered = 0; treasureOn = false; cracked = false; cycledN = 0;
        casts = castsBefore;
        fired = [];
        lastCast = null;
        // Set only for a deck with a cast trigger, and put back as the phase ends (the main handler), so a cast trigger that resolved outside a main phase would throw (`NO_CAST_MANA`).
        if (castOn) castMana = castManaTurn;
        boardOk = false;
        boardVer = 0; lastVer = 0;
        sgL = 0; sgR = 0; sgD = 0; sgB = 0; sgF = 0; sgS = 0; sgP = 0; sgV = 0; sgN = 0; sgT = 0;
        boardMemo = [];
        if (resMemo.size !== 0) resMemo.clear();
        if (asked.size !== 0) asked.clear();
        askEra++;
        roomVer = -1; shutVer = -1;
        if (shTapped.size !== 0) shTapped.clear();
        shPool = [];
      };
      /** The plain step's lists, of the hand and the command zone as they stand; the hand's rituals. */
      const openPlain = (): DeckSlot[] => {
        const burstRituals: DeckSlot[] = [];
        plain = [];
        const live = liveCommanders();
        cmdSlots = live.length === 0 ? NO_SLOTS : live.filter((e) => !game.hand.includes(e) && e.cost !== null && (!anyXCommander || fxRaw(e).after === undefined));
        ritualsIn = [];
        // ONE PASS OVER THE HAND, ONE LOOKUP A CARD: the rituals (`burstRituals`; `ritualsIn` the ones that add more than they cost) and the plain spells. An accelerant or a draw spell is asked for nothing but its ritual, so in a deck with no ritual it is not looked up.
        handN = game.hand.length;
        for (let i = 0; i < game.hand.length; i++) {
          const c = game.hand[i]!;
          if (c.cost === null) continue;
          const fx = fxOf(c);
          if (fx.held !== undefined) continue;
          const special = !!(fx.accel || fx.draw);
          if (special && !anyRitual) continue;
          if (fx.ritual !== undefined) {
            burstRituals.push(c);
            const adds = addsOfRitual(fx.ritual, turn);
            if (adds.length > c.manaValue - offNow(c)) ritualsIn.push({ i, adds });
          } else if (!special && !c.isLand && !isExtra(c) && fx.plain) plain.push(i);
        }
        for (let k = 0; k < cmdSlots.length; k++) plain.push(handN + k);
        return burstRituals;
      };
      /** What the plain step keeps of its answers, emptied, and the reserve it is decided under. */
      const freshPlain = (): void => {
        if (addsOf.size !== 0) addsOf.clear();
        for (const r of ritualsIn) addsOf.set(r.i, r.adds);
        helpsEra++;
        helpsBf = -1; helpsSteps = -1;
        if (hypo.size !== 0) hypo.clear();
        hypoBoards = [];
        hypoVer = -1;
        PR = reserveNow();
        if (payMemo.size !== 0) payMemo.clear();
        jointOn = heldMode && typeof PR !== "number" && PR.costs.length > 0;
        noJoint = false; atOnce = false;
        if (witness.size !== 0) witness.clear();
        if (choiceMemo.size !== 0) choiceMemo.clear();
        if (noGateMemo.size !== 0) noGateMemo.clear();
      };
      const freshChoice = (): void => {
        kindAt = [];
        ownAt = [];
        pipsAt = [];
        trigRoom = undefined;
        trigLive = undefined;
        overKinds = []; overOwn = []; overAdds = [];
        scaleAsk = undefined;
      };
      const pickPlain = (rest: readonly number[], scaleMix: boolean, rankOf: Parameters<typeof choices.choosePlainSpells>[4], floor = 0): ReturnType<typeof choices.choosePlainSpells> => {
        if (rest.length === 0) return { rituals: [], spells: [], total: 0 };
        const payoff = payoffWorth(rest);
        return choosePlainNow(
          rest.map((i) => ({ i, mv: worthIn(i, payoff), helps: scaleMix || helpsOf(i) || trigHelps(i), cmd: i >= handN })),
          ritualsIn.map((r) => ({ i: r.i, gain: r.adds.length - game.hand[r.i]!.cost!.total })),
          rankOf, floor,
        );
      };
      /** The maps of a choice with Treasures (`morePlain`), when it is not being made. */
      let spare = { payMemo: new Map<string, boolean>(), witness: new Map<number | string, { i: number; ritual: boolean }[]>(), choiceMemo: new Map<number | string, boolean>(), noGateMemo: new Map<number, boolean>() };
      /** Do some of these spells cost more than `low` and at most `high` together? The totals there are, as bits; past 30 it says yes. */
      const reachable = (rest: readonly number[], low: number, high: number): boolean => {
        if (high <= low) return false;
        if (high > 30) return true;
        const all = -1 >>> (31 - high), payoff = payoffWorth(rest);
        let sums = 1;
        for (const i of rest) { const mv = worthIn(i, payoff); if (mv <= high) sums |= (sums << mv) & all; }
        return sums >>> (low + 1) !== 0;
      };
      /** THE SET WITH TREASURES (owner ruling 2026-12-26): when all of them make a set worth more mana than `was`, the one without, the fewest that make one worth as much, and they are sacrificed; else the set without. The ranks are those of the first choice, so nothing more is drawn from the policy's stream.
       *  Its spells are one payment where they can be (`jointRuns`), in both arms: a payment is exact, and spells paid one by one can leave a colour short that one Treasure less would have paid. */
      const morePlain = (rest: readonly number[], rankOf: Parameters<typeof choices.choosePlainSpells>[4], was: ReturnType<typeof pickPlain>, free: boolean): ReturnType<typeof pickPlain> => {
        const most = mostMana();
        // A SPELL THAT COSTS NOTHING WAS CAST FIRST (`free`): it can draw a held instant or set off a trigger, and `was` was chosen under the reserve as it stood before. Each question then reads everything afresh, the last one for the set without too, which may be another than `was`. Every set worth more has a card `was` has not, and costs no more than there is.
        if (free && ritualsIn.length === 0 && !rest.some((i) => slotAt(i).cost!.total <= most + tokenMana && !was.spells.includes(i))) return was;
        // SPEED (#1993): A SET WORTH MORE costs more than `was` is worth and no more than the bound with all of them (`mostMana`: that many units more, less the reserve they now leave alone), and has a card `was` has not. No such total among the costs (`reachable`): nothing is asked. `tokenCheck` asks all the same.
        const mv = countOf(PR), bound = most + Math.max(0, mv - tokenMana) + tokenMana - mv, payoff = payoffWorth(rest), worths = payoff === 0 ? [] : rest.map((i) => ({ i, mv: worthIn(i, payoff) })), top = payoff === 0 ? bound : mostWorth(worths, bound);
        const none = !free && ritualsIn.length === 0 && !reachable(rest, was.total, top);
        if (none && !tokenCheck.on) return was;
        // `floor`: a set worth no more than that is not looked for (`choosePlainSpells`).
        const again = (k: number, floor: number): ReturnType<typeof pickPlain> => {
          offer(k);
          if (free) { freshPlain(); freshChoice(); }
          if (payMemo.size !== 0) payMemo.clear();
          if (witness.size !== 0) witness.clear();
          if (choiceMemo.size !== 0) choiceMemo.clear();
          if (noGateMemo.size !== 0) noGateMemo.clear();
          PR = reserveNow(); jointOn = true; noJoint = false; trigRoom = undefined; scaleAsk = undefined;
          return pickPlain(rest, scaleOn && scaleLive > 0 && scaleMixNow(), rankOf, floor);
        };
        // WHAT THE FIRST CHOICE KEPT IS PUT ASIDE, for the mostly "no" that follows: nothing is played between it and here, so the set without is as it was, orders and all, and is not chosen again (`tokenCheck` does, and compares). Not so with `free`: it is chosen again.
        const kept = { payMemo, witness, choiceMemo, noGateMemo, PR, jointOn, trigRoom, scaleAsk };
        ({ payMemo, witness, choiceMemo, noGateMemo } = spare);
        // CEILING: a set that is not one payment (a ritual, a cast trigger, a permanent a count reads) is paid spell by spell, and one more Treasure could change a tap so that a later spell fails; only the set with all of them is asked for its total. Measured 2026-12-26: asked with every number too, no game of 120 decks changed (60 random decks of makers and 60 of the 277, 60 games of 10 turns, both arms).
        const all = again(tokenMana, was.total);
        const without = (): ReturnType<typeof pickPlain> => {
          spare = { payMemo, witness, choiceMemo, noGateMemo };
          ({ payMemo, witness, choiceMemo, noGateMemo, PR, jointOn, trigRoom, scaleAsk } = kept);
          noJoint = false;
          offer(0);
          if (free) { freshPlain(); freshChoice(); return pickPlain(rest, scaleOn && scaleLive > 0 && scaleMixNow(), rankOf); }
          if (tokenCheck.on) {
            const order = JSON.stringify([orderOf(was), jointOn]);
            freshPlain(); freshChoice();
            const now = pickPlain(rest, scaleOn && scaleLive > 0 && scaleMixNow(), rankOf);
            if (JSON.stringify(now) !== JSON.stringify(was) || JSON.stringify([orderOf(now), jointOn]) !== order) throw new Error(`legacy: the plain step at T${turn} chose ${JSON.stringify(was)} and, asked again, ${JSON.stringify(now)}`);
          }
          return was;
        };
        if (all.total <= was.total) return without();
        if (none) throw new Error(`legacy: a set worth ${all.total} is payable with Treasures at T${turn}, and the costs say none is worth more than ${was.total}`);
        spare = { payMemo: kept.payMemo, witness: kept.witness, choiceMemo: kept.choiceMemo, noGateMemo: kept.noGateMemo };
        // THE FEWEST THAT DO (owner ruling 2026-12-26: as few as possible), from none on: as one payment the set may need no Treasure at all. With all of them the answer is there. `most` is a bound to start from only where it was counted under the reserve the set is paid under: after a free spell it was not (`free`), and none is asked first.
        let k = ritualsIn.length === 0 && !free && payoff === 0 ? Math.max(0, all.total - most) : 0, pick = all;
        if (ritualsIn.length === 0 && !free && payoff !== 0) while (k < tokenMana && mostWorth(worths, most + k) < all.total) k++;
        for (; k < tokenMana || offered !== tokenMana; k++) { pick = again(k, all.total - 1); if (pick.total >= all.total) break; }
        // A choice that spent its budget may find less than the first with all of them did: then the set without is taken.
        if (pick.total < all.total) return without();
        // ONE OFFERED THAT THE SET IS NOT PAID WITH is not sacrificed: the hold board lists it, so the held answer may stand on it, and gone it could pay for none. (The set was not found without it because the filter before the orders, `relaxedPays`, can refuse a set an order pays.)
        if (k > 0 && heldMode && countOf(PR) > 0 && pick.rituals.length === 0 && !mayFire(pick.rituals, pick.spells)) {
          const order = orderOf(pick), n = offeredTapped(order);
          if (n < k) {
            offer(n);
            if (payMemo.size !== 0) payMemo.clear();
            if (orderPays(order)) k = n; else offer(k);
          }
        }
        // THE WHOLE SET AT ONCE MAY NEED FEWER: its spells were paid one by one, for a trigger or a count of one is asked for, and the first can be paid with what only it left the others. Asked of the board as it stands, so nothing the set brings is counted, and only where one is about to go.
        if (k > 0 && pick.rituals.length === 0 && pick.spells.length > 1 && (mayFire(pick.rituals, pick.spells) || pick.spells.some(helpsOf))) {
          const least = k;
          k = fewerAtOnce(pick.spells, k, PR);
          offer(k);
          atOnce = k < least;
        }
        noJoint = mayFire(pick.rituals, pick.spells);
        // CEILING: in a deck with a trigger that asks for a payment (it reads the plan of the turn, `planNow`, which has their mana on the board) or with a clause that can give a Treasure up (`manaTaken`), all of them go before the first spell, and a spell of the set that makes a source bigger than was counted can leave one unused. Measured 2026-12-29, 277 decks, 2,000 games of 10 turns, both arms: none of 59,835 spendings.
        if (k > 0 && !payOn && !manaTaken && jointRuns(orderOf(pick)).length > 1) { offer(0); putOff = k; }
        else if (k > 0) crack(tokenCheck.on && pick.rituals.length === 0 ? runPips(pick.spells.map((i) => ({ i }))) : null);
        return pick;
      };
      /** `k` Treasures or fewer: the fewest these spells are paid with as one payment on the board as it stands, `k` where that takes no fewer. */
      const fewerAtOnce = (spells: readonly number[], k: number, R: Reserve): number => {
        const pips = runPips(spells.map((i) => ({ i })));
        for (; k > 0; k--) { offer(k - 1); if (!payCheck([...ledgerSteps, { board: ledgerBoard(), pips }], holdArg(heldBoard(boardAfter(spells), true), R))) break; }
        return k;
      };
      /** THE TREASURES OF THE SET STILL TO BE GIVEN UP, where its spells are paid one after another (`jointRuns`): each goes as the payment that needs it is made, for a spell of the set can bring more mana than the choice counted (the token it makes grows a source). */
      let putOff = 0;
      /** Before the run at `at` is paid: how many the rest of the set still needs, asked of the board as it stands, one run after another or all at once (one run then), and how many of those this payment needs, which are given up. `gone`: a permanent of ours has left, which the choice did not count, and all of them go. */
      const giveNow = (runs: { i: number; ritual: boolean }[][], at: number, gone: boolean): void => {
        let left = runs.slice(at);
        const pays = (all: number, now: number): boolean => {
          const steps: PayStep[] = [], first: PayStep[] = [];
          offer(now);
          runSteps(left.slice(0, 1), first);
          offer(all);
          const hold = heldBoard(boardAfter(runSteps(left, steps)), true);
          return payCheck([...ledgerSteps, first[0]!, ...steps.slice(1)], holdArg(hold, stampR ?? PR));
        };
        let all = gone ? Math.min(putOff, tokenMana) : putOff, now = gone || left.length < 2 ? all : 0;
        if (!gone) {
          // Before the first of them the choice has just answered this.
          if (at > 0) {
            while (all > 0 && pays(all - 1, all - 1)) all--;
            const whole = left.length < 2 || left.some((g) => g[0]!.ritual) ? all : fewerAtOnce(left.flat().map((x) => x.i), all, stampR ?? PR);
            if (whole < all) { all = whole; left = [left.flat()]; runs.splice(at, runs.length, ...left); }
            if (left.length < 2) now = all;
          }
          while (now < all && !pays(all, now)) now++;
        }
        offer(now);
        putOff = all - now;
        if (now > 0) crack(null);
        if (stampHold !== null) stampHold = heldBoard(boardAfter(left.flatMap((g) => g.filter((x) => !x.ritual).map((x) => x.i))), true);
      };
      /** The order the picked set is cast in. A set the choice asked outright (no ritual, no gate-counted permanent) has the canonical order: hand index. */
      const orderOf = (pick: { rituals: readonly number[]; spells: readonly number[] }): { i: number; ritual: boolean }[] => witness.get(setKey(pick.rituals, pick.spells)) ?? pick.spells.slice().sort((a, b) => a - b).map((i) => ({ i, ritual: false }));
      // WHAT THE TURN STILL PLANS TO CAST, asked only by a trigger that asks for a payment as it resolves (`payFor`): `cards` of the hand and the command zone, their payments in order (`steps`), the hold-up they are made under, and the payments of the spells the end step before our next turn would cast from what is left (`late`, another phase).
      interface TurnPlan { cards: Set<DeckSlot>; /** Those not cast yet. */ ahead: DeckSlot[]; steps: PayStep[]; late: PoolStep[]; R: Reserve; hold: readonly PaySource[]; /** A planned card also takes cards out of the hand as its cost. */ hand: boolean; /** A land of the hand may still be played, or put down by a planned card. */ land: boolean }
      /** The runs the plain step pays and casts, the run it is at and its place in it. */
      let payRuns: readonly (readonly { i: number; ritual: boolean }[])[] = [];
      let payRun = 0, payIn = 0;
      /** What the plan of the last payment made still had to cast (the trace). */
      let payAhead: readonly DeckSlot[] = [];
      const putsLand = (c: DeckSlot): boolean => spellDefs.get(c)?.some((d) => d.steps.some((x) => x.op === "land-play" || x.from === "hand")) === true;
      /** An accelerant that changes nothing the turn pays with: a creature that taps for mana from the next turn on. */
      const quietAccel = (c: DeckSlot): boolean => { const d = deckDefs.of.get(c)!; return fxOf(c).accel!.kind === "dork" && d.triggeredMana.length === 0 && d.statics.length === 0 && landfallTriggerOf(d) === undefined && !castDefs.has(c) && !putsLand(c) && !(spellDefs.get(c)?.some(findsLand) || trigDefs.get(c)?.some(findsLand)); };
      /** IS THE TURN'S MANA STILL TO CHANGE: a land to play, a fetchland to use, a mana source or a search for a land on the stack, an investment that pays back? What the turn can cast is then not known yet. */
      const unsettled = (): boolean => {
        if (game.landsPlayed < game.landsAllowed && game.hand.some((c) => c.isLand)) return true;
        if (game.battlefield.some((p) => p.card !== null && p.card.isLand && p.land === undefined && p.enteredTurn === turn)) return true;
        for (let k = 0; k < stk.depth; k++) {
          const src = stk.src[k];
          if (stk.kind[k] === OBJ_ABILITY || stk.fx[k] === FX_CAST_MANA) return true;
          if (stk.kind[k] === OBJ_TRIGGER) { if ((stk.fx[k] === FX_CLAUSE || stk.fx[k] === FX_CLAUSE_PAID) && findsLand((src as Sub<DeckSlot>).def)) return true; continue; }
          const c = src as DeckSlot, f = fxOf(c);
          if ((f.accel !== null && !quietAccel(c)) || f.fixer || f.ritual !== undefined || putsLand(c) || spellDefs.get(c)?.some(findsLand) || trigDefs.get(c)?.some(findsLand)) return true;
        }
        return rocks.concat(dorks).some((r) => r.out?.estimated?.invest !== undefined && r.out.estimated.invest.refund > 0 && r.paid !== undefined && r.paid < r.out.estimated.invest.activations);
      };
      /** The cheapest card of the hand that passes `ok`, not in `but`. The first of equals: no question asks the policy's stream. */
      const cheapestOf = (ok: (c: DeckSlot) => boolean, but: ReadonlySet<DeckSlot>): DeckSlot | undefined => { let best: DeckSlot | undefined; for (const c of game.hand) if (!but.has(c) && (best === undefined || c.manaValue - offNow(c) < best.manaValue - offNow(best)) && ok(c)) best = c; return best; };
      /** The next card the draw step casts after those of `but`: the cheapest of the hand, or a commander that draws and costs no more (`drawCommander`). */
      const nextDraw = (ok: (c: DeckSlot, f: SlotFx<DeckSlot>) => boolean, but: ReadonlySet<DeckSlot>): DeckSlot | undefined => {
        const c = cheapestOf((x) => { const f = fxOf(x); return f.accel === null && !onlyLand(x) && (f.draw !== undefined || f.tutor !== undefined) && ok(x, f); }, but);
        return drawCmds.size === 0 ? c : drawCommander(c, but) ?? c;
      };
      /** THE COMMANDER THAT IS CAST WITH THE DRAW CARDS NOW (`drawCmds`): the cheapest the turn can pay for that costs no more than `than`, the draw card that would go next (the commander where they cost the same: owner ruling 2026-12-05).
       *  CEILING: one that only a Treasure pays for is chosen with the plain spells. */
      const drawCommander = (than: DeckSlot | undefined, but: ReadonlySet<DeckSlot>): DeckSlot | undefined => {
        let best: DeckSlot | undefined, most = than === undefined ? Infinity : than.manaValue - offNow(than);
        for (const e of liveCommanders()) {
          if (!drawCmds.has(e) || but.has(e) || e.cost === null || game.hand.includes(e)) continue;
          const f = fxRaw(e), price = e.manaValue - offNow(e);
          if (f.extra !== undefined || f.accel !== null || (best === undefined ? price > most : price >= most) || !canAfford(e.manaValue, e.cost)) continue;
          best = e; most = price;
        }
        return best;
      };
      /** THE TURN'S PLAN AS IT STANDS, by the turn's own choices, in their order, or null when the engine cannot tell.
       *  Before the plain step: the accelerants, the draw spells and tutors that can be paid, each after the ones before it (`castAccelerants`, `chooseDrawOrTutor`), then the set the plain step would choose from what they leave (`pickPlain`). In the plain step: what is left of the chosen order. Then, in both, the spells that cost more than mana. After them nothing is planned: an ability is no spell (owner ruling 2026-12-24).
       *  Last, the instants and cards with flash the end step before our next turn casts from the mana the turn leaves (`planLate`): planned spells too.
       *  It is asked of a copy of the turn's steps, and no answer kept of the copy is one of the turn's: the board is numbered anew after it, and `asked`, which under `memoCheck` names a board by what is on it, is emptied.
       *  CEILING: a card the plan would draw is not in it, and null is wide: any accelerant, fixer or ramp ability that could be paid for and changes the turn's mana, a keeper of mana or a land search at the end step (`planLate`). Nothing is paid then, where a player who counts it would. Measured 2026-12-24: 277 decks (39 with such a trigger), 200 games of 10 turns, both arms: 199 of 3,816 payments asked for. */
      const planNow = (): TurnPlan | null => {
        const board = ledgerBoard();
        const plan: TurnPlan = { cards: new Set(), ahead: [], steps: [], late: [], R: stampR ?? reserveNow(), hold: stampHold ?? heldBoard(board, true), hand: false, land: game.landsPlayed < game.landsAllowed };
        const costed = (c: DeckSlot): boolean => { const f = fxOf(c); return costedOther(f) && c.cost !== null && !(plainGone !== null && plainGone.has(c)) && extraReady(c, f.extra!); };
        const note = (c: DeckSlot, ahead = true): void => { plan.cards.add(c); if (ahead) plan.ahead.push(c); if (fxOf(c).extra?.discard !== undefined) plan.hand = true; if (putsLand(c)) plan.land = true; };
        if (payAt === PAY_AFTER) { /* Every spell of the main phase is cast. */ } else if (payAt === PAY_PLAIN) {
          for (let k = payRun; k < payRuns.length; k++) for (let j = k === payRun ? payIn : 0; j < payRuns[k]!.length; j++) note(slotAt(payRuns[k]![j]!.i), k !== payRun || j !== payIn);
          runSteps(payRuns.slice(payRun + 1), plan.steps);
        } else if (payAt === PAY_COSTED) {
          if (anyCostedOther && game.hand.some(costed) && unsettled()) return null;
        } else {
          if (unsettled() || acts.some((a) => a.spec.window === 1 && canUse(a))) return null;
          const real = ledgerSteps, wasJoint = noJoint;
          let known = true;
          ledgerSteps = real.slice();
          const asIf = (c: DeckSlot): void => {
            const pips = infoOf(costOf(c.manaValue, c.cost)).pips, R = reserveNow();
            ledgerSteps.push(heldMode ? stampStep(ledgerSteps, board, pips, heldBoard(board, true), typeof R === "number" ? [] : R.costs) : { board, pips });
            plan.steps.push({ board, pips });
            note(c);
          };
          const can = (c: DeckSlot, f: SlotFx<DeckSlot>): boolean => f.held === undefined && (f.least === undefined || enough(c)) && (f.extra === undefined || extraReady(c, f.extra)) && canAfford(c.manaValue, c.cost);
          if (payAt === PAY_EARLY) {
            for (;;) {
              const c = cheapestOf((x) => { const f = fxOf(x); return f.accel !== null && can(x, f); }, plan.cards);
              if (c === undefined) break;
              if (!quietAccel(c)) { known = false; break; }
              asIf(c);
            }
            if (known && anyFixer && game.hand.some((x) => { const f = fxOf(x); return f.fixer && !x.isLand && can(x, f); })) known = false;
            while (known) {
              const c = nextDraw(can, plan.cards);
              if (c === undefined) break;
              asIf(c);
            }
          }
          if (known) {
            if (payAt === PAY_EARLY) openPlain();
            freshPlain();
            freshChoice();
            for (const i of plain) if (slotAt(i).cost!.total <= 0 && !plan.cards.has(slotAt(i))) { note(slotAt(i), !cast.has(i)); if (helpsOf(i) && payAt === PAY_EARLY) known = false; }
            const pick = pickPlain(plain.filter((i) => slotAt(i).cost!.total > 0 && !plan.cards.has(slotAt(i))), scaleOn && scaleLive > 0 && scaleMixNow(), undefined);
            noJoint = mayFire(pick.rituals, pick.spells);
            const order = orderOf(pick);
            for (const x of order) note(slotAt(x.i));
            plan.hold = heldBoard(boardAfter(runSteps(jointRuns(order), plan.steps)), true);
          }
          // Back to the turn as it is.
          ledgerSteps = real;
          boardOk = false;
          asked.clear();
          if (payAt === PAY_FREE) freshPlain();
          noJoint = wasJoint;
          if (!known) return null;
        }
        if (anyCostedOther && payAt !== PAY_AFTER) for (;;) {
          const last = plan.steps.length === 0 ? board : plan.steps[plan.steps.length - 1]!.board;
          const c = cheapestOf((x) => costed(x) && payCheck([...ledgerSteps, ...plan.steps, { board: last, pips: infoOf(x.cost!).pips }], holdArg(plan.hold, plan.R)), plan.cards);
          if (c === undefined) break;
          plan.steps.push({ board: last, pips: infoOf(c.cost!).pips });
          note(c);
        }
        return planLate(plan, note) ? plan : null;
      };
      /** `steps` as the plan would pay them, each with its taps. */
      const planTaps = (plan: TurnPlan, steps: readonly PayStep[]): PayStep[] => { const out = ledgerSteps.slice(); for (const x of steps) out.push((x as HeldStep).taps !== undefined ? x : stampStep(out, x.board, x.pips, plan.hold, typeof plan.R === "number" ? [] : plan.R.costs)); return out; };
      /** THE SPELLS OF THE END STEP BEFORE OUR NEXT TURN (`stubPhase`, the arm that holds instants up) that the turn's mana would still pay for, by that step's own choices: a spell that draws, then the others, one at a time (`lateDraw`, `pickLate`). False when it cannot tell: a keeper of mana, or a ramp spell it would cast first.
       *  Its board is the one of now, with what the turn has tapped or will (`plan.steps`) and what floats taken off. The step's abilities are no spells and are left out. */
      const planLate = (plan: TurnPlan, note: (c: DeckSlot) => void): boolean => {
        if (!spendOn || late.size === 0 || game.turn >= turns) return true;
        const has = new Set(inHand().filter((c) => late.has(c) && !plan.cards.has(c)));
        if (has.size === 0 || (heldSeen === 0 && !holdsNow())) return true;
        if (keeperState() !== undefined) return false;
        const real = ledgerSteps, lists = { plain, ritualsIn, cmdSlots, handN };
        // The steps below are not the turn's: a board of its own number, as in `planNow`.
        boardOk = false; asked.clear();
        const open = ledgerBoard(), end = stableBoard(endBoard(open));
        const tapped = new Set<string>();
        for (const st of planTaps(plan, plan.steps)) for (const k of (st as HeldStep).taps?.tapped ?? []) tapped.add(k);
        const gone = open.filter((x) => tapped.has(x.key) || isFloating(x)).map((x) => x.key);
        ledgerSteps = gone.length === 0 ? [] : [{ board: open, pips: [], taps: { tapped: gone, pool: [], hold: [], costs: [] } } as PayStep];
        stubOn = true;
        let known = true;
        for (;;) {
          if (cheapestOf((c) => has.has(c) && lateRamp(c), plan.cards) !== undefined) { known = false; break; }
          let c = cheapestOf((x) => has.has(x) && lateDraw(x), plan.cards);
          if (c === undefined) { const i = pickLate((x) => has.has(x) && late.get(x) === "plain" && !plan.cards.has(x), false); if (i < 0) break; c = game.hand[i]!; }
          const pips = infoOf(costOf(c.manaValue, c.cost)).pips;
          if (pips.length > 0) { ledgerSteps.push(stampStep(ledgerSteps, open, pips, heldBoard(open, true), [])); plan.late.push({ board: end, pips, phase: 1 }); }
          note(c);
        }
        // Back to the turn as it is, with the plain step's lists and what was kept of them.
        ledgerSteps = real; stubOn = false;
        ({ plain, ritualsIn, cmdSlots, handN } = lists);
        boardOk = false; asked.clear();
        freshPlain(); freshChoice();
        return known;
      };
      /** Do `steps`, the turn's to the end of its main phase, leave the mana for the plan's end-step spells? */
      const keepsLate = (plan: TurnPlan, steps: readonly PayStep[]): boolean => plan.late.length === 0 || payCheck([...steps, ...plan.late], { board: plan.late[0]!.board, mana: 0 });
      /** The step a payment of `pips` made now is. Under "held" it carries its taps, those `pushStep` gives it. */
      const nextStep = (pips: readonly (number | "any")[]): PayStep => { const board = ledgerBoard(), R = stampR ?? reserveNow(); return heldMode ? stampStep(ledgerSteps, board, pips, stampHold ?? heldBoard(board, true), typeof R === "number" ? [] : R.costs) : { board, pips }; };
      /** Is every payment of the plan still made after `pips` more is paid now, the hold-up kept? */
      const spares = (plan: TurnPlan, pips: readonly (number | "any")[]): boolean => {
        const steps: PayStep[] = [...ledgerSteps, nextStep(pips), ...plan.steps];
        if (!payCheck(steps, holdArg(plan.hold, plan.R)) || (plan.late.length !== 0 && !keepsLate(plan, planTaps(plan, steps.slice(ledgerSteps.length))))) return false;
        // A held instant drawn in the middle of the plain step is kept for too.
        const now = reserveNow();
        return now === plan.R || payCheck(steps, holdArg(plan.hold, now));
      };
      /** Could the mana the plan leaves still cast it? A card drawn in the plain step is not chosen any more this turn, but it is one a player could cast, so it is not given up. A held card is never cast. */
      const castableAfter = (plan: TurnPlan, c: DeckSlot): boolean => mayCast(c) && payCheck([...ledgerSteps, ...plan.steps, { board: plusTokens(ledgerBoard()), pips: infoOf(c.cost!).pips }], holdArg(plan.hold, plan.R));
      /** ... whatever the mana. */
      const mayCast = (c: DeckSlot): boolean => { const f = fxOf(c); return c.cost !== null && f.held === undefined && (f.extra === undefined || extraReady(c, f.extra)); };
      /** THE CARDS OF THE HAND WE CAN SPARE: none the plan casts or that could be cast beside it, none cast already in this plain step, no land while one may still be put down, no payoff soon cast (`keptPayoff`), and no held instant in the arm that keeps mana for it. */
      const spareCards = (plan: TurnPlan): DeckSlot[] => (plan.hand ? [] : inHand().filter((c) => !plan.cards.has(c) && !(plan.land && c.isLand) && !(heldMode && heldInstants.has(c)) && !keptPayoff(c) && !castableAfter(plan, c)));
      /** The cards really in the hand: the plain step leaves what it has cast and discarded there until it ends. */
      const inHand = (): DeckSlot[] => game.hand.filter((c, i) => !outside(c) && (plainGone === null || (!plainGone.has(c) && !(i < handN && (cast.has(i) || castRituals.has(i))))));
      /** THE CARD WE GIVE UP OF THOSE (owner ruling 2026-12-24, an extra land first), or undefined: the last land of the hand is kept. */
      const tradeOf = (from: readonly DeckSlot[], lands: number): DeckSlot | undefined => (from.length === 0 ? undefined : from[choices.tradeIndex(from, lands)]);
      /** Do `lands` of the hand and the `cards` to spare hold `n` to give up? The last land is never one (`tradeOf`). No rank is asked for. */
      const holdsTrade = (cards: readonly DeckSlot[], lands: number, n: number): boolean => { let l = 0; for (const c of cards) if (c.isLand) l++; return cards.length - l + Math.min(l, Math.max(0, lands - 1)) >= n; };
      /** CAN AN ABILITY THAT DISCARDS TO DRAW BE USED NOW, by the same rule as a trigger's (`payNow`)? Not with too few cards to spare, nor while the turn's mana is not known yet. It is asked again after the spells. Which card goes is another question (`tradeFor`), asked at the use alone: its equals are ranked by the policy's stream, and the snapshot of what is payable (`payableAtOpen`) asks this one only where a run counts it. */
      const mayTrade = (a: Act): boolean => {
        const { loot } = a.spec;
        // A LOOT AFTER THE SPELLS is never a loss: it draws as many as it discards or more, and what it drew may be what goes (`lootOf`). At random it is one only while no held answer could go.
        if (loot > 0 && (payAt === PAY_AFTER || a.spec.random)) return payAt === PAY_AFTER && (a.spec.random ? !(heldMode && inHand().some((c) => heldInstants.has(c))) : a.spec.draws >= loot || spareEnough(a.bf.card!, loot));
        if (loot > 0) return spareEnough(a.bf.card!, loot);
        const n = a.spec.def.activation!.extra!.discard!.n, k = tradeOfUse(a, n);
        return k !== undefined && holdsTrade(k.cards, k.lands, n);
      };
      /** What this use may give up, of the cards to spare: only lands where it asks for a land. */
      const tradeOfUse = (a: Act, n: number): Trade | undefined => {
        const k = tradeCards(a.bf.card!, n);
        return k === undefined || a.spec.def.activation!.extra!.discard!.land !== true ? k : { cards: k.cards.filter((c) => fitsAsCard(LAND_CARD, c)), lands: k.lands };
      };
      const spareEnough = (by: DeckSlot, n: number): boolean => { const k = tradeCards(by, n); return k !== undefined && holdsTrade(k.cards, k.lands, n); };
      /** THE CARDS IT GIVES UP, or undefined. */
      const tradeFor = (a: Act): readonly DeckSlot[] | undefined => {
        const n = a.spec.def.activation!.extra!.discard!.n, k = tradeOfUse(a, n);
        if (k === undefined || !holdsTrade(k.cards, k.lands, n)) return undefined;
        const out: DeckSlot[] = [];
        let from = k.cards, lands = k.lands;
        while (out.length < n) {
          const c = tradeOf(from, lands)!;
          out.push(c);
          from = from.filter((x) => x !== c);
          if (c.isLand) lands--;
        }
        return out;
      };
      /** THE CARD AN ABILITY'S DISCARD TAKES (owner's ruling: an extra land first, a card to spare, never a held answer), asked as each goes, with what it drew in the hand: the trade's (`tradeOf`) of the cards to spare now; where the turn's plan cannot be told since the draw, of those there were before it.
       *  THE FALLBACK, with none to spare, is `leastUseful`: the last land of the hand goes before a card that can still be cast. */
      const lootOf = (by: DeckSlot): ((pool: readonly DeckSlot[]) => DeckSlot) => {
        const before = look(() => tradeCards(by, 1));
        return (pool) => {
          const now = tradeCards(by, 1);
          for (const k of [now, now === undefined ? before : undefined]) {
            const from = k?.cards.filter((c) => pool.includes(c)) ?? [], lands = pool.filter((c) => c.isLand).length;
            if (holdsTrade(from, lands, 1)) return tradeOf(from, lands)!;
          }
          return leastUseful(pool);
        };
      };
      interface Trade { cards: readonly DeckSlot[]; lands: number }
      /** The cards one of `n` is chosen from, all of the same worth: what two ways to work a trade out must agree on. */
      const tiedOf = (k: Trade | undefined): string => {
        if (k === undefined) return "";
        return tradeTies(k.cards, k.lands).map((i) => k.cards[i]!.name).join(" or ");
      };
      /** THE CARDS OF THE HAND `by` MAY CHOOSE FROM NOW, with the hand's lands, or undefined where nothing is given up. Where the answer needed no plan it is those the choice comes down to (`tradeQuick`).
       *  SPEED (#1993): IT IS KEPT while nothing has moved. It is asked for the turn's count of what is payable, for the use and for its payment, mostly with nothing between them, and each time the whole plan of the turn would be made. What the plan reads moves with an event, a play, a payment or mana of its own, and the hand is compared card by card. The snapshot's reserve leaves out the ramp that waits (`saveOff`), so with some out its answer is its own. `memoCheck` works it out again all the same and compares. */
      const tradeCards = (by: DeckSlot, n: number): Trade | undefined => {
        if (payAt === PAY_NEVER && !stubOn) return undefined;
        const k = tradeKept, hand = game.hand, open = saveOff && acts.some((x) => x.spec.saves);
        const same = k.emitted === emitted && k.plays === plays && k.n === n && k.payAt === payAt && k.stub === stubOn && k.open === open && k.drop === dropWaits && k.turn === game.turn && k.steps === ledgerSteps.length && k.temps === temps.length && k.refunds === refunds.length && k.offered === offered && k.held === heldSeen && k.hand.length === hand.length && k.hand.every((c, i) => c === hand[i]);
        if (same && !opts.memoCheck) return k.out;
        const quick = n === 1 && !same ? tradeQuick() : null, out = quick === null || opts.memoCheck ? tradeNow() : quick;
        if (quick !== null && tiedOf(quick) !== tiedOf(out)) throw new Error(`legacy: ${by.name} is said to give up ${tiedOf(quick) || "nothing"} at T${turn} without a plan, and by the plan ${tiedOf(out) || "nothing"}`);
        if (same && tiedOf(k.out) !== tiedOf(out)) throw new Error(`legacy: ${by.name} was to give up ${tiedOf(k.out) || "nothing"} at T${turn}, and asked again ${tiedOf(out) || "nothing"}`);
        tradeKept = { emitted, plays, n, payAt, stub: stubOn, open, drop: dropWaits, turn: game.turn, steps: ledgerSteps.length, temps: temps.length, refunds: refunds.length, offered, held: heldSeen, hand: hand.slice(), out };
        return out;
      };
      let tradeKept: { emitted: number; plays: number; n: number; payAt: PayAt; stub: boolean; open: boolean; drop: boolean; turn: number; steps: number; temps: number; refunds: number; offered: number; held: number; hand: readonly DeckSlot[]; out: Trade | undefined } = { emitted: -1, plays: 0, n: 0, payAt: PAY_NEVER, stub: false, open: false, drop: false, turn: 0, steps: 0, temps: 0, refunds: 0, offered: 0, held: 0, hand: NO_SLOTS, out: undefined };
      /** SPEED (#1993): THE ANSWER THAT NEEDS NO PLAN, or null where it does. Before the spells, in a turn whose mana nothing of the hand could raise: a second land of the hand goes whatever is cast, and so does the dearest card, when it costs more than all the mana there is. With no card but a land, held instants and payoffs (`keptPayoff`) there is nothing to spare. */
      const tradeQuick = (): Trade | null => {
        if (payAt !== PAY_EARLY || stubOn || dropWaits || lent.size !== 0 || !counts || castOn || scaleOn || boardGates.length > 0 || plainGone !== null || acts.some((a) => a.spec.window === 1) || unsettled()) return null;
        const quiet = (c: DeckSlot): boolean => {
          const f = fxOf(c);
          if (f.held !== undefined) return !late.has(c);
          return !(f.accel !== null || f.fixer || f.ritual !== undefined || f.extra !== undefined || (c.cost !== null && c.cost.total <= 0) || late.has(c) || putsLand(c));
        };
        const hand = inHand(), cards = hand.filter((c) => !c.isLand), lands = hand.length - cards.length;
        // A land whose front is a spell we play (Valakut Awakening) may be cast this turn, and is then no land to spare.
        if (!cards.every(quiet) || !liveCommanders().every(quiet) || hand.some((c) => c.isLand && !onlyLand(c))) return null;
        if (lands > 1) return { cards: hand.filter((c) => c.isLand), lands };
        const from = cards.filter((c) => !(heldMode && heldInstants.has(c)) && !keptPayoff(c));
        if (from.length === 0) return { cards: NO_SLOTS, lands };
        const top = Math.max(...from.map((c) => c.manaValue)), dear = from.filter((c) => c.manaValue === top);
        const most = Math.max(0, roomNow()) + tokenMana;
        return dear.every((c) => c.cost === null || infoOf(c.cost).pips.length > most) ? { cards: dear, lands } : null;
      };
      /** Is there a payment, exact and in any colours, of the turn's planned spells and `c` together? `castableAfter` pays the planned ones first, each as the engine taps for it, and that can use up the only sources of a colour `c` needs; a player would tap others. Asked of a loot's card alone: a trigger keeps the answer of `spareCards`. Where `exactMana` does not read the turn it says no, and `castableAfter` stands. */
      const fitsBeside = (plan: TurnPlan, c: DeckSlot): boolean => {
        if (!mayCast(c) || fxOf(c).extra !== undefined) return false;
        const pays = [...plan.steps.map((x) => x.pips), infoOf(c.cost!).pips];
        // More pips than there is mana by the count, mostly: no payment then.
        if (over(pays.reduce((n, x) => n + x.length, 0))) return false;
        const now = exactMana(0);
        return now !== undefined && payableExactly(now.from, pays, now.holds) === true;
      };
      /** BEFORE THE LAND DROP (`exileFirst`) the turn has no plan, and what is spare is told without one: a land where the hand has two (the last one is never given up, `tradeOf`), and a spell dearer than all the mana of the turn, what is spent of it included, with the land of the hand that makes the most. No held answer; no spell while an accelerant of the hand could raise that mana, and nothing at all where a spell of the hand asks for a card itself. It is asked again once the land is down. */
      const tradeEarly = (): Trade => {
        const hand = inHand(), lands = hand.filter((c) => c.isLand);
        if (hand.some((c) => { const x = fxOf(c).extra; return x !== undefined && x?.discard !== undefined; })) return { cards: NO_SLOTS, lands: lands.length };
        const most = ledgerBoard().reduce((n, x) => n + x.mana, 0) + tokenMana - offered + Math.max(0, ...lands.map((c) => manaOf(c).output.amount)), grows = hand.some((c) => fxOf(c).accel !== null);
        return { cards: hand.filter((c) => (c.isLand ? lands.length > 1 && onlyLand(c) : !grows && !(heldMode && heldInstants.has(c)) && !keptPayoff(c) && (c.cost === null || infoOf(costOf(c.manaValue, c.cost)).pips.length > most))), lands: lands.length };
      };
      const tradeNow = (): Trade | undefined => {
        if (dropWaits) return tradeEarly();
        const plan: TurnPlan | null = stubOn ? { cards: new Set(), ahead: [], steps: [], late: [], R: reserveNow(), hold: heldBoard(ledgerBoard(), true), hand: false, land: false } : planNow();
        if (plan === null) return undefined;
        const from = spareCards(plan);
        return { cards: stubOn ? from : from.filter((c) => !fitsBeside(plan, c)), lands: inHand().filter((c) => c.isLand).length };
      };
      /** `countCheck`: what is given up is there to give, and no card the mana could still pay for beside the turn's planned spells (`fitsBeside`), asked again as it is given up: of the answers kept and those made without a plan too. */
      const tradeSpared = (by: DeckSlot, trade: readonly DeckSlot[] | undefined): void => {
        const plan = stubOn ? null : planNow();
        const bad = trade === undefined ? "nothing" : trade.find((c) => !inHand().includes(c) || (heldMode && heldInstants.has(c)) || (plan !== null && (plan.cards.has(c) || fitsBeside(plan, c))))?.name;
        if (bad !== undefined) throw new Error(`legacy: ${by.name}'s ability gives up ${bad} at T${turn}, which is no card to spare`);
      };
      /** WHEN DO WE PAY (owner rulings 2026-12-24)? Mana: only if every spell the turn still plans can be cast after it. A card: only one we will not cast this turn, by `tradeIndex`. Outside our main phase no plan and no ledger is open, so nothing is paid.
       *  CEILING: the mana left at our upkeep, draw step and end step, and on another player's turn, pays for no trigger, and no card is discarded there. Measured 2026-12-24: 277 decks (39 with such a trigger), 200 games of 10 turns, both arms: 13 of 3,816 payments asked for. */
      // Before the phase's own board is made, so one is made for this alone.
      // CEILING: the Treasures out, the one the same trigger makes and a land in the hand are one mana of any colour each, so a land that enters tapped or makes another colour says yes a turn early; no tax is charged, as the engine charges none.
      castFromZone = (c): boolean => {
        if (c.cost === null) return false;
        const wasTurn = turn;
        turn = game.turn;
        const board = buildBoard(), own = board.slice(0, board.length - refunds.length - temps.length);
        turn = wasTurn;
        const more = tokenMana + 1 + (game.hand.some((x) => x.isLand) ? 1 : 0);
        return canPayNow(infoOf(c.cost).pips, own.concat(Array.from({ length: more }, (_, i) => ({ key: `zone${i}`, mana: 1, colors: COLORLESS - 1 }))));
      };
      /** IS THE MANA NEEDED BY THIS TURN'S BEST PLAY, asked as our first main phase begins, before the land drop and before any plan can be made (owner's rule: spare mana only)? The mana there will be: what stands, a land of the hand that enters untapped as the board is, and with and without the Treasures; what may want it: every card of the hand and commander that can be cast, a held answer where the arm keeps one up, and each ability out, once.
       *  CEILING: amounts alone, no colours: a spell that two colours keep in the hand still asks for its mana (the {1} is then not paid), and one whose colour the {1} itself takes is the ledger's to see. A land is one mana, one that fetches a land that enters tapped too (Fabled Passage before the fourth land), and a rock cast this turn adds none. Measured 2027-01-02 over the 277 decks: 1 card, 5 slots. */
      const manaFree = (n: number): boolean => {
        const wasTurn = turn;
        turn = game.turn;
        const board = buildBoard();
        turn = wasTurn;
        // It is paid now, so from what is out.
        const out = board.reduce((k, x) => k + (isFloating(x) ? 0 : x.mana), 0) - dueMana, all = out + (game.hand.some((c) => c.isLand && !entersTappedBy(deckDefs.of.get(c)!, landsBoard())) ? 1 : 0);
        if (out < n) return false;
        const costs: number[] = [];
        for (const c of [...game.hand.filter((x) => !isExtra(x)), ...liveCommanders()]) {
          const f = fxRaw(c);
          if (c.cost === null || f.extra === null || (f.held !== undefined && !heldMode)) continue;
          const k = costOf(c.manaValue, f.held === undefined ? c.cost : heldCostOf(c)).total;
          // An X takes all there is.
          if (xCount.has(c) && k <= all) return false;
          costs.push(k);
        }
        for (const p of game.battlefield) for (const a of (p.card === null ? undefined : actDefs.get(p.card)) ?? []) if (a.cost !== null) costs.push(a.cost.total);
        return leavesFree(costs, all, n) && (tokenMana === 0 || leavesFree(costs, all + tokenMana, n));
      };
      /** A CARD OF THOSE MILLED FOR {1} AND 3 LIFE (Ripples of Undeath), decided 2027-01-02: where the life stays at `LIFE_FLOOR` or more, the mana is not needed (`manaFree`), and one of the cards is worth a card of the hand (`ChoicePolicy.worth`: a payoff, a spell castable this turn or next, a land when we are short). The life goes now; the mana is the first payment of the turn's ledger, before the land drop. */
      takePaid = (price, from): boolean => {
        const cost = parseCost(price.mana)!, no = game.life - price.life < LIFE_FLOOR ? "the life is needed" : from.length === 0 || !choices.worth(from, takeAsk()) ? "no card worth it" : !manaFree(cost.total) ? "a play needs the mana" : null;
        if (clauseTraceOn) opts.clauseTrace!({ life: game.life, lib: game.library.length, gy: game.graveyard.length, trial: t, turn: game.turn, kind: "pay", event: no === null ? 1 : 0, card: no ?? "", hand: game.hand.length });
        if (no !== null) return false;
        dueMana += cost.total;
        execEnv.life(-price.life, asker);
        return true;
      };
      payFor = (sub): boolean => {
        const d = sub.def, of = "gained" in d.pay! ? d.pay.gained : undefined;
        const wasUnder = underTurn, wasSeen = heldSeen;
        const why = of === "life" ? payLife(sub) : payAt === PAY_NEVER || stubOn ? "not in our main phase" : tellNow(d).draws > game.library.length ? "the library is too small" : of === "mana" ? payPart(sub) : payNow(d);
        // A payment not made leaves no trace, nor does a card given up: the reserve was read to answer, and no mana was spent under it.
        if (why !== null || (payCosts.get(d) === null && of !== "mana")) { underTurn = wasUnder; heldSeen = wasSeen; }
        const due = promised.indexOf(d);
        if (due >= 0) { promised.splice(due, 1); if (why !== null) throw new Error(`legacy: ${d.id} was counted on at T${turn} as a cost was paid, and is not paid for: ${why}`); }
        if (clauseTraceOn) opts.clauseTrace!({ life: game.life, lib: game.library.length, gy: game.graveyard.length, trial: t, turn: game.turn, kind: "pay", event: why === null ? 1 : 0, card: why ?? payAhead.map((c) => c.name).join(" | "), clause: d.id, hand: game.hand.length });
        return why === null;
      };
      /** A LAND GIVEN UP AS A TRIGGER RESOLVES (Springbloom Druid), under the ruling a spell's land is given up by (owner 2026-12-23, item 1; `landsPaid`): one that made its mana this turn, a basic first, never one that makes more than one mana or draws, and only when a land comes back for it. A held answer stays payable. Its mana was spent before, so no planned spell loses any. */
      const payLand = (d: ClauseDef, f: SubjectFilter): string | null => {
        if (landsOf([d]) < 1) return "no land would come back";
        const gone = landsPaid(f, 1, stamped() ?? [], drawLands), R = reserveNow();
        if (gone.length === 0) return "no land has made its mana";
        if (typeof R !== "number" && R.costs.length > 0) { const h = holdWithout(gone); if (h !== null && !committedProbe(ledgerSteps, holdArg(h, R))) return "a held answer needs it"; }
        const p = giveLand(f, drawLands)!;
        payAhead = [];
        leave(p, true);
        if (extraCheck.on) {
          extraCheck.trig++;
          if (p !== gone[0] || p.land === undefined || bigLands.has(p.card!) || game.battlefield.includes(p) || !game.graveyard.includes(p.card!)) throw new Error(`legacy: ${d.id} is paid for at T${turn} with ${p.card!.name}, which is no land to give up or has not left`);
        }
        return null;
      };
      /** WOULD THESE PAYMENTS TAKE A CARD FROM US (owner's rule: a card castable now goes before a draw it would be paid with)? One our mana and our Treasures cast beside the plan now, that after them is not cast any more or takes more Treasures. One that waits for a colour only a Treasure makes loses nothing by a land spent. A spell that waits for its X takes none (`castAfter`, `spendLeft`).
       *  The last payment of a check is decided exactly, so with one Treasure more it stays made, and the fewest are found by halves.
       *  CEILING: each card is asked alone, so two that the same Treasures would cast one after the other are not seen to lose one of them. */
      const takesCard = (plan: TurnPlan, pays: readonly PayStep[]): boolean => {
        if (tokenMana === 0) return false;
        const all = tokenMana - offered, now = [...ledgerSteps, ...plan.steps], then = [...ledgerSteps, ...pays, ...plan.steps], boards: (readonly PaySource[])[] = [], hold = holdArg(plan.hold, plan.R);
        const can = (steps: readonly PayStep[], c: DeckSlot, k: number): boolean => payCheck([...steps, { board: (boards[k] ??= k === 0 ? ledgerBoard() : ledgerBoard().concat(manaTokens(offered, offered + k))), pips: infoOf(c.cost!).pips }], hold);
        for (const c of [...inHand(), ...liveCommanders()]) {
          const after = fxRaw(c).after;
          if (after === "x" || after === "made" || plan.cards.has(c) || !mayCast(c) || !can(now, c, all) || can(then, c, 0)) continue;
          let few = -1, many = all;
          while (many - few > 1) { const k = (few + many) >> 1; if (can(now, c, k)) many = k; else few = k; }
          if (!can(then, c, many)) return true;
        }
        return false;
      };
      /** THE PAYMENTS AN X SPELL OF TOKENS HOLDS MANA BACK FOR (`cardsOf`), from its cast until it has resolved, those not asked for yet (`left`), and the turn's draws by then. That mana is theirs (the payoff first): no other trigger is paid with it, and until the first card is drawn what the cast and the coming of the permanents set off, a Treasure or a creature to give up, does not change it. After a draw each is asked as any payment is, for the card drawn may want the mana. */
      let owedX: { of: readonly ClauseDef[]; left: ClauseDef[]; drawn: number } | null = null;
      /** The turn's plan as it stands, if a trigger may be paid `cost` beside it, or why not. */
      const planBeside = (cost: Cost, owed = false): TurnPlan | string => {
        if (!canAfford(cost.total, cost)) return "no mana for it";
        const plan = planNow();
        if (plan === null) return "the turn's mana is not known yet";
        const pips = infoOf(cost).pips;
        if (!spares(plan, pips)) return "a planned spell needs the mana";
        // The plan is the one without Treasures: a card they would cast beside it may need the mana too.
        return !owed && tokenMana !== 0 && takesCard(plan, [nextStep(pips)]) ? "a Treasure would cast a card with it" : plan;
      };
      /** `ask` of the turn as it will stand when the triggers of the cost `by` resolve: the spell or the ability is on the stack. Nothing it does stays. 0 where no payment is sure: outside the main phase's casting, and while mana is kept for a held answer, for there the look before the cost (`holdAfter`) and the payment must take the same tokens, and the look does not know what is paid.  */
      const asResolving = (by: PaidBy, ask: () => number): number => {
        if (payAt === PAY_NEVER || stubOn || (owed !== null && typeof owed !== "number" && owed.costs.length > 0)) return 0;
        const real = ledgerSteps, wasPool = pool, wasUnder = underTurn, wasSeen = heldSeen, at = stk.depth;
        stk.kind[at] = by.src === null ? OBJ_SPELL : OBJ_ABILITY; stk.fx[at] = FX_NONE; stk.src[at] = by.src ?? by.card; stk.depth++;
        ledgerSteps = real.slice();
        const n = ask();
        ledgerSteps = real; pool = wasPool; underTurn = wasUnder; heldSeen = wasSeen;
        stk.src[at] = null; stk.depth = at;
        boardOk = false; asked.clear();
        return n;
      };
      /** One payment more, of a turn that is only looked at (`ledgerSteps` a copy of its own). */
      const payAsIf = (cost: Cost): void => {
        const board = ledgerBoard(), pips = infoOf(cost).pips, R = reserveNow();
        ledgerSteps.push(heldMode ? stampStep(ledgerSteps, board, pips, heldBoard(board, true), typeof R === "number" ? [] : R.costs) : { board, pips });
        pool -= cost.total;
        boardOk = false;
      };
      surelyPaid = (ds, tokens, by) => asResolving(by, () => {
        // A token that feeds a source takes its mana with it: that board is another, and is not asked.
        if ((boardGates.length > 0 || scaleLive > 0) && holdWithout([], tokens) !== null) return 0;
        let n = 0;
        for (const d of ds) {
          const cost = payCosts.get(d);
          if (cost == null || tellNow(d).draws > game.library.length || typeof planBeside(cost) === "string") break;
          n++;
          // A card it draws may be one the turn then wants the mana for, and what it sets off may ask for it.
          if (stirs(d)) break;
          payAsIf(cost);
        }
        return n;
      });
      manaPays = (ds, by, was, now) => asResolving(by, () => {
        const costs = ds.map((d) => payCosts.get(d)), until = costs.findIndex((x) => x == null), most = until < 0 ? costs.length : until, board = ledgerBoard();
        if (most === 0 || ds.reduce((n, d) => n + tell(d.steps).draws, 0) > game.library.length) return 0;
        const real = perms, acc = scaleAcc.slice();
        const made = (of: readonly Perm[]): number => { perms = [...of]; scaleAcc.fill(-1); return buildBoard().reduce((n, x) => n + x.mana, 0); };
        const less = made(now) < made(was);
        perms = real; for (let k = 0; k < acc.length; k++) scaleAcc[k] = acc[k]!;
        const plan = less ? null : planNow();
        if (plan === null) return 0;
        for (let k = most; k > 0; k--) {
          const pays = costs.slice(0, k).map((x) => ({ board, pips: infoOf(x!).pips })), steps = [...ledgerSteps, ...pays, ...plan.steps];
          if (!takesCard(plan, pays) && payCheck(steps, holdArg(plan.hold, plan.R)) && keepsLate(plan, planTaps(plan, steps.slice(ledgerSteps.length)))) return k;
        }
        return 0;
      });
      /** AS MUCH OF THE LIFE GAINED AS THERE IS MANA TO SPARE FOR ("you may pay {X}, where X is less than or equal to the amount of life you gained"): the most that `payNow` lets be paid, a card each. */
      const payPart = (sub: Sub<DeckSlot>): string | null => {
        let why: string | null = "the library is too small";
        for (let k = Math.min(sub.gained!, game.library.length); k > 0; k--) { why = payNow(sub.def, genericOf(k)); if (why === null) { paidNow = k; return null; } }
        return why;
      };
      /** THE LIFE GAINED PAID BACK FOR AS MANY CARDS (Niv-Mizzet, Ghost Counsel; owner 2026-12-23, item 3): yes while `LIFE_FLOOR` is left. It is no mana, so at any time. */
      const payLife = (sub: Sub<DeckSlot>): string | null => {
        const n = sub.gained!;
        if (n > game.library.length) return "the library is too small";
        if (game.life - n < LIFE_FLOOR) return "the life is needed";
        execEnv.life(-n, sub.card);
        paidNow = n; payAhead = [];
        return null;
      };
      /** Pay what `d` asks for, or say why not. */
      const payNow = (d: ClauseDef, part?: Cost): string | null => {
        if ("sacrifice" in d.pay!) return payLand(d, d.pay.sacrifice);
        const cost = part ?? payCosts.get(d)!;
        if (cost !== null) {
          const due: ClauseDef[] = owedX?.left ?? [], at = due.indexOf(d), owed = at >= 0 && drawsNow === owedX!.drawn;
          if (at >= 0) owedX!.left.splice(at, 1);
          else if (due.length > 0) { const all = [cost, ...due.map((x) => payCosts.get(x)!)], total = all.reduce((n, x) => n + x.total, 0); if (!canAfford(total, { total, pips: all.flatMap((x) => x.pips) })) return "the mana is held back for a card"; }
          const plan = planBeside(cost, owed);
          if (typeof plan === "string") return plan;
          const pips = infoOf(cost).pips, n = ledgerSteps.length;
          pool -= cost.total;
          plays++;
          paidCost(cost.total, cost);
          payAhead = plan.ahead;
          if (extraCheck.on) {
            extraCheck.trig++;
            // One step more, of these pips, that can be made with every one before it, and every planned spell after it with the hold-up kept.
            if (ledgerSteps.length !== n + 1 || ledgerSteps[n]!.pips.join() !== pips.join() || !payCheck([...ledgerSteps, ...plan.steps], holdArg(plan.hold, plan.R)) || (plan.late.length !== 0 && !keepsLate(plan, planTaps(plan, plan.steps)))) throw new Error(`legacy: ${d.id} is paid for at T${turn} with ${ledgerSteps.length - n} step(s), and the turn's plan (${[...plan.cards].map((c) => c.name).join(", ")}) cannot be paid after it`);
          }
          return null;
        }
        if (inHand().length === 0) return "no card in the hand";
        const plan = planNow();
        if (plan === null) return "the turn's mana is not known yet";
        const from = spareCards(plan);
        if (from.length === 0) return "every card of the hand is wanted";
        const held = game.hand.length - (plainGone?.size ?? 0), yard = game.graveyard.length, out = tradeOf(from, inHand().filter((c) => c.isLand).length);
        if (out === undefined) return "the last land of the hand is kept";
        discardCard(out, plainGone !== null ? 1 : 0);
        // THE PLAIN STEP'S LISTS WERE MADE BEFORE THIS (`openPlain`): a card that has left the hand is in no later pick of them, the turn's or a plan's. (`payRuns` holds planned cards alone, and none of those is given up.)
        if (plainGone !== null && payAt === PAY_FREE) { plain = plain.filter((i) => slotAt(i) !== out); ritualsIn = ritualsIn.filter((x) => slotAt(x.i) !== out); }
        payAhead = plan.ahead;
        if (extraCheck.on) {
          extraCheck.trig++;
          if (held - (game.hand.length - (plainGone?.size ?? 0)) !== 1 || game.graveyard.length !== yard + 1 || plan.cards.has(out) || (plainGone === null && game.hand.includes(out)) || (heldMode && heldInstants.has(out))) throw new Error(`legacy: ${d.id} is paid for at T${turn} with ${out.name}, which ${plan.cards.has(out) ? "the turn casts" : "has not left the hand once"}`);
        }
        return null;
      };
      handCount = (): number => { let n = 0; for (let i = 0; i < game.hand.length; i++) { const c = game.hand[i]!; if (!outside(c) && (plainGone === null || (!plainGone.has(c) && !(i < handN && (cast.has(i) || castRituals.has(i)))))) n++; } return n; };
      /** What stands now as the next turn finds it, for `nextSources`: read once for all the boards of one question. */
      const nextStands = (): readonly PaySource[] => {
        // Several cards of one look ask for it (`cyclePick`), and nothing moves between them.
        if (stood !== null) { if (boardCheck.on) { boardCheck.checked++; if (contentOf(stood) !== contentOf(standsRef())) throw new Error(`legacy: the sources kept for the turn after T${turn} are not those there are`); } return stood; }
        // SPEED (#1993): with no tap bonus out the board as the ledger builds it lists the same sources, in one pass.
        if (bonuses.length !== 0) { const ref = standsRef(); if (keepStood) stood = ref; return ref; }
        const born = refunds, made = temps;
        refunds = NO_SOURCES; temps = NO_SOURCES; turn++;
        const out = buildBoard();
        turn--; refunds = born; temps = made;
        if (keepStood) stood = out;
        if (boardCheck.on) { boardCheck.checked++; if (contentOf(out) !== contentOf(standsRef())) throw new Error(`legacy: the sources of the turn after T${turn} are read as ${contentOf(out)}`); }
        return out;
      };
      const standsRef = (): PaySource[] => {
        const meta: SourceMeta[] = [];
        turn++;
        const list = untappedSources(meta);
        turn--;
        return list.map((x, i) => ({ key: meta[i]!.key, mana: x.mana, colors: x.colors }));
      };
      /** `nextStands`, kept while one card to cycle is chosen; null outside. */
      let stood: readonly PaySource[] | null = null, keepStood = false;
      /** THE MANA OF OUR NEXT TURN, as sources: what stands now, untapped again (its amounts, colours and bonuses as the ledger lists them, with the turn moved on by one), and `drops`, lands of the hand played then (or by then).
       *  CEILING: that land counts for one mana of its colours, whether it enters tapped or makes two; nothing else we would do next turn is counted (a rock, a card drawn). It only says whether a card is worth keeping. Measured 2026-12-25 over the 39 decks of the 277 with a card that counts or throws away the hand (200 games, both arms): 2,590 cards asked, 62 of them kept for a land that enters tapped. */
      const nextSources = (drops: readonly DeckSlot[], stands: readonly PaySource[] = nextStands()): PaySource[] => {
        const out = stands.slice();
        drops.forEach((l, i) => out.push({ key: i === 0 ? "next" : `next${i}`, mana: 1, colors: policyEnv.nowColors(manaOf(l)) }));
        if (tokenMana !== offered) out.push(...manaTokens(offered, tokenMana));
        return out;
      };
      const NO_HOLD: HoldSpec = { board: [], mana: 0 };
      /** Can `pips` be paid after `steps` on `board`, with the mana of `rits` (rituals of the hand, in any order, each paid for first)? */
      const paidWith = (pips: readonly (number | "any")[], steps: readonly PayStep[], board: readonly PaySource[], rits: readonly DeckSlot[], when: number, hold: HoldSpec): boolean => {
        const seen = new Set<string>();
        const ask = (done: readonly PayStep[], on: readonly PaySource[], left: readonly DeckSlot[]): boolean => {
          if (payCheck([...done, { board: on, pips }], hold)) return true;
          return left.some((x, k) => {
            const rest = left.filter((_, j) => j !== k), key = rest.map((y) => y.name).sort().join("|");
            if (seen.has(key)) return false;
            const step = { board: on, pips: infoOf(x.cost!).pips };
            if (!payCheck([...done, step], hold)) return false;
            seen.add(key);
            return ask([...done, step], [...on, ...addsOfRitual(ritualAt(x)!, when).map((colors, j) => ({ key: `hb${rest.length}.${j}`, mana: 1, colors }))], rest);
          });
        };
        return ask(steps, board, rits);
      };
      /** The next turn as a card of the hand is asked about it: its mana (`nextSources`), for each land the hand could play then, and the rituals of the hand. */
      const nextTurn = (hand: readonly DeckSlot[]): NextTurn => {
        const drops = hand.filter((c) => c.isLand), stands = nextStands();
        return { boards: drops.length === 0 ? [nextSources([], stands)] : drops.map((l) => nextSources([l], stands)), drops, rits: ritsOf(hand) };
      };
      /** The boards of the next turn that may pay for `c`. A CARD DOES NOT PAY FOR ITSELF: one that is a land of the hand and a spell too (Silundi Vision) is not both, so its own land is left out, and with no other land of the hand nothing is played. */
      const boardsFor = (c: DeckSlot, { boards, drops }: NextTurn): readonly (readonly PaySource[])[] => (!c.isLand || !drops.includes(c) ? boards : drops.length === 1 ? [nextSources([])] : boards.filter((_, i) => drops[i] !== c));
      /** The rituals of `hand` that could be cast. */
      const ritsOf = (hand: readonly DeckSlot[]): readonly DeckSlot[] => (!anyRitual ? NO_SLOTS : hand.filter((c) => { const f = fxOf(c); return f.ritual !== undefined && f.held === undefined && c.cost !== null && (f.extra === undefined || extraReady(c, f.extra)); }));
      /** Does the board `b` of the next turn pay for `pips`, the turn's first payment, with nothing kept?
       *  SPEED (#1993): a source more is needed for each pip than makes one, which most boards say at once; and it is asked of the last-step check outright, as `payFirst` asks it, so the steps of this turn stay where the checker left them (`committedPayable` would begin another turn). `boardCheck` asks both. */
      const nextPays = (b: readonly PaySource[], pips: readonly (number | "any")[]): boolean => {
        let n = 0;
        for (let i = 0; i < b.length && n < pips.length; i++) n += b[i]!.mana;
        const ok = n < pips.length ? false : counts && pips.length !== 0 ? lastStepPayable(pips, b, NO_FLOAT, NO_HOLD.board, 0) : payCheck([{ board: b, pips }], NO_HOLD);
        if (boardCheck.on) { boardCheck.checked++; if (payCheck([{ board: b, pips }], NO_HOLD) !== ok) throw new Error(`legacy: a payment of the turn after T${turn} is answered ${ok} outright`); }
        return ok;
      };
      /** COULD THE SPELL BE CAST this turn, from the mana that is left, or next (`nextTurn`)? A held answer is asked without its own reserve. */
      const castSoon = (c: DeckSlot, next: NextTurn): boolean => {
        const f = fxRaw(c), { rits } = next;
        if (c.cost === null || (f.extra !== undefined && !extraReady(c, f.extra))) return false;
        const cost = f.after === "x" || f.after === "made" ? xCost(c, leastX(c)) : c.cost, pips = infoOf(cost).pips;
        if (f.held !== undefined ? payCheck([...ledgerSteps, { board: plusTokens(ledgerBoard()), pips }], NO_HOLD) : canAfford(c.manaValue, cost)) return true;
        if (rits.length === 0 || f.held !== undefined) return boardsFor(c, next).some((b) => nextPays(b, pips));
        return paidWith(pips, ledgerSteps, ledgerBoard(), rits, turn, holdArg(heldBoard(ledgerBoard(), true), reserveNow())) || boardsFor(c, next).some((b) => paidWith(pips, [], b, rits, turn + 1, NO_HOLD));
      };
      elseCast = (self) => look(() => [...inHand(), ...liveCommanders()].some((c) => {
        const f = fxRaw(c), y = yardCast.get(c);
        return c !== self && c.cost !== null && f.held === undefined && f.after === undefined && f.ritual === undefined && (y === undefined ? f.least === undefined || enough(c) : y.fills || backWorth(betterOf(y.step, yardFor(y.step, c)))) && (f.extra === undefined || extraReady(c, f.extra)) && canAfford(c.manaValue, c.cost);
      }));
      // Outside the main phase and the spend at the end step no payment is open: a card is asked of the coming main phase alone (this turn's, from the last one's board as it now stands), whose mana is what stands, untapped, and a land of the hand.
      // CEILING: at our upkeep and draw step that is this turn's, and a card only the turn after could pay for is not one we could cast "this turn or next": then a cheaper one is taken.
      soonOf = (hand) => {
        const open = productionNow !== ZERO, next = nextTurn(hand), said = new Map<string, boolean>();
        const ask = (c: DeckSlot): boolean => { const f = fxRaw(c); return open ? look(() => castSoon(c, next)) : c.cost !== null && (f.extra === undefined || extraReady(c, f.extra)) && boardsFor(c, next).some((b) => nextPays(b, infoOf(c.cost!).pips)); };
        // A land of the hand that is a spell too is asked each time: a copy of it that is not in the hand has one land more.
        const most = (of: NextTurn["boards"]): number => Math.max(0, ...of.map((b) => b.reduce((n, x) => n + x.mana, 0))), mana = most(next.boards), soon = (c: DeckSlot): boolean => { if (c.isLand) return ask(c); let a = said.get(c.name); if (a === undefined) { a = ask(c); said.set(c.name, a); } return a; };
        // A LAND IS OF USE while next turn's mana without it does not pay for the commander, for a spell of the hand or for the card taken instead, each alone: short of mana any land is, short of a colour one that makes it.
        const useful = (from: readonly DeckSlot[], instead: DeckSlot | undefined): readonly DeckSlot[] => {
          if (game.battlefield.some((p) => p.card !== null && likesLands(p.card))) return from;
          const unpaid = [...liveCommanders(), ...hand, ...(instead === undefined ? [] : [instead])].filter((c) => c.cost !== null && fxRaw(c).extra !== null).map((c) => ({ p: infoOf(c.cost!).pips, boards: boardsFor(c, next) })).filter(({ p, boards }) => !boards.some((b) => nextPays(b, p)));
          if (unpaid.some(({ p, boards }) => p.length > (boards === next.boards ? mana : most(boards)))) return from;
          return from.filter((l) => {
            const colors = policyEnv.nowColors(manaOf(l));
            return unpaid.some(({ p, boards }) => p.some((q) => q !== "any" && (q & colors) !== 0 && boards.every((b) => b.every((x) => (x.colors & q) === 0))) || boards.some((b) => nextPays([...b, { key: "taken", mana: 1, colors }], p)));
          });
        };
        const missing = (from: readonly DeckSlot[]): readonly DeckSlot[] => {
          let have = 0;
          for (const x of next.boards[0]!) have |= x.colors;
          // A land of the hand that makes it is a source to come, and so is a rock or a creature we can cast.
          for (const c of hand) if (c.isLand || (fxOf(c).accel !== null && soon(c))) have |= policyEnv.nowColors(manaOf(c));
          // And so is what an ability of a permanent or a land of ours could find (a Panorama).
          const ours = new Set<DeckSlot>(hand.filter((c) => c.isLand));
          for (const p of game.battlefield) if (p.card !== null) ours.add(p.card);
          for (const c of ours) for (const a of actDefs.get(c) ?? []) for (const x of a.def.steps) { const pool = x.op === "search" ? searchPools.get(x)?.pool : undefined; if (pool !== undefined) for (const l of game.library) if (l.isLand && pool.has(l)) have |= policyEnv.nowColors(manaOf(l)); }
          const want = [...liveCommanders(), ...hand].filter((c) => c.cost !== null && fxRaw(c).extra !== null).flatMap((c) => c.cost!.pips).filter((p) => (p & have) === 0);
          return want.length === 0 ? [] : from.filter((l) => want.some((p) => (p & policyEnv.nowColors(manaOf(l))) !== 0));
        };
        return { mana, soon, useful, missing };
      };
      /** IS THE HAND BAD (owner 2026-12-25; the reading is the session's, `wheels.ts`)? With the turn's other plays made, no spell in it could be cast this turn or next: next turn's mana is what stands, and a land drop only if the hand holds a land. A held answer we could pay for is worth keeping; a land alone is not, nor is another wheel, which waits for the same question, nor a draw that waits for a bigger board (`LEAST`), nor a ritual that pays for no other spell of the hand. An empty hand is bad. `bosses`: the commanders still to cast that count as cards of the hand: for a wheel none (it throws none away), for a Treasure that would pay for a Clue all of them. */
      const handBad = (self: DeckSlot | null, bosses: readonly DeckSlot[] = []): boolean => {
        const hand = game.hand.filter((c) => !outside(c)), next = nextTurn(hand);
        return [...hand, ...bosses].every((c) => {
          const f = fxRaw(c);
          if (c === self || c.cost === null || f.after === "wheel" || ((f.after === "x" || f.after === "made") && xMost(c) < leastX(c)) || (f.least !== undefined && !enough(c)) || (f.ritual !== undefined && f.held === undefined)) return true;
          return !castSoon(c, next);
        });
      };
      /** Can `n` mana more be paid once the wheel's own cost is? */
      const paysAfter = (by: DeckSlot | Act, n: number): boolean => {
        const board = ledgerBoard(), steps: PayStep[] = [...ledgerSteps];
        const cost = "spec" in by ? by.spec.cost : by.cost, key = "spec" in by ? actKey(by) : null;
        if (key !== null) steps.push(tapStep(board, key));
        if (cost !== null) steps.push({ board, pips: infoOf(cost).pips });
        return payCheck([...steps, { board, pips: infoOf(costOf(n, null)).pips }], holdArg(heldBoard(board, true), reserveNow()));
      };
      /** Does the permanent work for us when each opponent draws `drew` cards from this wheel (`Punisher`)?
       *  CEILING: each wheel is asked alone. One that triggers on "their second card each turn" does so once a turn, and a second wheel of the turn is still counted as working for it. Measured 2026-12-25 over the 28 of the 277 decks with a wheel (200 games of 10 turns, both arms): 4 of the 136 wheels used for such a permanent are the second one of their turn. */
      const punishes = (x: DeckSlot, drew: number, by: DeckSlot | Act): boolean => {
        const p = punishers.get(x);
        return p !== undefined && drew >= p.least && (p.with === undefined || game.battlefield.some((q) => q.card !== null && p.with!.has(q.card))) && (p.pay === undefined || paysAfter(by, p.pay));
      };
      /** DO WE WHEEL (owner ruling 2026-12-25)? `thrown`: the cards it would throw away; `by`: the card or the ability it is.
       *  (a) With a permanent of ours out that works for us as an opponent draws (`punishes`), whenever every player must draw: an offer they may refuse, and a wheel of ours alone, punish nobody. (b) With a bad hand, when it draws something and we do not end with fewer cards than we threw away.
       *  Never for more cards than the library holds. */
      wheelWanted = (d, thrown, by): boolean => {
        const oppHand = opponentHandSize(turn), told = tell(d.steps, factsNow(thrown, oppHand));
        if (told.draws > game.library.length) return false;
        const punisher = (): boolean => {
          if (d.each !== true || d.may || punishers.size === 0) return false;
          // The same words read by an opponent: their hand is the one they throw away, and "the greatest number" counts ours too.
          const drew = tell(d.steps, factsNow(oppHand, Math.max(oppHand, thrown))).draws;
          return game.battlefield.some((p) => p.card !== null && punishes(p.card, drew, by));
        };
        wheelWhy = punisher() ? "punisher" : told.draws > 0 && told.hand >= thrown && handBad("spec" in by ? null : by) ? "bad hand" : null;
        return wheelWhy !== null;
      };
      let wheelWhy: "punisher" | "bad hand" | null = null;
      /** The clauses that run as `c` is cast: the same all run long, so they are listed once a card. */
      const castClauses = new Map<DeckSlot, ClauseDef[]>();
      const clausesCast = (c: DeckSlot): ClauseDef[] => { let xs = castClauses.get(c); if (xs === undefined) { xs = [...(spellDefs.get(c) ?? []), ...(trigDefs.get(c) ?? [])].filter(asItIsCast); castClauses.set(c, xs); } return xs; };
      /** THE LEAST X A SPELL IS CAST FOR: `LEAST`, and 1 for one that makes tokens where something of ours in play uses them (owner ruling 2026-12-26). */
      const leastX = (c: DeckSlot): number => (fxRaw(c).after === "made" && [...kindsMade(clausesCast(c).filter((d) => d.x !== undefined))].some(usedInPlay) ? 1 : LEAST);
      /** THE X TO CAST THE SPELL FOR NOW (owner ruling 2026-12-25): all the mana that is left goes into it, and under `leastX` it is not cast: 0. Never for more than the library, or our life, allows (`xMost`).
       *  The bound is read off the state, not searched for: the most pips one more payment can have (`roomNow`), less the rest of the cost, over the number of {X}. It is mostly the answer; where the colours or the reserve say no, the answer is found by halves, for a cost that is payable stays so with less in it.
       *  CEILING: what the same card says beside it is not played: Improvise and Convoke pay for nothing, no reduction of its own is read, and Sporocyst's own draw for an X of 5 is not drawn: an under-claim. Measured 2026-12-25 over the 277 decks: 4 slots print one of these (Universal Surveillance, Sporocyst). */
      const xFor = (c: DeckSlot): number => {
        const k = xCount.get(c)!, cost = c.cost!, draws = fxRaw(c).after === "made" ? cardsOf(c) : null, least = draws === null ? leastX(c) : 1;
        if (c.cost === null) return 0;
        // The cost with X at 1, less all that the reducers take: of a larger X they take more, so this bounds each.
        const low = cutOn ? cost.total + offNow(c) - (cutSum.get(c) ?? 0) : cost.total;
        const units = counts ? roomNow() : ledgerBoard().reduce((n, x) => n + unitsMax(x), 0);
        let hi = Math.floor((units - low + k) / k);
        if (hi < least) return 0;
        hi = Math.min(hi, xMost(c));
        const pays = (n: number): boolean => canAfford(c.manaValue, xCost(c, n));
        if (hi < least) return 0;
        const top = hi;
        // The most first: it is mostly the answer, and a cost that is payable stays so with less in it.
        let lo = least;
        if (pays(hi)) lo = hi;
        else if (hi === least || !pays(least)) return 0;
        if (countCheck.on && lo === hi && !pays(least)) throw new Error(`legacy: ${c.name} can be cast at T${turn} for X = ${lo} and not for ${least}`);
        while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (pays(mid)) lo = mid; else hi = mid; }
        // The same, by trying every one from the bound down.
        if (countCheck.on) for (let n = top; n > lo; n--) if (pays(n)) throw new Error(`legacy: ${c.name} is cast at T${turn} for X = ${lo}, and ${n} can be paid`);
        if (draws === null) return lo;
        // The most cards, and of those the most tokens.
        // SPEED (#1993): `at` asks the turn's plan at every payment, so an X is asked only where its bound (`most`) is more than the best so far, or as much with more tokens: the highest bound first, which is mostly the answer. `countCheck` asks every one of a small X.
        const left = units - low + k, bound: number[] = [];
        for (let n = lo; n > 0; n--) bound[n] = draws.most(n, left - n * k);
        let at = 0, most = 0;
        for (const n of Object.keys(bound).map(Number).reverse().sort((a, b) => bound[b]! - bound[a]!)) {
          if (bound[n]! < most || bound[n] === 0) break;
          if (bound[n] === most && n < at) continue;
          const got = draws.at(n).cards;
          if (countCheck.on && got > bound[n]!) throw new Error(`legacy: ${c.name} for X = ${n} at T${turn} draws ${got} card(s) by the plan and ${bound[n]} by the count`);
          if (got > most || (got === most && got > 0 && n > at)) { at = n; most = got; }
        }
        if (countCheck.on && lo <= 30) { let x = 0, best = 0; for (let n = lo; n > 0; n--) { const got = draws.at(n).cards; if (got > best) { x = n; best = got; } } if (x !== at || best !== most) throw new Error(`legacy: ${c.name} is cast at T${turn} for X = ${at} and ${most} card(s), and ${x} draws ${best}`); }
        return most > 0 ? at : lo >= leastX(c) ? lo : 0;
      };
      /** WHAT THE TOKENS OF AN X SPELL DRAW FOR MANA (owner ruling 2026-12-26, "payoffs first"): a permanent of ours that asks for mana as one enters, "you may pay {1}. If you do, draw a card" (Mentor of the Meek), is a payoff where that mana is there beside the spell's own. Null where there is none; else, for an X, the payments that are made after it, the cheapest first, and their cards.
       *  They are counted before the spell is cast, by the very question the payment asks (`planBeside`), and no more than the library holds. The first is surely made (`countCheck`, in `castX`); after it a card it drew may want the mana, and has it.
       *  None at the end step before our turn, where no trigger is paid for (`payFor`). */
      const cardsOf = (c: DeckSlot): { at: (x: number) => { of: ClauseDef[]; cards: number }; most: (x: number, mana: number) => number } | null => {
        if (payAt !== PAY_AFTER || stubOn || payCosts.size === 0 || c.cost === null) return null;
        const asks: { def: ClauseDef; cost: Cost; once: boolean; of: ClauseDef["steps"][number] }[] = [];
        for (const d of clausesCast(c)) if (d.x !== undefined) for (const s of d.steps) if (s.op === "create" && s.token !== undefined) {
          const token = tokenSlots.get(s.token as TokenKind)!;
          for (const e of [EV_CREATE_TOKEN, EV_ENTERS]) for (const x of wouldSet(e, token)) {
            const cost = payCosts.get(x.def), a = x.def.asks;
            // One that asks for a card, or gives none, is no reason to hold mana back, and gets none of it (`owedX`).
            if (cost == null || tell(x.def.steps).draws === 0 || (a !== undefined && !answers(x, e, true, token))) continue;
            asks.push({ def: x.def, cost, once: a !== undefined && (a.oncePerTurn === true || a.doOnce === true || a.batch === true), of: s });
          }
        }
        if (asks.length === 0) return null;
        asks.sort((a, b) => a.cost.total - b.cost.total);
        const timesOf = (a: (typeof asks)[number], x: number): number => { const n = a.of.amount; return a.once ? 1 : n !== undefined && "x" in n ? x : n !== undefined && "fixed" in n ? n.fixed : 1; };
        // The cards of the same payments in the same order while there are units for them (`mana`): `at` ends at the first that is refused, so it draws no more.
        const most = (x: number, mana: number): number => { let cards = 0; for (const a of asks) { const more = tell(a.def.steps).draws; for (let n = timesOf(a, x); n > 0; n--) { mana -= a.cost.total; if (mana < 0 || cards + more > game.library.length) return cards; cards += more; } } return cards; };
        // Asked as the payment itself is (`surelyPaid`, `planBeside`): with the spell paid for and out of the hand, and each payment made after the ones before it.
        const at = (x: number): { of: ClauseDef[]; cards: number } => asCast(c, x, () => {
          const of: ClauseDef[] = [];
          let cards = 0;
          for (const a of asks) {
            const more = tell(a.def.steps).draws;
            for (let n = timesOf(a, x); n > 0; n--) {
              if (cards + more > game.library.length || typeof planBeside(a.cost) === "string") return { of, cards };
              payAsIf(a.cost);
              of.push(a.def); cards += more;
            }
          }
          return { of, cards };
        });
        return { at, most };
      };
      /** `ask` of the turn as it will stand once `c` is cast for this X: paid for, and out of the hand or the command zone. Nothing it does stays. */
      const asCast = <A>(c: DeckSlot, x: number, ask: () => A): A => {
        const real = ledgerSteps, wasPool = pool, at = game.hand.indexOf(c);
        if (at >= 0) game.hand.splice(at, 1); else cmdCast.add(c);
        if (countCheck.on) castSeen.add(c);
        ledgerSteps = real.slice();
        const got = look(() => { payAsIf(xCost(c, x)); return ask(); });
        if (at >= 0) game.hand.splice(at, 0, c); else cmdCast.delete(c);
        castSeen.delete(c);
        ledgerSteps = real; pool = wasPool;
        boardOk = false; asked.clear();
        return got;
      };
      /** THE MOST X CAN BE whatever the mana: the cards the library holds, or the lands of those the search may find, and the life we can spare (`LIFE_FLOOR`). 0 with another cost beside the mana, which `castX` does not pay. */
      const xMost = (c: DeckSlot): number => {
        if (fxRaw(c).extra !== undefined) return 0;
        let hi = Infinity;
        for (const d of clausesCast(c)) if (d.x !== undefined) {
          const at = factsNow(handNow()), none = tell(d.steps, { ...at, x: 0 }), one = tell(d.steps, { ...at, x: 1 });
          if (one.draws > none.draws) hi = Math.min(hi, Math.floor((game.library.length - none.draws) / (one.draws - none.draws)));
          if (one.loses > none.loses) hi = Math.min(hi, Math.floor((game.life - LIFE_FLOOR - none.loses) / (one.loses - none.loses)));
          if (one.finds > none.finds) hi = Math.min(hi, landsLeft(d));
          if (one.takes > none.takes) hi = Math.min(hi, game.library.length);
        }
        return hi;
      };
      /** The commander still to cast that waits for its X and can be cast for enough now. */
      const xCommander = (of: "x" | "made" = "x"): DeckSlot | undefined => (anyXCommander ? liveCommanders().find((e) => fxRaw(e).after === of && (xOf = xFor(e)) > 0) : undefined);
      /** The X of the last commander found by `xCommander`. */
      let xOf = 0;
      /** The X `okAfter` last found of each X card of the hand. */
      const xKept = new Map<DeckSlot, number>();
      /** AN X SPELL IS CAST for the most it can be, from the hand or, a commander, from the command zone. */
      castX = (c: DeckSlot, known?: number): void => {
        if (countCheck.on && xNow !== 0) throw new Error(`legacy: ${c.name} is cast at T${turn} with an X of ${xNow} left over`);
        // The X the choice just found, where the caller has it: nothing has moved since.
        const least = leastX(c), x = known ?? xFor(c), cost = xCost(c, x), at = ledgerSteps.length, rest = (cutOn ? cutPrinted.get(c)!.total + (cutTax.get(c) ?? 0) : c.cost!.total) - xCount.get(c)!, off = cutOn ? rest + xCount.get(c)! * x - cost.total : 0;
        if (countCheck.on && known !== undefined && look(() => xFor(c)) !== known) throw new Error(`legacy: ${c.name} was chosen at T${turn} for X = ${known} and is now cast for ${xFor(c)}`);
        const of = payCosts.size > 0 && fxRaw(c).after === "made" ? cardsOf(c)?.at(x).of ?? [] : [];
        owedX = of.length > 0 ? { of, left: [...of], drawn: drawsNow } : null;
        if (x < 1 || (x < least && owedX === null)) throw new Error(`legacy: ${c.name} is chosen at T${turn} and refused`);
        plays++;
        // One more of the turn's row (`plainCast`), which counts cards of the hand: the main phase writes it as it ends, so a cast at the end step moves the game up one.
        if (isExtra(c)) { cmdCast.add(c); leaveCommand(c); cmdNow?.push(c.name); }
        else {
          game.hand.splice(game.hand.indexOf(c), 1);
          if (stubOn) { const row = plainRows[turn - 1]!; row[plainCount]!--; plainCount++; row[plainCount] = (row[plainCount] ?? 0) + 1; } else plainCount++;
        }
        pool -= spent(c, x);
        paidCost(c.manaValue, cost);
        xNow = x; xDrew = 0; xFound = 0; xMade = 0; xMoves = x;
        putOnStack(stk, OBJ_SPELL, FX_NONE, c);
        onCast(c);
        if ((stk.pendN | stk.sbaDirty) !== 0) priority(stk, stackHooks);
        resolveTop(stk, c);
        const q = castPerm(c);
        if (q) { const bf = permanent(c, turn, false); bf.perm = q; enter(bf); } else game.graveyard.push(c);
        runSpell(c);
        if ((stk.pendN | stk.sbaDirty) !== 0) priority(stk, stackHooks);
        xNow = 0;
        if (countCheck.on && owedX !== null && drawsNow === owedX.drawn) throw new Error(`legacy: ${c.name} is cast at T${turn} for X = ${x}, and ${owedX.of[0]!.id}, counted on for ${owedX.of.length} card(s), drew none`);
        owedX = null;
        if (countCheck.on) {
          // X PAID IS X DRAWN OR FOUND: the pips of the payment, less the rest of the cost, over the number of {X}; and the cards that moved.
          const k = xCount.get(c)!, pips = ledgerSteps[at]!.pips.length, paidFor = (pips + off - rest) / k, tokens = fxRaw(c).after === "made", moved = tokens ? xMade : xDrew + xFound;
          if (paidFor !== x || moved !== xMoves) throw new Error(`legacy: ${c.name} is cast at T${turn} for X = ${x}, ${pips} mana, and ${moved} card(s) moved`);
          if (tokens) { tokenCheck.xSpells++; return; }
          countCheck.x.casts++; countCheck.x.paid += paidFor; countCheck.x.drawn += xDrew; countCheck.x.found += xFound;
        }
      };
      /** May this card, cast after the turn's other plays, be cast now? */
      const okAfter = (c: DeckSlot): boolean => {
        const f = fxOf(c);
        if (f.after === "x" || f.after === "made") { const x = xFor(c); xKept.set(c, x); return x > 0; }
        if (f.after === undefined || c.cost === null || (f.extra !== undefined && !extraReady(c, f.extra)) || !canAfford(c.manaValue, c.cost) || (f.extra != null && !staysPayable(c, f.extra))) return false;
        const thrown = handNow() - 1 - (f.extra?.discard?.n ?? 0);
        if (f.after === "wheel") return clausesCast(c).every((d) => d.wheel !== true || wheelWanted(d, thrown, c));
        // As many cards as the hand holds are drawn: with none it does nothing.
        return thrown > 0 && clausesCast(c).every((d) => tell(d.steps, factsNow(thrown)).draws <= game.library.length);
      };
      /** `countCheck`: the use of a wheel, and why. */
      const noteWheel = (name: string, thrown: string[], drew: number): void => { if (wheelWhy === "punisher") countCheck.wheels.punisher++; else countCheck.wheels.badHand++; countCheck.seen?.({ trial: t, turn, card: name, why: wheelWhy!, thrown, drew }); };
      // THE STEPS OF THE MAIN PHASE THAT MAY BE MADE AGAIN (`settle`), in one place each.
      let lfAtOpen = 0;
      /** The commanders cast this turn (`observe`). */
      let cmdNow: string[] | undefined;
      /** Those cast before the draw step (`reducerStep`), for the turn's own list. */
      const cmdEarly: string[] = [];
      /** A REDUCER FIRST (the owner's rule: play as a good player would, payoffs first): one the turn can pay for, that makes another card of the hand or the command zone cheaper, is cast before the draws and the plain spells where the turn then casts at least as much mana value, with every draw and tutor it would have cast, no fewer commanders and no fewer permanents that go on giving (`isPayoff`). Where the two cast as much and one of those is among them, that one may go first, so the reducer keeps its place among the plain spells, as it does in every other case. Of two the one that leads to more.
       *  The two turns are weighed by the turn's own questions: the draws one after another, the cheapest first, then the plain choice.
       *  CEILING: what a draw would bring is not seen, nor what a permanent of the reducer's own would add to the mana; the accelerants go before it at what they cost then; and one that only a Treasure pays for is chosen with the plain spells. */
      const reducerStep = (): void => {
        for (;;) {
          const from = [...game.hand.filter((c) => !isExtra(c)), ...liveCommanders().filter((e) => !game.hand.includes(e))];
          const can = from.filter((c) => { if (!cutsBy.has(c) || c.cost === null) return false; const f = fxRaw(c); return f.plain && f.held === undefined && f.extra === undefined && f.after === undefined && f.least === undefined && f.accel === null && f.draw === undefined && f.ritual === undefined && cutsBy.get(c)!.some(([, of]) => of.some((x) => x !== c && from.includes(x) && lessBy(cutCard.get(x)!, cutTax.get(x) ?? 0, (cutSum.get(x) ?? 0) + 1) > offNow(x))) && look(() => canAfford(c.manaValue, c.cost)); });
          if (can.length === 0) return;
          const was = look(() => turnWorth(null));
          let best: DeckSlot | undefined, most = -1;
          for (const c of can) {
            const now = look(() => turnWorth(c));
            if (now.total <= most || now.total < was.total || (now.total === was.total && was.pays > 0) || now.cmds < was.cmds || now.pays < was.pays || ![...was.draws].every((d) => now.draws.has(d))) continue;
            best = c; most = now.total;
          }
          if (best === undefined) return;
          castAlone(best);
          // What it makes cheaper may be ramp.
          castAccelerants();
          if (acts.length !== 0) windowOne();
        }
      };
      /** What the turn would cast from here, with `first` cast before it or as things stand: the draws and tutors, and the mana value of all. Asked of a copy of the turn's steps (`planNow`). */
      const turnWorth = (first: DeckSlot | null): { total: number; cmds: number; pays: number; draws: Set<DeckSlot> } => {
        const real = ledgerSteps, board = ledgerBoard(), wasJoint = noJoint, draws = new Set<DeckSlot>();
        let total = 0, cmds = 0, pays = 0;
        ledgerSteps = real.slice();
        const pay = (c: DeckSlot): void => {
          total += worthNow(c);
          if (isPayoff(c)) pays++;
          if (c.cost!.total <= 0) return;
          const pips = infoOf(c.cost!).pips, R = reserveNow();
          ledgerSteps.push(heldMode ? stampStep(ledgerSteps, board, pips, heldBoard(board, true), typeof R === "number" ? [] : R.costs) : { board, pips });
        };
        if (first !== null) { pay(first); if (isExtra(first)) cmds++; cutBy(first, 1); }
        for (;;) {
          const c = nextDraw((x, f) => x !== first && f.held === undefined && x.cost !== null && (f.least === undefined || enough(x)) && (f.extra === undefined || extraReady(x, f.extra)) && canAfford(x.manaValue, x.cost), first !== null && isExtra(first) ? new Set([...draws, first]) : draws);
          if (c === undefined) break;
          pay(c); draws.add(c);
          if (isExtra(c)) cmds++;
        }
        openPlain(); freshPlain(); freshChoice();
        const rest = plain.filter((i) => slotAt(i) !== first && !draws.has(slotAt(i))), pick = pickPlain(rest.filter((i) => slotAt(i).cost!.total > 0), scaleOn && scaleLive > 0 && scaleMixNow(), undefined);
        for (const i of rest) if (slotAt(i).cost!.total <= 0 || pick.spells.includes(i)) { total += worthNow(slotAt(i)); if (i >= handN) cmds++; if (isPayoff(slotAt(i))) pays++; }
        // Back to the turn as it is.
        if (first !== null) cutBy(first, -1);
        ledgerSteps = real;
        boardOk = false;
        asked.clear();
        noJoint = wasJoint;
        return { total, cmds, pays, draws };
      };
      /** One permanent of the hand or the command zone cast by itself, before the plain step. */
      const castAlone = (c: DeckSlot): void => {
        plays++;
        if (isExtra(c)) { cmdCast.add(c); leaveCommand(c); cmdEarly.push(c.name); } else { game.hand.splice(game.hand.indexOf(c), 1); plainCount++; }
        pool -= spent(c);
        paid(c);
        putOnStack(stk, OBJ_SPELL, FX_NONE, c);
        onCast(c);
        if ((stk.pendN | stk.sbaDirty) !== 0) priority(stk, stackHooks);
        resolveTop(stk, c);
        proxied.add(c);
        const bf = permanent(c, turn, false);
        bf.perm = permAt(c)!;
        enter(bf);
        runSpell(c);
        if ((stk.pendN | stk.sbaDirty) !== 0) priority(stk, stackHooks);
      };
      /** The fixers and the draws from the other mana; then, with a Treasure of ours, the ramp, the fixers and the draws again, each with the fewest that cast it. */
      const drawStep = (): void => {
        if (cutOn) reducerStep();
        drawPass();
        if (tokenMana === 0) return;
        treasureOn = true;
        castAccelerants();
        if (acts.length !== 0) windowOne();
        drawPass();
        treasureOn = false;
      };
      /** The draw spell or tutor at `at` of the hand is cast. */
      const castDraw = (at: number): void => {
        const by = byColours.has(game.hand[at]!) ? mostColours(game.hand[at]!)! : undefined, cast = game.hand.splice(at, 1)[0]!;
        plays++;
        pool -= spent(cast);
        if (by === undefined) paid(cast); else paidCost(cast.manaValue, by.cost);
        if (countCheck.on && by !== undefined) { const pips = ledgerSteps.at(-1)!.pips, colours = new Set(pips.filter((p) => p !== "any")); if (colours.size < by.n || pips.length !== by.cost.total) throw new Error(`legacy: ${cast.name} is cast at T${turn} for ${by.n} colours and paid with ${pips.join()}`); }
        if (anyExtra && fxOf(cast).extra !== undefined) payExtra(cast);
        putOnStack(stk, OBJ_SPELL, FX_NONE, cast);
        onCast(cast);
        if ((stk.pendN | stk.sbaDirty) !== 0) priority(stk, stackHooks);
        resolveTop(stk, cast);
        const q = castPerm(cast);
        if (q) { const bf = permanent(cast, turn, false); bf.perm = q; enter(bf); } else game.graveyard.push(cast);
        spentNow = by?.n ?? 0; spentTotal = by?.cost.total ?? 0;
        // The mana of a spell that is a ritual too (Jeska's Will with a commander of ours) is in the pool before its cards are played.
        if (lendOn && ritualAt(cast) !== undefined) { const adds = addsOfRitual(ritualAt(cast)!, turn); for (const colors of adds) temps.push({ key: `t${temps.length}.w`, mana: 1, colors }); pool += adds.length; boardStale(); }
        runSpell(cast);
        if ((stk.pendN | stk.sbaDirty) !== 0) priority(stk, stackHooks);
      };
      /** AN EXILE DRAW BEFORE THE LAND DROP (the owner's rule: play as a good player would): where the turn can pay for it without the land and still play one of its cards (`lendRoom`), for one of them may be the land to play. The accelerants the same mana casts go before it. */
      const exileFirst = (): void => {
        if (game.landsPlayed >= game.landsAllowed) return;
        const ok = (c: DeckSlot): boolean => { const f = fxOf(c); return f.draw !== undefined && f.held === undefined && f.after === undefined && (spellDefs.get(c) ?? []).some((d) => lendsOf(d) !== undefined) && enough(c) && (f.extra === undefined || extraReady(c, f.extra)) && canAfford(c.manaValue, c.cost); };
        const some = (): boolean => game.hand.some(ok) || acts.some((a) => a.spec.lends !== undefined && a.spec.window === 2 && canUse(a));
        // What an ability may discard is asked of a turn whose land is still to come (`tradeEarly`).
        dropWaits = true;
        if (!look(some)) { dropWaits = false; return; }
        pool += production();
        castAccelerants();
        for (let i = choices.chooseCheapest(ok); i >= 0 || some(); i = choices.chooseCheapest(ok)) { if (i >= 0) castDraw(i); else if (!useActs(2)) break; castAccelerants(); }
        dropWaits = false;
        pool -= production();
      };
      const drawPass = (): void => {
        // A FIXER THAT MAKES NO MANA OF ITS OWN (Prismatic Omen) is cast once the mana is there, cheapest first.
        for (;;) {
          let best = choices.chooseFixer(canAfford);
          if (best < 0 && treasureOn) best = withTreasure(() => choices.chooseFixer(canAfford), IS_FIXER);
          if (best < 0) break;
          const cast = game.hand.splice(best, 1)[0]!;
          plays++;
          pool -= spent(cast);
          paid(cast);
          if (anyExtra && fxOf(cast).extra !== undefined) payExtra(cast);
          putOnStack(stk, OBJ_SPELL, FX_NONE, cast);
          onCast(cast);
          if ((stk.pendN | stk.sbaDirty) !== 0) priority(stk, stackHooks);
          resolveTop(stk, cast);
          const bf = permanent(cast, turn, false);
          const castDef = deckDefs.of.get(cast)!;
          bf.stat = { turn, fixer: castDef.statics[0]! };
          if (castDef.perm) bf.perm = castDef.perm;
          enter(bf);
          if ((stk.pendN | stk.sbaDirty) !== 0) priority(stk, stackHooks);
        }

        // Rule 3b: DRAW, after the accelerants and before any creature (owner 2026-10-07: ramp, draw,
        // creatures). Cheapest first among the draw cards and tutors in hand;
        // whatever it finds, rule 3 gets another look at, so a drawn rock is still cast.
        for (;;) {
          let best = choices.chooseDrawOrTutor(canAfford);
          if (best < 0 && treasureOn) best = withTreasure(() => choices.chooseDrawOrTutor(canAfford), IS_DRAW);
          const boss = drawCmds.size === 0 ? undefined : drawCommander(best < 0 ? undefined : game.hand[best]!, NO_CARDS);
          if (boss !== undefined) { castAlone(boss); castAccelerants(); if (acts.length !== 0) windowOne(); continue; }
          if (best < 0) break;
          castDraw(best);
          castAccelerants();
          if (acts.length !== 0) windowOne();
        }
      };
      /** Did the last plain step end before its set was cast, for want of mana? The turn's steps are then made again (`settle`). */
      let planBroke = false;
      /** The plain step and the spells with an additional cost after it; the rituals of the hand as it opened. */
      const plainStep = (): DeckSlot[] => {
        planBroke = false;
        if (cast.size !== 0) cast.clear();
        if (castRituals.size !== 0) castRituals.clear();
        tookPlain = took;
        if (cutOn) reducerStep();
        const burstRituals = openPlain();
        plainProtect = plainKeeps; if (plainGoneSet.size !== 0) plainGoneSet.clear(); plainGone = plainGoneSet;
        freshPlain();
        // A SPELL THAT COSTS NOTHING is cast whatever else happens (it takes no mana and adds to the total nothing to weigh).
        let nFree = 0;
        for (let k = 0; k < plain.length; k++) if (slotAt(plain[k]!).cost!.total <= 0) nFree++;
        const freeFirst = nFree === 0 ? NO_PLACES : plain.filter((i) => slotAt(i).cost!.total <= 0);
        if (payOn) payAt = PAY_FREE;
        for (const i of freeFirst) {
          const c = slotAt(i);
          // The ones before it may have taken the life.
          if (lossOn && lifeWaits(c)) continue;
          cast.add(i);
          if (i >= handN) { cmdCast.add(c); leaveCommand(c); cmdNow?.push(c.name); }
          // A SPELL THAT COSTS NOTHING is cast (CR 601.2i) and resolves like any other (CR 405.5).
          putOnStack(stk, OBJ_SPELL, FX_NONE, c);
          onCast(c);
          if ((stk.pendN | stk.sbaDirty) !== 0) priority(stk, stackHooks);
          resolveTop(stk, c);
          { const q = permAt(c), counted = proxied.has(c); proxied.add(c); if (q && !counted) { const bf = permanent(c, turn, false); bf.perm = q; enter(bf); } }
          runSpell(c);
          if ((stk.pendN | stk.sbaDirty) !== 0) priority(stk, stackHooks);
        }
        const rest = nFree === 0 ? plain : plain.filter((i) => slotAt(i).cost!.total > 0);
        freshChoice();
        // THE TIE-BREAK OF THE CHOICE (E1b): under "perGame" a uniformly random rank for every candidate index (hand cards and commanders) from the policy stream; under "run", none (hand order).
        let rankOf = choices.plainRank(rest.length, ritualsIn.length, handN + cmdSlots.length);
        // Of equal sets the one with the cards of exile we may play no more after this turn.
        if (lent.size !== 0 && rankOf !== undefined) { const r = rankOf, n = handN + cmdSlots.length; rankOf = (i) => r(i) + ((lent.get(slotAt(i)) ?? Infinity) <= turn ? 0 : n); }
        const scaleMix = scaleOn && scaleLive > 0 && scaleMixNow();
        if (opts.scalingHelp !== undefined && scaleOn && scaleLive > 0) for (const i of plain) { const q = permAt(slotAt(i)); if (q != null && scaleRaise(q)) opts.scalingHelp({ trial: t, turn, card: slotAt(i).name, sources: scaleLiveNow().filter((x) => raises(x.def.rule, perms, q, factsFor, x.def.name)).map((x) => x.def.name), joint: jointOn, mix: scaleMix }); }
        const cutWas = cutMoved;
        let pick = pickPlain(rest, scaleMix, rankOf);
        if (tokenMana !== 0 && pick.spells.length < rest.length) pick = morePlain(rest, rankOf, pick, nFree !== 0);
        noJoint = mayFire(pick.rituals, pick.spells);
        if (pick.spells.length > 0) {
          const order = orderOf(pick);
          stampR = PR;
          // Read by the payments of the arm that holds instants (`pushStep`), and in both arms by the plan a payment as a trigger resolves is weighed against (`planNow`).
          stampHold = direct && !heldMode && !payOn ? null : heldBoard(boardAfter(order.filter((x) => !x.ritual).map((x) => x.i)), true);
          const runs = jointRuns(order);
          if (payOn) { payAt = PAY_PLAIN; payRuns = runs; payRun = -1; }
          let there = leftN, at = -1;
          leaving = seeLeave; boardBefore = null;
          for (let g of runs) {
            at++;
            // A REDUCER OF THE SET HAS ENTERED (or left), and what the rest costs is not what was chosen from: the set is chosen again. Not while a commander or a permanent that goes on giving is still to come: another set could leave it out for more mana value, and what mana is left over is asked for after the set. (Where one left and the rest costs more, the rest is asked again below.)
            if (cutOn && cutMoved !== cutWas && !runs.slice(at).some((r) => r.some((x) => x.i >= handN || isPayoff(slotAt(x.i))))) { planBroke = true; break; }
            // The Treasures that go here are no permanent the set lost.
            if (putOff > 0) { const gone = leftN !== there; giveNow(runs, at, gone); if (!gone) there = leftN; g = runs[at]!; }
            // A SPELL OF THE SET TOOK A PERMANENT OF OURS as it entered ("sacrifice a creature": Commander Greven il-Vec), and that can be one the rest is paid with, or one a source counts. So the rest is asked again on the board there is, the held answer too; then with what went tapped in time (`tapInTime`). Not paid even so, no more of the set is cast, and the turn chooses from what is left, that mana too where the held answer stays payable. (A held answer may need the mana now; or a source was to count the one that left with those cast later.)
            // CEILING: the choice does not see the sacrifice coming, so where the count of a source was to rise with the one given up, a set is begun that is not paid to its end, and a smaller one paid whole is not looked for.
            if (leftN !== there) {
              there = leftN;
              const R = reserveNow();
              const ask = (): readonly PaySource[] | null => { const steps: PayStep[] = ledgerSteps.slice(), hold = heldBoard(boardAfter(runSteps(runs.slice(at), steps)), true); return payCheck(steps, holdArg(hold, R)) ? hold : null; };
              let hold = ask();
              if (hold === null) {
                // All of them; and where the held answer needs one that is still there, as few as will do.
                // CEILING: of more than six sources that go or make less, only one or two are tried after all of them.
                const them = inTime();
                let back = tapInTime(them);
                hold = ask();
                for (let k = 1; hold === null && k < them.length && (k < 3 || them.length < 7); k++) for (const some of ofSize(them, k)) { back(); back = tapInTime(some); hold = ask(); if (hold !== null) break; }
                if (hold === null) { back(); back = tapInTime(them); if (!payCheck(ledgerSteps, holdArg(heldBoard(ledgerBoard(), true), R))) back(); }
              }
              boardBefore = null;
              if (hold === null) { planBroke = true; break; }
              stampR = R;
              if (stampHold !== null) stampHold = hold;
            }
            if (payOn) { payRun++; payIn = -1; }
            // A joint run is paid once, before any of its permanents enters, as `orderPays` asked it.
            if (g.length > 1) {
              const pips = runPips(g);
              if (commitOn && !shadowPay(ledgerBoard(), pips)) e2.commitRefused++;
              pushStep(ledgerBoard(), pips);
            }
            for (const x of g) {
            if (payOn) payIn++;
            const c = slotAt(x.i);
            if (x.ritual) {
              const rc = c.cost!;
              paidCost(rc.total, rc);
              const adds = addsOf.get(x.i)!;
              // CEILING: a ritual's mana is born BEFORE its cast triggers' mana (`temps` order, which the mana keys `t<n>` and `c<n>` and the payment memos read), where the rules put the trigger above the spell, so it resolves first (CR 603.3) and its mana is born first. Swapping them needs the keys to be order-free.
              putOnStack(stk, OBJ_SPELL, FX_NONE, c);
              adds.forEach((colors, k) => temps.push({ key: `t${temps.length}.${x.i}.${k}`, mana: 1, colors }));
              onCast(c);
              if ((stk.pendN | stk.sbaDirty) !== 0) priority(stk, stackHooks);
              resolveTop(stk, c);
              if ((stk.pendN | stk.sbaDirty) !== 0) priority(stk, stackHooks);
              castRituals.add(x.i);
              continue;
            }
            cast.add(x.i);
            if (x.i >= handN) { cmdCast.add(c); leaveCommand(c); cmdNow?.push(c.name); }
            if (g.length === 1) paid(c);
            putOnStack(stk, OBJ_SPELL, FX_NONE, c);
            onCast(c);
            if ((stk.pendN | stk.sbaDirty) !== 0) priority(stk, stackHooks);
            resolveTop(stk, c);
            // A CARD THE PROXIES ALREADY COUNTED IS ON THE BOARD ONCE (`boardCount` counts entries). Marked before it enters: a commander can leave as it does (Commander Greven il-Vec, alone), and `leave` takes the mark off, so it enters again when it is cast again.
            { const q = permAt(c), counted = proxied.has(c); proxied.add(c); if (q && !counted) { const bf = permanent(c, turn, false); bf.perm = q; enter(bf); } }
            runSpell(c);
            if ((stk.pendN | stk.sbaDirty) !== 0) priority(stk, stackHooks);
            }
          }
        }
        leaving = movesKeys; boardBefore = null; putOff = 0;
        stampR = null;
        stampHold = null;
        if (payOn) payAt = PAY_COSTED;
        // THE LANDFALL TRIGGERS RESOLVED THIS TURN ARE THE LEDGER'S COUNT (`boardCheck`, tests): one for each land that entered after a landfall permanent, which is what `enteredSince` counts and prices.
        if (boardCheck.on) {
          boardCheck.checked++;
          let want = 0;
          for (const f of landfalls) want += enteredSince(f.at);
          if (lfResolved - lfAtOpen !== want + (lfGoneTurn === turn ? lfGoneN : 0)) throw new Error(`legacy: ${lfResolved - lfAtOpen} landfall triggers resolved at T${turn} and the ledger counts ${want} lands entered after a landfall permanent`);
        }
        plays += cast.size + castRituals.size;
        // A COMMANDER CAST IS A PLAY BUT NOT A PLAIN SPELL OF THE HAND: `plainCount` (the plain-spells-per-game row, `plainCast`) counts hand cards only.
        let fromHand = 0;
        for (const i of cast) if (i < handN) fromHand++;
        // A SPELL THAT RESOLVES LEAVES (CR 608.2n): a cast hand card that is no permanent (a ritual, an instant, a sorcery) goes to the graveyard, or into exile with rebound (`binds`); a permanent entered above.
        // CEILING: the graveyard move is made in one batch after the step's last cast, where the rules make it the final part of each spell's own resolution (CR 608.2n); no card that takes one of the graveyard is cast in the step (`least`), so only a trigger set off in it can miss a spell of the same step there (Glissa's kind; `ExecEnv.back`).
        if (cast.size > 0 || castRituals.size > 0) { for (let i = 0; i < handN; i++) if ((cast.has(i) || castRituals.has(i)) && !permAt(game.hand[i]!)) { if (boundNow.has(game.hand[i]!)) binds(game.hand[i]!); else game.graveyard.push(game.hand[i]!); } game.hand = game.hand.filter((_, i) => i >= handN || (!cast.has(i) && !castRituals.has(i))); plainCount += fromHand; }
        // E5b T2: the cards a clause discarded in the step leave the hand now (they went to the graveyard as they were discarded), the cards it drew stay.
        // E5b-F4: what a spell of the step put off (`plainLater`) is made now, the step's casts and discards out of the hand. Only a clause fills it, and `plainGone` is set as the plain step opens.
        if (plainGone !== null) { if (plainGone.size > 0) { game.hand = game.hand.filter((c) => !plainGoneSet.has(c)); plainGoneSet.clear(); } plainGone = null; plainProtect = null; if (plainLater.length !== 0) for (const f of plainLater.splice(0)) f(); }
        // THE OTHER SPELLS WITH AN ADDITIONAL COST, after the plain step and one at a time, the cheapest first: each is asked for its cost and its mana as the one before it left them. A plain spell of the turn's row.
        if (anyCostedOther) for (;;) {
          let best = choices.chooseCheapest(okCosted);
          if (best < 0 && tokenMana !== 0) best = withTreasure(() => choices.chooseCheapest(okCosted), IS_COSTED);
          if (best < 0) break;
          const c = game.hand.splice(best, 1)[0]!;
          plays++; plainCount++;
          pool -= spent(c);
          paid(c);
          payExtra(c);
          putOnStack(stk, OBJ_SPELL, FX_NONE, c);
          onCast(c);
          if ((stk.pendN | stk.sbaDirty) !== 0) priority(stk, stackHooks);
          resolveTop(stk, c);
          const q = castPerm(c);
          if (q) { const bf = permanent(c, turn, false); bf.perm = q; enter(bf); } else game.graveyard.push(c);
          runSpell(c);
          if ((stk.pendN | stk.sbaDirty) !== 0) priority(stk, stackHooks);
        }
        return burstRituals;
      };
      /** SPEED (#1993): WOULD A PASS OF `settle` PLAY NOTHING? Yes when every card a step of it could cast costs more than the most one payment can be now (`roomNow`): whatever set or order is tried, its first payment is one of those. Not said where something but a spell could be played or bring mana first: a land to play, a ritual in hand, an ability on the board. A trigger that asks for a payment is set off by a play, so a pass with none asks for none. `memoCheck` makes the pass all the same and throws if it played. */
      const nothingLeft = (): boolean => {
        if (!counts || acts.length !== 0) return false;
        // The price `canAfford` asks (`costOf`): a card with no mana cost (Evermind) is priced at its mana value, and what costs nothing needs no room.
        const most = Math.max(0, roomNow()) + tokenMana, land = game.landsPlayed < game.landsAllowed, couldPay = (c: DeckSlot): boolean => costOf(c.manaValue, c.cost).total <= most;
        for (const c of game.hand) {
          const f = fxOf(c);
          if (c.isLand && land) return false;
          if (onlyLand(c)) continue;
          if (f.ritual !== undefined) return false;
          if (f.held === undefined && f.after === undefined && couldPay(c)) return false;
        }
        for (const e of liveCommanders()) if (fxRaw(e).after === undefined && couldPay(e)) return false;
        return true;
      };
      /** What such a pass leaves behind: the plain step's lists and the reserve it reads, and the ranks it draws from the policy stream before it finds nothing to cast. */
      const idlePass = (): void => {
        if (cast.size !== 0) cast.clear();
        if (castRituals.size !== 0) castRituals.clear();
        tookPlain = took;
        openPlain();
        PR = reserveNow();
        choices.plainRank(plain.length, 0, handN + cmdSlots.length);
      };
      /** EVERYTHING THE TURN CAN STILL CAST, after an ability or a wheel has drawn cards: the main phase's own steps again, in their order, from the mana that is left (`canAfford`: the hold-up is kept), until a pass plays nothing. A land drawn is played if the turn still allows one (`castAccelerants`).
       *  It ends: a pass that is not the last played something, and every play spends a card of the hand, which the graveyard gives back once a turn at most (`backAt`), an activation (`ACT_BOUND`) or a unit of mana. `SETTLE_BOUND` says so in code. */
      const settle = (): void => {
        for (let pass = 0, was = -1; was !== plays; pass++) {
          if (pass > SETTLE_BOUND) throw new Error(`legacy: the steps of T${turn} are made again more than ${SETTLE_BOUND} times`);
          was = plays;
          const idle = nothingLeft();
          if (idle && !opts.memoCheck) { idlePass(); return; }
          // The pass would leave the plan of the turn after its last spell (`planNow`), which is where it stands already.
          if (idle && payOn && payAt !== PAY_AFTER) throw new Error(`legacy: the last pass of T${turn} is left out with spells of the turn still planned`);
          if (payOn) payAt = PAY_EARLY;
          castAccelerants();
          if (acts.length !== 0) windowOne();
          drawStep();
          plainStep();
          if (payOn) payAt = PAY_AFTER;
          if (acts.length !== 0) useActs(0, plays !== was);
          if (idle && plays !== was) throw new Error(`legacy: the steps of T${turn} play ${plays - was} more where the count says nothing is left to play`);
        }
      };
      /** A CARD WE CAN USE NOW THAT THE TURN'S STEPS LEFT (owner's rule: play as a good player would): a land with a land play left, or a card castable with the mana that is left, a held answer's kept. Asked only where something was played since the steps last looked at the hand, for no card comes to it otherwise once they begin; in the main phase that is since before the draw step, for a fixer that a draw spell brings is cast by the first step alone. The turn's steps are then made again (`settle`), which play it.
       *  Any land will do: each look at the hand plays one while the turn allows it, so one that is left came after. A ritual alone is none, and a card that waits for its number, its cost or its place in the turn is asked for as every step asks.
       *  An older card is asked too. The choice refuses a set where a spell paid by itself taps what the next one needs (greedy arm, and the held one with no answer reserved: `jointOn` off), and then the smaller set can leave the mana for it; or mana came since (an ability, a land put onto the battlefield). So no Clue and no cycling takes what a spell of the hand wants. The commanders with it. Not one with a cost beside its mana, unless it came after the plain step looked (`tookPlain`; the hand grows at its end): what it would give up may be what that step has just cast. */
      const lateCard = (): boolean => {
        const hand = game.hand;
        if (game.landsPlayed < game.landsAllowed) for (let k = 0; k < hand.length; k++) if (hand[k]!.isLand) return true;
        // SPEED (#1993): off the records alone first, the cheapest card of the deck, then of the hand: with none that the mana there is could pay for by the count, no card is asked, and the count itself is made only where `lateMost` does not say it.
        const upTo = lateMost();
        if (upTo < deckLow) return false;
        const boss = bossLow <= upTo && liveCommanders().length !== 0;
        let low = boss ? bossLow : NEVER;
        for (let k = 0; k < hand.length; k++) { const n = readOf(hand[k]!).late; if (n < low) low = n; }
        if (low === NEVER || low > upTo) return false;
        const most = counts ? Math.max(0, roomNow()) + tokenMana : NEVER - 1;
        if (low > most) return false;
        const afterPlain = hand.length - (took - tookPlain);
        // A question: where the answer is no, nothing was decided (`underTurn`).
        const under = underTurn, seen = heldSeen;
        for (let k = hand.length - 1; k >= 0; k--) {
          const c = hand[k]!;
          // The count first (`nothingLeft`): most of what is left costs more than the mana there is.
          if (readOf(c).late > most || !treasureCard(c) || !canAfford(c.manaValue, c.cost)) continue;
          const x = fxOf(c).extra;
          if (x === undefined || (k >= afterPlain && (x === null || staysPayable(c, x)))) return true;
        }
        if (boss) for (const e of liveCommanders()) if (e.cost !== null && e.cost.total <= most && treasureCard(e) && fxOf(e).extra === undefined && canAfford(e.manaValue, e.cost)) return true;
        underTurn = under; heldSeen = seen;
        return false;
      };
      /** `countCheck`: the cards a step could cast now, the commanders with them, that `payableExactly` (which shares nothing with the engine's payment code) says the mana left pays for, a held answer's kept. Not one with a cost beside its mana. */
      const stillCastable = (): string[] => {
        const now = exactMana(0);
        return now === undefined ? [] : [...game.hand.filter((c) => !isExtra(c)), ...liveCommanders()].filter((c) => treasureCard(c) && fxOf(c).extra === undefined && payableExactly(now.from, [infoOf(costOf(c.manaValue, c.cost)).pips], now.holds) === true).map((c) => c.name);
      };
      /** ...: as the main phase ends there is none, and no land in the hand with a land play left. */
      const noneLate = (): void => {
        if (game.landsPlayed < game.landsAllowed) for (const c of game.hand) if (c.isLand) throw new Error(`legacy: ${c.name} is left in hand at T${turn} with a land play left`);
        const left = stillCastable();
        if (left.length > 0) throw new Error(`legacy: ${left.join(" and ")} left at T${turn} with the mana to cast it`);
      };
      const isWheel = (a: Act): boolean => a.spec.def.wheel === true;
      const okLoot = (c: DeckSlot): boolean => fxOf(c).after === "loot" && okAfter(c), okWheel = (c: DeckSlot): boolean => fxOf(c).after === "wheel" && okAfter(c), loots = (): number => choices.chooseCheapest(okLoot);
      /** WHEELS COME AFTER THE TURN'S OTHER PLAYS, one at a time: the draws of as many cards as the hand holds first, then the X spells (`xFor`), then the wheels of the hand, the cheapest first, then those of our permanents, which are there next turn too. Before each the turn casts what it can (`settle`), so no wheel throws away a card we could cast, and once more after the last. `before`: the turn's plays as its plain step opened; `beforeDraw`: as its draw step did, whose cards the plain step may not cast (`lateCard`), and a wheel would throw away.
       *  It ends: each use spends a card of the hand, or an activation, which `ACT_BOUND` counts. */
      const castAfter = (before: number, beforeDraw = before): void => {
        let any = false;
        for (let k = 0; k < game.hand.length && !any; k++) { const after = readOf(game.hand[k]!).fx.after; any = after !== undefined && after !== "made"; }
        for (let k = 0; k < acts.length && !any; k++) any = isWheel(acts[k]!);
        if (!any && !(anyXCommander && liveCommanders().some((e) => fxRaw(e).after === "x"))) return;
        // Nothing was played since the plain step looked at the hand: it would find the same.
        if (plays !== before || (plays !== beforeDraw && lateCard())) settle();
        for (;;) {
          const was = countCheck.on ? game.hand.filter((c) => !outside(c)) : [], at = drawsNow;
          let drawing = loots();
          if (drawing < 0 && tokenMana !== 0) drawing = withTreasure(loots, IS_LOOT);
          const filling = drawing >= 0 ? -1 : choices.chooseCheapest((c) => fxOf(c).after === "x" && okAfter(c));
          // X takes all the mana there is, so it comes after every other card; a wheel throws the hand away, so it comes after X.
          // Of a commander and a card of the hand the cheaper, the commander at a tie: the rest of the cost is what X does not get.
          const inHand = filling < 0 ? undefined : game.hand[filling]!, boss = drawing >= 0 ? undefined : xCommander(), big = boss !== undefined && (inHand === undefined || boss.manaValue - offNow(boss) <= inHand.manaValue - offNow(inHand)) ? boss : inHand;
          if (big !== undefined) { castX(big, big === boss ? xOf : xKept.get(big)); settle(); continue; }
          let i = drawing >= 0 ? drawing : choices.chooseCheapest(okWheel);
          if (i < 0 && tokenMana !== 0) i = wheelTreasure();
          if (i < 0) {
            wheeling = true;
            // Its mana first: the answer is mostly no, and costs less than the look at the hand.
            const a = acts.find((x) => isWheel(x) && (x.spec.cost === null || canAfford(x.spec.cost.total, x.spec.cost)) && canUse(x));
            wheeling = false;
            if (a === undefined) return;
            if (++actN > ACT_BOUND) throw new Error(`legacy: more than ${ACT_BOUND} activations at T${turn} (${a.bf.card!.name})`);
            if (countCheck.on) look(() => noneCastable(a.bf.card!, was));
            activate(a);
            if (countCheck.on) noteWheel(a.bf.card!.name, was.map((c) => c.name), drawsNow - at);
            settle();
            continue;
          }
          const c = game.hand[i]!, wheel = fxOf(c).after === "wheel";
          // The last card asked need not be the one chosen.
          if (countCheck.on && !look(() => okAfter(c))) throw new Error(`legacy: ${c.name} is chosen at T${turn} and refused`);
          if (countCheck.on && wheel) look(() => noneCastable(c, was));
          game.hand.splice(i, 1);
          plays++; plainCount++;
          pool -= spent(c);
          paid(c);
          if (anyExtra && fxOf(c).extra !== undefined) payExtra(c);
          putOnStack(stk, OBJ_SPELL, FX_NONE, c);
          onCast(c);
          if ((stk.pendN | stk.sbaDirty) !== 0) priority(stk, stackHooks);
          resolveTop(stk, c);
          const q = castPerm(c);
          if (q) { const bf = permanent(c, turn, false); bf.perm = q; enter(bf); } else game.graveyard.push(c);
          runSpell(c);
          if ((stk.pendN | stk.sbaDirty) !== 0) priority(stk, stackHooks);
          if (wheel && countCheck.on) noteWheel(c.name, was.filter((x) => x !== c).map((x) => x.name), drawsNow - at);
          settle();
        }
      };
      /** A CLUE, A FOOD OR A BLOOD TO CRACK NOW (owner ruling 2026-12-26: Clues, and "a good player, payoffs first"), or undefined. All of it is mana the turn's spells left, the held answer kept (`canAfford`).
       *  A CLUE always, while the library holds a card. A TREASURE HELPS PAY, as few as do, only with a payoff of ours in play for the draw or for the sacrifice, or with nothing we could cast this turn or next in the hand or the command zone (`handBad`), and never at the end step.
       *  A FOOD only for such a payoff, of the sacrifice or of the life, and not where something of ours counts it; a BLOOD only with a card to spare: no spell in the hand, and a land beside the one the next turn plays. Neither with a Treasure.
       *  Of several the one that gives the most cards, then the most of the rest; a Clue before a Blood before a Food among equals. A payoff that asks for mana is one only where that mana is there beside the token's own.
       *  CEILING: a payoff the engine does not run is none ("each opponent loses 1 life"), so a Food beside one is kept. */
      const crackNow = (): Crack | undefined => {
        let best: Crack | undefined, treasure: Crack | undefined;
        // SPEED (#1993): what a crack sets off is read only to choose: between two kinds that can be cracked, for a Food, or for the Treasures it would take. `tokenCheck` reads it always.
        let open = 0;
        for (const [kind, { cost }] of cracks) if (game.tokens.some((x) => x.kind === kind) && !tooDear(cost) && canAfford(cost.total, cost)) open++;
        for (const [kind, { cost, discard }] of cracks) {
          const r = game.tokens.find((x) => x.kind === kind), draws = kind !== "food";
          if (r === undefined || (draws && game.library.length === 0) || tooDear(cost)) continue;
          const now = canAfford(cost.total, cost), more = !now && kind === "clue" && tokenMana !== 0 && !stubOn;
          if (!now && !more) continue;
          if (discard && (!handEmpty() || game.hand.reduce((n, c) => n + (outside(c) ? 0 : 1), 0) < 2)) continue;
          const at: Crack = { r, treasures: 0, cards: draws ? 1 : 0, rest: 0 };
          if (now && draws && open === 1 && !tokenCheck.on) return at;
          const s = tokenSlots.get(kind)!, e = draws ? EV_DRAW : EV_GAIN_LIFE;
          // What the draw or the life sets off: it is the next of the turn. Which card is drawn is not known, so one that asks is none.
          if (draws) drawsNow++; else gainsNow++;
          const own = !disp.heard(e) ? NO_SUBS : disp.wouldHear(e, s).filter((x) => (!draws || x.def.filter === undefined) && (x.def.asks === undefined || answers(x, e, true)));
          if (draws) drawsNow--; else gainsNow--;
          for (const { def } of [...setOff(r, [], []), ...own]) {
            if (!helpsUs(def)) continue;
            if (def.pay !== undefined) { const p = payCosts.get(def); if (p == null || stubOn || !now || !canAfford(cost.total + p.total, { total: cost.total + p.total, pips: [...cost.pips, ...p.pips] })) continue; }
            const w = payoffOf(def);
            if (w > 0) at.cards += w; else at.rest++;
          }
          const pays = at.cards > (draws ? 1 : 0) || at.rest > 0;
          if (kind === "food" && (!pays || readLess(r))) continue;
          if (more) {
            if (!pays && !handBad(null, liveCommanders())) continue;
            for (let k = 1; k <= Math.min(tokenMana, infoOf(cost).pips.length) && at.treasures === 0; k++) { offer(k); if (canAfford(cost.total, cost)) at.treasures = k; }
            offer(0);
            if (at.treasures > 0) treasure = at;
            continue;
          }
          if (best === undefined || at.cards > best.cards || (at.cards === best.cards && at.rest > best.rest)) best = at;
        }
        return best ?? treasure;
      };
      /** IT IS CRACKED: its costs are paid first (CR 602.2b), the token gone among them, so what that sets off resolves before the ability does (CR 603.3), as for any ability (`activate`). */
      const useToken = (at: Crack): void => {
        const { r } = at, { cost, def, discard } = cracks.get(r.kind)!, c = tokenSlots.get(r.kind)!;
        if (++actN > ACT_BOUND) throw new Error(`legacy: more than ${ACT_BOUND} activations at T${turn} (${c.name})`);
        if (tokenCheck.on) look(() => checkCrack(at, cost, c.name));
        plays++;
        if (at.treasures > 0) { offer(at.treasures); crack(infoOf(cost).pips); }
        pool -= cost.total;
        paidCost(cost.total, cost);
        if (discard) execEnv.discard();
        giveToken(r);
        putOnStack(stk, OBJ_ABILITY, FX_NONE, c);
        if ((stk.pendN | stk.sbaDirty) !== 0) priority(stk, stackHooks);
        resolveTop(stk, c);
        runDef(def, c);
        if ((stk.pendN | stk.sbaDirty) !== 0) priority(stk, stackHooks);
      };
      /** THE CARD TO CYCLE NOW, or undefined, from the mana that is left, the held answer kept (`canAfford`). The turn's land is played by then where the hand had one (`dropLand`, `lateDrop`), so what is asked of the hand is what the turns to come need.
       *  A LAND when we flood (owner ruling 2026-12-22): beside it as many stay as `landsKept` says, and none goes that a card waits for (`neededNext`). A SPELL when it could be cast neither this turn nor once the lands of the hand are played, one a turn (`castSoon`).
       *  ONE THAT FINDS A LAND only while the library holds one for it: a spell of no use when the hand has no land, and that before the turn's spells where the land drop would be missed with fewer than `LANDS_FIRST` out (`early`; no other card is asked then), even with mana an answer stands on, as ramp comes before it (owner, H2); with more out the spells and the answer come first and the open drop is used after; a land (Ash Barrens) when a card asks for a colour that neither the battlefield nor the lands of the hand give and the library does. They go before the others.
       *  A HELD ANSWER is cycled only so, and only while the turn's land drop is not made (owner ruling 2026-12-26: play as a good player would).
       *  Of several the cheapest; of equals a land before a spell, then the dearer spell, and of lands the one that gives least of the colours our cards still ask for, as the land drop judges it (`pickLand`). No Treasure pays for it, as for no ability of a card (not ruled). */
      const cycleNow = (early = false): DeckSlot | undefined => {
        const least = cycleLeast(early);
        let c: DeckSlot | undefined;
        if (least !== NEVER && least <= lateMost() && game.library.length !== 0) { keepStood = true; c = cyclePick(early); keepStood = false; stood = null; }
        if (cycleCheck.on || opts.memoCheck) { const all = cycleAll(early); if (all !== c) throw new Error(`legacy: ${c?.name ?? "no card"} is chosen to cycle at T${turn}, and ${all?.name ?? "none"} when every card is asked`); }
        return c;
      };
      /** SPEED (#1993): the least mana that cycles a card of the hand the rule could let go, its mana and its use aside; `NEVER`: there is none, which is most looks. */
      const cycleLeast = (early: boolean): number => {
        const hand = game.hand;
        let least: number = NEVER, any = false;
        for (let k = 0; k < hand.length && !any; k++) any = readOf(hand[k]!).cycler !== undefined;
        if (!any) return NEVER;
        const nLands = handLands();
        for (let k = 0; k < hand.length; k++) { const c = hand[k]!, x = readOf(c).cycler; if (x !== undefined && mayCycle(c, x, early, nLands)) { const n = infoOf(costNow(x)).pips.length; if (n < least) least = n; } }
        return least;
      };
      /** What it costs now. */
      const costNow = (x: Cycler): Cost => (x.hand?.less === undefined ? x.cost : x.hand.costs[Math.min(boardNow(x.hand.less), x.hand.costs.length - 1)]!);
      /** WOULD ANOTHER USE THAN CYCLING DO ALL IT SAYS: a card for it to bring back, in the graveyard or for the mill to find; a land to find; and the library not milled empty, for the next draw would lose the game (CR 704.5b). */
      const useful = (c: DeckSlot, { def, hand }: Cycler): boolean => {
        if (hand === undefined) return true;
        const back = yardOf(def), mills = def.steps.reduce((n, s) => n + (s.op === "mill" ? (s.amount as { fixed: number }).fixed : 0), 0);
        if (mills > 0 && game.library.length <= mills) return false;
        if (def.steps.some((s) => s.op === "search")) return landsLeft(def) > 0;
        return back === null || yardFor(back.step, c).length > 0 || (back.fills && game.library.some((y) => back.step.back!.of === undefined || back.step.back!.of.some((f) => fitsAsCard(f, y))));
      };
      /** Is it no card of the turns to come: a commander that waits in the hand, or a card of exile we may play no more after this turn? */
      const passing = (c: DeckSlot): boolean => isExtra(c) || (lent.size !== 0 && (lent.get(c) ?? Infinity) <= game.turn);
      const handLands = (): number => { let n = 0; for (const c of game.hand) if (c.isLand && !passing(c)) n++; return n; };
      /** HOW MANY OTHER LANDS STAY IN THE HAND. Cycling draws a card that may be a land; of a use that brings none (Takenuma, Sokenzan) as many stay as make six with those out, and one for each turn to the sixth, so no land drop of those turns is missed for it. */
      const keptFor = (x: Cycler): number => (x.hand === undefined || x.def.steps.some((s) => s.op === "draw" || s.look !== undefined) ? landsKept(lands.length) : Math.max(0, 6 - Math.min(turn, lands.length)));
      /** What the rule asks before the mana: is the hand flooded, or without a land? A card of exile is not cycled (CR 702.29a: from the hand). */
      const mayCycle = (c: DeckSlot, x: Cycler, early: boolean, nLands: number): boolean => !(lent.size !== 0 && lent.has(c)) && (x.finds ? c.isLand || (nLands === 0 && (fxOf(c).held === undefined || dropOpen())) : !early && (!c.isLand || nLands > keptFor(x)));
      /** The next turn with every land of the hand played by then. */
      const allPlayed = (): NextTurn => { const hand = game.hand.filter((y) => !passing(y)); return { boards: [nextSources(hand.filter((y) => y.isLand))], drops: NO_SLOTS, rits: ritsOf(hand) }; };
      /** SPEED (#1993): THE CHOICE, asked in the order it is made, so that no card is asked whose answer could not change it: those that find a land, then the others; of each the cheapest first, of one cost the lands and then the dearest spell. What a card is asked tells the turn nothing (`look`), so the order is free. */
      const cyclePick = (early: boolean): DeckSlot | undefined => {
        const hand = game.hand, nLands = handLands(), most = counts ? Math.max(0, roomNow()) : NEVER;
        let next: NextTurn | undefined;
        const pays = (cost: Cost): boolean => infoOf(cost).pips.length <= most && !tooDear(cost) && (canAfford(cost.total, cost) || (early && unkept(cost)));
        const goes = (c: DeckSlot, x: Cycler): boolean => pays(costNow(x)) && useful(c, x) && (c.isLand ? (x.finds ? givesColour(x.def) : !neededNext(c)) : !castSoon(c, (next ??= allPlayed())) && (!x.finds || landsLeft(x.def) > 0));
        /** Is `a` asked before `b`? */
        const before = (a: DeckSlot, b: DeckSlot): boolean => {
          const x = readOf(a).cycler!, y = readOf(b).cycler!, p = costNow(x).total, q = costNow(y).total;
          // A card that is sure goes before another use of the same cost.
          return x.finds !== y.finds ? x.finds : p !== q ? p < q : (x.hand === undefined) !== (y.hand === undefined) ? x.hand === undefined : a.isLand !== b.isLand ? a.isLand : !a.isLand && a.manaValue > b.manaValue;
        };
        const no: DeckSlot[] = [];
        for (;;) {
          let c: DeckSlot | undefined;
          for (let k = 0; k < hand.length; k++) { const y = hand[k]!, x = readOf(y).cycler; if (x !== undefined && mayCycle(y, x, early, nLands) && !no.includes(y) && (c === undefined || before(y, c))) c = y; }
          if (c === undefined) return undefined;
          const x = readOf(c).cycler!;
          no.push(c);
          if (!goes(c, x)) continue;
          if (!c.isLand) return c;
          // The land with the most to give is set aside, until one is left (the first of an exact tie).
          const first = c, of = hand.filter((y) => { const z = readOf(y).cycler; return y === first || (z !== undefined && y.isLand && z.finds === x.finds && (z.hand === undefined) === (x.hand === undefined) && costNow(z).total === costNow(x).total && !no.includes(y) && mayCycle(y, z, early, nLands) && goes(y, z)); });
          while (of.length > 1) of.splice(pickLand(of.map((y) => ({ colors: policyEnv.nowColors(manaOf(y)) })), lands.reduce((bits, l) => bits | policyEnv.nowColors(l), 0), policyEnv.needPips()), 1);
          return of[0];
        }
      };
      /** TESTS (`cycleCheck`, `memoCheck`): the same choice with every card asked, in the order of the rule. */
      const cycleAll = (early: boolean): DeckSlot | undefined => {
        if (game.library.length === 0) return undefined;
        let nLands = 0, any = false;
        for (const c of game.hand) { if (c.isLand && !passing(c)) nLands++; any ||= cyclers.has(c) && !lent.has(c); }
        if (!any) return undefined;
        let next: NextTurn | undefined;
        const useless = (c: DeckSlot): boolean => {
          if (next === undefined) next = allPlayed();
          return !castSoon(c, next);
        };
        let can = game.hand.filter((c) => {
          const x = cyclers.get(c);
          if (x === undefined || lent.has(c) || (early && !x.finds) || (x.finds ? !c.isLand && (nLands > 0 || (fxOf(c).held !== undefined && !dropOpen())) : c.isLand && nLands <= keptFor(x)) || tooDear(costNow(x)) || !useful(c, x)) return false;
          if (!canAfford(costNow(x).total, costNow(x)) && !(early && unkept(costNow(x)))) return false;
          return x.finds ? landsLeft(x.def) > 0 && (c.isLand ? givesColour(x.def) : useless(c)) : c.isLand ? !neededNext(c) : useless(c);
        });
        if (can.some((c) => cyclers.get(c)!.finds)) can = can.filter((c) => cyclers.get(c)!.finds);
        if (can.length === 0) return undefined;
        const totalOf = (c: DeckSlot): number => costNow(cyclers.get(c)!).total, least = Math.min(...can.map(totalOf)), equal = can.filter((c) => totalOf(c) === least), sure = equal.filter((c) => cyclers.get(c)!.hand === undefined), cheap = sure.length > 0 ? sure : equal, of = cheap.filter((c) => c.isLand);
        if (of.length === 0) return cheap.reduce((a, b) => (b.manaValue > a.manaValue ? b : a));
        // The land with the most to give is set aside, until one is left (the first of an exact tie).
        while (of.length > 1) of.splice(pickLand(of.map((c) => ({ colors: policyEnv.nowColors(manaOf(c)) })), lands.reduce((bits, l) => bits | policyEnv.nowColors(l), 0), policyEnv.needPips()), 1);
        return of[0];
      };
      /** Does the mana that is left, without a Treasure, pay for it when no answer keeps any? */
      const unkept = (c: Cost): boolean => heldMode && payCheck([...ledgerSteps, { board: ledgerBoard(), pips: infoOf(c).pips }], NO_HOLD);
      /** Would this land of the hand, played next turn, cast a card of the hand or a commander that no other land of the hand does, nor the lands out alone? */
      const neededNext = (c: DeckSlot): boolean => {
        const gives = policyEnv.nowColors(manaOf(c)), hand = game.hand;
        // SPEED (#1993): another land of the hand with its colours does all that it does, but for the spell on its own front.
        let need = true, spell = false;
        for (let k = 0; k < hand.length && need; k++) { const y = hand[k]!; if (y === c || passing(y)) continue; if (!onlyLand(y)) spell = true; else if ((gives & ~policyEnv.nowColors(manaOf(y))) === 0) need = false; }
        need &&= (spell || liveCommanders().length !== 0) && neededWith(c);
        if ((cycleCheck.on || opts.memoCheck) && neededWith(c) !== need) throw new Error(`legacy: ${c.name} is ${need ? "" : "not "}needed for the turn after T${turn}, and asked with every land of the hand it is ${need ? "not" : ""}`);
        return need;
      };
      const neededWith = (c: DeckSlot): boolean => {
        const rest = game.hand.filter((y) => y !== c && !passing(y)), stands = nextStands(), rits = ritsOf(rest), wth: NextTurn = { boards: [nextSources([c], stands)], drops: NO_SLOTS, rits };
        let out: NextTurn | undefined;
        const asks = (y: DeckSlot): boolean => castSoon(y, wth) && !castSoon(y, (out ??= nextTurn(rest)));
        return rest.some(asks) || liveCommanders().some(asks);
      };
      const dropOpen = (): boolean => game.landsPlayed < game.landsAllowed;
      /** Would a land that this cycling finds give a colour our cards ask for, and no land we have, itself among them, gives it? */
      const givesColour = (d: ClauseDef): boolean => {
        const need = missingColours();
        if (need.length === 0) return false;
        const { names } = searchPools.get(d.steps[0]!)!;
        return game.library.some((x) => x.isLand && names.has(x.name) && need.some((p) => (p & policyEnv.nowColors(manaOf(x))) !== 0));
      };
      /** IT IS CYCLED (CR 702.29a): the mana is paid and the card discarded, both costs (CR 602.2b), so what the discard sets off resolves before the draw does (CR 603.3), as for any ability (`activate`). */
      const useCycling = (c: DeckSlot, early = false): void => {
        const x = cyclers.get(c)!, { def, finds, hand: other } = x, cost = costNow(x), on = cycleCheck.on;
        if (++actN > ACT_BOUND) throw new Error(`legacy: more than ${ACT_BOUND} activations at T${turn} (${c.name})`);
        if (on) look(() => checkCycle(c, cost, early));
        plays++; if (!stubOn) cycledN++;
        pool -= cost.total;
        const steps = ledgerSteps.length, hand = game.hand.length, yard = game.graveyard.length;
        // The mana an answer stands on pays for the land where the drop would be missed (`unkept`).
        if (early && !canAfford(cost.total, cost)) stampR = NO_RESERVE;
        paidCost(cost.total, cost);
        stampR = null;
        discardCard(c, 8);
        if (on && (ledgerSteps.length !== steps + 1 || game.hand.length !== hand - 1 || game.hand.includes(c) || game.graveyard.length !== yard + 1 || game.graveyard[yard] !== c)) throw new Error(`legacy: ${c.name} is cycled at T${turn} and not paid for once, or not discarded once`);
        // The last held answer of the hand is cycled, not one we were short of mana for: the turn is no under-reserved one (`underReserved`).
        if (fxOf(c).held !== undefined && !game.hand.some((x) => heldInstants.has(x))) underTurn = false;
        putOnStack(stk, OBJ_ABILITY, FX_NONE, c);
        if ((stk.pendN | stk.sbaDirty) !== 0) priority(stk, stackHooks);
        resolveTop(stk, c);
        const left = game.library.length, held = game.hand.length;
        // The found land is judged on the colours as they are now (the card cycled may have been the one land that gave one).
        const missed = on && finds ? policyEnv.needPips().filter((p) => ![...lands, ...game.hand.filter((x) => x.isLand).map((x) => manaOf(x))].some((l) => (policyEnv.nowColors(l) & p) !== 0)) : [];
        const gives = (x: DeckSlot): number => new Set(missed.filter((p) => (policyEnv.nowColors(manaOf(x)) & p) !== 0)).size, open = !stubOn && dropOpen(), board = on ? landsBoard() : undefined, ready = (x: DeckSlot): boolean => !entersTappedBy(deckDefs.of.get(x)!, board!);
        const before = on && other !== undefined ? { lands: lands.length, tokens: game.tokens.reduce((n, r) => n + r.n, 0), yard: game.graveyard.length } : undefined;
        const better = on && finds ? game.library.filter((x) => searchPools.get(def.steps[0]!)!.pool.has(x)) : [];
        runDef(def, c);
        if (better.length > 0) {
          const got = game.hand.at(-1)!, n = gives(got), other = better.find((x) => gives(x) > n || (open && gives(x) === n && ready(x) && !ready(got)));
          if (other !== undefined) throw new Error(`legacy: ${c.name} is cycled at T${turn} and finds ${got.name}, which gives ${n} of the colours we miss${open ? ` and enters ${ready(got) ? "untapped" : "tapped"}` : ""}, where ${other.name} is better`);
        }
        if (before !== undefined) usedRight(c, def, held, left, before);
        else if (on && (game.library.length !== Math.max(0, left - 1) || game.hand.length !== held + Math.min(1, left) || (finds && !searchPools.get(def.steps[0]!)!.pool.has(game.hand.at(-1)!)))) throw new Error(`legacy: ${c.name} is cycled at T${turn} and does not ${finds ? "find one land" : "draw one card"}`);
        if ((stk.pendN | stk.sbaDirty) !== 0) priority(stk, stackHooks);
      };
      /** `cycleCheck`: the use of a card of the hand that is no cycling did what its clause says, and the card did not come back. */
      const usedRight = (c: DeckSlot, d: ClauseDef, held: number, left: number, was: { lands: number; tokens: number; yard: number }): void => {
        const back = yardOf(d), n = tell(d.steps), made = d.steps.reduce((k, s) => k + (s.op === "create" ? (s.amount as { fixed: number }).fixed : 0), 0), found = d.steps.some((s) => s.op === "search") ? 1 : 0;
        const look = d.steps.find((s) => s.look !== undefined)?.look?.n ?? 0, gone = Math.min(left, n.draws + found + look + d.steps.reduce((k, s) => k + (s.op === "mill" ? (s.amount as { fixed: number }).fixed : 0), 0));
        const got = back === null ? Math.min(left, n.draws + n.takes) : 1, now = { hand: game.hand.length - held, library: left - game.library.length, lands: lands.length - was.lands, tokens: game.tokens.reduce((k, r) => k + r.n, 0) - was.tokens };
        // Nothing for it to bring back: the three milled were none (`useful`).
        const none = back !== null && now.hand === 0 && yardFor(back.step, c).length === 0;
        if (ranOf.get(c)?.has(d.clause) === true || !game.graveyard.includes(c) || game.hand.includes(c) || (now.hand !== got && !none) || now.library !== gone || now.lands !== found || now.tokens !== made) throw new Error(`legacy: ${c.name} is used from the hand at T${turn} and does not do what it says: ${JSON.stringify({ now, got, gone, found, made })}`);
      };
      const cycleLate = (): boolean => { const c = cycleNow(); if (c === undefined) return false; useCycling(c); return true; };
      /** `cycleCheck`: a card is cycled with mana that is there and not kept (`payableExactly`, which shares nothing with the engine's payment code), the turn's land played, and no spell of the hand, no Clue and no spell of X tokens waiting that the mana would pay for. */
      const checkCycle = (c: DeckSlot, cost: Cost, early: boolean): void => {
        const { finds } = cyclers.get(c)!;
        const now = exactMana(0), ok = now === undefined ? undefined : payableExactly(now.from, [infoOf(cost).pips], early ? [] : now.holds), inHand = game.hand.filter((x) => x.isLand && !passing(x)).map((x) => x.name);
        if (ok !== undefined) { cycleCheck.paid++; if (!ok) throw new Error(`legacy: ${c.name} is cycled at T${turn} with mana that is not there or is kept: ${JSON.stringify(now)}`); }
        if (!stubOn && inHand.length > 0 && dropOpen()) throw new Error(`legacy: ${c.name} is cycled at T${turn} with a land drop open`);
        if (lent.has(c)) throw new Error(`legacy: ${c.name} is used from the hand at T${turn} and is a card of exile`);
        if (!c.isLand && fxOf(c).held !== undefined && (!finds || inHand.length > 0 || !dropOpen() || (now !== undefined && payableExactly(now.from, [infoOf(c.cost!).pips], []) === true))) throw new Error(`legacy: ${c.name} is an answer to hold and is cycled at T${turn}`);
        if (early && (!finds || lands.length > 3)) throw new Error(`legacy: ${c.name} is cycled before the spells of T${turn} with ${lands.length} lands out`);
        if (!c.isLand && finds && inHand.length > 0) throw new Error(`legacy: ${c.name} is cycled at T${turn} for a land with one in hand`);
        if (!early && cracksOn && crackNow() !== undefined) throw new Error(`legacy: ${c.name} is cycled at T${turn} with a Clue, a Food or a Blood to use first`);
        const w = stubOn || early ? undefined : game.hand.find((x) => !isExtra(x) && x.cost !== null && fxOf(x).held === undefined && fxOf(x).ritual === undefined && (fxOf(x).after === undefined || (fxOf(x).after === "made" && xFor(x) > 0)) && fxOf(x).extra === undefined && !(anyLeast && fxOf(x).least !== undefined && !enough(x)) && (fxOf(x).after === "made" || canAfford(x.manaValue, x.cost)));
        if (w !== undefined) throw new Error(`legacy: ${c.name} is cycled at T${turn} while ${w.name} can be cast`);
        cycleCheck.seen?.({ trial: t, turn, drop: dropOpen(), early, late: stubOn, card: c.name, lands: inHand, spells: game.hand.filter((x) => !x.isLand && !isExtra(x)).map((x) => x.name), board: lands.map((x) => x.name), library: game.library.length });
      };
      /** ... and as the main phase ends no land stays, beside those kept, that the mana left would cycle. */
      const noneToCycle = (): void => {
        const now = exactMana(0);
        if (now === undefined || game.library.length === 0) return;
        cycleCheck.left++;
        const inHand = game.hand.filter((c) => c.isLand && !passing(c)).length, most = now.from.reduce((n, x) => n + x.mana, 0) + lands.length + rocks.length + dorks.length;
        // One that finds a land, in a hand without one: a cost of twice the mana there is, and more, is surely out of reach.
        if (inHand === 0) for (const c of game.hand) { const x = lent.has(c) ? undefined : cyclers.get(c); if (x?.finds === true && (fxOf(c).held === undefined || dropOpen()) && c.manaValue > 2 * most + 2 && [...searchPools.get(x.def.steps[0]!)!.pool].some((l) => game.library.includes(l)) && payableExactly(now.from, [infoOf(x.cost).pips], now.holds) === true) throw new Error(`legacy: ${c.name} is left at T${turn} with the mana to find a land: ${JSON.stringify(now)}`); }
        if (inHand < (lands.length >= 6 ? 1 : lands.length >= 4 ? 2 : lands.length >= 2 ? 3 : 4)) return;
        for (const c of game.hand) { const x = c.isLand && !lent.has(c) ? cyclers.get(c) : undefined; if (x !== undefined && !x.finds && (x.hand === undefined || inHand + Math.min(turn, lands.length) > 6 || !["return", "create"].includes(x.def.steps.at(-1)!.op)) && useful(c, x) && payableExactly(now.from, [infoOf(costNow(x)).pips], now.holds) === true && !neededNext(c)) throw new Error(`legacy: ${c.name} is left at T${turn} with the mana to cycle it: ${JSON.stringify(now)}`); }
      };
      /** WHAT IS LEFT AFTER THE TURN'S SPELLS, its abilities and its wheels: first what they drew, a land or a spell the mana left pays for (`lateCard`; owner's rule: play as a good player would); then Clues and the like, one at a time, and after each everything the turn can cast again (`settle`), so a card drawn is cast before the next is cracked, and the minor effects that waited for them have the mana that is left; then the spells that make X tokens, with all that is left; and last the cards worth cycling (`cycleNow`), which swap a card where the others gain one. `before`: the turn's plays as its plain step opened.
       *  IT ENDS: each crack spends mana and a token, and is counted by `ACT_BOUND`; each spell is a card of the hand. A Clue made by the draw or the sacrifice of another is one more only for mana. */
      const spendLeft = (before: number, beforeDraw: number): void => {
        // `from`: the plays before the draw step, whose cards may bring one the plain step does not cast (a fixer) or take the last answer that kept its mana.
        for (let seen = before, from = beforeDraw;; from = seen) {
          if (plays !== from && lateCard()) { const at = plays, lands = game.landsPlayed; settle(); if (countCheck.on) { lateLooks.asked++; if (plays === at && game.landsPlayed === lands) lateLooks.idle++; } if (afterOn) castAfter(plays); seen = plays; continue; }
          if (!cracksOn && !anyMade && !cyclesOn) return;
          const at = cracksOn ? crackNow() : undefined, made = at !== undefined || !anyMade ? undefined : madeNow();
          const spare = at === undefined && made === undefined && cyclesOn ? look(() => cycleNow()) : undefined;
          if (at === undefined && made === undefined && spare === undefined) return;
          // Something was played since the turn's steps looked at the hand: what it lets us cast goes before a Clue or an X. (Cycling brings no look of its own: with no card cycled the turn is the one of a deck whose cards print no cycling.)
          if (spare === undefined && plays !== seen) { settle(); if (afterOn) castAfter(plays); seen = plays; continue; }
          if (at !== undefined) useToken(at);
          else if (made !== undefined) castX(made);
          else useCycling(spare!);
          settle();
          if (afterOn) castAfter(plays);
          seen = plays;
        }
      };
      /** The spell of X tokens to cast now, of the hand or a commander, the cheaper, the commander at a tie. */
      const madeNow = (): DeckSlot | undefined => {
        const i = choices.chooseCheapest((c) => fxOf(c).after === "made" && okAfter(c)), c = i < 0 ? undefined : game.hand[i]!, boss = xCommander("made");
        return boss !== undefined && (c === undefined || boss.manaValue - offNow(boss) <= c.manaValue - offNow(c)) ? boss : c;
      };
      /** `tokenCheck`: as a token is cracked, no card of ours waits that the mana left would cast, and the payment can be made, the held answer kept, by `payableExactly`, which shares nothing with the engine's payment code. (That one Treasure less would not do is `checkFewest`'s.) */
      const checkCrack = (at: Crack, cost: Cost, name: string): void => {
        tokenCheck.cracks++; if (stubOn) tokenCheck.late++;
        const now = exactMana(at.treasures), pips = infoOf(cost).pips, ok = now === undefined ? undefined : payableExactly(now.from, [pips], now.holds);
        if (ok !== undefined) { tokenCheck.paid++; if (!ok) throw new Error(`legacy: ${name} is cracked at T${turn} with mana that is not there or is kept: ${JSON.stringify(now)}`); }
        if (stubOn) return;
        const w = [...game.hand.filter((c) => !isExtra(c)), ...liveCommanders()].find((c) => treasureCard(c) && canAfford(c.manaValue, c.cost) && (fxOf(c).extra == null || staysPayable(c, fxOf(c).extra!)));
        if (w !== undefined) throw new Error(`legacy: ${name} is cracked at T${turn} while ${w.name} can be cast`);
      };
      /** ... and as the main phase ends no Clue is left that the mana left would crack, nor a spell of X tokens it would cast. */
      const checkLeft = (): void => {
        const now = exactMana(0);
        if (now === undefined) return;
        const can = (pips: readonly (number | "any")[]): boolean => payableExactly(now.from, [pips], now.holds) === true;
        if (game.library.length > 0 && game.tokens.some((r) => r.kind === "clue") && can(["any", "any"])) throw new Error(`legacy: a Clue is left at T${turn} with the mana to crack it: ${JSON.stringify(now)}`);
        for (const c of game.hand) if (fxOf(c).after === "made" && xMost(c) > 0 && can(infoOf(xCost(c, leastX(c))).pips)) throw new Error(`legacy: ${c.name} is left at T${turn} with the mana for an X of ${leastX(c)}`);
      };
      /** `countCheck`: the cards a wheel is about to throw away that could be paid for now, by the turn's own question. There should be none but what the turn does not cast by itself: a held answer (never), another wheel (two throw each other away), a draw that would draw too few (`LEAST`) and a ritual with nothing to pay for. */
      const noneCastable = (by: DeckSlot, hand: readonly DeckSlot[]): void => {
        for (const c of hand) {
          const f = fxOf(c);
          if (c === by || c.cost === null || (f.extra !== undefined && !extraReady(c, f.extra))) continue;
          countCheck.asked++;
          const why = f.held !== undefined ? "held" : f.least !== undefined && !enough(c) ? "too few" : f.after === "x" ? (xFor(c) > 0 ? undefined : "too few") : f.after === "made" ? (xFor(c) > 0 ? "last" : "too few") : f.after ?? (f.ritual !== undefined ? "ritual" : undefined);
          if (why === "held" ? payCheck([...ledgerSteps, { board: ledgerBoard(), pips: infoOf(c.cost).pips }], NO_HOLD) : canAfford(c.manaValue, c.cost)) countCheck.castable.push({ trial: t, turn, by: by.name, card: c.name, ...(why === undefined ? {} : { why }) });
        }
      };
      mainPhase = (): void => {
        turn = game.turn;
        if (countCheck.on) { castSeen.clear(); handNow(); }
        if (turn <= turns) for (const k of kinds) seenSum[k][turn - 1] += seenNow[k];
        if (noting) for (const k of kinds) note(seenNow[k]);
        if (rec) e2.turn = turn;
        if (rec && !e2.offPhase && (game.hand.some((c) => offNames.has(c.name)) || extras.some((c) => offNames.has(c.name)))) e2.offPhase = true;

        // Rule 2: one land per turn, preferring whichever enters UNTAPPED given the board right now —
        // and never a land whose own gate is unmet, because that is not a land drop, it is a blank.
        // TEMPLE OF THE FALSE GOD IS PLAYED AS YOUR FIFTH LAND (owner, 2026-08-25) and no earlier: it
        // taps for nothing under five lands, so playing it turn one costs a whole turn of mana. The
        // gate counts the land itself, hence `lands.length + 1`.
        // GREEDY AND OCCASIONALLY WRONG BEYOND THAT — a player with spare mana banks the untapped land
        // and plays the tapped one first. Direction pessimistic, and small.
        // THE LAND DROP (rule 2): one land per turn, chosen by the policy (`policy.ts`: the untapped one that covers the colours wanted, a land whose gate is unmet never over one that is met -- Temple of the False God is the fifth land, owner 2026-08-25), played as a special action (`land.ts`),
        // and a fetchland is activated at once: sacrificed to the graveyard (CR 701.21), the land its text finds put onto the battlefield (the policy's choice, owner rulings 2026-12-06). The land drop is used even when the search finds nothing (CR 701.23b).
        lfAtOpen = lfResolved;
        // A deck with a trigger that asks for a payment opens the turn's ledger before the land drop: the land's own triggers resolve with it (Seer's Sundial), and what one spends is spent.
        if (payOn) {
          openLedger(); payAt = PAY_EARLY; pool = 0;
          // What was promised as the phase began (`takePaid`), from what is out before the land drop.
          if (dueMana > 0) {
            // A held answer keeps its mana out of what the land adds (`manaFree`), so this payment is asked nothing for it.
            stampR = NO_RESERVE;
            pool -= dueMana; plays++; paidCost(dueMana, genericOf(dueMana)); dueMana = 0;
            stampR = null;
            if (extraCheck.on) { extraCheck.trig++; if (ledgerSteps.length !== 1 || !payCheck(ledgerSteps, { board: [], mana: 0 })) throw new Error(`legacy: a card was taken for mana at T${turn} that cannot be paid`); }
          }
        }
        if (lendOn) {
          if (lent.size !== 0) lapse(true);
          if (!payOn) { openLedger(); pool = 0; }
          castable = (c) => look(() => mayCast(c) && affordsSoon(c));
          addPool = poolAdder; productionNow = production; dropExtra = dropEvery; putLand = putLandOnBoard;
          exileFirst();
        }
        const firstDrop = dropLand();
        pool = payOn || lendOn ? pool + production() : production();
        addPool = poolAdder; productionNow = production; dropExtra = dropEvery; putLand = putLandOnBoard; boardChanged = boardStale;
        if (!payOn && !lendOn) openLedger();
        castable = (c) => look(() => mayCast(c) && affordsSoon(c));
        // THE DROP WOULD BE MISSED: a card that finds a land goes for one before anything else is paid for, while few lands are out.
        if (cyclesOn && !firstDrop && lands.length < LANDS_FIRST && !game.hand.some((c) => c.isLand)) { const c = look(() => cycleNow(true)); if (c !== undefined) { useCycling(c, true); lateDrop(); } }
        const paidOpen = plays > 0;
        const openHeld = heldMode && opts.holdTrace !== undefined ? game.hand.filter((c) => heldInstants.has(c)).length : 0;
        // The hand as the phase opens is seen whatever the counters asked for read of it (`payableAtOpen` reads the reserve).
        if (heldMode && heldSeen === 0) holdsNow();
        // WHAT WAS PAYABLE WHEN THE TURN OPENED (`doNothing`): after the land drop and before anything is cast, which is the board of every turn that casts nothing. Counting only: nothing is moved and no random number is drawn.
        const openSnap = (dnOn || liOn) && turn <= turns ? payableAtOpen() : undefined;
        // Only `doNothing` reads the series from it: `landsInHand` alone changes nothing else (`heldManaUp`'s `standingKept` reads it too, and needs `doNothing`).
        const dnSnap = dnOn ? openSnap : undefined;
        if (liOn && openSnap) {
          // LANDS IN HAND (`landsInHand`): the hand after the land drop, the cleanup and the draw, and before anything is cast; a land a land-to-hand spell put there is a real card of the hand (owner 2026-12-06).
          let nLands = 0;
          for (const c of game.hand) if (c.isLand) nLands++;
          const nCast = openSnap.cards;
          (liLands[turn - 1]![nLands] = (liLands[turn - 1]![nLands] ?? 0) + 1);
          (liCast[turn - 1]![nCast] = (liCast[turn - 1]![nCast] ?? 0) + 1);
          const jr = (liJoint[turn - 1]![nLands] ??= []);
          jr[nCast] = (jr[nCast] ?? 0) + 1;
          if (noting) { note(nLands); note(nCast); }
          if (opts.landsInHand === "perGame") {
            liGames.lands[turn - 1]!.push(nLands); liGames.castable[turn - 1]!.push(nCast); liGames.activations[turn - 1]!.push(openSnap.activations);
            liGames.seen[turn - 1]!.push(landsSeen); liGames.played[turn - 1]!.push(landsPlayed); liGames.discarded[turn - 1]!.push(landsDiscarded);
          }
        }
        if (opts.tapAtOpen === true) { const b = ledgerBoard(); if (b.length > 0) ledgerSteps.push(tapStep(b, b[0]!.key)); }
        castAccelerants();
        if (acts.length !== 0) windowOne();
        // THE INVESTMENT STEP (#1279, owner 2026-10-20): a self-put counter gate (`ManaOutput.estimated.invest`) is paid LIKE AN ACCELERANT CAST -- the first turn the pool covers it (less the hold-up), at most ONE
        // activation per source per turn, in board order (rocks, then dorks). It is stated policy that accelerant cards come first and investments after, once: the pool an investment leaves is not offered to
        // the accelerants again (at most one investing source per deck in the corpus). The activation's refund comes back to the pool. The counters land as the activation resolves, and the source has either tapped
        // for the put or already put its plain tap in this turn's pool, so the better amount counts from the NEXT turn (`readyFrom`, derive 344's Adapt convention). A put that TAPS the source cannot be paid by a
        // dork on the turn it was cast (summoning sickness, CR 302.6, as the dork's own tap above); a rock can.
        // CEILING: a put that does NOT tap (Incubation Druid's Adapt) could be paid from other sources before the source taps, so the better amount is reachable THE SAME TURN (lands and rocks make 6:
        // pay 5, the Druid taps for 3); this model credits it from the next turn, an under-claim of one turn's difference, the safe direction.
        // (No card enters while the investments are made, so the two lists are walked as they stand.)
        for (let k = 0; k < rocks.length + dorks.length; k++) {
          const r = k < rocks.length ? rocks[k]! : dorks[k - rocks.length]!;
          const inv = r.out?.estimated?.invest;
          if (!inv || r.paid === undefined || r.paid >= inv.activations || r.turn > turn) continue;
          if (inv.taps && r.turn >= turn && dorks.includes(r)) continue;
          // HOLDING MANA UP BEARS ON A COSTED ACTIVATION ONLY: a free put (Tablet of Compleation's tap) spends none, so it is paid whatever the pool.
          if (inv.mana > 0 && !canAfford(inv.mana, r.out!.estimated!.investCost)) continue;
          plays++;
          pool += inv.refund - inv.mana;
          // The payment is the activation's cost; what it gives back is mana born after it.
          paidCost(inv.mana, r.out!.estimated!.investCost);
          // THE PUT IS AN ACTIVATED ABILITY (CR 602.2): on the stack with its cost paid, and it resolves when all players pass (CR 405.5).
          putOnStack(stk, OBJ_ABILITY, FX_NONE, r);
          resolveTop(stk, r);
          for (let k = 0; k < inv.refund; k++) refunds.push({ key: `i${refunds.length}`, mana: 1, colors: r.colors });
          r.paid++;
          if (r.paid >= inv.activations) r.readyFrom = turn + 1;
        }
        const beforeDraw = plays;
        drawStep();

        cmdNow = opts.observe ? cmdEarly.splice(0) : undefined;
        // SPEED (#1993): the board as it stands lists the same sources (lands, rocks, dorks, then one entry a landfall trigger where the list has one for all of them), and the sums below read nothing else of it: with no tap bonus out and no one-shot mana on it, it is read in place of a list made for this. `boardCheck` (tests) makes the list and compares what is read.
        const plainBoard = opts.observe === undefined && bonuses.length === 0 && refunds.length === 0 && temps.length === 0;
        const untapped: readonly { mana: number; colors: number }[] = plainBoard ? ledgerBoard() : untappedSources();
        if (boardCheck.on && plainBoard) {
          boardCheck.checked++;
          const by = (xs: readonly { mana: number; colors: number }[]): string => { const n: number[] = Array<number>(64).fill(0); for (const x of xs) n[x.colors]! += x.mana; return n.join(","); };
          if (by(untapped) !== by(untappedSources())) throw new Error(`legacy: the board read for the turn's mana at T${turn} is not the list of its untapped sources`);
        }
        const made = untapped.reduce((n, x) => n + x.mana, 0);
        // L2 attribution: the turn's mana (`made`) counts every read source on the battlefield at this point, tapped for a payment or not.
        if (opts.scalingTrace !== undefined && scaleOn) traceBoard();
        if (opts.observe && turn <= turns) {
          opts.observe({ trial: t, turn, landDrop: firstDrop, drewLand, hand: game.hand, commanders: extras, commandersCast: cmdNow!, sources: untapped, made, pool, landsOnBoard: lands.length,
            tappedNow: lands.filter((l) => l.enteredTurn === turn && l.enteredTapped).length, landNames: lands.map((l) => l.name), drawn,
            landSources: (() => { const meta: SourceMeta[] = []; const again = untappedSources(meta); return again.flatMap((x, i) => /^l\d+$/.test(meta[i]!.key) ? [{ name: lands[Number(meta[i]!.key.slice(1))]!.name, mana: x.mana, colors: x.colors }] : []); })() });
        }
        // PLAIN SPELLS (rebuild unit 4.2, `castPlainSpells`): after the land, the accelerants and the draw, the set of plain spells (and the rituals that raise the total) with the most mana value, every step one the turn's ledger allows (`turnPayable`: one exact, time-ordered matching of every
        // payment so far, this card, and the hold-up as generic, against the mana that existed when each was paid). A card that cannot be paid is skipped, not a stop: a {U} spell in a Forest deck must not hold up the three-drops
        // behind it. A RITUAL is not a plain spell: it is cast only for one it makes payable (below), and the commander's burst casts it from the turn as it stood before this step. Counted from the turn it is cast; read after `made` and the castability cells, so a cast
        // changes no mana and no cell of its own turn (the proxies below are timed the same way).
        // THE BURST'S BOARD AND STEPS (below) are the turn as it stood before the plain step: the commander's start is not moved by what plain casting does.
        const burstLive = ledgerBoard(), burstTokens = manaTokens(0, tokenMana);
        const burstSteps = ledgerSteps.slice();
        // A HELD ritual is never cast (#1973), so its mana is not the commander's fast start either; `held` is set only under the options.
        // THE CHOICE (owner 2026-12-05: "you should always maximize value and tempo, not cast the first cheapest spell"): the set of plain spells and rituals in hand that maximises the total mana value of the spells cast, among the
        // sets the turn's ledger pays; a ritual only if it raises that total. `sim/plain-choice.ts` states the tie-break (fewest rituals, then the most commanders cast, then the smallest hand-index list) and the search. THE COMMANDER IN THE COMMAND ZONE joins this same choice (unit 4.5e): `cmdSlots` below.
        const beforePlain = plays, waited = selfGivers.size !== 0 && giverWaits();
        const burstRituals = plainStep();
        if (planBroke) { if (payOn) payAt = PAY_AFTER; settle(); }
        // A COMMANDER THAT WAITED FOR A CREATURE TO GIVE UP (`onlyItself`): the plain step may have cast one.
        if (waited && plays !== beforePlain && !giverWaits() && liveCommanders().some((e) => selfGivers.has(e) && canAfford(e.manaValue, e.cost))) settle();
        // A DRAW THAT WAITED FOR ITS NUMBER (`LEAST`): a creature the plain step cast may have made it three. The turn's steps are made again, from the mana that is left, and the first of them casts it.
        // CEILING: the draw does not ask the plain step to keep mana for it, so a turn that could cast the creature and then the draw spends the rest on other spells where those are worth more mana, and it is cast the turn after. Measured 2026-12-25 over the 30 of the 277 decks with such a draw (200 games of 10 turns, both arms): 62 turns could have paid for both, and 46 of them did not.
        if (anyLeast && plays !== beforePlain && game.hand.some((c) => fxOf(c).least !== undefined && enough(c) && canAfford(c.manaValue, c.cost))) settle();
        // WINDOW 2 (owner rulings 2026-12-21): with the spells cast, every other activation from the mana they left. It ends as `useActs` does.
        // What it draws, and what the plain step drew, is looked at once more (`spendLeft`).
        if (payOn) payAt = PAY_AFTER;
        // A TREASURE MADE SINCE a step looked for one (a spell or a trigger of the plain step, then an ability) casts what it can: the turn's steps again.
        if (treasureCasts()) settle();
        if (acts.length !== 0) { useActs(0, plays !== beforeDraw); if (treasureCasts()) settle(); }
        if (afterOn) castAfter(beforePlain, beforeDraw);
        spendLeft(beforePlain, beforeDraw);
        if (cycleCheck.on && cyclesOn) look(noneToCycle);
        if (countCheck.on) look(noneLate);
        if (tokenCheck.on) look(() => { checkTreasure(); if (cracksOn || anyMade) checkLeft(); });
        castable = null;
        if (payOn) {
          payAt = PAY_NEVER;
        }
        if (extraCheck.on && !payCheck(ledgerSteps, holdArg(heldBoard(ledgerBoard(), true), 0))) throw new Error(`legacy: the payments of T${turn} cannot all be made`);
        if (heldMode && heldSeen === 0) holdsNow();
        if (spendOn) { if (heldSeen !== 0 && (acts.length !== 0 || late.size !== 0 || cracksOn || cyclesOn)) noteTapped(); }
        if (rec && turn <= turns) e2.plainTurns[turn - 1] = plainCount;
        if (turn <= turns) { const row = plainRows[turn - 1]!; row[plainCount] = (row[plainCount] ?? 0) + 1; }
        if (noting) note(plainCount);
        if (heldMode && turn <= turns) {
          // H1: the phase's decisions found a held instant in hand and none payable. Counted per turn; per game with `doNothing: "perGame"`.
          if (underTurn) urRows[turn - 1]!++;
          if (opts.doNothing === "perGame") {
            urGames[turn - 1]!.push(underTurn ? 1 : 0);
            fsTurn[t] = heldSeen;
            if (fhTurn[t] === 0 && game.hand.some((c) => heldInstants.has(c))) fhTurn[t] = turn;
          }
        }
        if (opts.holdTrace && turn <= turns) {
          const R = reserveNow();
          opts.holdTrace({ trial: t, turn, steps: ledgerSteps, hold: { board: heldBoard(ledgerBoard(), true), costs: typeof R === "number" ? [] : R.costs }, heldInstants: game.hand.filter((c) => heldInstants.has(c)).map((c) => c.name), under: typeof R !== "number" && R.under, plays, landsOnBoard: lands.length, plain: plainCount, openHeld });
        }
        // A card cycled is an activation that was payable; `payableAtOpen` asks for none, so those made are counted here.
        if (cycledN > 0 && openSnap && opts.landsInHand === "perGame") { const row = liGames.activations[turn - 1]!; row[row.length - 1]! += cycledN; }
        if (dnSnap) {
          // A ritual that was cast made the turn a play and was payable alone, so the payable flag counts it then (and only then). So did what a trigger of the land drop was paid (`payFor`), and a card that was cycled.
          const anyPayable = dnSnap.any || paidOpen || cracked || cycledN > 0 || (plays > 0 && dnSnap.ritual);
          // A turn that played nothing is in exactly one series: (a) nothing was payable, (b) something was and all of it held, a wheel that waits beside it or not, (c) the rest: a policy gap, or a wheel alone, which was held on purpose.
          const code = plays > 0 || dnSnap.waits ? 0 : !dnSnap.any ? 1 : dnSnap.other.length === 0 && !dnSnap.commander && (dnSnap.held || !dnSnap.wheel) ? 2 : 3;
          const onlyCommander = code === 3 && dnSnap.other.length === 0 && !dnSnap.wheel;
          if (code === 1) dnRows.a[turn - 1]!++; else if (code === 2) dnRows.b[turn - 1]!++;
          else if (code === 3) {
            dnRows.c[turn - 1]!++;
            if (onlyCommander) dnRows.cmd[turn - 1]!++;
            else if (dnSnap.other.length > 0 && opts.doNothing === "perGame") dnOther.push({ trial: t, turn, cards: dnSnap.other });
          }
          if (noting) note(onlyCommander ? 4 : code);
          if (opts.doNothing === "perGame") { dnGames[turn - 1]!.push(code); dnPay[turn - 1]!.push(anyPayable ? 1 : 0); dnHeld[turn - 1]!.push(dnSnap.heldBits); }
        }
        if (countCheck.on) {
          let n = 0;
          for (const p of game.battlefield) for (const d of (p.card === null ? undefined : trigDefs.get(p.card)) ?? []) if (toldLater(d)) n += tell(d.steps).draws;
          lateTold = n <= game.library.length ? n : -1; lateDrew = 0;
          if (endDrawN !== game.battlefield.reduce((k, p) => k + ((p.card === null ? undefined : trigDefs.get(p.card)) ?? []).reduce((m, d) => m + (d.listen.includes("end-step") && d.pay === undefined && d.asks === undefined && d.moves !== true ? tell(d.steps).draws : 0), 0), 0)) throw new Error(`legacy: ${endDrawN} cards are told for the end step of T${turn} and the board says otherwise`);
        }
        // Asked once for both counters below: neither changes the game.
        mainOver = true;
        const laterN = laterDrawOn && (hmOn || opts.cardsAvailable !== undefined) ? laterDraws() : 0;
        if (hmOn) {
          // THE END OF YOUR OWN TURN: after every cast of the turn, with the END-STEP DRAW in the hand (CR 513) and then the CLEANUP DISCARD (CR 514.1, below): peeked, never drawn or discarded, so the game is untouched.
          // Counted after the cleanup because what you hold up through the opponents' turns is the hand it leaves, with the untapped permanents still untapped; the speed-blind question is asked of that hand.
          let pending = 0;
          let carry = drawCarry;
          carry += endDrawN;
          carry += laterN;
          pending = Math.min(Math.floor(carry + 1e-9), game.library.length);
          // NO HELD CARD IN THE HAND OR IN THE END-STEP DRAW: the cleanup only removes cards, so the hand the turn ends with holds none either and every count below is zero, whatever the board.
          // The counts are written and nothing else is built. A per-game run, a traced run (`rec`: the whole path counts `keeperDropped`) and the test hooks take the whole path; under `boardCheck` the whole path also proves the zero (below).
          let quiet = true;
          for (const c of game.hand) if (heldOf(c) !== undefined && !isExtra(c)) { quiet = false; break; }
          for (let i = 0; quiet && i < pending; i++) { const c = game.library[i]!; if (heldOf(c) !== undefined && !isExtra(c)) quiet = false; }
          if (quiet && !rec && !boardCheck.on && !heldUpCheck.on && opts.heldManaUp !== "perGame") {
            hmRows.answerCount[turn - 1]![0] = (hmRows.answerCount[turn - 1]![0] ?? 0) + 1;
            hmRows.protectionCount[turn - 1]![0] = (hmRows.protectionCount[turn - 1]![0] ?? 0) + 1;
            if (noting) { note(0); note(0); }
          } else {
          // FLOATING MANA IS GONE (`isFloating`): the answer's board is the turn's board less the ritual mana, the investment refunds and the landfall mana. The ledger's own hold-up board keeps a refund (4.2); the answer's does not, since it is paid after the turn's steps, not within one.
          const whole = ledgerBoard();
          const board = stableBoard(holdTokens(endBoard(whole)));
          const stepsKey = direct ? "" : ledgerSteps.map((x) => `${idOfBoard(x.board)}=${x.pips.join(".")}${x.taps === undefined ? "" : `@${x.taps.tapped.join(".")}`}`).join(";");
          const boardKey = direct ? 0 : idOfBoard(board);
          const reserve = HELD_PAYS_FROM_RESERVE ? 0 : holdUp;
          hmEra++;
          let aIn = 0, pIn = 0, aPay = 0, pPay = 0;
          // THE HAND THE TURN ENDS WITH is the one AFTER THE CLEANUP DISCARD (CR 514.1): what you hold up through the opponents' turns. The end-step draw comes first, then the cut to seven in the cleanup's order (`cutIndex`), exactly as the top of the next turn will make them; no card is moved here. THE PEEK DRAWS RANKS (`discardIndex`'s ranks, `policy.ts`, the policy stream) for the cards it considers, and the game stays untouched only because nothing else draws from the policy stream between the peek and the next cleanup, which reads the same ranks; a draw in between would shift every later pick of a game with `heldManaUp` on (pinned in streams.test.ts: heldManaUp on and off give one result).
          // SPEED (#1993): the hand itself where nothing is drawn, and no second list where nothing is cut: `post` is changed only by a cut.
          let post: DeckSlot[] = pending === 0 ? game.hand : [...game.hand, ...game.library.slice(0, pending)];
          let nReal = pending;
          for (const c of game.hand) if (!outside(c)) nReal++;
          const real = nReal > 7 ? post.filter((c) => !outside(c)) : [];
          if (nReal > 7 && pending === 0) post = post.slice();
          const cut = (): void => { while (real.length > 7) { const out = real.splice(cutIndex(real), 1)[0]!; post.splice(post.indexOf(out), 1); } };
          if (!lossOn || real.length <= 7) cut();
          else {
            // Which cards wait for life (`lifeWaits`) is asked of the game as the cleanup finds it: the life less what the end step takes, and the hand as it is cut.
            const life = game.life, hand = game.hand;
            game.life -= endLoss(); game.hand = post;
            cut();
            game.life = life; game.hand = hand;
          }
          // A HELD CARD THAT WAS PAYABLE AT THE OPEN ON STANDING MANA and is still in the hand after the cleanup (per card: the cut may have taken another)
          const kept = dnSnap ? dnSnap.standingHeld.reduce((b, c) => (post.includes(c) ? b | (heldOf(c) === "answer" ? 1 : 2) : b), 0) : 0;
          if (heldUpCheck.on) { hmPredicted = post.filter((c) => !outside(c)); heldUpCheck.peeked += pending; heldUpCheck.discarded += game.hand.length + pending - post.length; }
          for (const c of post) {
            const heldKind = heldOf(c);
            if (heldKind === undefined || isExtra(c)) continue;
            if (heldKind === "answer") aIn++; else pIn++;
            // A cost that is null is never payable; a cost of nothing is payable whatever the board.
            const cost = heldCostOf(c);
            if (!cost) continue;
            let ok: boolean;
            if (cost.total <= 0 && cost.pips.length === 0) ok = true;
            else {
              const ck = infoOf(cost).id;
              const known = ck < ASK_COSTS ? hmKept[ck]! : 0;
              if (known >> 1 === hmEra && !opts.memoCheck) ok = (known & 1) === 1;
              else if (direct) {
                // THE HELD CARD IS PAID IN ANOTHER PHASE (phase 1), as below.
                ok = payCheck([...ledgerSteps, { board, pips: infoOf(cost).pips, phase: 1 }], { board, mana: reserve });
              } else {
                const key = `${keeperKey()}${stepsKey}|${boardKey}|${reserve}|${ck}`;
                let m = hmMemo.get(key);
                if (m === undefined || opts.memoCheck) {
                  const was = m;
                  if (hmMemo.size > 20_000) hmMemo.clear();
                  // THE HELD CARD IS PAID IN ANOTHER PHASE (phase 1: it is cast on the opponents' turn, CR 500.5 emptied the pool when our main phase ended), so no mana floating from the turn's payments can pay it.
                  m = payCheck([...ledgerSteps, { board, pips: infoOf(cost).pips, phase: 1 }], { board, mana: reserve });
                  if (was !== undefined) stale("held-mana-up", key, was, m);
                  hmMemo.set(key, m);
                }
                ok = m;
              }
              if (opts.memoCheck && known >> 1 === hmEra && ok !== ((known & 1) === 1)) stale("held-mana-up look", String(ck), !ok, ok);
              if (ck < ASK_COSTS) hmKept[ck] = hmEra * 2 + (ok ? 1 : 0);
            }
            if (ok) {
              if (heldKind === "answer") aPay++; else pPay++;
              if (heldUpCheck.on && cost.total > 0) {
                // THE UNTAPPED PERMANENTS' MANA, counted from the game's own lands, rocks and dorks and NOT from the ledger's board or `isFloating` (so the hook cannot agree with a wrong predicate): the mana of a loyalty ability or a phase trigger floats and is left out. What a tap bonus adds is counted too (`tapBonusMana`): the bonus is read off the permanent that has it, and what it reads off the source's own entry.
                // A SOURCE AN ABILITY TAPPED (`activate` sets it; a payment for a spell does not) is no untapped permanent.
                const used = new Set<unknown>();
                for (const p of game.battlefield) if (p.tapped) for (const x of [p.land, p.rock, p.dork]) if (x !== undefined) used.add(x);
                heldUpCheck.tapped += used.size;
                let standing = tokenMana;
                for (const l of lands) if (!used.has(l) && !(l.enteredTapped && l.enteredTurn === turn)) standing += l.scale !== undefined ? scaleNow(l.scale) : produced(l.output, lands, perms, turn, l.enteredTurn, game.landsPlayed > 0);
                for (const r of rocks) if (!used.has(r) && r.floats !== true && r.turn <= turn && (r.until === undefined || turn <= r.until)) standing += r.scale !== undefined ? scaleNow(r.scale) : r.out ? produced(r.out, lands, perms, turn, r.turn, game.landsPlayed > 0, r.readyFrom) : r.mana;
                for (const d of dorks) if (!used.has(d) && d.floats !== true && d.turn < turn && (d.until === undefined || turn <= d.until)) standing += d.scale !== undefined ? scaleNow(d.scale) : d.out ? produced(d.out, lands, perms, turn, d.turn, game.landsPlayed > 0, d.readyFrom) : d.mana;
                // A KEEPER (`manaRetention`) keeps floating mana through the turn's end in the pool arm (`endBoard`): its units are the end board's floating sources, so the hook counts them as standing, or it would throw on a payment the keeper made payable. TEST-ONLY and not independent of the keeper rule: it counts the floating sources of the board the keeper left (`board` is `endBoard`'s), so it checks that the payment check agrees with the board, not that the keeper kept the right units (the keeper rule is pinned by `float-pay.test.ts`).
                // By key: a unit kept as another colour is a source of its own there, with the key it had (`keptUnits`).
                if (poolArm) { const floats = new Set(whole.filter(isFloating).map((x) => x.key)); standing += board.filter((x) => floats.has(x.key)).reduce((n, x) => n + x.mana, 0); }
                const bonusOn = game.battlefield.flatMap((p) => (p.bonus !== undefined && p.bonus.turn <= turn ? [p.bonus.need] : []));
                if (bonusOn.length > 0) {
                  const own = (x: { colors: number; colourGate?: BoardGate; baseColors?: number }): number => (x.colourGate && x.baseColors !== undefined && !holds(x.colourGate, perms) ? x.baseColors : x.colors);
                  const more = tapBonusMana([
                    ...lands.filter((l) => !used.has(l) && !(l.enteredTapped && l.enteredTurn === turn)).map((l) => ({ kind: "land" as const, mana: l.scale !== undefined ? scaleNow(l.scale) : produced(l.output, lands, perms, turn, l.enteredTurn, game.landsPlayed > 0), colors: own(l), typeLine: l.typeLine, everyLandType: l.everyLandType })),
                    ...rocks.filter((r) => !used.has(r) && r.floats !== true && r.turn <= turn && (r.until === undefined || turn <= r.until)).map((r) => ({ kind: "rock" as const, mana: r.scale !== undefined ? scaleNow(r.scale) : r.out ? produced(r.out, lands, perms, turn, r.turn, game.landsPlayed > 0, r.readyFrom) : r.mana, colors: own(r) })),
                    ...dorks.filter((d) => !used.has(d) && d.floats !== true && d.turn < turn && (d.until === undefined || turn <= d.until)).map((d) => ({ kind: "dork" as const, mana: d.scale !== undefined ? scaleNow(d.scale) : d.out ? produced(d.out, lands, perms, turn, d.turn, game.landsPlayed > 0, d.readyFrom) : d.mana, colors: own(d) })),
                  ], bonusOn);
                  standing += more; heldUpCheck.bonus += more;
                }
                const asked = cost.total + heldUpCheck.over;
                if (asked > standing) throw new Error(`goldfish: ${c.name} (cost ${asked}) counted payable with ${standing} mana of untapped permanents at turn ${turn}`);
                heldUpCheck.checked++;
              }
            }
          }
          if (aPay > 0) hmRows.answer[turn - 1]!++;
          if (pPay > 0) hmRows.protection[turn - 1]!++;
          hmRows.answerCount[turn - 1]![aPay] = (hmRows.answerCount[turn - 1]![aPay] ?? 0) + 1;
          hmRows.protectionCount[turn - 1]![pPay] = (hmRows.protectionCount[turn - 1]![pPay] ?? 0) + 1;
          if (noting) { note(aPay); note(pPay); }
          if (opts.heldManaUp === "perGame") {
            hmGames.answer[turn - 1]!.push(aPay > 0 ? 1 : 0); hmGames.protection[turn - 1]!.push(pPay > 0 ? 1 : 0);
            hmGames.answerCount[turn - 1]!.push(aPay); hmGames.protectionCount[turn - 1]!.push(pPay);
            hmGames.answerInHand[turn - 1]!.push(aIn); hmGames.protectionInHand[turn - 1]!.push(pIn);
            hmGames.standingKept[turn - 1]!.push(kept);
          }
          if (boardCheck.on && quiet) { boardCheck.checked++; boardCheck.quiet++; if (aIn + pIn + aPay + pPay !== 0) throw new Error(`legacy: a turn read as holding no held card counted ${aIn + pIn} in game.hand and ${aPay + pPay} payable at T${turn}`); }
          }
        }
        if (opts.cardsAvailable !== undefined) {
          // THE END STEP OF THIS TURN, not yet paid under `discardToSeven` (top of the next turn): peeked, never drawn, so the game is untouched.
          let pending = 0;
          let carry = drawCarry;
          carry += endDrawN;
          carry += laterN;
          pending = Math.min(Math.floor(carry + 1e-9), game.library.length);
          // A card put back on top and drawn there is no new one.
          let v = avail + pending;
          for (let i = 0; i < pending; i++) if (readOf(game.library[i]!).seen === t) v--;
          const row = availRows[turn - 1]!;
          row[v] = (row[v] ?? 0) + 1;
          if (noting) note(v);
          if (opts.cardsAvailable === "perGame") availGames[turn - 1]!.push(v);
          if (opts.cardsAgain === true) againGames[turn - 1]!.push(avail + pending - v + again);
        }
        manaAt[turn - 1].push(made);
        if (noting) note(made);
        // ONE TURN'S BURST, IN COLOUR (owner 2026-10-06: "we can not be colorblind regarding rituals"): the first turn the commander's own cost fits is that trial's start. It is the turn's own ledger, below.
        if (fastFirst.size > 0 && opts.forceName === undefined) {
          // UNDER THE OPTIONS the burst is the turn's own ledger: the payments the turn made before the plain step, then SOME of the rituals in hand and the commander as one more step each, against the board of the plain step's start,
          // the mana a ritual adds born with it. A ritual that does not help is not cast and stays in hand (owner 2026-12-05), every subset of the rituals (smallest first) and the orders
          // that matter (`orderedPayable`: two rituals, one paid with the other's mana) are asked of the ledger, so the answer is exact and has no cap.
          const burstAdds = burstRituals.map((r) => addsOfRitual(ritualAt(r)!, turn));
          const burstSubsets: number[][] = [[]];
          burstRituals.forEach((r, i) => { if (burstAdds[i]!.length > r.manaValue - offNow(r)) for (const s of burstSubsets.slice()) burstSubsets.push([...s, i]); });
          burstSubsets.sort((x, y) => x.length - y.length);
          bfBoard = burstTokens.length === 0 ? burstLive : burstLive.concat(burstTokens); bfSteps = burstSteps; bfRituals = burstRituals; bfAdds = burstAdds; bfSubsets = burstSubsets;
          for (const e of extras) {
            if (startedAt.has(e.name)) continue;
            const fits = burstFits(costOf(e.manaValue, printedCost[priced.indexOf(e)]));
            if (!fits) continue;
            startedAt.add(e.name);
            fastFirst.get(e.name)![turn - 1]++;
            if (noting) note(extras.indexOf(e));
            if (rec) e2.fastTurns[turn - 1] = hashOf(e2.fastTurns[turn - 1] ?? 0, e.name);
          }
        }
        if (noting) note(-1);
        // COLOUR IS ASKED OF THE BOARD, ONCE PER DISTINCT COST. A cost the board cannot pay is not a
        // second probability to multiply in -- it is this trial answering no.
        let affordable = 0;
        // FORCED MODE: only the forced card's cells are meaningful (and only at forceTurn, which is
        // the one cell the caller reads); everything else is skipped for speed.
        if (opts.forceName !== undefined) {
          for (let i = 0; i < priced.length; i++) {
            const s = priced[i];
            if (!countsForByCard[i] || s.name !== opts.forceName || !drawn.has(s.name)) continue;
            heldHits.get(s.name)![turn - 1]++;
            const cost = printedCost[i]!;
            if ((cost?.total ?? s.manaValue) > made) break;
            byCardHits.get(s.name)![turn - 1]++;
            if (cost !== null && payable(untapped, cost)) { byCardCastHits.get(s.name)![turn - 1]++; everPaid[i] = 1; }
            break;
          }
          payableShareAt[turn - 1].push(0);
          if (psbOn) psBins[turn - 1]![0]!++;
          return;
        }
        // THE CELLS, by index (#2004). Every priced slot is its own class, so a class holds one member or none: the cells of the game's held slots (`heldIdx`, ascending: the order the whole list was walked in) each take one sample of this board, and `affordable` counts every non-extra copy as before.
        { let lo = 0, hi = shareCosts.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (shareCosts[mid]! <= made) lo = mid + 1; else hi = mid; } affordable = lo; }
        if (noting) { note(affordable); note(heldIdx.length); }
        castEra++;
        for (const i of heldIdx) {
          const cell = rowAt[i]! + turn - 1;
          heldN[cell]!++;
          if (noting) note(i * 2);
          if (priceOf[i]! > made) continue;
          hitN[cell]!++;
          const s = priced[i]!;
          const cost = printedCost[i]!;
          if (cost === null) continue;
          const kept = castableNow[costKeyOf[i]!]!;
          let ok = kept >> 1 === castEra ? 2 - (kept & 1) : 0;
          if (ok === 0) {
            // SPEED (#1993): with no tap bonus the board's own count (`canPayNow`, its colours read once a board) asks what `payable` asks: enough mana, and for every set of the cost's colours enough of it. `boardCheck` asks both.
            const can = plainBoard ? canPayNow(infoOf(cost).pips, untapped as PaySource[]) : payable(untapped, cost);
            if (boardCheck.on && plainBoard) { boardCheck.checked++; if (can !== payable(untapped, cost)) throw new Error(`legacy: ${s.name} is counted ${can ? "" : "un"}castable on the board of T${turn} and its sources say otherwise`); }
            ok = can ? 1 : 2; castableNow[costKeyOf[i]!] = castEra * 2 + (can ? 1 : 0);
          } else if (boardCheck.on) { boardCheck.checked++; if (payable(untapped, cost) !== (ok === 1)) throw new Error(`legacy: ${s.name} is kept as ${ok === 1 ? "" : "un"}castable at T${turn} and the board says otherwise`); }
          if (ok === 1) { castN[cell]!++; everPaid[i] = 1; if (noting) log[logN - 1] = i * 2 + 1; if (rec) e2.castableTurns[turn - 1] = hashOf(e2.castableTurns[turn - 1] ?? 0, `${s.name}*1`); }
        }
        payableShareAt[turn - 1]!.push(nonlands.length > 0 ? affordable / nonlands.length : 0);
        if (psbOn) { const n = nonlands.length, a20 = 20 * affordable; psBins[turn - 1]![n > 0 ? (a20 - (a20 % n)) / n : 0]!++; }
      };
    }
    /** ONE GAME OF THE OTHER ARM, COUNTED AGAIN FROM WHAT IT WROTE DOWN: every row `mainPhase` and `tallyNever` write, in the order they write them. A row added there is noted and read here too; `SharedGames.check` plays the game all the same and throws on a difference. */
    const replay = (from: number): void => {
      let p = from;
      const next = (): number => log[p++]!;
      const add = (row: number[], v: number): void => { row[v] = (row[v] ?? 0) + 1; };
      everPaid.fill(0);
      for (let k = 0; k < turns; k++) {
        for (const s of kinds) seenSum[s][k] += next();
        // `| 0`: a count, and said to be one: it picks the row that is written to (CodeQL's prototype-pollution rule reads an unnamed index as any string).
        if (liOn) { const nLands = next() | 0, nCast = next() | 0; add(liLands[k]!, nLands); add(liCast[k]!, nCast); add((liJoint[k]![nLands] ??= []), nCast); }
        add(plainRows[k]!, next());
        if (dnOn) { const code = next(); if (code === 1) dnRows.a[k]!++; else if (code === 2) dnRows.b[k]!++; else if (code >= 3) { dnRows.c[k]!++; if (code === 4) dnRows.cmd[k]!++; } }
        if (hmOn) { const a = next(), q = next(); if (a > 0) hmRows.answer[k]!++; if (q > 0) hmRows.protection[k]!++; add(hmRows.answerCount[k]!, a); add(hmRows.protectionCount[k]!, q); }
        if (opts.cardsAvailable !== undefined) add(availRows[k]!, next());
        const made = next();
        manaAt[k]!.push(made);
        for (let e = next(); e >= 0; e = next()) fastFirst.get(extras[e]!.name)![k]!++;
        const affordable = next();
        heldIdx = [];
        for (let n = next(); n > 0; n--) {
          const x = next(), i = x >> 1;
          heldIdx.push(i);
          const cell = rowAt[i]! + k;
          heldN[cell]!++;
          if (priceOf[i]! <= made) hitN[cell]!++;
          if ((x & 1) === 1) { castN[cell]!++; everPaid[i] = 1; }
        }
        payableShareAt[k]!.push(nonlands.length > 0 ? affordable / nonlands.length : 0);
        if (psbOn) { const n = nonlands.length, a20 = 20 * affordable; psBins[k]![n > 0 ? (a20 - (a20 % n)) / n : 0]!++; }
      }
      if (ncOn) tallyNever();
    };
    /** The game ends its last main phase, after which nothing of it is counted: it is kept for the other arm if no held instant has reached the hand. Under `check` the hold-up arm holds its own notes to the greedy arm's. */
    const noteEnd = (): void => {
      if (!heldMode) { if (noting) share!.at[t] = noteFrom; else logN = noteFrom; noting = false; return; }
      const at = share!.at[t]!;
      if ((at >= 0) !== noting) throw new Error(`legacy: a held instant reached the hand in one arm of game ${t} and not in the other`);
      if (noting) for (let k = noteFrom; k < logN; k++) if (log[k] !== log[at + k - noteFrom]) throw new Error(`legacy: game ${t} holds no held instant and the arms count it differently (note ${k - noteFrom}: greedy ${log[at + k - noteFrom]}, hold-up ${log[k]})`);
      logN = noteFrom; noting = false;
    };
    let noteFrom = 0;
    // TEST HOOK (`zoneCheck`): the sink is made once and set for each game that starts with the check on (the trial loop).
    let zoneSink: TurnHooks["sink"] = null;
    {
      const same = (name: string, got: readonly unknown[], want: readonly unknown[]): void => {
        if (got.length !== want.length || got.some((x, i) => x !== want[i])) throw new Error(`legacy: the ${name} view (${got.length}) is not what the battlefield derives (${want.length}) at T${game.turn} step ${game.step}`);
      };
      zoneSink = (kind): void => {
        zoneCheck.checked++;
        zoneCheck.board = game.battlefield;
        const d = deriveViews(game.battlefield);
        same("lands", lands, d.lands);
        // With tokens the permanents are counted in another order, and asked by their number (`checkRows`).
        if (game.tokens.length === 0) same("perms", perms, d.perms);
        if (tokenCheck.on) checkRows();
        same("rocks", rocks, d.rocks); same("dorks", dorks, d.dorks);
        same("bonuses", bonuses, d.bonuses); same("landfalls", landfalls, d.landfalls); same("statics", statics, d.statics); same("castTrigs", castTrigs, d.castTrigs);
        const seen = new Set<DeckSlot>();
        const put = (c: DeckSlot, zone: string): void => {
          if (seen.has(c)) throw new Error(`legacy: ${c.name} is in two zones (one is ${zone}) at T${game.turn} step ${game.step}`);
          if (!deckSet.has(c) && !extras.includes(c)) throw new Error(`legacy: ${c.name} in ${zone} is no card of the deck`);
          seen.add(c);
        };
        for (const c of game.library) put(c, "the library");
        for (const c of game.hand) put(c, lent.has(c) ? "exile, to be played" : "the hand");
        // EVERY CARD WE MAY PLAY OUT OF EXILE WAITS, and none past its last turn.
        for (const [c, last] of lent) { zoneCheck.lent++; if (!game.hand.includes(c) || last < game.turn) throw new Error(`legacy: ${c.name} may be played from exile until T${last} and is ${game.hand.includes(c) ? "still there" : "gone"} at T${game.turn} step ${game.step}`); }
        for (const c of game.command) put(c, "the command zone");
        for (const p of game.battlefield) if (p.card !== null) put(p.card, "the battlefield");
        for (const c of game.graveyard) put(c, "the graveyard");
        for (const c of game.exile) put(c, "exile");
        // EXACT: every card of the deck is in exactly one zone.
        let gone = 0;
        for (const c of slots) if (!seen.has(c)) gone++;
        if (gone !== 0) throw new Error(`legacy: ${gone} cards of the deck are in no zone at T${game.turn} step ${game.step}`);
        if (kind === EV_STEP_BEGIN && game.turn === 1 && game.step === Step.Untap) {
          zoneCheck.opening++;
          // What the clauses leave to themselves is not there as a game begins. (`dueMana` is paid in the phase it is promised in, and `paidNow` is taken back as its clause is done: no reset of theirs.)
          if (keptTop !== null || shownNow !== null || paidNow !== 0 || dueMana !== 0 || bound.length + boundNow.size !== 0) throw new Error(`legacy: game ${t} begins with what the one before it left`);
        }
        if (game.graveyard.length > zoneCheck.graveyard) zoneCheck.graveyard = game.graveyard.length;
      };
    }
    hooks.handlers[Step.Main1] = (): void => {
      // The trigger resolves before anything of the phase is done: we get priority as it begins (CR 505.1a, 603.3).
      if (firstMainOn) { emit(EV_FIRST_MAIN, null); if ((stk.pendN | stk.sbaDirty) !== 0) priority(stk, stackHooks); }
      mainPhase(); castMana = NO_CAST_MANA; addPool = NO_POOL; productionNow = ZERO; dropExtra = NO_FN; putLand = NO_FN1; extraLandAsked = false; boardChanged = NO_FN; if (ncOn && game.turn === turns) tallyNever(); if (share !== undefined && game.turn === turns) noteEnd(); };
    // THE TRIAL LOOP: one game. It sets the game's state (the `let`s above) in the order the game always set it up, then plays the turns.
    if (heldMode && share !== undefined) logN = share.end;
    for (t = 0; t < trials; t++) {
      // The greedy arm's own game (`SharedGames`): counted from its notes, not played.
      if (heldMode && share !== undefined && !share.check && share.at[t]! >= 0) { replay(share.at[t]!); continue; }
      if (rec) { if (t > 0) flushE2(t - 1); dnMemo.clear(); hmMemo.clear(); }
      if (ccOn) { if (t > 0) flushCc(t - 1); dnMemo.clear(); hmMemo.clear(); }
      if (runRand === undefined) { const st = (opts.streamsFor ?? gameStreams)(seed0, t); gameRand = st.game; policyRand = st.policy; }
      choices.newGame();
      if (contentIds.size > 30_000) { contentIds.clear(); idEpoch++; dnMemo.clear(); hmMemo.clear(); }
      // EVERY GAME MULLIGANS (owner 2026-10-06: "if we do not account for mulligans we are making our
      // goldfishing worse"): keep 2-4 lands and a play by turn 3 (`keepsHand`). The first mulligan is
      // FREE -- a fresh seven, nothing bottomed (CR 103.5c) -- the second goes to six, London-style:
      // bottom a land from five or more, else the dearest spell, and that six is kept whatever it holds
      // (`mulligan.ts`'s shape, owner 2026-08-23).
      resetGame(game);
      budget.game = 0;
      resetStack(stk);
      game.library = shuffled();
      game.hand = game.library.splice(0, 7);
      seeOff(game.hand);
      // 1 when this game took the second mulligan and bottomed a card (`cardsAvailableBottomed`).
      let bottomed = 0;
      if (opts.mulligan !== false && !keeps(game.hand)) {
        game.library = shuffled();
        game.hand = game.library.splice(0, 7);
        seeOff(game.hand);
        if (!keeps(game.hand)) {
          game.library = shuffled();
          game.hand = game.library.splice(0, 7);
          seeOff(game.hand);
          game.library.push(...game.hand.splice(choices.discardIndex(game.hand), 1));
          bottomed = 1;
        }
      }
      if (opts.observeOpen) opts.observeOpen({ trial: t, hand: game.hand.map((c) => c.name), library: game.library.map((c) => c.name) });
      drawn = new Set<string>();
      // THE PRICED CELLS THIS GAME HOLDS (#2004): the counting slot of every priced name it has seen, and of every commander, ascending (the order the cells were always walked in).
      isHeld.fill(0);
      heldIdx = [];
      for (let i = 0; i < priced.length; i++) if (countsForByCard[i] && i >= nonlands.length) holdCell(i);
      for (const c of game.hand) saw(c);
      seenNow = { land: 0, cheap: 0, dear: 0 };
      for (const c of game.hand) { seenNow[kindOf(c)]++; isNew(c); }
      avail = game.hand.length;
      again = 0;
      landsSeen = game.hand.filter((c) => c.isLand).length; landsPlayed = 0; landsDiscarded = 0;
      // The priced names `byCardCastable`'s cell has been a hit for in this game (`neverCastable`).
      everPaid.fill(0);
      if (opts.cardsAvailable === "perGame") availBottomed.push(bottomed);
      // A COMMANDER THAT MAKES MANA STARTS IN HAND, because the command zone is not the library: it is
      // available every game with no draw, which makes it the most reliable accelerant a deck has, and
      // rule 3 was never able to cast it (roadmap O1). 6 of the 71 decks have one and every one was
      // priced at zero. It is NOT shuffled in -- that would both dilute the draw and pretend it can be
      // drawn (CR 903.6, the rule `alsoPrice` already exists for) -- and it keeps its own priced row.
      for (const e of extras) if (isExtraAccel(e)) game.hand.push(e); else game.command.push(e);
      startedAt = new Set<string>();
      plainCount = 0;
      cmdCast = new Set<DeckSlot>();
      if (taxed.size !== 0) untax();
      if (cutMoved !== 0 || cutTax.size !== 0) uncut();
      if (yardOn) { backAt.clear(); aimed.length = 0; aimNow = null; }
      disp.reset(); endDrawN = 0; tokenN = 0; tokenMana = 0; tokenSources = null; offered = 0; tokensRun = 0; tokensIn = -1; tokenTurn = -1; mainOver = false; blessed = false; sawTen = false; gainedNow = 0; lostNow = 0; lifeThen = START_LIFE; leftYard = false; bound = []; keptTop = null; shownNow = null; enteredNow.length = 0; diedNow.length = 0; countedNow.length = 0;
      if (tokenCheck.on) { tokenCheck.made = 0; tokenCheck.left = 0; }
      drawCarry = (t + 0.5) / trials;
      hmPredicted = null; lateTold = -1; castSeen.clear(); lent.clear();
      lands = [];
      policyEnv.lands = lands;
      landsReadAt = -1;
      landsRead = undefined;
      perms = [];
      scaleLive = 0;
      scaleStanding.length = 0;
      scaleAcc.length = 0;
      permsReal = 0;
      noGates = boardGates.length === 0;
      proxied = new Set<DeckSlot>();
      rocks = [];
      dorks = [];
      bonuses = [];
      landfalls = [];
      statics = [];
      castTrigs = [];
      acts = [];
      heldSeen = 0;
      if (share !== undefined && (!heldMode || share.check)) { noteFrom = logN; noting = !game.hand.some((c) => heldInstants.has(c)); }
      castMana = NO_CAST_MANA;
      lfResolved = 0;
      lfGoneTurn = -1;
      libraryLost = false;
      lifeLost = false;
      drewLand = false;
      hooks.sink = zoneCheck.on ? zoneSink : null;
      for (let turn = 1; turn <= turns; turn++) playRound(game, hooks, turn);
      if (game.life < sbaStats.lowestLife) sbaStats.lowestLife = game.life;
    }
    if (share !== undefined && !heldMode) share.end = logN;
  }

  if (trials > 0) flushE2(trials - 1);
  if (trials > 0) flushCc(trials - 1);
  writeRows();

  // OVER THE TRIALS THAT HELD THE CARD, never over every trial. A zero denominator reads 0 and
  // `castability.ts` refuses it on the count rather than on the value.
  const rate = (name: string, hits: readonly number[]): number[] =>
    hits.map((h, i) => { const d = heldHits.get(name)![i]; return d === 0 ? 0 : h / d; });
  const byCard = new Map<string, number[]>();
  for (const [name, hits] of byCardHits) byCard.set(name, rate(name, hits));
  const byCardCastable = new Map<string, number[]>();
  for (const [name, hits] of byCardCastHits) byCardCastable.set(name, rate(name, hits));
  // CUMULATIVE: by turn t, not on it.
  const fastStart = new Map<string, number[]>();
  for (const [name, first] of fastFirst) {
    let n = 0;
    fastStart.set(name, first.map((c) => (n += c) / trials));
  }
  const seenShare = Object.fromEntries(kinds.map((k) => [k, seenSum[k].map((n) => copies[k] > 0 ? n / trials / copies[k] : 0)])) as Record<SeenKind, number[]>;
  pipsCheck.on = pipsWas;
  return {
    trials, turns, manaAt, payableShareAt, byCard, byCardCastable, byCardHeld: heldHits, fastStart, seenShare, killTurns,
    ...(psbOn ? { payableShareBins: psBins } : {}),
    ...(opts.cardsAvailable !== undefined ? { cardsAvailable: availRows.map((row) => Array.from(row, (n) => n ?? 0)) } : {}),
    ...(opts.cardsAvailable === "perGame" ? { cardsAvailableGames: availGames, cardsAvailableBottomed: availBottomed } : {}),
    ...(opts.cardsAvailable !== undefined && opts.cardsAgain === true ? { cardsAvailableAgain: againGames } : {}),
    ...(dnOn ? { doNothing: { nothingPayable: dnRows.a, onlyHeldPayable: dnRows.b, residual: dnRows.c, residualCommander: dnRows.cmd } } : {}),
    ...(opts.doNothing === "perGame" ? { doNothingGames: dnGames, doNothingPayable: dnPay, doNothingHeld: dnHeld, doNothingOther: dnOther } : {}),
    ...(hmOn ? { heldManaUp: { answer: hmRows.answer, protection: hmRows.protection, answerCount: hmRows.answerCount.map((r) => Array.from(r, (n) => n ?? 0)), protectionCount: hmRows.protectionCount.map((r) => Array.from(r, (n) => n ?? 0)) } } : {}),
    ...(opts.heldManaUp === "perGame" ? { heldManaUpGames: hmGames } : {}),
    ...(liOn ? { landsInHand: { lands: liLands.map((r) => Array.from(r, (n) => n ?? 0)), castable: liCast.map((r) => Array.from(r, (n) => n ?? 0)), joint: liJoint.map((rows) => Array.from(rows, (r) => Array.from(r ?? [], (n) => n ?? 0))) } } : {}),
    ...(opts.landsInHand === "perGame" ? { landsInHandGames: liGames } : {}),
    ...(ncOn ? { neverCastable: { names: ncOrder.map((i) => priced[i]!.name), seen: ncOrder.map((i) => ncSeen[i]!), never: ncOrder.map((i) => ncNever[i]!), perDeck: Array.from(ncPerDeck, (n) => n ?? 0), unpriced: priced.filter((s, i) => countsForByCard[i] && s.cost === null && (opts.forceName === undefined || s.name === opts.forceName)).map((s) => s.name) } } : {}),
    ...(opts.neverCastable === "perGame" ? { neverCastableGames: ncGames } : {}),
    plainCast: plainRows.map((row) => Array.from(row, (n) => n ?? 0)),
    ...(heldMode ? { underReserved: urRows } : {}),
    ...(heldMode && opts.doNothing === "perGame" ? { underReservedGames: urGames, firstHeldTurn: fhTurn, firstHeldSeen: fsTurn } : {}),
    ...(unreadMark ? { unread: unreadMark } : {}),
    ...(unhandledFields ?? {}),
  };
}
