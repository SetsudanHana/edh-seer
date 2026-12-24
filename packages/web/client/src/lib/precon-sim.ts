import type { SimArmV1, SimJsonV1 } from "@edh-seer/matcher/sim-json";
import { manaCellOf, shareText } from "../next/mana-pair.js";
export { SIM_PLAY_NOTE } from "../next/mana-pair.js";

/** THE PRECON PAGE'S SIM TABLE, AS A MODEL (unit 4.8b). From one `<slug>.sim.json` (`edh-seer.sim/1`): the headline cells, per arm, for both arms, small on purpose; the whole distributions stay in the file and in the report.
 *
 *  ONE MODEL, TWO WRITERS: the React section (`PreconSim.tsx`) and the crawler's HTML (`precon-html.ts`) both read `preconSimView`, so they cannot say different things. Shares come through `manaCellOf` and `shareText`, the mana figure's own
 *  (whole percents from the integer count, half up; "<1%" and ">99%" at the ends), so the report and the page agree.
 *
 *  Both arms are always on a row: greedy spends everything it can pay for on our own turn, hold-up keeps back the mana for the cheapest answer or protection instant in hand and spends what is left at the end step before our turn. Neither is "the" figure.
 *  PAYABLE, NEVER "CASTABLE" (C10, owner 2026-12-16): the share is colour-blind, the share of nonland cards whose mana value fits the mana the board makes. */
export const SIM_HEADING = "How the deck plays out, turn by turn";
export const SIM_GLOSSARY = "Simulated games of this deck on its own, with no opponent: each cell is the share of games, or a count of cards, and each row says when in the turn it is measured. Two ways of spending the mana are shown side by side.";
export const SIM_RULE = "Greedy spends everything it can pay for on your own turn, so it usually makes more mana and sees more cards. Hold-up keeps back the mana for the cheapest answer or protection instant in your hand, if it can pay for one. While it holds one, payable or not, it also saves mana for ramp abilities it can use at instant speed, such as an artifact you sacrifice to find a land. Once it has held one, it spends its untapped mana at the end of the turn just before yours: on those abilities, on other abilities, and on instants and cards with flash that it is not holding. A real game usually falls between the two.";
export const SIM_PAYABLE_NOTE = "Payable share ignores colours: it is the share of the deck's nonland cards whose mana value fits the mana the board makes, shown as the 5% band that holds the middle game.";
export const SIM_INERT_NOTE = "These games have no opponents: no one attacks, counters or removes anything.";

export interface SimRowView { id: string; label: string; turn: number; greedy: string; holdUp: string }
export interface SimView {
  trials: number;
  rows: SimRowView[];
  /** "Not run: ..." as ManaPair prints it, with the abilities split by class. */
  notRun: string | null;
  /** The cards the sim played as plain cards with no abilities, or kept in hand for a cost nobody read (`read.unread`: distinct names). */
  unread: string;
}

const ARMS = ["greedy", "holdUp"] as const;
const sum = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0);
/** The sorted sample's value at index floor(n / 2): the report's own median rule (`quantiles`), from a histogram. */
export function histogramMedian(hist: readonly number[]): number {
  const idx = Math.floor(sum(hist) / 2);
  let seen = 0;
  for (let k = 0; k < hist.length; k++) { seen += hist[k]!; if (seen > idx) return k; }
  return 0;
}
/** A 5% band, b = 0..20; the last holds every nonland payable. */
export const bandText = (b: number): string => (b >= 20 ? "100%" : `${5 * b}% to under ${5 * b + 5}%`);

export function preconSimView(sim: SimJsonV1): SimView {
  const n = sim.trials;
  const rows: SimRowView[] = [];
  const row = (id: string, label: string, turn: number, cell: (a: SimArmV1, t: number) => string): void => {
    if (turn > sim.turns) return;
    rows.push({ id, label, turn, greedy: cell(sim.arms.greedy, turn - 1), holdUp: cell(sim.arms.holdUp, turn - 1) });
  };
  const share = (count: number): string => shareText(manaCellOf(count, n), n);
  row("mana-6", "Chance the board makes at least 6 mana, counting every source after the land and any mana rocks or ramp are played, before other spells", 6, (a, t) => share(a.mana.atLeast[t]![6] ?? 0));
  row("cards", "Median cards that have reached the hand, counted at the end of the turn", 8, (a, t) => String(histogramMedian(a.cardsAvailable[t]!)));
  for (const t of [4, 8]) row(`nothing-${t}`, "Games with nothing cast or activated on your own turn (ramp it could afford on top of the mana it keeps back, but saves for the end of the turn before your next one, counts as a play)", t, (a, i) => share(a.doNothing.nothingPayable[i]! + a.doNothing.onlyHeldPayable[i]! + a.doNothing.residual[i]!));
  row("held-answer", "Games holding an answer the untapped mana can pay for, at the end of the turn", 8, (a, t) => share(a.heldManaUp.answer[t]!));
  row("held-protection", "Games holding protection the untapped mana can pay for, at the end of the turn", 8, (a, t) => share(a.heldManaUp.protection[t]!));
  row("lands-2", "Chance of two or more lands in hand, after the land is played and before anything is cast", 5, (a, t) => share(a.landsInHand.lands[t]!.slice(2).reduce((x, y) => x + y, 0)));
  row("payable", "Payable share of the deck, median, from that same count of mana (after the land and any mana rocks or ramp, before other spells)", 8, (a, t) => bandText(histogramMedian(a.payableShare[t]!)));
  const un = sim.read.unhandled.filter((u) => u.clause >= 0);
  const cardLevel = new Set(sim.read.unhandled.filter((u) => u.clause < 0).map((u) => u.card)).size;
  const waits = sim.read.needsOpponents.length;
  const byClass = (c: string): number => un.filter((u) => u.class === c).length;
  const abilities = (k: number): string => (k === 1 ? "ability" : "abilities");
  const notRun = un.length + waits + cardLevel === 0 ? null
    : `Not run: ${un.length} ${abilities(un.length)} the engine reads but does not use in these games (${byClass("benefit")} benefit, ${byClass("drawback")} drawback, ${un.length - byClass("benefit") - byClass("drawback")} unknown), and ${waits} that ${waits === 1 ? "waits" : "wait"} for an opponent's action.`
      + (cardLevel > 0 ? ` ${cardLevel} ${cardLevel === 1 ? "card has" : "cards have"} triggers or text the tagger could not read.` : "");
  const k = sim.read.unread.length;
  const unread = k === 0 ? "Every card in the deck was read." : `${k} ${k === 1 ? "card is" : "cards are"} unread and played as plain cards with no abilities (one with a required extra cost stays in hand): ${sim.read.unread.join(", ")}.`;
  return { trials: n, rows, notRun, unread };
}

export { ARMS as SIM_ARMS };
export const SIM_ARM_LABEL = { greedy: "Greedy", holdUp: "Hold-up" } as const;
