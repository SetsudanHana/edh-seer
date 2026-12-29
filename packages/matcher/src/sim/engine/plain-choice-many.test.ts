import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import type { DeckCard } from "../../types.js";
import { choosePlain, type Choice, type ChoiceSpell, type Payable } from "../plain-choice.js";
import { simulateLegacy } from "./legacy.js";
import { choiceLog, choosePlainFast } from "./plain-choice-fast.js";
import { ALL, chooseMany, pipsWithin, searchCounted, type Many } from "./plain-choice-many.js";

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
    const card = (name: string, typeLine: string, manaCost: string, color?: string): DeckCard => ({ card: { name, typeLine, oracleText: color === undefined ? "" : `({T}: Add {${color}}.)`, keywords: [], colors: [], colorIdentity: [], ...(color === undefined ? {} : { producedMana: [color] }), manaValue: manaCost.split("{").length - 1, manaCost, layout: "normal" }, tags: null }) as unknown as DeckCard;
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
  });
});
