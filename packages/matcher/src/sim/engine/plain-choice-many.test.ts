import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import type { DeckCard } from "../../types.js";
import { choosePlain, type Choice, type ChoiceSpell, type Payable } from "../plain-choice.js";
import { simulateLegacy } from "./legacy.js";
import { choiceLog, choosePlainFast, chooseWithRituals } from "./plain-choice-fast.js";
import { ALL, chooseMany, pipsWithin, roofOver, searchCounted, type Many } from "./plain-choice-many.js";
import { budget, searchLimits, searchLog, spend } from "./search-limits.js";

/** THE CHOICE BY THE COUNT (#2120, `plain-choice-many.ts`) against the frozen search on small turns that are played out: sources of one unit each, spells of coloured and generic pips paid one after another by the narrowest unit that fits, and spells that bring sources once they are out. */
const rng = (seed: number) => (): number => { seed = (seed + 0x6d2b79f5) | 0; let x = Math.imul(seed ^ (seed >>> 15), 1 | seed); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
type Pips = (number | "any")[];
interface Turn { spells: ChoiceSpell[]; mana: number; pay: Payable; how: Many; rank: ((i: number) => number) | undefined; changers: number }
const width = (c: number): number => { let n = 0; for (; c > 0; c &= c - 1) n++; return n; };

/** `most`: up to so many spells. `alike`: the spells are one or two mana (a hand of reduced costs). */
function turn(r: () => number, most: number, alike: boolean): Turn {
  const at = (k: number): number => Math.floor(r() * k), COL = [1, 2, 4], colours = (): number => (r() < 0.6 ? COL[at(3)]! : r() < 0.5 ? COL[at(3)]! | COL[at(3)]! : 7);
  const n = 2 + at(most - 1), base = Array.from({ length: at(7) }, colours), pips = new Map<number, Pips>(), adds = new Map<number, number[]>();
  const spells: ChoiceSpell[] = [];
  for (let i = 0; i < n; i++) {
    const p: Pips = Array.from({ length: 1 + at(alike ? 2 : 4) }, () => (r() < 0.45 ? "any" : COL[at(3)]!));
    pips.set(i, p);
    if (r() < 0.2) adds.set(i, Array.from({ length: 1 + at(2) }, colours));
    spells.push({ i, mv: p.length, helps: true, ...(r() < 0.1 ? { cmd: true } : {}) });
  }
  const bits = new Map<number, number>();
  for (const i of adds.keys()) bits.set(i, 1 << bits.size);
  const units = [...base.map((c) => ({ c, by: 0 })), ...[...adds].flatMap(([i, cs]) => cs.map((c) => ({ c, by: bits.get(i)! })))];
  /** What paying `i` on the board with `out` leaves: the units used, a bit each; -1 where it is not paid. */
  const step = (out: number, used: number, i: number): number => {
    for (const p of [...pips.get(i)!].sort((a, b) => (a === "any" ? 1 : 0) - (b === "any" ? 1 : 0))) {
      let best = -1;
      for (let u = 0; u < units.length; u++) if ((used & (1 << u)) === 0 && (units[u]!.by & ~out) === 0 && (p === "any" || (units[u]!.c & p) !== 0) && (best < 0 || width(units[u]!.c) < width(units[best]!.c))) best = u;
      if (best < 0) return -1;
      used |= 1 << best;
    }
    return used;
  };
  const inOrder = (list: readonly number[], all: number | null): boolean => { let used = 0, out = 0; for (const i of list) { used = step(all ?? out, used, i); if (used < 0) return false; out |= bits.get(i) ?? 0; } return true; };
  const orders = (left: readonly number[], used: number, out: number): boolean => left.length === 0 || left.some((i) => { const u = step(out, used, i); return u >= 0 && orders(left.filter((x) => x !== i), u, out | (bits.get(i) ?? 0)); });
  const memo = new Map<string, boolean>();
  // As `orderedPayable` answers: the hand's order, else any order where the set is paid on the board of them all.
  const pay: Payable = (_r, s) => { const canon = [...s].sort((a, b) => a - b), key = canon.join(); let ok = memo.get(key); if (ok === undefined) memo.set(key, (ok = inOrder(canon, null) || (inOrder(canon, canon.reduce((b, i) => b | (bits.get(i) ?? 0), 0)) && orders(canon, 0, 0)))); return ok; };
  const how: Many = { bit: (i) => bits.get(i) ?? 0, pips: (i) => pips.get(i)!, units: (out) => { const v = new Int32Array(ALL + 1); for (let t = 0; t <= ALL; t++) for (const u of units) if ((u.by & ~out) === 0 && (t === ALL || (u.c & t) !== 0)) v[t]!++; return v; } };
  if (r() < 0.6) how.walk = step;
  const ranks = Array.from({ length: n }, () => r());
  // The bound is a turn's most mana, or more than it has (a source tapped for a spell that leaves a unit over).
  return { spells, mana: units.length + at(3), pay, how, rank: r() < 0.7 ? (i) => ranks[i]! : undefined, changers: adds.size };
}

describe("the choice of many sets", () => {
  test("6,000 random turns: the frozen search's choice, by the count alone", () => {
    const r = rng(11), seen = { walked: 0, asked: 0, changes: 0, manyChange: 0, cmd: 0, short: 0 };
    for (let g = 0; g < 6_000; g++) {
      const t = turn(r, 8, g % 2 === 0), a: Choice = choosePlain(t.spells, [], t.mana, t.pay, t.rank);
      expect(chooseMany(t.spells, t.mana, t.pay, t.rank, 0, t.how), `turn ${g}`).toEqual(a);
      const floor = Math.floor(r() * (a.total + 3));
      expect(chooseMany(t.spells, t.mana, t.pay, t.rank, floor, t.how), `turn ${g}, floor ${floor}`).toEqual(a.total > floor ? a : { rituals: [], spells: [], total: floor });
      if (t.how.walk) seen.walked++; else seen.asked++;
      if (t.changers > 0) seen.changes++;
      if (t.changers > 5) seen.manyChange++;
      if (a.spells.some((i) => t.spells[i]!.cmd)) seen.cmd++;
      if (a.total < Math.min(t.mana, t.spells.reduce((k, s) => k + s.mv, 0))) seen.short++;
    }
    expect(seen.manyChange).toBeGreaterThan(0);
    for (const k of [seen.walked, seen.asked, seen.changes, seen.cmd, seen.short]) expect(k).toBeGreaterThan(500);
  }, 30_000);

  test("6,000 random turns where not every spell is a helper: the frozen search's choice, by the search with the count", () => {
    const r = rng(12); let some = 0, short = 0;
    for (let g = 0; g < 6_000; g++) {
      const t = turn(r, 8, g % 2 === 0);
      // A spell that changes no board is no helper there, and a refused set without one still ahead ends its branch (as in the frozen search).
      const spells = t.spells.map((s) => ({ ...s, helps: t.how.bit(s.i) !== 0 })), a = choosePlain(spells, [], t.mana, t.pay, t.rank);
      let asks = 0, was = 0;
      expect(searchCounted(spells, t.mana, (x, s) => { asks++; return t.pay(x, s); }, t.rank, 0, t.how), `turn ${g}`).toEqual(a);
      const floor = Math.floor(r() * (a.total + 3));
      expect(searchCounted(spells, t.mana, t.pay, t.rank, floor, t.how), `turn ${g}, floor ${floor}`).toEqual(a.total > floor ? a : { rituals: [], spells: [], total: floor });
      choosePlainFast(spells, t.mana, (x, s) => { was++; return t.pay(x, s); }, t.rank);
      // One spell that fits is asked once by the fast search and once a phase here.
      if (spells.filter((s) => s.mv <= t.mana).length > 1) expect(asks).toBeLessThanOrEqual(was);
      if (asks < was) short++;
      if (t.changers > 0 && t.changers < spells.length) some++;
    }
    expect(Math.min(some, short)).toBeGreaterThan(1_000);
  }, 30_000);

  test("60 random turns of up to thirteen spells through `choosePlainFast`: the same choice when the search was not done, whether every spell is a helper or not", () => {
    const r = rng(13), took = { all: 0, some: 0 };
    for (let g = 0; g < 60; g++) {
      const t = turn(r, 13, true), all = g % 2 === 0, spells = all ? t.spells : t.spells.map((s, k) => ({ ...s, helps: k === t.spells.length - 1 || t.how.bit(s.i) !== 0 }));
      expect(choosePlainFast(spells, t.mana, t.pay, t.rank, 0, () => t.how), `turn ${g}`).toEqual(choosePlain(spells, [], t.mana, t.pay, t.rank));
      if (choiceLog.many) took[all ? "all" : "some"]++;
    }
    expect(Math.min(took.all, took.some), JSON.stringify(took)).toBeGreaterThan(0);
  });

  test("a spell worth more than the pips it asks for is left to the search: the count is of pips", () => {
    const how = { bit: () => 0, pips: () => [1, "any"] } as unknown as Many;
    expect(pipsWithin({ i: 0, mv: 3, helps: true }, how)).toBeNull();
    expect(pipsWithin({ i: 0, mv: 2, helps: true }, how)![ALL]).toBe(2);
    expect(chooseMany([{ i: 0, mv: 3, helps: true }], 5, () => true, undefined, 0, how)).toBeNull();
  });

  test("forty spells of one and two mana and a colour short: under 5,000 questions, where every set was asked (#2120)", () => {
    // Ten units, none of the third colour; every spell that asks for it is in no paid set, and the bound stands five over what can be paid.
    const pips = (i: number): Pips => (i % 3 === 0 ? [4] : i % 3 === 1 ? [1, "any"] : [2]), spells: ChoiceSpell[] = Array.from({ length: 40 }, (_, i) => ({ i, mv: pips(i).length, helps: true }));
    const units = [1, 1, 1, 1, 1, 1, 1, 2, 2, 2], take = (s: readonly number[]): boolean => { const left = [...units]; for (const p of s.flatMap(pips).sort((a, b) => (a === "any" ? 1 : 0) - (b === "any" ? 1 : 0))) { const k = left.findIndex((c) => p === "any" || (c & p) !== 0); if (k < 0) return false; left.splice(k, 1); } return true; };
    let asks = 0;
    const how: Many = { bit: () => 0, pips, units: () => { const v = new Int32Array(ALL + 1); for (let t = 0; t <= ALL; t++) v[t] = t === ALL ? 10 : units.filter((c) => (c & t) !== 0).length; return v; } };
    const pick = choosePlainFast(spells, 15, (_r, s) => { asks++; return take(s); }, undefined, 0, () => how);
    expect(pick.total).toBe(10);
    expect(take(pick.spells)).toBe(true);
    expect(asks).toBeLessThan(5_000);
  });

  describe("a deck that draws half its library in a turn, with a source that counts Elves and most spells of a colour its lands do not make", () => {
    const fx = Object.assign({}, ...["clause-hand-put-cards", "creature-token-cards"].map((f) => JSON.parse(readFileSync(new URL(`./__fixtures__/${f}.json`, import.meta.url), "utf8")))) as Record<string, DeckCard>;
    const real = (n: string, over: Record<string, unknown>): DeckCard => { const d = structuredClone(fx[n])!; d.card = { ...d.card, ...over } as never; return d; };
    const times = (n: number, f: (i: number) => DeckCard): DeckCard[] => Array.from({ length: n }, (_, i) => f(i));
    // (An instant is held up only where its tags were read.)
    const card = (name: string, typeLine: string, manaCost: string, color?: string): DeckCard => ({ card: { name, typeLine, oracleText: color === undefined ? "" : `({T}: Add {${color}}.)`, keywords: [], colors: [], colorIdentity: [], ...(color === undefined ? {} : { producedMana: [color] }), manaValue: manaCost.split("{").length - 1, manaCost, layout: "normal" }, tags: typeLine === "Instant" ? { abilities: [], units: [] } : null }) as unknown as DeckCard;
    /** Lessons from Life for one mana and nine cards. */
    const lessons = (): DeckCard => { const c = real("Lessons from Life", { manaCost: "{1}", manaValue: 1 }); for (const u of c.tags!.units as never as { steps: { op: string; amount?: unknown }[] }[]) for (const x of u.steps) if (x.op === "draw") x.amount = { fixed: 9 }; return c; };
    const COSTS = ["{U}", "{U}{U}", "{1}{U}", "{R}", "{1}{R}", "{B}{B}", "{W}", "{1}{B}", "{G}{U}"];
    const deck = (): DeckCard[] => [...times(8, lessons), ...times(3, () => real("Elvish Archdruid", { manaCost: "{1}{G}", manaValue: 2 })), ...times(46, (i) => card(`Spell ${i}`, "Sorcery", COSTS[i % COSTS.length]!)), ...times(10, (i) => card(`Elf ${i}`, "Creature — Elf", i % 5 === 0 ? "{G}" : "{1}{U}{U}")), ...times(5, () => card("Counter", "Instant", "{1}{U}")), ...times(22, () => card("Forest", "Basic Land — Forest", "", "G")), ...times(4, () => card("Island", "Basic Land — Island", "", "U"))];
    // It never ended before: every set of a hand of 48 was asked, and one of them in every order. `memoCheck`: the choice by the count beside the search wherever the search was done.
    test.each([0, "held"] as const)("its games end (holdUp %s)", (holdUp) => {
      let most = 0;
      const run = (memoCheck: boolean): string => JSON.stringify(simulateLegacy(deck(), { answers: new Set(["Counter"]), protection: new Set<string>(), trials: 30, turns: 10, seed: 5, holdUp, mulligan: false, scalingLiteral: true, memoCheck, observe: (g) => { most = Math.max(most, g.hand.length); } }), (_k, v: unknown) => (v instanceof Map || v instanceof Set ? [...v] : v));
      expect(run(true)).toBe(run(false));
      expect(most).toBeGreaterThan(40);
    });

    /** A green hand of forty and more with an Elf in two and Elvish Archdruid out: the orders of one set are many (its helpers before or after the source is tapped). */
    const green = (): DeckCard[] => [...times(11, lessons), ...times(3, () => real("Elvish Archdruid", { manaCost: "{1}{G}", manaValue: 2 })), ...times(14, (i) => card(`Spell ${i}`, "Sorcery", ["{4}{G}{G}", "{2}{G}", "{3}{G}", "{4}{G}", "{5}{G}{G}"][i % 5]!)), ...times(34, (i) => card(`Elf ${i}`, "Creature — Elf", ["{G}", "{1}{G}", "{2}{G}", "{1}{G}{G}", "{3}{G}"][i % 5]!)), ...times(8, () => card("Answer", "Instant", "{G}")), ...times(30, () => card("Forest", "Basic Land — Forest", "", "G"))];
    const play = (holdUp: 0 | "held", trials: number, seed: number, memoCheck = false): string => JSON.stringify(simulateLegacy(green(), { answers: new Set(["Answer"]), protection: new Set<string>(), trials, turns: 10, seed, holdUp, mulligan: false, scalingLiteral: true, memoCheck }), (_k, v: unknown) => (v instanceof Map || v instanceof Set ? [...v] : v));
    /** `f` with other limits, and the log from nothing. */
    const under = <T>(limits: Partial<typeof searchLimits>, f: () => T): T => { const was = { ...searchLimits }, log = structuredClone(searchLog); Object.assign(searchLimits, limits); for (const k of Object.keys(searchLog)) if (k !== "most") (searchLog as unknown as Record<string, number>)[k] = 0; Object.assign(searchLog.most, { choice: 0, game: 0, points: 0, orders: 0, closing: 0 }); try { return f(); } finally { Object.assign(searchLimits, was); Object.assign(searchLog, log); } };

    const NO_END = { choice: Infinity, game: Infinity, points: Infinity };
    test.each([0, "held"] as const)("the roof ends no order that is paid, and the checks say which sets they did not try in every order (holdUp %s)", (holdUp) => {
      // The same games with the roof and without, and with it in fewer steps.
      const [none, roofed] = [0, Infinity].map((roof) => under({ ...NO_END, roof }, () => ({ games: holdUp === 0 ? play(0, 5, 3) : play(holdUp, 2, 133), steps: searchLog.most.choice })));
      expect(roofed!.games).toBe(none!.games);
      expect(none!.steps).toBeGreaterThan(3 * roofed!.steps);
      // Asked from the first point on, and each set held against every order of it, as far as the check goes.
      under({ roofAfter: 0, orderCheck: 300, choiceCheck: 200 }, () => {
        const checked = play(holdUp, 5, 7, true);
        for (const k of ["ordersChecked", "ordersUnchecked", "choicesChecked"] as const) expect(searchLog[k], k).toBeGreaterThan(0);
        expect(checked).toBe(play(holdUp, 5, 7));
      });
    });

    test("a set asked once the budget is spent is held to being payable, not to the first order of all", () => {
      // The Elves have the low numbers here, so the orders asked then are not the first that pays.
      const cards = [...times(6, lessons), ...times(4, () => real("Elvish Archdruid", { manaCost: "{1}{G}", manaValue: 2 })), ...times(20, (i) => card(`Elf ${i}`, "Creature — Elf", ["{G}", "{1}{G}", "{2}{G}", "{1}{G}{G}", "{3}{G}"][i % 5]!)), ...times(16, (i) => card(`Spell ${i}`, "Sorcery", ["{4}{G}{G}", "{1}{G}", "{U}{U}", "{3}{G}", "{2}{G}"][i % 5]!)), ...times(24, () => card("Forest", "Basic Land — Forest", "", "G")), ...times(4, () => card("Island", "Basic Land — Island", "", "U"))];
      for (const seed of [23, 34, 36]) under({ least: 50, choiceCheck: 200, choice: 1_000 }, () => {
        simulateLegacy(cards, { answers: new Set<string>(), protection: new Set<string>(), trials: 4, turns: 9, seed, holdUp: 0, mulligan: false, scalingLiteral: true, memoCheck: true });
        expect(searchLog.choices, String(seed)).toBeGreaterThan(0);
        expect(searchLog.ordersUnchecked, String(seed)).toBeGreaterThan(0);
      });
    });

    test("the search for an order is spent from the choice's budget: its points, and the payments they ask", () => {
      // One choice of these games takes 46,166 steps, 284 points of one set among them; 43,302 with the points not counted, 28,002 with their payments not counted either.
      const cut = (choice: number): number => under({ ...NO_END, roofAfter: Infinity, choice }, () => { play("held", 5, 3); expect(searchLog.most.points).toBeGreaterThan(200); return searchLog.choices; });
      expect(cut(50_000)).toBe(0);
      expect(cut(45_000)).toBe(1);
    });

    test("a set the walk pays in the order of the hand alone is paid when it is asked, however few points its search has", () => {
      // (Where it is not, the choice throws: "paid by the walk and not when it is asked".)
      const two = [...times(3, () => real("Elvish Archdruid", { manaCost: "{1}{G}", manaValue: 2 })), ...times(20, (i) => card(`Spell ${i}`, "Sorcery", ["{U}{U}", "{1}{U}", "{G}{G}", "{2}{U}"][i % 4]!)), ...times(30, (i) => card(`Elf ${i}`, "Creature — Elf", ["{1}", "{2}", "{1}{G}", "{U}", "{G}{U}"][i % 5]!)), ...times(20, () => card("Forest", "Basic Land — Forest", "", "G")), ...times(20, () => card("Island", "Basic Land — Island", "", "U"))];
      under({ points: 1, patience: 0 }, () => { simulateLegacy(two, { answers: new Set(["Counter"]), protection: new Set<string>(), trials: 150, turns: 8, seed: 1, holdUp: 0, mulligan: false, scalingLiteral: true }); expect(searchLog.points).toBeGreaterThan(0); });
    });

    test.each([0, "held"] as const)("one budget for all a choice does, and one for a game: with little of either the games end, every set chosen is paid, and the games are the same again (holdUp %s)", (holdUp) => {
      const least = 200;
      // (`memoCheck` throws where a step of the set that was chosen is not paid.)
      for (const limits of [{ choice: 1_000 }, { choice: 3_000, points: 3 }, { choice: 3_000, game: 3_000, patience: 500 }]) under({ least, orderCheck: 300, choiceCheck: 200, ...limits }, () => {
        const games = play(holdUp, 5, 20);
        expect(searchLog.choices, JSON.stringify(limits)).toBeGreaterThan(0);
        // The most one step costs is what a choice may pass its budget by.
        expect(searchLog.most.choice).toBeLessThan(limits.choice + 600);
        // With a game's budget spent each choice has the least: a dozen choices of it come to less than one more budget.
        if (limits.game !== undefined) expect(searchLog.most.game).toBeLessThan(2 * limits.game);
        expect(play(holdUp, 5, 20)).toBe(games);
        // (The self-checks fill what is kept for nothing, so a choice may be cut elsewhere under them: they are to throw nothing.)
        play(holdUp, 5, 20, true);
      });
    });
  });
});

/** A TURN WITH SOURCES THAT COUNT PERMANENTS: `pool` units left over, `lands` of one unit, and `grow` sources that make their number and one more for each spell of `counted` that is out. All of one colour. A payment takes the pool, then taps the biggest source whole, and so on; what is over stays in the pool. */
function counting(costs: readonly number[], counted: readonly number[], pool: number, lands: number, grow: readonly number[], hint = true): { spells: ChoiceSpell[]; pay: Payable; how: Many; asks: () => number; /** What paying `n` of any colour leaves. */ after: (out: number, state: number, n: number) => number } {
  const spells = costs.map((mv, i) => ({ i, mv, helps: true })), bit = (i: number): number => { const k = counted.indexOf(i); return k < 0 ? 0 : 1 << k; };
  const states: { pool: number; lands: number; left: number }[] = [], ids = new Map<string, number>(), id = (s: { pool: number; lands: number; left: number }): number => { const k = `${s.pool}|${s.lands}|${s.left}`; let n = ids.get(k); if (n === undefined) { n = states.length; ids.set(k, n); states.push(s); } return n; };
  id({ pool, lands, left: (1 << grow.length) - 1 });
  const size = (g: number, out: number): number => { let n = grow[g]!; for (let o = out; o > 0; o &= o - 1) n++; return n; };
  const after = (out: number, state: number, n: number): number => {
    const s = { ...states[state]! };
    while (s.pool < n) {
      const g = grow.map((_, k) => k).filter((k) => (s.left & (1 << k)) !== 0).sort((a, b) => size(b, out) - size(a, out))[0];
      if (g !== undefined) { s.pool += size(g, out); s.left &= ~(1 << g); } else if (s.lands > 0) { s.pool++; s.lands--; } else return -1;
    }
    s.pool -= n;
    return id(s);
  };
  const walk = (out: number, state: number, i: number): number => after(out, state, costs[i]!);
  const left = (out: number, state: number): number => { const s = states[state]!; return s.pool + s.lands + grow.reduce((n, _, k) => n + ((s.left & (1 << k)) !== 0 ? size(k, out) : 0), 0); };
  // A set is paid in some order of it: the spells that are counted in every order, the rest wherever they go. Two of one cost are one.
  const memo = new Map<string, boolean>();
  let asks = 0;
  const pay: Payable = (_r, set) => {
    asks++;
    const canon = [...set].sort((a, b) => a - b), key = canon.join();
    let ok = memo.get(key);
    if (ok !== undefined) return ok;
    const all = canon.reduce((b, i) => b | bit(i), 0), dead = new Set<string>();
    const orders = (rest: readonly number[], out: number, state: number): boolean => {
      if (rest.length === 0) return true;
      const k = `${rest.join()}|${state}`;
      if (dead.has(k)) return false;
      const tried = new Set<string>();
      for (const i of rest) { const kind = `${costs[i]}|${bit(i) !== 0}`; if (tried.has(kind)) continue; tried.add(kind); const to = walk(out, state, i); if (to >= 0 && orders(rest.filter((x) => x !== i), out | bit(i), to)) return true; }
      dead.add(k);
      return false;
    };
    const straight = (board: number | null): boolean => { let state = 0, out = 0; for (const i of canon) { state = walk(board ?? out, state, i); if (state < 0) return false; out |= bit(i); } return true; };
    ok = straight(null) || (straight(all) && orders(canon, 0, 0));
    memo.set(key, ok);
    return ok;
  };
  const how: Many = { bit, pips: (i) => Array.from({ length: costs[i]! }, () => "any" as const), units: (out) => new Int32Array(ALL + 1).fill(left(out, 0)), walk };
  if (hint) { how.left = left; how.alike = (i) => `${costs[i]}|${bit(i) !== 0}`; }
  return { spells, pay, how, asks: () => asks, after };
}

describe("the choice beside sources that count permanents", () => {
  test("1,200 random turns: the frozen search's choice, with the roof and one of each kind", () => {
    const r = rng(21), at = (k: number): number => Math.floor(r() * k), seen = { short: 0, grown: 0, alike: 0 };
    for (let g = 0; g < 1_200; g++) {
      const n = 3 + at(6), costs = Array.from({ length: n }, () => 1 + at(5)), counted = costs.map((_, i) => i).filter(() => r() < 0.5), t = counting(costs, counted, at(5), at(4), Array.from({ length: 1 + at(2) }, () => 1 + at(6)));
      const ranks = costs.map(() => r()), rank = r() < 0.7 ? (i: number): number => ranks[i]! : undefined, mana = t.how.units((1 << counted.length) - 1)[ALL]!, spells = t.spells.map((s) => (r() < 0.1 ? { ...s, cmd: true } : s));
      const a = choosePlain(spells, [], mana, t.pay, rank);
      expect(chooseMany(spells, mana, t.pay, rank, 0, t.how), `turn ${g}`).toEqual(a);
      if (a.total < Math.min(mana, costs.reduce((x, y) => x + y, 0))) seen.short++;
      if (a.total > t.how.units(0)[ALL]!) seen.grown++;
      if (new Set(counted.map((i) => costs[i])).size < counted.length) seen.alike++;
    }
    for (const k of Object.values(seen)) expect(k, JSON.stringify(seen)).toBeGreaterThan(120);
  });

  test("the roof where payments are joined: 400 random turns, never under the best order, and mostly at it", () => {
    const r = rng(33), at = (k: number): number => Math.floor(r() * k), seen = { at: 0, over: 0 };
    for (let g = 0; g < 400; g++) {
      const costs = Array.from({ length: 5 + at(2) }, () => 1 + at(4)), counted = costs.map((_, i) => i).filter((i) => i < 2 + (g % 3)), others = costs.map((_, i) => i).filter((i) => !counted.includes(i));
      const t = counting(costs, counted, at(4), at(4), Array.from({ length: 1 + at(2) }, () => 1 + at(4))), sum = (of: readonly number[]): number => of.reduce((n, i) => n + costs[i]!, 0);
      const parts = (of: readonly number[]): number[][] => of.reduce<number[][]>((all, i) => [...all, ...all.map((p) => [...p, i])], [[]]);
      /** The most pips an order pays: what stands between two of `counted` is one payment. */
      const best = (left: readonly number[], free: readonly number[], out: number, state: number): number => {
        let top = 0;
        for (const run of parts(free)) {
          const s = run.length === 0 ? state : t.after(out, state, sum(run));
          if (s < 0) continue;
          top = Math.max(top, sum(run));
          for (const i of left) { const to = t.after(out, s, costs[i]!); if (to >= 0) top = Math.max(top, sum(run) + costs[i]! + best(left.filter((x) => x !== i), free.filter((x) => !run.includes(x)), out | t.how.bit(i), to)); }
        }
        return top;
      };
      const is = best(counted, others, 0, 0), lists = [...new Set(parts(others).map(sum))].filter((n) => n > 0).map((n) => Array.from({ length: n }, () => "any" as const));
      const how: Many = { bit: t.how.bit, pips: t.how.pips, units: t.how.units, left: t.how.left!, ways: (out, state, pips) => { const to = t.after(out, state, pips.length); return to < 0 ? [] : [to]; } };
      const roof = roofOver(costs.map((_, i) => i), how, (i) => `${costs[i]}|${counted.includes(i)}`, lists)(counted), all = Math.min(roof, sum(costs.map((_, i) => i)));
      expect(all, `turn ${g}`).toBeGreaterThanOrEqual(is);
      if (all === is) seen.at++; else seen.over++;
    }
    expect(seen.at, JSON.stringify(seen)).toBeGreaterThan(250);
    // A payment between: two are left over, and one land and a source of three stand, six with the first spell out. Cast first, that spell taps the source; after a payment of two it taps the land.
    const lefts = [[6, 9], [5, 5], [4, 7], [3, 6]], moves: Record<string, number[]> = { "0|0|1": [1], "0|0|2": [2], "0|2|1": [3] };
    const how: Many = { bit: (i) => (i === 0 ? 1 : 0), pips: (i) => (i === 0 ? ["any"] : ["any", "any"]), units: () => new Int32Array(ALL + 1), left: (out, state) => lefts[state]![out]!, ways: (out, state, pips) => moves[`${out}|${state}|${pips.length}`] ?? [] };
    expect([[["any", "any"] as const], []].map((runs) => roofOver([0, 1], how, String, runs)([0]))).toEqual([2 + 1 + 6, 1 + 5]);
  });

  // GuidedByNature_C14 (Freyalise), game 2,610 of 12,000: a hand of 47 after her cards, 8 million sets asked, 50 seconds.
  test("twenty-four spells, nine of them counted: a few sets are asked, where every one that the biggest board could pay was", () => {
    const costs = [4, 4, 4, 7, 5, 6, 3, 3, 6, 3, 6, 2, 4, 3, 7, 1, 1, 1, 5, 6, 1, 5, 4, 5], counted = [0, 6, 7, 9, 11, 15, 16, 20, 22];
    const t = counting(costs, counted, 2, 14, [23]), units = t.how.units(511)[ALL]!;
    const stop: Payable = (x, s) => { if (t.asks() > 2_000) throw new Error("asked too often"); return t.pay(x, s); };
    const pick = chooseMany(t.spells, 78, stop, undefined, 0, t.how)!;
    // Two of the pool bring out two before the source is tapped: 2 + 14 + 25, and never the 48 the count allows.
    expect([units, pick.total]).toEqual([48, 41]);
    expect(t.asks()).toBeLessThan(200);
    const without = counting(costs, counted, 2, 14, [23], false);
    expect(() => chooseMany(without.spells, 78, (x, s) => { if (without.asks() > 2_000) throw new Error("asked too often"); return without.pay(x, s); }, undefined, 0, without.how)).toThrow("asked too often");
  });

  /** `f` under these limits, and how many choices were cut. */
  const under = <T>(limits: Partial<typeof searchLimits>, f: () => T): [T, number] => { const was = { ...searchLimits }, cut = searchLog.choices; Object.assign(searchLimits, limits); budget.game = 0; try { return [f(), searchLog.choices - cut]; } finally { Object.assign(searchLimits, was); budget.game = 0; } };

  test("past its budget the choice is a set that is paid, the best it found, and the log says so", () => {
    const costs = [4, 4, 4, 7, 5, 6, 3, 3, 6, 3, 6, 2], t = counting(costs, [0, 6, 7, 9, 11], 2, 9, [9]), whole = choosePlain(t.spells, [], 60, t.pay).total;
    // By the walk, by the count alone, by questions alone; and where the first search has not handed over yet.
    const hows: (() => Many | null)[] = [() => t.how, () => ({ bit: t.how.bit, pips: t.how.pips, units: t.how.units }), () => null];
    for (const how of hows) for (const patience of [0, 40, Infinity]) {
      const [pick, cut] = under({ choice: 150, least: 0, patience }, () => choosePlainFast(t.spells, 60, t.pay, undefined, 0, how));
      expect(cut).toBe(1);
      expect(pick.total).toBeGreaterThan(0);
      expect(pick.total).toBeLessThanOrEqual(whole);
      expect(pick.total).toBe(pick.spells.reduce((n, i) => n + costs[i]!, 0));
      expect(t.pay([], pick.spells)).toBe(true);
    }
    // (The set the walk paid is asked by name before it is the choice.)
    const named = new Set<string>();
    under({ choice: 150, least: 0, patience: 0 }, () => { const pick = choosePlainFast(t.spells, 60, (r, s) => { named.add([...s].sort((a, b) => a - b).join()); return t.pay(r, s); }, undefined, 0, () => t.how); expect(named.has(pick.spells.join())).toBe(true); });
    // A set worth no more than the floor is no answer.
    expect(under({ choice: 20, least: 0 }, () => choosePlainFast(t.spells, 60, t.pay, undefined, 50, () => t.how))[0]).toEqual({ rituals: [], spells: [], total: 50 });
    // With rituals in hand the frozen search is under the same budget.
    const [rit, cut] = under({ choice: 150, least: 0 }, () => chooseWithRituals(t.spells, [{ i: 20, gain: 1 }, { i: 21, gain: 2 }], 60, (_r, s) => t.pay([], s)));
    expect([cut, rit.rituals]).toEqual([1, []]);
    expect(rit.total).toBe(rit.spells.reduce((n, i) => n + costs[i]!, 0));
    expect(rit.total).toBeGreaterThan(0);
  });

  test("a cut choice is not empty where a spell is payable, and never worse than the spells taken dearest first: greedy, held and with rituals", () => {
    const costs = [4, 4, 4, 7, 5, 6, 3, 3, 6, 3, 6, 2], t = counting(costs, [0, 6, 7, 9, 11], 2, 9, [9]), rank = (i: number): number => (i * 5) % 12;
    const total = (s: readonly number[]): number => s.reduce((n, i) => n + costs[i]!, 0);
    const dearest = (pay: Payable): number => { const got: number[] = []; for (const s of t.spells.slice().sort((a, b) => b.mv - a.mv || Number(b.cmd ?? false) - Number(a.cmd ?? false) || rank(a.i) - rank(b.i))) if (pay([], [...got, s.i].sort((a, b) => a - b))) got.push(s.i); return total(got); };
    // Held: a reserve of eight more of the nineteen; with little left one spell is paid, and none that is dear.
    const pays: Payable[] = [t.pay, (r, s) => total(s) <= 11 && t.pay(r, s), (_r, s) => total(s) <= 2];
    for (const pay of pays) for (const choice of [0, 1, 7, 30, 150]) for (const patience of [0, 40, Infinity]) {
      const least = dearest(pay), [fast, cut] = under({ choice, least: 0, patience }, () => choosePlainFast(t.spells, 60, pay, rank, 0, () => (pay === t.pay ? t.how : null)));
      const [rit] = under({ choice, least: 0 }, () => chooseWithRituals(t.spells, [{ i: 20, gain: 1 }, { i: 21, gain: 2 }], 60, (_r, s) => pay([], s), rank));
      expect(cut).toBe(1);
      expect(least).toBeGreaterThan(0);
      for (const pick of [fast, rit]) {
        expect(pick.total, `choice ${choice} patience ${patience}`).toBeGreaterThanOrEqual(least);
        expect(pick.total).toBe(total(pick.spells));
        expect(pay([], pick.spells)).toBe(true);
      }
    }
    // Where only a ritual pays a spell, it is cast with that one.
    const [only] = under({ choice: 1, least: 0 }, () => chooseWithRituals(t.spells, [{ i: 20, gain: 1 }, { i: 21, gain: 2 }], 60, (r, s) => r.length === 1 && r[0] === 20 && total(s) <= 3, rank));
    expect([only.rituals, only.total]).toEqual([[20], 3]);
    // As many are asked as there are spells, however dear a question is, and one that does not end is a no.
    let asks = 0;
    const [slow] = under({ choice: 1, least: 0, ask: 50 }, () => choosePlainFast(t.spells, 60, (_r, s) => { asks++; if (s.includes(3)) for (;;) spend(1); return total(s) <= 6; }, rank, 0, () => t.how));
    expect([slow.total, asks <= costs.length + 1]).toEqual([6, true]);
  });

  test("what the search had found is kept where it is worth more than the spells taken dearest first", () => {
    // Six mana: five alone, or three and three. The search asks the five first, so cut early it is five and later six.
    const mvs = [5, 3, 3], spells = mvs.map((mv, i) => ({ i, mv, helps: true })), six: Payable = (_r, s) => s.reduce((n, i) => n + mvs[i]!, 0) <= 6;
    const totals = [5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 60].map((choice) => under({ choice, least: 0 }, () => choosePlainFast(spells, 6, six, undefined, 0, () => null))).map(([pick, cut]) => (cut === 1 ? pick.total : -1));
    expect(totals[0]).toBe(5);
    expect(totals.filter((n) => n >= 0).at(-1), totals.join()).toBe(6);
  });

  test("of two sets of one worth a cut choice takes the one its own ranking puts first: more commanders, then the first in rank", () => {
    const spells = [0, 1, 2].map((i) => ({ i, mv: 3, helps: true, cmd: i === 2 })), one: Payable = (_r, s) => s.length <= 1;
    const cut = (cmd: boolean): number[] => under({ choice: 12, least: 0 }, () => choosePlainFast(spells.map((s) => ({ ...s, cmd: cmd && s.cmd })), 9, one, (i) => [2, 1, 3][i]!, 0, () => null))[0].spells;
    expect([cut(true), cut(false)]).toEqual([[2], [1]]);
  });

  test("the budget is one: what the questions, the first search, the count and the roof spend comes to no more than a choice has", () => {
    // Every question is made to cost fifty, and every payment the walk decides ten, as they do in a game: counted here, apart from the budget.
    const costs = Array.from({ length: 30 }, (_, i) => 2 + ((i * 7) % 6)), t = counting(costs, Array.from({ length: 14 }, (_, i) => 2 * i), 3, 15, [11, 7]);
    let paid = 0;
    const cost = (n: number): void => { paid += n; spend(n); };
    const how: Many = { ...t.how, walk: (o, s, i) => { cost(10); return t.how.walk!(o, s, i); } };
    for (const patience of [2_000, 5_000, Infinity]) {
      paid = 0;
      const [pick, cut] = under({ choice: 20_000, patience, roof: 5_000 }, () => choosePlainFast(t.spells, 90, (x, s) => { cost(50); return s.reduce((n, i) => n + costs[i]!, 0) <= 41 && s.length > 0; }, undefined, 0, () => how));
      expect(cut, `patience ${patience}`).toBe(1);
      expect(paid).toBeLessThanOrEqual(20_050);
      expect(paid).toBeGreaterThan(10_000);
      expect(pick.total).toBeGreaterThan(30);
    }
  });
});
