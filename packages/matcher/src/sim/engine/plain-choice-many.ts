/** THE PLAIN CHOICE OF A HAND WITH MANY SETS (#2120): `choosePlainFast`'s answer (`plain-choice.ts`, frozen: the rule and the tie-break are stated there), where every spell is marked a helper and the search asked set after set and was not done.
 *  WHAT GREW. Marked so, a set that is not paid ends nothing (one spell more may bring the mana), so the search is cut by the mana alone; and where the best set is worth less than there is mana (a colour short, a source tapped for a spell that leaves a unit over), every set is asked: twice as many with every card of the hand. A deck of a hundred cards that makes its spells cost one or two, draws half its library and has a source that counts permanents gets there. The 277 decks do not: of 130,028 choices (60 games of each, both plays, tokens on) 31 ask 200 sets or more and the most is 1,167.
 *  THE SAME ANSWER, for every cut is of sets that are not paid, or not better:
 *  - THE COUNT (`units`). A set's pips are each paid by one unit, so for every set of colours T, those that ask for a colour of T alone are no more than the units that can be one (Hall). A set that breaks it is in no set that is paid; and the pips of what is taken and what is left, less the worst excess of a T, is the most a set of them is worth (the size of a greatest matching). The units follow which of the spells that change the board are in the set, so those are taken first, every part of them in turn.
 *  - THE WALK (`walk`). A set without one of those is paid spell by spell in the order of the hand, each step a function of what the steps before it left. Two sets that leave the same go on alike, so the states are followed, each once, and not the sets.
 *  - THE TIE-BREAK asks no list after list: a spell, in rank order, is in the first list if a payable set of the total has it and all that is settled so far.
 *  Held equal to the frozen search on random turns (`plain-choice-many.test.ts`), and at every such choice under `memoCheck` (`policy.ts`). */
import type { Choice, ChoiceSpell, Payable } from "../plain-choice.js";

export const ALL = 63;
export interface Many {
  /** The spells that change a board, as a bit each; 0 for the rest. */
  bit: (i: number) => number;
  /** By set of colours T (its bits; `ALL`: any unit), the units there can be of a colour of T, less what is spoken for, with these of the spells out. */
  units: (out: number) => Int32Array;
  pips: (i: number) => readonly (number | "any")[];
  /** What spell `i`, paid on the board with the spells `out`, leaves of `state` (0: nothing is cast yet), or -1 where it is not paid; absent where a set is not paid so. */
  walk?: (out: number, state: number, i: number) => number;
}
/** Every part of so many spells that change a board is looked at apart; with more of them the sets are asked under the count of the board with all of them out. */
const PARTS = 5;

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

export function chooseMany(spells: readonly ChoiceSpell[], mana: number, payable: Payable, rank: ((i: number) => number) | undefined, floor: number, how: Many): Choice | null {
  const fit = spells.filter((s) => s.mv <= mana).sort((a, b) => a.i - b.i);
  const change = fit.filter((s) => how.bit(s.i) !== 0), every = change.reduce((b, s) => b | how.bit(s.i), 0), apart = change.length <= PARTS;
  const turns = apart ? change : [], free = apart ? fit.filter((s) => how.bit(s.i) === 0) : fit;
  const within = new Map<number, Int32Array>();
  for (const s of fit) { const d = pipsWithin(s, how); if (d === null) return null; within.set(s.i, d); }
  const parts: ChoiceSpell[][] = [[]];
  for (const s of turns) for (const p of parts.slice()) parts.push([...p, s]);
  let top = floor;
  const steps = apart ? how.walk : undefined;
  /** A set of the total `need` or, with `need` 0, sets worth more and more (`top`): of the spells of `part`, all of them, and any of `list`; with all of `must`. */
  const look = (part: readonly ChoiceSpell[], free: readonly ChoiceSpell[], must: ReadonlySet<number>, need: number, want: number): number[] | null => {
    const all = part.reduce((b, s) => b | how.bit(s.i), 0), list = part.length === 0 ? free : steps === undefined ? [...part, ...free] : [...free, ...part].sort((a, b) => a.i - b.i), forced = part.length === 0 ? must : new Set([...must, ...part.map((s) => s.i)]);
    const n = list.length, count = countOver(list.map((s) => within.get(s.i)!), how.units(apart ? all : every)), got: number[] = [], suffix: number[] = [], cmds: number[] = [];
    suffix[n] = 0; cmds[n] = 0;
    for (let k = n - 1; k >= 0; k--) { suffix[k] = suffix[k + 1]! + list[k]!.mv; cmds[k] = cmds[k + 1]! + (list[k]!.cmd ? 1 : 0); }
    /** The place of the last spell that must be in the set. */
    let last = -1;
    for (let k = 0; k < n; k++) if (forced.has(list[k]!.i)) last = k;
    /** The set as it stands, asked; `asked`: how many were. One the walk in hand order pays is paid. */
    let asked = 0;
    const paid = (canon: number): boolean => { if (steps !== undefined && canon >= 0) return true; asked++; return payable([], got.slice().sort((a, b) => a - b)); };
    const seen = new Map<string, number>();
    /** `canon`: what the spells taken leave when each is paid on the board of the ones before it; `loose`: when each is paid on the board of them all (`orderedPayable` asks no other order of a set that is not paid so). */
    const go = (k: number, canon: number, loose: number, out: number, sum: number, c: number): boolean => {
      if (k > last) { if (need > 0) { if (sum === need) return c >= want && paid(canon); } else if (sum > top && paid(canon)) top = sum; } else if (need > 0 && sum >= need) return false;
      if (k === n) return false;
      const most = Math.min(mana, sum + suffix[k]!, count.reach(k));
      if (need > 0 ? most < need || c + cmds[k]! < want : most <= top) return false;
      let key = "";
      if (steps !== undefined) {
        // Where a pip is a mana the total goes with the state. Of the sets to one total each has its own; else the greatest is all that is asked.
        key = `${k}|${canon}|${loose}|${out}${need > 0 ? `|${sum}|${c}` : ""}`;
        const was = seen.get(key);
        if (was !== undefined && was >= sum) return false;
      }
      const before = asked, s = list[k]!;
      if (sum + s.mv <= (need > 0 ? need : mana)) {
        const next = steps === undefined || canon < 0 ? canon : steps(out, canon, s.i), wide = steps === undefined || loose < 0 ? loose : all === 0 ? next : steps(all, loose, s.i);
        if (steps === undefined || next >= 0 || wide >= 0) {
          got.push(s.i);
          count.take(k, 1);
          const ok = count.fits() && go(k + 1, next, wide, steps === undefined ? out : out | how.bit(s.i), sum + s.mv, c + (s.cmd ? 1 : 0));
          count.take(k, -1);
          if (ok) return true;
          got.pop();
        }
      }
      if (!forced.has(s.i) && go(k + 1, canon, loose, out, sum, c)) return true;
      // A state whose sets were asked by name says nothing of the sets another way to it makes.
      if (steps !== undefined && asked === before) seen.set(key, sum);
      return false;
    };
    return count.fits() && go(0, 0, 0, 0, 0, 0) ? got : null;
  };
  const none: ReadonlySet<number> = new Set();
  // Asked set by set, the most mana value first is soon near the answer; the walk goes in the order of the hand.
  const byWorth = free.slice().sort((a, b) => b.mv - a.mv || a.i - b.i);
  for (const part of parts) look(part, steps !== undefined ? free : byWorth, none, 0, 0);
  if (top === floor) return { rituals: [], spells: [], total: floor };
  const order = fit.slice().sort((a, b) => (rank === undefined ? a.i - b.i : rank(a.i) - rank(b.i) || spells.indexOf(a) - spells.indexOf(b)));
  const must = new Set<number>(), never = new Set<number>();
  const any = (want: number): ReadonlySet<number> | null => {
    const list = free.filter((s) => !never.has(s.i)), worth = byWorth.filter((s) => !never.has(s.i));
    for (const part of parts) {
      if (part.some((s) => never.has(s.i)) || turns.some((s) => must.has(s.i) && !part.includes(s))) continue;
      const got = look(part, steps !== undefined ? list : worth, must, top, want);
      if (got !== null) return new Set(got);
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
  return { rituals: [], spells: order.filter((s) => must.has(s.i)).map((s) => s.i), total: top };
}

/** THE SEARCH WITH THE COUNT, for a hand where not every spell is marked: a refused set ends its branch there where no helper is ahead, and of a payer that is not monotone a choice made another way could say something else. So it is `choosePlainFast`'s search, step for step (`most`, `first`), but a set the count refuses is not asked, and a branch is left when no set of it is worth enough by the count. */
export function searchCounted(spells: readonly ChoiceSpell[], mana: number, payable: Payable, rank: ((i: number) => number) | undefined, floor: number, how: Many): Choice | null {
  let list = spells.filter((s) => s.mv <= mana).sort((a, b) => b.mv - a.mv || a.i - b.i);
  const n = list.length, units = how.units(list.reduce((b, s) => b | how.bit(s.i), 0)), within = new Map<number, Int32Array>();
  for (const s of list) { const d = pipsWithin(s, how); if (d === null) return null; within.set(s.i, d); }
  let count = countOver(list.map((s) => within.get(s.i)!), units), suffix: number[] = [], helper: boolean[] = [], top = floor, want = 0, found: number[] | null = null;
  const set: number[] = [];
  const sums = (): void => { suffix = []; helper = []; suffix[n] = 0; helper[n] = false; for (let k = n - 1; k >= 0; k--) { suffix[k] = suffix[k + 1]! + list[k]!.mv; helper[k] = helper[k + 1]! || list[k]!.helps; } };
  const asked = (k: number): boolean => { count.take(k, 1); return count.fits() && payable([], set.slice().sort((a, b) => a - b)); };
  const most = (k: number, total: number): void => {
    if (k === n || Math.min(mana, total + suffix[k]!) <= top || !count.fits() || count.reach(k) <= top) return;
    const s = list[k]!;
    set.push(s.i);
    const ok = asked(k);
    if (ok && total + s.mv > top) top = total + s.mv;
    if (ok || helper[k + 1]) most(k + 1, total + s.mv);
    count.take(k, -1); set.pop();
    most(k + 1, total);
  };
  const first = (k: number, total: number, ok: boolean, cmds: number, cmdLeft: number): void => {
    if (found !== null) return;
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
