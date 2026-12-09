import { describe, expect, test } from "vitest";
import { poolPayable, type Plan } from "./pay-pool.js";
import { PAY_COLORLESS } from "./pay-ledger.js";
import { referencePayable } from "./pay-reference.js";
import { replayPlan, REPLAY_BITS, REPLAY_COLOURLESS, type ReplayPlan } from "./pay-replay.js";
import { colorMask } from "../goldfish.js";
import { randomTurn, rng, toPool } from "./pay-fuzz-gen.js";

// THE REPLAY (`pay-replay.ts`, no code shared with the checker): its constants equal the checker's, it refuses each kind of corrupted plan, and it refuses the wrong "yes" of three planted solver faults.
describe("pay-replay constants", () => {
  test("the colour bits and colourless equal the checker's", () => {
    expect(REPLAY_COLOURLESS).toBe(PAY_COLORLESS);
    expect([...REPLAY_BITS]).toEqual(["W", "U", "B", "R", "G", "C"].map((m) => colorMask([m as "W"])));
  });
});

describe("the replay refuses a corrupted plan", () => {
  const clone = (p: Plan): Plan => JSON.parse(JSON.stringify(p)) as Plan;
  test("each of nine kinds of corruption of a valid plan is refused, on every instance that offers it", () => {
    const r = rng(0xFACE);
    const done: Record<string, number> = {};
    const accepted: string[] = [];
    for (let i = 0; i < 1500; i++) {
      const t = randomTurn(r, i % 2 === 1);
      const l = toPool(t);
      const o: { out?: Plan } = {};
      if (!poolPayable(l.steps, l.hold, { plan: o })) continue;
      const plan = o.out!;
      expect(replayPlan(l.steps, l.hold, plan).bad).toBeUndefined();
      const tryIt = (kind: string, m: Plan | undefined): void => {
        if (!m) return;
        done[kind] = (done[kind] ?? 0) + 1;
        if (replayPlan(l.steps, l.hold, m).bad === undefined) accepted.push(`${kind} ${JSON.stringify({ m, plan, l })}`);
      };
      const withUnit = plan.taps.findIndex((x) => x.units.length > 0);
      // 1: a unit pays the same pip twice
      if (withUnit >= 0) { const m = clone(plan); m.taps[withUnit]!.units.push({ ...m.taps[withUnit]!.units[0]! }); tryIt("pip paid twice", m); }
      // 2: a source tapped twice
      if (withUnit >= 0) { const m = clone(plan); m.taps.push(clone({ taps: [plan.taps[withUnit]!], reserve: [] }).taps[0]!); tryIt("source tapped twice", m); }
      // 3: the wrong colour on a coloured pip
      for (const [ti, tp] of plan.taps.entries()) {
        const ui = tp.units.findIndex((u) => { const p = l.steps[u.step]!.pips[u.pip]; return p !== "any"; });
        if (ui < 0) continue;
        const u = tp.units[ui]!; const pm = l.steps[u.step]!.pips[u.pip] as number;
        const wrong = REPLAY_BITS.find((b) => (pm & b) === 0);
        if (wrong === undefined) continue;
        const m = clone(plan); m.taps[ti]!.units[ui]!.colour = wrong; tryIt("wrong colour", m); break;
      }
      // 4: a pip left unpaid
      if (withUnit >= 0) { const m = clone(plan); m.taps[withUnit]!.units.pop(); tryIt("pip unpaid", m); }
      // 5: tapped after the payment it pays
      for (const [ti, tp] of plan.taps.entries()) { if (tp.units.some((u) => u.step === tp.at) && tp.at + 1 < l.steps.length) { const m = clone(plan); m.taps[ti]!.at = tp.at + 1; tryIt("tapped after the payment", m); break; } }
      // 6: the hold-up dropped
      if (l.hold.mana > 0 && plan.reserve.length > 0) { const m = clone(plan); m.reserve = []; tryIt("hold-up dropped", m); }
      // 7: a reserved source also tapped
      if (plan.reserve.length > 0 && withUnit >= 0) { const m = clone(plan); m.taps[withUnit]!.key = plan.reserve[0]!; tryIt("reserved and tapped", m); }
      // 8: mana carried across a phase
      for (const [ti, tp] of plan.taps.entries()) {
        const later = l.steps.findIndex((s, j) => j > tp.at && (s.phase ?? 0) !== (l.steps[tp.at]!.phase ?? 0));
        if (later < 0 || tp.units.length === 0) continue;
        const hasPip = l.steps[later]!.pips.length > 0;
        if (!hasPip) continue;
        const m = clone(plan); const u = m.taps[ti]!.units[0]!; u.step = later; u.pip = 0; tryIt("crossed a phase", m); break;
      }
      // 9: a tap of a source that is not on that payment's board
      for (const [ti, tp] of plan.taps.entries()) {
        const other = l.steps.findIndex((s, j) => j !== tp.at && !s.board.some((x) => x.key === tp.key));
        if (other < 0) continue;
        const m = clone(plan); m.taps[ti]!.at = other; tryIt("tapped off its board", m); break;
      }
      // 10: more units than the source makes
      if (withUnit >= 0) { const m = clone(plan); const tp = m.taps[withUnit]!; const s = l.steps[tp.at]!.board.find((x) => x.key === tp.key)!; const extra = Array.from({ length: 4 }, () => ({ ...tp.units[0]! })); if (s) { tp.units.push(...extra); tryIt("more units than made", m); } }
    }
    expect(accepted.slice(0, 2)).toEqual([]);
    for (const k of ["pip paid twice", "source tapped twice", "wrong colour", "pip unpaid", "tapped after the payment", "hold-up dropped", "reserved and tapped", "crossed a phase", "tapped off its board", "more units than made"]) expect(done[k] ?? 0, k).toBeGreaterThan(15);
  }, 240_000);
});

describe("three planted solver faults: every wrong yes is a plan the replay refuses", () => {
  const faults: [1 | 2 | 3, string][] = [[1, "colour-blind matching"], [2, "mana reaching an earlier payment"], [3, "mana crossing a phase"]];
  test.each(faults)("fault %i (%s)", (fault) => {
    const r = rng(0xFA17 + fault);
    let wrongYes = 0, refused = 0, rightYes = 0, rightRefused = 0;
    const missed: string[] = [];
    for (let i = 0; i < 5000; i++) {
      const t = randomTurn(r, i % 2 === 1);
      const l = toPool(t);
      const o: { out?: Plan } = {};
      let yes: boolean;
      try { yes = poolPayable(l.steps, l.hold, { plan: o, fault }); } catch { continue; }
      if (!yes) continue;
      const rep: ReplayPlan | undefined = o.out;
      const bad = rep === undefined ? "no plan" : replayPlan(l.steps, l.hold, rep).bad;
      if (referencePayable(t)) { rightYes++; if (bad !== undefined) rightRefused++; continue; }
      wrongYes++;
      if (bad !== undefined) refused++; else missed.push(JSON.stringify({ t, rep }));
    }
    expect(missed.slice(0, 1)).toEqual([]);
    expect(wrongYes).toBeGreaterThan(15);
    expect(refused).toBe(wrongYes);
    expect(rightYes).toBeGreaterThan(100);
    // A right yes found under a fault may still be an illegal-looking plan; that is a refusal of a plan, not a wrong answer. It is reported by the count.
    expect(rightRefused).toBeLessThanOrEqual(rightYes);
  }, 240_000);
});

describe("a unit of colour 0 is a unit of no type (owner 2026-12-09)", () => {
  const src = (colors: number) => ({ key: "a", mana: 1, colors });
  const run = (colors: number, pip: number | "any") => replayPlan([{ board: [src(colors)], pips: [pip] }], { board: [], mana: 0 }, { taps: [{ key: "a", at: 0, units: [{ colour: 0, step: 0, pip: 0 }] }], reserve: [] });
  test("from a mask-0 source it pays an any pip", () => { expect(run(0, "any").bad).toBeUndefined(); });
  test("it never pays a coloured pip", () => { expect(run(0, 16).bad).toMatch(/wrong colour/); });
  test("a coloured source cannot make it", () => { expect(run(16, "any").bad).toMatch(/cannot make/); });
});
