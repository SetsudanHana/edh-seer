/** THE GAMES THE TWO ARMS OF A PAIR SHARE (#1993). Both arms draw each game from the same streams (`gameStreams`), and the hold-up arm differs from the greedy one only from the first main phase that has a held instant in the hand: before it the reserve is empty (`reserveNow`) and the end-step spend does nothing (`stubPhase`, `heldSeen`).
 *  So a game in which no held instant reaches the hand by the end of the last main phase is ONE game, and the hold-up arm need not play it. The greedy arm writes down what each such game counted (`note`, legacy.ts), and the hold-up arm counts it again from the notes at that game's place, so every row, and every table kept in the order things were first seen, is what playing it gives.
 *  Measured over the 277 decks (both options on, 60 games each): 39% of the hold-up arm's games; every game of the 10 decks that hold no such instant.
 *  `check`: the hold-up arm plays every game, and one whose notes differ from the greedy arm's throws. `simulatePair` sets it whenever a check of the engine is on.
 *  The module's test counters (`sbaStats`, `choiceStats`) count the games played. */
export interface SharedGames {
  /** Per game, where its notes start in `log`; -1: a held instant reached the hand, and each arm plays its own. */
  at: Int32Array;
  log: number[];
  /** The notes the greedy arm wrote (`log` may hold more: a game that is not kept is written over). */
  end: number;
  check: boolean;
}

export const newSharedGames = (trials: number, check: boolean): SharedGames => ({ at: new Int32Array(trials).fill(-1), log: [], end: 0, check });
