import { describe, expect, test } from "vitest";
import { choosePlain, type Choice, type ChoiceSpell, type Payable } from "../plain-choice.js";
import { choosePlainFast } from "./plain-choice-fast.js";

/** The fast plain choice asks what the frozen one asks, in the same order with the same lists, and answers the same (`plain-choice-fast.ts`). */
const rng = (seed: number) => (): number => { seed = (seed + 0x6d2b79f5) | 0; let x = Math.imul(seed ^ (seed >>> 15), 1 | seed); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
const logged = (pay: Payable, log: string[]): Payable => (r, s) => { log.push(`${r.join(",")}|${s.join(",")}`); return pay(r, s); };

describe("the plain choice with no ritual", () => {
  test("20,000 random turns: the same choice from the same questions", () => {
    const r = rng(7);
    const seen = { none: 0, one: 0, some: 0, helps: 0, cmd: 0 };
    for (let g = 0; g < 20_000; g++) {
      const n = Math.floor(r() * 8), mana = Math.floor(r() * 10);
      const at = Array.from({ length: 12 }, (_, i) => i).sort(() => r() - 0.5).slice(0, n);
      const helps = r() < 0.3;
      const spells: ChoiceSpell[] = at.map((i) => ({ i, mv: 1 + Math.floor(r() * 6), helps: helps && r() < 0.4, ...(i >= 10 ? { cmd: true } : {}) }));
      const ranks = Array.from({ length: 12 }, () => r());
      const rank = r() < 0.7 ? (i: number): number => ranks[i]! : undefined;
      // Payable: the mana, and pairs that cannot go together (two spells that want one source).
      const bad = new Set<string>();
      for (const a of at) for (const b of at) if (a < b && r() < 0.15) bad.add(`${a},${b}`);
      const alone = new Set(at.filter(() => r() < 0.85));
      const mv = new Map(spells.map((s) => [s.i, s.mv]));
      const pay: Payable = (_r, s) => s.reduce((k, i) => k + mv.get(i)!, 0) <= mana && s.every((a) => alone.has(a) && s.every((b) => !bad.has(`${Math.min(a, b)},${Math.max(a, b)}`)));
      const la: string[] = [], lb: string[] = [];
      const a: Choice = choosePlain(spells, [], mana, logged(pay, la), rank);
      const b = choosePlainFast(spells, mana, logged(pay, lb), rank);
      expect(b).toEqual(a);
      // With a floor: the same choice when it is worth more, else no spell and the floor.
      const floor = Math.floor(r() * (a.total + 3));
      expect(choosePlainFast(spells, mana, pay, rank, floor)).toEqual(a.total > floor ? a : { rituals: [], spells: [], total: floor });
      const fits = spells.filter((s) => s.mv <= mana).length;
      // One spell that fits is asked once where the frozen search asks it again in its second phase.
      expect(lb).toEqual(fits === 1 ? la.slice(0, 1) : la);
      if (fits === 0) seen.none++; else if (fits === 1) seen.one++; else seen.some++;
      if (a.spells.some((i) => i >= 10)) seen.cmd++;
      if (spells.some((s) => s.helps)) seen.helps++;
    }
    for (const k of Object.values(seen)) expect(k).toBeGreaterThan(1000);
  });
});
