/** THE UNREAD-SEMANTICS FALSIFIER'S PURE HALF (rebuild unit 4.5d, #1982; spec D1 P16 and section 3). No Mongo, no Node import except in the instrument itself.
 *
 *  Two things. (1) SYN-U, the D1 gate: 36 read Forests, one unread land typed `Land — Forest`, one unread Sol Ring with its printed text and 61 `Vanilla 3`, through the entry's own call, 2,000 trials. It FAILS if the unread Sol Ring adds mana in any game (the board makes more mana than lands were played) or if the
 *  unread Forest-typed land fails to tap for one mana in any game (the board makes less). Checked per game and per turn, T1-T8, zero tolerance.
 *  (2) Over a deck set: the unread cards and unread lands each deck holds, and what the unread semantics move: P(at least 6 mana on T6) from the entry's own run against the same run with the unread cards read as they were before the unit (`unreadAsPrinted`, the same seed), so the difference is the semantics and nothing else. */
import { simulateCanonical, type SimEntryResult } from "@edh-seer/matcher/sim-entry";
import { answerNames } from "@edh-seer/matcher/sim-held-answers";
import { countsAsLand } from "@edh-seer/matcher/typeline";
import type { DeckCard } from "@edh-seer/matcher/types";
import type { DeckInputs } from "./sim-frozen-equality-core.js";

export type { DeckInputs };
export const ARMS = [{ name: "greedy", holdUp: 0 }, { name: "holdUp", holdUp: "held" }] as const;
export type Arm = (typeof ARMS)[number];
export const SYN_TRIALS = 2000;
export const SYN_TURNS = 8;
export const SYN_SEED_DECK = "SYN-U";
/** Sol Ring's printed text, from the corpus. */
export const SOL_RING_TEXT = "{T}: Add {C}{C}.";

const card = (name: string, typeLine: string, manaValue: number, oracleText: string, manaCost?: string): DeckCard =>
  ({ card: { name, typeLine, oracleText, keywords: [], colors: [], manaValue, ...(manaCost ? { manaCost } : {}) } as never, tags: null });

/** SYN-U's 99 cards. The 36 Forests are READ: they carry a `{T}: Add {G}` line, so the unread land is the one card of its kind. */
export function synU(): DeckInputs {
  const tapG = { oracleId: "syn-u", schemaVersion: 0, promptVersion: 0, model: "test", characteristics: { types: [], subtypes: [], supertypes: [], keywords: [], colors: [], identity: [], cmc: 0, power: null, toughness: null, token: false }, abilities: [],
    manaLines: [{ face: 0, source: "activated", repeats: "per-cycle", cost: { mana: 0, tap: true, sacrificeSelf: false, sacrificeOther: false, life: 0, counters: null, tapOther: false, loyalty: null, consumes: [], other: [] }, colours: ["G"], colourless: 0, anyColour: null,
      amount: { fixed: 1, scales: null }, net: 1, unread: false, gate: null, restriction: null, timing: "now", producesToken: null, trigger: null }] } as unknown as NonNullable<DeckCard["tags"]>;
  const library: DeckCard[] = [
    ...Array.from({ length: 36 }, (_, i) => ({ ...card(`Forest ${i}`, "Basic Land — Forest", 0, ""), tags: tapG })),
    card("Unread Forest", "Land — Forest", 0, ""),
    card("Sol Ring", "Artifact", 1, SOL_RING_TEXT, "{1}"),
    ...Array.from({ length: 61 }, (_, i) => card(`Vanilla 3 ${i}`, "Sorcery", 3, "", "{3}")),
  ];
  return { id: SYN_SEED_DECK, commanders: [], library };
}

export function entryRun(deck: DeckInputs, arm: Arm, trials: number, turns: number, over: { unreadAsPrinted?: boolean; landsInHand?: "perGame"; observe?: NonNullable<Parameters<typeof simulateCanonical>[2]["observe"]> } = {}): SimEntryResult {
  const held = answerNames([...deck.commanders, ...deck.library]);
  return simulateCanonical(deck.commanders, deck.library, { trials, turns, holdUp: arm.holdUp, answers: held.answers, protection: held.protection, ...over });
}

export interface SynReport {
  trials: number; gameTurns: number;
  /** Game-turns on which the board made more (less) mana than the lands played: the Sol Ring added mana (a land did not tap). */
  extraMana: number; shortMana: number;
  /** Game-turns on which "Unread Forest" was on the battlefield (it must be above 0), and those on which it did not tap for exactly one mana, or had no {G} in its colour mask. */
  onBoard: number; notOneMana: number; notGreen: number;
  first?: string;
}

const GREEN = 1 << 4;
export const UNREAD_LAND = "Unread Forest";

/** One game-turn's board, as the observer sees it: the unread land's own contribution (`TurnView.landNames`, `landSources`). */
export function observeUnreadLand(acc: Pick<SynReport, "onBoard" | "notOneMana" | "notGreen" | "first">, v: { trial: number; turn: number; landNames: readonly string[]; landSources: readonly { name: string; mana: number; colors: number }[] }): void {
  if (!v.landNames.includes(UNREAD_LAND)) return;
  acc.onBoard++;
  const src = v.landSources.find((x) => x.name === UNREAD_LAND);
  if (src === undefined || src.mana !== 1) { acc.notOneMana++; acc.first ??= `game ${v.trial} T${v.turn}: the unread land taps for ${src?.mana ?? "nothing"}`; }
  else if ((src.colors & GREEN) === 0) { acc.notGreen++; acc.first ??= `game ${v.trial} T${v.turn}: the unread land's colour mask ${src.colors} has no {G}`; }
}

/** The SYN-U gate over one run's per-game values: per game and turn, the mana the board made against the lands played; and the observed unread land. */
export function synViolations(r: SimEntryResult["result"], trials: number, turns: number, seen: Pick<SynReport, "onBoard" | "notOneMana" | "notGreen" | "first"> = { onBoard: 0, notOneMana: 0, notGreen: 0 }): SynReport {
  const g = r.landsInHandGames;
  if (!g || r.manaAt.length < turns || g.played.length < turns) throw new Error("the entry returned no per-game values");
  let extra = 0, short = 0;
  let first = seen.first;
  for (let T = 1; T <= turns; T++) for (let k = 0; k < trials; k++) {
    const made = r.manaAt[T - 1]![k]!, lands = g.played[T - 1]![k]!;
    if (made > lands) { extra++; first ??= `game ${k} T${T}: ${made} mana from ${lands} lands played (a source that is no land added mana)`; }
    if (made < lands) { short++; first ??= `game ${k} T${T}: ${made} mana from ${lands} lands played (a land did not tap)`; }
  }
  return { trials, gameTurns: trials * turns, extraMana: extra, shortMana: short, onBoard: seen.onBoard, notOneMana: seen.notOneMana, notGreen: seen.notGreen, ...(first ? { first } : {}) };
}

/** SYN-U passes when nothing deviates and the unread land was on the battlefield at least once. */
export const synOk = (r: SynReport): boolean => r.extraMana === 0 && r.shortMana === 0 && r.notOneMana === 0 && r.notGreen === 0 && r.onBoard > 0;

export function synCheck(trials = SYN_TRIALS, turns = SYN_TURNS, deck: DeckInputs = synU()): SynReport {
  const seen = { onBoard: 0, notOneMana: 0, notGreen: 0 } as Pick<SynReport, "onBoard" | "notOneMana" | "notGreen" | "first">;
  const r = entryRun(deck, ARMS[0], trials, turns, { landsInHand: "perGame", observe: (v) => observeUnreadLand(seen, v) }).result;
  return synViolations(r, trials, turns, seen);
}

/** One deck, one arm, over the deck set. */
export interface UnreadReport {
  deck: string; arm: string; trials: number;
  /** Cards of the library and commanders with no tags, and the lands among them; the lands read by type line (a basic land type) as the entry marks them. */
  unreadCards: number; unreadLands: number; unreadLandsByType: number;
  /** P(at least 6 mana on T6), with the unread semantics and with the unread cards read as printed. */
  p6: number; p6Printed: number;
}

export const TURN6 = 6;
const pSix = (r: SimEntryResult["result"]): number => { const col = r.manaAt[TURN6 - 1] ?? []; return col.length === 0 ? 0 : col.filter((v) => v >= 6).length / col.length; };

export function unreadCheck(deck: DeckInputs, arm: Arm, trials = SYN_TRIALS, run: (d: DeckInputs, a: Arm, t: number, printed: boolean) => SimEntryResult["result"] = (d, a, t, printed) => entryRun(d, a, t, TURN6, printed ? { unreadAsPrinted: true } : {}).result): UnreadReport {
  const all = [...deck.commanders, ...deck.library];
  const unread = all.filter((dc) => dc.tags === null);
  const marked = run(deck, arm, trials, false);
  return {
    deck: deck.id, arm: arm.name, trials, unreadCards: unread.length, unreadLands: unread.filter((dc) => countsAsLand(dc.card)).length,
    unreadLandsByType: unread.filter((dc) => countsAsLand(dc.card) && (marked.unread?.landsByType ?? []).includes(dc.card.name)).length,
    p6: pSix(marked), p6Printed: pSix(run(deck, arm, trials, true)),
  };
}

export interface UnreadSummary { deckArms: number; decks: number; decksWithUnread: number; unreadCards: number; unreadLands: number; unreadLandsByType: number; largest: UnreadReport | undefined; lines: string[] }

export function summariseUnread(reports: readonly UnreadReport[]): UnreadSummary {
  const per = (arm: string): UnreadReport[] => reports.filter((r) => r.arm === arm);
  const first = per(reports[0]?.arm ?? "");
  const move = (r: UnreadReport): number => r.p6 - r.p6Printed;
  const largest = [...reports].filter((r) => r.p6 !== r.p6Printed).sort((a, b) => Math.abs(move(b)) - Math.abs(move(a)))[0];
  const pct = (x: number): string => `${x >= 0 ? "+" : ""}${(100 * x).toFixed(2)}pp`;
  const lines: string[] = [
    `decks: ${first.length}; with at least one unread card: ${first.filter((r) => r.unreadCards > 0).length}; unread cards ${first.reduce((n, r) => n + r.unreadCards, 0)} (lands ${first.reduce((n, r) => n + r.unreadLands, 0)}, of them read by type line ${first.reduce((n, r) => n + r.unreadLandsByType, 0)})`,
    ...[...new Set(reports.map((r) => r.arm))].map((arm) => {
      const rs = per(arm);
      const moved = rs.filter((r) => r.p6 !== r.p6Printed);
      const mean = rs.reduce((n, r) => n + move(r), 0) / Math.max(1, rs.length);
      return `  ${arm}: ${rs.length} decks, ${moved.length} with P(>=6 mana on T${TURN6}) moved; mean move ${pct(mean)}`;
    }),
    ...(largest ? [`largest per-deck move in P(>=6 mana on T${TURN6}): ${largest.deck} [${largest.arm}] ${pct(move(largest))} (${(100 * largest.p6Printed).toFixed(2)}% -> ${(100 * largest.p6).toFixed(2)}%; ${largest.unreadCards} unread cards, ${largest.unreadLands} unread lands)`] : [`largest per-deck move in P(>=6 mana on T${TURN6}): none; no deck-arm moved`]),
    ...reports.filter((r) => r.unreadCards > 0).map((r) => `  ${r.deck} [${r.arm}]: unread ${r.unreadCards} (lands ${r.unreadLands}, by type line ${r.unreadLandsByType}); P(>=6 on T${TURN6}) ${(100 * r.p6Printed).toFixed(2)}% -> ${(100 * r.p6).toFixed(2)}% (${pct(move(r))})`),
  ];
  return { deckArms: reports.length, decks: first.length, decksWithUnread: first.filter((r) => r.unreadCards > 0).length, unreadCards: first.reduce((n, r) => n + r.unreadCards, 0), unreadLands: first.reduce((n, r) => n + r.unreadLands, 0), unreadLandsByType: first.reduce((n, r) => n + r.unreadLandsByType, 0), largest, lines };
}
