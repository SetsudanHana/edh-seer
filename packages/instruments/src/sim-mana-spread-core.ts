/** THE MANA-SPREAD INSTRUMENT'S PURE HALF (rebuild unit 4.5b; spec D1 3.2, "reported, not pass/fail"). No Mongo, no Node import except in the instrument itself.
 *
 *  The cell is P(>= 6 mana on turn 6), the report's headline cell, for each deck, three runs from ONE seed (the canonical text hashes names only, and the inert deck keeps every name):
 *   - greedy (holdUp 0) and hold-up, both through the entry's own call under the no-opponents preset (plain spells on);
 *   - greedy on the same deck with its accelerants made INERT (`inertAccelerants`).
 *  Reported: max |greedy - hold-up| (the profile spread), the median of (greedy - inert) (the ramp signal), and the share of decks whose spread reaches the ramp signal. The prior record (old greedy, no plain spells, OWN-71, 20,000 trials) was a 27.6 pp worst spread
 *  against a 32.7 pp median ramp signal, 84% (`goldfish.ts` 62-80); the registered consequence "50% or more => never one number" had already fired.
 *
 *  THE INERT DECK is the one `research/matcher/goldfish-report.ts` ran for that record: every accelerant (`classifyAccelerant`, as the report calls it) keeps its name, cost and type line and loses its text and its tags, so it is a plain spell that makes no mana.
 *  It is NOT `sim-cards-available-core.ts`'s `vanillaOf`, which strips only draws and tutors and says so ("still the same accelerant"): that one cannot answer what ramp is worth. */
import { classifyAccelerant, quantiles } from "@edh-seer/matcher/goldfish";
import { simulateCanonical } from "@edh-seer/matcher/sim-entry";
import { answerNames } from "@edh-seer/matcher/sim-held-answers";
import { pAtLeastMana } from "@edh-seer/matcher/goldfish";
import type { DeckCard } from "@edh-seer/matcher/types";
import type { DeckInputs } from "./sim-frozen-equality-core.js";

export type { DeckInputs };
export const HEADLINE_MANA = 6, HEADLINE_TURN = 6;
export const OWN_TRIALS = 20_000, PRE_TRIALS = 2000;

/** The deck with every accelerant inert; every other card as it was. Classified as the report classified: against the whole deck, commanders included, `netBar` on. */
export function inertAccelerants(deck: DeckInputs): { library: DeckCard[]; accelerants: number } {
  const gate = [...deck.library, ...deck.commanders];
  let accelerants = 0;
  const library = deck.library.map((dc) => {
    if (!classifyAccelerant(dc, gate, false, true)) return dc;
    accelerants++;
    return { card: { ...dc.card, oracleText: "" }, tags: null } as DeckCard;
  });
  return { library, accelerants };
}

export interface SpreadCell { deck: string; trials: number; accelerants: number; greedy: number; holdUp: number; inert: number }

/** P(>= 6 mana at T6) of one run of the entry's own call, library `library` (the commanders priced as extras). */
export function headline(deck: DeckInputs, library: readonly DeckCard[], holdUp: number | "held", trials: number): number {
  const held = answerNames([...deck.commanders, ...library]);
  const r = simulateCanonical(deck.commanders, library, { trials, turns: HEADLINE_TURN, holdUp, answers: held.answers, protection: held.protection });
  return pAtLeastMana(r.result as never, HEADLINE_MANA, HEADLINE_TURN);
}

/** One deck, three runs, the same trial count. */
export function spreadCell(deck: DeckInputs, trials: number): SpreadCell {
  const inert = inertAccelerants(deck);
  return {
    deck: deck.id, trials, accelerants: inert.accelerants,
    greedy: headline(deck, deck.library, 0, trials), holdUp: headline(deck, deck.library, "held", trials), inert: headline(deck, inert.library, 0, trials),
  };
}

export interface SpreadSummary {
  decks: number;
  /** Shares of the cell, in pp. */
  maxSpreadPp: number; worstDeck: string; medianSpreadPp: number;
  medianRampPp: number; p25RampPp: number; p75RampPp: number;
  /** worst spread / median ramp signal: the old record's 27.6 / 32.7 = 84%. */
  worstOverMedianRamp: number;
  /** Decks whose own spread reaches their own ramp signal (greedy - inert, which can be 0 for a deck with no accelerant, where any spread counts), and decks with a spread of at least the MEDIAN ramp signal. */
  spreadAtLeastOwnRamp: number; spreadAtLeastMedianRamp: number;
  /** The share of decks (of those with any spread) the spread reaches half the median ramp signal: the old demotion rule's line. */
  spreadAtLeastHalfMedianRamp: number;
  lines: string[];
}

const pp = (x: number): number => 100 * x;
const f1 = (x: number): string => x.toFixed(1);

export function summariseSpread(label: string, cells: readonly SpreadCell[]): SpreadSummary {
  const spread = cells.map((c) => Math.abs(c.greedy - c.holdUp));
  const ramp = cells.map((c) => c.greedy - c.inert);
  const n = cells.length;
  let w = 0;
  spread.forEach((s, i) => { if (s > spread[w]!) w = i; });
  const rq = quantiles(ramp), sq = quantiles(spread);
  const share = (k: number): number => (n === 0 ? 0 : k / n);
  const own = spread.filter((s, i) => s >= ramp[i]!).length;
  const med = spread.filter((s) => s >= rq.median).length;
  const half = spread.filter((s) => s >= rq.median / 2).length;
  const out: SpreadSummary = {
    decks: n, maxSpreadPp: n === 0 ? 0 : pp(spread[w]!), worstDeck: n === 0 ? "" : cells[w]!.deck, medianSpreadPp: pp(sq.median),
    medianRampPp: pp(rq.median), p25RampPp: pp(rq.p25), p75RampPp: pp(rq.p75),
    worstOverMedianRamp: rq.median > 0 && n > 0 ? spread[w]! / rq.median : 0,
    spreadAtLeastOwnRamp: share(own), spreadAtLeastMedianRamp: share(med), spreadAtLeastHalfMedianRamp: share(half), lines: [],
  };
  out.lines = [
    `${label}: ${n} decks, ${cells[0]?.trials ?? 0} trials per arm; cell P(>= ${HEADLINE_MANA} mana on turn ${HEADLINE_TURN}), one seed per deck`,
    `  profile spread |greedy - hold-up|: max ${f1(out.maxSpreadPp)} pp (${out.worstDeck}), median ${f1(out.medianSpreadPp)} pp`,
    `  ramp signal greedy - inert accelerants: median ${f1(out.medianRampPp)} pp (p25 ${f1(out.p25RampPp)}, p75 ${f1(out.p75RampPp)})`,
    `  worst spread over median ramp signal: ${f1(100 * out.worstOverMedianRamp)}%  (record, old greedy without plain spells, OWN-71: 27.6 / 32.7 = 84%)`,
    `  decks whose spread >= their own ramp signal: ${f1(100 * out.spreadAtLeastOwnRamp)}%; >= the median ramp signal: ${f1(100 * out.spreadAtLeastMedianRamp)}%; >= half the median ramp signal: ${f1(100 * out.spreadAtLeastHalfMedianRamp)}%`,
    `  D1 consequence "50% or more => never one number" (the report's reading, worst spread / median ramp signal): ${out.worstOverMedianRamp >= 0.5 ? "FIRES" : "does not fire"}; as a share of decks whose spread reaches the median ramp signal: ${out.spreadAtLeastMedianRamp >= 0.5 ? "FIRES" : "does not fire"} (reported, not a gate)`,
  ];
  return out;
}
