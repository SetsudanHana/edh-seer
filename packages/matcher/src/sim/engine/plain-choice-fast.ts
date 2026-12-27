/** THE PLAIN CHOICE WITH NO RITUAL, IN LESS TIME (#1993): `choosePlain` (`plain-choice.ts`, frozen: the rule, the tie-break and the search are stated there) for a turn with no ritual in hand, which is nearly every turn (99% of them over the 18 timed decks). The same search, step for step: the same candidates in the same order, the same questions with the same lists in the same order, so the same answer whatever `payable` says of them. Only what the search keeps for itself differs: scratch arrays in place of a new list per question, sort and suffix.
 *  With at most one spell that fits there is nothing to search: none is the empty choice, and one is asked once.
 *  The lists handed to `payable` are the search's own and change after the call: it may read them, not keep them. One thread, no re-entry (`payable` makes no choice).
 *  Held equal to `choosePlain`, answers and questions both, by `plain-choice-fast.test.ts` on random turns, and at every choice under `memoCheck` (`policy.ts`). */
import type { Choice, ChoiceSpell, Payable } from "../plain-choice.js";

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
  if (ok && total + s.mv > top) top = total + s.mv;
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
export function choosePlainFast(spells: readonly ChoiceSpell[], mana: number, payable: Payable, rank?: (i: number) => number, floor = 0): Choice {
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
