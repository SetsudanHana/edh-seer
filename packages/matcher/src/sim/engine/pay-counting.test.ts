import { describe, expect, test } from "vitest";
import type { PaySource } from "../pay-ledger.js";
import { referenceCommitTaps } from "./commit-reference.js";
import { canPayNow, commitTaps, type PayPip } from "./pay.js";

/** THE COUNTING SHORTCUT (`pay.ts`, `search`): on a board with no tap bonus the units are fixed, `coverable`'s Hall check is the whole answer, and neither `canPayNow` nor the drop-one-source loop of `commitTaps` runs the search. Held to the reference procedure (`commit-reference.ts`, the procedure as it stood before the shortcut) over many random payments:
 *  the verdict and, where there is one, the taps and the pool left. A board WITH a bonus is drawn too, so a shortcut that also took those (one tap coming out two ways is not a fixed set of units) fails here. */
const rng = (seed: number): (() => number) => { let s = seed >>> 0; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; };

describe("counting shortcut equals the reference procedure", () => {
  for (const [name, withBonus, seed] of [["boards of plain sources", false, 7], ["boards with tap bonuses among them", true, 11]] as const) {
    test(`${name}: verdict, taps and pool`, () => {
      const r = rng(seed);
      const int = (n: number): number => Math.floor(r() * n);
      const bad: string[] = [];
      let yes = 0, no = 0;
      for (let i = 0; i < 12000; i++) {
        const board: PaySource[] = Array.from({ length: int(8) }, (_, k) => {
          const colours = r() < 0.2 ? 32 : int(63) + 1;
          const s: PaySource = { key: `s${k}`, mana: 1 + (r() < 0.25 ? int(3) : 0), colors: colours };
          return withBonus && r() < 0.3 ? { ...s, bonus: [{ colors: int(63) + 1, ifColourless: r() < 0.5 }] } : s;
        });
        const pips: PayPip[] = Array.from({ length: int(6) }, () => (r() < 0.35 ? "any" : int(63) + 1));
        const pool = Array.from({ length: r() < 0.6 ? 0 : 1 + int(3) }, () => int(64));
        const want = referenceCommitTaps(pips, board, pool);
        const got = commitTaps(pips, board, pool);
        if (JSON.stringify(got) !== JSON.stringify(want)) bad.push(`commitTaps ${JSON.stringify({ board, pips, pool, got, want })}`);
        if (canPayNow(pips, board, pool) !== (want !== null)) bad.push(`canPayNow ${JSON.stringify({ board, pips, pool, want })}`);
        if (want === null) no++; else yes++;
        if (bad.length > 3) break;
      }
      expect(bad).toEqual([]);
      // Both answers are drawn, many times.
      expect(yes).toBeGreaterThan(1500);
      expect(no).toBeGreaterThan(1500);
    }, 120_000);
  }
});
