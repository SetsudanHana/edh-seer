/** COUNTED AMOUNTS (#1993, `countedAmounts`): what a step moves when its clause counts it, by the name derive gave the printed phrase (`CountName`, `derive/our-share.ts`).
 *  ONE EVALUATOR (`numberOf`) answers for every reader: the clause as its step runs, once (CR 608.2h: the answer is determined only once, when the effect is applied), and everybody who asks in advance what a clause will draw (`tell`).
 *  Pure and browser-safe. */
import type { CountName } from "@edh-seer/tagger/schema";
import type { ClauseAmount, ClauseStep } from "./clauses.js";

/** HOW TRUE EACH COUNT IS. `exact`: the number of the game the simulator plays. `floor`: the real game's is that or more. `assumed`: it rests on the opponents' hands, which the simulator does not play, and the clause says so (`ClauseDef.assumes`). No other name is ever counted: the phrase stays unread. */
export const COUNTS: Readonly<Record<CountName, "exact" | "floor" | "assumed">> = {
  // The three seats count, though they do nothing (owner ruling 2026-11-29).
  opponents: "exact",
  // The cards really in the hand: no commander that waits there, none the plain step has cast or discarded already, and never the spell itself (`handCount`, `legacy.ts`).
  hand: "exact", discarded: "exact", drawn: "exact",
  // Ours, or an opponent's assumed hand (`opponentHandSize`, the owner's table for Jeska's Will) where that is more.
  "most-discarded": "assumed",
};
/** What a clause that counts an assumed number says of it. */
export const ASSUMES_HANDS = "assumes the opponents' hands: 7 cards on turns 1 and 2, then 9 less the turn, never under 3";
/** WHAT A COUNT IS ASKED OF: our hand and an opponent's as they are now, and what the steps of the clause before this one discarded and drew. */
export interface Facts { hand: number; oppHand: number; discarded: number; drawn: number }
/** A hand in the middle of a game, for what is asked of a card before there is one: does it draw more than it discards? */
export const TYPICAL: Readonly<Facts> = { hand: 4, oppHand: 4, discarded: 0, drawn: 0 };
/** The opponents of a game of four. */
export const OPPONENTS = 3;

/** The amount is a number a step can move: a fixed one or a count of the list. */
export const countable = (a: ClauseAmount | undefined): boolean => a !== undefined && ("fixed" in a ? a.fixed >= 0 : "count" in a && typeof a.count === "string");
/** THE NUMBER, now. CR 107.1b: one that would be negative is zero. */
export function numberOf(a: ClauseAmount | undefined, f: Readonly<Facts>): number {
  if (a !== undefined && "fixed" in a) return a.fixed;
  if (a === undefined || !("count" in a) || typeof a.count !== "string") throw new Error(`counts: ${JSON.stringify(a)} is no number a step can move`);
  const n = a.count === "opponents" ? OPPONENTS : a.count === "hand" ? f.hand : a.count === "discarded" ? f.discarded : a.count === "drawn" ? f.drawn : Math.max(f.discarded, f.oppHand);
  return Math.max(0, n + (a.plus ?? 0));
}

/** What a clause's steps draw, discard and lose, all of them taken, and the hand they leave. */
export interface Told { draws: number; discards: number; loses: number; hand: number }
/** TOLD IN ADVANCE: the steps' numbers as they would be asked one after another. The library is not looked at: a clause that would draw more than it holds is told whole. */
export function tell(steps: readonly ClauseStep[], at: Readonly<Facts> = TYPICAL): Told {
  const f = { ...at }, t: Told = { draws: 0, discards: 0, loses: 0, hand: 0 };
  for (const s of steps) {
    if (s.op === "draw") { const n = numberOf(s.amount, f); t.draws += n; f.drawn += n; f.hand += n; }
    // Fewer are discarded where the hand holds fewer (CR 609.3).
    else if (s.op === "discard") { const n = numberOf(s.amount, f), out = Math.min(n, f.hand); t.discards += n; f.discarded += out; f.hand -= out; }
    else if (s.op === "lose-life") t.loses += numberOf(s.amount, f);
  }
  t.hand = f.hand;
  return t;
}
/** TESTS: with `on`, a clause that has resolved must have drawn what it was told to just before, and the cards our later steps were told to draw as the main phase ended must be the ones they drew. `clauses`, `turns`: how many were compared; `counted`: clauses among them with a counted number.
 *  Every count of our hand is made again from the other zones (the deck less the library, the graveyard, the battlefield and what is being cast): `hands` were, and all agreed. `wheels`: the wheels used, by why. `asked`: the cards those threw away that were asked whether they could be paid for at that moment; `castable`: those that could, with `why` for one the turn does not cast by itself (a held answer, another wheel, a ritual with nothing to pay for). */
export const countCheck = { on: false, clauses: 0, counted: 0, turns: 0, hands: 0, wheels: { punisher: 0, badHand: 0 }, asked: 0, castable: [] as { trial: number; turn: number; by: string; card: string; why?: string }[], seen: null as null | ((w: { trial: number; turn: number; card: string; why: "punisher" | "bad hand"; thrown: string[]; drew: number }) => void) };
