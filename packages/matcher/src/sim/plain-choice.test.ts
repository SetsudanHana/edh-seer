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

describe("the commander as a candidate (unit 4.5e)", () => {
  test("at equal mana value the hand card (a lower index) beats the commander (index after the hand), and a bigger commander beats a smaller hand card", () => {
    const pays = (_r: readonly number[], sp: readonly number[]): boolean => sp.length <= 1;
    // hand of two cards (0, 1), the commander at index 2
    expect(choosePlain([{ i: 0, mv: 4, helps: false }, { i: 1, mv: 3, helps: false }, { i: 2, mv: 4, helps: false }], [], 4, pays).spells).toEqual([0]);
    expect(choosePlain([{ i: 1, mv: 3, helps: false }, { i: 2, mv: 4, helps: false }], [], 4, pays).spells).toEqual([2]);
  });
});
