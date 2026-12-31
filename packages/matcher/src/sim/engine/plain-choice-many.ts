/** THE PLAIN CHOICE OF A HAND WITH MANY SETS (#2120): `choosePlainFast`'s answer (`plain-choice.ts`, frozen: the rule and the tie-break are stated there), where every spell is marked a helper and the search asked set after set and was not done.
 *  WHAT GREW. Marked so, a set that is not paid ends nothing (one spell more may bring the mana), so the search is cut by the mana alone; and where the best set is worth less than there is mana (a colour short, a source tapped for a spell that leaves a unit over), every set is asked: twice as many with every card of the hand. A deck of a hundred cards that makes its spells cost one or two, draws half its library and has a source that counts permanents gets there. The 277 decks do not: of 130,028 choices (60 games of each, both plays, tokens on) 31 ask 200 sets or more and the most is 1,167.
 *  THE SAME ANSWER, for every cut is of sets that are not paid, or not better:
 *  - THE COUNT (`units`). A set's pips are each paid by one unit, so for every set of colours T, those that ask for a colour of T alone are no more than the units that can be one (Hall). A set that breaks it is in no set that is paid; and the pips of what is taken and what is left, less the worst excess of a T, is the most a set of them is worth (the size of a greatest matching). The units follow which of the spells that change the board are in the set, so those are taken first, every part of them in turn.
 *  - THE WALK (`walk`). A set without one of those is paid spell by spell in the order of the hand, each step a function of what the steps before it left. Two sets that leave the same go on alike, so the states are followed, each once, and not the sets.
 *  - THE TIE-BREAK asks no list after list: a spell, in rank order, is in the first list if a payable set of the total has it and all that is settled so far.
 *  - THE ROOF (`roofOver`): what the orders themselves can come to, where a source that counts permanents is tapped before they are out. The count alone left every set between the two to be asked by name (Freyalise's deck, a hand of 47: 8 million of them, 50 seconds; now one).
 *  - ONE OF A KIND (`alike`): of the spells that change a board alike, so many are out and not which.
 *  It ends, whatever the hand: `searchLimits.choice`, spent through `budget`.
 *  Held equal to the frozen search on random turns (`plain-choice-many.test.ts`), and at every such choice under `memoCheck` (`policy.ts`). */
import type { Choice, ChoiceSpell, Payable } from "../plain-choice.js";
import { ASKED, budget, searchLimits, spend, type Best } from "./search-limits.js";

export const ALL = 63;
export interface Many {
  /** The spells that change a board, as a bit each; 0 for the rest. */
  bit: (i: number) => number;
  /** By set of colours T (its bits; `ALL`: any unit), the units there can be of a colour of T, less what is spoken for, with these of the spells out. */
  units: (out: number) => Int32Array;
  pips: (i: number) => readonly (number | "any")[];
  /** What spell `i`, paid on the board with the spells `out`, leaves of `state` (0: nothing is cast yet), or -1 where it is not paid; absent where a set is not paid so. */
  walk?: (out: number, state: number, i: number) => number;
  /** With the walk: the units there are to pay with in `state` on the board with the spells `out`: what is left over and every source not tapped. */
  left?: (out: number, state: number) => number;
  /** Spells of one name here are interchangeable (the same pips, and the same boards once they are out, whatever else is). */
  alike?: (i: number) => string;
  /** Under a reserve, in place of the walk: every state a payment of `pips` may leave of `state` on the board with the spells `out`, whatever is out at the end. */
  ways?: (out: number, state: number, pips: readonly (number | "any")[]) => readonly number[];
  /** The roof of the hand (`roofOver`); absent, it is made here where there is a walk. */
  roof?: Roof;
}
/** The most mana value ANY order pays of the spells `part` that change a board and the rest of the hand, from the spells `out` and `state` on (0, 0: from the start). */
export type Roof = (part: readonly number[], out?: number, state?: number) => number;
/** Every part of so many spells that change a board is looked at apart; with more of them the sets are asked under the count of the board with all of them out. */
const PARTS = 5;
/** So many parts where the turn is walked: the roof (`roofOver`) leaves nearly all of them out. */
const PARTS_WALKED = 4096;

/** THE COUNT OVER A LIST: what is taken of it and what is left from place k on, held against `units`. */
interface Count { take: (k: number, sign: 1 | -1) => void; /** Could what is taken be paid at all? */ fits: () => boolean; /** The most mana value of a set of what is taken and any from place k on. */ reach: (k: number) => number }
/** The pips of a spell by set of colours T: those that ask for a colour of T alone (`ALL`: every one). Null for a spell worth more than it asks for: the count is of pips and the total of mana value, and it would pass the bound. */
export function pipsWithin(s: ChoiceSpell, how: Many): Int32Array | null {
  const d = new Int32Array(ALL + 1);
  for (const p of how.pips(s.i)) for (let t = 0; t <= ALL; t++) if (p === "any" ? t === ALL : (p & ~t) === 0) d[t]!++;
  return d[ALL]! < s.mv ? null : d;
}
function countOver(within: readonly Int32Array[], units: Int32Array): Count {
  const n = within.length, taken = new Int32Array(ALL + 1), after: Int32Array[] = [];
  after[n] = new Int32Array(ALL + 1);
  for (let k = n - 1; k >= 0; k--) { const a = after[k + 1]!.slice(), d = within[k]!; for (let t = 0; t <= ALL; t++) a[t]! += d[t]!; after[k] = a; }
  return {
    take: (k, sign) => { const d = within[k]!; for (let t = 0; t <= ALL; t++) taken[t]! += sign * d[t]!; },
    fits: () => { for (let t = 0; t <= ALL; t++) if (taken[t]! > units[t]!) return false; return true; },
    reach: (k) => { const a = after[k]!; let over = 0; for (let t = 0; t <= ALL; t++) { const o = taken[t]! + a[t]! - units[t]!; if (o > over) over = o; } return taken[ALL]! + a[ALL]! - over; },
  };
}

/** THE ROOF OF A PART (#1993): the most pips ANY order can pay of the spells `part` (those that change a board; each once or not at all) and the rest of the hand, `spells`. The count takes every source at what it makes with all of the part out; but a source that counts permanents is tapped whole by the payment that needs it, mostly the first, and what comes out later adds nothing to it. So the orders are followed until no source left untapped can grow: from there on a set is worth no more than the units there are.
 *  Looser than the orders in one thing: a spell that changes no board may be cast again and again. So the states are few (what is out, what is tapped and what is left over), and a set the roof is under is in no order.
 *  UNDER A RESERVE (`how.ways`) what a payment taps depends on the board the reserve will stand on, which every spell of the set is on: every state it may leave is followed, so the roof holds whatever else is cast. The spells that change no board are paid together there, all that stand between two that do: `runs` lists what such a payment can ask for.
 *  `kindOf`: spells of one name are interchangeable in the board they make, and bring no source of their own (`state` names those); the first of a kind stands for whichever is out.
 *  CEILING: past `searchLimits.roof` steps of the choice the roof is the count's again (looser, the same answers, more sets asked). */
export function roofOver(spells: readonly number[], how: Many, kindOf: (i: number) => string, runs?: readonly (readonly (number | "any")[])[]): Roof {
  type Pips = readonly (number | "any")[];
  const left = how.left!, tops = new Map<number, (out: number, state: number) => number>();
  const nexts = how.ways ?? ((out: number, state: number, _pips: Pips, i: number): readonly number[] => { const to = how.walk!(out, state, i); return to < 0 ? [] : [to]; });
  // One of each kind of the spells that change no board: they leave the same.
  const rest = new Map<string, number>(), kinds = new Map<string, number[]>(), placeOf = new Map<number, [string, number]>();
  for (const i of spells) { const k = kindOf(i), bit = how.bit(i); if (bit !== 0) { const of = kinds.get(k); if (of === undefined) kinds.set(k, [i]); else of.push(i); placeOf.set(bit, [k, kinds.get(k)!.length]); } else if (how.pips(i).length > 0) rest.set(k, i); }
  const others: { pips: Pips; i: number; bit: number; prev: number }[] = (runs ?? [...rest.values()].map((i) => how.pips(i))).map((pips, k) => ({ pips, i: runs === undefined ? [...rest.values()][k]! : -1, bit: 0, prev: 0 }));
  /** Any spells that are out, as the first ones of their kinds. */
  const first = (out: number): number => {
    const n = new Map<string, number>();
    for (let o = out; o !== 0; o &= o - 1) { const [k] = placeOf.get(o & -o)!; n.set(k, (n.get(k) ?? 0) + 1); }
    let to = 0;
    for (const [k, c] of n) for (let j = 0; j < c; j++) to |= how.bit(kinds.get(k)![j]!);
    return to;
  };
  /** The steps the roof has had of the choice (`searchLimits.roof`), and where this question began. */
  let had = 0, begun = 0;
  return (part, from = 0, at = 0) => {
    let all = 0;
    for (const i of part) all |= how.bit(i);
    all = first(all);
    const start = budget.used;
    let top = tops.get(all);
    if (top === undefined) {
      const list = others.slice(), within = all;
      for (const of of kinds.values()) for (let j = 0; j < of.length; j++) { const bit = how.bit(of[j]!); if ((bit & within) !== 0) list.push({ pips: how.pips(of[j]!), i: of[j]!, bit, prev: j === 0 ? 0 : how.bit(of[j - 1]!) }); }
      const memo = new Map<number, number>();
      const over = (out: number, state: number): number => {
        // (Thirty bits of what is out, and fewer states than the rest of a number holds.)
        const key = state * 1_073_741_824 + out, was = memo.get(key);
        if (was !== undefined) return was;
        const most = left(within, state);
        spend(1);
        if (most === left(out, state) || had + budget.used - begun >= searchLimits.roof) { memo.set(key, most); return most; }
        // What each payment can come to at most, the most first: what cannot pass the best is left.
        const to: { most: number; pips: number; out: number; state: number }[] = [];
        for (const s of list) {
          if ((s.bit & out) !== 0 || (s.prev & ~out) !== 0 || s.pips.length > most) continue;
          spend(1);
          for (const next of nexts(out, state, s.pips, s.i)) to.push({ most: s.pips.length + left(within, next), pips: s.pips.length, out: out | s.bit, state: next });
        }
        to.sort((a, b) => b.most - a.most);
        let best = 0;
        for (const x of to) { if (Math.min(most, x.most) <= best) break; best = Math.min(most, Math.max(best, x.pips + over(x.out, x.state))); }
        memo.set(key, best);
        return best;
      };
      top = over;
      tops.set(all, top);
    }
    begun = start;
    const n = top(first(from), at);
    had += budget.used - start;
    return n;
  };
}

/** Told of a set better than those before it (`choosePlainFast`: what a spent budget leaves). */
type Found = (b: Best) => void;
const NOBODY: Found = () => {};

export function chooseMany(spells: readonly ChoiceSpell[], mana: number, payable: Payable, rank: ((i: number) => number) | undefined, floor: number, how: Many, found: Found = NOBODY): Choice | null {
  const fit = spells.filter((s) => s.mv <= mana).sort((a, b) => a.i - b.i);
  const change = fit.filter((s) => how.bit(s.i) !== 0), every = change.reduce((b, s) => b | how.bit(s.i), 0);
  const kinds = new Map(fit.map((s) => [s.i, `${how.alike === undefined ? s.i : how.alike(s.i)}|${s.mv}|${s.cmd === true}`])), kindOf = (s: ChoiceSpell): string => kinds.get(s.i)!;
  /** The parts of the spells that change a board, with all of `must` and none of `never`: of the others of a kind so many, the first of them (which of them is the same). */
  const partsOf = (must: ReadonlySet<number>, never: ReadonlySet<number>): ChoiceSpell[][] => {
    let parts: ChoiceSpell[][] = [change.filter((s) => must.has(s.i))];
    const open = new Map<string, ChoiceSpell[]>();
    for (const s of change) if (!must.has(s.i) && !never.has(s.i)) open.set(kindOf(s), [...(open.get(kindOf(s)) ?? []), s]);
    for (const of of open.values()) parts = parts.flatMap((p) => Array.from({ length: of.length + 1 }, (_, n) => [...p, ...of.slice(0, n)]));
    return parts;
  };
  const perKind = new Map<string, number>();
  for (const s of change) perKind.set(kindOf(s), (perKind.get(kindOf(s)) ?? 0) + 1);
  // (Past thirty of them two share a bit.)
  const follows = (how.walk ?? how.ways) !== undefined && how.left !== undefined && change.length <= 30, apart = follows ? [...perKind.values()].reduce((n, k) => n * (k + 1), 1) <= PARTS_WALKED : change.length <= PARTS;
  const free = apart ? fit.filter((s) => how.bit(s.i) === 0) : fit;
  const within = new Map<number, Int32Array>();
  for (const s of fit) { const d = pipsWithin(s, how); if (d === null) return null; within.set(s.i, d); }
  /** `claimed`: the last set paid was so by the walk, and not asked by name; `byWalk`: that of the set in hand. */
  let top = floor, claimed = false, byWalk = false;
  const steps = apart ? how.walk : undefined, asRoof = (r: Roof) => (part: readonly ChoiceSpell[]): number => r(part.map((s) => s.i)), roof = follows ? asRoof(how.roof ?? roofOver(fit.map((s) => s.i), how, (i) => how.alike?.(i) ?? String(i))) : null, bits = (part: readonly ChoiceSpell[]): number => part.reduce((b, s) => b | how.bit(s.i), 0);
  /** The parts to look at, the one with the most units first: what it is worth leaves the others out. */
  const inTurn = (must: ReadonlySet<number>, never: ReadonlySet<number>): ChoiceSpell[][] => { if (!apart) return [[]]; const parts = partsOf(must, never); if (roof === null) return parts; const most = new Map(parts.map((p) => [p, how.units(bits(p))[ALL]!])); return parts.sort((a, b) => most.get(b)! - most.get(a)!); };
  /** A set of the total `need` or, with `need` 0, sets worth more and more (`top`): of the spells of `part`, all of them, and any of `list`; with all of `must`. */
  const look = (part: readonly ChoiceSpell[], free: readonly ChoiceSpell[], must: ReadonlySet<number>, need: number, want: number): number[] | null => {
    const all = apart ? bits(part) : every, low = need > 0 ? need : top + 1;
    // The roof of all the spells first: it is asked once, and is mostly enough.
    if (roof !== null && (part.reduce((n, s) => n + s.mv, 0) > (need > 0 ? need : mana) || how.units(all)[ALL]! < low || roof(change) < low)) return null;
    const high = roof === null ? mana : Math.min(mana, roof(change), apart ? roof(part) : Infinity);
    if (high < low) return null;
    const list = part.length === 0 ? free : steps === undefined ? [...part, ...free] : [...free, ...part].sort((a, b) => a.i - b.i), forced = part.length === 0 ? must : new Set([...must, ...part.map((s) => s.i)]);
    spend(10 + list.length);
    const n = list.length, count = countOver(list.map((s) => within.get(s.i)!), how.units(all)), got: number[] = [], suffix: number[] = [], cmds: number[] = [];
    suffix[n] = 0; cmds[n] = 0;
    for (let k = n - 1; k >= 0; k--) { suffix[k] = suffix[k + 1]! + list[k]!.mv; cmds[k] = cmds[k + 1]! + (list[k]!.cmd ? 1 : 0); }
    /** The place of the last spell that must be in the set. */
    let last = -1;
    for (let k = 0; k < n; k++) if (forced.has(list[k]!.i)) last = k;
    /** What the part leaves when it is cast first, the cheapest first: so a source that counts it is mostly at its best when it is tapped. */
    let lead = part.length === 0 ? -1 : 0, first = 0;
    if (steps !== undefined) for (const s of part.slice().sort((a, b) => how.pips(a.i).length - how.pips(b.i).length || a.i - b.i)) { if (lead >= 0) lead = steps(first, lead, s.i); first |= how.bit(s.i); }
    /** The set as it stands, asked; `asked`: how many were. One the walk in hand order pays is paid, and so is one it pays with the part first, where each is paid on the board of them all. */
    let asked = 0;
    const paid = (canon: number, loose: number, led: number): boolean => { claimed = steps !== undefined && (canon >= 0 || (loose >= 0 && led >= 0)); if (claimed) return true; asked++; spend(ASKED); return payable([], got.slice().sort((a, b) => a - b)); };
    const seen = new Map<string, number>();
    /** `canon`: what the spells taken leave when each is paid on the board of the ones before it; `loose`: when each is paid on the board of them all (`orderedPayable` asks no other order of a set that is not paid so); `led`: when the part is cast first. */
    const go = (k: number, canon: number, loose: number, led: number, out: number, sum: number, c: number): boolean => {
      if (sum > high) return false;
      spend(1);
      if (k > last) { if (need > 0) { if (sum === need) return c >= want && paid(canon, loose, led); } else if (sum > top && paid(canon, loose, led)) { top = sum; found({ set: got.slice(), mv: sum, claimed }); } } else if (need > 0 && sum >= need) return false;
      if (k === n) return false;
      const most = Math.min(high, sum + suffix[k]!, count.reach(k));
      if (need > 0 ? most < need || c + cmds[k]! < want : most <= top) return false;
      let key = "";
      if (steps !== undefined) {
        // Where a pip is a mana the total goes with the state. Of the sets to one total each has its own; else the greatest is all that is asked.
        key = `${k}|${canon}|${loose}|${led}|${out}${need > 0 ? `|${sum}|${c}` : ""}`;
        const was = seen.get(key);
        if (was !== undefined && was >= sum) return false;
      }
      const before = asked, s = list[k]!;
      if (sum + s.mv <= (need > 0 ? need : mana)) {
        const next = steps === undefined || canon < 0 ? canon : steps(out, canon, s.i), wide = steps === undefined || loose < 0 ? loose : all === 0 ? next : steps(all, loose, s.i);
        if (steps === undefined || next >= 0 || wide >= 0) {
          const bit = how.bit(s.i);
          got.push(s.i);
          count.take(k, 1);
          const ok = count.fits() && go(k + 1, next, wide, steps === undefined || led < 0 || bit !== 0 ? led : steps(all, led, s.i), steps === undefined ? out : out | bit, sum + s.mv, c + (s.cmd ? 1 : 0));
          count.take(k, -1);
          if (ok) return true;
          got.pop();
        }
      }
      if (!forced.has(s.i) && go(k + 1, canon, loose, led, out, sum, c)) return true;
      // A state whose sets were asked by name says nothing of the sets another way to it makes.
      if (steps !== undefined && asked === before) seen.set(key, sum);
      return false;
    };
    return count.fits() && go(0, 0, 0, lead, 0, 0, 0) ? got : null;
  };
  const none: ReadonlySet<number> = new Set();
  // Asked set by set, the most mana value first is soon near the answer; the walk goes in the order of the hand.
  const byWorth = free.slice().sort((a, b) => b.mv - a.mv || a.i - b.i);
  for (const part of inTurn(none, none)) look(part, steps !== undefined ? free : byWorth, none, 0, 0);
  if (top === floor) return { rituals: [], spells: [], total: floor };
  const order = fit.slice().sort((a, b) => (rank === undefined ? a.i - b.i : rank(a.i) - rank(b.i) || spells.indexOf(a) - spells.indexOf(b)));
  const must = new Set<number>(), never = new Set<number>();
  const any = (want: number): ReadonlySet<number> | null => {
    const list = free.filter((s) => !never.has(s.i)), worth = byWorth.filter((s) => !never.has(s.i));
    for (const part of inTurn(must, never)) {
      const got = look(part, steps !== undefined ? list : worth, must, top, want);
      if (got !== null) { byWalk = claimed; found({ set: got, mv: top, claimed }); return new Set(got); }
    }
    return null;
  };
  let want = fit.filter((s) => s.cmd).length, have = any(want);
  while (have === null && want > 0) have = any(--want);
  if (have === null) throw new Error(`plain choice: no set of the total ${top} is found again`);
  let sum = 0;
  for (const s of order) {
    if (sum === top) break;
    if (sum + s.mv > top) { never.add(s.i); continue; }
    must.add(s.i);
    if (!have.has(s.i)) { const other = any(want); if (other === null) { must.delete(s.i); never.add(s.i); continue; } have = other; }
    sum += s.mv;
  }
  const pick = order.filter((s) => must.has(s.i)).map((s) => s.i);
  // Asked by name, for the caller keeps the order it is paid in.
  found({ set: pick, mv: top, claimed: byWalk });
  if (!payable([], pick.slice().sort((a, b) => a - b))) throw new Error(`plain choice: the set ${pick.join(",")} is paid by the walk and not when it is asked`);
  return { rituals: [], spells: pick, total: top };
}

/** THE SEARCH WITH THE COUNT, for a hand where not every spell is marked: a refused set ends its branch there where no helper is ahead, and of a payer that is not monotone a choice made another way could say something else. So it is `choosePlainFast`'s search, step for step (`most`, `first`), but a set the count refuses is not asked, and a branch is left when no set of it is worth enough by the count. */
export function searchCounted(spells: readonly ChoiceSpell[], mana: number, payable: Payable, rank: ((i: number) => number) | undefined, floor: number, how: Many, better: Found = NOBODY): Choice | null {
  let list = spells.filter((s) => s.mv <= mana).sort((a, b) => b.mv - a.mv || a.i - b.i);
  const n = list.length, units = how.units(list.reduce((b, s) => b | how.bit(s.i), 0)), within = new Map<number, Int32Array>();
  for (const s of list) { const d = pipsWithin(s, how); if (d === null) return null; within.set(s.i, d); }
  let count = countOver(list.map((s) => within.get(s.i)!), units), suffix: number[] = [], helper: boolean[] = [], top = floor, want = 0, found: number[] | null = null;
  const set: number[] = [];
  const sums = (): void => { suffix = []; helper = []; suffix[n] = 0; helper[n] = false; for (let k = n - 1; k >= 0; k--) { suffix[k] = suffix[k + 1]! + list[k]!.mv; helper[k] = helper[k + 1]! || list[k]!.helps; } };
  const asked = (k: number): boolean => { count.take(k, 1); if (!count.fits()) return false; spend(ASKED); return payable([], set.slice().sort((a, b) => a - b)); };
  const most = (k: number, total: number): void => {
    spend(1);
    if (k === n || Math.min(mana, total + suffix[k]!) <= top || !count.fits() || count.reach(k) <= top) return;
    const s = list[k]!;
    set.push(s.i);
    const ok = asked(k);
    if (ok && total + s.mv > top) { top = total + s.mv; better({ set: set.slice(), mv: top, claimed: false }); }
    if (ok || helper[k + 1]) most(k + 1, total + s.mv);
    count.take(k, -1); set.pop();
    most(k + 1, total);
  };
  const first = (k: number, total: number, ok: boolean, cmds: number, cmdLeft: number): void => {
    if (found !== null) return;
    spend(1);
    if (total === top) { if (ok && cmds >= want) found = set.slice(); return; }
    if (k === n || Math.min(mana, total + suffix[k]!) < top || cmds + cmdLeft < want || !count.fits() || count.reach(k) < top) return;
    const s = list[k]!, c = s.cmd ? 1 : 0;
    set.push(s.i);
    const paid = asked(k);
    if (paid || helper[k + 1]) first(k + 1, total + s.mv, paid, cmds + c, cmdLeft - c);
    count.take(k, -1); set.pop();
    first(k + 1, total, ok, cmds, cmdLeft - c);
  };
  sums();
  most(0, 0);
  if (top === floor) return { rituals: [], spells: [], total: floor };
  list = list.map((s, at) => ({ s, at })).sort((a, b) => (rank === undefined ? a.s.i - b.s.i : rank(a.s.i) - rank(b.s.i) || a.at - b.at)).map((x) => x.s);
  count = countOver(list.map((s) => within.get(s.i)!), units);
  sums();
  const cmds = list.filter((s) => s.cmd).length;
  for (want = cmds; want >= 0 && found === null; want--) first(0, 0, true, 0, cmds);
  if (found === null) throw new Error(`plain choice: no set of the total ${top} is found again`);
  return { rituals: [], spells: found, total: top };
}
