import { describe, expect, test } from "vitest";
import { BIT, rng } from "../pay-fuzz-gen.js";
import type { PaySource } from "../pay-ledger.js";
import type { PoolStep } from "../pay-pool.js";
import { commitStep, commitWays, committedPayable, committedPayableCounted, committedProbe, lastStepAfter, lastStepPayable, releaseCommitted, replayStamped, stampStep, type HeldStep, type HoldSpec } from "./commit.js";
import { refCommitStepCosts, refCommittedPayableCosts, refHoldAllows } from "./commit-hold-reference.js";
import { paysAndKeeps, pipsCheck, type PayPip } from "./pay.js";

/** H1 task 1: the cost-set hold-up is EXACT. `commitStep`, `lastStepPayable` and `committedPayable` with `costs` are held to a brute-force reference that tries every subset of the hold sources (`commit-hold-reference.ts`), on random small boards, pools, payments and one to three costs, with colour-bound pips ({U}{U}), hybrid pips, {C} and generic. */
const COLOURS = [BIT.W, BIT.U, BIT.B, BIT.R, BIT.G] as const;
const gen = (r: () => number) => {
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
  let id = 0;
  const source = (): PaySource => {
    const x = r(), key = `s${id++}`;
    if (x < 0.1) return { key, mana: 2, colors: BIT.C };
    if (x < 0.18) return { key, mana: 1, colors: pick(COLOURS), bonus: [{ colors: pick(COLOURS), ifColourless: r() < 0.3 }] };
    if (x < 0.28) return { key, mana: 1, colors: BIT.C };
    if (x < 0.36) return { key, mana: 1, colors: pick(COLOURS) | pick(COLOURS) };
    return { key, mana: 1, colors: pick(COLOURS) };
  };
  // A pip: generic, one colour, hybrid (two colours), or colourless-only {C}.
  const pip = (): PayPip => { const x = r(); return x < 0.35 ? "any" : x < 0.7 ? pick(COLOURS) : x < 0.85 ? pick(COLOURS) | pick(COLOURS) : BIT.C; };
  const pips = (max: number): PayPip[] => Array.from({ length: Math.floor(r() * (max + 1)) }, pip);
  const costs = (): PayPip[][] => Array.from({ length: 1 + Math.floor(r() * 3) }, () => { const c = pips(3); if (c.length === 0 && r() < 0.8) c.push(pip()); return c; });
  const mask = (): number => pick(COLOURS) | (r() < 0.2 ? pick(COLOURS) : 0);
  return { source, pips, costs, mask, pick };
};

/** A board of 1-7 sources (a duplicate pair now and then: the identical-source skip), a hold of some of them plus 0-2 sources off the board (floating mana). */
const scene = (r: () => number, g: ReturnType<typeof gen>) => {
  const board = Array.from({ length: 1 + Math.floor(r() * 7) }, g.source);
  if (r() < 0.3) board.push(...board.slice(0, 2).map((x, i) => ({ ...x, key: `dup${i}x${board.length}` })));
  const hold = [...board.filter(() => r() < 0.8), ...Array.from({ length: r() < 0.25 ? 1 + Math.floor(r() * 2) : 0 }, g.source)];
  return { board, hold };
};

describe("cost-set hold-up: exact against every subset of the hold sources", () => {
  test("commitStep (the exact taps, in the documented order), lastStepPayable and the rule's own verdict agree on 8000 random payments", () => {
    const r = rng(0x41f1), g = gen(r);
    let yes = 0, no = 0, plainKept = 0, searched = 0, refused = 0;
    for (let n = 0; n < 8000; n++) {
      const { board, hold } = scene(r, g);
      const pool = Array.from({ length: Math.floor(r() * 3) }, g.mask);
      const pips = g.pips(4), costs = g.costs();
      const want = refHoldAllows(pips, board, pool, hold, costs);
      const step = commitStep(pips, board, pool, hold, costs);
      expect(step !== null, `step verdict ${n}`).toBe(want);
      expect(lastStepPayable(pips, board, pool, hold, costs), `last ${n}`).toBe(want);
      expect(step, `taps ${n}`).toEqual(refCommitStepCosts(pips, board, pool, hold, costs));
      if (want) yes++; else no++;
      const plain = commitStep(pips, board, pool, hold, []);
      if (step !== null && plain !== null && JSON.stringify(step) === JSON.stringify(plain)) plainKept++; else if (step !== null) searched++;
      if (plain !== null && step === null) refused++;
    }
    expect(yes).toBeGreaterThan(2000);
    expect(no).toBeGreaterThan(2000);
    // Both branches are drawn: the plain choice kept, a reserve search that changed the taps, and a payment the hold refused although it can be paid.
    expect(plainKept).toBeGreaterThan(500);
    expect(searched).toBeGreaterThan(50);
    expect(refused).toBeGreaterThan(300);
  }, 120_000);

  test("SPEED (#1993): a hold that is the board's own array (what `committedPayable` hands on when no mana floats) gives the verdict and the taps of an equal hold in an array of its own, on 6000 payments, with and without an `also`", () => {
    const r = rng(0x5b0a), g = gen(r);
    let yes = 0, no = 0;
    for (let n = 0; n < 6000; n++) {
      const { board } = scene(r, g);
      const pool = Array.from({ length: Math.floor(r() * 3) }, g.mask);
      const pips = g.pips(4);
      const costs: (PayPip[] & { also?: PayPip[] })[] = g.costs();
      if (r() < 0.3) costs[0] = Object.assign(costs[0]!.slice(), { also: g.pips(2) });
      const want = refHoldAllows(pips, board, pool, board.slice(), costs);
      expect(lastStepPayable(pips, board, pool, board, costs), `last ${n}`).toBe(want);
      expect(lastStepPayable(pips, board, pool, board.slice(), costs), `last, a copy ${n}`).toBe(want);
      expect(commitStep(pips, board, pool, board, costs), `taps ${n}`).toEqual(refCommitStepCosts(pips, board, pool, board.slice(), costs));
      if (want) yes++; else no++;
    }
    expect(yes).toBeGreaterThan(1000);
    expect(no).toBeGreaterThan(1000);
  }, 120_000);

  test("a cost with an `also` (H2: a saved cost the same sources must pay too, asked apart): the taps, the last step and whole turns agree with the reference on 6000 payments, and it is neither the first cost alone nor the sum", () => {
    const r = rng(0x41f7), g = gen(r);
    let yes = 0, no = 0, stricter = 0, looser = 0;
    for (let n = 0; n < 6000; n++) {
      releaseCommitted();
      const { board, hold } = scene(r, g);
      const pool = Array.from({ length: Math.floor(r() * 3) }, g.mask), pips = g.pips(3);
      const bare = g.costs(), also = g.pips(3);
      const costs = bare.map((c) => Object.assign(c.slice(), { also }));
      const want = refHoldAllows(pips, board, pool, hold, costs);
      expect(commitStep(pips, board, pool, hold, costs), `taps ${n}`).toEqual(refCommitStepCosts(pips, board, pool, hold, costs));
      expect(lastStepPayable(pips, board, pool, hold, costs), `last ${n}`).toBe(want);
      if (want) yes++; else no++;
      if (!want && refHoldAllows(pips, board, pool, hold, bare)) stricter++;
      if (want && !refHoldAllows(pips, board, pool, hold, bare.map((c) => [...c, ...also]))) looser++;
      // The turn cache keys on `also`: the same steps and first costs, asked with it and without.
      const steps: PoolStep[] = [{ board, pips: g.pips(2) }, { board, pips: g.pips(2) }];
      for (const cs of [bare, costs, bare]) expect(committedPayable(steps, { board: hold, costs: cs }), `turn ${n}`).toBe(refCommittedPayableCosts(steps, { board: hold, costs: cs }));
      expect(committedPayable(steps.slice(0, 0), { board: hold, costs }), `no step ${n}`).toBe(refCommittedPayableCosts([], { board: hold, costs }));
    }
    expect(yes).toBeGreaterThan(1000);
    expect(no).toBeGreaterThan(1000);
    expect(stricter).toBeGreaterThan(200);
    expect(looser).toBeGreaterThan(50);
  }, 120_000);

  test("an empty cost set is the numeric path with 0", () => {
    const r = rng(0x41f2), g = gen(r);
    for (let n = 0; n < 1500; n++) {
      const { board, hold } = scene(r, g);
      const pool = Array.from({ length: Math.floor(r() * 3) }, g.mask), pips = g.pips(4);
      expect(commitStep(pips, board, pool, hold, [])).toEqual(commitStep(pips, board, pool, hold, 0));
      expect(lastStepPayable(pips, board, pool, hold, [])).toBe(lastStepPayable(pips, board, pool, hold, 0));
    }
  });

  test("committedPayable: the same verdict as the stepped reference on 3000 turns asked as growing runs of checks, the costs changing between checks on the same hold board (the turn cache keys on the costs)", () => {
    const r = rng(0x41f3), g = gen(r);
    let yes = 0, no = 0, calls = 0, swapped = 0;
    for (let t = 0; t < 3000; t++) {
      releaseCommitted();
      const { board: base, hold: holdBoard } = scene(r, g);
      const first = g.costs();
      // Cost sets that share a first cost, or all but one pip of it, and differ after: a key that looks at less than the whole list is caught.
      const costSets = [first, [first[0]!, ...g.costs()], [first[0]!.slice(0, -1), ...first.slice(1)], g.costs(), []];
      const done: PoolStep[] = [];
      let board = base;
      const checks = 2 + Math.floor(r() * 5);
      let lastCosts = -1;
      for (let c = 0; c < checks; c++) {
        const fresh: PoolStep = { board, pips: g.pips(3), ...(r() < 0.2 ? { phase: 1 } : {}) };
        for (let q = 0; q < 2; q++) {
          // The same hold board, different costs, with the same steps asked again: a frame kept from another cost set would be reused wrongly.
          const ci = Math.floor(r() * costSets.length);
          if (lastCosts !== -1 && ci !== lastCosts) swapped++;
          lastCosts = ci;
          const costs = r() < 0.3 ? costSets[ci]!.map((x) => x.slice()) : costSets[ci]!;
          const steps = r() < 0.2 ? done.slice(0, Math.floor(r() * (done.length + 1))) : [...done, fresh];
          const a = committedPayable(steps, { board: holdBoard, costs }), b = refCommittedPayableCosts(steps, { board: holdBoard, costs });
          calls++;
          expect(a, `turn ${t} check ${c}.${q}`).toBe(b);
          if (b) yes++; else no++;
        }
        if (r() < 0.6) done.push(fresh);
        if (r() < 0.3) board = [...board, g.source()];
      }
    }
    expect(yes).toBeGreaterThan(1500);
    expect(no).toBeGreaterThan(1500);
    expect(calls).toBeGreaterThan(10000);
    expect(swapped).toBeGreaterThan(3000);
  }, 120_000);

  test("a cost set of one generic cost n is the numeric hold n when the hold sources make one unit each", () => {
    const r = rng(0x41f4), g = gen(r);
    for (let n = 0; n < 2000; n++) {
      const { board, hold } = scene(r, g);
      const one = hold.map((x, i) => ({ ...x, mana: 1, colors: x.colors === BIT.C ? BIT.C : x.colors, key: x.key, ...(i >= 0 ? { bonus: undefined } : {}) }));
      const board1 = board.map((x) => one.find((y) => y.key === x.key) ?? { ...x, mana: 1, bonus: undefined });
      const pool = Array.from({ length: Math.floor(r() * 3) }, g.mask), pips = g.pips(3);
      const m = 1 + Math.floor(r() * 3);
      const num = lastStepPayable(pips, board1, pool, one, m);
      const set = lastStepPayable(pips, board1, pool, one, [Array<PayPip>(m).fill("any")]);
      expect(set, `case ${n}`).toBe(num);
    }
  });
  test("a cache warmed with one cost set is not reused for another that shares its first cost: 20000 pairs, two steps, the same hold board", () => {
    const r = rng(0x41f5), g = gen(r);
    let differ = 0;
    for (let n = 0; n < 20000; n++) {
      releaseCommitted();
      const board = Array.from({ length: 2 + Math.floor(r() * 4) }, g.source);
      const a = g.costs(), b = [a[0]!, ...g.costs()];
      const steps: PoolStep[] = [{ board, pips: g.pips(2) }, { board, pips: g.pips(2) }];
      const hold = { board };
      committedPayable(steps, { ...hold, costs: a });
      const got = committedPayable(steps, { ...hold, costs: b }), want = refCommittedPayableCosts(steps, { ...hold, costs: b });
      expect(got, `pair ${n}`).toBe(want);
      if (want !== refCommittedPayableCosts(steps, { ...hold, costs: a })) differ++;
    }
    expect(differ, "pairs on which the two cost sets give different verdicts").toBeGreaterThan(300);
  }, 120_000);
  test("committedProbe gives committedPayable's verdict and leaves the turn's cached frames alone: 3000 turns", () => {
    const r = rng(0x41f6), g = gen(r);
    let yes = 0, no = 0;
    for (let t = 0; t < 3000; t++) {
      releaseCommitted();
      const { board, hold } = scene(r, g);
      const steps: PoolStep[] = [{ board, pips: g.pips(2) }, { board, pips: g.pips(2) }, { board, pips: g.pips(2) }];
      const own = { board: hold, costs: g.costs() }, side = { board: hold, costs: g.costs() };
      committedPayable(steps, own);
      expect(committedProbe(steps, side), `probe ${t}`).toBe(refCommittedPayableCosts(steps, side));
      expect(committedPayable(steps, own), `own after probe ${t}`).toBe(refCommittedPayableCosts(steps, own));
      if (refCommittedPayableCosts(steps, side)) yes++; else no++;
    }
    expect(yes).toBeGreaterThan(500);
    expect(no).toBeGreaterThan(500);
  });

  test("a set of spells paid as ONE joint step is monotone: payable(S) implies payable(S minus any spell), against the brute-force reference", () => {
    const r = rng(0x41f5), g = gen(r);
    let jointYes = 0, jointNo = 0, checked = 0;
    for (let t = 0; t < 4000; t++) {
      const { board, hold } = scene(r, g);
      const earlier: PoolStep[] = Array.from({ length: Math.floor(r() * 3) }, () => ({ board, pips: g.pips(2) }));
      const set = Array.from({ length: 2 + Math.floor(r() * 3) }, () => g.pips(3).filter(() => true)).filter((p) => p.length > 0);
      if (set.length < 2) continue;
      const hd = { board: hold, costs: g.costs() };
      const joint = (xs: readonly PayPip[][]): boolean => refCommittedPayableCosts([...earlier, { board, pips: xs.flat() }], hd);
      if (joint(set)) {
        jointYes++;
        for (let k = 0; k < set.length; k++) { checked++; expect(joint(set.filter((_, j) => j !== k)), `joint ${t} minus ${k}`).toBe(true); }
      } else jointNo++;
    }
    expect(jointYes).toBeGreaterThan(200);
    expect(jointNo).toBeGreaterThan(500);
    expect(checked).toBeGreaterThan(600);
  }, 180_000);

  test("the per-step replay depends on the order the same spells are replayed in (5 red lands, 3 colourless rocks, a reserve of {R}{R}{1}: {3} then {1}{R} is refused, {1}{R} then {3} is paid), which the joint step does not", () => {
    const board: PaySource[] = [...Array.from({ length: 5 }, (_, i) => ({ key: `l${i}`, mana: 1, colors: BIT.R })), ...Array.from({ length: 3 }, (_, i) => ({ key: `r${i}`, mana: 1, colors: BIT.C }))];
    const hd = { board, costs: [[BIT.R, BIT.R, "any" as PayPip]] };
    const tome: PayPip[] = ["any", "any", "any"], welder: PayPip[] = ["any", BIT.R];
    const per = (xs: PayPip[][]): boolean => refCommittedPayableCosts(xs.map((pips) => ({ board, pips })), hd);
    expect(per([tome, welder])).toBe(false);
    expect(per([welder, tome])).toBe(true);
    expect(refCommittedPayableCosts([{ board, pips: [...tome, ...welder] }], hd)).toBe(true);
    expect(refCommittedPayableCosts([{ board, pips: [...welder, ...tome] }], hd)).toBe(true);
  });

  test("NUMERIC holds 0-3, the per-step path the numeric engine uses: payable(S) implies payable(S minus any spell), one step per spell: no counterexample in 452 random and 1151 red-lands-and-rocks payable sets (the non-monotone case is the cost-set hold's)", () => {
    const r = rng(0x41f6), g = gen(r);
    let payable = 0, checked = 0, broken = 0, jointBroken = 0;
    for (let t = 0; t < 6000; t++) {
      const { board, hold } = scene(r, g);
      const earlier: PoolStep[] = Array.from({ length: Math.floor(r() * 3) }, () => ({ board, pips: g.pips(2) }));
      const set = Array.from({ length: 2 + Math.floor(r() * 3) }, () => g.pips(3)).filter((p) => p.length > 0);
      if (set.length < 2) continue;
      const mana = Math.floor(r() * 4);
      const perStep = (xs: readonly PayPip[][]): boolean => committedPayable([...earlier, ...xs.map((pips) => ({ board, pips }))], { board: hold, mana });
      const joint = (xs: readonly PayPip[][]): boolean => committedPayable([...earlier, { board, pips: xs.flat() }], { board: hold, mana });
      if (perStep(set)) {
        payable++;
        for (let k = 0; k < set.length; k++) { checked++; if (!perStep(set.filter((_, j) => j !== k))) { broken++; break; } }
      }
      if (joint(set)) for (let k = 0; k < set.length; k++) if (!joint(set.filter((_, j) => j !== k))) { jointBroken++; break; }
    }
    // THE TARGETED GENERATOR: red lands and colourless rocks (the board the crash was found on), generic and red pips, holds 0-3.
    let tPayable = 0, tBroken = 0;
    const first: string[] = [];
    for (let t = 0; t < 6000; t++) {
      const lands = 2 + Math.floor(r() * 6), rocks = Math.floor(r() * 4);
      const board: PaySource[] = [...Array.from({ length: lands }, (_, i) => ({ key: `l${i}`, mana: 1, colors: BIT.R })), ...Array.from({ length: rocks }, (_, i) => ({ key: `r${i}`, mana: 1, colors: BIT.C }))];
      const earlier: PoolStep[] = Array.from({ length: Math.floor(r() * 3) }, () => ({ board, pips: Array.from({ length: 1 + Math.floor(r() * 3) }, () => "any" as PayPip) }));
      const set = Array.from({ length: 2 + Math.floor(r() * 3) }, () => Array.from({ length: 1 + Math.floor(r() * 3) }, () => (r() < 0.6 ? "any" : BIT.R) as PayPip));
      const mana = Math.floor(r() * 4);
      const perStep = (xs: readonly PayPip[][]): boolean => committedPayable([...earlier, ...xs.map((pips) => ({ board, pips }))], { board, mana });
      if (!perStep(set)) continue;
      tPayable++;
      for (let k = 0; k < set.length; k++) if (!perStep(set.filter((_, j) => j !== k))) { tBroken++; if (first.length < 3) first.push(JSON.stringify({ lands, rocks, mana, earlier: earlier.map((e) => e.pips), set, minus: k })); break; }
    }
    expect(tPayable).toBeGreaterThan(800);
    expect({ tBroken, first }).toEqual({ tBroken: 0, first: [] });
    expect(payable).toBeGreaterThan(300);
    expect(broken).toBe(0);
    // The numeric joint step is monotone too (a single step is exact).
    expect(jointBroken).toBe(0);
    void checked;
  }, 180_000);

  test("a stamped step keeps its taps: the turn judged under ANOTHER reserve or a grown hold board is the stored taps, then the new payment on what they leave (reference), and replayStamped reproduces every stamp under its own R_i", () => {
    const r = rng(0x41f7), g = gen(r);
    let yes = 0, no = 0, moved = 0;
    for (let t = 0; t < 3000; t++) {
      releaseCommitted();
      const { board, hold } = scene(r, g);
      const steps: HeldStep[] = [];
      for (let n = 1 + Math.floor(r() * 3); n > 0; n--) {
        const grown = r() < 0.3 ? [...hold, g.source()] : hold;
        const st = stampStep(steps, board, g.pips(2), grown, r() < 0.5 ? [] : g.costs());
        if (st.taps !== undefined) steps.push(st);
      }
      expect(replayStamped(steps), `stamps ${t}`).toBe(-1);
      // A different reserve (and a hold board that has grown) judges the next payment on what the stored taps leave.
      const now = [...hold, ...(r() < 0.3 ? [g.source()] : [])], costs = g.costs(), pips = g.pips(3);
      const tapped = new Set(steps.flatMap((st) => [...st.taps!.tapped]));
      const pool = steps.length > 0 ? [...steps[steps.length - 1]!.taps!.pool] : [];
      const rest = (xs: PaySource[]): PaySource[] => xs.filter((x) => !tapped.has(x.key));
      const want = pips.length === 0 ? true : refHoldAllows(pips, rest(board), pool, rest(now), costs);
      const turn: HeldStep[] = [...steps, { board, pips }];
      const got = pips.length === 0 ? true : committedPayable(turn, { board: now, costs });
      // The last-step check is the exact one-step rule; with no pips the turn is judged on the hold alone.
      if (pips.length > 0) expect(got, `next ${t}`).toBe(want);
      if (want) yes++; else no++;
      // A re-plan under the new reserve would sometimes move a tap (what the stamps forbid).
      const replanned = steps.map((st) => ({ board: st.board, pips: st.pips }));
      if (replanned.length > 0 && !committedPayable([...replanned, { board, pips }], { board: now, costs }) && want) moved++;
    }
    expect(yes).toBeGreaterThan(300);
    expect(no).toBeGreaterThan(300);
    void moved;
  }, 180_000);
});

/** #2027: the two questions the scaling search asks apart are the whole check's. The turns here are a scaling deck's: a source makes MORE units on a later board and on the hold board than on an earlier one (a permanent of the set raised its count), which is where the pool's counting checks give no answer and where stamping a last step is not asking it. */
describe("#2027: the last step asked apart, and the pre-check asked only where it is counted", () => {
  /** The same sources with some of the many-unit ones making one or two more (a new array, new objects: a board after a permanent). */
  const raised = (r: () => number, xs: readonly PaySource[]): PaySource[] => xs.map((x) => (x.bonus === undefined && r() < 0.4 ? { ...x, mana: x.mana + 1 + Math.floor(r() * 2) } : x));
  test("lastStepAfter is committedPayable's verdict on the stamped steps and one more, 6000 turns under cost-set and empty reserves; stamping that last step gives the same verdict, and all three are the brute-force reference's", () => {
    const r = rng(0x2027a), g = gen(r);
    let yes = 0, no = 0;
    for (let t = 0; t < 6000; t++) {
      releaseCommitted();
      const { board, hold } = scene(r, g);
      const steps: HeldStep[] = [];
      let cur = board;
      for (let n = Math.floor(r() * 4); n > 0; n--) {
        if (r() < 0.4) cur = raised(r, cur);
        const st = stampStep(steps, cur, g.pips(2), r() < 0.5 ? raised(r, hold) : hold, r() < 0.5 ? [] : g.costs());
        if (st.taps !== undefined) steps.push(st);
      }
      if (r() < 0.4) cur = raised(r, cur);
      const now = r() < 0.6 ? raised(r, hold) : hold, costs = r() < 0.2 ? [] : g.costs();
      const pips = g.pips(3);
      if (pips.length === 0) continue;
      const want = committedPayable([...steps, { board: cur, pips }], { board: now, costs });
      expect(lastStepAfter(steps, cur, pips, now, costs), `turn ${t}`).toBe(want);
      expect(stampStep(steps, cur, pips, now, costs).taps !== undefined, `stamp ${t}`).toBe(want);
      const tapped = new Set(steps.flatMap((x) => x.taps!.tapped)), pool = steps.at(-1)?.taps!.pool ?? [], free = (xs: readonly PaySource[]): PaySource[] => xs.filter((x) => !tapped.has(x.key));
      expect(refHoldAllows(pips, free(cur), pool, free(now), costs), `reference ${t}`).toBe(want);
      if (want) yes++; else no++;
    }
    expect(yes).toBeGreaterThan(500);
    expect(no).toBeGreaterThan(500);
  }, 180_000);
  test("A SOURCE THAT MAKES MORE ON THE HOLD BOARD (a spell still to enter raises its count) is kept for the answer, and what the payment loses is what it makes now: {1} from a Swamp with {U} kept on a source of 2 now and 3 then", () => {
    const swamp: PaySource = { key: "l1", mana: 1, colors: BIT.B }, at = (mana: number): PaySource[] => [swamp, { key: "d0", mana, colors: BIT.U | BIT.B }];
    for (const [now, then] of [[2, 3], [1, 2], [1, 4], [2, 2]] as const) {
      expect(lastStepPayable(["any"], at(now), [], at(then), [[BIT.U]]), `${now} ${then}`).toBe(true);
      expect(commitStep(["any"], at(now), [], at(then), [[BIT.U]]), `${now} ${then}`).toEqual({ tapped: ["l1"], pool: [] });
    }
    // Two sources keep the answer {W}{1}{1}{1}: a Plains, and one of 1 now and 3 then. The Swamp pays.
    const two = (mana: number): PaySource[] => [{ key: "l0", mana: 1, colors: BIT.W }, swamp, { key: "d0", mana, colors: BIT.G }];
    expect(lastStepPayable(["any"], two(1), [], two(3), [[BIT.W, "any", "any", "any"]])).toBe(true);
    // What the source would make then pays nothing now.
    expect(lastStepPayable(["any", "any"], at(2), [], at(3), [[BIT.U]])).toBe(false);
  });
  test("commitStep, its taps and lastStepPayable are the brute-force reference's where the hold board makes more, or less, than the step's: 8000 payments, with and without an `also`", () => {
    const r = rng(0x2027c), g = gen(r);
    let yes = 0, no = 0, grown = 0;
    for (let n = 0; n < 8000; n++) {
      const { board: b0, hold: h0 } = scene(r, g), less = r() < 0.2, board = less ? raised(r, b0) : b0, hold = less ? h0 : raised(r, h0);
      const pool = Array.from({ length: Math.floor(r() * 3) }, g.mask), pips = g.pips(4);
      const costs: (PayPip[] & { also?: PayPip[] })[] = g.costs();
      if (r() < 0.3) costs[0] = Object.assign(costs[0]!.slice(), { also: g.pips(2) });
      const want = refHoldAllows(pips, board, pool, hold, costs);
      expect(lastStepPayable(pips, board, pool, hold, costs), `last ${n}`).toBe(want);
      expect(commitStep(pips, board, pool, hold, costs), `taps ${n}`).toEqual(refCommitStepCosts(pips, board, pool, hold, costs));
      if (want) yes++; else no++;
      if (want && !less && !refHoldAllows(pips, board, pool, h0, costs)) grown++;
    }
    expect(yes).toBeGreaterThan(2000);
    expect(no).toBeGreaterThan(2000);
    expect(grown, "payments only the raised hold board keeps the reserve of").toBeGreaterThan(40);
  }, 120_000);
  test("whole turns too: committedPayable, its counted form and the probe are the reference's on 4000 turns of steps whose boards and hold board make more as the turn goes on", () => {
    const r = rng(0x2027d), g = gen(r);
    let yes = 0, no = 0;
    for (let t = 0; t < 4000; t++) {
      releaseCommitted();
      const { board, hold } = scene(r, g), steps: PoolStep[] = [];
      let cur = board;
      for (let n = 1 + Math.floor(r() * 3); n > 0; n--) { steps.push({ board: cur, pips: g.pips(2) }); if (r() < 0.5) cur = raised(r, cur); }
      const spec = { board: r() < 0.7 ? raised(r, hold) : hold, costs: g.costs() }, want = refCommittedPayableCosts(steps, spec);
      expect(committedProbe(steps, spec), `probe ${t}`).toBe(want);
      expect(committedPayable(steps, spec), `turn ${t}`).toBe(want);
      expect(committedPayableCounted(steps, spec), `counted ${t}`).toBe(want);
      if (want) yes++; else no++;
    }
    expect(yes).toBeGreaterThan(1000);
    expect(no).toBeGreaterThan(1000);
  }, 120_000);
  test("OUT OF CONTRACT, a bare step with pips BEFORE a stamped one (a held-arm step whose stamp found no taps is pushed bare): committedPayableCounted is still committedPayable. One Forest-like source, a bare {R/G} step, then a step stamped as if nothing came before", () => {
    const G = BIT.G, board: PaySource[] = [{ key: "only", mana: 1, colors: G }];
    const stamped = stampStep([], board, ["any"], board, []);
    expect(stamped.taps).toBeDefined();
    const steps: PoolStep[] = [{ board, pips: [BIT.R | G] }, stamped];
    const spec: HoldSpec = { board, mana: 0 };
    releaseCommitted();
    const want = committedPayable(steps, spec);
    // The pool refuses two pips from one unit; that "no" is the verdict of record.
    expect(want).toBe(false);
    releaseCommitted();
    expect(committedPayableCounted(steps, spec)).toBe(want);
  });
  test("committedPayableCounted is committedPayable on 20000 turns of stamped and bare steps in ANY order (each stamp decided on the stamped steps before it alone), numeric and cost-set holds, sources that grow between the boards", () => {
    const r = rng(0x2027d), g = gen(r);
    let yes = 0, no = 0, out = 0;
    for (let t = 0; t < 20000; t++) {
      const { board, hold } = scene(r, g);
      const steps: PoolStep[] = [];
      let cur = board, bare = false, broke = false;
      for (let n = 1 + Math.floor(r() * 4); n > 0; n--) {
        if (r() < 0.4) cur = raised(r, cur);
        const pips = g.pips(3);
        if (r() < 0.5) { const st = stampStep(steps.filter((x) => (x as HeldStep).taps !== undefined), cur, pips, hold, r() < 0.5 ? [] : g.costs()); if (st.taps !== undefined) { steps.push(st); if (bare) broke = true; continue; } }
        if (pips.length > 0) bare = true;
        steps.push({ board: cur, pips });
      }
      if (broke) out++;
      const hb = r() < 0.6 ? raised(r, hold) : hold;
      const spec: HoldSpec = r() < 0.5 ? { board: hb, mana: Math.floor(r() * 3) } : { board: hb, costs: g.costs() };
      releaseCommitted();
      const want = committedPayable(steps, spec);
      releaseCommitted();
      expect(committedPayableCounted(steps, spec), `turn ${t}`).toBe(want);
      if (want) yes++; else no++;
    }
    expect(out).toBeGreaterThan(2000);
    expect(yes).toBeGreaterThan(2000);
    expect(no).toBeGreaterThan(2000);
  }, 180_000);
  test("committedPayableCounted is committedPayable on 8000 turns of stamped steps and bare steps after them, a last step in a later phase, numeric and cost-set holds, sources that grow between the boards", () => {
    const r = rng(0x2027b), g = gen(r);
    let yes = 0, no = 0;
    for (let t = 0; t < 8000; t++) {
      const { board, hold } = scene(r, g);
      const steps: PoolStep[] = [];
      let cur = board, bare = false;
      for (let n = 1 + Math.floor(r() * 4); n > 0; n--) {
        if (r() < 0.4) cur = raised(r, cur);
        const pips = g.pips(3);
        // A turn as the engine asks it: the committed steps first, each stamped on the stamped steps before it (`stampStep`'s contract), then the steps under question.
        if (!bare && r() < 0.6) { const st = stampStep(steps, cur, pips, hold, r() < 0.5 ? [] : g.costs()); if (st.taps !== undefined) { steps.push(st); continue; } }
        bare = true;
        steps.push({ board: cur, pips, ...(n === 1 && r() < 0.2 ? { phase: 1 } : {}) });
      }
      const hb = r() < 0.6 ? raised(r, hold) : hold;
      const spec: HoldSpec = r() < 0.5 ? { board: hb, mana: Math.floor(r() * 3) } : { board: hb, costs: g.costs() };
      releaseCommitted();
      const want = committedPayable(steps, spec);
      releaseCommitted();
      expect(committedPayableCounted(steps, spec), `turn ${t}`).toBe(want);
      if (want) yes++; else no++;
    }
    expect(yes).toBeGreaterThan(800);
    expect(no).toBeGreaterThan(800);
  }, 180_000);
});

/** SPEED (#1993): a payment and its reserve counted as one cost (`paysAndKeeps`, pay.ts) before any set is searched: `pipsCheck` asks the search too and throws where the two differ. */
describe("#1993: a payment and its reserve, counted together", () => {
  test("the count's yes and no are the search's, 20000 boards of one-unit and of many-unit sources, with and without a pool and an `also`", () => {
    const r = rng(0x1993), pick = (n: number): number => Math.floor(r() * n);
    const cost = (m: number): PayPip[] => Array.from({ length: 1 + pick(m) }, () => (pick(2) ? "any" : 1 << pick(6)));
    const said = { yes: 0, no: 0, open: 0 };
    const was = pipsCheck.on;
    pipsCheck.on = true;
    try {
      for (let t = 0; t < 20_000; t++) {
        const ones = pick(2) === 0;
        const board: PaySource[] = Array.from({ length: 1 + pick(8) }, (_, i) => ({ key: `s${i}`, mana: ones ? 1 : 1 + pick(3), colors: pick(2) ? 1 << pick(6) : pick(64), ...(!ones && pick(10) === 0 ? { bonus: [{ colors: 1 + pick(63), ifColourless: pick(2) === 0 }] } : {}) }) as PaySource);
        const pool = pick(3) ? [] : [pick(64)], pips = cost(4);
        const costs = Array.from({ length: 1 + pick(2) }, () => (pick(8) ? cost(3) : Object.assign(cost(2), { also: cost(2) })));
        const both = paysAndKeeps(pips, board, pool, costs);
        lastStepPayable(pips, board, pool, board, costs); // throws where the count and the search differ
        if (both === undefined) said.open++; else if (both) said.yes++; else said.no++;
      }
    } finally { pipsCheck.on = was; }
    for (const n of Object.values(said)) expect(n).toBeGreaterThan(1000);
  });
});

/** SPEED (#1993): the pre-check is left out where the kept frames hold the state after every bare step (`resumesAtLast`) and where every step keeps its taps (`lastOnly`). The verdict of record is asked with nothing kept, where bare steps still go through the pre-check; `pipsCheck` asks the pre-check beside the short way and throws on a difference. */
describe("#1993: no pre-check where the earlier steps are settled", () => {
  for (const checked of [false, true]) test(`a turn that grows step by step, asked with its frames kept and with none, 6000 turns, ${checked ? "with" : "without"} the check`, () => {
    const r = rng(0x19931), g = gen(r), was = pipsCheck.on;
    let yes = 0, no = 0, kept = 0;
    pipsCheck.on = checked;
    try {
      for (let t = 0; t < 6000; t++) {
        const { board, hold } = scene(r, g);
        const steps: PoolStep[] = [], asked: { steps: PoolStep[]; spec: HoldSpec; got: boolean }[] = [];
        const mana = r() < 0.6 ? 0 : 1 + Math.floor(r() * 2), stamped = r() < 0.2;
        releaseCommitted();
        for (let n = 1 + Math.floor(r() * 5); n > 0; n--) {
          // Now and then the last payment is taken back and another made, so the kept frames are of another turn.
          if (r() < 0.25) { const pips = g.pips(3); if (steps.pop() !== undefined && !stamped && pips.length > 0) steps.push({ board, pips }); }
          for (let q = 1 + Math.floor(r() * 3); q > 0; q--) {
            const pips = g.pips(3), hb = r() < 0.5 ? hold : hold.slice(1), all = [...steps, { board, pips }];
            const spec: HoldSpec = stamped ? { board: hb, costs: g.costs() } : { board: hb, mana };
            asked.push({ steps: all, spec, got: committedPayableCounted(all, spec) });
            if (steps.length > 1 && !stamped) kept++;
            if (stamped) asked.push({ steps: steps.slice(), spec, got: committedPayable(steps, spec) });
            if (asked[asked.length - 1]!.got && pips.length > 0 && r() < 0.6) { const st = stamped ? stampStep(steps as HeldStep[], board, pips, hb, []) : { board, pips }; if (!stamped || (st as HeldStep).taps !== undefined) steps.push(st); }
          }
        }
        for (const a of asked) {
          releaseCommitted();
          expect(a.got, `turn ${t}`).toBe(committedPayable(a.steps, a.spec));
          if (a.got) yes++; else no++;
        }
      }
    } finally { pipsCheck.on = was; }
    expect(yes).toBeGreaterThan(2000);
    expect(no).toBeGreaterThan(2000);
    expect(kept).toBeGreaterThan(2000);
  }, 180_000);
  for (const checked of [false, true]) test(`bare steps and stamped ones in any order, asked with the frames kept and with none, 12000 turns, ${checked ? "with" : "without"} the check`, () => {
    // OUT OF CONTRACT, as above: a stamp decided on the stamped steps before it alone may tap what a bare step before it needs, and then the pool refuses turns the search from the kept frames accepts. That refusal is the verdict of record.
    const r = rng(0x19932), g = gen(r), was = pipsCheck.on;
    let yes = 0, no = 0, mixed = 0, refused = 0;
    pipsCheck.on = checked;
    try {
      for (let t = 0; t < 12_000; t++) {
        const { board, hold } = scene(r, g);
        const steps: PoolStep[] = [], asked: { steps: PoolStep[]; spec: HoldSpec; got: boolean; mix: boolean }[] = [], mana = r() < 0.7 ? 0 : 1;
        releaseCommitted();
        for (let n = 2 + Math.floor(r() * 4); n > 0; n--) {
          for (let q = 1 + Math.floor(r() * 3); q > 0; q--) {
            const all = [...steps, { board, pips: g.pips(3) }], spec: HoldSpec = { board: hold, mana };
            let bare = false, mix = false;
            for (const st of steps) if (st.pips.length > 0) { if ((st as HeldStep).taps === undefined) bare = true; else if (bare) mix = true; }
            asked.push({ steps: all, spec, got: (r() < 0.5 ? committedPayable : committedPayableCounted)(all, spec), mix });
          }
          const pips = g.pips(2);
          const st = r() < 0.5 ? stampStep(steps.filter((x) => (x as HeldStep).taps !== undefined), board, pips, hold, []) : { board, pips };
          steps.push(st);
        }
        for (const a of asked) {
          releaseCommitted();
          const want = committedPayable(a.steps, a.spec);
          expect(a.got, `turn ${t}`).toBe(want);
          if (want) yes++; else no++;
          if (a.mix) { mixed++; if (!want) refused++; }
        }
      }
    } finally { pipsCheck.on = was; }
    expect(yes).toBeGreaterThan(5000);
    expect(no).toBeGreaterThan(5000);
    expect(mixed).toBeGreaterThan(5000);
    expect(refused).toBeGreaterThan(2000);
  }, 180_000);
});

describe("the results a payment may have under a hold that is not known (`commitWays`)", () => {
  test("6,000 random payments: whatever the hold board between the least and the most, `commitStep`'s result is one of them", () => {
    const r = rng(0x77a1), g = gen(r), seen = { plain: 0, other: 0, one: 0, many: 0, unpaid: 0 };
    for (let n = 0; n < 6_000; n++) {
      const board = Array.from({ length: 3 + Math.floor(r() * 5) }, g.source);
      if (r() < 0.4) board.push(...board.slice(0, 2).map((x, i) => ({ ...x, key: `dup${i}x${board.length}` })));
      const pool = Array.from({ length: Math.floor(r() * 3) }, g.mask), pips = g.pips(3), colour = (): PayPip => { const c = g.pick(board).colors; return r() < 0.8 ? c & -c : "any"; };
      // (Costs of the colours the board has, or most of them hold whatever is tapped or never do.)
      const costs = r() < 0.05 ? [] : r() < 0.3 ? g.costs() : [Array.from({ length: 1 + Math.floor(r() * 2) }, colour)];
      // A source that counts permanents makes more on a board with more of them, and some sources are not out yet.
      const grow = board.map(() => (r() < 0.3 ? 1 + Math.floor(r() * 3) : 0)), off = Array.from({ length: r() < 0.3 ? 1 + Math.floor(r() * 2) : 0 }, g.source), kept = board.map(() => r() < 0.9);
      const holdAt = (share: number, there: number): PaySource[] => [...board.map((x, k) => ({ ...x, mana: x.mana + Math.round(grow[k]! * share) })).filter((_, k) => kept[k]), ...off.slice(0, there)];
      const between = holdAt(r(), Math.floor(r() * (off.length + 1)));
      const ways = commitWays(pips, board, pool, holdAt(0, 0), holdAt(1, off.length), costs, () => {}), is = commitStep(pips, board, pool, between, costs);
      if (is === null) { seen.unpaid++; continue; }
      expect(ways, `payment ${n}`).toContainEqual(is);
      const plain = commitStep(pips, board, pool, between, []);
      if (JSON.stringify(plain) === JSON.stringify(is)) seen.plain++; else seen.other++;
      if (ways.length === 1) seen.one++; else seen.many++;
    }
    for (const k of Object.values(seen)) expect(k, JSON.stringify(seen)).toBeGreaterThan(60);
  });
});

/** A turn of more pips than the fast answers of the pool hold is not asked of the pool's own search (`poolRefuses`): the committed answer stands, and it is the one of every step replayed. */
test("a turn of forty pips and sources that make more on each board: the committed answer, whatever the pool would take to say", () => {
  const board = (k: number): PaySource[] => Array.from({ length: 9 }, (_, i) => ({ key: `s${i}`, mana: 2 + ((i * 3 + k) % 4) + k, colors: i % 2 === 0 ? BIT.G : BIT.G | BIT.W }));
  for (const last of [0, 4, 30]) {
    const steps: HeldStep[] = [];
    for (let k = 0; k < 7; k++) steps.push(stampStep(steps, board(k), Array.from({ length: 5 }, () => "any" as const), board(k), []));
    const turn: PoolStep[] = [...steps, { board: board(7), pips: Array.from({ length: last + 1 }, () => "any" as const) }];
    expect(committedProbe(turn, { board: [], mana: 0 }), `${last}`).toBe(lastStepAfter(steps, board(7), turn[7]!.pips, [], []));
  }
});
