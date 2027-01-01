/** THE CREATURE TYPE WE CHOOSE (#1993; owner's rule 2026-12-24): where a permanent of ours enters and we choose a creature type, or a spell says "choose a creature type", the type is the most common one among the creature cards of the deck. One type for the run, known before a card is drawn, so it says nothing of the order of the library; and every "of the chosen type" of every card means it (the words speak of the card's own choice, CR 607.2d, which is made before the permanent is there, CR 614.12a).
 *  MOST COMMON: each creature card once, every copy, the commanders with them, by each creature type it has. A changeling has every type (CR 702.73a), so it decides nothing and none is counted. A tie goes to the type more cards of the deck name in their text (a player who counts Elves and Warriors alike and holds two cards that say "Elf" chooses Elf), then to a commander's own, then to the alphabet, which only makes the answer one answer. A deck with no creature type at all gets one the same way, and what asks for it finds changelings.
 *  CEILING: the tokens a deck makes are not counted as creatures of a type, so a deck of Goblin makers whose cards are of other types chooses another type than its player would; its cards that say "Goblins you control" count in a tie alone. And one type for all: a player with two such cards out, or with another type on the board when the spell is cast, may choose better for that one.
 *  THE CARD IS MADE ANEW with the type in the place of the words (`subtype`), and is then read as a card that names the type itself. What is asked for a land type, a colour, a parity, the type NOT chosen or the choice of an opponent keeps its words, and whoever reads it refuses it (`filterGaps`).
 *  Pure and browser-safe. */
import { CREATURE_SUBTYPES } from "@edh-seer/tagger/subtypes";
import type { SubjectFilter } from "@edh-seer/tagger/schema";
import type { DeckCard } from "../../types.js";
import { printedCreatureTypes } from "../../chosen-type.js";
import { cardFacts, creatureTypesOf, readCard } from "./more-triggers.js";
import { perCard } from "./per-card.js";
import { withTokens } from "./tokens.js";

const KNOWN: readonly string[] = [...new Set(CREATURE_SUBTYPES)].sort();
const isChosen = (f: SubjectFilter): boolean => f.chosenType === true && f.chosenKind === "creature-type" && f.chosenNegated === undefined && f.chosenBy === undefined && f.subtype === undefined;
/** The value with every filter of the chosen type naming `type`; itself where there is none. */
function named<T>(v: T, type: string): T {
  if (v === null || typeof v !== "object") return v;
  let out = v as unknown as Record<string, unknown>;
  for (const [k, x] of Object.entries(v)) { const y = named(x, type); if (y !== x) { if (out === (v as unknown)) out = (Array.isArray(v) ? [...(v as unknown[])] : { ...v }) as Record<string, unknown>; out[k] = y; } }
  if (Array.isArray(v) || !isChosen(v as unknown as SubjectFilter)) return out as T;
  const { chosenType: _t, chosenKind: _k, ...rest } = out;
  return { ...rest, subtype: type } as T;
}
/** What a clause of the card is run by: its units, and the subject of its trigger. What an ability does to the chosen type (a cost, a size, mana) is no part of it. */
function withType(dc: DeckCard, type: string): DeckCard {
  const tags = dc.tags!, abilities = tags.abilities.map((a) => { const trigger = named(a.trigger, type); return trigger === a.trigger ? a : { ...a, trigger }; });
  return { ...dc, tags: { ...tags, units: named(tags.units, type), abilities } as DeckCard["tags"] };
}
const asks = perCard((dc): boolean => { const list = dc.tags?.units === undefined ? [] : [dc.tags.units, dc.tags.abilities.map((a) => a.trigger)]; return named(list, "") !== list; });
/** The card with each type, kept: a plan is kept by the card it is made of. */
const made = perCard((): Map<string, DeckCard> => new Map());

const typesOf = perCard((dc): readonly string[] => { const own = cardFacts(dc).types.includes("creature") ? creatureTypesOf(dc) : "all"; return own === "all" ? [] : own; });
const names = perCard((dc): ReadonlySet<string> => printedCreatureTypes(dc.card.name, dc.card.oracleText, true));
/** The type chosen in a deck of these cards. */
export function deckType(library: readonly DeckCard[], commanders: readonly DeckCard[]): string {
  const cards = [...library, ...commanders], count = new Map<string, number>(), payoffs = new Map<string, number>(), leads = new Set(commanders.flatMap(typesOf));
  const add = (to: Map<string, number>, t: string): void => { to.set(t, (to.get(t) ?? 0) + 1); };
  for (const dc of cards) { for (const t of typesOf(dc)) add(count, t); for (const t of names(dc)) add(payoffs, t); }
  let best = "", mark: readonly number[] = [-1];
  for (const t of KNOWN) {
    const now = [count.get(t) ?? 0, payoffs.get(t) ?? 0, leads.has(t) ? 1 : 0], at = now.findIndex((n, i) => n !== mark[i]);
    if (at >= 0 && now[at]! > (mark[at] ?? -1)) { best = t; mark = now; }
  }
  return best;
}
/** The cards with the type chosen in the deck they make; the list itself where no card asks for one. */
export function withDeckType(library: readonly DeckCard[], commanders: readonly DeckCard[]): readonly DeckCard[] {
  const all = [...library, ...commanders];
  if (!all.some(asks)) return all;
  const type = deckType(library, commanders);
  return all.map((dc) => {
    if (!asks(dc)) return dc;
    const by = made(dc);
    let out = by.get(type);
    if (out === undefined) by.set(type, (out = withType(dc, type)));
    return out;
  });
}
/** THE CARDS OF A DECK AS A RUN READS THEM, the library and then the commanders: the type chosen, each card's clauses (`readCard`), and the tokens the deck makes (`withTokens`). */
export const readDeck = (library: readonly DeckCard[], commanders: readonly DeckCard[] = []): DeckCard[] => withTokens(withDeckType(library, commanders).map(readCard));
