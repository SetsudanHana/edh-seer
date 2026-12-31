/** STATE-BASED ACTIONS, LIFE AND THE EMPTY LIBRARY (spec 2.5; E5a). What a check looks at, what the engine can act on today and the counters that say so.
 *
 *  A STATE-BASED ACTION ACTS ONLY ON A FULLY HANDLED PERMANENT (A3f). Every kind the rules list (CR 704.5) and what stands today:
 *  - CR 704.5f, toughness 0 or less: built (`checkToughness`), for a permanent whose def says `SBA_TOUGHNESS`. NO DEF SAYS IT YET: a creature printing toughness 0 or less or a star is EXEMPT (`sbaOf`), because it may enter with counters or have its toughness set by a characteristic-defining ability, which the engine
 *    reads from E7c; a creature whose own mana ability puts a counter on itself as its cost (Wall of Roots, a -0/-1 counter) is EXEMPT too, as it lowers its own toughness. Every other creature has toughness 1 or more and nothing in a product game lowers it (no damage, no -X/-X). So the check never runs in a product game (`DeckDefs.sbaMask` is 0) and the exempt cards are listed per deck (`sbaStats.exempt`).
 *  - CR 704.5b, a draw from an empty library: counted, never ends the game (that is a move of the results): `emptyDraws` and the games that had one.
 *  - CR 704.5a, life 0 or less: `life` is tracked from 40 (CR 903.7) and nothing in a product game changes it (a fetchland's life payment is not charged: the fork never charged it, and wiring it is a read in compile.ts that moves results). `mandatoryLossGames` counts the games a mandatory loss took it to 0.
 *  - CR 704.5i, a planeswalker at loyalty 0: only an ability's own cost takes loyalty here, so it goes as that is paid (`payCounters` in legacy.ts), and a creature whose last +1/+1 counter was the cost with it (CR 704.5f).
 *  - NOT BUILT, nothing to act on: CR 704.5j (the legend rule: a singleton deck makes no copy and no token), CR 704.5d (a token off the battlefield: one that leaves is in no zone at all, `giveToken` in legacy.ts), CR 903.9a (a commander in the graveyard or exile: a sacrificed one goes back to the command zone, `legacy.ts` `leave`).
 *  Nothing here is on the per-cast path: a check is made only when `Stack.sbaDirty` says something asked for one (`stack.ts`). */
import { SBA_LIFE, type Stack } from "./stack.js";
import type { CreatureDef } from "./compile.js";
import type { Game, Permanent } from "./state.js";

/** A permanent whose toughness a check reads (CR 704.5f). */
export const SBA_TOUGHNESS = 1;

/** WHAT THE LAST RUN COUNTED, for tests: no instrument reports it yet (E5b and the H-units will) (the result's bytes never carry it: a G-port moves no figure). Reset at the start of each run. */
export const sbaStats = {
  /** Checks made (CR 704.3). */
  checks: 0,
  /** Permanents a check put into a graveyard: zero in every game today. */
  kills: 0,
  /** Draws from an empty library (CR 704.5b), cards that were asked and not there. */
  emptyDraws: 0,
  /** Games with at least one such draw: each would end as a loss at the next check; counted, never ended. */
  emptyLibraryGames: 0,
  /** Games in which a mandatory life loss took ours to 0 or less (CR 704.5a, owner r3 Q12). */
  mandatoryLossGames: 0,
  /** The lowest life total any game ended with (40 when nothing moved it). */
  lowestLife: 40,
  /** The names of the cards the toughness check leaves alone (A3f), sorted. */
  exempt: [] as string[],
};
export function resetSbaStats(): void {
  sbaStats.checks = 0;
  sbaStats.kills = 0;
  sbaStats.emptyDraws = 0;
  sbaStats.emptyLibraryGames = 0;
  sbaStats.mandatoryLossGames = 0;
  sbaStats.lowestLife = STARTING_LIFE;
  sbaStats.exempt = [];
}

/** Each player's life total as the game starts (CR 903.7: a Commander game). */
export const STARTING_LIFE = 40;

/** A creature def's reading for the toughness check: the mask a permanent of it carries and whether it is exempt (A3f). Nothing but a non-creature or a creature of toughness 1 or more gets mask 0 and no exemption. */
export function sbaOf(creature: CreatureDef | null, manaLines: readonly { cost: { counters?: unknown } }[] = []): { sba: number; exempt: boolean } {
  if (creature === null) return NOT_CREATURE;
  const t = creature.toughness;
  // CEILING: a creature that prints toughness 0 or less, or a star, is exempt from the toughness check (CR 704.5f) instead of dying to it: it may enter with counters or have its toughness set by a characteristic-defining ability, which the engine reads from E7c (spec A3f); so is a creature whose own mana-line cost puts counters on itself (Wall of Roots, -0/-1), which lowers its toughness. Over the 277 gate decks 447 creature slots in 166 decks are exempt (218 distinct cards); the counter cost adds Wall of Roots in 3 of them. It is listed per deck in `sbaStats.exempt`.
  if (t === "*" || t <= 0) return EXEMPT;
  if (manaLines.some((l) => l.cost.counters === "put")) return EXEMPT;
  return NOT_CREATURE;
}
const NOT_CREATURE = { sba: 0, exempt: false };
const EXEMPT = { sba: 0, exempt: true };

/** CR 704.5f: a creature with toughness 0 or less is put into its owner's graveyard, as a single event. Only a permanent whose card has `SBA_TOUGHNESS` is looked at, and `toughnessOf` says its toughness. Returns how many died. Built for the permanent the engine handles fully (E7c); never reached by a product game. */
export function checkToughness<C, P extends Permanent<C>>(g: Game<C, P>, maskOf: (card: C) => number, toughnessOf: (card: C) => number): number {
  let died = 0;
  const bf = g.battlefield;
  for (let i = bf.length - 1; i >= 0; i--) {
    const c = bf[i]!.card;
    if (c === null || (maskOf(c) & SBA_TOUGHNESS) === 0 || toughnessOf(c) > 0) continue;
    bf.splice(i, 1);
    g.graveyard.push(c);
    died++;
  }
  return died;
}

/** CR 119.4: a player may pay life only if the total is at least the payment. THE POLICY REFUSES AN OPTIONAL PAYMENT THAT WOULD TAKE OURS TO 0 (owner r3, Q12: the rules would allow it); a mandatory one is made whenever the rules allow it. A payment made asks a check (CR 704.5a), as a loss does. Returns whether it was paid. */
export function payLife(g: { life: number }, s: Stack, n: number, optional: boolean): boolean {
  if (g.life < n) return false;
  if (optional && g.life - n <= 0) return false;
  g.life -= n;
  s.sbaDirty |= SBA_LIFE;
  return true;
}

/** CR 119.3: an effect that makes us lose life (a drawback with no "may"): the total is adjusted, and a check is asked for (CR 704.5a: 0 or less loses the game; counted per game, never hidden). */
export function loseLife(g: { life: number }, s: Stack, n: number): void {
  g.life -= n;
  s.sbaDirty |= SBA_LIFE;
}
