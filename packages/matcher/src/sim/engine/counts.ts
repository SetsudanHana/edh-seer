/** COUNTED AMOUNTS (#1993, `countedAmounts`): what a step moves when its clause counts it, by the name derive gave the printed phrase (`CountName`, `derive/our-share.ts`).
 *  ONE EVALUATOR (`numberOf`) answers for every reader: the clause as its step runs, once (CR 608.2h: the answer is determined only once, when the effect is applied), and everybody who asks in advance what a clause will draw (`tell`).
 *  Pure and browser-safe. */
import type { CountName } from "@edh-seer/tagger/schema";
import type { ClauseAmount, ClauseStep } from "./clauses.js";

/** HOW TRUE EACH COUNT IS. `exact`: the number of the game the simulator plays. `floor`: the real game's is that or more. No other name is ever counted: the phrase stays unread. */
export const COUNTS: Readonly<Record<CountName, "exact" | "floor">> = {
  // The three seats count, though they do nothing (owner ruling 2026-11-29).
  opponents: "exact",
};
/** The opponents of a game of four. */
export const OPPONENTS = 3;

/** The amount is a number a step can move: a fixed one or a count of the list. */
export const countable = (a: ClauseAmount | undefined): boolean => a !== undefined && ("fixed" in a ? a.fixed >= 0 : "count" in a && typeof a.count === "string");
/** THE NUMBER, now. CR 107.1b: one that would be negative is zero. */
export function numberOf(a: ClauseAmount | undefined): number {
  if (a !== undefined && "fixed" in a) return a.fixed;
  if (a === undefined || !("count" in a) || a.count !== "opponents") throw new Error(`counts: ${JSON.stringify(a)} is no number a step can move`);
  return Math.max(0, OPPONENTS + (a.plus ?? 0));
}

/** What a clause's steps draw, discard and lose, all of them taken. */
export interface Told { draws: number; discards: number; loses: number }
/** TOLD IN ADVANCE: the steps' numbers as they would be asked one after another. The library is not looked at: a clause that would draw more than it holds is told whole. */
export function tell(steps: readonly ClauseStep[]): Told {
  const t: Told = { draws: 0, discards: 0, loses: 0 };
  for (const s of steps) {
    if (s.op === "draw") t.draws += numberOf(s.amount);
    else if (s.op === "discard") t.discards += numberOf(s.amount);
    else if (s.op === "lose-life") t.loses += numberOf(s.amount);
  }
  return t;
}
/** TESTS: with `on`, a clause that has resolved must have drawn what it was told to just before, and the cards our later steps were told to draw as the main phase ended must be the ones they drew. `clauses`, `turns`: how many were compared; `counted`: clauses among them with a counted number. */
export const countCheck = { on: false, clauses: 0, counted: 0, turns: 0 };
