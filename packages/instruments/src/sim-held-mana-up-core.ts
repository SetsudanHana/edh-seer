/** THE HELD-WITH-MANA-UP INSTRUMENT'S PURE HALF (rebuild unit 4.5, #1975; spec D1 3.5). No Mongo, no Node import except in the instrument itself.
 *
 *  The identity, per game-turn, zero tolerance: (1) held with mana up (answer, or protection) implies a card of that kind in the end-of-turn hand; (2) the payable count is at least 1 if and only if the flag is set, and never above the held cards in hand; (3) the histograms are the per-game values;
 *  (4) a do-nothing turn in series (b) (unit 4.4) has a held card payable at open, and a turn that had an ANSWER payable at open on the untapped permanents is held with mana up for an answer at its end (a turn that did nothing spent nothing, so the same mana is still untapped), protection likewise for its own series.
 *  Beside it: the mean answer and protection shares at T4 and T8 as context. */
import { simulateCanonical, type SimEntryResult } from "@edh-seer/matcher/sim-entry";
import { answerNames } from "@edh-seer/matcher/sim-held-answers";
import type { DeckInputs } from "./sim-frozen-equality-core.js";

export type { DeckInputs };
export const ARMS = [{ name: "greedy", holdUp: 0 }, { name: "holdUp", holdUp: "held" }] as const;
export type Arm = (typeof ARMS)[number];
export const TURNS = 15;
export const TRIALS = 2000;
export const CONTEXT_TURNS = [4, 8] as const;

/** The entry's own call, with the per-game values of both counters. */
export function entryRun(deck: DeckInputs, arm: Arm, trials: number, turns: number): SimEntryResult {
  const held = answerNames([...deck.commanders, ...deck.library]);
  return simulateCanonical(deck.commanders, deck.library, { trials, turns, holdUp: arm.holdUp, answers: held.answers, protection: held.protection, doNothing: "perGame", heldManaUp: "perGame" });
}

export interface HuReport {
  deck: string; arm: string; trials: number; turns: number; gameTurns: number;
  violations: number; firstViolation?: string;
  /** Per turn: games with an answer payable from the mana left, and with protection. */
  answer: number[]; protection: number[];
}

/** The checks over one run's per-game values. Every violation counts; the first is named. */
export function identityViolations(r: SimEntryResult["result"], trials: number, turns: number): { violations: number; first?: string } {
  const hm = r.heldManaUp, g = r.heldManaUpGames, codes = r.doNothingGames, bits = r.doNothingHeld;
  if (!hm || !g || !codes || !bits || g.answer.length !== turns || codes.length !== turns) throw new Error("the entry returned no per-game held-with-mana-up values");
  let violations = 0;
  let first: string | undefined;
  const bad = (msg: string): void => { violations++; first ??= msg; };
  for (let T = 1; T <= turns; T++) {
    const row = (a: number[][]): number[] => a[T - 1]!;
    if (row(g.answer).length !== trials) { bad(`T${T}: ${row(g.answer).length} values for ${trials} games`); continue; }
    let a = 0, p = 0;
    const ac: number[] = [], pc: number[] = [];
    for (let k = 0; k < trials; k++) {
      const fa = row(g.answer)[k]!, fp = row(g.protection)[k]!, na = row(g.answerCount)[k]!, np = row(g.protectionCount)[k]!, ia = row(g.answerInHand)[k]!, ip = row(g.protectionInHand)[k]!;
      if ((na >= 1) !== (fa === 1)) bad(`game ${k} T${T}: answer count ${na} and flag ${fa}`);
      if ((np >= 1) !== (fp === 1)) bad(`game ${k} T${T}: protection count ${np} and flag ${fp}`);
      if (fa === 1 && ia === 0) bad(`game ${k} T${T}: held with mana up with no answer in hand`);
      if (fp === 1 && ip === 0) bad(`game ${k} T${T}: held with mana up with no protection in hand`);
      if (na > ia || np > ip) bad(`game ${k} T${T}: payable ${na}/${np} above in hand ${ia}/${ip}`);
      if (codes[T - 1]![k] === 2) {
        const b = bits[T - 1]![k]!;
        if (b === 0) bad(`game ${k} T${T}: series (b) with nothing held payable at open`);
        // bits 4 and 8: payable at open on the untapped permanents alone. Landfall mana floats and is gone by the end of the turn (CR 106.4), so a turn whose only way to pay was landfall mana is rightly not held with mana up; bits 1 and 2 count it.
        // PER CARD: a card payable at open on standing mana that is still in hand after the cleanup (`standingKept`, bit 1 an answer, bit 2 protection) must be counted, whatever else the cut to seven (CR 514.1) took; a do-nothing turn spent nothing. Landfall and loyalty mana float and are left out of the standing bits (CR 106.4).
        const kept = g.standingKept[T - 1]![k]!;
        if ((kept & 1) !== 0 && fa !== 1) bad(`game ${k} T${T}: series (b), an answer payable at open on standing mana survived the cleanup, not held with mana up`);
        if ((kept & 2) !== 0 && fp !== 1) bad(`game ${k} T${T}: series (b), protection payable at open on standing mana survived the cleanup, not held with mana up`);
      }
      a += fa; p += fp;
      ac[na] = (ac[na] ?? 0) + 1; pc[np] = (pc[np] ?? 0) + 1;
    }
    if (a !== hm.answer[T - 1] || p !== hm.protection[T - 1]) bad(`T${T}: the counts ${hm.answer[T - 1]}/${hm.protection[T - 1]} are not the games' ${a}/${p}`);
    if (JSON.stringify(Array.from(ac, (n) => n ?? 0)) !== JSON.stringify(hm.answerCount[T - 1]) || JSON.stringify(Array.from(pc, (n) => n ?? 0)) !== JSON.stringify(hm.protectionCount[T - 1])) bad(`T${T}: a count histogram is not the games'`);
  }
  return first === undefined ? { violations } : { violations, first };
}

/** One deck, one arm. `run` is the simulation call, replaceable by a test. */
export function huCheck(deck: DeckInputs, arm: Arm, trials = TRIALS, turns = TURNS, run: (d: DeckInputs, a: Arm, t: number, n: number) => SimEntryResult["result"] = (d, a, t, n) => entryRun(d, a, t, n).result): HuReport {
  const r = run(deck, arm, trials, turns);
  const v = identityViolations(r, trials, turns);
  const hm = r.heldManaUp!;
  return { deck: deck.id, arm: arm.name, trials, turns, gameTurns: trials * turns, violations: v.violations, ...(v.first ? { firstViolation: v.first } : {}), answer: hm.answer, protection: hm.protection };
}

export interface HuSummary {
  deckArms: number; gameTurns: number; violations: number;
  /** Mean over deck-arms of the share of games in which an answer (protection) is payable from the mana left, at the context turns, per arm. */
  context: { arm: string; turn: number; answer: number; protection: number }[];
  ok: boolean; lines: string[];
}

export function summarise(reports: readonly HuReport[]): HuSummary {
  const violations = reports.reduce((n, r) => n + r.violations, 0);
  const context: HuSummary["context"] = [];
  for (const arm of new Set(reports.map((r) => r.arm))) for (const turn of CONTEXT_TURNS) {
    const rs = reports.filter((r) => r.arm === arm && r.turns >= turn);
    if (rs.length === 0) continue;
    const mean = (f: (r: HuReport) => number[]): number => rs.reduce((n, r) => n + f(r)[turn - 1]! / r.trials, 0) / rs.length;
    context.push({ arm, turn, answer: mean((r) => r.answer), protection: mean((r) => r.protection) });
  }
  const gameTurns = reports.reduce((n, r) => n + r.gameTurns, 0);
  const lines = [
    `identity: ${reports.length} deck-arms, ${gameTurns} game-turns checked; violations: ${violations}`,
    ...reports.filter((r) => r.violations > 0).map((r) => `  VIOLATION ${r.deck} [${r.arm}]: ${r.violations}; first ${r.firstViolation}`),
    "context, the mean share of games per deck-arm with an answer (protection) payable from the mana left at the end of the turn:",
    ...context.map((x) => `  ${x.arm} T${x.turn}: answer ${(100 * x.answer).toFixed(1)}%  protection ${(100 * x.protection).toFixed(1)}%`),
  ];
  return { deckArms: reports.length, gameTurns, violations, context, ok: reports.length > 0 && violations === 0, lines };
}
