/** THE LANDS-IN-HAND FALSIFIERS' PURE HALF (rebuild unit 4.5c, #1979; spec D1 3.7 F2 and F3). No Mongo, no Node import except in the instrument itself.
 *
 *  F2 (conservation, per game-turn, zero tolerance): lands seen = lands in hand + lands played + lands discarded. The hand side is read off the hand itself and the other three off counters kept where each land moves, so the identity is a check, not a restatement.
 *  F3 (identity, zero tolerance): series (a) of the do-nothing counter, in the same run, is exactly the game-turns with no payable card (C(T) = 0), no payable activation and no play. The rest of C(T) = 0 is named: turns where a ritual was cast (a ritual is not payable alone, owner 2026-12-05) and turns where only an activation was payable.
 *  Beside them: the histograms agree with the per-game values, and the never-castable counts add up (3.8). */
import { simulateCanonical, type SimEntryResult } from "@edh-seer/matcher/sim-entry";
import { answerNames } from "@edh-seer/matcher/sim-held-answers";
import type { DeckInputs } from "./sim-frozen-equality-core.js";

export type { DeckInputs };
export const ARMS = [{ name: "greedy", holdUp: 0 }, { name: "holdUp2", holdUp: 2 }] as const;
export type Arm = (typeof ARMS)[number];
export const TURNS = 15;
export const TRIALS = 2000;
export const CONTEXT_TURNS = [4, 8] as const;

/** The entry's own call, with the per-game values of both counters, the do-nothing codes F3 reads, and the never-castable counts. */
export function entryRun(deck: DeckInputs, arm: Arm, trials: number, turns: number): SimEntryResult {
  const held = answerNames([...deck.commanders, ...deck.library]);
  return simulateCanonical(deck.commanders, deck.library, { trials, turns, holdUp: arm.holdUp, answers: held.answers, protection: held.protection, doNothing: "perGame", landsInHand: "perGame", neverCastable: "perGame" });
}

export interface LcReport {
  deck: string; arm: string; trials: number; turns: number; gameTurns: number;
  violations: number; firstViolation?: string;
  /** Per turn, games: C(T) = 0; series (a); C(T) = 0 with a ritual cast; C(T) = 0 with only an activation payable; (the sum of the last three is C(T) = 0, no play, ...). */
  cZero: number[]; seriesA: number[]; ritualPlay: number[]; activationOnly: number[];
  /** Per turn, the mean L(T) and the mean C(T) over games. */
  meanL: number[]; meanC: number[];
  /** Never castable: the cards seen, the cards with at least one game never payable, and the mean number a game ends with. */
  seenCards: number; neverCards: number; meanNever: number;
}

/** The F2, F3 and consistency checks over one run's per-game values. Every violation counts; the first is named. */
export function landsViolations(r: SimEntryResult["result"], trials: number, turns: number): { violations: number; first?: string; cZero: number[]; seriesA: number[]; ritualPlay: number[]; activationOnly: number[] } {
  const li = r.landsInHand, g = r.landsInHandGames, codes = r.doNothingGames, pay = r.doNothingPayable, dn = r.doNothing;
  if (!li || !g || !codes || !pay || !dn || g.lands.length !== turns || codes.length !== turns) throw new Error("the entry returned no per-game lands-in-hand values");
  let violations = 0;
  let first: string | undefined;
  const bad = (msg: string): void => { violations++; first ??= msg; };
  const cZero: number[] = [], seriesA: number[] = [], ritualPlay: number[] = [], activationOnly: number[] = [];
  for (let T = 1; T <= turns; T++) {
    const L = g.lands[T - 1]!, C = g.castable[T - 1]!, A = g.activations[T - 1]!, S = g.seen[T - 1]!, P = g.played[T - 1]!, D = g.discarded[T - 1]!, cs = codes[T - 1]!, ps = pay[T - 1]!;
    if ([L, C, A, S, P, D, cs, ps].some((x) => x.length !== trials)) { bad(`T${T}: per-game rows are not ${trials} long`); cZero.push(0); seriesA.push(0); ritualPlay.push(0); activationOnly.push(0); continue; }
    let z = 0, a = 0, rit = 0, act = 0;
    const hl: number[] = [], hc: number[] = [], hj: number[][] = [];
    for (let k = 0; k < trials; k++) {
      if (S[k] !== L[k]! + P[k]! + D[k]!) bad(`game ${k} T${T}: lands seen ${S[k]} is not in hand ${L[k]} + played ${P[k]} + discarded ${D[k]}`);
      const c = C[k]!, code = cs[k]!;
      hl[L[k]!] = (hl[L[k]!] ?? 0) + 1; hc[c] = (hc[c] ?? 0) + 1;
      (hj[L[k]!] ??= [])[c] = ((hj[L[k]!] ??= [])[c] ?? 0) + 1;
      if (c === 0) z++;
      if (code === 1) { a++; if (c !== 0 || A[k] !== 0) bad(`game ${k} T${T}: series (a) with ${c} payable card(s) and ${A[k]} payable activation(s)`); }
      if (c !== 0 && code === 1) continue;
      if (c === 0 && A[k] === 0 && code !== 1) {
        // Nothing payable that is a card or an activation, and still not series (a): only a play can explain it, and the play was a ritual (payable only with its own mana), which the payable flag then counts.
        if (code === 0) { rit++; if (ps[k] !== 1) bad(`game ${k} T${T}: no payable card or activation, a play was made, and the payable flag is 0`); }
        else bad(`game ${k} T${T}: no payable card or activation but the turn is in series ${code === 2 ? "(b)" : "(c)"}`);
      }
      if (c === 0 && A[k]! > 0) { act++; if (code === 1) bad(`game ${k} T${T}: an activation was payable and the turn is series (a)`); }
    }
    if (a !== dn.nothingPayable[T - 1]) bad(`T${T}: series (a) ${dn.nothingPayable[T - 1]} against the codes' ${a}`);
    const sameRow = (x: readonly number[], y: readonly number[]): boolean => x.length === y.length && x.every((v, i) => v === y[i]);
    if (!sameRow(li.lands[T - 1]!, Array.from(hl, (n) => n ?? 0))) bad(`T${T}: the lands histogram is not the per-game values'`);
    if (!sameRow(li.castable[T - 1]!, Array.from(hc, (n) => n ?? 0))) bad(`T${T}: the castable histogram is not the per-game values'`);
    const j = li.joint[T - 1]!;
    if (j.length !== hj.length || j.some((row, l) => !sameRow(row, Array.from(hj[l] ?? [], (n) => n ?? 0)))) bad(`T${T}: the joint histogram is not the per-game values'`);
    cZero.push(z); seriesA.push(a); ritualPlay.push(rit); activationOnly.push(act);
  }
  return { violations, ...(first ? { first } : {}), cZero, seriesA, ritualPlay, activationOnly };
}

/** The never-castable counts add up: the per-deck distribution sums to the trials and its mean count is what the per-card cells add to, and no card is never-payable in more games than saw it. */
export function neverViolations(r: SimEntryResult["result"], trials: number): { violations: number; first?: string } {
  const nc = r.neverCastable, games = r.neverCastableGames;
  if (!nc || !games) throw new Error("the entry returned no never-castable counts");
  let violations = 0;
  let first: string | undefined;
  const bad = (msg: string): void => { violations++; first ??= msg; };
  nc.names.forEach((n, i) => { if (nc.never[i]! > nc.seen[i]! || nc.seen[i]! > trials) bad(`${n}: never ${nc.never[i]} of seen ${nc.seen[i]} of ${trials}`); });
  if (nc.perDeck.reduce((a, b) => a + b, 0) !== trials) bad("the per-deck distribution does not sum to the trials");
  if (nc.perDeck.reduce((s, n, k) => s + k * n, 0) !== nc.never.reduce((a, b) => a + b, 0)) bad("the per-deck distribution's total is not the per-card never counts' total");
  if (games.length !== trials || games.reduce((a, b) => a + b, 0) !== nc.never.reduce((a, b) => a + b, 0)) bad("the per-game counts are not the per-card never counts' total");
  return first === undefined ? { violations } : { violations, first };
}

/** One deck, one arm. `run` is the simulation call, replaceable by a test. */
export function lcCheck(deck: DeckInputs, arm: Arm, trials = TRIALS, turns = TURNS, run: (d: DeckInputs, a: Arm, t: number, n: number) => SimEntryResult["result"] = (d, a, t, n) => entryRun(d, a, t, n).result): LcReport {
  const r = run(deck, arm, trials, turns);
  const v = landsViolations(r, trials, turns), w = neverViolations(r, trials);
  const mean = (rows: readonly number[][]): number[] => rows.map((x) => x.reduce((s, n) => s + n, 0) / trials);
  const nc = r.neverCastable!;
  const never = nc.never.reduce((a, b) => a + b, 0);
  const first = v.first ?? w.first;
  return {
    deck: deck.id, arm: arm.name, trials, turns, gameTurns: trials * turns, violations: v.violations + w.violations, ...(first ? { firstViolation: first } : {}),
    cZero: v.cZero, seriesA: v.seriesA, ritualPlay: v.ritualPlay, activationOnly: v.activationOnly,
    meanL: mean(r.landsInHandGames!.lands), meanC: mean(r.landsInHandGames!.castable),
    seenCards: nc.seen.reduce((a, b) => a + b, 0), neverCards: nc.never.filter((n) => n > 0).length, meanNever: never / trials,
  };
}

export interface LcSummary {
  deckArms: number; gameTurns: number; violations: number;
  /** Over every deck-arm and turn: the game-turns with C(T) = 0, and how many of them are series (a), a ritual play, or an activation only. */
  cZero: number; seriesA: number; ritualPlay: number; activationOnly: number;
  context: { arm: string; turn: number; l: number; c: number; cZero: number }[];
  ok: boolean; lines: string[];
}

export function summarise(reports: readonly LcReport[]): LcSummary {
  const violations = reports.reduce((n, r) => n + r.violations, 0);
  const sum = (f: (r: LcReport) => number[]): number => reports.reduce((n, r) => n + f(r).reduce((x, y) => x + y, 0), 0);
  const cZero = sum((r) => r.cZero), seriesA = sum((r) => r.seriesA), ritualPlay = sum((r) => r.ritualPlay), activationOnly = sum((r) => r.activationOnly);
  const context: LcSummary["context"] = [];
  for (const arm of new Set(reports.map((r) => r.arm))) for (const turn of CONTEXT_TURNS) {
    const rs = reports.filter((r) => r.arm === arm && r.turns >= turn);
    if (rs.length === 0) continue;
    const m = (f: (r: LcReport) => number): number => rs.reduce((n, r) => n + f(r), 0) / rs.length;
    context.push({ arm, turn, l: m((r) => r.meanL[turn - 1]!), c: m((r) => r.meanC[turn - 1]!), cZero: m((r) => r.cZero[turn - 1]! / r.trials) });
  }
  const gameTurns = reports.reduce((n, r) => n + r.gameTurns, 0);
  const lines = [
    `F2 (conservation) and F3 (series a): ${reports.length} deck-arms, ${gameTurns} game-turns checked; violations: ${violations}`,
    ...reports.filter((r) => r.violations > 0).map((r) => `  VIOLATION ${r.deck} [${r.arm}]: ${r.violations}; first ${r.firstViolation}`),
    `C(T) = 0: ${cZero} game-turns = series (a) ${seriesA} + ritual played ${ritualPlay} + activation only payable ${activationOnly} + (the rest, ${cZero - seriesA - ritualPlay - activationOnly}, a play that was no ritual: must be 0)`,
    "context, the mean over deck-arms: lands in hand L, payable cards C, and the share of games with C = 0:",
    ...context.map((x) => `  ${x.arm} T${x.turn}: L ${x.l.toFixed(2)}  C ${x.c.toFixed(2)}  P(C=0) ${(100 * x.cZero).toFixed(1)}%`),
    `never castable by T${TURNS}: the mean over deck-arms of the cards a game ends with seen and never payable: ${(reports.reduce((n, r) => n + r.meanNever, 0) / Math.max(1, reports.length)).toFixed(2)}`,
  ];
  return { deckArms: reports.length, gameTurns, violations, cZero, seriesA, ritualPlay, activationOnly, context, ok: reports.length > 0 && violations === 0, lines };
}
