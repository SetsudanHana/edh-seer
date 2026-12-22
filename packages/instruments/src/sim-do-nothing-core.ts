/** THE DO-NOTHING FALSIFIER'S PURE HALF (rebuild unit 4.4, #1971; spec D1 3.4 F3 and 3.7 F3's shared definition). No Mongo, no Node import except in the instrument itself.
 *
 *  F3 (identity, per game, zero tolerance): in every game-turn, nothing payable means the turn is do-nothing; the three series are exclusive (one code per game-turn) and `nothingPayable + onlyHeldPayable + residual` is the do-nothing count; and in aggregate do-nothing(T) >= 1 - P(any payable at T).
 *  Beside it: the residual split into commander-only and OTHER (a policy gap: named by deck, turn and card), and the mean share of each series at T4 and T8 as context. */
import { simulateCanonical, type SimEntryResult } from "@edh-seer/matcher/sim-entry";
import { answerNames } from "@edh-seer/matcher/sim-held-answers";
import { holdIdentityViolations, type IdentityReport } from "@edh-seer/matcher/sim-hold-identity";
import type { DeckInputs } from "./sim-frozen-equality-core.js";

export type { DeckInputs };
export const ARMS = [{ name: "greedy", holdUp: 0 }, { name: "holdUp", holdUp: "held" }] as const;
export type Arm = (typeof ARMS)[number];
export const TURNS = 10;
export const TRIALS = 2000;
export const CONTEXT_TURNS = [4, 8] as const;

/** The entry's own call, with the per-game codes. */
export function entryRun(deck: DeckInputs, arm: Arm, trials: number, turns: number): SimEntryResult {
  const held = answerNames([...deck.commanders, ...deck.library]);
  return simulateCanonical(deck.commanders, deck.library, { trials, turns, holdUp: arm.holdUp, answers: held.answers, protection: held.protection, doNothing: "perGame" });
}

/** What one deck and arm report. `other` aggregates the policy gaps: how many games, per (turn, card). */
export interface DnReport {
  deck: string; arm: string; trials: number; turns: number; gameTurns: number;
  violations: number; firstViolation?: string;
  /** Per turn: games in series (a), (b), (c), and the part of (c) where the commander is the only payable thing that is not held. */
  a: number[]; b: number[]; c: number[]; commanderOnly: number[];
  other: { turn: number; card: string; games: number }[];
}

/** The F3 checks over one run's per-game codes. Every violation counts; the first is named. */
export function identityViolations(r: SimEntryResult["result"], trials: number, turns: number): { violations: number; first?: string } {
  const dn = r.doNothing, codes = r.doNothingGames, pay = r.doNothingPayable;
  if (!dn || !codes || !pay || codes.length !== turns || pay.length !== turns) throw new Error("the entry returned no per-game do-nothing codes");
  let violations = 0;
  let first: string | undefined;
  const bad = (msg: string): void => { violations++; first ??= msg; };
  for (let T = 1; T <= turns; T++) {
    const cs = codes[T - 1]!, ps = pay[T - 1]!;
    if (cs.length !== trials || ps.length !== trials) { bad(`T${T}: ${cs.length} codes and ${ps.length} payable flags for ${trials} games`); continue; }
    const n = [0, 0, 0, 0];
    let anyPay = 0;
    for (let k = 0; k < trials; k++) {
      const code = cs[k]!, p = ps[k]!;
      if (!(code === 0 || code === 1 || code === 2 || code === 3)) { bad(`game ${k} T${T}: code ${code}`); continue; }
      n[code]!++;
      anyPay += p;
      if (p === 0 && code === 0) bad(`game ${k} T${T}: nothing payable but a spell was cast or an ability activated`);
      if (p === 1 && code === 1) bad(`game ${k} T${T}: something payable but the turn is in series (a)`);
      if (p === 0 && (code === 2 || code === 3)) bad(`game ${k} T${T}: nothing payable but the turn is in series ${code === 2 ? "(b)" : "(c)"}`);
    }
    if (n[1] !== dn.nothingPayable[T - 1] || n[2] !== dn.onlyHeldPayable[T - 1] || n[3] !== dn.residual[T - 1]) bad(`T${T}: the counts ${dn.nothingPayable[T - 1]}/${dn.onlyHeldPayable[T - 1]}/${dn.residual[T - 1]} are not the codes' ${n[1]}/${n[2]}/${n[3]}`);
    const doNothing = trials - n[0]!;
    if (dn.nothingPayable[T - 1]! + dn.onlyHeldPayable[T - 1]! + dn.residual[T - 1]! !== doNothing) bad(`T${T}: a + b + c is not the do-nothing count ${doNothing}`);
    if (doNothing < trials - anyPay) bad(`T${T}: do-nothing ${doNothing} is below 1 - P(any payable) = ${trials - anyPay} of ${trials}`);
  }
  return first === undefined ? { violations } : { violations, first };
}

/** One deck, one arm. `run` is the simulation call, replaceable by a test. */
export function dnCheck(deck: DeckInputs, arm: Arm, trials = TRIALS, turns = TURNS, run: (d: DeckInputs, a: Arm, t: number, n: number) => SimEntryResult["result"] = (d, a, t, n) => entryRun(d, a, t, n).result): DnReport {
  const r = run(deck, arm, trials, turns);
  const v = identityViolations(r, trials, turns);
  const seen = new Map<string, number>();
  for (const o of r.doNothingOther ?? []) for (const card of new Set(o.cards)) { const k = `${o.turn}\t${card}`; seen.set(k, (seen.get(k) ?? 0) + 1); }
  const other = [...seen].map(([k, games]) => { const [turn, card] = k.split("\t"); return { turn: Number(turn), card: card!, games }; }).sort((x, y) => x.turn - y.turn || (x.card < y.card ? -1 : 1));
  const dn = r.doNothing!;
  return { deck: deck.id, arm: arm.name, trials, turns, gameTurns: trials * turns, violations: v.violations, ...(v.first ? { firstViolation: v.first } : {}), a: dn.nothingPayable, b: dn.onlyHeldPayable, c: dn.residual, commanderOnly: dn.residualCommander, other };
}

export interface DnSummary {
  deckArms: number; gameTurns: number; violations: number;
  residual: number; commanderOnly: number; otherResidual: number;
  /** Mean over deck-arms of the share of games (of all `trials`) in each series, at the context turns, per arm. */
  context: { arm: string; turn: number; a: number; b: number; c: number }[];
  others: { deck: string; arm: string; turn: number; card: string; games: number }[];
  ok: boolean; lines: string[];
}

export function summarise(reports: readonly DnReport[]): DnSummary {
  const violations = reports.reduce((n, r) => n + r.violations, 0);
  const sum = (f: (r: DnReport) => number[]): number => reports.reduce((n, r) => n + f(r).reduce((x, y) => x + y, 0), 0);
  const residual = sum((r) => r.c), commanderOnly = sum((r) => r.commanderOnly);
  const others = reports.flatMap((r) => r.other.map((o) => ({ deck: r.deck, arm: r.arm, ...o })));
  const context: DnSummary["context"] = [];
  for (const arm of new Set(reports.map((r) => r.arm))) for (const turn of CONTEXT_TURNS) {
    const rs = reports.filter((r) => r.arm === arm && r.turns >= turn);
    if (rs.length === 0) continue;
    const mean = (f: (r: DnReport) => number[]): number => rs.reduce((n, r) => n + f(r)[turn - 1]! / r.trials, 0) / rs.length;
    context.push({ arm, turn, a: mean((r) => r.a), b: mean((r) => r.b), c: mean((r) => r.c) });
  }
  const gameTurns = reports.reduce((n, r) => n + r.gameTurns, 0);
  const lines = [
    `F3: ${reports.length} deck-arms, ${gameTurns} game-turns checked; violations: ${violations}`,
    ...reports.filter((r) => r.violations > 0).map((r) => `  VIOLATION ${r.deck} [${r.arm}]: ${r.violations}; first ${r.firstViolation}`),
    `residual (c): ${residual} game-turns; commander only: ${commanderOnly}; other: ${residual - commanderOnly}`,
    `other residual, by deck, turn and card (${others.length} cells):`,
    ...others.map((o) => `  ${o.deck} [${o.arm}] T${o.turn} ${o.card}: ${o.games} game(s)`),
    "context, the mean share of games per deck-arm (a) nothing payable, (b) only held payable, (c) residual:",
    ...context.map((x) => `  ${x.arm} T${x.turn}: a ${(100 * x.a).toFixed(1)}%  b ${(100 * x.b).toFixed(1)}%  c ${(100 * x.c).toFixed(1)}%`),
  ];
  return { deckArms: reports.length, gameTurns, violations, residual, commanderOnly, otherResidual: residual - commanderOnly, context, others, ok: reports.length > 0 && violations === 0, lines };
}

// ---- THE PER-GAME IDENTITY OF THE HOLD-UP ARM (H1; spec 2.7 and 6.1, D1 3.4 F1 re-derived; owner r4 F11) ------------------------------------------------------------------

/** One deck: the greedy arm and the hold-up arm (`"held"`) with every per-game counter on, the two records compared game by game on every turn before the first turn a held instant is in hand (`holdIdentityViolations`). Zero tolerance. */
export interface IdentityRow {
  deck: string; trials: number; turns: number; violations: number; firstViolation?: string; compared: number;
  /** Games with no held instant in hand on any turn through the horizon: their WHOLE record was compared. */
  wholeRecordGames: number;
  /** Games whose first held turn is T: `firstHeld[T - 1]`, T = 1..turns; the rest are `wholeRecordGames`. */
  firstHeld: number[];
  /** Per turn, games whose turn the hold-up arm counted under-reserved (a held instant in hand, none payable). */
  underReserved: number[];
}

export function identityRun(deck: DeckInputs, trials = TRIALS, turns = TURNS, run: (d: DeckInputs, holdUp: 0 | "held", t: number, n: number) => SimEntryResult["result"] = (d, h, t, n) => {
  const held = answerNames([...d.commanders, ...d.library]);
  return simulateCanonical(d.commanders, d.library, { trials: t, turns: n, holdUp: h, answers: held.answers, protection: held.protection, doNothing: "perGame", cardsAvailable: "perGame", heldManaUp: "perGame", landsInHand: "perGame", ...(castTriggerMana ? { castTriggerMana: true } : {}), ...(scalingLiteral ? { scalingLiteral: true } : {}) }).result;
}, castTriggerMana = false, scalingLiteral = false): IdentityRow {
  const g = run(deck, 0, trials, turns), h = run(deck, "held", trials, turns);
  const r: IdentityReport = holdIdentityViolations(g as never, h as never, trials, turns);
  const firstHeld = Array<number>(turns).fill(0);
  for (const f of h.firstHeldSeen ?? []) if (f > 0) firstHeld[f - 1]!++;
  return { deck: deck.id, trials, turns, violations: r.violations, ...(r.first ? { firstViolation: r.first } : {}), compared: r.compared, wholeRecordGames: r.wholeRecordGames, firstHeld, underReserved: h.underReserved ?? [] };
}

export function summariseIdentity(rows: readonly IdentityRow[]): { ok: boolean; lines: string[] } {
  const violations = rows.reduce((n, r) => n + r.violations, 0);
  const noHeld = rows.filter((r) => r.wholeRecordGames === r.trials);
  const lines = [
    `identity: ${rows.length} decks, ${rows.reduce((n, r) => n + r.compared, 0)} per-game record cells compared (greedy against hold-up, every turn before the first held instant in hand); violations: ${violations}`,
    ...rows.filter((r) => r.violations > 0).map((r) => `  VIOLATION ${r.deck}: ${r.violations}; first ${r.firstViolation}`),
    `decks with no held instant in any game through the horizon (the whole record compared): ${noHeld.length}`,
    `games compared whole (no held instant ever in hand): ${rows.reduce((n, r) => n + r.wholeRecordGames, 0)} of ${rows.reduce((n, r) => n + r.trials, 0)}`,
  ];
  return { ok: rows.length > 0 && violations === 0, lines };
}
