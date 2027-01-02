/** THE CLAUSE EXECUTOR (spec 2.4, 2.5, E5b T2; #1993): runs a compiled `ClauseDef` step by step, in printed order (CR 608.2c). Each step emits its own event as it happens (`ExecEnv`); the triggers those events cause WAIT (CR 603.3) and go on the stack
 *  after the resolving spell or ability finishes: this module never touches the stack.
 *
 *  T2 RUNS: draw, discard, search + put / return (to the hand or the battlefield), reveal, shuffle, scry, surveil. T3 ADDS: sacrifice (mandatory, of the source or of a class of our permanents), add-counter (on the source or on each of a class), gain-life, lose-life (ours) and mill.
 *  ANY OTHER OP (untap, add-mana, a `create` with no mark of `tokens.ts`) IS NOT RUN, and a clause holding one is not run at all (`unrunnable`): never half a clause. That clause stays on the not-run list exactly as today. add-mana waits for E2's pool (the mana ledger is frozen).
 *
 *  A RUN of consecutive `may` steps is ONE choice, made at resolution (CR 603.5; CR 608.2d): "you may A and B" makes B optional too (owner ruling #1214), so the grammar marks every step after the "you may". The policy says YES to a run whose steps are all benefit verbs (`BENEFIT_VERBS`, unit-gaps.ts;
 *  a `reveal` is no action that costs anything, so it rides along); a run holding anything else (a discard, a sacrifice, a life payment) is not run at all: `step: may`, until CF2's if-did says what the choice is for. A NO (`ExecEnv.may`) skips the run's steps and the steps after it still run.
 *  CEILING: the run's yes is unconditional (a benefit is always taken); no state is read, so a may-search that would thin a library the deck needs, or a may-draw at one card left, still says yes.
 *  A SHUFFLE (CR 701.24a) mixes the library where a look or a put has left a card on top or on the bottom since it was last in random order (`ExecEnv.shuffle`), and draws no random number otherwise: a library nobody arranged is random as it lies.
 *  CEILING: the card a mulligan put on the bottom stays there through a search where nothing else was arranged, and a shuffle we may make with no search before it (Ponder) leaves the order alone, for the cards put there were put for a reason; it emits its event.
 *  A SEARCH FOR UP TO N LANDS (E5b-F2; CR 701.23a, 701.23b) finds up to N, chosen by the land policy (`ExecEnv.searchN`), and the one put after it moves them all (CR 608.2c). Searches for several cards that are not lands are not run.
 *  A SPLIT PUT (Cultivate, Kodama's Reach: "put one onto the battlefield tapped and the other into your hand"; E5b-F2, CR 608.2c) is a search for two with two puts, one to each place: the land policy's card for the hand goes by the put that says hand, its other card by the put that says battlefield, whichever is written first (the same split `policy.chooseFetched(names, 1)` makes for the old fetch-spell branch). A search that finds one card puts it onto the battlefield.
 *  AN ADDITIONAL LAND PLAY (E5b-F4 T7; CR 305.2, 305.2a, 611.2a) raises the turn's land plays by its amount (`ExecEnv.extraLand`), a benefit run like any other `may`. The allowance ends with the turn (the engine's turn start resets it, CR 514.2), and the land is played by the land-drop policy.
 *  A LAND CARD PUT FROM THE HAND (E5b-F4 T5; CR 305.4: putting a land onto the battlefield is not playing it) moves one land card out of the hand (`ExecEnv.putFromHand`), the land-drop policy's own pick; the turn's land plays are untouched.
 *  CARDS PUT FROM THE HAND ONTO THE LIBRARY (E5b-F5 T4b; CR 401.4: the owner arranges cards put in one position at once) take their count (`amount`) from the hand, each chosen as the cleanup discard chooses (`ExecEnv.putOnLibrary`), and go on top or on the bottom as `position` says; "top or bottom" (Dream Cache) is the bottom, as the cards the hand can best spare are not wanted again. A spell or a trigger runs it; no class, no target, no search before it.
 *  A "CHOOSE ONE" (E5b-F7 T13; CR 700.2; CR 700.2a; CR 700.2b) runs the ONE mode `chooseMode` takes, fixed when the clause is compiled: its steps are the def's `steps`, so this module runs it like any clause. A mode the engine cannot run whole is never chosen; a card with no such mode is refused (`kind: modal (no mode can be run ...)`).
 *  A SEARCH THAT PUTS ITS CARD ON TOP (E5b-F5 T4a; CR 701.24b, CR 701.24g: the found card is not shuffled, then goes to the top): Mystical, Worldly, Vampiric Tutor. The card is the tutor's own choice (`ExecEnv.search`, as a tutor for the hand) and sits on top of the library, so the next draw takes it.
 *  CEILING: a put of the top N cards of the library back on top ("look at the top three cards, then put them back in any order": Ponder, Omen) compiles and, when run, changes nothing: the engine does not look at the cards and the library is already in random order, as for `scry`. The "you may shuffle" after it is a benefit run and takes its yes (it emits its event). Measured 2026-12-19 over the 277 decks (554 runs x 100 games, flag on): 450 put-backs run (Ponder, 14 slots); Omen and the other looks are in no deck. The tutors to the top that run: Mystical Tutor 77, Worldly Tutor 32 (2 and 1 slots).
 *  THE TOP OF THE LIBRARY TO THE HAND (#1993; CR 701.20a, 701.20e, 701.17a) is one step, `ClauseStep.look`: the top N cards, or all down to the first of a kind, are looked at; each take in printed order moves the cards it may to the hand, a land to the battlefield or a card to the top; the rest go where the words say. A card put into the hand is not drawn (CR 121.5): no `draw` is emitted and nothing that hears one hears it. Which card is taken is the policy's (`ExecEnv.look`; `ChoicePolicy.taken`).
 *  A DISCARD AT RANDOM (E5b-F6 T9; CR 701.9a, 701.9b: Gamble, Desperate Ravings) is picked by the game, not by the discarder: `ExecEnv.discardRandom` draws one card of the hand by the GAME stream (`gameRand`: shuffles, mulligans, the forced card's slot, all of them drawn before the first turn, so a draw in the middle of a game moves no other consumer and the two arms of a pair keep one opening hand and library).
 *  PROLIFERATE (E5b-F6 T8; CR 701.34a: choose any number of permanents and/or players that have a counter, then give each one an additional counter of each kind it already has) gives one more counter of each kind to every permanent of ours whose counters are all benefits (`PROLIFERATE_KINDS`), and emits `counter-added` once per permanent (`ExecEnv.proliferate`). A permanent with a counter that hurts it (-1/-1, stun, time ...) is not chosen: the choice is a permanent, and it gets every kind it has.
 *  CEILING: a proliferate gives counters to OUR permanents only: an opponent's permanents and the players (poison, energy, experience, rad counters) are not modelled, and the sim tracks counters only on the permanents a clause put them on or that it entered with and pays with (`Permanent.counters`, `ClausePlan.enters`: no other counter a permanent enters with). A proliferate that finds none changes nothing. A kind outside `PROLIFERATE_KINDS` is never chosen. Measured 2026-12-19 over the 277 decks (554 runs x 100 games, flag on): 2,091 proliferates run (Atraxa, Praetors' Voice 1,644; Tezzeret's Gambit 292; Radstorm 89; Contentious Plan 66) and none found a counter on our permanents (the five add-counter cards of the decks are rarely on the board with one when it runs), so no counter was given and no event emitted; Blightbelly Rat is in the census and ran none.
 *  CEILING: a land from the hand runs in a SPELL only, and only a land by its words, one card (no amount, no "up to"); the activated and triggered ones (Llanowar Scout, Walking Atlas, Arboreal Grazer ...) wait for CF3. Measured 2026-12-19 over the 277 decks: 3 cards run it (Growth Spiral 14 slots, Eureka Moment 5, Lessons from Life 1).
 *  A CARD OF OUR GRAVEYARD BACK TO THE HAND (#1993), or to the top of the library, is one step, `ClauseStep.back`: which cards it may take is the step's, which it takes the policy's (`ExecEnv.back`; `ChoicePolicy.taken`). A target is chosen before, as the spell is cast or the ability goes on the stack (CR 601.2c, 602.2b, 603.3d), and a clause none of whose targets is still there does nothing (CR 608.2b): whoever runs the clause sees to both (`legacy.ts`).
 *  CEILING: any other `return` runs only as the put of a search it follows (the found card goes to the hand or the battlefield); a return from the graveyard to the battlefield, and one from the battlefield, choose among cards by a rule the engine has no policy for, so such a clause is not run. */
import { BENEFIT_VERBS } from "./unit-gaps.js";
import { EMITTED_KINDS, EVENT_OF_VERB, EV_SCRY, EV_SHUFFLE, EV_SURVEIL } from "./events.js";
import { countable, eachGives, givesCards, numberOf, type BoardNumber, type Facts } from "./counts.js";
import { asItIsCast, throwsHand } from "./wheels.js";
import type { ClauseDef, ClauseStep } from "./clauses.js";
import type { TokenKind } from "./token-kinds.js";
import type { SubjectFilter } from "@edh-seer/tagger";
import type { HeaderIf } from "@edh-seer/tagger/schema";

const BASIC_LAND_TYPES: ReadonlySet<string> = new Set(["plains", "island", "swamp", "mountain", "forest"]);
const asList = (x: string | string[] | undefined): string[] => (x === undefined ? [] : Array.isArray(x) ? x : [x]).map((t) => t.toLowerCase());
/** Does the filter admit lands only? By its words, never by the deck: a land type or the basic land subtypes (`subtype` of a basic land type is a land by the rules, CR 305.6). */
export function landOnly(f: SubjectFilter): boolean {
  const types = asList(f.type);
  if (types.length > 0 && types.every((t) => t === "land")) return true;
  if (asList(f.allTypes).includes("land")) return true;
  const subs = asList(f.subtype);
  return subs.length > 0 && subs.every((t) => BASIC_LAND_TYPES.has(t));
}

/** The counter kinds a proliferate is glad to double on our own permanent: a counter that helps its holder. Any other kind (-1/-1, stun, time, poison ...) is not on the list, and a permanent holding one is not chosen (CR 701.34a: the choice is a permanent, and it gets one more of EVERY kind it has). */
export const PROLIFERATE_KINDS: ReadonlySet<string> = new Set(["+1/+1", "loyalty", "charge", "quest", "shield"]);

/** The ops the executor runs. */
export const RUN_OPS: ReadonlySet<string> = new Set(["draw", "discard", "search", "put", "return", "reveal", "shuffle", "scry", "surveil", "sacrifice", "add-counter", "gain-life", "lose-life", "mill", "land-play", "proliferate"]);
/** The steps of our turn after its one main phase. */
const LATER_STEPS: ReadonlySet<string> = new Set(["begin-combat", "second-main", "end-step"]);
/** Why an op outside `RUN_OPS` is not run: each of E5b's three held-back actions has its own reason. */
const HELD_BACK: Readonly<Record<string, string>> = { "add-mana": "action: add-mana (E2 pool)", untap: "action: untap", create: "action: create (E7a)" };

/** THE MODE A "CHOOSE ONE" TAKES (E5b-F7 T13; CR 700.2; CR 700.2a; CR 700.2b: the mode is chosen as the spell is cast or the trigger is put on the stack, and a mode that cannot be chosen is not). The choice is the policy's, deterministic and read from no game state, so it is made once per card.
 *  A mode is a CANDIDATE when the engine can run every step of it whole (`unrunnable`) and each step is a benefit (`MODE_OPS`): a mode that makes a token `tokens.ts` does not mark, returns a target to the hand, discards or sacrifices is never chosen. Among the candidates the PREFERENCE is the action the flag-off engine already acts on: a draw (`drawOf`), then a
 *  search (the frozen goldfish's tutor and land-to-hand readings), then any other benefit; the first in printed order breaks a tie. -1: no mode can be run.
 *  CEILING: the mode is one per card, fixed from the card's words and never from the game (no life total, hand or board is read, so \"gain 4 life\" is not weighed against \"put a counter\"); a mode that costs us something (a discard, a sacrifice, a life payment, a mill) is never chosen even when it is the only one that runs. Measured 2026-12-20: 16 modal units on 16 cards of the 31,295 compile (all \"choose one\"); over the 277 decks (554 runs x 100 games, flag on) 2 cards run one: Aether Channeler 142 times (the draw, every time), Knight of Autumn 34 times (two +1/+1 counters on itself, every time). */
export const MODE_OPS: ReadonlySet<string> = new Set([...BENEFIT_VERBS, "reveal", "proliferate"]);
const MODE_PREFERENCE: readonly string[] = ["draw", "search"];
export function chooseMode(modes: readonly (readonly ClauseStep[])[], candidate: readonly boolean[]): number {
  const rank = (steps: readonly ClauseStep[]): number => Math.min(MODE_PREFERENCE.length, ...steps.map((x) => { const i = MODE_PREFERENCE.indexOf(x.op); return i < 0 ? MODE_PREFERENCE.length : i; }));
  let best = -1;
  modes.forEach((m, i) => { if (candidate[i] === true && (best < 0 || rank(m) < rank(modes[best]!))) best = i; });
  return best;
}

/** A SPLIT PUT (Cultivate, Kodama's Reach: "put one onto the battlefield tapped and the other into your hand"): a search for two cards followed by two puts, one onto the battlefield and one into the hand. */
function isSplitPut(search: ClauseStep, puts: readonly ClauseStep[]): boolean {
  return search.amount !== undefined && "fixed" in search.amount && search.amount.fixed === 2 && puts.length === 2 && puts.every((p) => p.op === "put")
    && puts.some((p) => p.to === "battlefield") && puts.some((p) => p.to === "hand");
}

/** The most lands the steps of a clause put onto the battlefield: a search that puts there is land-only (`unrunnable`), its one put moves every card it finds, and a split put moves one. (A put from the hand is a spell's only.) */
export function landsPutBy(steps: readonly ClauseStep[]): number {
  const search = steps.find((s) => s.op === "search"), puts = steps.filter((s) => s.op === "put" || s.op === "return");
  if (search === undefined || !puts.some((p) => p.to === "battlefield")) return 0;
  return isSplitPut(search, puts) ? 1 : search.amount !== undefined && "fixed" in search.amount ? search.amount.fixed : 1;
}

/** Why a clause is NOT run in T2 (the first reason), or undefined when it is. An activated clause that compiled is asked for its steps alone: its cost and limits are ones the engine keeps (`ClauseDef.activation`). */
export function unrunnable(def: ClauseDef): string | undefined {
  const x = def.x !== undefined;
  // A modal def runs the steps of its CHOSEN mode (`modes.chosen`, CR 700.2b); one with no choice made has nothing to run.
  if (def.modes !== undefined && def.modes.chosen === undefined) return "kind: modal";
  if (def.kind === "triggered") {
    if (def.listen.length === 0) return "trigger: no event";
    for (const v of def.listen) { const k = EVENT_OF_VERB[v]; if (k === undefined || !EMITTED_KINDS.has(k)) return `trigger: ${v} (not emitted yet)`; }
    if (def.functionsIn !== undefined && def.functionsIn.some((z) => z !== "battlefield")) return `zone: functions ${def.functionsIn.join(", ")}`;
    if (def.actor !== undefined && def.actor !== "you") return `trigger: actor ${def.actor}`;
  }
  // THE HAND THROWN AWAY: when we do it is a choice the turn makes (`wheels.ts`), of a card it casts or an ability it uses. A trigger of any other kind would take it when nobody asked.
  if (def.wheel === true && def.kind !== "activated" && !asItIsCast(def)) return "wheel: a trigger that throws the hand away";
  let searched = false;
  for (const s of def.steps) {
    if (s.exile !== undefined) {
      if (searched || def.steps.some((x) => x !== s && x.exile !== undefined)) return "step: two choices of cards";
      if (s.look === undefined && !countable(s.amount, x)) return "amount: exile";
      // CEILING: the engine has one main phase, so a card that may be played only this turn and is exiled after it would never be played, where a player has a second main phase (CR 505.1a). Measured over the 277 decks: Cait Sith, Fortune Teller, 2 slots.
      if (s.exile.until !== "next-turn" && s.exile.until !== "exiled" && def.listen.some((v) => LATER_STEPS.has(v))) return "exile: no second main phase to play it in";
      if (s.look === undefined) continue;
    }
    // "Untap up to three lands", of a spell alone: the mana they made this turn is made once more (`ExecEnv.untap`), and no permanent is untapped for an ability to tap again.
    if (s.op === "untap" && def.kind === "spell" && s.upTo === true && s.amount !== undefined && "fixed" in s.amount && s.object !== undefined && s.object !== "self" && landOnly(s.object)) continue;
    if (!RUN_OPS.has(s.op) && s.token === undefined) return HELD_BACK[s.op] ?? `action: ${s.op}`;
    if (s.may === true && s.op !== "reveal" && !BENEFIT_VERBS.has(s.op) && !(def.wheel === true && def.kind !== "triggered" && throwsHand(s))) return "step: may";
    if (s.op === "land-play") {
      // CR 305.2: an extra land play. A spell's only: the drop it allows is made at the priority after the spell resolves, which a trigger resolving mid-priority has no place for.
      if (def.kind !== "spell") return `step: land-play in ${def.kind === "activated" ? "an activation" : "a trigger"}`;
      if (s.amount === undefined || !("fixed" in s.amount) || s.amount.fixed < 1 || s.object !== undefined || s.from !== undefined) return "amount: land-play";
    }
    if (s.op === "gain-life" || s.op === "lose-life" || s.op === "mill") {
      if (!countable(s.amount, x) || (s.op === "mill" && !("fixed" in s.amount!))) return `amount: ${s.op}`;
      if (s.object !== undefined || s.from !== undefined) return `step: ${s.op} object`;
    }
    // Tokens (`tokens.ts`); X of them where X is paid with the spell.
    if (s.op === "create" && !countable(s.amount, x)) return "amount: create";
    if (s.op === "sacrifice") {
      // CR 701.21a: only a permanent we control can be sacrificed. The source ("sacrifice this"), or a class: a choice of the policy (`ExecEnv.sacrifice`). "Each opponent sacrifices" has a `who` and never compiles.
      if (s.target === true || s.scope === "target") return "step: target";
      if (s.object === undefined) return "step: sacrifice object";
      if (s.object !== "self" && s.object.control === "opp") return "step: sacrifice object";
      if (s.amount !== undefined && !("fixed" in s.amount) && !("all" in s.amount)) return "amount: sacrifice";
    }
    if (s.op === "proliferate") {
      // CR 701.34a: a bare proliferate. No class, no target, no count (a repeated one is unread by derive).
      if (s.object !== undefined || s.target === true || s.amount !== undefined || s.from !== undefined) return "step: proliferate object";
    }
    if (s.op === "add-counter") {
      if (s.target === true || s.scope === "target") return "step: target";
      if (s.amount === undefined || !("fixed" in s.amount) || s.counter === undefined) return "amount: add-counter";
      // The source, or EVERY permanent of a class (a choice among them has no policy).
      if (s.object === undefined || (s.object !== "self" && s.scope !== "each" && s.scope !== "all")) return "step: counter object";
      if (s.object !== "self" && s.object.control === "opp") return "step: counter object";
    }
    if (s.op === "draw" || s.op === "discard") { if (!countable(s.amount, x)) return `amount: ${s.op}`; if (s.object !== undefined || s.from !== undefined) return `step: ${s.op} object`; }
    if (s.op === "search") {
      if (searched) return "step: two searches";
      searched = true;
      // CR 701.23a: a search for up to N cards finds up to N (701.23b: fewer is legal). CEILING: more than one card only for LANDS (the land policy, `chooseFetched`, is the one choice the engine has for several cards); a tutor for several nonland cards is not run.
      // A counted number of lands is one more way to say N.
      if (s.amount !== undefined && !(!("fixed" in s.amount) && countable(s.amount, x) && s.object !== undefined && s.object !== "self" && landOnly(s.object)) && !("fixed" in s.amount && (s.amount.fixed === 1 || (s.amount.fixed > 1 && s.object !== undefined && s.object !== "self" && landOnly(s.object))))) return "amount: search";
      if (s.object === undefined || s.object === "self") return "step: search object";
      if (s.to !== "hand" && s.to !== "battlefield" && s.to !== "library") return `zone: search to ${s.to}`;
      // CEILING: a search that puts onto the battlefield runs only for lands (the land policy is the one choice the engine has for it); any other filter is not run. Measured 2026-12-18 over the 277 decks: 0 cards hold a compiled clause this refuses.
      if (s.to === "battlefield" && !landOnly(s.object)) return "search: battlefield, not land-only";
    }
    if (s.look !== undefined) {
      if (searched) return "step: put from library after a search";
      // As for a search: only a land goes onto the battlefield without being cast.
      // Paid for as it resolves: only as our first main phase begins does the run say what the mana is for (`takePaid`, legacy.ts).
      if (s.look.takes.some((t) => t.pay !== undefined) && def.listen.join() !== "first-main") return "look: a payment at another time";
      if (s.look.takes.some((t) => t.to === "battlefield" && (t.of === undefined || !t.of.every(landOnly)))) return "look: battlefield, not land-only";
      continue;
    }
    if (s.back !== undefined) {
      if (searched || def.steps.some((x) => x !== s && x.back !== undefined)) return "step: two choices of cards";
      continue;
    }
    if (s.op === "put" && s.from === "library" && s.to === "library") {
      // CR 701.20e, 401.4: the top N cards of your library, looked at and put back in any order: the library as it was (CEILING in the header). No search before it, a count, the top, no class.
      if (searched) return "step: put from library after a search";
      if (s.amount === undefined || !("fixed" in s.amount) || s.amount.fixed < 1) return "amount: put to library";
      if (s.position !== "top") return "zone: library position";
      if (s.object !== undefined || s.target === true || s.state !== undefined) return "step: put to library object";
      continue;
    }
    if (s.op === "put" && s.from === "hand" && s.to === "library") {
      // CR 401.4: N cards from your hand onto your library, the owner choosing their order. A count of cards ("two cards"), a place the words state (top, bottom, either), no search before it, no class and no target.
      if (searched) return "step: put from hand after a search";
      if (!givesCards(s) && (s.amount === undefined || !("fixed" in s.amount) || s.amount.fixed < 1)) return "amount: put to library";
      if (s.position === undefined) return "zone: library position";
      if (s.object !== undefined || s.target === true || s.state !== undefined) return "step: put to library object";
      continue;
    }
    if (s.op === "put" && s.from === "hand") {
      // CR 305.4: a land card put onto the battlefield from your hand is no land play. A spell's only (the land enters at the priority after the spell resolves, as an extra land play's does), of a land class by its words, onto the battlefield.
      if (def.kind !== "spell") return `step: put from hand in ${def.kind === "activated" ? "an activation" : "a trigger"}`;
      if (searched) return "step: put from hand after a search";
      if (s.object === undefined || s.object === "self" || !landOnly(s.object)) return "step: put from hand, not a land";
      if (s.to !== "battlefield") return `zone: put to ${s.to}`;
      if (s.target === true || s.amount !== undefined) return "amount: put from hand";
      if (s.state !== undefined && !(s.state.tapped === true && Object.keys(s.state).length === 1)) return "step: state";
      continue;
    }
    if (s.op === "put" || s.op === "return") {
      if (!searched) return `step: ${s.op} with no search`;
      // CR 701.24b, CR 701.24g: the card a search found goes on top of the library after the shuffle.
      if (s.op === "put" && s.to === "library" && s.position === "top") { if (s.state !== undefined) return "step: state"; continue; }
      if (s.to !== "hand" && s.to !== "battlefield") return `zone: ${s.op} to ${s.to}`;
      if (s.state !== undefined && !(s.state.tapped === true && Object.keys(s.state).length === 1)) return "step: state";
    }
  }
  // A search is followed by exactly one put or return.
  const at = def.steps.findIndex((s) => s.op === "search");
  if (at >= 0) {
    const puts = def.steps.filter((s) => s.op === "put" || s.op === "return");
    if (puts.length !== 1 && !isSplitPut(def.steps[at]!, puts)) return "step: search without one put";
  }
  return undefined;
}

/** What a clause step needs of the game. `legacy.ts` supplies it, built once per run. Every method that moves a card emits the event itself. */
export interface ExecEnv<S> {
  /** SACRIFICE (CR 701.21a) `n` permanents of ours that the step's object admits (`src` itself for "this"), each chosen by the policy and moved before the next is chosen; nothing when none matches (CR 609.3). Emits sacrifice, leaves, dies. */
  sacrifice(step: ClauseStep, n: number, src: S | null): void;
  /** PROLIFERATE (CR 701.34a): one more counter of each kind on every permanent of ours that has counters and no kind that hurts it; emits `counter-added` once per permanent. */
  proliferate(): void;
  /** Put `n` counters of the step's kind on the source or on every permanent of the step's class (CR 122.1); emits `counter-added` once per permanent. */
  addCounter(step: ClauseStep, n: number, src: S | null): void;
  /** Our life moves by `delta` (CR 119.3); emits gain-life or lose-life, about the source. */
  life(delta: number, src: S | null): void;
  /** CREATE `n` tokens of a kind (CR 701.7a), all at once; emits `create-token` and `enters` for each. Asked only by a card read for tokens. */
  create?(kind: TokenKind, n: number): void;
  /** Mill `n`: the top `n` cards of the library go to the graveyard, or all there are (CR 701.17a, 609.3). */
  mill(n: number): void;
  /** Draw one card (CR 121.2); emits `draw` when a card was drawn. */
  draw(): void;
  /** Discard one card of the hand by the cleanup's choice (CR 701.9a); emits `discard`. Nothing when the hand has no card to give. */
  discard(): void;
  /** The cards really in our hand now; an opponent's assumed hand this turn; and the hand thrown away, all of it. Asked only by a clause that counts. */
  hand(): number;
  oppHand(): number;
  /** A number of our board now (`BoardNumber`). Asked only by a clause that counts one. */
  board?(n: BoardNumber): number;
  /** The X of the spell that is being cast, 0 with none. Asked only by a clause that counts it (`ClauseDef.x`). */
  x?(): number;
  /** Shuffle the library, if the order of it is known (a look or a put left cards where they lie). */
  shuffle?(): void;
  /** The spell that is resolving goes into our library; the shuffle is asked for beside it. */
  shuffleIn?(card: S): void;
  discardHand(): void;
  /** GIVE CARDS OF THE HAND FOR NEW ONES: up to `most`, those worth less than the cards they bring (`each` for each; `whole`: all `most` or none), discarded or put on the bottom of the library. Asked only by a clause that gives (`givesCards`). */
  give?(most: number, each: number, to: "graveyard" | "library", whole?: boolean): void;
  /** Sacrifice a permanent of this kind in place of a card of the hand, where there is one to spare: was one? Asked only by a clause that may (`ClauseStep.or`). */
  giveUp?(of: SubjectFilter): boolean;
  /** Discard `n` cards, or one that satisfies one of `of` in their place. Asked only by a clause that may (`ClauseStep.instead`). */
  discardUnless?(n: number, of: readonly SubjectFilter[]): void;
  /** Up to `n` of our lands that were tapped for mana this turn are untapped. Asked only by a spell that untaps. */
  untap?(n: number): void;
  /** The colours of mana the spell that is resolving was paid with, and the creature cards of our graveyard. */
  spent?(): number;
  yard?(): number;
  /** What the clause that is resolving was paid with (`ClauseDef.pay`, "gained"). */
  paid?(): number;
  /** DISCARD AT RANDOM (CR 701.9b): the game's RNG picks the card, not the discarder: one of the cards of the hand the plain step does not need, drawn from the game stream; emits `discard`. Nothing when the hand has no card to give. */
  discardRandom(): void;
  /** Choose the card a search finds, or undefined (CR 701.23b: it may find nothing). Moves nothing. */
  search(step: ClauseStep): S | undefined;
  /** Choose up to `n` cards a search for several lands finds (CR 701.23a, 701.23b), in the order the policy chose them (`chooseFetched(names, n - 1)`: the cards it would send to the hand first, the battlefield card last). Moves nothing. Absent = a search for one card only. */
  searchN?(step: ClauseStep, n: number): S[];
  /** Put the found card where the step says, tapped or not. */
  put(card: S, step: ClauseStep): void;
  /** Raise this turn's land plays by `n` (CR 305.2: a continuous effect may increase the number; 305.2a: it is compared with the lands already played). The land itself is played by the land-drop policy, as the opening drop is, once the spell has resolved. */
  extraLand(n: number): void;
  /** Put one land card from the hand onto the battlefield, tapped or not (`step.state`), chosen by the land-drop policy's own pick; nothing when the hand holds no land card (CR 609.3). CR 305.4: this is not a land play, so the turn's land plays are untouched. */
  putFromHand(step: ClauseStep): void;
  /** Look at the top of the library and move each card where the step says. Asked only by a clause that looks (`ClauseStep.look`). */
  look?(look: NonNullable<ClauseStep["look"]>, exile?: ClauseStep["exile"]): void;
  /** Exile the top `n` cards of the library, which we may play as the step says. Asked only by a clause that does (`ClauseStep.exile`). */
  exile?(play: NonNullable<ClauseStep["exile"]>, n: number): void;
  /** Move cards of our graveyard to the hand or the top of the library: the targets chosen before, or as many as the step may take. Asked only by a clause that does (`ClauseStep.back`). */
  back?(step: ClauseStep, src: S | null): void;
  /** Put `n` cards of the hand onto the library, chosen by the cleanup discard's chooser (the cards the hand can best spare); `top` or `bottom` of the library, on top the first chosen goes deepest, so the last chosen is the next card drawn; on the bottom each is pushed under the last, so the last chosen is the deepest (CR 401.4: the owner chooses the order). With fewer than `n` cards in the hand all of them go. */
  putOnLibrary(n: number, top: boolean): void;
  /** What is emitted from `true` to `false` happens at the same time (several cards one put moves, or one discard takes): one batch (CR 603.2c). Absent = nobody asks. */
  together?(on: boolean): void;
  /** The top card of the library is shown, and may be asked about ("if it's an artifact card"). */
  reveal?(): void;
  /** Is the condition of a step true now? Asked only by a clause with such a step (`ClauseStep.on`). */
  holds?(on: HeaderIf, src: S | null): boolean;
  /** A step's own event (shuffle, scry, surveil). */
  emit(kind: number): void;
  /** The choice of a run of `may` steps, made at resolution (CR 603.5; CR 608.2d): true = do it. Absent = yes (the policy for a benefit run). */
  may?(def: ClauseDef, run: readonly ClauseStep[]): boolean;
  /** Test trace: a step is about to run. */
  step(def: ClauseDef, step: ClauseStep): void;
}

/** The number a step moves, the hand counted first for a clause that counts. (No closure: it is asked at every step run.) */
function ask<S>(s: ClauseStep, f: Facts | undefined, env: ExecEnv<S>): number {
  if (f === undefined) return (s.amount as { fixed: number }).fixed;
  f.hand = env.hand();
  return numberOf(s.amount, f);
}
const NONE: readonly never[] = [];
/** Run the clause. `src` is the card the clause belongs to: the permanent whose trigger it is, or the spell being resolved. */
export function runClause<S>(def: ClauseDef, env: ExecEnv<S>, src: S | null): void {
  // SPEED (E5b T7): no array is made for a clause that searches for nothing (`NONE` is shared and never written to).
  let found: readonly S[] = NONE as readonly S[];
  /** The index of the search whose two puts are a split put, or -1. */
  let splitAt = -1;
  let skipping = false, answered: Map<string, boolean> | undefined;
  /** What the counted numbers are asked of (CR 608.2h: each once, as its step is applied, by `ask`), and what the steps so far did to the hand. Only a counted clause looks. */
  const f: Facts | undefined = def.counted === true ? { hand: 0, oppHand: env.oppHand(), discarded: 0, drawn: 0, ...(env.board === undefined ? {} : { board: env.board }), ...(env.x === undefined ? {} : { x: env.x() }), ...(env.spent === undefined ? {} : { spent: env.spent() }), ...(env.yard === undefined ? {} : { yard: env.yard }), ...(env.paid === undefined ? {} : { paid: env.paid() }) } : undefined;
  for (let i = 0; i < def.steps.length; i++) {
    const s = def.steps[i]!;
    if (s.may === true && (i === 0 || def.steps[i - 1]!.may !== true)) {
      // The run starts here: one choice for all of it.
      let end = i + 1;
      while (end < def.steps.length && def.steps[end]!.may === true) end++;
      skipping = env.may !== undefined && !env.may(def, def.steps.slice(i, end));
    } else if (s.may !== true) skipping = false;
    if (skipping) continue;
    // "Draw a card. If ..., draw three cards instead": one question, answered once, for both steps (CR 608.2h).
    if (s.on !== undefined) {
      const on = s.on.if;
      // What the clause did is its own to say: a card given, or a card drawn (CR 118.12).
      let is = on.kind === "did" ? f!.discarded + f!.drawn > 0 : answered?.get(on.text);
      if (is === undefined) (answered ??= new Map()).set(on.text, (is = env.holds!(on, src)));
      if (is === (s.on.not === true)) continue;
    }
    env.step(def, s);
    switch (s.op) {
      case "draw": for (let k = ask(s, f, env); k > 0; k--) env.draw(); if (f !== undefined) f.drawn += env.hand() - f.hand; break;
      case "discard": env.together?.(true); if (throwsHand(s)) { ask(s, f, env); env.discardHand(); } else if (givesCards(s)) { const n = ask(s, f, env); if (s.or !== undefined && env.giveUp!(s.or)) f!.discarded++; else env.give!(n, eachGives(def.steps), "graveyard", s.whole); } else if (s.instead !== undefined) env.discardUnless!(ask(s, f, env), s.instead); else for (let k = ask(s, f, env); k > 0; k--) { if (s.random === true) env.discardRandom(); else env.discard(); } env.together?.(false); if (f !== undefined) f.discarded += f.hand - env.hand(); break;
      case "search": {
        splitAt = isSplitPut(s, def.steps.slice(i + 1).filter((x) => x.op === "put" || x.op === "return")) ? i : -1;
        const n = s.amount === undefined ? 1 : ask(s, f, env);
        if (n < 1) found = NONE as readonly S[];
        else if (n > 1 && env.searchN !== undefined) found = env.searchN(s, n);
        else { const c = env.search(s); found = c === undefined ? (NONE as readonly S[]) : [c]; }
        break;
      }
      case "exile": env.exile!(s.exile!, ask(s, f, env)); break;
      case "put": case "return": {
        // A land card from the hand (CR 305.4): the hand is the source, no search found it.
        if (s.look !== undefined) { env.look!(s.look, s.exile); break; }
        if (s.back !== undefined) { env.back!(s, src); break; }
        // The top cards put back where they were (CR 701.20e): the library as it was.
        if (s.from === "library") break;
        if (givesCards(s)) { env.give!(ask(s, f, env), eachGives(def.steps), "library"); if (f !== undefined) f.discarded += f.hand - env.hand(); break; }
        if (s.from === "hand") { if (s.to === "library") env.putOnLibrary((s.amount as { fixed: number }).fixed, s.position === "top"); else env.putFromHand(s); break; }
        if (splitAt >= 0) {
          // A SPLIT PUT (CR 608.2c, in the order written): "one onto the battlefield and the other into your hand". The land policy chose them as a split fetch does (`searchN`: the card for the hand first, the battlefield card last), so each put takes the card its destination asks for.
          // With one card found it goes to the battlefield, as the old fetch spell's split does.
          const c = s.to === "hand" ? (found.length >= 2 ? found[0] : undefined) : found[found.length - 1];
          if (c !== undefined) env.put(c, s);
          break;
        }
        // The cards a search found go where the put after it says (CR 608.2c): one put moves them all.
        env.together?.(true);
        for (const c of found) env.put(c, s);
        env.together?.(false);
        found = NONE as readonly S[];
        break;
      }
      case "sacrifice": env.sacrifice(s, s.amount !== undefined && "all" in s.amount ? Infinity : s.amount === undefined ? 1 : (s.amount as { fixed: number }).fixed, src); break;
      case "add-counter": env.addCounter(s, (s.amount as { fixed: number }).fixed, src); break;
      case "gain-life": env.life(ask(s, f, env), src); break;
      case "lose-life": env.life(-ask(s, f, env), src); break;
      case "mill": env.mill((s.amount as { fixed: number }).fixed); break;
      case "proliferate": env.proliferate(); break;
      case "create": env.create!(s.token!, ask(s, f, env)); break;
      case "untap": env.untap!((s.amount as { fixed: number }).fixed); break;
      case "land-play": env.extraLand((s.amount as { fixed: number }).fixed); break;
      case "shuffle": if (s.to === "library" && src !== null) env.shuffleIn?.(src); if (s.may !== true || def.steps.some((x) => x.op === "search")) env.shuffle?.(); env.emit(EV_SHUFFLE); break;
      case "scry": env.emit(EV_SCRY); break;
      case "surveil": env.emit(EV_SURVEIL); break;
      case "reveal": env.reveal?.(); break; // no event (CEILING in clauses.ts)
    }
  }
}
