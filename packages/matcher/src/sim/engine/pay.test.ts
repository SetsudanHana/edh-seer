import { describe, expect, test } from "vitest";
import type { PaySource } from "../pay-ledger.js";
import { BIT, MANAS, maskOf, randomTurn, rng, toPool } from "../pay-fuzz-gen.js";
import { variantsOf } from "../pay-ledger.js";
import { referencePayable, type RefPermanent, type RefTurn } from "../pay-reference.js";
import { canPayNow, commitTaps, pipsCheck, type PayPip } from "./pay.js";
import { stableBoard, stableCheck } from "../pay-pool-fast.js";

/** COMMITTED TAPS (`pay.ts`, E4b; not wired into legacy.ts yet) against the reference model (`pay-reference.ts`, an exhaustive naive simulator): the same random one-payment turns the pool fuzz draws (`pay-fuzz-gen.ts`), one payment, no hold-up, with and without mana already in the pool. */
const W = BIT.W, U = BIT.U, B = BIT.B, R = BIT.R, G = BIT.G, C = BIT.C;
const src = (key: string, mana: number, colors: number, bonus?: PaySource["bonus"]): PaySource => ({ key, mana, colors, ...(bonus ? { bonus } : {}) });

describe("the pips memo (speed, #1993): a cost's sorted pips are kept per array", () => {
  test("the same cost asked again, and an equal cost in another array, give the answers of a first ask, on boards that pay it and boards that do not", () => {
    const cost: PayPip[] = [W | U, W, "any"];
    const yes = [src("dual", 1, W | U), src("plains", 1, W), src("x", 1, B)], no = [src("dual", 1, W | U), src("x", 1, B), src("y", 1, B)];
    for (let k = 0; k < 3; k++) {
      expect(canPayNow(cost, yes)).toBe(true);
      expect(canPayNow(cost, no)).toBe(false);
      expect(canPayNow(cost.slice(), yes)).toBe(true);
      expect(commitTaps(cost, yes)!.taps.sort()).toEqual([0, 1, 2]);
      expect(commitTaps(cost, no)).toBeNull();
    }
  });
  test("`pipsCheck` makes the pips again on every hit: silent on an array left alone, and a cost array written to after it was asked throws", () => {
    const board = [src("plains", 1, W), src("island", 1, U)];
    const cost: PayPip[] = [W, "any"];
    const was = { on: pipsCheck.on, checked: pipsCheck.checked };
    pipsCheck.on = true;
    try {
      expect(canPayNow(cost, board)).toBe(true);
      expect(canPayNow(cost, board)).toBe(true);
      expect(pipsCheck.checked).toBeGreaterThan(was.checked);
      cost[0] = B;
      expect(() => canPayNow(cost, board)).toThrow(/stale pips memo/);
    } finally { pipsCheck.on = was.on; }
  });
});

describe("what is read of a cost is kept on its array", () => {
  test("nothing that lists, copies or prints the cost shows it, a copy is read for itself, and a frozen cost is answered the same", () => {
    const board = [src("plains", 1, W)], cost: PayPip[] = [W], plain: PayPip[] = [W];
    expect(canPayNow(cost, board)).toBe(true);
    expect(cost).toEqual(plain);
    expect(Object.keys(cost)).toEqual(["0"]);
    expect(JSON.stringify(cost)).toBe(JSON.stringify(plain));
    const other = cost.slice();
    other[0] = B;
    expect(canPayNow(other, board)).toBe(false);
    const frozen = Object.freeze([B] as PayPip[]);
    for (let k = 0; k < 2; k++) expect(canPayNow(frozen, board)).toBe(false);
  });
});

describe("hand cases", () => {
  test("a Sol Ring-like two-{C} source pays two generic, and one tap", () => {
    const board = [src("a", 2, C), src("f", 1, G)];
    expect(canPayNow(["any", "any"], board)).toBe(true);
    expect(commitTaps(["any", "any"], board)).toEqual({ taps: [0], pool: [] });
  });
  test("the dual is kept for the colour only it can make", () => {
    const board = [src("dual", 1, W | U), src("plains", 1, W), src("island", 1, U)];
    const r = commitTaps([W, "any"], board)!;
    expect(r.taps.sort()).toEqual([1, 2]);
    expect(commitTaps([W, U], board)!.taps.sort()).toEqual([1, 2]);
  });
  test("exact where a greedy fails: the narrow pip must not take the only source the wide pip needs", () => {
    const board = [src("dual", 1, W | U), src("plains", 1, W)];
    expect(canPayNow([W | U, W], board)).toBe(true);
    expect(canPayNow([U, W], board)).toBe(true);
    expect(canPayNow([W, W, U], [...board, src("x", 1, B)])).toBe(false);
  });
  test("the pool pays first, a leftover unit stays, and nothing is mutated", () => {
    const board = [src("a", 2, R)];
    const pool = [R, G];
    const frozen = JSON.stringify([board, pool]);
    expect(commitTaps([G], board, pool)).toEqual({ taps: [], pool: [R] });
    expect(commitTaps([G, "any"], board, pool)).toEqual({ taps: [], pool: [] });
    expect(commitTaps([R, R, G], board, pool)).toEqual({ taps: [0], pool: [R] });
    expect(commitTaps([B], board, pool)).toBeNull();
    expect(JSON.stringify([board, pool])).toBe(frozen);
  });
  test("a tap bonus adds a unit per tap; a conditional one only when the tap made {C}", () => {
    expect(canPayNow(["any", "any"], [src("a", 1, G, [{ colors: G, ifColourless: false }])])).toBe(true);
    expect(canPayNow(["any", "any"], [src("a", 1, C, [{ colors: C, ifColourless: true }])])).toBe(true);
    expect(canPayNow(["any", "any"], [src("a", 1, G, [{ colors: C, ifColourless: true }])])).toBe(false);
  });
  test("a unit of no colour pays generic only", () => {
    expect(canPayNow(["any"], [src("n", 1, 0)])).toBe(true);
    expect(canPayNow([G], [src("n", 1, 0)])).toBe(false);
  });
  test("the leftover does not depend on the order of the pool: a generic pip spends the narrowest unit, the widest stays", () => {
    expect(commitTaps(["any"], [], [W | U, W])).toEqual({ taps: [], pool: [W | U] });
    expect(commitTaps(["any"], [], [W, W | U])).toEqual({ taps: [], pool: [W | U] });
    // A tap that overpays leaves the widest units: the dual pays nothing here, the single colours do.
    expect(commitTaps(["any"], [src("a", 2, W | U)], [W | U, W])).toEqual({ taps: [], pool: [W | U] });
    expect(commitTaps(["any", "any"], [src("a", 2, W | U)], [W | U, W])).toEqual({ taps: [], pool: [] });
  });
  test("ties among equally flexible sources tap the one making more units, then the earlier on the board", () => {
    expect(commitTaps(["any"], [src("a", 1, G | W), src("b", 1, G | U)])!.taps).toEqual([0]);
    expect(commitTaps(["any"], [src("a", 1, G | W), src("b", 2, G | U)])!.taps).toEqual([1]);
  });
  test("an empty cost is paid by nothing", () => { expect(commitTaps([], [src("a", 1, G)])).toEqual({ taps: [], pool: [] }); });
});

/** The units a tap set can have made: every combination of one variant per tapped source, each as the multiset of unit colour sets (sorted). */
function madeBy(board: readonly PaySource[], taps: readonly number[], pool: readonly number[]): number[][] {
  let all: number[][] = [pool.slice()];
  for (const k of taps) {
    const vs = variantsOf(board[k]!);
    all = all.flatMap((a) => vs.map((v) => [...a, ...v]));
  }
  return all.map((a) => a.sort((x, y) => x - y));
}
/** `inner` as a sub-multiset of `outer` (both sorted): what is left of `outer` once it is taken out, or null. */
function without(outer: readonly number[], inner: readonly number[]): number[] | null {
  const rest = outer.slice();
  for (const u of inner) { const i = rest.indexOf(u); if (i < 0) return null; rest.splice(i, 1); }
  return rest;
}
const popcount = (m: number): number => { let n = 0; for (; m !== 0; m &= m - 1) n++; return n; };
/** One payment from a generated turn: the board as the pay step reads it, the cost, and a random pool (each unit a colour set, or none). */
function instance(t: RefTurn, r: () => number): { board: readonly PaySource[]; pips: PayPip[]; pool: number[]; ref: RefTurn } {
  const one: RefTurn = { board: t.board, steps: [t.steps[0]!], holdUp: 0 };
  const l = toPool(one);
  const pool: number[] = [];
  const k = r() < 0.5 ? 0 : Math.floor(r() * 3) + 1;
  for (let i = 0; i < k; i++) pool.push(r() < 0.1 ? 0 : maskOf([MANAS[Math.floor(r() * MANAS.length)]!]));
  const units: RefPermanent[] = pool.map((m) => ({ kinds: [], temporary: true, source: { colours: MANAS.filter((x) => (m & BIT[x]) !== 0), amount: 1, triggered: true } }));
  // The pool is what a free first step puts there (the reference makes mana only by taps or by a step's `creates`, and the pool is gone with the phase).
  const ref: RefTurn = units.length === 0 ? one : { ...one, steps: [{ cost: { generic: 0, pips: [] }, creates: units, phase: one.steps[0]!.phase ?? 0 }, one.steps[0]!] };
  return { board: l.steps[0]!.board as readonly PaySource[], pips: l.steps[0]!.pips as PayPip[], pool, ref };
}

describe("committed taps against the reference model", () => {
  const N = 500;
  for (let part = 0; part < 4; part++) {
    test(`random payments, part ${part + 1} of 4 (${N} instances): feasibility agrees, taps pay, least flexible first`, () => {
      const r = rng(0xa11 + part * 104729);
      let yes = 0;
      const bad: string[] = [];
      for (let i = 0; i < N; i++) {
        const t = randomTurn(r, part % 2 === 1);
        const x = instance(t, r);
        const before = JSON.stringify([x.board, x.pips, x.pool]);
        const ref = referencePayable(x.ref);
        const can = canPayNow(x.pips, x.board, x.pool);
        // Property 1: the answer is the reference's.
        if (can !== ref) { bad.push(`P1 ${JSON.stringify({ can, ref, x })}`); continue; }
        const c = commitTaps(x.pips, x.board, x.pool);
        if (!can) { if (c !== null) bad.push(`commit answered on an unpayable cost ${JSON.stringify(x)}`); continue; }
        yes++;
        if (c === null) { bad.push(`P2 commitTaps failed where canPayNow said yes ${JSON.stringify(x)}`); continue; }
        // Property 2: the taps really pay (the reference, given only the tapped sources and the pool), and the leftover pool is the mana made less the cost.
        const only = new Set(c.taps);
        const keyOf = (s: PaySource): number => Number(s.key);
        const tappedKeys = new Set(x.board.filter((_, k) => only.has(k)).map(keyOf));
        // Every permanent stays (a gate counts it); only the tapped sources may still be tapped.
        const sub: RefTurn = { ...x.ref, board: x.ref.board.map((p, k) => (tappedKeys.has(k) || p.source === undefined ? p : { ...p, source: undefined })) };
        if (!referencePayable(sub)) bad.push(`P2 taps do not pay ${JSON.stringify({ x, c })}`);
        // The leftover by composition: for some choice of one variant per tapped source, (the pool and the made units) less the leftover is a set of units that pays the cost by itself.
        const composed = madeBy(x.board, c.taps, x.pool).some((made) => { const used = without(made, [...c.pool].sort((p, q) => p - q)); return used !== null && canPayNow(x.pips, [], used); });
        if (!composed) bad.push(`P2 leftover pool is not what the taps made less the cost ${JSON.stringify({ x, c })}`);
        // THE LEFTOVER'S ORDER, for a cost of generic pips only: the cost spends the narrowest units of everything the taps and the pool made, so what is left is the WIDEST (by colour count, then mask), whichever variant of a tap was made. For a cost with coloured pips the composition check above is what is promised: a coloured pip takes the narrowest unit that fits,
        // and which of several equally narrow units (U or W) stays is not an optimum any order can give for every later pip, so no claim is made about it.
        if (x.pips.every((p) => p === "any")) {
          const key = (u: number): number => popcount(u) * 64 + u;
          const left = [...c.pool].sort((p, q) => key(p) - key(q));
          const widest = madeBy(x.board, c.taps, x.pool).some((made) => { const sorted = made.slice().sort((p, q) => key(p) - key(q)); return JSON.stringify(sorted.slice(x.pips.length)) === JSON.stringify(left); });
          if (!widest) bad.push(`P4 leftover is not the widest units ${JSON.stringify({ x, c })}`);
        }
        if (JSON.stringify([x.board, x.pips, x.pool]) !== before) bad.push("an input was mutated");
        // Property 3: no tapped source can be swapped for an untapped, strictly narrower one and still pay.
        for (const a of c.taps) for (let b = 0; b < x.board.length; b++) {
          if (only.has(b) || popcount(x.board[b]!.colors) >= popcount(x.board[a]!.colors)) continue;
          const swapped = x.board.filter((_, k) => (only.has(k) && k !== a) || k === b);
          if (canPayNow(x.pips, swapped, x.pool)) bad.push(`P3 ${a} could be ${b} ${JSON.stringify({ x, c })}`);
        }
      }
      expect(bad.slice(0, 2)).toEqual([]);
      expect(yes).toBeGreaterThan(N * 0.2);
      expect(yes).toBeLessThan(N * 0.97);
    }, 120_000);
  }
});

describe("what a registered board makes is read once (`keptSupply`)", () => {
  test("a registered board, asked many costs, answers as the same board unregistered and as the taps do", () => {
    let seed = 20260;
    const r = (n: number): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
    let yes = 0, no = 0;
    for (let k = 0; k < 400; k++) {
      const make = (): PaySource[] => [];
      const board = make();
      for (let i = 0, n = r(7); i < n; i++) board.push({ key: `k${i}`, mana: r(4), colors: 1 + r(63), ...(r(6) === 0 ? { bonus: [{ colors: 1 + r(63), ifColourless: r(2) === 0 }] } : {}) });
      const kept = stableBoard(board.map((x) => ({ ...x })));
      stableCheck.on = k % 2 === 0;
      try {
        for (let q = 0; q < 6; q++) {
          const pips = Array.from({ length: 1 + r(5) }, (): PayPip => (r(3) === 0 ? "any" : 1 << r(6))), pool = Array.from({ length: r(3) }, () => r(64));
          const got = canPayNow(pips, kept, pool);
          expect(got).toBe(canPayNow(pips, board, pool));
          expect(got).toBe(commitTaps(pips, board, pool) !== null);
          if (got) yes++; else no++;
        }
      } finally { stableCheck.on = false; }
    }
    expect(yes).toBeGreaterThan(400);
    expect(no).toBeGreaterThan(400);
  });
  test("a board changed after it was registered is caught by the check", () => {
    const board: PaySource[] = stableBoard([{ key: "a", mana: 1, colors: 1 }, { key: "b", mana: 1, colors: 2 }]);
    expect(canPayNow([1, 2], board)).toBe(true);
    board[1] = { key: "b", mana: 1, colors: 4 };
    stableCheck.on = true;
    try { expect(() => canPayNow([1, 2], board)).toThrow(/registered board changed/); } finally { stableCheck.on = false; }
  });
});
