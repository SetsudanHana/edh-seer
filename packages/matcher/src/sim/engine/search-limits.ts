/** WHERE THE SEARCHES OF THE PLAIN CHOICE STOP (#1993), in counted steps, never in time: the same deck and seed stop at the same place on every machine. `searchLog` says when one did, and how far the self-checks got: a check that was not finished is counted, not passed. */
export const searchLimits = {
  /** CEILING: the steps of one choice (a set asked by name counts for fifty); past them the best set found so far is the choice, not proven the best nor the first by the tie-break. Measured 2026-12-31: the 277 decks (2,000 games, both plays) take 3,972 at most, and the lists that draw fifty cards (Freyalise's, 12,000 games, and twelve with basic lands swapped, 2,000 of each) 21,340. What it would cost, on her 12,000 games: with 3,000 steps 7 choices are cut and with 1,000, 13, and no card or cast is lost over the games that differ; with 300, 69, and 1.4 casts a game of those. */
  choice: 300_000,
  /** CEILING: the points of the search for an order of ONE set; past them only the order with its helpers first, the cheapest first, is asked, and the set is not paid if that one is not. The same games take 290 at most. */
  points: 20_000,
  /** CEILING: the orders asked in turn of a set the search cannot name the states of (a spell with no pip among more than eight), before the same answer. None of the same games asks one. */
  orders: 10_000,
  /** The points of the search for an order after which the roof of what is left is asked (`roofLeft`, legacy.ts): a set of few orders is settled by then. */
  roofAfter: 200,
  /** `memoCheck`: the orders asked of the sets of one plain step, and the sets asked of one choice by the frozen search, to hold the answer against. */
  orderCheck: 100_000, choiceCheck: 10_000,
};
export const searchLog = {
  /** Searches stopped by a limit. */
  choices: 0, points: 0, orders: 0,
  /** The most steps one took. */
  most: { choice: 0, points: 0, orders: 0 },
  /** `memoCheck`: sets held against every order of them, and choices against the frozen search; and those not, for there were too many. */
  ordersChecked: 0, ordersUnchecked: 0, choicesChecked: 0, choicesUnchecked: 0,
};
/** Thrown by a search that reached its limit, and caught where it began. */
export const STOP = new Error("a search of the plain choice reached its limit");
/** `ask` for up to `limit` questions, then `STOP`. */
export const upTo = <A extends unknown[]>(limit: number, ask: (...a: A) => boolean, seen?: (n: number) => void): ((...a: A) => boolean) => { let n = 0; return (...a) => { if (n >= limit) throw STOP; n++; seen?.(n); return ask(...a); }; };
/** What `f` answers, or undefined where it was stopped. */
export const orStopped = <T>(f: () => T): T | undefined => { try { return f(); } catch (e) { if (e !== STOP) throw e; return undefined; } };
