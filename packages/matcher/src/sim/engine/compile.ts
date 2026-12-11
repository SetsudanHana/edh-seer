/** THE COMPILED CARD (spec 2.1, 2.2): per deck, once, a `DeckCard` becomes the part of a `CardDef` the engine reads. E4a compiles lands only: the `replacements` (an "enters tapped" clause, CR 614.12) and the `activated` clauses (a fetchland, CR 701.21 for the sacrifice and 701.23 for the search),
 *  plus what a land-fetch SPELL searches for (`searchNames`; a spell's clauses are `onResolve` from E5b, until then it keeps its own cast path in `legacy.ts`).
 *  Every fact here was a field of the fork's `DeckSlot` (`land`, `fetches`, `fetchTapped`, `fetchesBasic`, `fetchNames`, `fetchUntapsAt`); `legacy.ts` reads it through `DeckDefs.of` instead. The helpers it reads (`classifyLand`, `entersTapped`, `fetchableLands`) are the frozen graph's, imported read-only. */
import type { DeckCard } from "../../types.js";
import { classifyLand, entersTapped, type LandBoard, type LandCondition } from "../../land-conditions.js";
import { FETCH_UNTAP_LANDS, fetchableLands } from "../../fetch-land.js";
import { fetchTappedOf, fetchUntapsOf, fetchesLand } from "../../goldfish.js";
import { countsAsLand } from "../../typeline.js";

/** "This land enters tapped", with its condition (`unless you control an Island or a Swamp`): applied as the land enters (CR 614.12), so it is already tapped when it arrives. The condition reads the board as it stands before the land. */
export interface EntersTappedDef { kind: "enters-tapped"; cond: LandCondition }
export type ReplacementDef = EntersTappedDef;

/** Search the library for a land and put it onto the battlefield: the names of the deck's lands the text can find (`fetchableLands`), whether the land arrives tapped, and the count of lands from which it is untapped again (Fabled Passage's clause; `undefined` for none).
 *  The CHOICE of the land is the policy's (`policy.ts`). */
export interface SearchPutEffect { kind: "search-put"; names: ReadonlySet<string>; tapped: boolean; untapsAt: number | undefined }
/** A non-mana activated clause. The cost of a fetchland is its own sacrifice and nothing else: the fork has never charged the mana or life a fetch prints (`isFetchSource` keeps a card that costs more than it pays out of the model), so the def does not either. */
export interface ActivatedDef { cost: { sacrificeSelf: true }; effect: SearchPutEffect }

export interface CardDef {
  replacements: ReplacementDef[];
  activated: ActivatedDef[];
  /** A land-fetch spell's search pool; `undefined` on every other card. */
  searchNames: ReadonlySet<string> | undefined;
}
const NONE: ReplacementDef[] = [];

/** The compiled deck: a def for every land and every fetch card, keyed by the deck's slot (a card with no def has no replacement and no activation), and how many slots fetch (the forced-mode shuffle's bound reads it). */
export interface DeckDefs<S> { of: Map<S, CardDef>; fetchSlots: number }

/** `slots[i]` is `deck[i]`'s slot. `landsUntapped` is the option that reads every land and every fetched land as untapped: it compiles to no replacement and an untapped search. */
export function compileDefs<S>(deck: readonly DeckCard[], slots: readonly S[], landsUntapped: boolean): DeckDefs<S> {
  const of = new Map<S, CardDef>();
  const lib = deck.map((d) => ({ typeLine: d.card.typeLine ?? "", name: d.card.name }));
  let fetchSlots = 0;
  deck.forEach((dc, i) => {
    const isLand = countsAsLand(dc.card);
    const fetches = fetchesLand(dc);
    if (fetches) fetchSlots++;
    if (!isLand && !fetches) return;
    const replacements: ReplacementDef[] = isLand && !landsUntapped ? [{ kind: "enters-tapped", cond: classifyLand(dc.card, dc.tags) }] : NONE;
    const names = fetches ? new Set(fetchableLands(dc.card.oracleText ?? "", lib).map((x) => x.name)) : undefined;
    const activated: ActivatedDef[] = isLand && names !== undefined
      ? [{ cost: { sacrificeSelf: true }, effect: { kind: "search-put", names, tapped: fetchTappedOf(dc) && !landsUntapped, untapsAt: fetchUntapsOf(dc) ? FETCH_UNTAP_LANDS : undefined } }]
      : [];
    of.set(slots[i]!, { replacements, activated, searchNames: isLand ? undefined : names });
  });
  return { of, fetchSlots };
}

/** Does a replacement make the land enter tapped, on this board (CR 614.12)? */
export function entersTappedBy(def: CardDef, board: LandBoard): boolean {
  for (const r of def.replacements) if (entersTapped(r.cond, board)) return true;
  return false;
}
