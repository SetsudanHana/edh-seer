/** WHICH PLAIN SPELLS A TURN CASTS (rebuild unit 4.2, owner ruling 2026-12-05: "having one mana and using Dark Ritual to cast one mana spell is wasteful, given you could cast it without dark ritual; you should always maximize
 *  value and tempo, not cast the first cheapest spell"). Pure: the turn's payments are asked of `payable`, which the simulation answers with its exact ledger (`pay-ledger.ts`) and the fuzz with the reference model.
 *
 *  THE CHOICE. From the plain spells the player could cast and the rituals in hand, the SET (some rituals, some spells) that maximises the TOTAL MANA VALUE OF THE NON-RITUAL SPELLS CAST (an X spell at X = 1, at that mana value),
 *  among the sets the ledger can pay. A ritual is cast only if it raises that total; it is never used for what the lands already pay.
 *  THE TIE-BREAK, in this order, and nothing else:
 *    1. the highest total mana value;
 *    2. the FEWEST RITUALS spent;
 *    3. the MOST COMMANDERS cast from the command zone (owner ruling 2026-12-05: "fewer rituals spent, then the commander, then canonical order");
 *    4. the lexicographically smallest set of hand indices (every card of the set, rituals and spells, as one ascending list, compared element by element; a list that is a prefix of another is the smaller). Hand index is the
 *       canonical deck order: the hand is built from the shuffle.
 *  TIE-BREAK (4) READS `rank`, a caller's priority for each index (default: the index itself, i.e. hand order, which is what goldfish.ts and the frozen path get). The simulation passes, under `streams: "perGame"`, a uniformly random permutation from the game's POLICY stream (E1b, owner ruling M4:
 *  "TIES: a separate random policy stream"), so among sets tied on (1) to (3) the set whose ranks, ascending, compare smallest wins. That is a random order of the CARDS, not a uniform pick over the tied SETS (it favours sets with more cards: {A,B} against {C} is 2/3 for {A,B}); it is the same distribution hand order gave, with the shuffle's order replaced by the policy stream's. The ranks change only this last key, never what is payable.
 *  The comparison is total, so the answer does not depend on the order the search explores (a test permutes the input).
 *  THE COMMANDER IN THE COMMAND ZONE is a candidate like any spell (D1 rule P13, unit 4.5e; owner ruling 2026-12-05, "maximize value and tempo"), at its cost's mana value. The caller gives it the index `hand.length + k` (k its place among the commanders still to cast), so it collides with no hand card. Its index is NOT what ranks it: the caller marks it `cmd`, and tie-break (3) counts the commanders of a set, so at equal mana value, and equal rituals, the commander is cast and the hand card waits; only among sets with the same commander count does the index list (4) decide. A commander that makes mana is a hand card, not this.
 *  A spell that costs nothing (mana value 0) is not in the search: the caller casts it first, whatever else happens.
 *
 *  THE SEARCH. Exact, no cap, no truncation, no sampling. PHASE 1 finds the highest total and the fewest rituals that reach it: the subsets of the rituals smallest first and, for each, every subset of the spells, largest mana value first;
 *  a branch is cut when its UPPER BOUND (the total so far plus the mana value of every spell not yet decided that fits the turn's producible mana, itself capped by that mana plus what the ritual subset nets) cannot STRICTLY beat the best,
 *  and when its chosen spells cannot be paid, unless an undecided spell `helps` (a permanent that can enlarge a later payment's board: payability is monotone only without one). PHASE 2 is the tie-break: for every ritual subset of
 *  the fewest size, the most commanders a set of the total can hold (counts tried from the most down), and at that count the spells in `rank` order (hand-index order by default), include first, cut by the same bound at the best total, so the first set that reaches the total is its smallest list; then the best set across those subsets under `beats`.
 *
 *  THE ORDER INSIDE A SET: rituals first (by hand index), then the spells (by hand index). Without a `helps` card in the set it is the only order that matters: every step is then paid against the same board, a ritual's mana is
 *  born at its step, and a ritual cast earlier only adds mana to every step after it (the pool empties between steps, CR 106.4, so no step's pips can use what a LATER step makes). With one, the board a step is paid against depends on what was
 *  cast before it, so `orderedPayable` tries every order of the set (the fuzz's reference enumerates every order, always, and agrees). */

/** `cmd`: the spell is a commander cast from the command zone (the caller's index for it is `hand.length + k`; the index is not renumbered). */
export interface ChoiceSpell { i: number; mv: number; helps: boolean; cmd?: boolean }
export interface ChoiceRitual { i: number; /** What the ritual's mana adds net of its own cost. */ gain: number }
export interface Choice { rituals: number[]; spells: number[]; total: number }

/** Does the ledger pay `rituals` then `spells` (hand indices; the caller reads the order from `orderedPayable`)? */
export type Payable = (rituals: readonly number[], spells: readonly number[]) => boolean;

/** An instrument, not a result: how much work the choices did (ledger questions asked, and searches run). Read by the measurement script; written nowhere else. */
export const choiceStats = { searches: 0, payableCalls: 0, maxPayableCalls: 0 };

const cmpIdx = (a: readonly number[], b: readonly number[]): number => {
  for (let k = 0; k < Math.min(a.length, b.length); k++) if (a[k] !== b[k]) return a[k]! - b[k]!;
  return a.length - b.length;
};
const sortedUnion = (r: readonly number[], s: readonly number[], rank: (i: number) => number = (i) => i): number[] => [...r, ...s].map(rank).sort((x, y) => x - y);

/** True when `a` beats `b`: more mana value, then fewer rituals, then MORE commanders (`isCmd` says which spell indices are commanders; none when omitted), then the smaller index list. */
export function beats(a: Choice, b: Choice, isCmd: (i: number) => boolean = () => false, rank?: (i: number) => number): boolean {
  if (a.total !== b.total) return a.total > b.total;
  if (a.rituals.length !== b.rituals.length) return a.rituals.length < b.rituals.length;
  const ca = a.spells.filter(isCmd).length, cb = b.spells.filter(isCmd).length;
  if (ca !== cb) return ca > cb;
  return cmpIdx(sortedUnion(a.rituals, a.spells, rank), sortedUnion(b.rituals, b.spells, rank)) < 0;
}

/** `mana`: the most the board (its sources on the biggest board any cast could make, hold-up taken off) can ever pay in the turn. */
export function choosePlain(spells: readonly ChoiceSpell[], rituals: readonly ChoiceRitual[], mana: number, payable: Payable, rank: (i: number) => number = (i) => i): Choice {
  choiceStats.searches++;
  const before = choiceStats.payableCalls;
  const cmdIdx = new Set(spells.filter((x) => x.cmd).map((x) => x.i));
  const isCmd = (i: number): boolean => cmdIdx.has(i);
  const ask: Payable = (r, s) => { choiceStats.payableCalls++; return payable(r, s); };
  const subsets: ChoiceRitual[][] = [[]];
  for (const r of rituals.slice().sort((a, b) => a.i - b.i)) for (const s of subsets.slice()) subsets.push([...s, r]);
  subsets.sort((a, b) => a.length - b.length);
  /** The spells that fit a ritual subset's producible mana, in the order given, with the suffix sums the bound reads. */
  const prepare = (R: readonly ChoiceRitual[], order: (a: ChoiceSpell, b: ChoiceSpell) => number): { cap: number; fit: ChoiceSpell[]; suffix: number[]; helper: boolean[] } => {
    const cap = mana + R.reduce((n, r) => n + r.gain, 0);
    const fit = spells.filter((s) => s.mv <= cap).sort(order);
    const suffix = new Array<number>(fit.length + 1).fill(0);
    const helper = new Array<boolean>(fit.length + 1).fill(false);
    for (let k = fit.length - 1; k >= 0; k--) { suffix[k] = suffix[k + 1]! + fit[k]!.mv; helper[k] = helper[k + 1]! || fit[k]!.helps; }
    return { cap, fit, suffix, helper };
  };

  // PHASE 1: THE MOST MANA VALUE, and the fewest rituals that reach it. Ritual subsets smallest first; a branch is cut unless it could STRICTLY beat the best (an equal total gains nothing here: the tie is decided in phase 2).
  // Spells largest first, so the first dive is already close to the answer.
  let top = 0;
  let topRituals = 0;
  for (const R of subsets) {
    const rIdx = R.map((r) => r.i);
    const { cap, fit, suffix, helper } = prepare(R, (a, b) => b.mv - a.mv || a.i - b.i);
    // A subset of rituals no spell can help is dead when it cannot be paid alone.
    if (R.length > 0 && !helper[0] && !ask(rIdx, [])) continue;
    const chosen: number[] = [];
    const go = (k: number, total: number): void => {
      if (Math.min(cap, total + suffix[k]!) <= top || k === fit.length) return;
      const s = fit[k]!;
      chosen.push(s.i);
      const ok = ask(rIdx, chosen.slice().sort((x, y) => x - y));
      if (ok && total + s.mv > top) { top = total + s.mv; topRituals = R.length; }
      if (ok || helper[k + 1]) go(k + 1, total + s.mv);
      chosen.pop();
      go(k + 1, total);
    };
    go(0, 0);
  }
  if (top === 0) { choiceStats.maxPayableCalls = Math.max(choiceStats.maxPayableCalls, choiceStats.payableCalls - before); return { rituals: [], spells: [], total: 0 }; }

  // PHASE 2: THE TIE-BREAK. Of the ritual subsets of that size, each with its smallest spell list (hand index, ascending: include first, so the first set that reaches the total is the smallest), the smallest index list overall.
  // Every spell has a mana value above 0, so two sets of the same total are never a prefix of one another.
  let best: Choice | null = null;
  for (const R of subsets.filter((x) => x.length === topRituals)) {
    const rIdx = R.map((r) => r.i);
    const { cap, fit, suffix, helper } = prepare(R, (a, b) => rank(a.i) - rank(b.i));
    if (cap < top) continue;
    if (R.length > 0 && !helper[0] && !ask(rIdx, [])) continue;
    // The most commanders a set of that total can hold, then within that the smallest list: for each commander count `want` from the most down, the first (smallest-list) set with at least that many; the first count that has one is the maximum.
    const cmdFit = fit.filter((x) => x.cmd).length;
    let found: number[] | null = null;
    for (let want = cmdFit; want >= 0 && !found; want--) {
      const chosen: number[] = [];
      const go = (k: number, total: number, ok: boolean, cmds: number, cmdLeft: number): void => {
        if (found) return;
        if (total === top) { if (ok && cmds >= want) found = chosen.slice(); return; }
        if (k === fit.length || Math.min(cap, total + suffix[k]!) < top || cmds + cmdLeft < want) return;
        const s = fit[k]!;
        const left = cmdLeft - (s.cmd ? 1 : 0);
        chosen.push(s.i);
        const paid = ask(rIdx, chosen.slice());
        if (paid || helper[k + 1]) go(k + 1, total + s.mv, paid, cmds + (s.cmd ? 1 : 0), left);
        chosen.pop();
        go(k + 1, total, ok, cmds, left);
      };
      go(0, 0, true, 0, cmdFit);
    }
    if (found) {
      const cand: Choice = { rituals: rIdx, spells: found, total: top };
      if (best === null || beats(cand, best, isCmd, rank)) best = cand;
    }
  }
  choiceStats.maxPayableCalls = Math.max(choiceStats.maxPayableCalls, choiceStats.payableCalls - before);
  // Phase 1 reached `top` with a payable set, and phase 2 reaches the same sets by another route: it finds one.
  return best!;
}

/** The first order of `items` that `pays`, or null. Canonical first: rituals by hand index, then spells by hand index. Then, because the order matters in two cases and in no other (the fuzz's reference tries every order of every set and agrees):
 *  - TWO RITUALS: one can be paid with the other's mana (a {B} ritual from a ritual that adds {B}), so every order of the rituals is tried, the spells after them in hand order;
 *  - A SPELL THAT HELPS (a permanent that can enlarge a later board): every order of the whole set is tried.
 *  `relaxed`, when given, is asked first of the set: false means no order can pay (boards only grow, so the biggest board for every step is at least as generous as any order), and the orders are not enumerated. */
export function orderedPayable<T extends { i: number; ritual: boolean; helps: boolean }>(items: readonly T[], pays: (order: readonly T[]) => boolean, relaxed?: (set: readonly T[]) => boolean): T[] | null {
  const canon = items.slice().sort((a, b) => Number(b.ritual) - Number(a.ritual) || a.i - b.i);
  if (pays(canon)) return canon;
  const rits = canon.filter((x) => x.ritual);
  const full = canon.some((x) => x.helps);
  if (!full && rits.length < 2) return null;
  // THE RELAXATION: every payment against the biggest board there could be (every permanent of the set out, every ritual's mana born) cannot be paid LESS easily than in any order, so when it fails no order pays.
  if (relaxed && !relaxed(canon)) return null;
  const movable = full ? canon : rits;
  const fixed = full ? [] : canon.filter((x) => !x.ritual);
  let found: T[] | null = null;
  const used = new Array<boolean>(movable.length).fill(false);
  const pick: T[] = [];
  const rec = (): void => {
    if (found) return;
    if (pick.length === movable.length) { const order = [...pick, ...fixed]; if (pays(order)) found = order; return; }
    for (let k = 0; k < movable.length; k++) {
      if (used[k]) continue;
      used[k] = true; pick.push(movable[k]!);
      rec();
      pick.pop(); used[k] = false;
      if (found) return;
    }
  };
  rec();
  return found;
}
