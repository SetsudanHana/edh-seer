/** THE GAME STATE (spec 2.2), as far as E3 task 1 needs it: the clock (turn, step, active player), the mana pool and the attacker count. The zones and the battlefield arrive with E3 task 2:
 *  `legacy.ts` still keeps its hand, library and board arrays as trial locals, and a field here that nothing reads would only drift from them. One `Game` is made per run and reset per trial,
 *  so the loop allocates nothing per turn. */
import type { Step } from "./turn.js";

/** The pool, one slot per colour in `COLORS` order plus colourless (CR 106.4): W U B R G C. */
export const POOL_SLOTS = 6;

export interface Game {
  /** 1-based; 0 before the first turn. */
  turn: number;
  step: Step;
  /** 0 = us, 1-3 = a seat (spec 2.3, "whose step"). */
  active: number;
  /** Emptied at every StepEnd (CR 500.5). Nothing adds to it yet: legacy.ts prices its mana from the ledger, so the pool stays at zero until E5. */
  pool: Int32Array;
  /** Creatures declared as attackers this turn. Zero until O2, which is what skips declare blockers and combat damage (CR 506.1, 508.8). */
  attackers: number;
}

export function newGame(): Game {
  return { turn: 0, step: 0 as Step, active: 0, pool: new Int32Array(POOL_SLOTS), attackers: 0 };
}

/** Back to before turn 1, in place. */
export function resetGame(g: Game): void {
  g.turn = 0;
  g.step = 0 as Step;
  g.active = 0;
  g.pool.fill(0);
  g.attackers = 0;
}
