import { expect, test } from "vitest";
import type { DeckCard } from "./types.js";
import { fetchTags, withTap } from "./mana-test-support.js";
import { pAtLeastMana, simulate } from "./goldfish.js";
import { DECK, exactCurve, exactFetchCurve } from "./goldfish-mana-dp.js";

/** N16. AN EXACT ANCHOR FOR THE RAMP ARM, which had none.
 *
 *  A1 validates the LANDS-ONLY curve against the closed form. The ramp arm is the part doing all the
 *  work — median +33.8pp on the headline cell — and nothing checked it, which is where N15 sat
 *  undetected through two adversarial reviews of this module: a fetch removed the EARLIEST land in
 *  draw order where every fetch says "then shuffle", and the model understated mana by 1.90pp on
 *  exactly the decks the feature was built for.
 *
 *  THIS IS AN ANCHOR, NOT A REPLACEMENT, and the refusal is on MEASUREMENTS: an exact DP costs 33ms
 *  on a deck shaped like this one, 6.2s on `fairdrazi` (475k states), and the colour dimension alone
 *  is 6.8M states at turn 8 — against the simulator's 63ms. What it CAN do is price a small synthetic
 *  deck exactly, which is all an anchor has to do.
 *
 *  IT MODELS THE SIMULATOR'S POLICY, NOT AN IDEAL PLAYER: seven cards, one draw per turn INCLUDING
 *  turn one, one untapped land per turn, then accelerants cast greedily cheapest-first, a rock paying
 *  the turn it lands (CR 302.6) and a dork waiting one. A DP that modelled a better player would
 *  disagree for a reason that is not a defect. */

const card = (name: string, typeLine: string, manaValue: number, oracleText: string, producedMana?: string[]): DeckCard =>
  ({ card: { name, typeLine, oracleText, keywords: [], colors: [], manaValue, ...(producedMana ? { producedMana } : {}) } as never, tags: null });

const build = (lands: number, ramp: number, rampCard: (i: number) => DeckCard): DeckCard[] => [
  ...Array.from({ length: lands }, (_, i) => card(`Forest ${i}`, "Basic Land — Forest", 0, "", ["G"])),
  ...Array.from({ length: ramp }, (_, i) => rampCard(i)),
  ...Array.from({ length: DECK - lands - ramp }, (_, i) => card(`Spell ${i}`, "Sorcery", 4, "")),
];

const TRIALS = 20_000;
/** Three standard errors at 20,000 trials is 1.06pp at p = 0.5, so a real disagreement shows and
 *  sampling noise does not. */
const TOL = 0.015;

// THE COST, SPLIT: the DP is the cheap half. Measured on this file's own decks -- the exact curve
// is ~1ms and the 20,000-trial simulation it checks is ~180ms, so the anchor is affordable in
// `npm test` while an exact REPLACEMENT is not (6.2s on `fairdrazi`, and 6.8M states once colours
// enter). That asymmetry is the whole argument for anchoring rather than replacing.
test("N16: the exact DP is cheap enough to run in the suite", () => {
  const t0 = performance.now();
  exactCurve(36, 10, 0, 8);
  expect(performance.now() - t0).toBeLessThan(200);
});

test("N16: the ramp arm agrees with an exact DP — rocks, which pay the turn they land", () => {
  const rock = (i: number) => withTap(card(`Signet ${i}`, "Artifact", 2, "{T}: Add {C}."), ["C"]);
  const deck = build(36, 10, rock);
  const exact = exactCurve(36, 10, 0, 8);
  const sim = simulate(deck, { trials: TRIALS, turns: 8, seed: 20260826, mulligan: false });
  for (let t = 1; t <= 8; t++) {
    for (let m = 1; m <= 8; m++) {
      expect(Math.abs(pAtLeastMana(sim, m, t) - exact[t - 1][m])).toBeLessThan(TOL);
    }
  }
});

test("N16: the ramp arm agrees with an exact DP — dorks, which wait a turn", () => {
  const dork = (i: number) => withTap(card(`Bird ${i}`, "Creature — Bird", 2, "{T}: Add {C}."), ["C"]);
  const deck = build(36, 10, dork);
  const exact = exactCurve(36, 10, 1, 8);
  const sim = simulate(deck, { trials: TRIALS, turns: 8, seed: 20260826, mulligan: false });
  for (let t = 1; t <= 8; t++) {
    for (let m = 1; m <= 8; m++) {
      expect(Math.abs(pAtLeastMana(sim, m, t) - exact[t - 1][m])).toBeLessThan(TOL);
    }
  }
});

test("N16: a land-fetch agrees with an exact DP, which is the check N15 did not have", () => {
  const FETCH = "Search your library for a basic land card, put it onto the battlefield, then shuffle.";
  const deck = build(30, 12, (i) => ({ ...card(`Lore ${i}`, "Sorcery", 2, FETCH), tags: fetchTags({ kind: "spell", tapped: false, reach: ["G"] }) }));
  const exact = exactFetchCurve(30, 12, 8);
  const sim = simulate(deck, { trials: TRIALS, turns: 8, seed: 20260826, mulligan: false });
  for (let t = 1; t <= 8; t++) {
    for (let m = 1; m <= 8; m++) {
      expect(Math.abs(pAtLeastMana(sim, m, t) - exact[t - 1][m])).toBeLessThan(TOL);
    }
  }
});
