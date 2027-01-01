/** THE FORK'S OWN TYPES (rebuild unit D, #1993). Until D the fork's options and result were `SimulateOptions` and `SimulateResult` of `goldfish.ts` with the options-on fields in them. D deleted those fields from the frozen `simulate` (nothing frozen reaches them), so the fork declares what it takes and returns here:
 *  the frozen types, plus the answer names, the five counters and the two falsifier hooks it reads, and the fields it adds to the result and to the per-turn view. `castPlainSpells`, `xAsOne` and `discardToSeven` are not options of the fork at all: it has them folded in as true. */
import type { UnhandledRow } from "./unhandled.js";
import type { SimulateOptions, SimulateResult, TurnView } from "../../goldfish.js";

/** What `observe` sees of one turn: the frozen view and what the plain step adds. */
export interface LegacyTurnView extends TurnView {
  /** THE COMMANDERS CAST FROM THE COMMAND ZONE THIS TURN (unit 4.5e), by name. The array is handed over EMPTY when the view is observed (before the plain step) and the plain step fills it later in the same turn, so an observer reads it after the trial; it exists only under `observe`, no product-path cost. */
  commandersCast: string[];
  /** The names of the lands on the battlefield, in the order they were played (a land that entered tapped this turn is among them). */
  landNames: readonly string[];
  /** E5b T6 (counting only): the names of every card that has reached the hand this game (the kept opening hand, each draw and tutor), as the engine's own `drawn` set stands at this observe: the LIVE set, read at the call and not kept. A commander in the command zone is not in it. */
  drawn: ReadonlySet<string>;
  /** The lands among `sources`, each by name: the mana it taps for this turn and its colour mask (`colorMask`). A land that entered tapped, or makes none, is not here. */
  landSources: readonly { name: string; mana: number; colors: number }[];
}

/** The options the fork reads beyond the frozen `simulate`'s. The answer names are required: the fork holds answers and protection spells and casts the rest. */
export interface OptionsOnOptions {
  /** The names of the protection spells (`sim/held-answers.ts`; D1 P6), required (the fork always plays plain spells): held like an answer, and kept apart from the answers because the do-nothing series count them together but tell them apart. */
  protection: ReadonlySet<string>;
  /** The names of the cards that carry an answer kind (`sim/held-answers.ts`'s `answerNames`), required. Only an instant or a sorcery among them is held; a permanent is cast as a permanent. */
  answers: ReadonlySet<string>;
  /** CARDS AVAILABLE PER TURN (rebuild unit 4.3, #1968; spec D1 3.1). COUNTING ONLY: no random number is drawn and nothing in the game changes, so with the option absent the result has neither field and every other output is byte for byte what it was.
   *  `"histogram"` fills `SimulateResult.cardsAvailable`; `"perGame"` fills it and `cardsAvailableGames` too. */
  cardsAvailable?: "histogram" | "perGame";
  /** With `cardsAvailable`: also fill `cardsAvailableAgain`. Counting only; an option of its own, so a result without it is byte for byte what it was. */
  cardsAgain?: boolean;
  /** DO-NOTHING TURNS (rebuild unit 4.4, #1971; spec D1 3.4). COUNTING ONLY, like `cardsAvailable`: no random number is drawn and nothing in the game changes, so with the option absent the result has none of its fields and every other output is byte for byte what it was.
   *  The fork always plays plain spells, so it always has the turn's ledger to ask what is payable. `"histogram"` fills `SimulateResult.doNothing`; `"perGame"` fills it and the per-game fields too. */
  doNothing?: "histogram" | "perGame";
  /** INTERACTION HELD WITH MANA UP (rebuild unit 4.5, #1975; spec D1 3.5). COUNTING ONLY, like `doNothing`: no random number is drawn and nothing in the game changes, so with the option absent the result has none of its fields and every other output is byte for byte what it was.
   *  The fork always has the turn's ledger to ask. `"histogram"` fills `SimulateResult.heldManaUp`; `"perGame"` fills it and `heldManaUpGames` too. */
  heldManaUp?: "histogram" | "perGame";
  /** LANDS IN HAND AGAINST CASTABLE SPELLS (rebuild unit 4.5c, #1979; spec D1 3.7). COUNTING ONLY, like `doNothing`: no random number is drawn and nothing in the game changes, so with the option absent the result has none of its fields and every other output is byte for byte what it was.
   *  The fork always has the turn's ledger (C(T) asks it, through the same `payableAtOpen` the do-nothing series read). `"histogram"` fills `SimulateResult.landsInHand`; `"perGame"` fills it and `landsInHandGames` too. */
  landsInHand?: "histogram" | "perGame";
  /** CARDS NEVER CASTABLE BY THE LAST PRICED TURN (rebuild unit 4.5c, #1979; spec D1 3.8). COUNTING ONLY, like `landsInHand`; the per-turn test is `byCardCastable`'s own (the cell it counts), so a held answer is priced like any card.
   *  The fork always plays plain spells. `"histogram"` fills `SimulateResult.neverCastable`; `"perGame"` fills it and `neverCastableGames` too. */
  neverCastable?: "histogram" | "perGame";
  /** THE UNREAD-SEMANTICS FALSIFIER'S HOOK (unit 4.5d, `sim-unread.ts`), off in every product call: in the fork an unread card is read as a vanilla card unless this is set, which reads it as it was before the unit -- by its printed text and fields -- instead of as a vanilla card (`unreadVanilla`), so the instrument can pair a run with a run and name what the semantics moved. */
  unreadAsPrinted?: boolean;
  /** 4.8a: PAYABLE SHARE IN 5% BINS. COUNTING ONLY (nothing drawn, nothing changes); absent, the result has no `payableShareBins` and every byte is what it was. Fills `SimulateResult.payableShareBins`. */
  payableShareBins?: boolean;
  /** E5c (#1993; E5c-2): REPORT THE NOT-RUN LIST. With it the result carries `unhandled` and `needsOpponents`, computed once per run from each card's own `CardTags.units` (`unhandled.ts`): the build and the browser's Worker pass the same DeckCards and get the same rows. The sim reads no Mongo. Without it, neither field. Changes nothing else. */
  reportUnhandled?: boolean;
}

/** The fields the fork adds to the frozen result. */
export interface OptionsOnResult {
  /** PRESENT IN EVERY RESULT OF THE FORK (it always plays plain spells). Per turn (`[turn - 1]`), the distribution over games of the plain spells cast BY THAT TURN (cumulative), the ones the `"held"` arm casts at the end step between that turn and our next among them (the last turn has none, so its row is its main phase only): `[k]` is the number of games in which exactly k had been cast, so the row sums to
   *  `trials`, the last entry is the most any game had cast by then (its count is never zero) and P(at least k by T) is the tail sum over `trials`. JSON-safe. */
  plainCast?: number[][];
  /** PRESENT ONLY UNDER `holdUp: "held"` (H1). Per priced turn (`[turn - 1]`), the number of games whose main phase was UNDER-RESERVED: a held instant was in hand at a decision and the untapped whole sources could pay none of them, so the reserve was empty. */
  underReserved?: number[];
  /** PRESENT ONLY UNDER `holdUp: "held"` WITH `doNothing: "perGame"`. `[turn - 1][trial]`: 1 when that game's turn was under-reserved, else 0. */
  underReservedGames?: number[][];
  /** PRESENT ONLY UNDER `holdUp: "held"` WITH `doNothing: "perGame"`. `[trial]`: the first priced turn (1-based) whose main phase ended with a held INSTANT in hand (the card that reserves mana), or 0 when no turn through the horizon did. An answer that was in hand at a decision and left it before the phase ended (Faithless Looting) is not in it: the identity with greedy reads `firstHeldSeen`. */
  firstHeldTurn?: number[];
  /** PRESENT WITH `firstHeldTurn`. `[trial]`: the first turn on which a held INSTANT was in hand as the main phase opened, at one of its decisions or as it ended, or 0; never later than `firstHeldTurn`. Before that turn the hold-up arm's reserve is empty at every decision, so its game is greedy's game (spec 2.7, D1 3.4 F1's identity, `sim/hold-identity.ts`). */
  firstHeldSeen?: number[];
  /** PRESENT ONLY WITH AN UNREAD CARD (the fork always plays plain spells) (`DeckCard.tags` null; rebuild unit 4.5d, spec D1 P16). `cards`: the name of every unread card of the deck and of the priced commanders, in code-unit order; each was played as a vanilla card. `landsByType`: those of them that are lands with a basic
   *  land type, which tapped for one mana of the colours of their types (CR 305.6); an unread land not named there makes no mana. The field is absent from a result with no unread card. */
  unread?: { cards: string[]; landsByType: string[] };
  /** PRESENT ONLY WITH `reportUnhandled` (E5c). One row per PRINTED ABILITY (a clause) the tagger read and the engine does not run yet, by card in code-unit order and then clause index: `sentence` is the whole clause text, `reason` the census's, `engine: no handler (E5b)`, `declined: ...` (the engine can run it, the pilot never uses it) or a `derive:` reason (`derive: refused-trigger`, `derive: unclaimed` per clause; `derive: unknownTriggers` / `derive: unclaimed` as a CARD-LEVEL row at `clause` -1 with an empty `sentence`), `class` benefit / drawback / unknown. Each such clause stays named and does nothing. */
  unhandled?: UnhandledRow[];
  /** PRESENT ONLY WITH `reportUnhandled` (E5c). The clauses whose every trigger waits for an opponent's action and that have no other gap: a seat fact, not a reading gap. Same row shape and order as `unhandled`. */
  needsOpponents?: UnhandledRow[];
  /** PRESENT ONLY WITH `payableShareBins` (4.8a). Per priced turn (`[turn - 1]`), 21 integer game counts: `[b]` the games whose `payableShareAt` was in [b/20, (b+1)/20), b = floor(20 * affordable / nonlands), bin 20 = every nonland payable. Integer arithmetic, so a share on a bin edge is in the bin it starts. The row sums to `trials`. The same colour-blind share as `payableShareAt`: it is payable, not castable (C10). */
  payableShareBins?: number[][];
  /** PRESENT ONLY WITH `cardsAvailable`. Per priced turn (`[turn - 1]`), the distribution over games of the DIFFERENT card copies that have reached the hand by the END of that turn (cumulative; a copy counts once a game, however often it comes back to the hand; a card cast, discarded at cleanup or put onto the battlefield still counts): the kept
   *  opening hand after its bottoming, the draw step, draw spells and engines, and tutored cards. The commander is never counted. `[k]` is the number of games with exactly k, so the row sums to `trials`. The end-step share of an engine's draw belongs to the turn it
   *  is an end step of, so it is counted at T although `discardToSeven` pays it at the top of T + 1; without that option the frozen path pays it with the next upkeep and it is counted when paid. JSON-safe. */
  cardsAvailable?: number[][];
  /** PRESENT ONLY WITH `cardsAvailable: "perGame"`. `[turn - 1][trial]`: the same quantity per game, for a paired comparison. */
  cardsAvailableGames?: number[][];
  /** PRESENT ONLY WITH `cardsAgain`. `[turn - 1][trial]`: how often a copy that had reached the hand before did so again by then (put back on the library and drawn, returned from the graveyard). With `cardsAvailableGames` it is every card that came to the hand. */
  cardsAvailableAgain?: number[][];
  /** PRESENT ONLY WITH `cardsAvailable: "perGame"`. Per trial: 1 when the game took the second mulligan and bottomed a card (its hand went to six), else 0 -- the `b` of falsifier F1, 7 + T - b. */
  cardsAvailableBottomed?: number[];
  /** PRESENT ONLY WITH `doNothing` (spec D1 3.4). Per priced turn (`[turn - 1]`), the GAMES in which the profile did nothing that turn -- cast no spell (accelerant, ritual, fixer, draw or tutor, plain, investment) and activated nothing the sim reads; tapping for mana is not an activation and the land drop is not a play -- in exactly one of three disjoint series.
   *  `nothingPayable` (a): after the land drop and before anything was cast, no card in hand (lands excluded), no commander and no activation was payable. `onlyHeldPayable` (b): something was payable and every payable thing was a held answer or protection. `residual` (c): the rest -- a policy gap (the commander payable and not cast was this series until unit 4.5e; the plain step now casts a payable commander, so `residualCommander` is 0 -- measured 0 of 16,620,000 game-turns), which `doNothingOther` names. ONE KIND OF IT IS NO GAP: a turn that casts and uses nothing, where a wheel (a card or an ability, `wheels.ts`) was payable and nothing else was, kept it on purpose. It is counted in `residual`, for it is a turn that did nothing and could have, and `doNothingOther` has no entry for it. With a held card payable beside the wheel the turn is (b).
   *  `residualCommander` is the part of `residual` where the commander is the ONLY payable thing that is not held. PAYABLE is the whole cost, colours included, from the turn's untapped sources through the ledger, each thing read alone; a NON-held thing only from the mana the profile may spend (hold-up-2, owner 2026-11-29); a held thing per `HELD_PAYS_FROM_RESERVE`. JSON-safe. */
  doNothing?: { nothingPayable: number[]; onlyHeldPayable: number[]; residual: number[]; residualCommander: number[] };
  /** PRESENT ONLY WITH `doNothing: "perGame"`. `[turn - 1][trial]`: 0 = played (not a do-nothing turn), 1 = series (a), 2 = (b), 3 = (c). */
  doNothingGames?: number[][];
  /** PRESENT ONLY WITH `doNothing: "perGame"`. `[turn - 1][trial]`: 1 when anything at all was payable by the definition above (a card, the commander, an activation; a held card counts), else 0: the figure of 3.7's "P(any payable)" and of F3. */
  doNothingPayable?: number[][];
  /** PRESENT ONLY WITH `doNothing: "perGame"`. `[turn - 1][trial]`: what a HELD card was payable at the turn's open, alone (the same test as series (b)): bit 1 = an answer, bit 2 = protection, bits 4 and 8 the same on the untapped permanents alone (landfall mana floats and is gone by the end of the turn). Splits series (b) by kind for the identity of 3.5. */
  doNothingHeld?: number[][];
  /** PRESENT ONLY WITH `heldManaUp` (spec D1 3.5). Per priced turn (`[turn - 1]`), at the END of your own turn -- after every cast of the turn, in the hand the cleanup leaves (CR 514.1: the end-step draw first, then the cut to seven) -- over games:
   *  `answer` = games whose hand holds at least one ANSWER (an instant or sorcery in `answers`; a permanent in `answers` is cast as a permanent and is not held) whose whole cost, colours included, is payable from the mana still untapped; `answerCount[turn - 1][k]` = games with exactly k such answers, each priced alone (the shape of `plainCast`).
   *  `protection` and `protectionCount`: the same for protection, its own group (P6). PAYABLE is exact: the turn's own ledger (`turnPayable`) accepts the turn's actual paid steps, in order, with the card as one more step on the board as it stands; the reserve counts for it (`HELD_PAYS_FROM_RESERVE`); floating mana is gone (CR 106.4): ritual mana, an investment's refund and landfall mana pay nothing. Speed-blind and target-ignored. JSON-safe. */
  heldManaUp?: { answer: number[]; protection: number[]; answerCount: number[][]; protectionCount: number[][] };
  /** PRESENT ONLY WITH `heldManaUp: "perGame"`. `[turn - 1][trial]`: `answer` and `protection` the flags (0/1), `answerCount` and `protectionCount` the counts, `answerInHand` and `protectionInHand` the held cards of that kind in the end-of-turn hand whether payable or not (the identity: held with mana up implies in hand), `standingKept` (needs `doNothing`, else 0) bit 1 / bit 2: an answer / a protection card that was payable at the turn's open on standing mana is still in the hand after the cleanup (a do-nothing turn spent nothing, so it must then be counted: the identity of 3.5). */
  heldManaUpGames?: { answer: number[][]; protection: number[][]; answerCount: number[][]; protectionCount: number[][]; answerInHand: number[][]; protectionInHand: number[][]; standingKept: number[][] };
  /** PRESENT ONLY WITH `landsInHand` (spec D1 3.7). Per priced turn (`[turn - 1]`), counted AFTER the opening land drop and BEFORE anything is cast (under plain casting a turn whose drop was unused plays a land that reaches the hand later in the turn -- `lateDrop`, CR 305.1 -- and that land is on the board for the NEXT turn's count, not in this one's), over games: `lands[T][j]` the games with j lands in hand (a land a land-to-hand spell fetched is a real card of the hand, owner 2026-12-06); `castable[T][c]` the games with c payable cards -- nonland hand cards (a held card too, priced like any), plus each commander in the command zone -- by `payableAtOpen`, the SAME test series (a) of `doNothing` reads, so a ritual that is not payable alone and an activation are not cards of it; `joint[T][j][c]` both. JSON-safe. */
  landsInHand?: { lands: number[][]; castable: number[][]; joint: number[][][] };
  /** PRESENT ONLY WITH `landsInHand: "perGame"`. `[turn - 1][trial]`: `lands` and `castable` as above; `activations` the engine and investment activations `payableAtOpen` calls payable and the cards cycled that turn (they are not cards payable to cast, so series (a) is `castable + activations = 0` and no play); and the conservation ledger of falsifier F2 at the same moment -- `seen` every land that has reached the hand (kept hand, draws, tutors, land-to-hand spells; a land put straight onto the battlefield, and a mulligan's bottomed card, never), `played` the land drops, `discarded` the lands discarded (cut at cleanup, cycled, or given up for an effect or a cost): seen = lands + played + discarded. */
  landsInHandGames?: { lands: number[][]; castable: number[][]; activations: number[][]; seen: number[][]; played: number[][]; discarded: number[][] };
  /** PRESENT ONLY WITH `neverCastable` (spec D1 3.8). Per priced card name (`names[i]`): `seen[i]` the games that saw it by the last priced turn, `never[i]` those in which `byCardCastable`'s cell was a hit on no turn from the one it was seen (a card with no cost is not counted: see `unpriced`). A commander is seen from the start. `perDeck[k]` the games that ended with exactly k distinct seen cards in that state. A card with NO COST has no mana cost and is cast only without paying it (suspend, cascade and the like: Ancestral Vision), which this sim does not model, so it is left out of all three and listed in `unpriced` by name: reading it as never castable would be a guess. JSON-safe. */
  neverCastable?: { names: string[]; seen: number[]; never: number[]; perDeck: number[]; unpriced: string[] };
  /** PRESENT ONLY WITH `neverCastable: "perGame"`. Per trial, the number of distinct seen cards that game ended never-payable (the `perDeck` value). */
  neverCastableGames?: number[];
  /** PRESENT ONLY WITH `doNothing: "perGame"`. Every do-nothing turn of series (c) in which something OTHER than the commander was payable and not held, a policy gap: the trial, the turn and the cards (an activation is `Name (activation)`). */
  doNothingOther?: { trial: number; turn: number; cards: string[] }[];
}

export type LegacyResult = SimulateResult & OptionsOnResult;
/** The frozen options less what the fork folded in or deleted (`combatTo`, `pooled`) and `gates` (the gate weigher of the deleted draw extractor), the per-turn view widened, plus `OptionsOnOptions`. */
export type LegacyBaseOptions = Omit<SimulateOptions, "combatTo" | "pooled" | "observe" | "gates"> & { observe?: (view: LegacyTurnView) => void } & OptionsOnOptions;
