/** THE FACTS BEHIND "COLOUR SOURCES BY TURN" (#1949): per colour, the sources that can tap for it on each turn, the probability of holding one, two or three of
 *  them, the cards that ask for the colour and when, and the sources the engine could not read. Distributions only: no target, no verdict, no gap.
 *
 *  ONE CLOCK. The source set and the online-by-turn test are `colourClock` in `mana-audit.ts`, the same code `manaAuditFull` runs; nothing here copies them. No fixer credit:
 *  fixers are separate facts. The demand grouping is `manaAuditFull`'s own (`castableManaCost` pips, `colourDeadline` due turn) without its verdict fields. */
import { pAtLeast, seen } from "@edh-seer/engine";
import { colourDeadline, colourClock, COLORS, pipsByColor, type Color } from "./mana-audit.js";
import { castableManaCost } from "./split-cost.js";
import { pCanPayByTurn } from "./mulligan.js";
import { unreadSourceNames } from "./mana-lines.js";
import type { DeckCard } from "./types.js";

/** Turns 1 to 15. */
export const TURNS: readonly number[] = Array.from({ length: 15 }, (_, i) => i + 1);

/** P(at least `k` sources held), per turn (index 0 is turn 1), at both ends: no mulligan, and the free mulligan priced. Both ship; neither is blended. */
export interface AtLeast { k: 1 | 2 | 3; noMulligan: number[]; mulligan: number[] }

/** Cards that ask for `pips` of the colour by `turn`, grouped as `manaAuditFull` groups them. */
export interface DemandGroup { pips: number; turn: number; cards: number; names: string[] }

export interface ColourCurve {
  colour: Color;
  /** Every source of the colour in the deck, on any turn. */
  supplied: number;
  /** S(t): the sources that can tap for the colour by turn t (index 0 is turn 1). */
  online: number[];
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
  /** The colour sources whose card was read by the model rather than the grammar. */
  modelReadSources: string[];
}

export const DEMAND_ASSUMPTION = "due turn = mana value; X counted as 1";

export function colourCurves(deck: readonly DeckCard[], commanderNames: readonly string[] = []): ColourCurves {
  const { library, sourcesByColor, availability } = colourClock(deck, commanderNames);
  const size = library.length;
  const colours = COLORS.map((colour): ColourCurve => {
    const sources = sourcesByColor.get(colour)!;
    const online = TURNS.map(availability(sources, colour));
    const atLeast = ([1, 2, 3] as const).map((k): AtLeast => ({
      k,
      noMulligan: TURNS.map((t, i) => pAtLeast(k, online[i]!, seen(t), size)),
      mulligan: TURNS.map((t, i) => pCanPayByTurn([size - online[i]!, online[i]!], [k], t)),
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
    return { colour, supplied: sources.length, online, atLeast, demand };
  });
  const modelRead = new Set<string>();
  for (const sources of sourcesByColor.values()) {
    for (const dc of sources) if ((dc.tags as { clauseSource?: string } | null)?.clauseSource === "model") modelRead.add(dc.card.name);
  }
  return {
    turns: TURNS, library: size, colours, demandAssumption: DEMAND_ASSUMPTION,
    unreadSources: unreadSourceNames(library), modelReadSources: [...modelRead].sort(),
  };
}
