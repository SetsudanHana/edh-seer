import { describe, expect, test } from "vitest";
import type { PaySource } from "../pay-ledger.js";
import { rng } from "../pay-fuzz-gen.js";
import { canPayNow } from "./pay.js";
import { commitStep } from "./commit.js";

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
