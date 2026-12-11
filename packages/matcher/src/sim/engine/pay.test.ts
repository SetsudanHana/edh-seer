import { describe, expect, test } from "vitest";
import type { PaySource } from "../pay-ledger.js";
import { BIT, MANAS, maskOf, randomTurn, rng, toPool } from "../pay-fuzz-gen.js";
import { referencePayable, type RefPermanent, type RefTurn } from "../pay-reference.js";
import { canPayNow, commitTaps, type PayPip } from "./pay.js";

/** COMMITTED TAPS (`pay.ts`, E4b; not wired into legacy.ts yet) against the reference model (`pay-reference.ts`, an exhaustive naive simulator): the same random one-payment turns the pool fuzz draws (`pay-fuzz-gen.ts`), one payment, no hold-up, with and without mana already in the pool. */
const W = BIT.W, U = BIT.U, B = BIT.B, R = BIT.R, G = BIT.G, C = BIT.C;
const src = (key: string, mana: number, colors: number, bonus?: PaySource["bonus"]): PaySource => ({ key, mana, colors, ...(bonus ? { bonus } : {}) });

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
  test("an empty cost is paid by nothing", () => { expect(commitTaps([], [src("a", 1, G)])).toEqual({ taps: [], pool: [] }); });
});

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
        let lo = x.pool.length, hi = x.pool.length;
        for (const k of c.taps) { const s = x.board[k]!; const bonus = s.bonus?.length ?? 0; lo += s.mana; hi += s.mana + bonus; }
        if (c.pool.length + x.pips.length < lo || c.pool.length + x.pips.length > hi) bad.push(`P2 leftover pool has the wrong size ${JSON.stringify({ x, c })}`);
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
