/** THE CARDS-AVAILABLE FALSIFIERS' PURE HALF (rebuild unit 4.3, #1968; spec D1 3.1 F1 and F2). No Mongo, no Node import except in the instrument itself.
 *
 *  F1 (exact): with every draw and tutor stripped, the cards that have reached the hand by the end of turn T are 7 + T - b in EVERY game, b = 1 when the game took the second mulligan. b is not observable from outside, so a game
 *  is read as ONE offset, taken from its turn-1 value, that must be 0 or 1 and hold on every turn T1-T15; a stripped counter that went wrong in the same way on every turn of a game would hide there, and the unit tests close that
 *  hole with `mulligan: false`, where the value is exactly 7 + T.
 *  F2 (metamorphic): replace a card that draws or tutors by a vanilla of the same cost and type, same index, same seed; the cards available at T8 must not rise. The test is paired, per game, with a one-sided Bonferroni bound over every cell. */
import { handMovers } from "@edh-seer/matcher/goldfish";
import { noOpponentsOptions, simulateCanonical, canonicalDeck, type SimEntryResult } from "@edh-seer/matcher/sim-entry";
import { answerNames } from "@edh-seer/matcher/sim-held-answers";
import type { DeckCard } from "@edh-seer/matcher/types";
import type { DeckInputs } from "./sim-frozen-equality-core.js";

export type { DeckInputs };
export const ARMS = [{ name: "greedy", holdUp: 0 }, { name: "holdUp2", holdUp: 2 }] as const;
export type Arm = (typeof ARMS)[number];
export const F1_TURNS = 15;
export const F1_TRIALS = 2000;
export const F2_TURN = 8;
export const F2_TRIALS = 2000;
/** The family-wise error rate of the F2 sweep (spec D1 3.1). */
export const FAMILY_ALPHA = 0.05;

/** The entry's own call: `simulateCanonical` with the entry's options (`noOpponentsOptions`), the answers and protection read from the whole deck as `sim-byte-identity.ts` reads them. `perGame` for the paired test. */
export function entryRun(deck: DeckInputs, library: readonly DeckCard[], arm: Arm, o: { trials: number; turns: number; stripDraws?: boolean }): SimEntryResult {
  const held = answerNames([...deck.commanders, ...library]);
  return simulateCanonical(deck.commanders, library, {
    trials: o.trials, turns: o.turns, holdUp: arm.holdUp, answers: held.answers, protection: held.protection,
    cardsAvailable: "perGame", ...(o.stripDraws ? { stripDraws: true } : {}),
  });
}
/** The options the entry passes, for a reader of the instrument's output. */
export const presetFor = (deck: DeckInputs): ReturnType<typeof noOpponentsOptions> => { const h = answerNames([...deck.commanders, ...deck.library]); return noOpponentsOptions({ answers: h.answers, protection: h.protection }); };

// ---- F1 ------------------------------------------------------------------------------------------------------------------------------------------------

export interface F1Result { games: number; gameTurns: number; mismatches: number; firstMismatch?: string }

/** One deck, one arm: stripped, T1-T15; every game-turn is checked. A game whose turn-1 offset is neither 0 nor 1 mismatches on every turn. */
export function f1Check(deck: DeckInputs, arm: Arm, trials = F1_TRIALS, turns = F1_TURNS): F1Result {
  const r = entryRun(deck, deck.library, arm, { trials, turns, stripDraws: true }).result;
  const g = r.cardsAvailableGames;
  if (!g || g.length !== turns) throw new Error(`${deck.id}: the entry returned no per-game cards available`);
  let mismatches = 0;
  let firstMismatch: string | undefined;
  for (let k = 0; k < trials; k++) {
    const b = 7 + 1 - g[0]![k]!;
    for (let T = 1; T <= turns; T++) {
      const ok = (b === 0 || b === 1) && g[T - 1]![k] === 7 + T - b;
      if (!ok) { mismatches++; firstMismatch ??= `game ${k} T${T}: ${g[T - 1]![k]} (offset from T1: ${b})`; }
    }
  }
  return { games: trials, gameTurns: trials * turns, mismatches, ...(firstMismatch ? { firstMismatch } : {}) };
}

// ---- F2 ------------------------------------------------------------------------------------------------------------------------------------------------

/** The canonical-library indexes of the cards that draw or tutor, by `simulate`'s own slot logic (`handMovers`). */
export function moverIndexes(library: readonly DeckCard[], commanders: readonly DeckCard[]): number[] {
  const gateDeck = [...library, ...commanders];
  return library.flatMap((dc, i) => { const m = handMovers(dc, gateDeck); return m.draw || m.tutor ? [i] : []; });
}
/** A vanilla of the same cost and type: the card with its derived tags dropped. Cost, type line and oracle text stay; it has no draw, tutor or accelerant (checked by `isVanilla`). */
export const vanillaOf = (dc: DeckCard): DeckCard => ({ ...dc, tags: null });
export function isVanilla(dc: DeckCard, gateDeck: readonly DeckCard[]): boolean {
  const m = handMovers(dc, gateDeck);
  return !m.draw && !m.tutor && !m.accelerant;
}

export interface Paired { n: number; delta: number; se: number; z: number }
/** Mean of (swapped - original) per game, its standard error from the per-game differences, and z = delta / se. A zero SE reads z = +Infinity for a positive delta and 0 otherwise. */
export function pairedStats(original: readonly number[], swapped: readonly number[]): Paired {
  const n = original.length;
  if (n !== swapped.length || n < 2) throw new Error("pairedStats: need two equal samples of at least two games");
  let sum = 0;
  for (let k = 0; k < n; k++) sum += swapped[k]! - original[k]!;
  const delta = sum / n;
  let ss = 0;
  for (let k = 0; k < n; k++) { const d = swapped[k]! - original[k]! - delta; ss += d * d; }
  const se = Math.sqrt(ss / (n - 1) / n);
  return { n, delta, se, z: se > 0 ? delta / se : delta > 0 ? Infinity : 0 };
}

export interface F2Cell extends Paired { deck: string; arm: string; index: number; name: string; meanOriginal: number; notVanilla: boolean }

/** Every cell of one deck and arm: the original is run once, each mover swapped in turn. */
export function f2Cells(deck: DeckInputs, arm: Arm, trials = F2_TRIALS): F2Cell[] {
  const c = canonicalDeck(deck.commanders, deck.library);
  const movers = moverIndexes(c.library, c.commanders);
  if (movers.length === 0) return [];
  const gateDeck = [...c.library, ...c.commanders];
  const orig = entryRun(deck, c.library, arm, { trials, turns: F2_TURN });
  const base = orig.result.cardsAvailableGames![F2_TURN - 1]!;
  const meanOriginal = base.reduce((a, b) => a + b, 0) / base.length;
  return movers.map((index) => {
    const swapped = c.library.map((dc, i) => (i === index ? vanillaOf(dc) : dc));
    const run = entryRun(deck, swapped, arm, { trials, turns: F2_TURN });
    // The same seed is the pairing: the canonical text carries names only, and a vanilla keeps its name.
    if (run.seed !== orig.seed) throw new Error(`${deck.id}: the swapped deck changed the seed`);
    return { deck: deck.id, arm: arm.name, index, name: c.library[index]!.card.name, meanOriginal, notVanilla: !isVanilla(swapped[index]!, gateDeck), ...pairedStats(base, run.result.cardsAvailableGames![F2_TURN - 1]!) };
  });
}

/** Upper tail of the standard normal, Numerical Recipes' `erfcc` (relative error under 1.2e-7: ample for a bound quoted to two decimals). */
export function normalSf(x: number): number {
  const z = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.5 * z);
  const erfc = t * Math.exp(-z * z - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))));
  const sf = erfc / 2;
  return x >= 0 ? sf : 1 - sf;
}
/** The z with an upper tail of `p`, by bisection on `normalSf`. */
export function normalQuantileUpper(p: number): number {
  if (!(p > 0 && p < 1)) throw new Error(`normalQuantileUpper: ${p} is not a probability`);
  let lo = -10, hi = 10;
  for (let i = 0; i < 80; i++) { const mid = (lo + hi) / 2; if (normalSf(mid) > p) lo = mid; else hi = mid; }
  return (lo + hi) / 2;
}
/** The one-sided Bonferroni bound at family `alpha` over `cells`: the (1 - alpha / cells) quantile. */
export const bonferroniBound = (cells: number, alpha = FAMILY_ALPHA): number => normalQuantileUpper(alpha / cells);

/** A cell fails when it moved UP (a vanilla gives MORE cards than the draw spell) at z at or past the bound. */
export const failsF2 = (c: Pick<F2Cell, "delta" | "z">, bound: number): boolean => c.delta > 0 && c.z >= bound;

export interface F2Summary { cells: number; bound: number; top: F2Cell[]; failures: F2Cell[]; notVanilla: F2Cell[]; ok: boolean; lines: string[] }
export function summariseF2(cells: readonly F2Cell[], top = 10): F2Summary {
  const bound = cells.length > 0 ? bonferroniBound(cells.length) : Infinity;
  const ranked = [...cells].sort((a, b) => b.z - a.z);
  const failures = cells.filter((c) => failsF2(c, bound));
  const notVanilla = cells.filter((c) => c.notVanilla);
  const fmt = (c: F2Cell): string => `${c.deck} [${c.arm}] #${c.index} ${c.name}: mean ${c.meanOriginal.toFixed(3)}, delta ${c.delta.toFixed(4)}, se ${c.se.toFixed(4)}, z ${c.z.toFixed(2)}`;
  const lines = [
    `cells: ${cells.length}; one-sided Bonferroni bound at family ${FAMILY_ALPHA}: z >= ${bound.toFixed(3)}`,
    `top ${Math.min(top, ranked.length)} cells by z:`, ...ranked.slice(0, top).map((c) => `  ${fmt(c)}`),
    `swapped cards still carrying a draw, tutor or accelerant: ${notVanilla.length}${notVanilla.length ? " (" + notVanilla.slice(0, 5).map((c) => c.name).join(", ") + ")" : ""}`,
    `failures (delta > 0, z >= bound): ${failures.length}`, ...failures.map((c) => `  FAIL ${fmt(c)}`),
  ];
  return { cells: cells.length, bound, top: ranked.slice(0, top), failures, notVanilla, ok: failures.length === 0 && cells.length > 0 && notVanilla.length === 0, lines };
}
