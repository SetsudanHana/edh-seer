/** THE FROZEN-EQUALITY GATE'S PURE HALF (rebuild unit 4.2, #1959; spec D1 3.2 F4). No Mongo, no Node import.
 *
 *  The frozen report's two calls (`manaModel`, goldfish.ts) are `simulate(deck, { trials, turns, seed, alsoPrice, combatTo: 20, gates })` for the greedy arm and the same with `holdUp: 2` and no
 *  `combatTo` for the other. The rebuilt simulation's calls pass no `combatTo` and every new option OFF. The claim under test: the turns past `turns` draw from their own stream and combat only marks
 *  creatures, so the two are the same bytes in the five fields the report reads: `manaAt`, `byCard`, `byCardCastable`, `byCardHeld` and `seenShare`, on every priced turn. */
import { simulate, type SimulateOptions, type SimulateResult } from "@edh-seer/matcher/goldfish";
import type { DeckCard } from "@edh-seer/matcher/types";

export const SEED = 20260822;
export const TRIALS = 2000;
export const FIELDS = ["manaAt", "byCard", "byCardCastable", "byCardHeld", "seenShare"] as const;
export type Field = (typeof FIELDS)[number];
export const ARMS = ["greedy", "holdUp2"] as const;
export type Arm = (typeof ARMS)[number];

/** A deck as the instrument takes it: the library, and the commanders priced beside it (`alsoPrice`). */
export interface DeckInputs { id: string; commanders: DeckCard[]; library: DeckCard[] }

/** EVERY NEW OPTION OFF, written out (not merely absent), so a field added later to this list is one an edit here must name. */
export const NEW_OPTIONS_OFF: Pick<SimulateOptions, "castPlainSpells" | "xAsOne" | "discardToSeven"> = { castPlainSpells: false, xAsOne: false, discardToSeven: false };

/** The frozen call, as `manaModel` makes it. */
export function frozenCall(arm: Arm, turns: number, trials = TRIALS): SimulateOptions {
  return arm === "greedy" ? { trials, turns, seed: SEED, combatTo: 20 } : { trials, turns, seed: SEED, holdUp: 2 };
}
/** The rebuilt call: no `combatTo`, the new options off. */
export function newCall(arm: Arm, turns: number, trials = TRIALS): SimulateOptions {
  return { trials, turns, seed: SEED, ...(arm === "holdUp2" ? { holdUp: 2 } : {}), ...NEW_OPTIONS_OFF };
}

/** `manaModel`'s own rule for how many turns a deck is priced to: eight, or its biggest mana value, capped at twelve. */
export function pricedTurns(deck: DeckInputs): number {
  const biggest = Math.max(0, ...[...deck.library, ...deck.commanders].map((dc) => Math.round(dc.card.manaValue ?? 0)));
  return Math.min(12, Math.max(8, biggest));
}

const jsonOf = (v: unknown): string => JSON.stringify(v instanceof Map ? [...v] : v);
/** The compared fields, each as the JSON bytes. */
export function fieldBytes(r: SimulateResult): Record<Field, string> {
  return Object.fromEntries(FIELDS.map((f) => [f, jsonOf(r[f])])) as Record<Field, string>;
}

export interface Difference { deck: string; arm: Arm; field: Field; at: number; frozenLength: number; newLength: number }

function firstDifference(a: string, b: string): number {
  if (a === b) return -1;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return i;
  return n;
}

export interface DeckRun { id: string; differences: Difference[]; ms: number }

/** One deck: both arms, the frozen call against the new one. `newOver` overrides the new call's options (a test breaks it on purpose; the instrument never passes it). */
export function runDeck(deck: DeckInputs, now: () => number, trials = TRIALS, newOver: Partial<SimulateOptions> = {}): DeckRun {
  const t0 = now();
  const turns = pricedTurns(deck);
  const differences: Difference[] = [];
  for (const arm of ARMS) {
    const base = { alsoPrice: deck.commanders };
    const frozen = fieldBytes(simulate(deck.library, { ...frozenCall(arm, turns, trials), ...base }));
    const fresh = fieldBytes(simulate(deck.library, { ...newCall(arm, turns, trials), ...base, ...newOver }));
    for (const field of FIELDS) {
      const at = firstDifference(frozen[field], fresh[field]);
      if (at >= 0) differences.push({ deck: deck.id, arm, field, at, frozenLength: frozen[field].length, newLength: fresh[field].length });
    }
  }
  return { id: deck.id, differences, ms: now() - t0 };
}

export interface Summary { decks: number; differingDecks: number; differences: number; ms: number; lines: string[]; ok: boolean }

export function summarise(runs: readonly DeckRun[]): Summary {
  const diffs = runs.flatMap((r) => r.differences);
  const differing = new Set(diffs.map((d) => d.deck));
  const ms = runs.reduce((s, r) => s + r.ms, 0);
  const lines = [
    ...diffs.map((d) => `DIFF ${d.deck} [${d.arm}] ${d.field}: first byte ${d.at}, lengths ${d.frozenLength} / ${d.newLength}`),
    `decks run: ${runs.length}; decks differing: ${differing.size}; differences: ${diffs.length}; fields compared per arm: ${FIELDS.join(", ")}; time ${Math.round(ms)} ms`,
  ];
  return { decks: runs.length, differingDecks: differing.size, differences: diffs.length, ms, lines, ok: differing.size === 0 && runs.length > 0 };
}
