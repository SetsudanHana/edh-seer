/** WHERE THE SEARCHES OF THE PLAIN CHOICE STOP (#1993), in counted steps, never in time: the same deck and seed stop at the same place on every machine. `searchLog` says when one did, and how far the self-checks got: a check that was not finished is counted, not passed.
 *  ONE BUDGET A CHOICE (`budget`): all that a choice does is spent from it (the questions, the points of every search for an order, the steps of the roof, the boards built), and every entry of a map costs a step at least, so the memory ends with it. A step is about a microsecond: a payment decided is ten. */
export const searchLimits = {
  /** CEILING: the steps of one choice; past them the best set found so far is the choice, not proven the best nor the first by the tie-break. Measured 2026-12-31: no choice of the 277 decks is cut (2,000 games, both plays: 59,566 at most), nor of Freyalise's own list (12,000 games: 197,376 at most). Of 253 made lists of 2,000 games in each play (hers with three creatures, or with twenty-five Elves and eight sources that count, or with rituals or answers) 101 games of 1,012,000 hold one; against ten times as many steps (where 13 are cut still) 84 of those differ, by 0.3 cards seen, 0.9 casts and 1.4 mana fewer a game. */
  choice: 300_000,
  /** CEILING: the steps of all the choices of one game together; once they are spent a choice has `least`. The longest of the made lists' games took 0.31 s alone and 0.45 s with three run at once, where some did not end. */
  game: 300_000, least: 10_000,
  /** The steps the first search of a choice has (`choosePlainFast`) before the sets are counted (`chooseMany`): the same answer, for less where the sets are many. */
  patience: 20_000,
  /** The steps of a choice that may go to the roof (`roofOver`): past them it is the count's (looser, the same answers, more sets asked). */
  roof: 100_000,
  /** CEILING: the points of the search for an order of ONE set; past them only the hand's order and the one with its helpers first, the cheapest first, are asked, and the set is not paid if neither is. The same games take 213 at most; Freyalise's own list passes it in no game of 12,000. */
  points: 1_000,
  /** CEILING: the orders asked in turn of a set the search cannot name the states of (a spell with no pip among more than eight), before the same answer. None of the same games asks one. */
  orders: 10_000,
  /** CEILING: of more rituals in hand only so many, those that make the most, are looked at: every part of them is listed (`choosePlain`, frozen). */
  rituals: 12,
  /** The steps of each question asked once the budget is spent (`orDearest`: one a spell); one that takes more is a no. */
  ask: 3_000,
  /** The points of the search for an order after which the roof of what is left is asked, where the choice has not asked it yet: a set of few orders is settled by then. */
  roofAfter: 200,
  /** `memoCheck`: the orders asked of the sets of one plain step, and the sets asked of one choice by the frozen search, to hold the answer against. */
  orderCheck: 100_000, choiceCheck: 10_000,
};
export const searchLog = {
  /** Searches stopped by a limit. */
  choices: 0, points: 0, orders: 0,
  /** The most steps one took; `closing`: the questions after a spent budget, beside it. */
  most: { choice: 0, game: 0, points: 0, orders: 0, closing: 0 },
  /** `memoCheck`: sets held against every order of them, and choices against the frozen search; and those not, for there were too many. */
  ordersChecked: 0, ordersUnchecked: 0, choicesChecked: 0, choicesUnchecked: 0,
};
/** Thrown by the search of one set that reached its limit, and caught where it began. */
export const STOP = new Error("a search of the plain choice reached its limit");
/** Thrown where a choice has spent its budget, and caught by the choice alone: no set is answered by it. */
export const SPENT = new Error("a plain choice spent its budget");
/** `ask` for up to `limit` questions, then `STOP`. */
export const upTo = <A extends unknown[]>(limit: number, ask: (...a: A) => boolean, seen?: (n: number) => void): ((...a: A) => boolean) => { let n = 0; return (...a) => { if (n >= limit) throw STOP; n++; seen?.(n); return ask(...a); }; };
/** What `f` answers, or undefined where it was stopped. */
export const orStopped = <T>(f: () => T): T | undefined => { try { return f(); } catch (e) { if (e !== STOP) throw e; return undefined; } };

/** The budget of the choice being made; `limit` is Infinity where none is. `game`: what the choices of this game have spent. `closing`: it is spent, and the set it found is asked for its order. */
export const budget = { used: 0, limit: Infinity, game: 0, closing: false };
export const spend = (n: number): void => { budget.used += n; if (budget.used > budget.limit) throw SPENT; };
/** `choose` under a budget of its own; where that is spent, what `best` makes of the best set found. */
export function budgeted<T>(choose: () => T, best: () => T): T {
  budget.used = 0; budget.closing = false;
  budget.limit = Math.max(searchLimits.least, Math.min(searchLimits.choice, searchLimits.game - budget.game));
  let spent = -1;
  try { return choose(); } catch (e) {
    if (e !== SPENT) throw e;
    searchLog.choices++;
    spent = budget.used;
    budget.limit = Infinity; budget.closing = true;
    return best();
  } finally {
    // (What was asked after the budget has a bound of its own, and takes nothing of the game's.)
    const own = spent < 0 ? budget.used : spent;
    budget.game += own;
    if (own > searchLog.most.choice) searchLog.most.choice = own;
    if (budget.used - own > searchLog.most.closing) searchLog.most.closing = budget.used - own;
    if (budget.game > searchLog.most.game) searchLog.most.game = budget.game;
    budget.limit = Infinity; budget.closing = false;
  }
}
/** `f` (a self-check that chooses again) with the steps of a game to itself, and the game's as they were after it. */
export function apart<T>(f: () => T): T { const { game } = budget, most = { ...searchLog.most }; budget.game = 0; try { return f(); } finally { budget.game = game; searchLog.most = most; } }

/** `f` (a self-check inside a choice) for nothing: what the choice has spent stands as it was. */
export function unspent<T>(f: () => T): T { const { used, limit } = budget; budget.limit = Infinity; try { return f(); } finally { budget.used = used; budget.limit = limit; } }

/** `f`, a question asked once the budget is spent, with `searchLimits.ask` steps of its own: past them it is a no. */
export function within(f: () => boolean): boolean {
  const { limit } = budget;
  budget.limit = budget.used + searchLimits.ask;
  try { return f(); } catch (e) { if (e !== SPENT) throw e; return false; } finally { budget.limit = limit; }
}

/** What a question costs beside what `payable` spends to answer it. */
export const ASKED = 5;
/** The best set a choice has found so far, paid; `claimed`: by the walk (`plain-choice-many.ts`), and not asked by name yet. */
export interface Best { set: readonly number[]; mv: number; claimed: boolean }
