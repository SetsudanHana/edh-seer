/** THE CONFIRM RUN'S PURE HALF (rebuild unit 4.2 review; spec D1 1.2 and 1.3). The DP test in `npm test` checks one seed at 20,000 trials and names this instrument when a cell is over the line; the confirm rule runs here:
 *  a cell fails only if it is over 1 pp on S1 at 20,000 AND over 1 pp on S2 at 80,000. No other seed is ever tried. */
import { cellsOver, exactPlain } from "@edh-seer/matcher/goldfish-plain-dp";
import { simulate, type SimulateOptions } from "@edh-seer/matcher/goldfish";
import type { DeckCard } from "@edh-seer/matcher/types";

export const S1 = 20261129, S2 = 20261130, LINE = 0.01, FIRST_TRIALS = 20_000, CONFIRM_TRIALS = 80_000, TURNS = 8;

/** SYN-V: 37 Forest and 62 `Vanilla 3` (Sorcery, cost {3}, no text, not an answer). */
export function synV(): DeckCard[] {
  const card = (name: string, typeLine: string, manaValue: number, manaCost?: string): DeckCard => ({
    card: { name, typeLine, oracleText: "", keywords: [], colors: [], manaValue, ...(manaCost ? { manaCost } : {}), ...(typeLine.startsWith("Basic Land") ? { producedMana: ["G"] } : {}) } as never, tags: null,
  });
  return [...Array.from({ length: 37 }, (_, i) => card(`Forest ${i}`, "Basic Land — Forest", 0)), ...Array.from({ length: 62 }, (_, i) => card(`Vanilla 3 ${i}`, "Sorcery", 3, "{3}"))];
}

/** `plainCast` of one run: the no-opponents preset on, mulligan off, T1..T8. */
export type RunFn = (trials: number, seed: number) => readonly (readonly number[])[];
export const runSynV = (holdUp: number): RunFn => (trials, seed) => {
  const opts: SimulateOptions = { trials, turns: TURNS, seed, mulligan: false, holdUp, castPlainSpells: true, xAsOne: true, discardToSeven: true, answers: new Set(), protection: new Set() };
  return simulate(synV(), opts).plainCast!;
};

export interface ArmResult { holdUp: number; overFirst: string[]; overConfirm: string[]; failing: string[]; ranConfirm: boolean }

const keyOf = (cell: string): string => cell.split(":")[0]!;

/** One arm: the S1 run, and the S2 run only if a cell is over. */
export function confirmArm(holdUp: number, run: RunFn, exact: readonly (readonly number[])[] = exactPlain(holdUp, TURNS)): ArmResult {
  const overFirst = cellsOver(run(FIRST_TRIALS, S1), FIRST_TRIALS, exact, LINE);
  if (overFirst.length === 0) return { holdUp, overFirst, overConfirm: [], failing: [], ranConfirm: false };
  const overConfirm = cellsOver(run(CONFIRM_TRIALS, S2), CONFIRM_TRIALS, exact, LINE);
  const again = new Set(overConfirm.map(keyOf));
  return { holdUp, overFirst, overConfirm, failing: overFirst.filter((c) => again.has(keyOf(c))), ranConfirm: true };
}

export function summarise(arms: readonly ArmResult[]): { ok: boolean; lines: string[] } {
  const lines = arms.map((a) => `hold-up ${a.holdUp}: ${a.overFirst.length} cell(s) over 1 pp on S1 at 20,000${a.ranConfirm ? `; ${a.overConfirm.length} over on S2 at 80,000; ${a.failing.length} over both` : " (no confirm run needed)"}${a.failing.length > 0 ? `\n  FAIL ${a.failing.join("\n  FAIL ")}` : ""}`);
  return { ok: arms.length > 0 && arms.every((a) => a.failing.length === 0), lines };
}
