/** COUNTED AMOUNTS (#1993): what a step moves when its clause counts it, by the name derive gave the printed phrase (`CountName`, `derive/our-share.ts`).
 *  ONE EVALUATOR (`numberOf`) answers for every reader: the clause as its step runs, once (CR 608.2h: the answer is determined only once, when the effect is applied), and everybody who asks in advance what a clause will draw (`tell`).
 *  Pure and browser-safe. */
import type { SubjectFilter } from "@edh-seer/tagger";
import type { BoardCount, CountName, HeaderIf, LibraryLook } from "@edh-seer/tagger/schema";
import type { ClauseAmount, ClauseStep } from "./clauses.js";

/** HOW TRUE EACH COUNT IS. `exact`: the number of the game the simulator plays. `floor`: the real game's is that or more. `assumed`: it rests on the opponents' hands, which the simulator does not play, and the clause says so (`ClauseDef.assumes`). No other name is ever counted: the phrase stays unread. */
export const COUNTS: Readonly<Record<CountName, "exact" | "floor" | "assumed">> = {
  // The three seats count, though they do nothing (owner ruling 2026-11-29).
  opponents: "exact",
  // The cards really in the hand: no commander that waits there, none the plain step has cast or discarded already, and never the spell itself (`handCount`, `legacy.ts`).
  hand: "exact", "to-seven": "exact", discarded: "exact", drawn: "exact",
  // Ours, or an opponent's assumed hand (`opponentHandSize`, the owner's table for Jeska's Will) where that is more.
  "most-discarded": "assumed", "opponent-hand": "assumed", "hand-behind": "assumed",
  // The life or the mana paid for the ability as it resolved (`ClauseDef.pay`).
  paid: "exact",
  // The colours the payment was made with (`converged`, `legacy.ts`), and the creature cards that are in our graveyard as the clause runs.
  "colors-spent": "exact", "graveyard-creatures": "exact",
  // CEILING: a power is the printed one: no counter, anthem, Aura or Equipment raises it, a star counts as 0, and a creature that may leave or shrink by words the engine does not play counts for less or not at all (`worthOf`, `more-triggers.ts`; `boardNow`, `legacy.ts`). So a card is drawn too few, never too many. Measured 2026-12-25 over the corpus: 8 clauses count a power, 34 slots of the 277 decks.
  "greatest-power": "floor", "greatest-power-nonhuman": "floor", "target-power": "floor", "own-power": "floor",
  // A mana value is the printed one everywhere (CR 202.3); a permanent that may leave by its own words is left out here too.
  "greatest-mana-value": "floor", "greatest-mana-value-artifact": "floor", "greatest-mana-value-historic": "floor",
  // A number the clause is compiled with (`OPPONENT_TOP`).
  "opponent-top": "assumed",
  islands: "exact", "commander-mana-value": "exact",
};
/** HOW MANY PERMANENTS OF A KIND WE CONTROL (#1993; derive `type-count.ts`): the filter itself is the count, one for each permanent of ours that satisfies it (`worthOf`). Many of these numbers are mostly tokens.
 *  CEILING: a floor, so a card is drawn too few, never too many: a permanent that may leave by its own words or is a creature only at times counts for none, a power is the printed one with the counters our own clauses put, and a token the engine does not make is not there.
 *  A "+1/+1 counter on it" (`counter`) is one a clause the engine runs has put, or a proliferate added to: none a creature enters with, none of an Adapt or a card that is not run. Measured 2026-12-27: 23 cards of the 277 decks have a count of a kind read, 70 slots, and 54 slots of 14 of them draw by one that runs. 14 of those, in 12 decks, ask for the counter (Inspiring Call, Armorcraft Judge): 4 of the decks run a clause that puts one on each of several creatures, 4 run one that puts it on one creature at a time, and 4 run none, so there the count is always 0 and the spell stays in the hand. */
export type TypeCount = SubjectFilter;
/** The count without what is no question of the card: its choice ("of the chosen type", which the number itself makes: the best one there is), and the counters and the power it must have, which the board is asked. */
export const kindOnly = (f: TypeCount): SubjectFilter => { if (f.chosenType !== true && f.counter === undefined && f.stats === undefined) return f; const { chosenType: _t, chosenKind: _k, counter: _c, stats: _s, ...of } = f; return of; };
/** A number of our board, by its name or by what is counted. */
export type BoardNumber = BoardCount | TypeCount;
/** WHEN A SPELL THAT DRAWS BY A COUNT OF OUR BOARD IS CAST (owner ruling 2026-12-25, of the greatest power: "3 or more"; read the same way for a mana value, for Islands and for lands found): once it would move this many cards. The same for an activated ability that costs mana; a trigger is never held back. An X spell that draws or finds lands is cast for an X of this at least (`xFor`, `legacy.ts`). */
export const LEAST = 3;
/** What a clause that counts an assumed number says of it. */
export const ASSUMES_HANDS = "assumes the opponents' hands: 7 cards on turns 1 and 2, then 9 less the turn, never under 3";
/** THE MANA VALUE OF THE CARD ON TOP OF AN OPPONENT'S LIBRARY (Keen Duelist): more than that of an average card, lands counted, so what it costs us is never too little over a game.
 *  CEILING: the same number each time, where the real one is anything from a land's 0 to the dearest card of the deck. Measured 2027-01-02 over the 277 decks: a card of them is worth 2.22 on average; 1 card, 7 slots.
 *  She is cast only while three turns of it, with what our permanents already take, leave us 10 life (`LIFE_FLOOR`, `LOSS_TURNS`: `legacy.ts`). */
export const OPPONENT_TOP = 3;
/** What a clause that reads it says. */
export const ASSUMES_TOP = `assumes the mana value of the card on top of an opponent's library: ${OPPONENT_TOP}`;
/** What a clause whose cards are parted into two piles says of it. */
export const ASSUMES_PILES = "assumes how the piles are made: an opponent lays our best card with our worst, and of two piles of ours gives us the lesser";
/** WHICH CARDS OF `n` THE PILE WE GET HOLDS, by their place with the best for us first (CR 700.3; CR 700.3d: a pile may be empty). They part, we choose: the best lies with the worst, and we take the others, which are as many or one more; of two or one, the best. We part, they choose: we get the lesser pile, of five or four the best and the worst, of three the best alone, of two the lesser, of one none. Face down, the first half of the `full` lies as it comes and who chooses knows too little to matter; of fewer cards they give the smaller pile.
 *  CEILING: the same split every time, where an opponent sometimes lays one card against four, and a player who needs one land now would part for it. Measured 2027-01-01 over the 277 decks: 5 cards, 22 slots. */
export function pileOf(split: NonNullable<LibraryLook["split"]>, n: number, full = n): number[] {
  if (split === "blind") return Array.from({ length: n >= full ? full / 2 : Math.max(0, n - full / 2) }, (_, i) => i);
  if (split === "theirs") return n < 3 ? [0].slice(0, n) : Array.from({ length: Math.ceil(n / 2) }, (_, i) => i + 1);
  return n < 2 ? [] : n === 2 ? [1] : n === 3 ? [0] : [0, ...Array.from({ length: Math.floor(n / 2) - 1 }, (_, i) => n - Math.floor(n / 2) + 1 + i)];
}
/** WHAT A COUNT IS ASKED OF: our hand and an opponent's as they are now, and what the steps of the clause before this one discarded and drew. */
export interface Facts { hand: number; oppHand: number; discarded: number; drawn: number; /** A number of our board, now; absent where nobody has one. */ board?: (n: BoardNumber) => number; /** The X the spell was cast for (CR 107.3a), 0 where it was not cast (CR 107.3m). */ x?: number; /** The colours of mana the spell was paid with. */ spent?: number; /** What was paid for the ability as it resolves (`ClauseDef.pay`). */ paid?: number; /** Is a condition of a step true now (`ClauseStep.on`)? Undefined: nobody knows before the step is reached. */ holds?: (on: HeaderIf) => boolean | undefined; /** The creature cards of our graveyard. */ yard?: () => number; /** How many cards of the hand are given for new ones, of `most` we may ("discard any number of cards"), each of which brings `each`. */ gives?: (most: number, each: number, whole?: boolean) => number; /** How many permanents of this kind are given up in place of a card of the hand (`ClauseStep.or`): one or none. */ givesUp?: (of: SubjectFilter) => number }
/** A hand in the middle of a game, for what is asked of a card before there is one: does it draw more than it discards? */
export const TYPICAL: Readonly<Facts> = { hand: 4, oppHand: 4, discarded: 0, drawn: 0, board: () => LEAST, x: LEAST, spent: LEAST, paid: 1, yard: () => LEAST, gives: (most) => Math.min(most, 2), holds: (on) => (on.kind === "shown" ? undefined : on.kind === "control" && on.need <= 1) };
/** The opponents of a game of four. */
export const OPPONENTS = 3;

/** The amount is a number a step can move (`x`: of a clause whose X is paid with its spell, `ClauseDef.x`): a fixed one or a count of the list. The power of the creature itself is made a fixed one before (`withOwnPower`), or it is none. */
export const countable = (a: ClauseAmount | undefined, x = false): boolean => a !== undefined && ("x" in a ? x : "fixed" in a ? a.fixed >= 0 : "count" in a && a.count !== "own-power");
/** THE NUMBER, now. CR 107.1b: one that would be negative is zero. */
export function numberOf(a: ClauseAmount | undefined, f: Readonly<Facts>): number {
  if (a !== undefined && "fixed" in a) return a.fixed;
  if (a !== undefined && "x" in a && f.x !== undefined) return f.x;
  if (a === undefined || !("count" in a) || (typeof a.count !== "string" && f.board === undefined)) throw new Error(`counts: ${JSON.stringify(a)} is no number a step can move`);
  const n = a.count === "opponents" ? OPPONENTS : a.count === "paid" ? f.paid ?? 0 : a.count === "hand" ? f.hand : a.count === "to-seven" ? 7 - f.hand : a.count === "discarded" ? f.discarded : a.count === "drawn" ? f.drawn : a.count === "opponent-hand" ? f.oppHand : a.count === "hand-behind" ? f.oppHand - f.hand : a.count === "colors-spent" ? f.spent ?? 0 : a.count === "graveyard-creatures" ? f.yard?.() ?? 0 : a.count === "opponent-top" ? OPPONENT_TOP : a.count === "most-discarded" ? Math.max(f.discarded, f.oppHand) : f.board!(a.count);
  return Math.max(0, n * (a.times ?? 1) + (a.plus ?? 0));
}

/** Is the count one of our board (and not of the hand, the seats or the steps before)? */
export const ofBoard = (n: CountName | TypeCount): n is BoardNumber => typeof n !== "string" || !["opponents", "hand", "to-seven", "discarded", "drawn", "most-discarded", "opponent-hand", "hand-behind", "colors-spent", "graveyard-creatures", "opponent-top"].includes(n);
/** What each card given brings, by the draw after it. */
export const eachGives = (steps: readonly ClauseStep[]): number => { const a = steps.find((s) => s.op === "draw")?.amount; return a !== undefined && "count" in a ? a.times ?? 1 : 1; };
/** IS `n` OF `mana` TO SPARE: do the cards and abilities of these costs, each once, take no more of it than they would of the rest? (A subset sum: the most of each that can be spent at once.) */
export function leavesFree(costs: readonly number[], mana: number, n: number): boolean {
  if (mana < n) return false;
  const can = new Array<boolean>(mana + 1).fill(false);
  can[0] = true;
  for (const c of costs) for (let k = mana; k >= c; k--) if (can[k - c] === true) can[k] = true;
  return can.lastIndexOf(true) <= mana - n;
}
/** Cards of the hand given for new ones, as many as we like up to a number. */
export const givesCards = (s: ClauseStep): boolean => s.upTo === true && (s.op === "discard" || (s.op === "put" && s.from === "hand" && s.to === "library"));
/** ... and a land with such a spell on its front is cast for one card given and the one more it brings: as a land it gives no card at all. */
const LEAST_LAND = 2;
/** THE LEAST A CLAUSE IS CAST FOR: `LEAST`, or the most it can draw where that is fewer ("you may discard a card. If you do, draw two cards"). `colours`: the most colours of mana it can be paid with; `land`: the card is a land on its back. */
export const leastOf = (d: { steps: readonly ClauseStep[] }, colours = LEAST, land = false): number => { const g = d.steps.find(givesCards); return Math.min(land && g !== undefined ? LEAST_LAND : LEAST, d.steps.some((s) => s.amount !== undefined && "count" in s.amount && s.amount.count === "colors-spent") ? colours : g?.amount !== undefined && "fixed" in g.amount ? g.amount.fixed * eachGives(d.steps) : LEAST); };

/** What a clause's steps draw, discard and lose, all of them taken, the hand they leave, and the cards a counted search finds at most. */
export interface Told { draws: number; discards: number; loses: number; hand: number; finds: number; /** The cards of the library it puts into the hand, or a land of it onto the battlefield, with no draw and no search (`ClauseStep.look`), those it exiles that we may play (`ClauseStep.exile`), and those of the graveyard (`ClauseStep.back`): the most, and one for "all". */ takes: number; /** A step hangs on a card nobody has seen yet, and is told as if it ran: the numbers are the most. */ unsure?: true }
/** TOLD IN ADVANCE: the steps' numbers as they would be asked one after another. The library is not looked at: a clause that would draw more than it holds is told whole. */
export function tell(steps: readonly ClauseStep[], at: Readonly<Facts> = TYPICAL): Told {
  const f = { ...at }, t: Told = { draws: 0, discards: 0, loses: 0, hand: 0, finds: 0, takes: 0 };
  for (const s of steps) {
    if (s.on !== undefined) { const is = s.on.if.kind === "did" ? f.discarded + f.drawn > 0 : at.holds?.(s.on.if); if (is === (s.on.not === true)) continue; if (is === undefined) t.unsure = true; }
    if (s.op === "draw") { const n = numberOf(s.amount, f); t.draws += n; f.drawn += n; f.hand += n; }
    else if (givesCards(s)) { const n = f.gives === undefined ? 0 : (s.or !== undefined && (f.givesUp?.(s.or) ?? 0) > 0) ? 0 : f.gives(numberOf(s.amount, f), eachGives(steps), s.whole); if (s.or !== undefined && n === 0) f.discarded += f.givesUp?.(s.or) ?? 0; t.discards += n; f.discarded += n; f.hand -= n; }
    // Fewer are discarded where the hand holds fewer (CR 609.3).
    else if (s.op === "discard") { const n = numberOf(s.amount, f), out = Math.min(n, f.hand); t.discards += n; f.discarded += out; f.hand -= out; }
    else if (s.op === "exile" && s.exile !== undefined) t.takes += s.exile.choose ?? numberOf(s.amount, f);
    else if (s.look?.split !== undefined) t.takes += pileOf(s.look.split, s.look.n!).length;
    else if (s.look !== undefined) t.takes += s.look.takes.reduce((n, x) => n + (x.orElse === true || x.to === "library" ? 0 : x.n === "all" ? 1 : x.n), 0);
    else if (s.back !== undefined) t.takes += s.to === "library" ? 0 : s.back.n === "all" ? 1 : s.back.n;
    else if (s.op === "lose-life") t.loses += numberOf(s.amount, f);
    else if (s.op === "search" && s.amount !== undefined && ("count" in s.amount || "x" in s.amount)) t.finds += numberOf(s.amount, f);
  }
  t.hand = f.hand;
  return t;
}
/** TESTS: with `on`, a clause that has resolved must have drawn what it was told to just before, and the cards our later steps were told to draw as the main phase ended must be the ones they drew. `clauses`, `turns`: how many were compared; `counted`: clauses among them with a counted number.
 *  Every count of our hand is made again from the other zones (the deck less the library, the graveyard, the battlefield and what is being cast): `hands` were, and all agreed. Every count of a kind (`TypeCount`) is held against the most the printed type lines allow (`printedMost`): `kinds` were. `wheels`: the wheels used, by why. `asked`: the cards those threw away that were asked whether they could be paid for at that moment; `castable`: those that could, with `why` for one the turn does not cast by itself (a held answer, another wheel, a ritual with nothing to pay for). */
export const countCheck = { on: false, clauses: 0, counted: 0, turns: 0, hands: 0, kinds: 0, /** Conditions worked out a second time from the printed cards, those they can say (`byThePrint` lists them). */ conditions: 0, wheels: { punisher: 0, badHand: 0 }, asked: 0, /** X spells cast by the rule (`xFor`), what was paid for X in all, and the cards drawn for it and the lands found. */ x: { casts: 0, paid: 0, drawn: 0, found: 0 }, castable: [] as { trial: number; turn: number; by: string; card: string; why?: string }[], seen: null as null | ((w: { trial: number; turn: number; card: string; why: "punisher" | "bad hand"; thrown: string[]; drew: number }) => void) };
