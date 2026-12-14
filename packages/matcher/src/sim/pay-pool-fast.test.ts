import { describe, expect, test } from "vitest";
import { poolPayable, poolPayableSearch, type PoolStep } from "./pay-pool.js";
import { hallCheck, poolCounted, poolPayableFast, stableBoard, stableCheck } from "./pay-pool-fast.js";
import type { PaySource } from "./pay-ledger.js";
import { randomTurn, rng, toPool } from "./pay-fuzz-gen.js";

// THE FAST POOL CHECKER AGAINST THE SEARCH IT REPLACES (#2004). `poolPayable` answers a plain question with `pay-pool-fast.ts`; `poolPayableSearch` is the checker as it was (itself fuzzed against the naive reference, `pay-fuzz.test.ts`).
// The same turns are asked of both: the generator's (bonuses, gates, phases, hold-up), the same turns in ONE phase (the sim's common case), and wide boards of interchangeable many-unit sources (the class search). `FAST_FUZZ_N` scales the run.
const SCALE = Number(process.env["FAST_FUZZ_N"] ?? 1);
type Hold = { board: PaySource[]; mana: number };

/** A wide board the generator does not make: rows of interchangeable sources of two or three units (the search's classes), plain lands, a hold-up, several payments, some boards growing between them. */
function wideTurn(r: () => number): { steps: PoolStep[]; hold: Hold } {
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
  const masks = [1, 2, 4, 8, 16, 32, 3, 12, 48, 63, 33, 0];
  const board: PaySource[] = [];
  const rows = 1 + Math.floor(r() * 3);
  for (let k = 0; k < rows; k++) {
    const mana = 2 + Math.floor(r() * 2), colors = pick(masks), n = 1 + Math.floor(r() * 4);
    const bonus = r() < 0.2 ? [{ colors: pick(masks), ifColourless: r() < 0.5 }] : undefined;
    for (let j = 0; j < n; j++) board.push({ key: `m${k}.${j}`, mana, colors, ...(bonus ? { bonus } : {}) });
  }
  for (let j = Math.floor(r() * 6); j > 0; j--) board.push({ key: `l${j}`, mana: 1, colors: pick(masks) });
  const nSteps = 1 + Math.floor(r() * 4);
  const steps: PoolStep[] = [];
  let cur = board.slice(0, Math.max(1, board.length - Math.floor(r() * 3)));
  let phase = 0;
  for (let i = 0; i < nSteps; i++) {
    if (r() < 0.3) cur = board.slice(0, Math.min(board.length, cur.length + 1));
    if (r() < 0.15) phase++;
    const pips: (number | "any")[] = [];
    for (let k = Math.floor(r() * 3); k > 0; k--) pips.push(pick(masks.slice(0, 9)));
    for (let k = Math.floor(r() * 5); k > 0; k--) pips.push("any");
    steps.push({ board: cur, pips, ...(phase > 0 || r() < 0.5 ? { phase } : {}) });
  }
  return { steps, hold: { board: r() < 0.8 ? board : board.slice(1), mana: r() < 0.3 ? 0 : 1 + Math.floor(r() * 4) } };
}

const same = (steps: PoolStep[], hold: Hold, bad: string[]): boolean => {
  const want = poolPayableSearch(steps, hold);
  const got = poolPayable(steps, hold);
  if (want !== got) bad.push(JSON.stringify({ want, got, steps, hold }));
  return want;
};

describe("the fast pool checker equals the search", () => {
  for (let part = 0; part < 4; part++) {
    test(`the generator's turns, part ${part + 1} of 4`, () => {
      const r = rng(0xFA57 + part * 104729);
      const bad: string[] = [];
      let yes = 0, n = 0, handled = 0;
      for (let i = 0; i < 4000 * SCALE; i++) {
        const l = toPool(randomTurn(r, i % 2 === 1));
        n++; if (same(l.steps, l.hold, bad)) yes++;
        if (poolPayableFast(l.steps, l.hold) !== undefined) handled++;
        // The same turn in one phase: the sim's own shape (every main-phase payment shares one pool).
        const one = l.steps.map((s) => ({ board: s.board, pips: s.pips }));
        n++; if (same(one, l.hold, bad)) yes++;
        // ... and with the last payment alone in a later phase (the held card's check).
        if (one.length > 1) { const held = one.map((s, k) => (k === one.length - 1 ? { ...s, phase: 1 } : s)); n++; if (same(held, l.hold, bad)) yes++; }
      }
      expect(bad.slice(0, 2)).toEqual([]);
      expect(yes).toBeGreaterThan(n * 0.2);
      expect(yes).toBeLessThan(n * 0.95);
      // The fast path answered them itself (it hands a turn back only when it cannot encode it).
      expect(handled).toBe(4000 * SCALE);
    }, 240_000);
  }
  test("wide boards of interchangeable many-unit sources (the class search)", () => {
    const r = rng(0xC1A55);
    const bad: string[] = [];
    let yes = 0;
    const N = 6000 * SCALE;
    for (let i = 0; i < N; i++) { const t = wideTurn(r); if (same(t.steps, t.hold, bad)) yes++; }
    expect(bad.slice(0, 2)).toEqual([]);
    expect(yes).toBeGreaterThan(N * 0.1);
    expect(yes).toBeLessThan(N * 0.9);
  }, 240_000);
  test("registered boards: the compiled form is what a fresh compile gives, and the answers are the same", () => {
    const r = rng(0x57AB1E);
    const bad: string[] = [];
    stableCheck.on = true;
    stableCheck.checked = 0;
    try {
      for (let i = 0; i < 3000 * SCALE; i++) {
        const t = i % 3 === 0 ? wideTurn(r) : toPool(randomTurn(r, i % 2 === 1));
        const want = poolPayableSearch(t.steps, t.hold);
        for (const s of t.steps) stableBoard(s.board);
        stableBoard(t.hold.board);
        // Asked twice: the second reads only compiled boards.
        if (poolPayable(t.steps, t.hold) !== want || poolPayable(t.steps, t.hold) !== want) bad.push(JSON.stringify({ want, t }));
      }
    } finally { stableCheck.on = false; }
    expect(bad.slice(0, 2)).toEqual([]);
    expect(stableCheck.checked).toBeGreaterThan(3000 * SCALE);
  }, 240_000);
  test("the counting check (one registered board of plain sources): equal to the search, and to the matching on every answer", () => {
    const r = rng(0x4A11);
    const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
    const masks = [1, 2, 4, 8, 16, 32, 3, 12, 48, 63, 33, 0, 5, 24];
    const bad: string[] = [];
    let yes = 0;
    const N = 30000 * SCALE;
    hallCheck.on = true;
    hallCheck.checked = 0; hallCheck.capped = 0;
    try {
      for (let i = 0; i < N; i++) {
        const board: PaySource[] = [];
        for (let j = Math.floor(r() * 9); j >= 0; j--) board.push({ key: `s${j}`, mana: r() < 0.25 ? 2 + Math.floor(r() * 2) : r() < 0.05 ? 0 : 1, colors: pick(masks) });
        // The hold board: the board itself, a part of it (the floating mana taken off), or one where a source makes something else (a gate turned by the permanent entering) and one the board has not.
        let hb: PaySource[] = board;
        const kind = r();
        if (kind < 0.35) hb = board.filter(() => r() < 0.7);
        else if (kind < 0.6) hb = [...board.map((x) => (r() < 0.25 ? { ...x, mana: Math.floor(r() * 4) } : x)), ...(r() < 0.5 ? [{ key: "extra", mana: 1 + Math.floor(r() * 2), colors: pick(masks) }] : [])];
        const steps: PoolStep[] = [];
        for (let k = 1 + Math.floor(r() * 3); k > 0; k--) {
          const pips: (number | "any")[] = [];
          for (let q = Math.floor(r() * 4); q > 0; q--) pips.push(pick(masks.slice(0, r() < 0.1 ? 14 : 9)));
          for (let q = Math.floor(r() * 4); q > 0; q--) pips.push("any");
          steps.push({ board, pips });
        }
        const hold: Hold = { board: hb, mana: r() < 0.35 ? 0 : 1 + Math.floor(r() * 4) };
        const want = poolPayableSearch(steps, hold);
        stableBoard(board); stableBoard(hb);
        if (poolPayable(steps, hold) !== want) bad.push(JSON.stringify({ want, steps, hold }));
        if (want) yes++;
      }
    } finally { hallCheck.on = false; }
    expect(bad.slice(0, 2)).toEqual([]);
    expect(yes).toBeGreaterThan(N * 0.15);
    expect(yes).toBeLessThan(N * 0.85);
    // The counting check answered most of them (the rest: no pip at all, or more than four real choices).
    expect(hallCheck.checked).toBeGreaterThan(N * 0.8);
    // The total-mana no (`overCap`, #2004 round 5) gave a share of the noes, each asked of the checker too (it throws on a yes).
    expect(hallCheck.capped).toBeGreaterThan(N * 0.05);
  }, 240_000);
  test("the general counting check (several boards and phases of plain sources): equal to the search, and to the matching on every answer", () => {
    const r = rng(0x6E4E);
    const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
    const masks = [1, 2, 4, 8, 16, 32, 3, 12, 48, 63, 33, 0, 5, 24];
    const bad: string[] = [];
    let yes = 0, several = 0;
    const N = 40000 * SCALE;
    hallCheck.on = true;
    hallCheck.checked = 0; hallCheck.capped = 0;
    try {
      for (let i = 0; i < N; i++) {
        // A pool of sources; every board of the turn is a part of it (a source cast later is on the later boards; some leave), and now and then one makes something else on a later board (a gate), which the check must hand back.
        const all: PaySource[] = [];
        for (let j = Math.floor(r() * 9); j >= 0; j--) all.push({ key: `s${j}`, mana: r() < 0.25 ? 2 + Math.floor(r() * 2) : r() < 0.05 ? 0 : 1, colors: pick(masks) });
        const steps: PoolStep[] = [];
        let board = all.filter(() => r() < 0.7);
        let phase = 0;
        for (let k = 1 + Math.floor(r() * 4); k > 0; k--) {
          const move = r();
          if (move < 0.35) board = [...board, ...all.filter((x) => !board.includes(x) && r() < 0.5)];
          else if (move < 0.45) board = board.filter(() => r() < 0.8);
          else if (move < 0.5) board = board.map((x) => (r() < 0.3 ? { ...x, mana: 1 + Math.floor(r() * 2) } : x));
          if (steps.length > 0 && r() < 0.25) phase++;
          const pips: (number | "any")[] = [];
          for (let q = Math.floor(r() * 4); q > 0; q--) pips.push(pick(masks.slice(0, r() < 0.1 ? 14 : 9)));
          for (let q = Math.floor(r() * 4); q > 0; q--) pips.push("any");
          steps.push({ board, pips, ...(phase > 0 || r() < 0.5 ? { phase } : {}) });
        }
        const hk = r();
        const hb = hk < 0.4 ? board : hk < 0.7 ? all.filter(() => r() < 0.6) : [...board.filter(() => r() < 0.7), { key: "extra", mana: 1 + Math.floor(r() * 2), colors: pick(masks) }];
        const hold: Hold = { board: hb, mana: r() < 0.4 ? 0 : 1 + Math.floor(r() * 4) };
        const want = poolPayableSearch(steps, hold);
        for (const st of steps) stableBoard(st.board);
        stableBoard(hb);
        if (new Set(steps.map((st) => st.board)).size > 1 || phase > 0) several++;
        if (poolPayable(steps, hold) !== want) bad.push(JSON.stringify({ want, steps, hold }));
        if (want) yes++;
      }
    } finally { hallCheck.on = false; }
    expect(bad.slice(0, 2)).toEqual([]);
    expect(yes).toBeGreaterThan(N * 0.15);
    expect(yes).toBeLessThan(N * 0.85);
    expect(several).toBeGreaterThan(N * 0.4);
    // The counting checks answered most of them (the rest: a source that changed between boards, a cap).
    expect(hallCheck.checked).toBeGreaterThan(N * 0.6);
    expect(hallCheck.capped).toBeGreaterThan(N * 0.05);
  }, 240_000);
  test("the check throws when a registered board is changed", () => {
    const board: PaySource[] = [{ key: "a", mana: 1, colors: 1 }, { key: "b", mana: 1, colors: 2 }];
    stableBoard(board);
    expect(poolPayable([{ board, pips: [1, 2] }], { board, mana: 0 })).toBe(true);
    board[1] = { key: "b", mana: 1, colors: 4 };
    stableCheck.on = true;
    try { expect(() => poolPayable([{ board, pips: [1, 2] }], { board, mana: 0 })).toThrow(/registered board changed/); } finally { stableCheck.on = false; }
  });
  test("what the fast path cannot encode goes to the search: more than 31 pips, a key twice on a board", () => {
    const board: PaySource[] = Array.from({ length: 40 }, (_, k) => ({ key: `l${k}`, mana: 1, colors: 1 }));
    const many: PoolStep[] = [{ board, pips: Array.from({ length: 32 }, () => "any" as const) }];
    expect(poolPayableFast(many, { board, mana: 0 })).toBeUndefined();
    expect(poolPayable(many, { board, mana: 0 })).toBe(true);
    expect(poolPayable(many, { board, mana: 9 })).toBe(false);
    const twice: PaySource[] = [{ key: "x", mana: 1, colors: 1 }, { key: "x", mana: 2, colors: 1 }];
    expect(poolPayableFast([{ board: twice, pips: [1] }], { board: twice, mana: 1 })).toBeUndefined();
    expect(poolPayable([{ board: twice, pips: [1] }], { board: twice, mana: 1 })).toBe(poolPayableSearch([{ board: twice, pips: [1] }], { board: twice, mana: 1 }));
  });
  test("a phase that is not contiguous throws, as the search does", () => {
    const board: PaySource[] = [{ key: "a", mana: 1, colors: 1 }];
    const steps: PoolStep[] = [{ board, pips: ["any"], phase: 0 }, { board, pips: [], phase: 1 }, { board, pips: [], phase: 0 }];
    expect(() => poolPayable(steps, { board, mana: 0 })).toThrow(/not contiguous/);
    expect(() => poolPayableSearch(steps, { board, mana: 0 })).toThrow(/not contiguous/);
  });
  test("a phase that is not contiguous throws when the turn also asks for more pips than mana (the total-mana bound stands aside)", () => {
    const board: PaySource[] = stableBoard([{ key: "a", mana: 1, colors: 1 }]);
    const steps: PoolStep[] = [{ board, pips: ["any", "any"], phase: 0 }, { board, pips: ["any"], phase: 1 }, { board, pips: ["any"], phase: 0 }];
    expect(() => poolPayableFast(steps, { board, mana: 0 })).toThrow(/not contiguous/);
    expect(() => poolPayable(steps, { board, mana: 0 })).toThrow(/not contiguous/);
    expect(() => poolPayableSearch(steps, { board, mana: 0 })).toThrow(/not contiguous/);
  });
  test("registered boards above 31 pips: the total-mana bound's no equals the search, and the hook compares every one with the search", () => {
    // Above 31 pips neither encoding holds the turn, so the hook's recomputation is the reference's own search. Narrow colours keep the search quick; boards grow between payments and share keys, a hold-up is asked half the time.
    const r = rng(20045);
    const N = 300 * SCALE;
    const bad: string[] = [];
    let noes = 0, yes = 0;
    hallCheck.on = true; hallCheck.capped = 0;
    try {
      for (let k = 0; k < N; k++) {
        const colour = r() < 0.5 ? 1 : 3;
        const all: PaySource[] = Array.from({ length: 24 + Math.floor(r() * 16) }, (_, i) => ({ key: `r${k}.${i}`, mana: r() < 0.2 ? 2 : 1, colors: colour }));
        const first = stableBoard(all.slice(0, all.length - Math.floor(r() * 4)));
        const second = stableBoard(all.slice());
        const units = all.reduce((n, x) => n + x.mana, 0);
        const holdMana = r() < 0.5 ? 0 : 1 + Math.floor(r() * 3);
        // Pips around the units the boards make, never under 32.
        const total = Math.max(32, units - holdMana - 3 + Math.floor(r() * 7));
        const a = Math.floor(total / 2);
        const pips = (n: number): (number | "any")[] => Array.from({ length: n }, () => (r() < 0.3 ? 1 : ("any" as const)));
        const steps: PoolStep[] = [{ board: first, pips: pips(a) }, { board: second, pips: pips(total - a) }];
        const hold = { board: second, mana: holdMana };
        const want = poolPayableSearch(steps, hold);
        const got = poolPayable(steps, hold);
        if (want !== got) bad.push(JSON.stringify({ want, got, total, units, holdMana }));
        const fast = poolPayableFast(steps, hold);
        if (fast !== undefined && fast !== want) bad.push(JSON.stringify({ want, fast, total, units, holdMana }));
        if (want) yes++; else noes++;
      }
    } finally { hallCheck.on = false; }
    expect(bad).toEqual([]);
    expect(yes).toBeGreaterThan(N * 0.1);
    expect(noes).toBeGreaterThan(N * 0.1);
    expect(hallCheck.capped).toBeGreaterThan(N * 0.1);
  }, 120_000);
});

describe("#2027: the pool's answer where counting gives it (poolCounted)", () => {
  test("every answer it gives is the search's, on the generator's turns, wide boards, and boards whose sources make more units later in the turn; and it leaves the others to the matching", () => {
    const r = rng(0x2027c);
    const bad: string[] = [];
    let given = 0, left = 0, yes = 0, no = 0;
    // The counting checks read registered boards only (`stableBoard`, as the engine's are).
    const ask = (steps: PoolStep[], hold: Hold): void => {
      const reg = new Map<readonly PaySource[], PaySource[]>();
      const stable = (b: readonly PaySource[]): PaySource[] => { let x = reg.get(b); if (x === undefined) { x = stableBoard(b.slice()); reg.set(b, x); } return x; };
      steps = steps.map((s) => ({ ...s, board: stable(s.board) }));
      hold = { board: stable(hold.board), mana: hold.mana };
      const got = poolCounted(steps, hold);
      if (got === undefined) { left++; return; }
      given++;
      const want = poolPayableSearch(steps, hold);
      if (got !== want) bad.push(JSON.stringify({ want, got, steps, hold }));
      if (want) yes++; else no++;
    };
    for (let i = 0; i < 3000 * SCALE; i++) {
      const l = toPool(randomTurn(r, i % 2 === 1));
      // One phase (the sim's shape; `poolCounted` is asked of contiguous turns only).
      ask(l.steps.map((s) => ({ board: s.board, pips: s.pips })), l.hold);
      const w = wideTurn(r);
      const one = w.steps.map((s) => ({ board: s.board, pips: s.pips }));
      ask(one, w.hold);
      // A scaling turn: the sources of the later boards and of the hold board make more units than the first board's.
      const up = new Map<string, PaySource>();
      const grown = (xs: readonly PaySource[]): PaySource[] => xs.map((x) => { let y = up.get(x.key); if (y === undefined) { y = x.bonus === undefined && r() < 0.4 ? { ...x, mana: x.mana + 1 } : x; up.set(x.key, y); } return y; });
      const cut = Math.floor(r() * one.length);
      ask(one.map((s, k) => (k >= cut ? { board: grown(s.board), pips: s.pips } : s)), { board: grown(w.hold.board), mana: w.hold.mana });
    }
    expect(bad.slice(0, 2)).toEqual([]);
    expect(given).toBeGreaterThan(2000 * SCALE);
    expect(left).toBeGreaterThan(1000 * SCALE);
    expect(yes).toBeGreaterThan(500 * SCALE);
    expect(no).toBeGreaterThan(500 * SCALE);
  }, 240_000);
});
