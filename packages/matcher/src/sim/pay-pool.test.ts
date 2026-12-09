import { describe, expect, test } from "vitest";
import { PAY_COLORLESS, turnPayable, type PaySource } from "./pay-ledger.js";
import { poolPayable, type PoolStep } from "./pay-pool.js";

// THE POOL CHECKER (`pay-pool.ts`), by hand: CR 106.4 ("Each player's mana pool empties at the end of each step and phase") and 500.5. Every case is worked out on paper; the fuzz (`pay-fuzz.test.ts`) agrees the checker with the naive reference model.
const G = 16, U = 2, C = PAY_COLORLESS;
const forest = (key: string): PaySource => ({ key, mana: 1, colors: G });
const island = (key: string): PaySource => ({ key, mana: 1, colors: U });
/** Sol Ring: `{T}: Add {C}{C}.` (the goldfish fixture's text). */
const ring = (key = "ring"): PaySource => ({ key, mana: 2, colors: C });
const waste = (key: string, bonus = false): PaySource => ({ key, mana: 1, colors: C, ...(bonus ? { bonus: [{ colors: C, ifColourless: true }] } : {}) });
const step = (board: PaySource[], pips: PoolStep["pips"], phase?: number): PoolStep => ({ board, pips, ...(phase !== undefined ? { phase } : {}) });
const NONE = { board: [] as PaySource[], mana: 0 };
const any = (n: number): "any"[] => Array.from({ length: n }, () => "any" as const);

describe("mana floats to a later payment of the same phase (106.4)", () => {
  test("Sol Ring tapped once pays two {1} spells in one main phase; the ledger's whole-output rule would refuse", () => {
    expect(poolPayable([step([ring()], any(1)), step([ring()], any(1))], NONE)).toBe(true);
  });
  test("what a payment leaves pays a later payment of a different colour need: Forest and Sol Ring, {C}{C} then {G}", () => {
    expect(poolPayable([step([ring(), forest("f")], [C, C]), step([ring(), forest("f")], [G])], NONE)).toBe(true);
  });
  test("two {1} spells and a {1} third are three units: the Ring's two and nothing else", () => {
    expect(poolPayable([step([ring()], any(1)), step([ring()], any(1)), step([ring()], any(1))], NONE)).toBe(false);
  });
  test("the leftover is a unit of the pool, not a whole source: a Ring pays {1}, then a Forest and the Ring's second unit pay {G}{1}", () => {
    const b = [ring(), forest("f")];
    expect(poolPayable([step(b, any(1)), step(b, [G, "any"])], NONE)).toBe(true);
  });
});

describe("a unit never pays an earlier payment", () => {
  test("the Ring enters with the first spell: its units are not on the first payment's board, so {1}{1} there is one Forest short", () => {
    expect(poolPayable([step([forest("f")], any(2)), step([forest("f"), ring()], any(1))], NONE)).toBe(false);
  });
  test("the Ring appears at the second payment: it pays that one and not the one before", () => {
    expect(poolPayable([step([forest("f")], any(1)), step([forest("f"), ring()], any(2))], NONE)).toBe(true);
  });
  test("a source tapped at the second payment cannot have paid the first: two Forests, a {1}{1} spell then a {1} spell is three units", () => {
    expect(poolPayable([step([forest("a"), forest("b")], any(2)), step([forest("a"), forest("b")], any(1))], NONE)).toBe(false);
  });
});

describe("a unit never crosses a phase (500.5)", () => {
  test("the Ring pays two {1} in one phase and one {1} in each of two phases", () => {
    expect(poolPayable([step([ring()], any(1), 0), step([ring()], any(1), 0)], NONE)).toBe(true);
    expect(poolPayable([step([ring()], any(1), 0), step([ring()], any(1), 1)], NONE)).toBe(false);
  });
  test("the same Ring, two phases, is tapped for one of them only: a second source pays the other", () => {
    expect(poolPayable([step([ring(), forest("f")], any(1), 0), step([ring(), forest("f")], any(1), 1)], NONE)).toBe(true);
  });
  test("phases are blocks: a unit of the first phase does not reach the third either", () => {
    expect(poolPayable([step([ring()], any(1), 0), step([ring()], [], 1), step([ring()], any(1), 2)], NONE)).toBe(false);
  });
});

describe("colours are respected", () => {
  test("two {G} payments need two G units: one Forest and a Ring pay one {G}", () => {
    const b = [forest("f"), ring()];
    expect(poolPayable([step(b, [G]), step(b, [G])], NONE)).toBe(false);
    expect(poolPayable([step(b, [G]), step(b, any(1))], NONE)).toBe(true);
  });
  test("a {U} pip is not paid by a Forest, floating or not", () => {
    expect(poolPayable([step([forest("f")], any(1)), step([forest("f")], [U])], NONE)).toBe(false);
    expect(poolPayable([step([forest("f"), island("i")], any(1)), step([forest("f"), island("i")], [U])], NONE)).toBe(true);
  });
  test("a floating {G} pays a later {G}, not an earlier one it was not yet there for", () => {
    const b = [forest("f"), forest("g")];
    expect(poolPayable([step(b, [G]), step(b, [G])], NONE)).toBe(true);
  });
});

describe("the hold-up takes whole untapped sources only", () => {
  const board = [ring(), forest("a"), forest("b")];
  test("the spec's counterexample: Sol Ring and 2 Forests, a {C}{G} spell, a {2} hold-up: NOT payable (one Forest is left, not Ring's second unit)", () => {
    expect(poolPayable([step(board, [C, G])], { board, mana: 2 })).toBe(false);
    expect(poolPayable([step(board, [C, G])], { board, mana: 1 })).toBe(true);
  });
  test("a Ring held whole is two units: {G} from a Forest, hold {2} from the Ring", () => {
    expect(poolPayable([step(board, [G])], { board, mana: 2 })).toBe(true);
    expect(poolPayable([step(board, [G])], { board, mana: 3 })).toBe(true); // Ring (2) + the other Forest (1)
    expect(poolPayable([step(board, [G])], { board, mana: 4 })).toBe(false);
  });
  test("a source tapped for a payment is not held, and a Ring tapped for {1} wastes its second unit if nothing else wants it", () => {
    const b = [ring(), forest("a")];
    expect(poolPayable([step(b, any(1))], { board: b, mana: 1 })).toBe(true); // Forest pays, the Ring is held (two units)
    expect(poolPayable([step(b, any(3))], { board: b, mana: 0 })).toBe(true);
    expect(poolPayable([step(b, any(2))], { board: b, mana: 2 })).toBe(false); // 3 units in all, 4 wanted
  });
  test("the hold-up board is the caller's: a source not on it cannot be held", () => {
    const b = [forest("a"), forest("b")];
    expect(poolPayable([step(b, any(1))], { board: [forest("a")], mana: 1 })).toBe(true);
    expect(poolPayable([step(b, any(1))], { board: [forest("a")], mana: 2 })).toBe(false);
  });
});

describe("a bonus source tapped later makes more, later", () => {
  // Three Wastes, a Monument cast with the first payment: its bonus ({C} when a tap made {C}) is on the second payment's board.
  const first = [waste("a"), waste("b"), waste("c")];
  const second = [waste("a", true), waste("b", true), waste("c", true)];
  test("{2} for the Monument, then {2}: the third Waste waits for the second payment and makes two", () => {
    expect(poolPayable([step(first, any(2)), step(second, any(2))], NONE)).toBe(true);
  });
  test("without the bonus the same turn is a Waste short", () => {
    expect(poolPayable([step(first, any(2)), step(first, any(2))], NONE)).toBe(false);
  });
  test("tapping later is bigger but cannot pay the first payment: {1} then four {1}s needs one early tap and two late ones", () => {
    expect(poolPayable([step(first, any(1)), step(second, any(4))], NONE)).toBe(true);
    expect(poolPayable([step(first, any(1)), step(second, any(5))], NONE)).toBe(false);
  });
  test("a late bonus tap is a hold-up of two, an early tap of one is not: the Wastes held make the bonus too", () => {
    expect(poolPayable([step(first, any(1))], { board: second, mana: 4 })).toBe(true);
    expect(poolPayable([step(first, any(1))], { board: second, mana: 5 })).toBe(false);
  });
});

describe("the work is a count of matchings, not a search over steps", () => {
  test("a turn with no reserve and one option per source is one matching, however many multi-unit sources", () => {
    const stats = { matchings: 0 };
    const b = Array.from({ length: 12 }, (_, i) => ring(`r${i}`));
    expect(poolPayable([step(b, any(10)), step(b, any(10)), step(b, any(4))], NONE, { stats })).toBe(true);
    expect(stats.matchings).toBe(1);
  });
  test("a reserve beside many identical multi-unit sources is a split of one class: 12 Rings, ten {1} and a hold-up of 6, at most a few dozen matchings, and the right answer", () => {
    const stats = { matchings: 0 };
    const b = Array.from({ length: 12 }, (_, i) => ring(`r${i}`));
    // five Rings tap for the ten pips, three are held whole for 6, four are spare
    expect(poolPayable([step(b, any(10))], { board: b, mana: 6 }, { stats })).toBe(true);
    expect(stats.matchings).toBeLessThanOrEqual(40);
    // 12 Rings are 24 units: 10 + 14 is one too many, and the answer is a whole-source one (7 Rings held make 14, 5 tap for 10: that is 12 Rings, so 14 is payable; 15 is not)
    expect(poolPayable([step(b, any(10))], { board: b, mana: 14 })).toBe(true);
    expect(poolPayable([step(b, any(10))], { board: b, mana: 15 })).toBe(false);
    // 11 pips need 6 Rings (one unit idle): 6 tapped + 6 held = 12 units
    expect(poolPayable([step(b, any(11))], { board: b, mana: 12 })).toBe(true);
    expect(poolPayable([step(b, any(11))], { board: b, mana: 13 })).toBe(false);
  });
});

describe("the matching memo is exact", () => {
  const rng = (seed: number): (() => number) => { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
  /** Random turns with many multi-unit sources of few shapes (the case the memo is for): bonus sources that arrive mid-turn, rings, colour filters, a reserve. */
  const turn = (r: () => number): { steps: PoolStep[]; hold: { board: PaySource[]; mana: number } } => {
    const nSteps = 1 + Math.floor(r() * 4);
    const n = 3 + Math.floor(r() * 7);
    const shape = Array.from({ length: n }, () => Math.floor(r() * 4));
    const at = (i: number): PaySource => {
      const k = shape[i]!;
      return { key: `s${i}`, mana: k === 1 ? 2 : 1, colors: k === 3 ? C | G : k === 2 ? G : C };
    };
    const bonusFrom = 1 + Math.floor(r() * nSteps);
    const phaseFrom = 1 + Math.floor(r() * (nSteps + 1));
    const steps: PoolStep[] = [];
    for (let j = 0; j < nSteps; j++) {
      const board = Array.from({ length: n }, (_, i) => ({ ...at(i), ...(j >= bonusFrom && shape[i] !== 2 ? { bonus: [{ colors: C, ifColourless: shape[i] === 3 }] } : {}) }));
      const pips: PoolStep["pips"] = Array.from({ length: Math.floor(r() * 6) }, () => (r() < 0.25 ? G : "any"));
      steps.push({ board, pips, phase: j >= phaseFrom ? 1 : 0 });
    }
    return { steps, hold: { board: [...steps[nSteps - 1]!.board], mana: r() < 0.5 ? 0 : 1 + Math.floor(r() * 4) } };
  };
  test("2,000 random turns: memo on and off agree, and the memo never runs more matchings", () => {
    const r = rng(0xbeef);
    let saved = 0, yes = 0;
    for (let i = 0; i < 2000; i++) {
      const t = turn(r);
      const on = { matchings: 0 }, off = { matchings: 0 };
      const a = poolPayable(t.steps, t.hold, { stats: on, memo: true });
      const b = poolPayable(t.steps, t.hold, { stats: off, memo: false });
      expect(a).toBe(b);
      expect(on.matchings).toBeLessThanOrEqual(off.matchings);
      saved += off.matchings - on.matchings;
      if (a) yes++;
    }
    expect(yes).toBeGreaterThan(200);
    expect(yes).toBeLessThan(1900);
    expect(saved, "the memo saved some matchings on these turns").toBeGreaterThan(0);
  });
});

describe("the hold-up reads the variant that makes the most", () => {
  const filter: PaySource = { key: "f", mana: 1, colors: C | G, bonus: [{ colors: C, ifColourless: true }] };
  test("one land making {C} or {G} with a colourless-tap bonus holds 2 (the {C} variant is {C}{C}; the {G} variant is one mana)", () => {
    expect(poolPayable([], { board: [filter], mana: 2 })).toBe(true);
    expect(poolPayable([], { board: [filter], mana: 3 })).toBe(false);
  });
  test("tapped for a payment it is either variant: {C}{C} pays two {1}, {G} pays one {G}", () => {
    expect(poolPayable([step([filter], any(2))], NONE)).toBe(true);
    expect(poolPayable([step([filter], [G])], NONE)).toBe(true);
    expect(poolPayable([step([filter], [G, "any"])], NONE)).toBe(false);
  });
});

describe("phases are contiguous (a contract the checker asserts)", () => {
  test("0,1,0 is refused loudly, 0,0,1 and 1,1 are not", () => {
    const b = [ring()];
    expect(() => poolPayable([step(b, any(1), 0), step(b, any(1), 1), step(b, any(1), 0)], NONE)).toThrow(/not contiguous/);
    expect(() => poolPayable([step(b, any(1), 0), step(b, any(1), 0), step(b, any(1), 1)], NONE)).not.toThrow();
    expect(() => poolPayable([step(b, any(1), 1), step(b, any(1), 1)], NONE)).not.toThrow();
  });
});

describe("with only one-unit, bonus-less sources the pool and the ledger answer identically", () => {
  // WHY. A ledger answer gives each source, whole, to ONE payment or to the hold-up; a pool answer taps it once, at a payment whose board holds it, and its units pay that payment or a later one of the same phase. A source that makes one unit
  // and no bonus has one unit to give, which pays at most ONE pip either way, so the two assignments are the same assignment of sources to pips: the pool's source may pay any later step of its phase, and the ledger's any step whose board holds it, and
  // boards only GROW within a turn (a source on a board is on every later one), so "a board at or before the step holds it" is "the step's board holds it" and, across a phase change, the pool taps it again at the later phase's first board. The hold-up is
  // the same node in both. So no check of such a turn differs between the arms: a verdict that differs always comes from a source that makes two units or carries a bonus (`E2Game.differing`, proven by plan and replay).
  const rng = (seed: number): (() => number) => { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
  const MASKS = [1, 2, 4, 8, 16, 32, 3, 18, 33, 31];
  const turn = (r: () => number): { steps: PoolStep[]; hold: { board: PaySource[]; mana: number } } => {
    const nSteps = 1 + Math.floor(r() * 5);
    const board: PaySource[] = [];
    let k = 0;
    const steps: PoolStep[] = [];
    const phaseFrom = 1 + Math.floor(r() * (nSteps + 1));
    for (let j = 0; j < nSteps; j++) {
      for (let a = Math.floor(r() * 3) + (j === 0 ? 1 : 0); a > 0; a--) board.push({ key: `s${k++}`, mana: 1, colors: MASKS[Math.floor(r() * MASKS.length)]! });
      const pips: PoolStep["pips"] = Array.from({ length: Math.floor(r() * 4) }, () => (r() < 0.4 ? MASKS[Math.floor(r() * 6)]! : "any"));
      steps.push({ board: [...board], pips, phase: j >= phaseFrom ? 1 : 0 });
    }
    const holdBoard = board.filter(() => r() < 0.8);
    return { steps, hold: { board: holdBoard, mana: r() < 0.5 ? 0 : 1 + Math.floor(r() * 2) } };
  };
  test("4,000 random one-unit turns: pool (fast path and general path) == ledger, in both verdicts", () => {
    const r = rng(0x1a1);
    let yes = 0;
    for (let i = 0; i < 4000; i++) {
      const t = turn(r);
      const led = turnPayable(t.steps, t.hold);
      const fast = poolPayable(t.steps, t.hold), general = poolPayable(t.steps, t.hold, { fast: false });
      expect({ fast, general }).toEqual({ fast: led, general: led });
      if (led) yes++;
    }
    expect(yes).toBeGreaterThan(800);
    expect(yes).toBeLessThan(3600);
  });
  test("a source of two units, or a bonus, is where they differ: the Ring pays two payments under the pool only", () => {
    const b = [ring()];
    const steps = [step(b, any(1)), step(b, any(1))];
    expect([poolPayable(steps, NONE), turnPayable(steps, NONE)]).toEqual([true, false]);
  });
});


describe("a source whose colour mask is 0 makes units of no type (owner 2026-12-09)", () => {
  test("its plan for a generic pip replays as legal", async () => {
    const { replayPlan } = await import("./pay-replay.js");
    const board: PaySource[] = [...Array.from({ length: 6 }, (_, i) => ({ key: `l${i}`, mana: 1, colors: C, bonus: [{ colors: C, ifColourless: true }] })), { key: "l6", mana: 1, colors: 0 }];
    const steps: PoolStep[] = [step(board, any(5), 0), step(board, any(6), 0), step(board, any(1), 1)];
    const hold = { board, mana: 0 };
    const o: { out?: import("./pay-pool.js").Plan } = {};
    expect(poolPayable(steps, hold, { plan: o })).toBe(true);
    expect(replayPlan(steps, hold, o.out!).bad).toBeUndefined();
  });
});
