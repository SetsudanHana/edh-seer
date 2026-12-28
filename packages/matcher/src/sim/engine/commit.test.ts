import { describe, expect, test } from "vitest";
import type { PaySource } from "../pay-ledger.js";
import { rng } from "../pay-fuzz-gen.js";
import { canPayNow } from "./pay.js";
import { commitStep, committedHeadroom, committedPayable, committedPayableCounted, committedProbe, lastStepAfter, releaseCommitted, replayStamped, stampStep, tapStep, type HoldSpec } from "./commit.js";

/** THE COMMITTED STEP's HOLD-UP RESERVE IS EXACT (E4b): a payment is refused only if no set of whole untapped sources covering the hold-up leaves a board that pays it. The two fixed reserve orders are a fast first try. */
const src = (key: string, mana: number, colors: number): PaySource => ({ key, mana, colors });
const B = 4, R = 8, U = 2;

describe("commitStep's hold-up reserve", () => {
  test("a case both fixed orders fail but a reserve exists: s1 is kept up, s0 and s2 pay {1}{R}{B}", () => {
    // Found by a search against brute force: reserving the most-units source first (s0) leaves {U,R}x3 units that cannot make {B}; reserving the most colours first picks s0 too.
    const board = [src("s0", 2, B | R), src("s1", 2, U | R), src("s2", 1, U | R)];
    const r = commitStep(["any", R, B], board, [], board, 2);
    expect(r).not.toBeNull();
    expect(r!.tapped).not.toContain("s1");
    expect(commitStep(["any", R, B], board, [], board, 3)).toBeNull();
  });
  test("a refusal is exact: against brute force over every reserve set on random small boards (soundness and completeness)", () => {
    const r = rng(0xe4b);
    let yes = 0, total = 0;
    for (let i = 0; i < 3000; i++) {
      const n = 2 + Math.floor(r() * 4);
      const board = Array.from({ length: n }, (_, k) => { let c = 0; const nc = 1 + Math.floor(r() * 3); for (let j = 0; j < nc; j++) c |= 1 << Math.floor(r() * 5); return src(`s${k}`, r() < 0.3 ? 2 : 1, c); });
      const pips = Array.from({ length: 1 + Math.floor(r() * 3) }, () => (r() < 0.3 ? ("any" as const) : 1 << Math.floor(r() * 5)));
      const hold = 1 + Math.floor(r() * 2);
      let ok = false;
      for (let m = 0; m < 1 << n && !ok; m++) {
        let u = 0; const rest: PaySource[] = [];
        for (let k = 0; k < n; k++) { if ((m >> k) & 1) u += board[k]!.mana; else rest.push(board[k]!); }
        if (u >= hold && canPayNow(pips, rest)) ok = true;
      }
      const got = commitStep(pips, board, [], board, hold);
      total++;
      if (ok) yes++;
      expect(got !== null, JSON.stringify({ board, pips, hold })).toBe(ok);
      if (got !== null) {
        // The hold-up really is left: the untapped sources make at least `hold`.
        const left = board.filter((x) => !got.tapped.includes(x.key)).reduce((a, x) => a + x.mana, 0);
        expect(left).toBeGreaterThanOrEqual(hold);
      }
    }
    expect(yes).toBeGreaterThan(total * 0.2);
    expect(yes).toBeLessThan(total * 0.95);
  });
});

/** THE TAP STEP (the "activations run" unit, T2, #1993; CR 107.5, 601.2g): an ability's {T} taps its own source before the ability's mana is paid, so the source cannot pay for its own ability and no floating unit can pay the tap for it. Boards are hand-made; Bonders' Enclave ("{3}, {T}: Draw a card. ...", a land that taps for {C}) is the source `e`. */
describe("the tap step", () => {
  const C = 32, G = 16;
  const e = src("e", 1, C), l1 = src("l1", 1, G), l2 = src("l2", 1, G), l3 = src("l3", 1, G), ring = src("r", 2, C);
  const FREE: HoldSpec = { board: [], mana: 0 };
  const any = (n: number): "any"[] => Array.from({ length: n }, () => "any" as const);
  const asked = (steps: Parameters<typeof committedPayable>[0], hold: HoldSpec = FREE): boolean => {
    releaseCommitted();
    const v = committedPayable(steps, hold);
    expect(committedPayable(steps, hold), "asked again, from the kept turn").toBe(v);
    expect(committedPayableCounted(steps, hold)).toBe(v);
    expect(committedProbe(steps, hold)).toBe(v);
    return v;
  };
  test("Bonders' Enclave and three other lands pay {3}, {T}; the Enclave and two cannot, though the three lands pay {3} alone", () => {
    const four = [e, l1, l2, l3], three = [e, l1, l2];
    expect(asked([tapStep(four, "e"), { board: four, pips: any(3) }])).toBe(true);
    expect(asked([tapStep(three, "e"), { board: three, pips: any(3) }])).toBe(false);
    expect(asked([{ board: three, pips: any(3) }])).toBe(true);
  });
  test("a floating {C} of a Sol Ring pays the ability's mana but never its tap: the Enclave is tapped, and the {C} is still there", () => {
    const board = [ring, e], one = { board, pips: any(1) };
    expect(asked([one, tapStep(board, "e"), { board, pips: any(1) }])).toBe(true);
    expect(asked([one, tapStep(board, "e"), { board, pips: any(2) }])).toBe(false);
    // What the tap step is not: a payment worth the Enclave's mana, which the floating {C} would pay, leaving the Enclave to pay again.
    expect(asked([one, { board, pips: any(1) }, { board, pips: any(1) }])).toBe(true);
    const more = [ring, e, l1, l2];
    expect(asked([{ board: more, pips: any(1) }, tapStep(more, "e"), { board: more, pips: any(3) }])).toBe(true);
  });
  test("a source is tapped once: not twice, not after it paid, and not when the board does not hold it", () => {
    expect(asked([tapStep([e, l1], "e")])).toBe(true);
    expect(asked([tapStep([e, l1], "e"), tapStep([e, l1], "e")])).toBe(false);
    expect(asked([{ board: [e], pips: any(1) }, tapStep([e, l1], "e")])).toBe(false);
    expect(asked([tapStep([l1], "e")])).toBe(false);
  });
  test("a tap after the last payment is still made: it takes the source from the hold-up, a number or a cost set", () => {
    const board = [e, l1], pay = { board, pips: any(1) };
    expect(asked([pay, tapStep(board, "l1")], { board, mana: 0 })).toBe(true);
    expect(asked([pay, tapStep(board, "l1")], { board, mana: 1 })).toBe(false);
    expect(asked([tapStep(board, "e")], { board, mana: 1 })).toBe(true);
    expect(asked([tapStep(board, "e")], { board, mana: 2 })).toBe(false);
    expect(asked([tapStep(board, "e")], { board, costs: [[G]] })).toBe(true);
    expect(asked([tapStep(board, "l1")], { board, costs: [[G]] })).toBe(false);
  });
  test("the kept turn tells two tap steps apart: the same board, another source", () => {
    const board = [e, l1], pay = { board, pips: [G] };
    releaseCommitted();
    expect(committedPayable([tapStep(board, "e"), pay], FREE)).toBe(true);
    expect(committedPayable([tapStep(board, "l1"), pay], FREE)).toBe(false);
    expect(committedPayable([tapStep(board, "e"), pay], FREE)).toBe(true);
  });
  test("held steps: a payment stamped after a tap leaves the source alone and keeps the floating mana, replays as it was, and the count of what is left has not the source", () => {
    const board = [ring, e, l1];
    const first = stampStep([], board, any(1), board, []), tap = tapStep(board, "e");
    expect(first.taps).toMatchObject({ tapped: ["r"], pool: [C] });
    expect(lastStepAfter([first, tap], board, any(2), board, [])).toBe(true);
    expect(lastStepAfter([first, tap], board, any(3), board, [])).toBe(false);
    const then = stampStep([first, tap], board, any(2), board, []);
    expect(then.taps).toMatchObject({ tapped: ["l1"], pool: [] });
    expect(replayStamped([first, tap, then])).toBe(-1);
    expect(replayStamped([first, tap, tapStep(board, "e")])).toBe(2);
    expect(replayStamped([first, tapStep(board, "r")])).toBe(1);
    expect(replayStamped([tapStep(board, "x")])).toBe(0);
    expect(committedHeadroom([first, tap], board)).toBe(2);
    expect(committedHeadroom([tap], board)).toBe(3);
  });
});

describe("a check's verdict does not depend on what was asked before it (#1993)", () => {
  // Two lands and a rock that a gate raises from one mana to three once A is out: the hold board lists the rock with more units than A's own board does. As a step before another, A keeps the taps `commitStep` finds; as the last step it is asked of `lastStepPayable`, and both leave the rock for the reserve.
  const lands = [src("l0", 1, 1), src("l1", 1, 1)];
  const real = [...lands, src("r0", 1, 32)], after = [...lands, src("r0", 3, 32)];
  const a = ["any"] as const, b = [1] as const, costs = [["any", "any", "any"] as const];
  const alone = (): boolean => committedPayable([{ board: real, pips: a }], { board: after, costs });
  test("the last payment's answer is the same asked first and asked after it was an earlier step: {1} from a land, {3} kept by the source that then makes three", () => {
    releaseCommitted();
    const fresh = alone();
    expect(fresh).toBe(true);
    releaseCommitted();
    expect(committedPayable([{ board: real, pips: a }, { board: after, pips: b }], { board: after, costs })).toBe(true);
    expect(alone()).toBe(fresh);
  });
});
