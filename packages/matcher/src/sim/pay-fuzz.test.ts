import { describe, expect, test } from "vitest";
import { poolPayable, type Plan } from "./pay-pool.js";
import { replayPlan } from "./pay-replay.js";
import { refNaive, refSym } from "./pay-reference-board.js";
import { turnPayable } from "./pay-ledger.js";
import { referenceBestPlain, referencePayable, type Mana, type RefCost, type RefHandCard, type RefPermanent, type RefSource, type RefStep, type RefTurn } from "./pay-reference.js";
import { choosePlain, orderedPayable } from "./plain-choice.js";
import { colorMask } from "../goldfish.js";
import { BIT, MANAS, filterHoldHits, randomTurn, rng, toPool } from "./pay-fuzz-gen.js";

// THE POOL CHECKER AGAINST THE REFERENCE MODEL (`pay-reference.ts`; sim event-engine unit E2, CR 106.4 and 500.5): random small boards, random sequences of payments in random phases, the same question asked of both. The reference
// taps sources into an explicit pool step by step, by exhaustive search over every tap and every spend, and never builds a matching; the checker (`pay-pool.ts`) is exact by a matching over units and a choice of option for the sources
// that make several units. This file is the only thing that translates one into the other, and it does only what the simulation's turn loop does at each payment: read the board as it then stands.
/** `searched`: the turns whose answer needed more than one matching (a source that makes several units AND has a second option: the checker's choice-of-option search ran). */
const searched = { n: 0 };
const agree = (t: RefTurn): { ref: boolean; pool: boolean } => {
  const l = toPool(t);
  const stats = { matchings: 0 };
  const pool = poolPayable(l.steps, l.hold, { stats });
  if (stats.matchings > 1) searched.n++;
  return { ref: referencePayable(t), pool };
};

describe("the pool checker agrees with the reference model", () => {
  test("the constants and the translation: colourless is the sixth bit", () => {
    expect(colorMask(["C"])).toBe(BIT.C);
    for (const m of MANAS) expect(colorMask([m])).toBe(BIT[m]);
  });
  const N = 600;
  for (let part = 0; part < 6; part++) {
    test(`random turns, part ${part + 1} of 6 (${N} instances)`, () => {
      const r = rng(0x9001 + part * 7919);
      let yes = 0, multiPhase = 0;
      const bad: string[] = [];
      for (let i = 0; i < N; i++) {
        const t = randomTurn(r, part % 2 === 1);
        const { ref, pool } = agree(t);
        if (ref) yes++;
        if (t.steps.some((s) => (s.phase ?? 0) > 0)) multiPhase++;
        if (ref !== pool) bad.push(JSON.stringify({ ref, pool, t }));
      }
      expect(bad.slice(0, 2)).toEqual([]);
      // The instances are neither all payable nor all not, and some cross a phase: the agreement means something.
      expect(yes).toBeGreaterThan(N * 0.2);
      expect(yes).toBeLessThan(N * 0.95);
      expect(multiPhase).toBeGreaterThan(N * 0.1);
    }, 120_000);
  }
  // THE ONE-PHASE-PER-PAYMENT EQUALITY (`legacy.ts`, trace `payCheck`, whose "no" side of a float asks it): with ONE PHASE PER STEP nothing floats, so the pool answers exactly as the ledger does, on the very same boards, whatever the sources (several units, bonuses, options). It is pinned here on random turns.
  test("one phase per step: the pool equals the ledger exactly, multi-unit sources and bonuses included", () => {
    const r = rng(0xA11CE);
    let yes = 0, multi = 0;
    const bad: string[] = [];
    for (let i = 0; i < 1500; i++) {
      const t = randomTurn(r, i % 2 === 1);
      const l = toPool(t);
      const steps = l.steps.map((s, k) => ({ ...s, phase: k }));
      const pool = poolPayable(steps, l.hold), ledger = turnPayable(steps, l.hold);
      if (ledger) yes++;
      if (steps.some((s) => s.board.some((x) => x.mana >= 2 || (x.bonus?.length ?? 0) > 0))) multi++;
      if (pool !== ledger) bad.push(JSON.stringify({ pool, ledger, steps, hold: l.hold }));
    }
    expect(bad.slice(0, 2)).toEqual([]);
    expect(yes).toBeGreaterThan(300);
    expect(yes).toBeLessThan(1400);
    expect(multi).toBeGreaterThan(300);
  }, 120_000);
  test("the generator reached the hold-up of a {C}-or-colour source with a colourless bonus", () => {
    expect(filterHoldHits.n).toBeGreaterThan(100);
  });
  test("the instances ran the checker's choice-of-option search (more than one matching) often enough to mean something", () => {
    expect(searched.n).toBeGreaterThan(100);
  });
});

// THE REVIEW'S AND THE SPEC'S CASES, as turns: each asked of both models, and against the answer worked out by hand.
describe("hand-worked turns", () => {
  const land = (...m: Mana[]): RefPermanent => ({ kinds: ["land"], source: { colours: m, amount: 1 } });
  const ring: RefPermanent = { kinds: ["artifact"], source: { colours: ["C"], amount: 2 } };
  const monument: RefPermanent = { kinds: ["artifact"], bonus: { need: "colourless", colours: ["C"] } };
  const c = (generic: number, ...pips: Mana[][]) => ({ generic, pips });
  const cases: [string, RefTurn, boolean][] = [
    ["Sol Ring pays two {1} in one phase (106.4)", { board: [ring], steps: [{ cost: c(1) }, { cost: c(1) }], holdUp: 0 }, true],
    ["...and one in each of two phases (500.5)", { board: [ring], steps: [{ cost: c(1), phase: 0 }, { cost: c(1), phase: 1 }], holdUp: 0 }, false],
    ["the spec's hold-up counterexample: Sol Ring, 2 Forests, {C}{G}, hold {2}", { board: [ring, land("G"), land("G")], steps: [{ cost: c(0, ["C"], ["G"]) }], holdUp: 2 }, false],
    ["Sol Ring pays for itself off one Forest, then {1}", { board: [land("G")], steps: [{ cost: c(1), creates: [ring] }, { cost: c(1) }], holdUp: 0 }, true],
    ["...and the second payment {G} is not paid by the Ring", { board: [land("G")], steps: [{ cost: c(1), creates: [ring] }, { cost: c(0, ["G"]) }], holdUp: 0 }, false],
    ["a ritual's {R}{R} pay a {2} spell after the {R} that cast it, in the same phase", { board: [land("R")], steps: [{ cost: c(0, ["R"]), creates: [{ kinds: [], temporary: true, source: { colours: ["R"], amount: 1, triggered: true } }, { kinds: [], temporary: true, source: { colours: ["R"], amount: 1, triggered: true } }] }, { cost: c(2) }], holdUp: 0 }, true],
    ["...but not in the next phase: it is gone", { board: [land("R")], steps: [{ cost: c(0, ["R"]), creates: [{ kinds: [], temporary: true, source: { colours: ["R"], amount: 1, triggered: true } }, { kinds: [], temporary: true, source: { colours: ["R"], amount: 1, triggered: true } }] }, { cost: c(2), phase: 1 }], holdUp: 0 }, false],
    ["three Wastes and a Monument cast for {2}: the third Waste, tapped after it, makes two", { board: [land("C"), land("C"), land("C")], steps: [{ cost: c(2), creates: [monument] }, { cost: c(2) }], holdUp: 0 }, true],
    ["a bonus on a source that waits: {1} first, then four {1}", { board: [land("C"), land("C"), land("C")], steps: [{ cost: c(1), creates: [monument] }, { cost: c(4) }], holdUp: 0 }, true],
    ["...five is one too many", { board: [land("C"), land("C"), land("C")], steps: [{ cost: c(1), creates: [monument] }, { cost: c(5) }], holdUp: 0 }, false],
  ];
  test.each(cases)("%s", (_name, t, want) => {
    expect(agree(t)).toEqual({ ref: want, pool: want });
  });
  test("25 Wastes and a Monument: one option per source, one matching, whatever the count", () => {
    const board = Array.from({ length: 25 }, () => land("C"));
    const t0 = performance.now();
    const p = (n: number) => { const l = toPool({ board, steps: [{ cost: c(5), creates: [monument] }, { cost: c(n) }], holdUp: 0 }); return poolPayable(l.steps, l.hold); };
    expect([p(40), p(41)]).toEqual([true, false]);
    expect(performance.now() - t0).toBeLessThan(500);
  });
});

// THE VALUE-MAX CHOICE AGAINST ITS BRUTE FORCE (owner 2026-12-05). A random small hand on a random small board: the simulation's choice (`choosePlain`, with the pool checker as its payability and `orderedPayable`'s orders) and the reference's
// (`referenceBestPlain`: every subset, every order, the reference model, its own comparison) must be the same set.
describe("the plain choice, paid by the pool, agrees with the brute-force best set", () => {
  const pickFrom = <T,>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
  const hand = (r: () => number): { board: RefPermanent[]; holdUp: number; cards: RefHandCard[] } => {
    const board: RefPermanent[] = [];
    for (let k = 0, n = 2 + Math.floor(r() * 4); k < n; k++) {
      const x = r();
      const cols: Mana[] = [pickFrom(r, MANAS)];
      if (r() < 0.25) cols.push(pickFrom(r, MANAS));
      const source: RefSource = { colours: [...new Set(cols)], amount: r() < 0.8 ? 1 : 2 };
      if (x < 0.15) source.amountGate = { gate: { kind: "creature", need: 1 + Math.floor(r() * 2) }, amount: source.amount + 1 };
      board.push({ kinds: [x < 0.3 ? "creature" : "land"], source });
    }
    const cards: RefHandCard[] = [];
    const nSpells = 1 + Math.floor(r() * 3);
    for (let i = 0; i < nSpells; i++) {
      const pips = Array.from({ length: Math.floor(r() * 3) }, () => [pickFrom(r, MANAS)]);
      const generic = pips.length === 0 ? 1 + Math.floor(r() * 3) : Math.floor(r() * 3);
      const cost: RefCost = { generic, pips };
      const creates: RefPermanent[] | undefined = r() < 0.25 ? [r() < 0.5 ? { kinds: ["creature"] } : { kinds: ["creature"], source: { colours: [pickFrom(r, MANAS)], amount: 1 } }] : undefined;
      cards.push({ i: cards.length, mv: generic + pips.length, cost, ...(creates ? { creates } : {}) });
    }
    for (let k = 0, n = Math.floor(r() * 3); k < n; k++) {
      const pips = r() < 0.7 ? [[pickFrom(r, MANAS)]] : [];
      const generic = pips.length === 0 ? 1 : 0;
      const mv = generic + pips.length;
      const adds = Array.from({ length: mv + 1 + Math.floor(r() * 2) }, () => pickFrom(r, MANAS));
      cards.push({ i: cards.length, mv, cost: { generic, pips }, ritual: adds });
    }
    // The indices are a shuffle of the hand: the tie-break reads them.
    const perm = cards.map((_, i) => i).sort(() => r() - 0.5);
    return { board, holdUp: r() < 0.7 ? 0 : 1, cards: cards.map((c, k) => ({ ...c, i: perm[k]! })) };
  };
  /** The simulation's side: the pool checker's answer to "is this set payable in some order", through the same `orderedPayable` the goldfish calls. */
  const simChoice = (h: { board: RefPermanent[]; holdUp: number; cards: RefHandCard[] }): { rituals: number[]; spells: number[]; total: number } => {
    const byIdx = new Map(h.cards.map((c) => [c.i, c] as const));
    const stepOf = (c: RefHandCard): RefStep => ({ cost: c.cost, ...(c.ritual ? { creates: c.ritual.map((m): RefPermanent => ({ kinds: [], temporary: true, source: { colours: [m], amount: 1, triggered: true } })) } : c.creates ? { creates: c.creates } : {}) });
    const payable = (rituals: readonly number[], spells: readonly number[]): boolean => {
      const items = [...rituals.map((i) => ({ i, ritual: true, helps: false })), ...spells.map((i) => ({ i, ritual: false, helps: byIdx.get(i)!.creates !== undefined }))];
      const ledgerOf = (order: readonly { i: number }[]): boolean => { const l = toPool({ board: h.board, steps: order.map((x) => stepOf(byIdx.get(x.i)!)), holdUp: h.holdUp }); return poolPayable(l.steps, l.hold); };
      // The relaxation as the simulation builds it: every step paid against the board after every cast, every ritual's mana born at once (here: the reference's own translation of a turn whose steps all come after the creations).
      const relaxed = (set: readonly { i: number }[]): boolean => {
        const creations = set.flatMap((x) => { const c = byIdx.get(x.i)!; return c.ritual ? c.ritual.map((m): RefPermanent => ({ kinds: [], temporary: true, source: { colours: [m], amount: 1, triggered: true } })) : c.creates ?? []; });
        const l = toPool({ board: [...h.board, ...creations], steps: set.map((x) => ({ cost: byIdx.get(x.i)!.cost })), holdUp: h.holdUp });
        return poolPayable(l.steps, l.hold);
      };
      return orderedPayable(items, ledgerOf, relaxed) !== null;
    };
    const spells = h.cards.filter((c) => c.ritual === undefined).map((c) => ({ i: c.i, mv: c.mv, helps: c.creates !== undefined }));
    const rituals = h.cards.filter((c) => c.ritual !== undefined && c.ritual.length > c.mv).map((c) => ({ i: c.i, gain: c.ritual!.length - c.mv }));
    // The most mana the turn can ever make: every source at its best, a gate counted as met, every card's creations counted, the hold-up off.
    const all = [...h.board, ...h.cards.flatMap((c) => c.creates ?? [])];
    const mana = all.reduce((n, p) => n + (p.source && p.source.sick !== true ? Math.max(p.source.amount, p.source.amountGate?.amount ?? 0) : 0), 0) - h.holdUp;
    return choosePlain(spells, rituals, mana, payable);
  };
  const N = 40;
  for (let part = 0; part < 2; part++) {
    test(`random hands, part ${part + 1} of 2 (${N} hands)`, () => {
      const r = rng(0xc0ffee + part * 104729);
      const bad: string[] = [];
      let ritualWins = 0, nonEmpty = 0;
      for (let n = 0; n < N; n++) {
        const h = hand(r);
        const want = referenceBestPlain(h.board, h.holdUp, h.cards);
        const got = simChoice(h);
        if (want.total > 0) nonEmpty++;
        if (want.rituals.length > 0) ritualWins++;
        if (JSON.stringify(want) !== JSON.stringify(got)) bad.push(JSON.stringify({ want, got, h }));
      }
      expect(bad.slice(0, 2)).toEqual([]);
      expect(nonEmpty).toBeGreaterThan(N * 0.3);
      expect(ritualWins).toBeGreaterThan(0);
    }, 300_000);
  }
});

// PROVEN PAYMENTS (Amendment 5 of #2001): with `plan` on, a "payable" answer also returns the payment it found, and the answer is the one it gives with `plan` off. An independent replay (`pay-replay.ts`, no shared code) checks the payment; a plan the replay
// accepts is a payment the REFERENCE model (explicit taps, explicit pool) can also make, so the turn is payable there.
describe("the plan option: the verdict is unchanged, and an accepted plan is a payment the reference makes", () => {
  test("plan on equals plan off, every plan is accepted by the replay, and an accepted plan implies referencePayable (fuzz)", () => {
    const r = rng(0xBEEF5);
    let yes = 0, carried = 0, reserved = 0, noType = 0;
    const bad: string[] = [];
    for (let i = 0; i < 2500; i++) {
      const t = randomTurn(r, i % 2 === 1);
      const l = toPool(t);
      const off = poolPayable(l.steps, l.hold);
      const o: { out?: Plan } = {};
      const on = poolPayable(l.steps, l.hold, { plan: o });
      if (on !== off) { bad.push(`verdict ${JSON.stringify({ on, off, l })}`); continue; }
      if (!on) { if (o.out !== undefined) bad.push("a plan for a no"); continue; }
      yes++;
      if (o.out === undefined) { bad.push(`no plan for a yes ${JSON.stringify(l)}`); continue; }
      const rep = replayPlan(l.steps, l.hold, o.out);
      if (rep.bad !== undefined) { bad.push(`replay refused ${rep.bad} ${JSON.stringify({ l, plan: o.out })}`); continue; }
      if (rep.carried > 0) carried++;
      if (o.out.reserve.length > 0) reserved++;
      // A unit of NO TYPE (a colour-mask-0 source, owner ruling 2026-12-09) paid a pip: the generator must keep reaching the case.
      if (o.out.taps.some((x) => x.units.some((u) => u.colour === 0))) noType++;
      if (!referencePayable(t)) bad.push(`accepted plan but the reference says no ${JSON.stringify({ t, plan: o.out })}`);
    }
    expect(bad.slice(0, 2)).toEqual([]);
    expect(yes).toBeGreaterThan(500);
    expect(carried).toBeGreaterThan(50);
    expect(reserved).toBeGreaterThan(50);
    expect(noType).toBeGreaterThan(20);
  }, 240_000);
});

// THE BOARD-LEVEL EXPLICIT-TAP REFERENCE (`pay-reference-board.ts`, the instrument's item (f) sample) is pinned to `pay-reference.ts`: on every random turn, translated to the boards the engine asks about, it answers as `referencePayable` does (when it decides).
describe("the board-level reference answers as the turn-level reference does", () => {
  test("refNaive and refSym equal referencePayable on random turns", () => {
    const r = rng(0xB0A2D);
    let decided = 0, yes = 0, symDecided = 0;
    const bad: string[] = [];
    for (let i = 0; i < 400; i++) {
      const t = randomTurn(r, i % 2 === 1);
      const l = toPool(t);
      const want = referencePayable(t);
      const n = refNaive(l.steps, l.hold, 3_000_000, 5000);
      if (n.ok !== undefined) { decided++; if (n.ok) yes++; if (n.ok !== want) bad.push(`naive ${JSON.stringify({ t, n })}`); }
      const s = refSym(l.steps, l.hold, 3_000_000, 5000);
      if (s.ok !== undefined) { symDecided++; if (s.ok !== want) bad.push(`sym ${JSON.stringify({ t, s })}`); }
    }
    expect(bad.slice(0, 2)).toEqual([]);
    expect(decided).toBeGreaterThan(300);
    expect(symDecided).toBeGreaterThan(300);
    expect(yes).toBeGreaterThan(50);
  }, 240_000);
});
