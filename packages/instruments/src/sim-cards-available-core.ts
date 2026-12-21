/** THE CARDS-AVAILABLE FALSIFIERS' PURE HALF (rebuild unit 4.3, #1968; spec D1 3.1 F1 and F2). No Mongo, no Node import except in the instrument itself.
 *
 *  F1 (exact): with every draw and tutor stripped, the cards that have reached the hand by the end of turn T are 7 + T - b in EVERY game, b = 1 when the game took the second mulligan. b is not observable from outside, so a game
 *  is read as ONE offset, taken from its turn-1 value, that must be 0 or 1 and hold on every turn T1-T10; a stripped counter that went wrong in the same way on every turn of a game would hide there, and the unit tests close that
 *  hole with `mulligan: false`, where the value is exactly 7 + T.
 *  F2 (metamorphic): replace a card that draws or tutors by a vanilla of the same cost and type, same index, same seed; the cards available at T8 must not rise. The test is paired, per game, with a one-sided Bonferroni bound over every cell. */
import { handMovers, landToHandOf, slotReadings } from "@edh-seer/matcher/goldfish";
import { noOpponentsOptions, simulateCanonical, canonicalDeck, type SimEntryResult } from "@edh-seer/matcher/sim-entry";
import { answerNames, type HeldKinds } from "@edh-seer/matcher/sim-held-answers";
import type { DeckCard } from "@edh-seer/matcher/types";
import type { DeckInputs } from "./sim-frozen-equality-core.js";

export type { DeckInputs };
export const ARMS = [{ name: "greedy", holdUp: 0 }, { name: "holdUp", holdUp: "held" }] as const;
export type Arm = (typeof ARMS)[number];
export const F1_TURNS = 10;
export const F1_TRIALS = 2000;
export const F2_TURN = 8;
export const F2_TRIALS = 2000;
/** The family-wise error rate of the F2 sweep (spec D1 3.1). */
export const FAMILY_ALPHA = 0.05;

/** The entry's own call: `simulateCanonical` with the entry's options (`noOpponentsOptions`), the answers and protection read from the whole deck as `sim-byte-identity.ts` reads them. `perGame` for the paired test. */
export function entryRun(deck: DeckInputs, library: readonly DeckCard[], arm: Arm, o: { trials: number; turns: number; stripDraws?: boolean; held?: HeldKinds; clauses?: boolean }): SimEntryResult {
  const held = o.held ?? answerNames([...deck.commanders, ...library]);
  return simulateCanonical(deck.commanders, library, {
    trials: o.trials, turns: o.turns, holdUp: arm.holdUp, answers: held.answers, protection: held.protection,
    cardsAvailable: "perGame", // stripDraws strips the flag-off extractors only (legacy.ts CEILING), so the F1 falsifier runs the flag-off engine explicitly (E5b T7).
    ...(o.stripDraws ? { stripDraws: true, clauses: false } : o.clauses === false ? { clauses: false } : {}),
  });
}
/** The options the entry passes, for a reader of the instrument's output. */
export const presetFor = (deck: DeckInputs): ReturnType<typeof noOpponentsOptions> => { const h = answerNames([...deck.commanders, ...deck.library]); return noOpponentsOptions({ answers: h.answers, protection: h.protection }); };

// ---- F1 ------------------------------------------------------------------------------------------------------------------------------------------------

export interface F1Result { games: number; gameTurns: number; mismatches: number; firstMismatch?: string }

/** One deck, one arm: stripped, T1-T10; every game-turn is checked against the game's OWN b (`cardsAvailableBottomed`), never one inferred from its values. `run` is the simulation call, replaceable by a test. */
export function f1Check(deck: DeckInputs, arm: Arm, trials = F1_TRIALS, turns = F1_TURNS, run: (d: DeckInputs, a: Arm, o: { trials: number; turns: number; stripDraws: true }) => SimEntryResult["result"] = (d, a, o) => entryRun(d, d.library, a, o).result): F1Result {
  const r = run(deck, arm, { trials, turns, stripDraws: true });
  const g = r.cardsAvailableGames, b = r.cardsAvailableBottomed;
  if (!g || g.length !== turns || !b || b.length !== trials) throw new Error(`${deck.id}: the entry returned no per-game cards available and bottomed flags`);
  let mismatches = 0;
  let firstMismatch: string | undefined;
  for (let k = 0; k < trials; k++) {
    for (let T = 1; T <= turns; T++) {
      if (g[T - 1]![k] !== 7 + T - b[k]!) { mismatches++; firstMismatch ??= `game ${k} T${T}: ${g[T - 1]![k]}, expected ${7 + T - b[k]!} (b ${b[k]})`; }
    }
  }
  return { games: trials, gameTurns: trials * turns, mismatches, ...(firstMismatch ? { firstMismatch } : {}) };
}

// ---- F2 ------------------------------------------------------------------------------------------------------------------------------------------------

/** The canonical-library indexes of the cards that draw, tutor or put a fetched land into the hand, by `simulate`'s own slot logic (`handMovers`). */
export function moverIndexes(library: readonly DeckCard[], commanders: readonly DeckCard[]): number[] {
  const gateDeck = [...library, ...commanders];
  return library.flatMap((dc, i) => { const m = handMovers(dc, gateDeck); return m.draw || m.tutor || m.toHand ? [i] : []; });
}
/** A SWAP THAT REMOVES ONLY WHAT MOVES A CARD TO THE HAND: the `draw-card` abilities (`drawOf`), a non-accelerant's own `on-cast` library `search` (`tutorFilter`), and, on a land-fetch, the part of the search that goes to the hand (`landToHandOf`: the searched count is cut to what the
 *  battlefield takes, so the fetch is Rampant Growth's shape). Cost, type line, text, characteristics and every other ability stay, so the card is still a target of other tutors, still an answer, fixer or ritual if it was, and still the same accelerant. `swapViolations` checks that. */
export function vanillaOf(dc: DeckCard, gateDeck: readonly DeckCard[]): DeckCard {
  if (!dc.tags) return dc;
  const m = handMovers(dc, gateDeck);
  const toHand = landToHandOf(dc);
  const abilities = dc.tags.abilities.flatMap((a) => {
    if (a.effect?.kind === "draw-card") return [];
    if (a.effect?.kind === "search" && a.kind === "on-cast" && a.effect.subject !== undefined && a.effect.subject.control !== "opp" && !m.accelerant) return [];
    if (m.toHand && a.effect?.kind === "search" && a.toZone === "battlefield" && toHand > 0) {
      const left = (a.count?.ceiling ?? a.count?.floor ?? 0) - toHand;
      return [{ ...a, amount: String(left), count: { floor: left, ceiling: left } }];
    }
    return [a];
  });
  return { ...dc, tags: { ...dc.tags, abilities } };
}
/** Every way the swap changed more than the hand movers; empty when it did not. `gateOriginal`/`gateSwapped` are the deck each card is read in. */
export function swapViolations(original: DeckCard, swapped: DeckCard, gateOriginal: readonly DeckCard[], gateSwapped: readonly DeckCard[], heldOriginal: HeldKinds, heldSwapped: HeldKinds): string[] {
  const out: string[] = [];
  const before = handMovers(original, gateOriginal), after = handMovers(swapped, gateSwapped);
  if (after.draw || after.tutor || after.toHand) out.push(`still moves a card to the hand (${JSON.stringify(after)})`);
  if (after.accelerant !== before.accelerant) out.push("accelerant changed");
  if (JSON.stringify(slotReadings(original, gateOriginal)) !== JSON.stringify(slotReadings(swapped, gateSwapped))) out.push("mana, ritual, fixer, landfall, permanent, attack or tutor-target reading changed");
  if (swapped.card !== original.card || swapped.tags === null || JSON.stringify(swapped.tags.characteristics) !== JSON.stringify(original.tags?.characteristics)) out.push("card or characteristics changed");
  const name = original.card.name;
  if (heldOriginal.answers.has(name) !== heldSwapped.answers.has(name) || heldOriginal.protection.has(name) !== heldSwapped.protection.has(name)) out.push("answer or protection membership changed");
  if (JSON.stringify([...heldOriginal.answers].sort()) !== JSON.stringify([...heldSwapped.answers].sort()) || JSON.stringify([...heldOriginal.protection].sort()) !== JSON.stringify([...heldSwapped.protection].sort())) out.push("the deck's answer or protection set changed");
  return out;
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

export interface F2Cell extends Paired { deck: string; arm: string; index: number; name: string; meanOriginal: number; violations: string[] }

/** Every cell of one deck and arm: the original is run once, each mover swapped in turn. */
/** `clauses: false` runs both arms on the flag-off engine (E5b T7: the default is the clause engine; a deck of old-shape tags only draws there). */
export function f2Cells(deck: DeckInputs, arm: Arm, trials = F2_TRIALS, clauses?: boolean): F2Cell[] {
  const c = canonicalDeck(deck.commanders, deck.library);
  const movers = moverIndexes(c.library, c.commanders);
  if (movers.length === 0) return [];
  const gateDeck = [...c.library, ...c.commanders];
  const heldOriginal = answerNames([...c.commanders, ...c.library]);
  const orig = entryRun(deck, c.library, arm, { trials, turns: F2_TURN, held: heldOriginal, clauses });
  const base = orig.result.cardsAvailableGames![F2_TURN - 1]!;
  const meanOriginal = base.reduce((a, b) => a + b, 0) / base.length;
  return movers.map((index) => {
    const swapped = c.library.map((dc, i) => (i === index ? vanillaOf(dc, gateDeck) : dc));
    const heldSwapped = answerNames([...c.commanders, ...swapped]);
    const violations = swapViolations(c.library[index]!, swapped[index]!, gateDeck, [...swapped, ...c.commanders], heldOriginal, heldSwapped);
    const run = entryRun(deck, swapped, arm, { trials, turns: F2_TURN, held: heldSwapped, clauses });
    // The same seed is the pairing: the canonical text carries names only, and a vanilla keeps its name.
    if (run.seed !== orig.seed) throw new Error(`${deck.id}: the swapped deck changed the seed`);
    return { deck: deck.id, arm: arm.name, index, name: c.library[index]!.card.name, meanOriginal, violations, ...pairedStats(base, run.result.cardsAvailableGames![F2_TURN - 1]!) };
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

export interface F2Summary { cells: number; bound: number; top: F2Cell[]; failures: F2Cell[]; violated: F2Cell[]; ok: boolean; lines: string[] }
export function summariseF2(cells: readonly F2Cell[], top = 10): F2Summary {
  const bound = cells.length > 0 ? bonferroniBound(cells.length) : Infinity;
  const ranked = [...cells].sort((a, b) => b.z - a.z);
  const failures = cells.filter((c) => failsF2(c, bound));
  const violated = cells.filter((c) => c.violations.length > 0);
  const fmt = (c: F2Cell): string => `${c.deck} [${c.arm}] #${c.index} ${c.name}: mean ${c.meanOriginal.toFixed(3)}, delta ${c.delta.toFixed(4)}, se ${c.se.toFixed(4)}, z ${c.z.toFixed(2)}`;
  const lines = [
    `cells: ${cells.length}; one-sided Bonferroni bound at family ${FAMILY_ALPHA}: z >= ${bound.toFixed(3)}`,
    `top ${Math.min(top, ranked.length)} cells by z:`, ...ranked.slice(0, top).map((c) => `  ${fmt(c)}`),
    `swaps that changed more than the hand movers: ${violated.length}`, ...violated.map((c) => `  VIOLATION ${c.deck} [${c.arm}] #${c.index} ${c.name}: ${c.violations.join("; ")}`),
    `failures (delta > 0, z >= bound): ${failures.length}`, ...failures.map((c) => `  FAIL ${fmt(c)}`),
  ];
  return { cells: cells.length, bound, top: ranked.slice(0, top), failures, violated, ok: failures.length === 0 && cells.length > 0 && violated.length === 0, lines };
}
