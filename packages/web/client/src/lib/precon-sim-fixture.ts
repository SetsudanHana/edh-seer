import type { SimArmV1, SimJsonV1 } from "@edh-seer/matcher/sim-json";

/** A HAND-BUILT `edh-seer.sim/1` for the sim section's tests (unit 4.8b): 2,000 games, T1-T10, counts chosen so every headline cell has a known answer. Not a precon's figures. */
const T = 10, N = 2000;
const rows = <A,>(f: (t: number) => A): A[] => Array.from({ length: T }, (_, t) => f(t));
const atLeast = (at6: number) => rows((t) => Array.from({ length: 17 }, (_, m) => (m === 0 ? N : t === 5 && m === 6 ? at6 : t === 5 && m < 6 ? N : Math.max(0, Math.min(N, N - 200 * m + 150 * t)))));
function arm(over: { at6: number; cards8: number[]; nothing: [number, number, number]; answer: number; protection: number; lands5: number[]; bin8: number }): SimArmV1 {
  const hist = (k: number[], t: number, at: number) => (t === at ? k : [N]);
  const bins = (t: number) => { const b = new Array<number>(21).fill(0); if (t === 7) { b[over.bin8] = N; } else b[20] = N; return b; };
  return {
    mana: { atLeast: atLeast(over.at6) },
    cardsAvailable: rows((t) => hist(over.cards8, t, 7)),
    doNothing: { nothingPayable: rows((t) => (t === 3 || t === 7 ? over.nothing[0] : 0)), onlyHeldPayable: rows((t) => (t === 3 || t === 7 ? over.nothing[1] : 0)), residual: rows((t) => (t === 3 || t === 7 ? over.nothing[2] : 0)) },
    heldManaUp: { answer: rows((t) => (t === 7 ? over.answer : 0)), protection: rows((t) => (t === 7 ? over.protection : 0)) },
    landsInHand: { lands: rows((t) => hist(over.lands5, t, 4)), castable: rows(() => [N]) },
    payableShare: rows(bins),
    neverCastable: { perDeck: [N] },
  };
}
export const SIM_FIXTURE: SimJsonV1 = {
  schema: "edh-seer.sim/1", engine: "0123456789ab", records: "ba9876543210", opponents: "inert", bracket: null, seed: 1234, trials: N, turns: T,
  read: {
    unread: ["Odd Card"], landsByType: [],
    unhandled: [
      { card: "Bad Idea", clause: 0, sentence: "Whenever you draw, lose 1 life.", sentenceCount: 1, reason: "engine: no handler (E5b)", class: "drawback" },
      { card: "Good Idea", clause: 1, sentence: "Whenever you gain life, draw a card.", sentenceCount: 1, reason: "engine: no handler (E5b)", class: "benefit" },
      { card: "Murky", clause: 0, sentence: "Something.", sentenceCount: 1, reason: "engine: no handler (E5b)", class: "unknown" },
      { card: "Murky", clause: -1, sentence: "", sentenceCount: 0, reason: "derive: unknownTriggers", class: "unknown" },
    ],
    needsOpponents: [{ card: "Waiter", clause: 0, sentence: "Whenever an opponent casts a spell, scry 1.", sentenceCount: 1, reason: "needs opponents", class: "benefit" }],
  },
  arms: {
    // greedy: 6+ mana at T6 in 1,140 of 2,000 (57%); cards at T8: 1,000 games at 13 and 1,000 at 14, so the median (sorted index 1,000) is 14; nothing played at T4 and T8: 300 + 100 + 100 = 500 (25%); lands in hand at T5: 0:200 1:600 2:700 3:500 (>= 2 is 1,200 = 60%); payable bin 14 (70% to under 75%)
    greedy: arm({ at6: 1140, cards8: [...new Array<number>(13).fill(0), 1000, 1000], nothing: [300, 100, 100], answer: 400, protection: 1999, lands5: [200, 600, 700, 500], bin8: 14 }),
    holdUp: arm({ at6: 1000, cards8: [...new Array<number>(12).fill(0), 1000, 1000], nothing: [300, 100, 101], answer: 1000, protection: 1, lands5: [200, 600, 700, 500], bin8: 13 }),
  },
};
