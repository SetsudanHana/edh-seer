/** THE STEP LOOP (spec 2.3, 2.8). Every turn walks every step in CR order; each step emits StepBegin, runs its handler (the turn-based actions), and emits StepEnd, which empties the pool (CR 500.5).
 *  After our cleanup comes the seat-turn stub: seat 3's end step only (spec 2.8). It is an empty marker, but for the hold-up arm (`holdUp: "held"`), which has priority there after seat 3 passes, uses activated abilities and casts instants and cards with flash (`legacy.ts`, `stubPhase`).
 *
 *  Dispatch is a table read and a call: the handlers are built once per run by the caller, the events carry three integers to one sink, and nothing here allocates. This module is generic; what a step DOES for the
 *  legacy sim lives in `legacy.ts`. The stack and priority are `stack.ts`'s (E5a): a handler that triggers something asks for priority itself, so a step with no handler is simply its two events. */
import type { Game } from "./state.js";

/** In CR order. The numbers are the step's rule (CR 500-514); the combat steps are rules 507-511 inside the combat phase (506). */
export enum Step {
  /** CR 502 */ Untap,
  /** CR 503 */ Upkeep,
  /** CR 504 */ Draw,
  /** CR 505, the precombat main phase */ Main1,
  /** CR 507 */ BeginCombat,
  /** CR 508 */ DeclareAttackers,
  /** CR 509 */ DeclareBlockers,
  /** CR 510 */ CombatDamage,
  /** CR 511 */ EndOfCombat,
  /** CR 505, the postcombat main phase */ Main2,
  /** CR 513 */ End,
  /** CR 514 */ Cleanup,
}
export const STEP_COUNT = 12;

/** The event kinds, as integers (no object per event). */
export const EV_STEP_BEGIN = 0;
export const EV_STEP_END = 1;
export type StepEventKind = typeof EV_STEP_BEGIN | typeof EV_STEP_END;

/** The seat whose end step is the stub (spec 2.8): the last in turn order, so we get priority there after it passes (CR 513.1, 117.3d). */
export const SEAT_STUB = 3;

export interface TurnHooks {
  /** One per `Step`, `null` for none. Run between the step's StepBegin and StepEnd, with `game.step`, `game.active` and `game.turn` set. */
  handlers: (null | (() => void))[];
  /** Seat 3's end step: what we do with priority there, `null` for nothing. */
  stub: null | (() => void);
  /** Every StepBegin and StepEnd, with the step and its active player. `null` when nobody listens. */
  sink: null | ((kind: StepEventKind, step: Step, active: number) => void);
}

/** One step: StepBegin, the handler, StepEnd (CR 500.5: the pool empties as the step ends). */
function runStep(g: Game, h: TurnHooks, step: Step, active: number, body: null | (() => void)): void {
  g.step = step;
  g.active = active;
  const sink = h.sink;
  if (sink !== null) sink(EV_STEP_BEGIN, step, active);
  if (body !== null) body();
  // A loop, not `fill`: six slots, at every step of every turn.
  const pool = g.pool;
  for (let i = 0; i < pool.length; i++) pool[i] = 0;
  if (sink !== null) sink(EV_STEP_END, step, active);
}

/** Our turn: every step in order. Declare blockers and combat damage are skipped when no creature attacked (CR 506.1, 508.8). */
export function playTurn(g: Game, h: TurnHooks, turn: number): void {
  g.turn = turn;
  g.landsPlayed = 0;
  g.landsAllowed = 1;
  const hs = h.handlers;
  for (let s = 0; s < STEP_COUNT; s++) {
    if ((s === Step.DeclareBlockers || s === Step.CombatDamage) && g.attackers === 0) continue;
    runStep(g, h, s as Step, 0, hs[s]!);
  }
}

/** The seat-turn stub (spec 2.8): seat 3's end step (CR 513), after our cleanup and before the next untap. */
export function playSeatStub(g: Game, h: TurnHooks): void {
  runStep(g, h, Step.End, SEAT_STUB, h.stub);
}

/** Our turn, then the stub. */
export function playRound(g: Game, h: TurnHooks, turn: number): void {
  playTurn(g, h, turn);
  playSeatStub(g, h);
}
