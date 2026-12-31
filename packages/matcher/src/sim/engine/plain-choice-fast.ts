/** THE PLAIN CHOICE WITH NO RITUAL, IN LESS TIME (#1993): `choosePlain` (`plain-choice.ts`, frozen: the rule, the tie-break and the search are stated there) for a turn with no ritual in hand, which is nearly every turn (99% of them over the 18 timed decks). The same search, step for step: the same candidates in the same order, the same questions with the same lists in the same order, so the same answer whatever `payable` says of them. Only what the search keeps for itself differs: scratch arrays in place of a new list per question, sort and suffix.
 *  With at most one spell that fits there is nothing to search: none is the empty choice, and one is asked once.
 *  The lists handed to `payable` are the search's own and change after the call: it may read them, not keep them. One thread, no re-entry (`payable` makes no choice).
 *  Held equal to `choosePlain`, answers and questions both, by `plain-choice-fast.test.ts` on random turns, and at every choice under `memoCheck` (`policy.ts`). */
import { beats, choosePlain, type Choice, type ChoiceRitual, type ChoiceSpell, type Payable } from "../plain-choice.js";
import { chooseMany, searchCounted, type Many } from "./plain-choice-many.js";
import { ASKED, budget, budgeted, searchLimits, spend, within as briefly, type Best } from "./search-limits.js";

const NO_RITUALS: readonly number[] = [];
let fit: ChoiceSpell[] = [], n = 0, cap = 0, top = 0, want = 0, found: number[] | null = null;
let ask: Payable = () => false;
/** From place `k` on: the mana value of the spells there, and whether one of them helps. */
const suffix: number[] = [], helper: boolean[] = [];
/** The spells taken: in the order taken (`chosen`), and ascending (`asc`). */
const chosen: number[] = [], asc: number[] = [];

function sums(): void {
  suffix[n] = 0; helper[n] = false;
  for (let k = n - 1; k >= 0; k--) { suffix[k] = suffix[k + 1]! + fit[k]!.mv; helper[k] = helper[k + 1]! || fit[k]!.helps; }
}

/** THE STEPS OF A CHOICE BEFORE ITS SETS ARE COUNTED (#2120, `plain-choice-many.ts`): `searchLimits.patience`. `choiceLog.many`: was the last choice made with the count? */
let payableNow: Payable, patience = 0;
export const choiceLog = { many: false };
const TOO_MANY = new Error("plain choice: too many questions");
const within: Payable = (r, s) => { if (budget.used > patience) throw TOO_MANY; spend(ASKED); return payableNow(r, s); };
let best: Best = { set: [], mv: 0, claimed: false };

/** Phase 1: the most mana value. */
function most(k: number, total: number): void {
  const bound = total + suffix[k]!;
  if ((bound < cap ? bound : cap) <= top || k === n) return;
  const s = fit[k]!;
  let at = asc.length;
  asc.push(s.i);
  while (at > 0 && asc[at - 1]! > s.i) { asc[at] = asc[at - 1]!; at--; }
  asc[at] = s.i;
  const ok = ask(NO_RITUALS, asc);
  if (ok && total + s.mv > top) { top = total + s.mv; if (top > best.mv) best = { set: asc.slice(), mv: top, claimed: false }; }
  if (ok || helper[k + 1]) most(k + 1, total + s.mv);
  for (; at < asc.length - 1; at++) asc[at] = asc[at + 1]!;
  asc.pop();
  most(k + 1, total);
}

/** Phase 2: the first list, in rank order, of that total with `want` commanders or more. */
function first(k: number, total: number, ok: boolean, cmds: number, cmdLeft: number): void {
  if (found !== null) return;
  if (total === top) { if (ok && cmds >= want) found = chosen.slice(); return; }
  const bound = total + suffix[k]!;
  if (k === n || (bound < cap ? bound : cap) < top || cmds + cmdLeft < want) return;
  const s = fit[k]!, c = s.cmd ? 1 : 0;
  chosen.push(s.i);
  const paid = ask(NO_RITUALS, chosen);
  if (paid || helper[k + 1]) first(k + 1, total + s.mv, paid, cmds + c, cmdLeft - c);
  chosen.pop();
  first(k + 1, total, ok, cmds, cmdLeft - c);
}

/** `floor` (0: none): a set worth no more is not looked for, and with none worth more the answer is no spell and that total. It only cuts phase 1, whose bound starts there: a set worth more is reached by the same prefixes, and phase 2 reads nothing of phase 1 but the total. */
export function choosePlainFast(spells: readonly ChoiceSpell[], mana: number, payable: Payable, rank?: (i: number) => number, floor = 0, many?: () => Many | null): Choice {
  choiceLog.many = false;
  // The spells that fit, the most mana value first, then hand order (by insertion: a handful, and the order is total).
  fit = []; n = 0;
  for (const s of spells) {
    if (s.mv > mana) continue;
    let j = n++;
    fit.push(s);
    while (j > 0 && (s.mv > fit[j - 1]!.mv || (s.mv === fit[j - 1]!.mv && s.i < fit[j - 1]!.i))) { fit[j] = fit[j - 1]!; j--; }
    fit[j] = s;
  }
  if (n === 0) return { rituals: [], spells: [], total: floor };
  if (n === 1) { const s = fit[0]!; return s.mv > floor && payable(NO_RITUALS, [s.i]) ? { rituals: [], spells: [s.i], total: s.mv } : { rituals: [], spells: [], total: floor }; }
  if (many === undefined) return search(spells, mana, payable, rank, floor);
  best = { set: [], mv: floor, claimed: false };
  return budgeted(() => {
    payableNow = payable; patience = searchLimits.patience;
    try { return search(spells, mana, within, rank, floor); } catch (e) { if (e !== TOO_MANY) throw e; }
    // A set worth less than the best so far is not looked for again: that one is paid, and is found where nothing is worth more.
    const low = best.set.length > 0 ? best.mv - 1 : floor;
    const how = many(), found = (b: Best): void => { if (b.mv >= best.mv) best = b; };
    const pick = how === null ? null : (fit.every((s) => s.helps) ? chooseMany : searchCounted)(spells, mana, payable, rank, low, how, found);
    if (pick !== null) { choiceLog.many = true; return pick; }
    // The count does not serve: the search to its end.
    patience = Infinity;
    return choosePlainFast(spells, mana, within, rank, low);
  }, () => bestOf(payable, rank, floor));
}
/** THE BEST SET FOUND, where the budget is spent. A set asked by name was paid; one the walk paid is asked now, for the caller keeps the order it is paid in (`budget.closing`: the orders the walk follows are the only ones asked). */
function bestOf(payable: Payable, rank: ((i: number) => number) | undefined, floor: number): Choice {
  const none: Choice = { rituals: [], spells: [], total: floor }, had: Choice = best.set.length === 0 ? none : { rituals: [], spells: best.set.slice(), total: best.mv };
  const pick = orDearest(had, fit, payable, rank);
  if (pick !== had) return pick;
  if (pick === none) return none;
  if (best.claimed && !payable(NO_RITUALS, best.set.slice().sort((a, b) => a - b))) throw new Error(`plain choice: the set ${best.set.join(",")} is paid by the walk and not when it is asked`);
  return { rituals: [], spells: best.set.slice().sort((a, b) => (rank === undefined ? a - b : rank(a) - rank(b))), total: best.mv };
}
/** `had`, or the set of the spells taken DEAREST FIRST, each kept that is payable with those kept, where that one is better by the choice's own ranking (`beats`): a budget can end before any set was paid, and the turn then cast nothing. Asked once the budget is spent: one question a spell, each with steps of its own (`searchLimits.ask`). */
function orDearest(had: Choice, spells: readonly ChoiceSpell[], payable: Payable, rank: ((i: number) => number) | undefined, rituals: readonly number[] = NO_RITUALS): Choice {
  const of = rank ?? ((i: number): number => i), cmds = new Set<number>(), got: number[] = [];
  let total = 0;
  for (const s of spells) if (s.cmd) cmds.add(s.i);
  for (const s of spells.slice().sort((a, b) => b.mv - a.mv || Number(cmds.has(b.i)) - Number(cmds.has(a.i)) || of(a.i) - of(b.i))) {
    const set = [...got, s.i].sort((a, b) => a - b);
    if (briefly(() => payable(rituals, set))) { got.push(s.i); total += s.mv; }
  }
  const pick: Choice = { rituals: rituals.slice(), spells: got.sort((a, b) => of(a) - of(b)), total };
  // (The empty set stands for a floor: a set worth no more is no answer.)
  return (had.spells.length === 0 ? total > had.total : beats(pick, had, (i) => cmds.has(i), of)) ? pick : had;
}
/** The search, with the spells that fit listed. */
function search(spells: readonly ChoiceSpell[], mana: number, payable: Payable, rank: ((i: number) => number) | undefined, floor: number): Choice {
  ask = payable; cap = mana; top = floor; found = null;
  chosen.length = 0; asc.length = 0;
  sums();
  most(0, 0);
  if (top === floor) return { rituals: [], spells: [], total: floor };
  // By index or by rank, equal ranks in the order they stand (an insertion sort is stable, as `sort` is): a handful of spells, sorted at every choice.
  for (let k = 1; k < n; k++) {
    const s = fit[k]!, r = rank === undefined ? s.i : rank(s.i);
    let j = k;
    for (; j > 0 && (rank === undefined ? fit[j - 1]!.i : rank(fit[j - 1]!.i)) > r; j--) fit[j] = fit[j - 1]!;
    fit[j] = s;
  }
  sums();
  let cmdFit = 0;
  for (const s of fit) if (s.cmd) cmdFit++;
  for (want = cmdFit; want >= 0 && found === null; want--) first(0, 0, true, 0, cmdFit);
  // A payable set reached `top` in phase 1, and phase 2 finds one.
  if (found === null) throw new Error(`plain choice: no set of the total ${top} is found again`);
  return { rituals: [], spells: found, total: top };
}

/** THE CHOICE WITH RITUALS IN HAND: the frozen search under the budget of a choice; where that is spent, the best it found: the most mana value, then the fewest rituals, and no worse than the spells taken dearest first with none (`orDearest`).
 *  Where no spell is payable so, each ritual is tried alone, the one that makes the most first.
 *  CEILING: a spell that only two rituals together pay is not found by a choice that was cut. */
export function chooseWithRituals(spells: readonly ChoiceSpell[], rituals: readonly ChoiceRitual[], mana: number, payable: Payable, rank?: (i: number) => number): Choice {
  const some = rituals.length <= searchLimits.rituals ? rituals : rituals.slice().sort((a, b) => b.gain - a.gain || a.i - b.i).slice(0, searchLimits.rituals), mvOf = new Map(spells.map((s) => [s.i, s.mv]));
  let had: Choice = { rituals: [], spells: [], total: 0 };
  const noted: Payable = (r, s) => {
    spend(ASKED);
    if (!payable(r, s)) return false;
    let total = 0;
    for (const i of s) total += mvOf.get(i)!;
    if (total > had.total || (total === had.total && r.length < had.rituals.length)) had = { rituals: r.slice(), spells: s.slice(), total };
    return true;
  };
  return budgeted(() => choosePlain(spells, some, mana, noted, rank), () => {
    let pick = orDearest(had, spells, payable, rank);
    for (const r of some.slice().sort((a, b) => b.gain - a.gain || a.i - b.i)) { if (pick.spells.length > 0) break; pick = orDearest(pick, spells, payable, rank, [r.i]); }
    return { ...pick, spells: pick.spells.slice().sort((a, b) => (rank === undefined ? a - b : rank(a) - rank(b))) };
  });
}
