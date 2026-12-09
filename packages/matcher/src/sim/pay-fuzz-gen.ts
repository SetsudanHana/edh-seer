import { type PoolStep } from "./pay-pool.js";
import { type PayBonus, type PaySource } from "./pay-ledger.js";
import { type Mana, type RefPermanent, type RefSource, type RefStep, type RefTurn } from "./pay-reference.js";

// THE RANDOM TURNS of the pool fuzz (`pay-fuzz.test.ts`, `pay-replay.test.ts`, the engine fault tests): a generator and its translation to the checker's input. Not a test file, so importing it registers no tests.
export const BIT: Record<Mana, number> = { W: 1, U: 2, B: 4, R: 8, G: 16, C: 32 };
export const maskOf = (ms: readonly Mana[]): number => ms.reduce((a, m) => a | BIT[m], 0);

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


export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}


export const MANAS: readonly Mana[] = ["W", "U", "B", "R", "G", "C"];
const KINDS = ["creature", "artifact", "land"] as const;
/** A random turn in one to three phases: up to ~8 sources of one to three mana in mixed colour sets, with bonuses, board-count gates, sources made by earlier steps, fetched lands, a hold-up, and one to five payments. */
/** How many generated turns carry the {C}-or-colour source, its colourless bonus and a hold-up (read by a test: the generator must reach the case). */
export const filterHoldHits = { n: 0 };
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
    // Now and then a source with no colours at all: its mana is of NO type (owner 2026-12-09), payable into generic only.
    const source: RefSource = { colours: r() < 0.06 ? [] : colours(2), amount };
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

