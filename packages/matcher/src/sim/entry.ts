/** THE REBUILT SIMULATION'S ENTRY (rebuild unit 4.1, #1955). Every later sim figure runs through here, so
 *  every later figure is reproducible byte for byte: the same cards give the same canonical text, the same
 *  seed and the same array order, whatever order they arrived in.
 *
 *  Its import graph is held free of the banned transcendental calls by `transcendental.test.ts`
 *  (spec D1 §6). It calls the FORK (`engine/legacy.ts`, unit E1), the options-on path of `simulate` with its options folded in: the frozen report's own calls (`manaModel`) are
 *  untouched and still live in goldfish.ts. */
import { boardCheck, extraCheck, simulateLegacy, zoneCheck, type LegacyOptions, type LegacyResult } from "./engine/legacy.js";
import { boardMemoCheck, heldUpCheck } from "./engine/legacy-support.js";
import { newSharedGames, type SharedGames } from "./engine/shared-games.js";
import { hallCheck, stableCheck } from "./pay-pool-fast.js";
import { pipsCheck } from "./engine/pay.js";
import type { DeckCard } from "../types.js";

/** The resolved corpus name of a deck node: a face node is named by its physical card. */
const nameOf = (dc: DeckCard): string => dc.parentName ?? dc.card.name;

/** UTF-16 code-unit order. NEVER `localeCompare`, which reads the runtime's locale data. */
const byCodeUnit = (a: DeckCard, b: DeckCard): number => {
  const x = nameOf(a), y = nameOf(b);
  return x < y ? -1 : x > y ? 1 : 0;
};

export interface CanonicalDeck {
  /** Commanders sorted: the priced extras (`alsoPrice`). */
  commanders: DeckCard[];
  /** Everything else sorted, copies adjacent: the library, in the order `simulate` shuffles from. */
  library: DeckCard[];
  /** `C <name>` per commander, then `<count> <name>` per distinct name, `\n`-joined, no trailing newline. */
  text: string;
}

export function canonicalDeck(commanders: readonly DeckCard[], library: readonly DeckCard[]): CanonicalDeck {
  // `Array.prototype.sort` is stable (ES2019), so equal names keep their input order and stay adjacent.
  const cmd = [...commanders].sort(byCodeUnit);
  const lib = [...library].sort(byCodeUnit);
  const lines = cmd.map((dc) => `C ${nameOf(dc)}`);
  for (let i = 0; i < lib.length;) {
    const name = nameOf(lib[i]!);
    let j = i;
    while (j < lib.length && nameOf(lib[j]!) === name) j++;
    lines.push(`${j - i} ${name}`);
    i = j;
  }
  return { commanders: cmd, library: lib, text: lines.join("\n") };
}

/** FNV-1a, 32 bit, over the UTF-8 BYTES of `text`. Same constants as `partnerShardOf`, which hashes
 *  UTF-16 units and so would hash "é" as one byte (0xE9) where UTF-8 has two (0xC3 0xA9). */
export function fnv1a32Utf8(text: string): number {
  let h = 0x811c9dc5;
  for (const b of new TextEncoder().encode(text)) {
    h ^= b;
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export const seedOfText = fnv1a32Utf8;

/** `answers` and `protection`: the names of the deck's cards that carry an answer kind, and of its protection spells (`sim/held-answers.ts`). They are an input, not read here, because the module that reads it is outside this entry's import graph (`transcendental.test.ts`). */
export interface SimEntryOptions {
  /** `holdUp`: a number (0 greedy, 2 the pair's OLD arm, kept as the reference the move measures against) or `"held"` (H1: the reserve is the cheapest held instant the untapped board can pay). */
  trials: number; turns: number; holdUp?: number | "held"; answers: ReadonlySet<string>; protection: ReadonlySet<string>;
  /** `"perGame"` also returns `cardsAvailableGames` (spec D1 3.1 F2's paired SE). Default: the histogram only. */
  cardsAvailable?: "histogram" | "perGame";
  /** `"perGame"` also returns the per-game do-nothing codes (spec D1 3.4 F3). Default: the counts only. */
  doNothing?: "histogram" | "perGame";
  /** `"perGame"` also returns the per-game held-with-mana-up values (spec D1 3.5 identity). Default: the counts only. */
  heldManaUp?: "histogram" | "perGame";
  /** `"perGame"` also returns the per-game lands in hand, payable cards and the land ledger (spec D1 3.7 F2, F3). Default: the histograms only. */
  landsInHand?: "histogram" | "perGame";
  /** `"perGame"` also returns the per-game count of seen cards never payable (spec D1 3.8). Default: the per-card and per-deck counts only. */
  neverCastable?: "histogram" | "perGame";
  /** 4.8a: `LegacyOptions.payableShareBins`, the payable share in 5% bins (counting only). Default off, so every banked byte is what it was; `toSimJsonV1`'s callers pass it. */
  payableShareBins?: boolean;
  /** The unread-semantics falsifier's hook (`LegacyOptions.unreadAsPrinted`, unit 4.5d): off in every product call. */
  unreadAsPrinted?: boolean;
  /** E5c (#1993; E5c-2): `LegacyOptions.reportUnhandled`; with it the result carries `unhandled` and `needsOpponents`, from each card's `CardTags.units`. Absent: neither field, and every byte is what it was. */
  reportUnhandled?: boolean;
  /** L1 (#1993): `LegacyOptions.castTriggerMana`, cast-trigger mana is mana (Birgi). Default false, so every frozen-parity and banked figure is what it was; the product turns it on. */
  castTriggerMana?: boolean;
  /** `LegacyOptions.castTriggerTrace` (counting only): the firings, for the move instrument's attribution. */
  castTriggerTrace?: LegacyOptions["castTriggerTrace"];
  /** L2 (#1993): `LegacyOptions.scalingLiteral`, a scaling mana tap adds the count on the sim's battlefield (Gaea's Cradle with no creature adds 0). Default false, so every frozen-parity and banked figure is what it was; the product turns it on. */
  scalingLiteral?: boolean;
  /** `LegacyOptions.halfCards` (#1993, owner ruling 2026-12-22): a card may run the clauses the engine understands beside ones that are proven safe to leave out. Default false, the pair's too, until its gate. */
  halfCards?: boolean;
  /** `LegacyOptions.extraCosts` (#1993, owner rulings 2026-12-21 to 2026-12-23): a spell's mandatory additional cost is paid, or the card waits. Default false, the pair's too, until its gate. */
  extraCosts?: boolean;
  /** `LegacyOptions.scalingTrace` (counting only): the payments a literally read scaling source could make with units other than the old value, for the move instrument's attribution. */
  scalingTrace?: LegacyOptions["scalingTrace"];
  /** `LegacyOptions.observe`, for the falsifiers that read the board of each game-turn (unit 4.5d, SYN-U): it changes nothing in the game. */
  observe?: LegacyOptions["observe"];
}

/** THE NO-OPPONENTS PRESET (unit 4.2) plus the cards-available counter (unit 4.3) the do-nothing counter (unit 4.4) the held-with-mana-up counter (unit 4.5) and the lands-in-hand and never-castable counters (unit 4.5c), the one place they are named: the instruments that must run the entry's own options call this rather than copy it. */
export function noOpponentsOptions(o: Pick<SimEntryOptions, "answers" | "protection" | "cardsAvailable" | "doNothing" | "heldManaUp" | "landsInHand" | "neverCastable" | "payableShareBins" | "unreadAsPrinted" | "reportUnhandled" | "castTriggerMana" | "castTriggerTrace" | "scalingLiteral" | "scalingTrace" | "halfCards" | "extraCosts">): LegacyOptions {
  return {
    // plain spells cast, {X} at 1 and the hand cut to seven at cleanup are the fork's own (`engine/legacy.ts`); answers are held.
    answers: o.answers, protection: o.protection,
    // CARDS AVAILABLE PER TURN (unit 4.3): counting only, no effect on any other output.
    cardsAvailable: o.cardsAvailable ?? "histogram",
    // DO-NOTHING TURNS (unit 4.4): counting only, no effect on any other output.
    doNothing: o.doNothing ?? "histogram",
    // INTERACTION HELD WITH MANA UP (unit 4.5): counting only, no effect on any other output.
    heldManaUp: o.heldManaUp ?? "histogram",
    // LANDS IN HAND AGAINST CASTABLE SPELLS (unit 4.5c) and CARDS NEVER CASTABLE (unit 4.5c): counting only, no effect on any other output.
    landsInHand: o.landsInHand ?? "histogram",
    neverCastable: o.neverCastable ?? "histogram",
    ...(o.payableShareBins ? { payableShareBins: true } : {}),
    ...(o.unreadAsPrinted ? { unreadAsPrinted: true } : {}),
    ...(o.reportUnhandled ? { reportUnhandled: true } : {}),
    ...(o.castTriggerMana ? { castTriggerMana: true } : {}),
    ...(o.castTriggerTrace ? { castTriggerTrace: o.castTriggerTrace } : {}),
    ...(o.scalingLiteral ? { scalingLiteral: true } : {}),
    ...(o.halfCards ? { halfCards: true } : {}),
    ...(o.extraCosts ? { extraCosts: true } : {}),
    ...(o.scalingTrace ? { scalingTrace: o.scalingTrace } : {}),
  };
}

/** A `LegacyResult` with its Maps as `[key, value]` arrays in insertion order, so `JSON.stringify` carries all of it. */
export type SimJson = { [K in keyof LegacyResult]: LegacyResult[K] extends Map<infer K2, infer V> ? [K2, V][] : LegacyResult[K] };

export function simResultJson(r: LegacyResult): SimJson {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(r)) out[k] = v instanceof Map ? [...v] : v;
  return out as SimJson;
}

export interface SimEntryResult { seed: number; text: string; result: SimJson }

/** THE LEGACY CALL OF ONE ARM, as `simulateCanonical` makes it (E5b T5): the instruments that need hooks on the product call build it here, add their hooks and call `simulateLegacy`, so no option is copied by hand. */
export function legacyCallOf(commanders: readonly DeckCard[], library: readonly DeckCard[], opts: SimEntryOptions): { seed: number; text: string; library: readonly DeckCard[]; options: LegacyOptions } {
  const c = canonicalDeck(commanders, library);
  const seed = seedOfText(c.text);
  return { seed, text: c.text, library: c.library, options: {
    trials: opts.trials, turns: opts.turns, seed, alsoPrice: c.commanders,
    ...(opts.holdUp !== undefined ? { holdUp: opts.holdUp } : {}),
    ...noOpponentsOptions(opts),
    ...(opts.observe ? { observe: opts.observe } : {}),
  } };
}

export function simulateCanonical(commanders: readonly DeckCard[], library: readonly DeckCard[], opts: SimEntryOptions, share?: SharedGames): SimEntryResult {
  const call = legacyCallOf(commanders, library, opts);
  const result = simulateLegacy(call.library, share === undefined ? call.options : { ...call.options, share });
  return { seed: call.seed, text: call.text, result: simResultJson(result) };
}

/** THE PAIR (rebuild unit 4.6, spec D1 1.4 and P19): greedy (holdUp 0) and hold-up (H1: `holdUp: "held"`) always go out together, from the ONE canonical seed, never as one number and never averaged.
 *  The greedy arm spends everything it can pay for on our own turn; hold-up keeps back the cost of the cheapest held instant in hand that the untapped board can pay (nothing when none is in hand, nothing when none can be paid: such turns are counted in `underReserved`), and at the end step before our next turn spends what is still untapped (H2: ramp that waited, other abilities, instants and cards with flash). Greedy is higher on most decks, not on all: the hold-up arm uses mana greedy leaves unspent.
 *  Until H1 the second arm was `holdUp2`, a fixed two mana kept whether or not an instant was in hand; that arm is still `simulateCanonical(..., { holdUp: 2 })`.
 *  There is no `holdUp` here: the type forbids a single arm. There is no `combatTo` either (it is not an option of the entry at all). */
export type SimPairOptions = Omit<SimEntryOptions, "holdUp"> & { holdUp?: never };
/** L2 (#1993): the pair reads a scaling mana tap literally too (`scalingLiteral`, default true; false is the move instrument's OLD arm). */
/** L1 (#1993): the PAIR is the product call (the web ManaPair, `precon-sim-cache.mts`), so it reads cast-trigger mana as mana unless the caller says `castTriggerMana: false` (the move instrument's OLD arm). `simulateCanonical` keeps its default (off), so the banked digests of the G-port and frozen-equality are the flag-off game, as H1 kept the numeric arm there. */
/** The arms in a fixed order: `greedy`, then `holdUp`. The hold-up arm alone carries `underReserved`. */
export interface SimPairResult { seed: number; text: string; greedy: SimJson; holdUp: SimJson }

/** The entry options of one arm of the pair: the product's defaults (cast-trigger mana and scaling read literally) and the arm's hold-up. `simulatePair` and the instruments that must run the product call both read it. */
export function pairArmOptions(opts: SimPairOptions, holdUp: 0 | "held"): SimEntryOptions {
  return { ...opts, castTriggerMana: opts.castTriggerMana ?? true, scalingLiteral: opts.scalingLiteral ?? true, holdUp };
}

/** The games the arms may share (`SharedGames`), or none: a caller that wants per-game rows or a hook sees every game of both arms played. With a check of the engine on, both arms play every game and the notes are compared. */
function sharedOf(o: SimPairOptions): SharedGames | undefined {
  if (o.observe !== undefined || o.castTriggerTrace !== undefined || o.scalingTrace !== undefined) return undefined;
  for (const x of [o.cardsAvailable, o.doNothing, o.heldManaUp, o.landsInHand, o.neverCastable]) if (x === "perGame") return undefined;
  return newSharedGames(o.trials, sharedCheck.on || [boardCheck, zoneCheck, extraCheck, boardMemoCheck, heldUpCheck, stableCheck, hallCheck, pipsCheck].some((c) => c.on));
}
/** TESTS: the pair plays every game in both arms and holds the shared ones equal (`SharedGames.check`). */
export const sharedCheck = { on: false };

export function simulatePair(commanders: readonly DeckCard[], library: readonly DeckCard[], opts: SimPairOptions): SimPairResult {
  if ((opts as { holdUp?: unknown }).holdUp !== undefined) throw new Error("simulatePair runs the pair: it takes no holdUp, a single arm is not an output");
  const share = sharedOf(opts);
  const greedy = simulateCanonical(commanders, library, pairArmOptions(opts, 0), share);
  const held = simulateCanonical(commanders, library, pairArmOptions(opts, "held"), share);
  return { seed: greedy.seed, text: greedy.text, greedy: greedy.result, holdUp: held.result };
}
