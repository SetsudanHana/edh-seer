import { describe, expect, test } from "vitest";
import { turnPayable, type PayBonus, type PayOpts, type PaySource, type PayStep } from "./pay-ledger.js";
import { referenceBestPlain, referencePayable, type Mana, type RefCost, type RefHandCard, type RefPermanent, type RefSource, type RefStep, type RefTurn } from "./pay-reference.js";
import { choosePlain, orderedPayable } from "./plain-choice.js";
import { colorMask } from "../goldfish.js";

// THE LEDGER AGAINST THE REFERENCE MODEL (`pay-reference.ts`): random small boards, random sequences of payments, the same question asked of both. The reference follows the rules step by step with an exhaustive search and shares
// no code with the ledger; this file is the only thing that translates one into the other, and it does only what the simulation's turn loop does at each payment: read the board as it then stands.
const BIT: Record<Mana, number> = { W: 1, U: 2, B: 4, R: 8, G: 16, C: 32 };
const maskOf = (ms: readonly Mana[]): number => ms.reduce((a, m) => a | BIT[m], 0);

/** The ledger's input for a reference turn: for each step the board as it stood when the step was paid, from the board's own rules. */
export function toLedger(t: RefTurn): { steps: PayStep[]; hold: { board: PaySource[]; mana: number } } {
  const all: RefPermanent[] = [...t.board];
  const presentAt: number[] = [];
  for (const s of t.steps) { presentAt.push(all.length); all.push(...(s.creates ?? [])); }
  presentAt.push(all.length);
  const boardAt = (n: number, hold = false): PaySource[] => {
    const board = all.slice(0, n);
    const count = (kind: string): number => board.filter((p) => p.kinds.includes(kind)).length;
    const out: PaySource[] = [];
    board.forEach((p, k) => {
      const s = p.source;
      if (!s || s.sick || (hold && p.temporary)) return;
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
    steps: t.steps.map((s, i) => ({ board: boardAt(presentAt[i]!), pips: [...s.cost.pips.map(maskOf), ...Array.from({ length: s.cost.generic }, () => "any" as const)] })),
    hold: { board: boardAt(all.length, true), mana: t.holdUp },
  };
}

const agree = (t: RefTurn, opts?: PayOpts): { ref: boolean; led: boolean } => {
  const l = toLedger(t);
  return { ref: referencePayable(t), led: turnPayable(l.steps, l.hold, opts) };
};

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

const MANAS: readonly Mana[] = ["W", "U", "B", "R", "G", "C"];
const KINDS = ["creature", "artifact", "land"] as const;

/** A random turn: up to ~8 sources of one to three mana in mixed colour sets, with bonuses, board-count gates, sources made by earlier steps, fetched lands, a hold-up, and one to five payments. */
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
  // Interchangeable sources (a row of Wastes): the ledger's classes. The reference is exponential in the sources there are, so the row is cut to keep the whole turn at ten.
  const total = board.concat(steps.flatMap((x) => x.creates ?? [])).filter((p) => p.source).length;
  if (r() < 0.3) { const srcs = board.filter((p) => p.source); if (srcs.length > 0) { const p = pick(srcs); for (let k = Math.min(1 + Math.floor(r() * 4), 10 - total); k > 0; k--) board.push({ ...p }); } }
  return { board, steps, holdUp: r() < 0.6 ? 0 : 1 + Math.floor(r() * 2) };
}

describe("the ledger agrees with the reference model", () => {
  test("the constants and the translation: colourless is the sixth bit", () => {
    expect(colorMask(["C"])).toBe(BIT.C);
    for (const m of MANAS) expect(colorMask([m])).toBe(BIT[m]);
  });
  const N = 2500;
  for (let part = 0; part < 8; part++) {
    test(`random turns, part ${part + 1} of 8 (${N} instances)`, () => {
      const r = rng(0x5eed + part * 7919);
      let yes = 0;
      const bad: string[] = [];
      for (let i = 0; i < N; i++) {
        const t = randomTurn(r);
        const { ref, led } = agree(t);
        if (ref) yes++;
        if (ref !== led) bad.push(JSON.stringify({ ref, led, t }));
      }
      expect(bad.slice(0, 2)).toEqual([]);
      // The instances are neither all payable nor all not: the agreement means something.
      expect(yes).toBeGreaterThan(N * 0.2);
      expect(yes).toBeLessThan(N * 0.95);
    }, 120_000);
  }
});

// THE LEDGER'S OTHER DECIDERS, forced: with no search budget the exact DP decides every multi-unit turn; with the DP's cap at 0 as well, the count check and the last-resort (unbounded) search decide. Pips here take up to three colours.
describe("the ledger's fallbacks agree with the reference model", () => {
  const N = 1500;
  const modes: [string, PayOpts][] = [["budget 0 (exact DP)", { budget: 0 }], ["budget 0, DP cap 0 (count check, last-resort search)", { budget: 0, dpMaxStates: 0 }], ["budget 0, dominance cut on every DP stage", { budget: 0, dpPruneFrom: 0 }]];
  for (const [name, opts] of modes) for (let part = 0; part < 2; part++) {
    test(`${name}, part ${part + 1} of 2 (${N} instances)`, () => {
      const r = rng(0xfa11 + part * 104729);
      const bad: string[] = [];
      let yes = 0;
      for (let i = 0; i < N; i++) {
        const t = randomTurn(r, true);
        const { ref, led } = agree(t, opts);
        if (ref) yes++;
        if (ref !== led) bad.push(JSON.stringify({ ref, led, t }));
      }
      expect(bad.slice(0, 2)).toEqual([]);
      expect(yes).toBeGreaterThan(N * 0.1);
      expect(yes).toBeLessThan(N * 0.95);
    }, 120_000);
  }
});

// THE REVIEW'S CASES, as turns: each asked of both models, and against the answer worked out by hand.
describe("the review's cases", () => {
  const land = (...m: Mana[]): RefPermanent => ({ kinds: ["land"], source: { colours: m, amount: 1 } });
  const ring: RefPermanent = { kinds: ["artifact"], source: { colours: ["C"], amount: 2 } };
  const monument: RefPermanent = { kinds: ["artifact"], bonus: { need: "colourless", colours: ["C"] } };
  const c = (generic: number, ...pips: Mana[][]) => ({ generic, pips });
  const creature = (): RefPermanent => ({ kinds: ["creature"] });
  const leafkin: RefPermanent = { kinds: ["creature"], source: { colours: ["G"], amount: 1, amountGate: { gate: { kind: "creature", need: 3 }, amount: 2 } } };
  const cases: [string, RefTurn, boolean][] = [
    ["ritual: a Mountain pays {R} for the ritual, whose {R}{R} pay a {2} spell", { board: [land("R")], steps: [{ cost: c(0, ["R"]), creates: [{ kinds: [], temporary: true, source: { colours: ["R"], amount: 1, triggered: true } }, { kinds: [], temporary: true, source: { colours: ["R"], amount: 1, triggered: true } }] }, { cost: c(2) }], holdUp: 0 }, true],
    ["ritual: the same with a {3} spell: the ritual's mana cannot pay for the ritual", { board: [land("R")], steps: [{ cost: c(0, ["R"]), creates: [{ kinds: [], temporary: true, source: { colours: ["R"], amount: 1, triggered: true } }, { kinds: [], temporary: true, source: { colours: ["R"], amount: 1, triggered: true } }] }, { cost: c(3) }], holdUp: 0 }, false],
    ["ritual: its mana is gone by the end of the turn, so it does not hold up mana", { board: [land("R")], steps: [{ cost: c(0, ["R"]), creates: [{ kinds: [], temporary: true, source: { colours: ["R"], amount: 1, triggered: true } }, { kinds: [], temporary: true, source: { colours: ["R"], amount: 1, triggered: true } }] }, { cost: c(1) }], holdUp: 1 }, false],
    ["Sol Ring pays for {G} and itself off one Forest", { board: [land("G")], steps: [{ cost: c(1), creates: [ring] }, { cost: c(0, ["G"]) }], holdUp: 0 }, false],
    ["the same, the second payment {1}", { board: [land("G")], steps: [{ cost: c(1), creates: [ring] }, { cost: c(1) }], holdUp: 0 }, true],
    ["a fetched land pays for the spell that fetched it", { board: [land("G")], steps: [{ cost: c(0, ["G"], ["G"]), creates: [land("G")] }], holdUp: 0 }, false],
    ["a rock's bonus counts the sources that paid for the bonus card", { board: [land("C"), land("C")], steps: [{ cost: c(2), creates: [monument] }, { cost: c(1) }], holdUp: 0 }, false],
    ["bonusborn: six Islands, a Monument from an earlier turn, Sol Ring {1}, then {U}x6", { board: [...Array.from({ length: 6 }, () => land("U")), monument], steps: [{ cost: c(1), creates: [ring] }, { cost: c(0, ["U"], ["U"], ["U"], ["U"], ["U"], ["U"]) }], holdUp: 0 }, false],
    ["leafkin: Forest, 3 Islands, Leafkin, a creature; Bear {G}{G} then Elk {2}{G}", { board: [land("G"), land("U"), land("U"), land("U"), leafkin, creature()], steps: [{ cost: c(0, ["G"], ["G"]), creates: [creature()] }, { cost: c(2, ["G"]) }], holdUp: 0 }, false],
    ["hold: Forest, Forest, a three-mana source; pay {G}{G}{1}, hold 2", { board: [land("G"), land("G"), { kinds: ["artifact"], source: { colours: ["C"], amount: 3 } }], steps: [{ cost: c(1, ["G"], ["G"]) }], holdUp: 2 }, false],
    ["poison: Island, Rock {G}, Plain {U}: the Rock", { board: [land("U")], steps: [{ cost: c(0, ["G"]), creates: [{ kinds: ["artifact"], source: { colours: ["C"], amount: 1 } }] }], holdUp: 0 }, false],
    ["burst: Wastes, Island, two Rock {U}, commander {U}", { board: [land("C"), land("U")], steps: [{ cost: c(0, ["U"]), creates: [{ kinds: ["artifact"], source: { colours: ["C"], amount: 1 } }] }, { cost: c(0, ["U"]), creates: [{ kinds: ["artifact"], source: { colours: ["C"], amount: 1 } }] }, { cost: c(0, ["U"]) }], holdUp: 0 }, false],
    ["activation {3}{U} on four Mountains", { board: Array.from({ length: 4 }, () => land("R")), steps: [{ cost: c(3, ["U"]) }], holdUp: 0 }, false],
  ];
  test.each(cases)("%s", (_name, t, want) => {
    const r = agree(t);
    expect(r).toEqual({ ref: want, led: want });
  });
  test("25 Wastes and a Monument: no limit on tied sources, and the answer is the reference's rule (5, then 20 Wastes of two)", () => {
    const board = Array.from({ length: 25 }, () => land("C"));
    const t0 = performance.now();
    const ok = turnPayable(toLedger({ board, steps: [{ cost: c(5), creates: [monument] }, { cost: c(40) }], holdUp: 0 }).steps, { board: [], mana: 0 });
    const no = turnPayable(toLedger({ board, steps: [{ cost: c(5), creates: [monument] }, { cost: c(41) }], holdUp: 0 }).steps, { board: [], mana: 0 });
    expect([ok, no]).toEqual([true, false]);
    expect(performance.now() - t0).toBeLessThan(500);
  });
});

// THE VALUE-MAX CHOICE AGAINST ITS BRUTE FORCE (owner 2026-12-05). A random small hand on a random small board: the simulation's choice (`choosePlain`, with the ledger as its payability and `orderedPayable`'s orders) and the reference's
// (`referenceBestPlain`: every subset, every order, the reference model, its own comparison) must be the same set.
describe("the plain choice agrees with the brute-force best set", () => {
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
  /** The simulation's side: the ledger's answer to "is this set payable in some order", through the same `orderedPayable` the goldfish calls. */
  const simChoice = (h: { board: RefPermanent[]; holdUp: number; cards: RefHandCard[] }): { rituals: number[]; spells: number[]; total: number } => {
    const byIdx = new Map(h.cards.map((c) => [c.i, c] as const));
    const stepOf = (c: RefHandCard): RefStep => ({ cost: c.cost, ...(c.ritual ? { creates: c.ritual.map((m): RefPermanent => ({ kinds: [], temporary: true, source: { colours: [m], amount: 1, triggered: true } })) } : c.creates ? { creates: c.creates } : {}) });
    const payable = (rituals: readonly number[], spells: readonly number[]): boolean => {
      const items = [...rituals.map((i) => ({ i, ritual: true, helps: false })), ...spells.map((i) => ({ i, ritual: false, helps: byIdx.get(i)!.creates !== undefined }))];
      const ledgerOf = (order: readonly { i: number }[]): boolean => { const l = toLedger({ board: h.board, steps: order.map((x) => stepOf(byIdx.get(x.i)!)), holdUp: h.holdUp }); return turnPayable(l.steps, l.hold); };
      // The relaxation as the simulation builds it: every step paid against the board after every cast, every ritual's mana born at once (here: the reference's own translation of a turn whose steps all come after the creations).
      const relaxed = (set: readonly { i: number }[]): boolean => {
        const creations = set.flatMap((x) => { const c = byIdx.get(x.i)!; return c.ritual ? c.ritual.map((m): RefPermanent => ({ kinds: [], temporary: true, source: { colours: [m], amount: 1, triggered: true } })) : c.creates ?? []; });
        const l = toLedger({ board: [...h.board, ...creations], steps: set.map((x) => ({ cost: byIdx.get(x.i)!.cost })), holdUp: h.holdUp });
        return turnPayable(l.steps, l.hold);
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
  const N = 500;
  for (let part = 0; part < 4; part++) {
    test(`random hands, part ${part + 1} of 4 (${N} hands)`, () => {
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
