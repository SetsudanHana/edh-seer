import { describe, expect, test } from "vitest";
import { BIT, rng } from "../pay-fuzz-gen.js";
import type { PaySource } from "../pay-ledger.js";
import type { PoolStep } from "../pay-pool.js";
import { referenceCommitTaps, referenceCommittedPayable } from "./commit-reference.js";
import { poolPayable } from "../pay-pool.js";
import { committedHeadroom, committedUnits, committedPayable, committedPayableCounted, headroomSure, releaseCommitted, replayStamped, stampStep, tapStep, type HeldStep } from "./commit.js";
import { refCommittedPayableCosts } from "./commit-hold-reference.js";
import { variantsOf } from "../pay-ledger.js";
import { canPayNow, commitTaps, unitsMax, variantsFor, type PayPip } from "./pay.js";

/** E4b speed round: the optimised committed taps are VERDICT-IDENTICAL to the procedure as it stood at f81f08c8 (`commit-reference.ts`, a copy kept for this test only): the same taps and leftover pool from `commitTaps`, the same verdict from `committedPayable`, on random boards, pips, phases and hold-ups, and on the sequences of checks a turn asks (the same steps and one more, the same hold board), which is what the prefix cache serves. */
const COLOURS = [BIT.W, BIT.U, BIT.B, BIT.R, BIT.G] as const;
const gen = (r: () => number) => {
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
  const mask = (): number => { let m = 0; const n = 1 + (r() < 0.35 ? 1 : 0) + (r() < 0.1 ? 1 : 0); for (let i = 0; i < n; i++) m |= pick(COLOURS); return m; };
  let id = 0;
  const source = (): PaySource => {
    const x = r();
    const key = `s${id++}`;
    if (x < 0.1) return { key, mana: 2, colors: BIT.C };
    if (x < 0.18) return { key, mana: 1, colors: pick(COLOURS), bonus: [{ colors: pick(COLOURS), ifColourless: r() < 0.3 }] };
    if (x < 0.25) return { key, mana: 1, colors: BIT.C };
    return { key, mana: 1, colors: mask() };
  };
  const pips = (): PayPip[] => Array.from({ length: Math.floor(r() * 4) }, () => (r() < 0.45 ? "any" : mask()));
  return { source, pips, pick, mask };
};

describe("committed taps are verdict-identical to the f81f08c8 procedure", () => {
  test("commitTaps: the same taps and the same leftover pool, 4000 random payments", () => {
    const r = rng(0xe4b1), g = gen(r);
    let paid = 0;
    for (let n = 0; n < 4000; n++) {
      const board = Array.from({ length: 1 + Math.floor(r() * 7) }, g.source);
      if (r() < 0.3) board.push(...board.slice(0, 2).map((x, i) => ({ ...x, key: `dup${i}` })));
      const pool = Array.from({ length: Math.floor(r() * 3) }, g.mask);
      const p = g.pips();
      const a = commitTaps(p, board, pool), b = referenceCommitTaps(p, board, pool);
      expect(a, `case ${n}`).toEqual(b);
      if (b !== null) paid++;
    }
    expect(paid).toBeGreaterThan(500);
  });
  test("canPayNow (with its greedy sufficient test) says yes exactly when the old exhaustive commitTaps finds a payment: 6000 random payments", () => {
    const r = rng(0xe4b4), g = gen(r);
    let yes = 0, no = 0;
    for (let n = 0; n < 6000; n++) {
      const board = Array.from({ length: 1 + Math.floor(r() * 7) }, g.source);
      const pool = Array.from({ length: Math.floor(r() * 3) }, g.mask);
      const p = g.pips();
      const a = canPayNow(p, board, pool), b = referenceCommitTaps(p, board, pool) !== null;
      expect(a, `case ${n}`).toBe(b);
      if (b) yes++; else no++;
    }
    expect(yes).toBeGreaterThan(1000);
    expect(no).toBeGreaterThan(1000);
  });
  test("committedPayable: the same verdict on 3000 turns, each asked as a growing run of checks (prefix cache hits and misses), with and without a hold-up", () => {
    const r = rng(0xe4b2), g = gen(r);
    let yes = 0, no = 0, calls = 0;
    for (let t = 0; t < 3000; t++) {
      releaseCommitted();
      const base = Array.from({ length: 2 + Math.floor(r() * 6) }, g.source);
      const holdBoard = r() < 0.6 ? base.slice(0, Math.floor(r() * base.length)) : [...base.slice(1), g.source()];
      const holds = [{ board: holdBoard, mana: Math.floor(r() * 3) }, { board: holdBoard.slice(), mana: 0 }];
      // The turn's committed steps (as the engine appends them), then checks that each ask them and one more.
      const done: PoolStep[] = [];
      let board = base;
      const checks = 2 + Math.floor(r() * 6);
      for (let c = 0; c < checks; c++) {
        const hold = holds[r() < 0.7 ? 0 : 1]!;
        const fresh: PoolStep = { board, pips: g.pips(), ...(r() < 0.2 ? { phase: 1 } : {}) };
        for (const h of r() < 0.4 ? [hold, holds[0]!] : [hold]) {
          const x = r();
          // A new step on the turn's steps, the same step objects after another (a prefix of an earlier check), or a different first step.
          const steps = x < 0.15 ? [{ ...fresh }, ...done] : x < 0.3 ? done.slice(0, Math.floor(r() * (done.length + 1))) : [...done, fresh];
          const a = committedPayable(steps, h), b = referenceCommittedPayable(steps, h);
          calls++;
          expect(a, `turn ${t} check ${c}`).toBe(b);
          if (b) yes++; else no++;
        }
        if (r() < 0.6) done.push(fresh);
        if (r() < 0.3) board = [...board, g.source()];
        if (r() < 0.1) done.push({ board, pips: [] });
      }
    }
    expect(yes).toBeGreaterThan(1000);
    expect(no).toBeGreaterThan(1000);
    expect(calls).toBeGreaterThan(10000);
  }, 120_000);
  test("committed yes implies pool yes (the hindsight-no fast path rests on it): 20000 random turns with phases, hold-ups, multi-unit sources, tap bonuses and hold sources that are on no step's board", () => {
    const r = rng(0xe4b3), g = gen(r);
    let yes = 0, no = 0, poolOnly = 0;
    for (let t = 0; t < 20000; t++) {
      releaseCommitted();
      let board: PaySource[] = Array.from({ length: 1 + Math.floor(r() * 6) }, g.source);
      const extras = Array.from({ length: Math.floor(r() * 3) }, g.source);
      const hb = [...board.filter(() => r() < 0.6), ...extras.filter(() => r() < 0.7)];
      const hold = { board: hb, mana: Math.floor(r() * 4) };
      const n = 1 + Math.floor(r() * 4);
      const cut = Math.floor(r() * (n + 1));
      const steps: PoolStep[] = [];
      for (let k = 0; k < n; k++) {
        steps.push({ board, pips: g.pips(), ...(k >= cut ? { phase: 1 } : {}) });
        if (r() < 0.5) board = [...board, g.source()];
      }
      const c = committedPayable(steps, hold), p = poolPayable(steps, hold);
      if (c) expect(p, `turn ${t}`).toBe(true);
      if (c) yes++; else no++;
      if (p && !c) poolOnly++;
    }
    expect(yes).toBeGreaterThan(3000);
    expect(no).toBeGreaterThan(3000);
    expect(poolOnly, "hindsight pays turns committed taps do not (the property is one-way)").toBeGreaterThan(0);
  }, 120_000);
});

/** THE TAP STEP (T2 of the "activations run" unit, #1993): the {T} of an ability among the payments of a turn, held to the reference that taps the named source by itself. */
describe("tap steps are verdict-identical to the explicit taps of the reference", () => {
  /** A tap of a source of the board (sometimes one that is tapped by then), rarely one the board does not hold. */
  const tapOf = (r: () => number, board: readonly PaySource[]): HeldStep => tapStep(board, r() < 0.04 ? "nowhere" : board[Math.floor(r() * board.length)]!.key);
  test("4000 turns of payments and taps, each asked as a growing run of checks, numeric and cost-set hold-ups, phases: the verdict of the reference, a tap last or not", () => {
    const r = rng(0x1993), g = gen(r);
    let yes = 0, no = 0, tapDecides = 0, tapLast = 0;
    for (let t = 0; t < 4000; t++) {
      releaseCommitted();
      let board: PaySource[] = Array.from({ length: 2 + Math.floor(r() * 5) }, g.source);
      const hb = r() < 0.3 ? board : board.filter(() => r() < 0.5);
      const costs = Array.from({ length: 1 + Math.floor(r() * 2) }, () => Array.from({ length: 1 + Math.floor(r() * 2) }, (): PayPip => (r() < 0.5 ? "any" : g.mask())));
      const numeric = { board: hb, mana: Math.floor(r() * 3) }, set = { board: hb, costs }, asCosts = r() < 0.4;
      const done: PoolStep[] = [];
      const cut = r() < 0.2 ? 2 : Infinity;
      for (let c = 1 + Math.floor(r() * 5); c > 0; c--) {
        const phase = done.length >= cut ? { phase: 1 } : {};
        const step: PoolStep = { ...(r() < 0.4 ? tapOf(r, board) : { board, pips: g.pips() }), ...phase };
        const steps = [...done, step];
        const want = asCosts ? refCommittedPayableCosts(steps, set) : referenceCommittedPayable(steps, numeric);
        expect(committedPayable(steps, asCosts ? set : numeric), `turn ${t}`).toBe(want);
        expect(committedPayableCounted(steps, asCosts ? set : numeric), `counted, turn ${t}`).toBe(want);
        if (want) yes++; else no++;
        if (step.pips.length === 0) tapLast++;
        if (!want) { const bare = steps.map((x) => (x.pips.length === 0 ? { board: x.board, pips: [] } : x)); if (asCosts ? refCommittedPayableCosts(bare, set) : referenceCommittedPayable(bare, numeric)) tapDecides++; }
        if (r() < 0.8) done.push(step);
        if (r() < 0.3) board = [...board, g.source()];
      }
    }
    expect(yes).toBeGreaterThan(1000);
    expect(no).toBeGreaterThan(1000);
    expect(tapLast).toBeGreaterThan(1000);
    expect(tapDecides, "turns only their taps refuse").toBeGreaterThan(500);
  }, 120_000);
  test("4000 held turns (each payment stamped as it is made, with nothing kept) answer as the same turn unstamped, replay as they were, and never ask for more than the headroom", () => {
    const r = rng(0x19931), g = gen(r);
    let yes = 0, no = 0, taps = 0, tight = 0;
    for (let t = 0; t < 4000; t++) {
      releaseCommitted();
      let board: PaySource[] = Array.from({ length: 2 + Math.floor(r() * 5) }, g.source);
      const held: HeldStep[] = [], bare: PoolStep[] = [];
      const tapped = new Set<string>();
      for (let k = 1 + Math.floor(r() * 4); k > 0; k--) {
        const free = board.filter((x) => !tapped.has(x.key));
        if (r() < 0.4 && free.length > 0) { const st = tapOf(r, free); if (st.taps!.tapped[0] === "nowhere") continue; const on = tapStep(board, st.taps!.tapped[0]!); held.push(on); bare.push(on); tapped.add(on.taps!.tapped[0]!); taps++; }
        else { const pips = g.pips(), st = stampStep(held, board, pips, board, []); if (st.taps === undefined) continue; held.push(st); bare.push({ board, pips }); for (const x of st.taps.tapped) tapped.add(x); }
        if (r() < 0.3) board = [...board, g.source()];
      }
      expect(replayStamped(held), `turn ${t}`).toBe(-1);
      const pips = [...g.pips(), ...g.pips()], hold = { board: [] as PaySource[], mana: 0 };
      const want = referenceCommittedPayable([...bare, { board, pips }], hold);
      expect(committedPayable([...held, { board, pips }], hold), `turn ${t}`).toBe(want);
      if (want) { yes++; for (const st of [held, bare]) { const room = committedHeadroom(st, board); expect(pips.length, `turn ${t}`).toBeLessThanOrEqual(room); if (room === pips.length) tight++; } } else no++;
    }
    expect(yes).toBeGreaterThan(800);
    expect(no).toBeGreaterThan(800);
    expect(taps).toBeGreaterThan(2000);
    expect(tight).toBeGreaterThan(100);
  }, 120_000);
});

describe("#2014: the content-keyed variants of a source with no bonus", () => {
  test("every (mana, colours) a plain source can have reads as variantsOf makes it (sorted narrowest first), whichever object it is asked of, and a bonus source is not shared", () => {
    const keyOf = (u: number): number => { let n = 0; for (let m = u; m !== 0; m &= m - 1) n++; return n * 64 + u; };
    for (let mana = 0; mana <= 6; mana++) for (let colors = 0; colors < 64; colors++) {
      for (let again = 0; again < 2; again++) {
        const src: PaySource = { key: `k${again}`, mana, colors };
        const want = variantsOf(src); for (const x of want) x.sort((a, b) => keyOf(a) - keyOf(b));
        expect(variantsFor(src)).toEqual(want);
        expect(unitsMax(src)).toBe(Math.max(0, ...want.map((x) => x.length)));
      }
    }
    // Every bonus source of one to three entries (and a fourth, which keeps the per-object cache) reads as variantsOf makes it; two sources that differ in one entry's colours or condition never share an answer.
    const entries = [{ colors: BIT.G, ifColourless: false }, { colors: BIT.G, ifColourless: true }, { colors: BIT.U, ifColourless: false }, { colors: BIT.U | BIT.G, ifColourless: true }];
    for (const mana of [0, 1, 2]) for (const colors of [BIT.C, BIT.G, BIT.G | BIT.U, BIT.C | BIT.G]) {
      for (let n = 1; n <= 4; n++) for (let pick = 0; pick < 4 ** n; pick++) {
        const bonus = Array.from({ length: n }, (_, i) => entries[Math.floor(pick / 4 ** i) % 4]!);
        const src: PaySource = { key: "x", mana, colors, bonus };
        const want = variantsOf(src); for (const x of want) x.sort((a, b) => keyOf(a) - keyOf(b));
        expect(variantsFor(src)).toEqual(want);
        expect(unitsMax(src)).toBe(Math.max(0, ...want.map((x) => x.length)));
      }
    }
    const b1: PaySource = { key: "b1", mana: 1, colors: BIT.G, bonus: [{ colors: BIT.G, ifColourless: false }] };
    const b2: PaySource = { key: "b2", mana: 1, colors: BIT.G, bonus: [{ colors: BIT.U, ifColourless: false }] };
    expect(variantsFor(b1)).toEqual([[BIT.G, BIT.G]]);
    expect(variantsFor(b2)).toEqual([[BIT.G, BIT.U].sort((a, b) => keyOf(a) - keyOf(b))]);
    expect(unitsMax(b1)).toBe(2);
  });
});

/** #2023: the plain choice refuses a set of casts, before it searches the set's orders, when the pips of the set and the hold-up number more than `committedHeadroom` and the mana the casts make for one another. The refusal is only as good as this: a turn committed taps pay never asks for more than the headroom. */
describe("#2023: committedHeadroom is never below what committed taps can pay after the turn's steps", () => {
  const C = BIT.C, R = BIT.R;
  const pipsOf = (steps: readonly PoolStep[]): number => steps.reduce((n, x) => n + x.pips.length, 0);
  const NONE = { board: [] as PaySource[], mana: 0 };
  test("MUST NOT REJECT, the pool a stamped step left: a Sol Ring tapped for one pip leaves a unit that pays the next spell with no source untapped", () => {
    releaseCommitted();
    const board: PaySource[] = [{ key: "r0", mana: 2, colors: C }];
    const ledger = [stampStep([], board, ["any"], board, [])];
    expect(ledger[0]!.taps).toMatchObject({ tapped: ["r0"], pool: [C] });
    expect(committedPayable([...ledger, { board, pips: ["any"] }], NONE)).toBe(true);
    expect(committedHeadroom(ledger, board)).toBe(1);
    expect(committedPayable([...ledger, { board, pips: ["any", "any"] }], NONE)).toBe(false);
  });
  test("MUST NOT REJECT, mana born at a later step: a unit no board of the turn held pays a second spell (the caller adds it to the headroom)", () => {
    releaseCommitted();
    const board: PaySource[] = [{ key: "l0", mana: 1, colors: R }];
    const born: PaySource = { key: "c0", mana: 1, colors: R };
    const steps: PoolStep[] = [{ board, pips: [R] }, { board: [...board, born], pips: [R] }];
    expect(committedPayable(steps, NONE)).toBe(true);
    expect(committedHeadroom([], board)).toBe(1);
    expect(pipsOf(steps)).toBe(committedHeadroom([], board) + 1);
  });
  test("MUST NOT REJECT, a hold-up kept by a source that is on no step's board: the spell takes the whole board and the hold is still kept", () => {
    releaseCommitted();
    const board: PaySource[] = [{ key: "l0", mana: 1, colors: R }];
    const off: PaySource = { key: "k0", mana: 1, colors: R };
    const steps: PoolStep[] = [{ board, pips: [R] }];
    expect(committedPayable(steps, { board: [...board, off], mana: 1 })).toBe(true);
    expect(committedPayable(steps, { board: [...board, off], costs: [[R]] })).toBe(true);
    expect(committedHeadroom([], board, [...board, off])).toBe(2);
    // The same hold on the board alone is not kept, and the count says so: one pip and one unit held against one unit.
    expect(committedPayable(steps, { board, mana: 1 })).toBe(false);
    expect(committedHeadroom([], board, board)).toBe(1);
  });
  test("steps without taps (the numeric arms re-plan them at every check) take their pips off; a tapped source is not counted, whatever board lists it", () => {
    const board: PaySource[] = [{ key: "l0", mana: 1, colors: R }, { key: "l1", mana: 1, colors: R }, { key: "r0", mana: 2, colors: C }];
    expect(committedHeadroom([], board)).toBe(4);
    expect(committedHeadroom([{ board: board.slice(0, 2), pips: [R] }], board)).toBe(3);
    const stamped = stampStep([], board.slice(0, 2), [R], board.slice(0, 2), []);
    expect(committedHeadroom([stamped], board)).toBe(3);
    expect(committedHeadroom([stamped], board, board)).toBe(3);
    // A bare step BEFORE a stamped one is behind it: the stamped step's taps and pool are the state.
    expect(committedHeadroom([{ board: board.slice(0, 2), pips: [R] }, stamped], board)).toBe(3);
  });
  test("on 4000 random turns the count is the plain one, source by source over every board, whether a bare step's board is a part of the one asked of or not", () => {
    const r = rng(0x2129), g = gen(r);
    /** Every untapped source of every board counted once, at its most; written from the claim alone. */
    const plainly = (ledger: readonly PoolStep[], board: readonly PaySource[]): number => {
      const taps = (x: PoolStep) => (x as { taps?: { tapped: readonly string[]; pool: readonly number[] } }).taps;
      const at = ledger.map((x) => taps(x) !== undefined).lastIndexOf(true), done = new Set(ledger.slice(0, at + 1).flatMap((x) => taps(x)?.tapped ?? [])), bare = ledger.slice(at + 1), most = new Map<string, number>();
      for (const b of [board, ...bare.map((x) => x.board)]) for (const x of b) if (!done.has(x.key)) most.set(x.key, Math.max(most.get(x.key) ?? 0, unitsMax(x)));
      return (at < 0 ? 0 : taps(ledger[at]!)!.pool.length) - pipsOf(bare) + [...most.values()].reduce((n, u) => n + u, 0);
    };
    let part = 0, other = 0;
    for (let t = 0; t < 4000; t++) {
      releaseCommitted();
      let board: PaySource[] = Array.from({ length: 1 + Math.floor(r() * 5) }, g.source);
      const ledger: PoolStep[] = [], stamped = Math.floor(r() * 3);
      for (let k = 0; k < 4; k++) {
        const pips = g.pips();
        if (pips.length === 0) continue;
        const st = k < stamped ? stampStep(ledger, board, pips, board, []) : { board, pips };
        if (k < stamped && (st as { taps?: unknown }).taps === undefined) continue;
        ledger.push(st);
        // The board the turn goes on with lists the same sources as objects of its own, some of them changed or gone, and one more.
        const x = r();
        board = [...board.map((s) => ({ ...s })), ...(x < 0.5 ? [g.source()] : [])];
        if (x > 0.7) board = board.map((s) => (r() < 0.3 ? { ...s, mana: 1 + Math.floor(r() * 3) } : s));
        if (x > 0.9 && board.length > 1) board.splice(Math.floor(r() * board.length), 1);
      }
      const last = ledger.at(-1)?.board ?? board;
      if (last.every((x) => { const y = board.find((z) => z.key === x.key); return y !== undefined && unitsMax(y) >= unitsMax(x); })) part++; else other++;
      expect(committedHeadroom(ledger, board), `turn ${t}`).toBe(plainly(ledger, board));
    }
    expect(part).toBeGreaterThan(1000);
    expect(other).toBeGreaterThan(300);
  });
  test("20000 random turns, stamped and bare steps mixed, phases, numeric and cost-set hold-ups (hold sources on and off the board), multi-unit and bonus sources, mana born between the new steps: a paid turn's new pips and hold-up never number more than the headroom and the born units", () => {
    const r = rng(0x2023), g = gen(r);
    let yes = 0, no = 0, tight = 0, rejected = 0, held = 0;
    for (let t = 0; t < 20000; t++) {
      releaseCommitted();
      let board: PaySource[] = Array.from({ length: 1 + Math.floor(r() * 5) }, g.source);
      const stampAll = r() < 0.5, mixed = r() < 0.2;
      const ledger: PoolStep[] = [];
      for (let k = Math.floor(r() * 4); k > 0; k--) {
        const pips = g.pips();
        if (stampAll || (mixed && r() < 0.5)) {
          const st = stampStep(ledger, board, pips, board, []);
          if (pips.length > 0 && st.taps === undefined) continue;
          ledger.push(st);
        } else ledger.push({ board, pips, ...(r() < 0.1 ? { phase: 0 } : {}) });
        if (r() < 0.4) board = [...board, g.source()];
      }
      const extra: PoolStep[] = [];
      const born: PaySource[] = [];
      for (let k = 1 + Math.floor(r() * 3); k > 0; k--) {
        extra.push({ board: born.length === 0 ? board : [...board, ...born], pips: g.pips() });
        for (let b = Math.floor(r() * 3); b > 0; b--) born.push({ key: `c${born.length}`, mana: 1, colors: g.mask() });
      }
      const hb = r() < 0.15 ? board : [...board.filter(() => r() < 0.6), ...(r() < 0.2 ? [{ ...g.source(), key: "off" }] : [])];
      const x = r();
      const costs = Array.from({ length: 1 + Math.floor(r() * 2) }, () => Array.from({ length: 1 + Math.floor(r() * 3) }, (): PayPip => (r() < 0.5 ? "any" : g.mask())));
      const hold = x < 0.35 ? NONE : x < 0.7 ? { board: hb, mana: Math.floor(r() * 3) } : { board: hb, costs };
      const h = "costs" in hold ? Math.min(...hold.costs.map((c) => c.length)) : hold.mana;
      const room = committedHeadroom(ledger, board, hold.board) + born.length;
      const need = pipsOf(extra) + h;
      if (committedPayable([...ledger, ...extra], hold)) { yes++; expect(need, `turn ${t}`).toBeLessThanOrEqual(room); if (need === room) tight++; if (h > 0) held++; }
      else { no++; if (need > room) rejected++; }
    }
    expect(yes).toBeGreaterThan(3000);
    expect(no).toBeGreaterThan(3000);
    expect(held, "paid turns that keep a hold-up").toBeGreaterThan(1000);
    expect(tight, "the bound is met with equality: it is not slack by construction").toBeGreaterThan(100);
    expect(rejected, "and it does refuse turns").toBeGreaterThan(1000);
  }, 120_000);
});

describe("headroomSure: where it says so, the count is the answer to a generic cost with nothing kept back", () => {
  const src = (key: string, colors: number, more: Partial<PaySource> = {}): PaySource => ({ key, mana: 1, colors, ...more });
  const any = (n: number): PayPip[] => Array.from({ length: n }, (): PayPip => "any");
  const pays = (steps: readonly PoolStep[], board: readonly PaySource[], n: number): boolean => { releaseCommitted(); return committedPayable([...steps, { board, pips: any(n) }], { board: [], mana: 0 }); };
  const a = src("a", BIT.W), b = src("b", BIT.U), c = src("c", BIT.B);

  test("not where a source a bare step may have tapped is gone since, makes another count now, or can be tapped for fewer units than its most", () => {
    const board = [a, b, c];
    expect(headroomSure([{ board, pips: ["any"] }], board)).toBe(true);
    // Gone: the count still lists it, and no payment is made from it.
    const gone: PoolStep[] = [{ board, pips: [BIT.W] }, { board, pips: [BIT.U] }];
    expect(headroomSure(gone, [a, b])).toBe(false);
    expect([committedHeadroom(gone, [a, b]), pays(gone, [a, b], 1)]).toEqual([1, false]);
    // It made one unit when it was tapped and would make three now.
    const more = [{ ...a, mana: 3 }, b], grown: PoolStep[] = [{ board: [a, b], pips: [BIT.W] }];
    expect(headroomSure(grown, more)).toBe(false);
    expect([committedHeadroom(grown, more), pays(grown, more, 3)]).toEqual([3, false]);
    // {C} and one more, or one unit of white: tapped for the white it makes one.
    const two = src("t", BIT.C | BIT.W, { bonus: [{ colors: BIT.G, ifColourless: true }] }), uneven: PoolStep[] = [{ board: [two, b], pips: [BIT.W] }];
    expect(headroomSure(uneven, [two, b])).toBe(false);
    expect([committedHeadroom(uneven, [two, b]), pays(uneven, [two, b], 2)]).toEqual([2, false]);
    // On the board and tapped by nothing it makes its most.
    expect(headroomSure([], [two, b])).toBe(true);
    expect([committedHeadroom([], [two, b]), pays([], [two, b], 3)]).toEqual([3, true]);
  });
  test("not where a bare step stands before a stamped one, or a step is of another phase", () => {
    const board = [a, b, c], first: PoolStep = { board, pips: [BIT.W] };
    expect(headroomSure([first, stampStep([], board, [BIT.U], board, [])], board)).toBe(false);
    expect(headroomSure([{ board, pips: [BIT.W], phase: 1 }], board)).toBe(false);
  });
  test("8000 random turns that are paid: every generic cost up to the count is paid, and none above it", () => {
    const r = rng(0x5ec1), g = gen(r);
    let sure = 0, bare = 0, grew = 0, unsure = 0, slack = 0;
    for (let t = 0; t < 8000; t++) {
      let board = Array.from({ length: 2 + Math.floor(r() * 5) }, g.source);
      const ledger: PoolStep[] = [], stamps = r() < 0.5;
      let grown = false;
      for (let k = Math.floor(r() * 4); k > 0; k--) {
        const pips = g.pips(), st: PoolStep = stamps ? stampStep(ledger, board, pips, board, []) : { board, pips };
        releaseCommitted();
        if (!committedPayable([...ledger, { board, pips }], { board: [], mana: 0 })) continue;
        ledger.push(st);
        const next = r();
        if (next < 0.4) { board = [...board, g.source()]; grown = true; }
        else if (next < 0.46) board = board.slice(1);
        else if (next < 0.52) board = board.map((x, i) => (i === 0 ? { ...x, mana: x.mana + 1 } : x));
      }
      const room = committedHeadroom(ledger, board), most = pays(ledger, board, room);
      if (!headroomSure(ledger, board)) { unsure++; if (!most) slack++; continue; }
      sure++; if (!stamps && ledger.length > 0) { bare++; if (grown) grew++; }
      for (let n = 1; n <= room; n++) expect(pays(ledger, board, n), `turn ${t}, ${n} of ${room}`).toBe(true);
      expect(pays(ledger, board, room + 1), `turn ${t}`).toBe(false);
    }
    expect(sure).toBeGreaterThan(4000);
    expect(bare, "turns of bare steps").toBeGreaterThan(1000);
    expect(grew, "with a source that came after one of them").toBeGreaterThan(200);
    expect(unsure).toBeGreaterThan(200);
    expect(slack, "turns it leaves alone where the count says more than can be paid").toBeGreaterThan(50);
  }, 120_000);
});

describe("the order the pips of one payment are listed in (#2120: `nested`, legacy.ts, whose proof this is)", () => {
  /** One payment of the pips, from the units an earlier one left: the sources tapped and the units left, as text. `kept`: the answers held. */
  const left = (board: PaySource[], from: number[], pips: PayPip[], kept: PayPip[][]): string => { const t = stampStep([{ board, pips: ["any"], taps: { tapped: [], pool: from, hold: [], costs: [] } } as HeldStep], board, pips, board, kept).taps; return t === undefined ? "not paid" : `${[...t.tapped].sort().join(",")}|${[...t.pool].sort((a, b) => a - b).join(",")}`; };
  const turn = (r: () => number, nested: boolean): { board: PaySource[]; from: number[]; pips: PayPip[]; kept: PayPip[][] } => {
    const sets = nested ? [1, 2, 4, 3, 7, 31] : [1, 2, 4, 3, 5, 6, 7], one = (): number => sets[Math.floor(r() * sets.length)]!;
    return { board: Array.from({ length: 1 + Math.floor(r() * 5) }, (_, i) => ({ key: `s${i}`, mana: 1 + Math.floor(r() * 3), colors: one() })), from: Array.from({ length: Math.floor(r() * 3) }, one), kept: r() < 0.5 ? [] : [["any"], [2, "any"]].slice(Math.floor(r() * 2)) as PayPip[][], pips: Array.from({ length: 2 + Math.floor(r() * 4) }, () => (r() < 0.3 ? "any" : [1, 2, 4][Math.floor(r() * 3)]!)) };
  };
  const moved = (seed: number, nested: boolean): { paid: number; moved: number } => {
    const r = rng(seed), n = { paid: 0, moved: 0 };
    for (let g = 0; g < 20_000; g++) { const t = turn(r, nested), a = left(t.board, t.from, t.pips, t.kept), b = left(t.board, t.from, [...t.pips].sort(() => r() - 0.5), t.kept); if (a !== "not paid") n.paid++; if (a !== b) n.moved++; }
    return n;
  };
  test("changes nothing where the colours of any two sources hold one another or share none", () => { const n = moved(3, true); expect(n.paid).toBeGreaterThan(5_000); expect(n.moved).toBe(0); });
  test("and may where they do not", () => { expect(moved(4, false).moved).toBeGreaterThan(0); });
});

test("the units there are, each with what it can be (`committedUnits`): the pool, and what no step tapped on any board named, at its most units and with every colour", () => {
  const src = (key: string, mana: number, colors: number): PaySource => ({ key, mana, colors });
  const early = [src("a", 1, 1), src("b", 2, 2), src("gone", 1, 8)], now = [src("a", 1, 1), src("b", 3, 4), src("c", 1, 1)], hold = [src("c", 1, 2), src("later", 1, 16)];
  const paid: HeldStep = { board: early, pips: ["any"], taps: { tapped: ["a"], pool: [4], hold: [], costs: [] } }, bare: HeldStep = { board: early, pips: [1, "any"] };
  const { units, owed } = committedUnits([paid, bare], [now], hold);
  expect(units).toEqual([{ colors: 4, n: 1 }, { colors: 6, n: 3 }, { colors: 3, n: 1 }, { colors: 16, n: 1 }, { colors: 8, n: 1 }]);
  expect(owed).toEqual([1, "any"]);
});
