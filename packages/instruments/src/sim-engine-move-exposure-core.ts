/** THE FLAG-OFF EXPOSURE COUNT FOR THE PRE-REGISTRATION CAP (`sim-engine-move.ts --mode clauses-exposure`; E5b T6, #1993), pure half. No Mongo, no Node import.
 *
 *  THE BOUND. A game `--mode clauses` calls MOVED holds, at or before its first differing turn, a run-clause fire or a changed card (cast, in hand, on the battlefield or in the command zone). A run clause is a clause of a card the flag-on plan runs, so a movable game holds, by T10, a TOUCHED card: one the flag-on plan runs a clause of, or a changed one (`clause-changed.ts`).
 *  The share of games that SEE a touched card by T10, counted on the flag-OFF arm alone (a game's cards do not depend on the flag: the same shuffle, the same draws as long as the games agree), is an upper bound on the share that can move. The cap is that share plus a margin. THIS COUNT IS NOT THE GATE: the flag-on arm is never run for it.
 *  SEEN: a card of the touched set reached the hand (the kept opening hand, a draw, a tutor: the engine's `drawn` set, read at each turn's `observe`), stands on the battlefield as a land (`landNames`), or is a commander (command zone, or the hand for an accelerant commander: from turn 1). */
import type { ChangeReason } from "@edh-seer/matcher/sim-clause-changed";

export const KINDS = ["any", "lost", "gained", "classMark"] as const;
export type Kind = (typeof KINDS)[number];
export interface TouchedCard { name: string; commander: boolean; lost: boolean; gained: boolean; classMark: boolean }
/** The helper's `ChangedCard`, as much of it as is read here. */
export interface ChangedLike { name: string; reasons: readonly ChangeReason[]; commander: boolean }
export interface RanLike { name: string; commander: boolean }

/** Every card the flip touches: the changed cards (the helper's reasons, `class` and `mark` together) and every card whose flag-on plan runs a clause. One entry per name, sorted by name. */
export function touchedCards(changed: readonly ChangedLike[], ran: readonly RanLike[]): TouchedCard[] {
  const by = new Map<string, TouchedCard>();
  const at = (name: string, commander: boolean): TouchedCard => { let e = by.get(name); if (e === undefined) { e = { name, commander, lost: false, gained: false, classMark: false }; by.set(name, e); } else if (commander) e.commander = true; return e; };
  for (const c of changed) { const e = at(c.name, c.commander); if (c.reasons.includes("lost")) e.lost = true; if (c.reasons.includes("gained")) e.gained = true; if (c.reasons.includes("class") || c.reasons.includes("mark")) e.classMark = true; }
  for (const r of ran) at(r.name, r.commander);
  return [...by.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/** Per kind: the names, and whether a COMMANDER of the kind exists (it is in the game from turn 1). */
export type KindSets = Record<Kind, { names: Set<string>; commander: boolean }>;
export function kindSetsOf(touched: readonly TouchedCard[]): KindSets {
  const out = Object.fromEntries(KINDS.map((k) => [k, { names: new Set<string>(), commander: false }])) as KindSets;
  for (const t of touched) for (const k of KINDS) if (k === "any" || t[k]) { out[k].names.add(t.name); if (t.commander) out[k].commander = true; }
  return out;
}

/** Is a card of `names` in the hand's history or on the battlefield as a land? */
export function seenNow(drawn: ReadonlySet<string>, landNames: readonly string[], names: ReadonlySet<string>): boolean {
  if (names.size === 0) return false;
  for (const n of names) if (drawn.has(n)) return true;
  for (const n of landNames) if (names.has(n)) return true;
  return false;
}

/** The first turn (1-indexed) each game saw a touched card, per kind; an unset entry is "never by the last observed turn". */
export class ExposureTracker {
  readonly first: Record<Kind, (number | undefined)[]> = { any: [], lost: [], gained: [], classMark: [] };
  constructor(private readonly sets: KindSets) {}
  /** Call at every turn's `observe` (`drawn` is the engine's per-game set of names that reached the hand). */
  observe(trial: number, turn: number, drawn: ReadonlySet<string>, landNames: readonly string[]): void {
    for (const k of KINDS) {
      if (this.first[k][trial] !== undefined) continue;
      const s = this.sets[k];
      if (s.commander || seenNow(drawn, landNames, s.names)) this.first[k][trial] = turn;
    }
  }
}

export interface ExposureRow {
  deck: string; arm: "greedy" | "held"; games: number; exposedT4: number; exposedT8: number; exposedT10: number;
  /** Games that see, by T10, a touched card with that change reason (a game may count in several). */
  byKind: { lost: number; gained: number; classMark: number };
  touchedCards: string[]; changedCount: number; ranCount: number;
  /** A commander is among the touched cards (it is seen from turn 1, so every game of the deck-arm is exposed). */
  commanderTouched: boolean;
}
export function exposureRow(deck: string, arm: "greedy" | "held", games: number, t: ExposureTracker, touched: readonly TouchedCard[], changedCount = 0, ranCount = 0): ExposureRow {
  const by = (k: Kind, turn: number): number => { let n = 0; for (let g = 0; g < games; g++) { const f = t.first[k][g]; if (f !== undefined && f <= turn) n++; } return n; };
  return { deck, arm, games, exposedT4: by("any", 4), exposedT8: by("any", 8), exposedT10: by("any", 10), byKind: { lost: by("lost", 10), gained: by("gained", 10), classMark: by("classMark", 10) }, touchedCards: touched.map((x) => x.name), changedCount, ranCount, commanderTouched: touched.some((x) => x.commander) };
}

/** Nearest-rank percentile of a list (any order). */
export function percentile(xs: readonly number[], p: number): number {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil(p * s.length) - 1))]!;
}
export interface ExposureSummary {
  deckArms: number; games: number;
  /** Per deck-arm T10 exposure share: median (lower), p90 (nearest rank), max. */
  median: number; p90: number; max: number; maxAt: string;
  /** The same over the deck-arms that hold at least one touched card. */
  medianTouched: number; p90Touched: number; touchedDeckArms: number;
  pooledT4: number; pooledT8: number; pooledT10: number;
  pooledByKind: { lost: number; gained: number; classMark: number };
  zeroTouchedDecks: string[];
}
export function summariseExposure(rows: readonly ExposureRow[]): ExposureSummary {
  const share = (r: ExposureRow): number => (r.games === 0 ? 0 : r.exposedT10 / r.games);
  const shares = rows.map(share), touchedShares = rows.filter((r) => r.touchedCards.length > 0).map(share);
  const lowMedian = (xs: number[]): number => (xs.length === 0 ? 0 : [...xs].sort((a, b) => a - b)[Math.floor((xs.length - 1) / 2)]!);
  const games = rows.reduce((n, r) => n + r.games, 0);
  const sum = (f: (r: ExposureRow) => number): number => (games === 0 ? 0 : rows.reduce((n, r) => n + f(r), 0) / games);
  const top = rows.reduce<ExposureRow | undefined>((b, r) => (b === undefined || share(r) > share(b) ? r : b), undefined);
  const decks = new Map<string, boolean>();
  for (const r of rows) decks.set(r.deck, (decks.get(r.deck) ?? true) && r.touchedCards.length === 0);
  return {
    deckArms: rows.length, games, median: lowMedian(shares), p90: percentile(shares, 0.9), max: shares.length === 0 ? 0 : Math.max(...shares), maxAt: top === undefined ? "" : `${top.deck} [${top.arm}]`,
    medianTouched: lowMedian(touchedShares), p90Touched: percentile(touchedShares, 0.9), touchedDeckArms: touchedShares.length,
    pooledT4: sum((r) => r.exposedT4), pooledT8: sum((r) => r.exposedT8), pooledT10: sum((r) => r.exposedT10),
    pooledByKind: { lost: sum((r) => r.byKind.lost), gained: sum((r) => r.byKind.gained), classMark: sum((r) => r.byKind.classMark) },
    zeroTouchedDecks: [...decks].filter(([, z]) => z).map(([d]) => d).sort(),
  };
}

/** What the count does not see (written into the md header and the json `caveats`). */
export const EXPOSURE_CAVEATS: readonly string[] = [
  "OBSERVE LAG: `observe` fires after the land drop, the accelerants, the draw and the cast-time tutor, but before the plain-spell step and the end step. A card that reaches the hand, or a land fetched to the battlefield, after turn n's observe is first counted at turn n+1.",
  "So a card that reaches the hand in T10's plain or end step is never counted, and the T4 and T8 columns lag by up to one turn (a card first held at turn n after observe shows at n+1).",
  "The T7 gate run must check, per deck-arm, that the moved games are a subset of the exposed games (moved <= exposed at T10), and the cap carries a margin for this lag.",
];
const pc = (x: number): string => `${(100 * x).toFixed(2)}%`;
export function exposureMarkdown(s: ExposureSummary, commit: string, rows: readonly ExposureRow[], trials: number): string[] {
  const out = [`# E5b T6: flag-off exposure count for the pre-registration cap (commit ${commit})`, "",
    "**This is the flag-OFF arm only, NOT THE GATE.** The flag-on arm is never run for it. A game `--mode clauses` calls moved holds, by its first differing turn, a run-clause fire or a changed card; both need a TOUCHED card (the flag-on plan runs a clause of it, or it is changed). The share of games that see a touched card by T10 is therefore an upper bound on the share that can move; the cap is that share plus a margin.", "",
    "## Caveats", "", ...EXPOSURE_CAVEATS.map((c) => `- ${c}`), "",
    `Both arms (greedy, held), ${trials} games per deck-arm, T10, the entry seed. SEEN = the card reached the hand (kept opening hand, draw, tutor), is a land on the battlefield, or is a commander (from turn 1). Kinds are the helper's reasons: lost, gained, class or mark; a game counts in every kind it sees.`, "",
    "## Summary", "",
    `- Deck-arms ${s.deckArms} (${s.games} games); with a touched card ${s.touchedDeckArms}.`,
    `- Per deck-arm T10 exposure share: median ${pc(s.median)}, p90 ${pc(s.p90)}, max ${pc(s.max)} (${s.maxAt}).`,
    `- Over the deck-arms with a touched card only: median ${pc(s.medianTouched)}, p90 ${pc(s.p90Touched)}.`,
    `- POOLED share of games seeing a touched card: by T4 ${pc(s.pooledT4)}, by T8 ${pc(s.pooledT8)}, by T10 ${pc(s.pooledT10)}.`,
    `- Pooled by kind at T10: lost ${pc(s.pooledByKind.lost)}, gained ${pc(s.pooledByKind.gained)}, class/mark ${pc(s.pooledByKind.classMark)}.`,
    `- Decks with zero touched cards (exposure 0): ${s.zeroTouchedDecks.length}${s.zeroTouchedDecks.length > 0 ? `: ${s.zeroTouchedDecks.join("; ")}` : ""}.`, "",
    "## Per deck-arm", "", "| deck | arm | touched | T4 | T8 | T10 | lost | gained | class/mark |", "|---|---|---|---|---|---|---|---|---|",
    ...rows.map((r) => `| ${r.deck} | ${r.arm} | ${r.touchedCards.length} | ${pc(r.exposedT4 / r.games)} | ${pc(r.exposedT8 / r.games)} | ${pc(r.exposedT10 / r.games)} | ${pc(r.byKind.lost / r.games)} | ${pc(r.byKind.gained / r.games)} | ${pc(r.byKind.classMark / r.games)} |`), ""];
  return out;
}

/** THE PRE-REGISTRATION DRAFT (`--prereg-out FILE --margin X`; E5b T6b): per deck-arm cap = its T10 exposure share + X points, capped at 1; `capTotal` = the pooled share + X points; `cells` empty (the controller fills the directions by hand); `exposure` is provenance, which `parsePrereg` ignores. */
/** Rounded UP at 6 decimals (a cap is never below the true share); 1e-6 is taken off before the ceiling so float noise (0.07 + 0.01) does not tip a value up a step. */
const ceil6 = (x: number): number => Math.ceil(x * 1e6 - 1e-6) / 1e6;
export interface PreregDraft { cells: Record<string, never>; capTotal: number; capByDeckArm: Record<string, number>; exposure: { commit: string; margin: number; trials: number; decks: number; source: "clauses-exposure" } }
export function preregDraft(rows: readonly ExposureRow[], marginPoints: number, commit: string, trials: number): PreregDraft {
  const capByDeckArm: Record<string, number> = {};
  let games = 0, exposed = 0;
  for (const r of rows) { capByDeckArm[`${r.deck}|${r.arm}`] = Math.min(1, ceil6((r.games === 0 ? 0 : r.exposedT10 / r.games) + marginPoints / 100)); games += r.games; exposed += r.exposedT10; }
  return { cells: {}, capTotal: Math.min(1, ceil6((games === 0 ? 0 : exposed / games) + marginPoints / 100)), capByDeckArm, exposure: { commit, margin: marginPoints, trials, decks: new Set(rows.map((r) => r.deck)).size, source: "clauses-exposure" } };
}

/** THE STATIC EFFECT TABLE (`--effects-md FILE`; E5b T6b). Per touched card, what the flag-OFF extractors did and what the flag-ON plan runs, read from plans and card data alone: NO game outcome is read, no flag-on game is counted.
 *  OFF (coarse): `drawOf` -> draw; `landToHandOf` > 0 -> land-to-hand/ramp search; any other extractor acting (the changed set's "lost" reason: a tutor, a land-fetch branch, a search-hand) -> tutor; else none. The mana path is not an extractor and is unchanged by the flip, so OFF never reads "mana".
 *  ON (coarse): the card's compiled clauses (`compileClauses`; a card the plan runs is run whole, a commander's triggered ones only), classified by their steps in a fixed priority. */
export const EFFECT_CLASSES = ["draw", "land-to-hand/ramp search", "tutor", "mana", "discard", "life", "mill", "other", "none"] as const;
export type EffectClass = (typeof EFFECT_CLASSES)[number];
export function offClassOf(x: { draws: boolean; landToHand: boolean; lost: boolean }): EffectClass {
  if (x.draws) return "draw";
  if (x.landToHand) return "land-to-hand/ramp search";
  return x.lost ? "tutor" : "none";
}
export function onClassOf(defs: readonly { kind: string; steps: readonly { op: string; to?: string; object?: unknown }[] }[]): EffectClass {
  const ops = new Set<EffectClass>();
  for (const d of defs) for (const s of d.steps) {
    if (s.op === "search") ops.add(s.to === "battlefield" || /land/i.test(JSON.stringify(s.object ?? "")) ? "land-to-hand/ramp search" : "tutor");
    else if (s.op === "draw") ops.add("draw");
    else if (s.op === "add-mana") ops.add("mana");
    else if (s.op === "discard") ops.add("discard");
    else if (s.op === "gain-life" || s.op === "lose-life") ops.add("life");
    else if (s.op === "mill") ops.add("mill");
    else ops.add("other");
  }
  // Priority: what the extractors moved first (tutor, draw, land search), then the rest.
  for (const c of ["tutor", "draw", "land-to-hand/ramp search", "discard", "life", "mill", "mana", "other"] as const) if (ops.has(c)) return c;
  return "none";
}
export interface EffectEntry { deck: string; card: string; off: EffectClass; on: EffectClass; copies: number }
export interface EffectRow { off: EffectClass; on: EffectClass; cards: number; slots: number; decks: number; top: { name: string; decks: number }[] }
export function effectsTable(entries: readonly EffectEntry[], topN = 5): EffectRow[] {
  const by = new Map<string, { off: EffectClass; on: EffectClass; slots: number; decks: Set<string>; perCard: Map<string, Set<string>> }>();
  for (const e of entries) {
    const k = `${e.off}\u0000${e.on}`;
    let g = by.get(k);
    if (g === undefined) { g = { off: e.off, on: e.on, slots: 0, decks: new Set(), perCard: new Map() }; by.set(k, g); }
    g.slots += e.copies; g.decks.add(e.deck);
    const ds = g.perCard.get(e.card) ?? new Set<string>(); ds.add(e.deck); g.perCard.set(e.card, ds);
  }
  const idx = (c: EffectClass): number => EFFECT_CLASSES.indexOf(c);
  return [...by.values()].map((g) => ({ off: g.off, on: g.on, cards: g.perCard.size, slots: g.slots, decks: g.decks.size, top: [...g.perCard].map(([name, d]) => ({ name, decks: d.size })).sort((a, b) => b.decks - a.decks || (a.name < b.name ? -1 : 1)).slice(0, topN) }))
    .sort((a, b) => b.slots - a.slots || idx(a.off) - idx(b.off) || idx(a.on) - idx(b.on));
}
export function effectsMarkdown(rows: readonly EffectRow[], commit: string): string[] {
  return [`# E5b T6b: static effect-class transitions of the clause flip (commit ${commit})`, "",
    "**Static plan information only: no game outcome is read and no flag-on game is counted.** The directions of the pre-registration come from here.", "",
    "Per touched card (a changed card, or one whose flag-on plan runs a clause), over the decks (S-FIX left out): OFF = what the flag-off extractors did, ON = what the flag-on clauses do. COARSE: OFF reads `drawOf` and `landToHandOf`, and any other acting extractor (the changed set's `lost` reason) is called `tutor` (it may be a land-fetch branch or a search-hand); a card the changed set does not list but whose plan runs is read as unchanged (OFF = ON). ON reads the card's compiled clauses by step, one class per card in the order tutor, draw, land-to-hand/ramp search, discard, life, mill, mana, other; the mana path owns mana in both arms, so `mana` on the ON side is the clause's own add-mana step, not a change. `slots` = copies in the deck lists, `decks` = decks holding the card.", "",
    "| off | on | cards | slots | decks | top cards (decks) |", "|---|---|---|---|---|---|",
    ...rows.map((r) => `| ${r.off} | ${r.on} | ${r.cards} | ${r.slots} | ${r.decks} | ${r.top.map((t) => `${t.name} (${t.decks})`).join("; ")} |`), ""];
}
