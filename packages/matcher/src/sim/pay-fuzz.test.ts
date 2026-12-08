import { describe, expect, test } from "vitest";
import { poolPayable, type PoolStep } from "./pay-pool.js";
import { turnPayable, type PayBonus, type PaySource } from "./pay-ledger.js";
import { referenceBestPlain, referencePayable, type Mana, type RefCost, type RefHandCard, type RefPermanent, type RefSource, type RefStep, type RefTurn } from "./pay-reference.js";
import { choosePlain, orderedPayable } from "./plain-choice.js";
import { colorMask } from "../goldfish.js";

// THE POOL CHECKER AGAINST THE REFERENCE MODEL (`pay-reference.ts`; sim event-engine unit E2, CR 106.4 and 500.5): random small boards, random sequences of payments in random phases, the same question asked of both. The reference
// taps sources into an explicit pool step by step, by exhaustive search over every tap and every spend, and never builds a matching; the checker (`pay-pool.ts`) is exact by a matching over units and a choice of option for the sources
// that make several units. This file is the only thing that translates one into the other, and it does only what the simulation's turn loop does at each payment: read the board as it then stands.
const BIT: Record<Mana, number> = { W: 1, U: 2, B: 4, R: 8, G: 16, C: 32 };
const maskOf = (ms: readonly Mana[]): number => ms.reduce((a, m) => a | BIT[m], 0);

/** The checker's input for a reference turn: for each step the board as it stood when the step was paid, from the board's own rules, and the step's phase. A ritual's mana (`temporary`) is on the boards of its own phase only: it is gone when the phase ends. */
export function toPool(t: RefTurn): { steps: PoolStep[]; hold: { board: PaySource[]; mana: number } } {
  const all: RefPermanent[] = [...t.board];
  const bornAt: number[] = all.map(() => -1);
  const presentAt: number[] = [];
  for (const [i, s] of t.steps.entries()) { presentAt.push(all.length); for (const p of s.creates ?? []) { all.push(p); bornAt.push(i); } }
  presentAt.push(all.length);
  const phaseOf = (i: number): number => t.steps[i]?.phase ?? 0;
  const boardAt = (n: number, step: number): PaySource[] => {
    const hold = step === t.steps.length;
    const board = all.slice(0, n);
    const count = (kind: string): number => board.filter((p) => p.kinds.includes(kind)).length;
    const out: PaySource[] = [];
    board.forEach((p, k) => {
      const s = p.source;
      if (!s || s.sick || (hold && p.temporary)) return;
      if (p.temporary && phaseOf(bornAt[k]!) !== phaseOf(step)) return;
      const mana = s.amountGate && count(s.amountGate.gate.kind) >= s.amountGate.gate.need ? Math.max(s.amount, s.amountGate.amount) : s.amount;
      const colours = [...s.colours, ...(s.colourGate && count(s.colourGate.gate.kind) >= s.colourGate.gate.need ? s.colourGate.colours : [])];
      const bonus: PayBonus[] = [];
      if (!s.triggered) for (const b of board) {
        if (!b.bonus) continue;
        if (b.bonus.need === "colourless") bonus.push({ colors: maskOf(b.bonus.colours), ifColourless: true });
        else if (p.kinds.includes(b.bonus.need)) bonus.push({ colors: maskOf(b.bonus.colours), ifColourless: false });
      }
      out.push({ key: String(k), mana, colors: maskOf(colours), ...(bonus.length > 0 ? { bonus } : {}) });
    });
    return out;
  };
  return {
    steps: t.steps.map((s, i) => ({ board: boardAt(presentAt[i]!, i), pips: [...s.cost.pips.map(maskOf), ...Array.from({ length: s.cost.generic }, () => "any" as const)], phase: phaseOf(i) })),
    hold: { board: boardAt(all.length, t.steps.length), mana: t.holdUp },
  };
}

/** `searched`: the turns whose answer needed more than one matching (a source that makes several units AND has a second option: the checker's choice-of-option search ran). */
const searched = { n: 0 };
const agree = (t: RefTurn): { ref: boolean; pool: boolean } => {
  const l = toPool(t);
  const stats = { matchings: 0 };
  const pool = poolPayable(l.steps, l.hold, { stats });
  if (stats.matchings > 1) searched.n++;
  return { ref: referencePayable(t), pool };
};

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

const MANAS: readonly Mana[] = ["W", "U", "B", "R", "G", "C"];
const KINDS = ["creature", "artifact", "land"] as const;

/** A random turn in one to three phases: up to ~8 sources of one to three mana in mixed colour sets, with bonuses, board-count gates, sources made by earlier steps, fetched lands, a hold-up, and one to five payments. */
/** How many generated turns carry the {C}-or-colour source, its colourless bonus and a hold-up (read by a test: the generator must reach the case). */
const filterHoldHits = { n: 0 };
export function randomTurn(r: () => number, widePips = false): RefTurn {
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
  const colours = (maxN: number): Mana[] => {
    const n = 1 + (r() < 0.35 ? Math.floor(r() * maxN) : 0);
    const out: Mana[] = [];
    while (out.length < n) { const m = pick(MANAS); if (!out.includes(m)) out.push(m); }
    return out;
  };
  const gate = (): { kind: string; need: number } => ({ kind: pick(KINDS), need: 1 + Math.floor(r() * 3) });
  const permanent = (): RefPermanent => {
    const kind = pick(KINDS);
    const kinds: string[] = [kind];
    if (kind === "land" && r() < 0.3) kinds.push("land:Forest");
    if (r() < 0.2) kinds.push(pick(KINDS));
    const x = r();
    if (x < 0.1) return { kinds, bonus: { need: pick(["colourless", "colourless", "creature", "land:Forest"] as const), colours: colours(2) } };
    if (x < 0.22) return { kinds }; // a permanent that makes no mana: a creature for a gate
    const amount = r() < 0.6 ? 1 : 1 + Math.floor(r() * 3);
    const source: RefSource = { colours: colours(2), amount };
    if (r() < 0.2) source.amountGate = { gate: gate(), amount: amount + 1 + Math.floor(r() * 2) };
    if (r() < 0.1) source.colourGate = { gate: gate(), colours: colours(1) };
    if (kinds.includes("creature") && r() < 0.35) source.sick = true;
    if (r() < 0.04) source.triggered = true;
    return { kinds, source };
  };
  const board = Array.from({ length: 2 + Math.floor(r() * 6) }, permanent);
  const steps: RefStep[] = [];
  const nSteps = 1 + Math.floor(r() * 4) + (r() < 0.2 ? 1 : 0);
  for (let i = 0; i < nSteps; i++) {
    const generic = Math.floor(r() * 3);
    const pips = Array.from({ length: r() < 0.5 ? 0 : 1 + Math.floor(r() * 2) }, () => colours(widePips ? 2 : 1));
    // A step is a ritual now and then: it adds temporary mana, one source per mana, which is no tap.
    const ritual = r() < 0.12;
    const creates = ritual ? Array.from({ length: 2 + Math.floor(r() * 2) }, (): RefPermanent => ({ kinds: [], temporary: true, source: { colours: [pick(MANAS)], amount: 1, triggered: true } }))
      : r() < 0.5 ? Array.from({ length: 1 + Math.floor(r() * 2) }, permanent) : [];
    steps.push({ cost: { generic, pips }, ...(creates.length > 0 ? { creates } : {}) });
  }
  // Interchangeable sources (a row of Wastes): the checker's classes. The reference is exponential in the sources there are, so the row is cut to keep the whole turn at nine.
  const total = board.concat(steps.flatMap((x) => x.creates ?? [])).filter((p) => p.source).length;
  if (r() < 0.3) { const srcs = board.filter((p) => p.source); if (srcs.length > 0) { const p = pick(srcs); for (let k = Math.min(1 + Math.floor(r() * 4), 9 - total); k > 0; k--) board.push({ ...p }); } }
  // PHASES: the steps are consecutive in a phase, and a new phase starts now and then (a ritual's mana does not cross it).
  let phase = 0;
  for (const s of steps) { if (r() < 0.25) phase++; s.phase = phase; }
  // A source of {C} or another colour beside a colourless-tap bonus, with a hold-up asked: its hold-up variant is the one that makes the most ({C}{C}, not the one {G}).
  const filterHold = r() < 0.12 && board.length + steps.length < 7;
  if (filterHold) board.push({ kinds: ["artifact"], source: { colours: ["C", pick(["G", "U", "R"] as const)], amount: 1 } }, { kinds: ["artifact"], bonus: { need: "colourless", colours: ["C"] } });
  filterHoldHits.n += filterHold ? 1 : 0;
  return { board, steps, holdUp: filterHold ? 1 + Math.floor(r() * 3) : r() < 0.6 ? 0 : 1 + Math.floor(r() * 2) };
}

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
  // THE SELF-TEST OF THE G-MOVE WITNESS (`legacy.ts`, trace `payCheck`): with ONE PHASE PER STEP nothing floats, so the pool answers exactly as the ledger does, on the very same boards, whatever the sources (several units, bonuses, options). A pool/ledger split in a game is EXPLAINED only when this equality holds on that check, so the equality is pinned here on random turns.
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
