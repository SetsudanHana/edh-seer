/** THE NEVER-CASTABLE FALSIFIER'S PURE HALF (rebuild unit 4.5c, #1979; spec D1 3.8 F2). No Mongo.
 *
 *  SYN-L (37 Forest + 62 `Blank 3`), mulligan off, with ONE card of cost {c} forced into the first 17 cards (`forceTurn` 10, T10; #2034 moved the horizon from T15): the forced card is seen by T10 in every game.
 *  Lands on the battlefield at T are min(lands seen by T, T) (one drop a turn, no discard of a land: see `goldfish-lands-castable.test.ts`), so a cost {c} with c <= 10 is payable at T iff min(S_T, T) >= c, which is
 *  monotone in T; "payable on no turn from the one it was seen through T10" is therefore "not payable at T10", i.e. S_10 < c, where S_10 is the number of lands among the 16 other cards seen (the forced card is no land), drawn from the other 98 cards of which 37 are lands.
 *  Closed form: P(never) = P(Hypergeometric(98, 37, 16) <= c - 1) = 1 - pAtLeast(c, 37, 16, 98). Fail at more than 1 pp, at 20,000 forced games. */
import { pAtLeast } from "@edh-seer/engine";
import { simulateLegacy } from "@edh-seer/matcher/sim-engine-legacy";
import { noOpponentsOptions } from "@edh-seer/matcher/sim-entry";
import type { DeckCard } from "@edh-seer/matcher/types";

export const FORCE_TURN = 10;
export const TRIALS = 20_000;
export const LINE = 0.01;
/** The two points of the spec: the {3} blank, and a {8} card where the probability is not near zero. */
export const COSTS = [3, 8] as const;

const card = (name: string, typeLine: string, manaValue: number, manaCost?: string): DeckCard => ({
  card: { name, typeLine, oracleText: "", keywords: [], colors: [], manaValue, ...(manaCost ? { manaCost } : {}), ...(typeLine.startsWith("Basic Land") ? { producedMana: ["G"] } : {}) } as never, tags: null,
});

/** SYN-L with one `Forced {c}` card in place of one `Blank 3` (for c = 3 the forced card is that blank). */
export function synLWithForced(cost: number): DeckCard[] {
  return [
    ...Array.from({ length: 37 }, (_, i) => card(`Forest ${i}`, "Basic Land — Forest", 0)),
    card(`Forced ${cost}`, "Sorcery", cost, `{${cost}}`),
    ...Array.from({ length: 61 }, (_, i) => card(`Blank 3 ${i}`, "Sorcery", 3, "{3}")),
  ];
}

/** The closed form of the spec, for 1 <= cost <= 10. */
export function closedNever(cost: number): number {
  if (cost < 1 || cost > FORCE_TURN) throw new Error(`closedNever: cost ${cost} is outside 1..${FORCE_TURN} (one land drop a turn)`);
  return 1 - pAtLeast(cost, 37, FORCE_TURN + 6, 98);
}

export interface NeverPoint { cost: number; trials: number; seen: number; never: number; sim: number; closed: number; diff: number; ok: boolean; line: string }

/** One point: `trials` forced games, the shares read from `neverCastable`. */
export function neverPoint(cost: number, trials = TRIALS, seed = 20261129): NeverPoint {
  const deck = synLWithForced(cost);
  const preset = noOpponentsOptions({ answers: new Set(), protection: new Set() });
  const r = simulateLegacy(deck, { ...preset, trials, turns: FORCE_TURN, seed, mulligan: false, forceName: `Forced ${cost}`, forceTurn: FORCE_TURN });
  const nc = r.neverCastable!;
  const i = nc.names.indexOf(`Forced ${cost}`);
  const seen = nc.seen[i]!, never = nc.never[i]!;
  const sim = never / seen, closed = closedNever(cost);
  const diff = Math.abs(sim - closed);
  const ok = seen === trials && diff <= LINE;
  return { cost, trials, seen, never, sim, closed, diff, ok, line: `Forced {${cost}}: seen ${seen} of ${trials}, never payable ${never} = ${(100 * sim).toFixed(2)}%; closed form ${(100 * closed).toFixed(2)}%; difference ${(100 * diff).toFixed(3)} pp (line ${100 * LINE} pp) ${ok ? "PASS" : "FAIL"}` };
}
