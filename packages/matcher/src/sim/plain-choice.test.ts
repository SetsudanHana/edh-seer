import { describe, expect, test } from "vitest";
import { beats, choosePlain, orderedPayable, type ChoiceRitual, type ChoiceSpell } from "./plain-choice.js";

/** A counting model of payability, colour-blind: `mana` from the board, a ritual costs `cost` and adds `adds`, a spell costs its mana value; the turn's mana is the board's plus what the rituals net, and a ritual must be affordable when cast
 *  (it is cast first, so from the board alone, rituals in hand-index order). The ledger itself is fuzzed in `pay-fuzz.test.ts`; here the choice and its tie-break are pinned. */
const model = (mana: number, rituals: Record<number, { cost: number; adds: number }>, spells: Record<number, number>) => (r: readonly number[], s: readonly number[]): boolean => {
  let have = mana;
  for (const i of r) { if (rituals[i]!.cost > have) return false; have += rituals[i]!.adds - rituals[i]!.cost; }
  return s.reduce((n, i) => n + spells[i]!, 0) <= have;
};
const sp = (...mvs: number[]): ChoiceSpell[] => mvs.map((mv, i) => ({ i, mv, helps: false }));

describe("the plain choice (owner 2026-12-05: maximise value and tempo, not the cheapest first)", () => {
  test("3 mana, spells at MV 1, 1 and 3: the 3 (total 3), not the two 1s (total 2: the cheapest-first order's choice, which casts both and has 1 mana left)", () => {
    const got = choosePlain(sp(1, 1, 3), [], 3, model(3, {}, { 0: 1, 1: 1, 2: 3 }));
    expect(got).toEqual({ rituals: [], spells: [2], total: 3 });
  });
  test("2 mana, a ritual {R} -> RRR, spells at MV 1 and 4: ritual + the 4 (total 4); the 1 alone is 1, both need 5 of the 4 there are", () => {
    const rit: ChoiceRitual[] = [{ i: 2, gain: 2 }];
    const got = choosePlain(sp(1, 4), rit, 2 + 2, model(2, { 2: { cost: 1, adds: 3 } }, { 0: 1, 1: 4 }));
    expect(got).toEqual({ rituals: [2], spells: [1], total: 4 });
  });
  test("a ritual is never used for what the lands already pay: 1 mana, {B} -> BBB, a 1-drop: no ritual", () => {
    const got = choosePlain(sp(1), [{ i: 1, gain: 2 }], 3, model(1, { 1: { cost: 1, adds: 3 } }, { 0: 1 }));
    expect(got).toEqual({ rituals: [], spells: [0], total: 1 });
  });
  test("TIE-BREAK 1, the total: the larger wins whatever the indices", () => {
    expect(choosePlain(sp(1, 3), [], 3, model(3, {}, { 0: 1, 1: 3 })).spells).toEqual([1]);
  });
  test("TIE-BREAK 2, the fewest rituals: a 3 alone and a 3 only the ritual pays tie at 3; no ritual is spent though the ritual-needing spell is first in hand order", () => {
    // 3 mana of the board. Spell 0 (MV 3) is payable only with the ritual (a colour the board lacks), which costs 1 and adds 3. Spell 1 (MV 3) is payable from the board alone. Both are total 3; the ritual line is one ritual, the other none.
    const got = choosePlain(sp(3, 3), [{ i: 2, gain: 2 }], 5, (r, s) => {
      // spell 0 is payable only with the ritual (it needs a colour the board lacks); spell 1 is payable from the board
      if (s.includes(0) && !r.includes(2)) return false;
      return model(3, { 2: { cost: 1, adds: 3 } }, { 0: 3, 1: 3 })(r, s);
    });
    expect(got).toEqual({ rituals: [], spells: [1], total: 3 });
  });
  test("TIE-BREAK 3, the smallest hand-index list: two 3s tie, the one earlier in the hand is cast; the input order does not matter", () => {
    const spells = sp(3, 3, 3);
    const pay = model(3, {}, { 0: 3, 1: 3, 2: 3 });
    expect(choosePlain(spells, [], 3, pay).spells).toEqual([0]);
    expect(choosePlain(spells.slice().reverse(), [], 3, pay).spells).toEqual([0]);
    // 5 mana: {2, 3} (MV 2 and 3) at indices (1, 4) beats (2, 3): the list [1, 4] is smaller than [2, 3] at its first element
    const four = [{ i: 1, mv: 2, helps: false }, { i: 2, mv: 3, helps: false }, { i: 3, mv: 2, helps: false }, { i: 4, mv: 3, helps: false }];
    const pay5 = (_r: readonly number[], s: readonly number[]): boolean => s.reduce((n, i) => n + (i === 1 || i === 3 ? 2 : 3), 0) <= 5;
    expect(choosePlain(four, [], 5, pay5)).toEqual({ rituals: [], spells: [1, 2], total: 5 });
    expect(choosePlain(four.slice().reverse(), [], 5, pay5)).toEqual({ rituals: [], spells: [1, 2], total: 5 });
  });
  test("the comparison itself: total, then fewer rituals, then the smaller list, a prefix being smaller", () => {
    const c = (rituals: number[], spells: number[], total: number) => ({ rituals, spells, total });
    expect(beats(c([], [5], 4), c([], [0], 3))).toBe(true);
    expect(beats(c([], [5], 3), c([1], [0], 3))).toBe(true);
    expect(beats(c([1], [4], 3), c([0], [6], 3))).toBe(false);
    expect(beats(c([], [0, 2], 3), c([], [1], 3))).toBe(true);
    expect(beats(c([], [1], 3), c([], [1], 3))).toBe(false);
  });
  test("a ritual that nets nothing is not in the choice's input, and a spell that cannot be paid is skipped, not a stop", () => {
    const got = choosePlain(sp(5, 2), [], 3, model(3, {}, { 0: 5, 1: 2 }));
    expect(got.spells).toEqual([1]);
  });
  test("orderedPayable: the canonical order first; two rituals try both orders (a ritual paid with the other's mana); a helper tries every order", () => {
    const items = [{ i: 1, ritual: true, helps: false }, { i: 2, ritual: true, helps: false }, { i: 0, ritual: false, helps: false }];
    expect(orderedPayable(items, () => true)!.map((x) => x.i)).toEqual([1, 2, 0]);
    expect(orderedPayable(items, (o) => o[0]!.i === 2)!.map((x) => x.i)).toEqual([2, 1, 0]);
    // without a helper a spell never goes before a ritual
    expect(orderedPayable(items, (o) => o[0]!.i === 0)).toBeNull();
    const helper = [{ i: 0, ritual: false, helps: true }, { i: 1, ritual: false, helps: false }];
    expect(orderedPayable(helper, (o) => o[0]!.i === 1)!.map((x) => x.i)).toEqual([1, 0]);
    expect(orderedPayable(helper.map((x) => ({ ...x, helps: false })), (o) => o[0]!.i === 1)).toBeNull();
  });
});

describe("the commander as a candidate (unit 4.5e; owner 2026-12-05: fewer rituals, then the commander, then canonical order)", () => {
  const pays = (_r: readonly number[], sp: readonly number[]): boolean => sp.length <= 1;
  test("at equal mana value the commander (index after the hand) beats the hand card; a bigger hand card still beats a smaller commander and a bigger commander a smaller hand card", () => {
    // hand of two cards (0, 1), the commander at index 2
    expect(choosePlain([{ i: 0, mv: 4, helps: false }, { i: 1, mv: 3, helps: false }, { i: 2, mv: 4, helps: false, cmd: true }], [], 4, pays).spells).toEqual([2]);
    expect(choosePlain([{ i: 1, mv: 3, helps: false }, { i: 2, mv: 4, helps: false, cmd: true }], [], 4, pays).spells).toEqual([2]);
    expect(choosePlain([{ i: 0, mv: 4, helps: false }, { i: 2, mv: 3, helps: false, cmd: true }], [], 4, pays).spells).toEqual([0]);
  });
  test("fewer rituals still wins first: a commander only a ritual pays loses to a hand card of the same value the board pays", () => {
    // spell 0 (hand, MV 3) from the board; spell 2 (commander, MV 3) payable only with ritual 1 (cost 1, adds 3)
    const got = choosePlain([{ i: 0, mv: 3, helps: false }, { i: 2, mv: 3, helps: false, cmd: true }], [{ i: 1, gain: 2 }], 5, (r, s) => {
      if (s.includes(2) && !r.includes(1)) return false;
      return model(3, { 1: { cost: 1, adds: 3 } }, { 0: 3, 2: 3 })(r, s);
    });
    expect(got).toEqual({ rituals: [], spells: [0], total: 3 });
  });
  test("a set with more commanders wins a tie: two commanders of MV 2 against a hand 2 and a hand 2 (total 4 each)", () => {
    const spells: ChoiceSpell[] = [{ i: 0, mv: 2, helps: false }, { i: 1, mv: 2, helps: false }, { i: 2, mv: 2, helps: false, cmd: true }, { i: 3, mv: 2, helps: false, cmd: true }];
    expect(choosePlain(spells, [], 4, model(4, {}, { 0: 2, 1: 2, 2: 2, 3: 2 }))).toEqual({ rituals: [], spells: [2, 3], total: 4 });
    // one hand card and one commander when the second commander cannot be paid with the first: the commander count is 1, the smaller index list takes the hand card 0
    const pay = (_r: readonly number[], s: readonly number[]): boolean => !(s.includes(2) && s.includes(3)) && s.length * 2 <= 4;
    expect(choosePlain(spells, [], 4, pay)).toEqual({ rituals: [], spells: [0, 2], total: 4 });
  });
  test("exact against brute force, in any input order: random hands with commanders, every subset, the comparison written out", () => {
    let seed = 12345;
    const rnd = (): number => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
    let cmdTies = 0;
    for (let n = 0; n < 400; n++) {
      const count = 3 + Math.floor(rnd() * 4);
      const spells: ChoiceSpell[] = Array.from({ length: count }, (_, i) => ({ i, mv: 1 + Math.floor(rnd() * 3), helps: false, cmd: i >= count - 2 }));
      const rit: Record<number, { cost: number; adds: number }> = { [count]: { cost: 1, adds: 2 + Math.floor(rnd() * 2) } };
      const mana = 2 + Math.floor(rnd() * 4);
      const mv: Record<number, number> = Object.fromEntries(spells.map((x) => [x.i, x.mv]));
      const pay = (r: readonly number[], s: readonly number[]): boolean => model(mana, rit, mv)(r, s);
      const rituals: ChoiceRitual[] = [{ i: count, gain: rit[count]!.adds - rit[count]!.cost }];
      // brute force: every ritual subset x spell subset, ranked by the stated order
      let best: { rituals: number[]; spells: number[]; total: number } | null = null;
      for (let rm = 0; rm < 2; rm++) for (let m = 0; m < 1 << count; m++) {
        const r = rm ? [count] : [];
        const s = spells.filter((x) => m & (1 << x.i)).map((x) => x.i);
        const total = s.reduce((a, i) => a + mv[i]!, 0);
        if (total === 0 || !pay(r, s)) continue;
        const cand = { rituals: r, spells: s, total };
        if (best === null || beats(cand, best, (i) => i >= count - 2)) best = cand;
      }
      const want = best ?? { rituals: [], spells: [], total: 0 };
      if (best && best.spells.some((i) => i >= count - 2) && spells.some((x) => !x.cmd && x.mv === mv[best!.spells[0]!])) cmdTies++;
      expect(choosePlain(spells, rituals, mana + rit[count]!.adds - rit[count]!.cost, pay)).toEqual(want);
      expect(choosePlain(spells.slice().reverse(), rituals, mana + rit[count]!.adds - rit[count]!.cost, pay)).toEqual(want);
    }
    expect(cmdTies).toBeGreaterThan(0);
  });
});
