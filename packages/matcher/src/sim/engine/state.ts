/** THE GAME STATE (spec 2.2), as far as E3 needs it: the clock (turn, step, active player), the mana pool, the attacker count, the zones legacy keeps (library, hand, command) and the battlefield.
 *  One `Game` is made per run and reset per trial, so the loop allocates nothing per turn. The zones hold whatever the caller's card is (`C`: legacy.ts's `DeckSlot`, the slot reference it has always used; a CardId index when the
 *  engine owns the deck, E4). WHAT IS NOT HERE, because legacy does not track it: damage and per-turn use (nothing reads them); counters are on a `Permanent` (E5b T3). */
import type { Step } from "./turn.js";
import { STARTING_LIFE } from "./sba.js";
import type { TokenRow } from "./token-kinds.js";

/** The pool, one slot per colour in `COLORS` order plus colourless (CR 106.4): W U B R G C. */
export const POOL_SLOTS = 6;

/** A permanent on the battlefield (spec 2.2). `card` is null for a permanent that is no card of the deck (none is made today: a land-fetch commander's search is a clause, and the land it finds is a real card). `tapped` is how it ENTERED (a land that enters
 *  tapped); legacy prices its mana from the ledger per turn and never taps one: E4a sets it as a land enters, from its compiled replacement (`compile.ts`), and the untap step clears it. */
export interface Permanent<C = unknown> {
  card: C | null;
  tapped: boolean;
  /** The turn it entered, 1-based. */
  enteredTurn: number;
  /** COUNTERS on it, by kind (CR 122.1; E5b T3): absent until the first is put there, so a game that never counts keeps the shape it always had. */
  counters?: Record<string, number>;
}

export interface Game<C = unknown, P extends Permanent<C> = Permanent<C>> {
  /** 1-based; 0 before the first turn. */
  turn: number;
  step: Step;
  /** 0 = us, 1-3 = a seat (spec 2.3, "whose step"). */
  active: number;
  /** Emptied at every StepEnd (CR 500.5). Nothing adds to it yet: legacy.ts prices its mana from the ledger, so the pool stays at zero until E5. */
  pool: Int32Array;
  /** Creatures declared as attackers this turn. Zero until O2, which is what skips declare blockers and combat damage (CR 506.1, 508.8). */
  attackers: number;
  /** The lands played this turn and the most the turn allows (CR 305.2: one, until an effect adds more). `turn.ts` resets both as a turn begins. Only a PLAYED land counts: a land a search puts onto the battlefield does not (CR 305.2). */
  landsPlayed: number;
  landsAllowed: number;
  /** Everything on the battlefield, in the order it entered. The board arrays legacy.ts reads are views of it, kept by its one `enter()`. */
  battlefield: P[];
  /** THE TOKENS OF OURS (`tokens.ts`), one row for each effect that made some, in that order: beside the battlefield, never in it. Empty unless the option `tokens` is on. */
  tokens: TokenRow[];
  /** Top first (index 0 is the next draw). Made per trial by the shuffle: a reset lets go of the old one. */
  library: C[];
  /** The hand, in the order the cards arrived. A commander that makes mana is in it for its mana (legacy.ts treats it as the command zone's: its def's `startsInCommand`). */
  hand: C[];
  /** Every card that has died, been sacrificed or been discarded, a resolved instant or sorcery included, in the order it went. */
  graveyard: C[];
  /** Nothing in legacy exiles a card, so this stays empty until a unit models one. */
  exile: C[];
  /** The commanders still in the command zone, the ones not in `hand`; a cast one leaves it. */
  command: C[];
  /** OURS (CR 903.7: 40 as a Commander game starts). Nothing in a product game changes it yet (`sba.ts`). */
  life: number;
}

export function newGame<C = unknown, P extends Permanent<C> = Permanent<C>>(): Game<C, P> {
  return { turn: 0, step: 0 as Step, active: 0, pool: new Int32Array(POOL_SLOTS), attackers: 0, landsPlayed: 0, landsAllowed: 1, battlefield: [], tokens: [], library: [], hand: [], command: [], graveyard: [], exile: [], life: STARTING_LIFE };
}

/** Back to before turn 1, in place. */
export function resetGame<C, P extends Permanent<C>>(g: Game<C, P>): void {
  g.turn = 0;
  g.step = 0 as Step;
  g.active = 0;
  g.pool.fill(0);
  g.attackers = 0;
  g.landsPlayed = 0;
  g.landsAllowed = 1;
  g.battlefield.length = 0;
  g.tokens.length = 0;
  g.command.length = 0;
  g.graveyard.length = 0;
  g.exile.length = 0;
  g.life = STARTING_LIFE;
  // The library and the hand are the trial's own arrays (the shuffle makes them), so a reset only lets go of them.
  g.library = [];
  g.hand = [];
}
