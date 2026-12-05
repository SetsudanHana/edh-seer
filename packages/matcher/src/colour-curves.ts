/** THE FACTS BEHIND "COLOUR SOURCES BY TURN" (#1949): per colour, the sources that can tap for it on each turn, the probability of holding one, two or three of
 *  them, the cards that ask for the colour and when, and the sources the engine could not read. Distributions only: no target, no verdict, no gap.
 *
 *  ONE CLOCK. The source set and the online-by-turn test are `colourClock` in `mana-audit.ts`, the same code `manaAuditFull` runs; nothing here copies them. No fixer credit:
 *  fixers are separate facts. The demand grouping is `manaAuditFull`'s own (`castableManaCost` pips, `colourDeadline` due turn) without its verdict fields. */
import { pAtLeast, seen } from "@edh-seer/engine";
import { colourDeadline, colourClock, fixerClock, landOnlineBy, plainPips, COLORS, pipsByColor, type Color } from "./mana-audit.js";
import { isBasicLand } from "./static-fixers.js";
import { castableManaCost } from "./split-cost.js";
import { pCanPayByTurn, pCanPayByTurnEach } from "./mulligan.js";
import { unreadSourceNames } from "./mana-lines.js";
import type { DeckCard } from "./types.js";

/** Turns 1 to 15. */
export const TURNS: readonly number[] = Array.from({ length: 15 }, (_, i) => i + 1);

/** P(at least `k` sources held), per turn (index 0 is turn 1), at both ends: no mulligan, and the free mulligan priced. Both ship; neither is blended. */
export interface AtLeast {
  k: 1 | 2 | 3; noMulligan: number[];
  /** Absent for a library under 7 cards: no seven-card hand exists, and `pCanPayByTurn` would say 0 where the raw draw says 1. */
  mulligan?: number[];
}

/** Cards that ask for `pips` of the colour by `turn`, grouped as `manaAuditFull` groups them. */
export interface DemandGroup { pips: number; turn: number; cards: number; names: string[] }

export interface ColourCurve {
  colour: Color;
  /** Every source of the colour in the deck, on any turn. */
  supplied: number;
  /** S(t): the sources that can tap for the colour by turn t (index 0 is turn 1), a PER-SOURCE RUNNING MAXIMUM (owner 2026-12-05): the sources the clock says are online on some turn up to t. A source online by an
   *  earlier turn stays online, so S never falls, and a source that drops on the turn another arrives is not lost. The clock alone dips where a fast land (Seachrome Coast: "unless you control two or fewer other lands") is untapped
   *  on turn 3 and tapped on turn 4. */
  online: number[];
  /** The clock's own count each turn, before a source online on an earlier turn is kept: what `manaAuditFull` reads as `available`. */
  rawOnline: number[];
  atLeast: AtLeast[];
  demand: DemandGroup[];
}

export interface ColourCurves {
  turns: readonly number[];
  /** Cards in the library (the deck without its commanders). */
  library: number;
  colours: ColourCurve[];
  /** What the due turn means, as the renderer can print it. */
  demandAssumption: string;
  /** Mana lines derive could not read: they count as no colour. */
  unreadSources: string[];
  /** Every colour source of the deck, once each by whole-card name, across all colours. The renderer classifies them by the census read state. */
  sourceNames: string[];
  /** Sources of ANY mana, coloured or not, that can tap by turn t (index 0 is turn 1), each counted from the first turn it is online: the cap a conditional series cannot pass (`manaAuditFull`'s own). */
  anyManaOnline: number[];
  /** The deck's static fixers (#1951), one entry per card name, each with its own facts apart. Empty when the deck has none. No blended or weighted credit is returned. */
  fixers: FixerFacts[];
  /** Per colour any fixer grants: S(t) plus what the fixers out by t newly reach, CONDITIONAL on those fixers being out (it is not weighted by the chance of drawing one). Empty with no fixer. */
  conditional: ConditionalSeries[];
  /** Every 2 or 3 colour cost group (plain pips, as `plainPips`) computed, ordered by due turn then first name. Empty for a deck with none. */
  gold: GoldGroup[];
  /** The gold groups that are NOT computed, each with its reason and cards: never dropped. */
  goldNotComputed: GoldNotComputed[];
  goldAssumption: string;
  /** Present ONLY when the call skipped gold (`{ gold: false }`): how many groups the same call with gold on would put in `gold`. `gold` is then empty; `goldNotComputed` is still listed, for it needs no probability. */
  goldPending?: number;
}

/** What a call computes. */
export interface ColourCurvesOptions {
  /** Default true. False skips the gold joints (`goldProbabilities`), which are nearly all of the time on a three-colour deck (a median 18.6 ms a deck, up to 1.36 s, #1954); every other field is unchanged. */
  gold?: boolean;
}

/** The three tiers of a fixer's reach, named as `fixerCredit` splits them. */
export type FixerCovers = "basics" | "lands" | "all-mana";

export interface FixerFacts {
  name: string;
  /** Copies of the card in the library. */
  copies: number;
  colours: Color[];
  covers: FixerCovers;
  /** The first turn (1 to 15) it can be out on the old report's clock (`fixerClock`: a land when it taps, a nonland the turn after its mana value); null if none. */
  outTurn: number | null;
  /** P(at least one copy is among the cards seen by turn t), index 0 is turn 1: 0 before `outTurn`. */
  pSeen: number[];
  /** Per colour it grants, per turn: the sources not already that colour's that it would make tap for it by t, by its tier. 0 before `outTurn`. */
  reached: Partial<Record<Color, number[]>>;
}

export interface ConditionalSeries {
  colour: Color;
  /** The fixers the series is conditional on, by name. */
  fixers: string[];
  /** The condition as the renderer prints it: "with A, B out". */
  condition: string;
  online: number[];
}

export interface GoldGroup {
  colours: Color[];
  /** Plain pips of each colour, aligned with `colours`. */
  pips: number[];
  turn: number;
  cards: number;
  names: string[];
  /** P(each colour alone), the lowest across the colours, on the free-mulligan end (`pCanPayByTurn`). */
  pEach: number;
  /** P(all the colours together), same end. */
  pJoint: number;
}

export interface GoldNotComputed {
  colours: Color[];
  pips: number[];
  turn: number;
  cards: number;
  names: string[];
  reason: string;
}

export const GOLD_ASSUMPTION =
  "plain pips only: a hybrid or Phyrexian symbol is not a pip, so a card whose only gold is hybrid is not a group; due turn = mana value, X counted as 1";

/** P(each colour alone) and P(all together) of holding `pips` of each, from the sets of sources of each colour that are online, on the free-mulligan end. One class table (2^d, d <= 3 here) and one keep rule
 *  serve both: each alone requires only that colour's pips, so P(together) is at most P(each alone). */
export function goldProbabilities(online: readonly ReadonlySet<DeckCard>[], pips: readonly number[], turn: number, librarySize: number): { pEach: number; pJoint: number } {
  const sizes = new Array<number>(1 << online.length).fill(0);
  for (const dc of new Set(online.flatMap((s) => [...s]))) {
    sizes[online.reduce((m, s, i) => (s.has(dc) ? m | (1 << i) : m), 0)]!++;
  }
  sizes[0] = librarySize - sizes.slice(1).reduce((a, b) => a + b, 0);
  // OWNER 2026-12-05: each colour alone is read on the SAME class table and keep rule as the joint, with only that colour's pips required. The one-colour call keeps other hands: a one-source hand of a
  // 1-pip colour is mulliganed by it, but the joint table keeps that hand when it also holds a source of another group colour, which put the joint above "each alone" (EnhancedEvolution_C20 UG turn 3).
  // One walk of the hands prices the joint and each colour alone (`pCanPayByTurnEach`): the keep rule and the forced-six bottoming do not depend on the need.
  const { joint, each } = pCanPayByTurnEach(sizes, pips, turn);
  return { pEach: Math.min(...each), pJoint: joint };
}

export const DEMAND_ASSUMPTION = "due turn = mana value; X counted as 1";

export function colourCurves(deck: readonly DeckCard[], commanderNames: readonly string[] = [], options: ColourCurvesOptions = {}): ColourCurves {
  const withGold = options.gold !== false;
  const { library, basicTypes, sourcesByColor, anySources, availability } = colourClock(deck, commanderNames);
  const size = library.length;
  // PER SOURCE (owner 2026-12-05): the first turn a source is online by the clock's own test for it, scanned to `upTo`. Read once per source and colour.
  const firstMemo = new Map<string, { first: number; scanned: number }>();
  const firstOnline = (dc: DeckCard, colour: Color | undefined, upTo: number): number => {
    const key = `${colour ?? "*"}\0${dc.card.name}\0${dc.face ?? ""}`;
    const memo = firstMemo.get(key) ?? { first: Infinity, scanned: 0 };
    if (memo.first === Infinity && memo.scanned < upTo) {
      const avail = availability([dc], colour);
      for (let t = memo.scanned + 1; t <= upTo; t++) if (avail(t) > 0) { memo.first = t; break; }
      memo.scanned = upTo;
    }
    firstMemo.set(key, memo);
    return memo.first;
  };
  const colours = COLORS.map((colour): ColourCurve => {
    const sources = sourcesByColor.get(colour)!;
    const rawOnline = TURNS.map(availability(sources, colour));
    // PER SOURCE (owner 2026-12-05): a source the clock says is online on some turn <= t counts at t. Its first online turn is read once, with the clock's own test for one source.
    const first = sources.map((dc) => firstOnline(dc, colour, TURNS.length));
    const online = TURNS.map((t) => first.filter((f) => f <= t).length);
    const atLeast = ([1, 2, 3] as const).map((k): AtLeast => ({
      k,
      noMulligan: TURNS.map((t, i) => pAtLeast(k, online[i]!, seen(t), size)),
      ...(size >= 7 ? { mulligan: TURNS.map((t, i) => pCanPayByTurn([size - online[i]!, online[i]!], [k], t)) } : {}),
    }));
    const groups = new Map<string, DemandGroup>();
    for (const dc of library) {
      const pips = pipsByColor(castableManaCost(dc.card))[colour];
      if (!pips) continue;
      const turn = colourDeadline(dc.card);
      const key = `${pips}:${turn}`;
      const g = groups.get(key);
      if (g) { g.cards++; g.names.push(dc.card.name); } else groups.set(key, { pips, turn, cards: 1, names: [dc.card.name] });
    }
    const demand = [...groups.values()].sort((a, b) => b.pips - a.pips || a.turn - b.turn || b.cards - a.cards);
    return { colour, supplied: sources.length, online, rawOnline, atLeast, demand };
  });
  const sourceNames = new Set<string>();
  for (const sources of sourcesByColor.values()) for (const dc of sources) sourceNames.add(dc.card.name);

  // C4: THE STATIC FIXERS, each apart. The clock is `manaAuditFull`'s (`fixerClock`); the reached counts are `fixerCredit`'s tiers, with each source counted from its first online turn.
  const anyFirst = anySources.map((dc) => firstOnline(dc, undefined, TURNS.length));
  const anyManaOnline = TURNS.map((t) => anyFirst.filter((f) => f <= t).length);
  const { fixers: entries, fixerOut, lands } = fixerClock(library, basicTypes);
  const landFirst = new Map(lands.map((dc) => [dc, TURNS.find((t) => landOnlineBy(dc, t, basicTypes)) ?? Infinity]));
  const byName = new Map<string, typeof entries>();
  for (const f of entries) byName.set(f.dc.card.name, [...(byName.get(f.dc.card.name) ?? []), f]);
  const grantedBy = (colour: Color) => [...byName.values()].filter((fs) => fs[0]!.colours.includes(colour));
  // What a fixer of each tier newly reaches for `colour` at turn index `i`: by `fixerCredit`'s split, with every count over sources online by then.
  const tierReach = new Map<Color, { basics: number[]; lands: number[]; all: number[] }>();
  for (const colour of COLORS) {
    if (grantedBy(colour).length === 0) continue;
    const have = new Set(sourcesByColor.get(colour)!);
    const own = colours.find((c) => c.colour === colour)!.online;
    const tier = { basics: [] as number[], lands: [] as number[], all: [] as number[] };
    TURNS.forEach((t, i) => {
      const reached = lands.filter((dc) => !have.has(dc) && landFirst.get(dc)! <= t);
      const newLands = reached.length, newBasics = reached.filter(isBasicLand).length;
      const newAll = Math.max(0, anyManaOnline[i]! - own[i]!);
      tier.basics.push(Math.min(newBasics, newLands, newAll));
      tier.lands.push(Math.min(newLands, newAll));
      tier.all.push(newAll);
    });
    tierReach.set(colour, tier);
  }
  const outTurnOf = (f: (typeof entries)[number]): number | null => TURNS.find((t) => fixerOut(f.dc, t)) ?? null;
  const tierKey = (covers: FixerCovers) => (covers === "all-mana" ? "all" : covers === "lands" ? "lands" : "basics") as "all" | "lands" | "basics";
  const fixers: FixerFacts[] = [...byName.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([name, fs]) => {
    const head = fs[0]!;
    const outTurn = outTurnOf(head);
    const reached: Partial<Record<Color, number[]>> = {};
    for (const colour of head.colours) reached[colour] = TURNS.map((t, i) => (outTurn !== null && t >= outTurn ? tierReach.get(colour)![tierKey(head.covers)][i]! : 0));
    return {
      name, copies: fs.length, colours: [...head.colours], covers: head.covers, outTurn,
      pSeen: TURNS.map((t) => (outTurn !== null && t >= outTurn ? pAtLeast(1, fs.length, seen(t), size) : 0)),
      reached,
    };
  });
  const conditional: ConditionalSeries[] = COLORS.flatMap((colour): ConditionalSeries[] => {
    const granting = fixers.filter((f) => f.colours.includes(colour));
    if (granting.length === 0) return [];
    const own = colours.find((c) => c.colour === colour)!.online;
    const tier = tierReach.get(colour)!;
    const online = TURNS.map((t, i) => {
      const out = granting.filter((f) => f.outTurn !== null && t >= f.outTurn);
      const reach = out.some((f) => f.covers === "all-mana") ? tier.all[i]! : out.some((f) => f.covers === "lands") ? tier.lands[i]! : out.length > 0 ? tier.basics[i]! : 0;
      // The cap `manaAuditFull` uses: never more than every source of any mana, so a fixer cannot outrun the land count.
      return Math.min(own[i]! + reach, Math.max(own[i]!, anyManaOnline[i]!));
    });
    const names = granting.map((f) => f.name);
    return [{ colour, fixers: names, condition: `with ${names.join(", ")} out`, online }];
  });

  // C5: EVERY 2 TO 5 COLOUR COST GROUP, grouped as `manaAuditFull` groups its gold (plain pips per colour, due turn), computed or listed.
  const groups = new Map<string, { colours: Color[]; pips: number[]; turn: number; names: string[] }>();
  for (const dc of library) {
    const pipsOf = plainPips(castableManaCost(dc.card));
    const cs = COLORS.filter((c) => (pipsOf[c] ?? 0) > 0);
    if (cs.length < 2) continue;
    const turn = colourDeadline(dc.card);
    const key = `${cs.map((c) => c + pipsOf[c]).join("")}:${turn}`;
    const g = groups.get(key);
    if (g) g.names.push(dc.card.name);
    else groups.set(key, { colours: cs, pips: cs.map((c) => pipsOf[c]!), turn, names: [dc.card.name] });
  }
  const order = (a: { turn: number; names: string[] }, b: { turn: number; names: string[] }) => a.turn - b.turn || (a.names[0]! < b.names[0]! ? -1 : a.names[0]! > b.names[0]! ? 1 : 0);
  const gold: GoldGroup[] = [];
  const goldNotComputed: GoldNotComputed[] = [];
  let goldPending = 0;
  for (const g of [...groups.values()].map((x) => ({ ...x, names: [...x.names].sort() })).sort(order)) {
    const reason = g.colours.length === 4 ? "four-colour cost" : g.colours.length === 5 ? "five-colour cost"
      : g.colours.length === 3 && g.turn > 6 ? "three-colour cost due after turn 6" : size < 7 ? "library under 7 cards" : null;
    const common = { colours: g.colours, pips: g.pips, turn: g.turn, cards: g.names.length, names: g.names };
    if (reason) { goldNotComputed.push({ ...common, reason }); continue; }
    if (!withGold) { goldPending++; continue; }
    const online = g.colours.map((c) => new Set(sourcesByColor.get(c)!.filter((dc) => firstOnline(dc, c, g.turn) <= g.turn)));
    gold.push({ ...common, ...goldProbabilities(online, g.pips, g.turn, size) });
  }
  return {
    turns: TURNS, library: size, colours, demandAssumption: DEMAND_ASSUMPTION,
    unreadSources: unreadSourceNames(library), sourceNames: [...sourceNames].sort(),
    anyManaOnline, fixers, conditional, gold, goldNotComputed, goldAssumption: GOLD_ASSUMPTION,
    ...(withGold ? {} : { goldPending }),
  };
}
