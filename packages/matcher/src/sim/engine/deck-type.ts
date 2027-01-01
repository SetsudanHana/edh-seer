/** THE CREATURE TYPE WE CHOOSE (#1993; owner ruling 2026-12-24, item 3, of Vanquisher's Banner and Kindred Discovery: "deck's most common", the type most creatures of the deck share). A permanent that has us choose one as it enters keeps it while it is out, and every "of the chosen type" of the card means it (CR 607.2d; chosen before it is there, CR 614.12a). One type for the run, known before a card is drawn, so it says nothing of the order of the library.
 *  A CHOICE FOR ONE EFFECT is made where its player sees what it is for, and is the best for that effect, as a good player would: a count of what is out the type most of it has (Distant Melody, `kindNow`), cards out of the graveyard the type that gives most (Grave Sifter, `bestOfKind`), both asked in the game (`legacy.ts`). Over cards nobody has seen yet it is the deck's again (For the Ancestors: the type is chosen, then the library is looked at).
 *  MOST COMMON: each creature card once, every copy, the commanders with them, by each creature type it has. A changeling has every type (CR 702.73a), so it decides nothing and none is counted. A tie goes to the type more cards of the deck name in their text (a player who counts Elves and Warriors alike and holds two cards that say "Elf" chooses Elf), then to a commander's own, then to the alphabet, which only makes the answer one answer. A deck with no creature type at all gets one the same way, and what asks for it finds changelings.
 *  A PERMANENT THAT IS OF THE TYPE TOO ("in addition to its other types") is of it as it enters (CR 614.12a) and while it is out, for whatever hears or counts our permanents, and for nothing before: as a spell, or a card of the library or the graveyard, it is what its line says (`permanentFacts`).
 *  CEILING: one that gives the type to OTHERS is not read (Arcane Adaptation, Rukarumel, Leyline of Transformation: "creatures you control are the chosen type", their spells and cards too). It would change what every trigger hears, every count, and every look at the library while it is out; five cards in three of the 277 decks say so. Measured 2027-01-01 (400 games of ten turns, greedy): one of them and Kindred Discovery both come out in 18 games of EveryoneSInvited_SLD, 13 of which draw less than they should, and Rukarumel and Vanquisher's Banner in 9 of SliverSwarm_CMM.
 *  CEILING: the tokens a deck makes are not counted as creatures of a type, so a deck of Goblin makers whose cards are of other types chooses another type than its player would; its cards that say "Goblins you control" count in a tie alone. And one type for all the permanents: a player with two such cards out, or with another type on the board, may choose better for one of them.
 *  THE CARD IS MADE ANEW with the type in the place of the words (`subtype`), and is then read as a card that names the type itself. What is asked for a land type, a colour, a parity, the type NOT chosen or the choice of an opponent keeps its words, and whoever reads it refuses it (`filterGaps`).
 *  Pure and browser-safe. */
import { CREATURE_SUBTYPES } from "@edh-seer/tagger/subtypes";
import type { SubjectFilter } from "@edh-seer/tagger/schema";
import type { DeckCard } from "../../types.js";
import { printedCreatureTypes } from "../../chosen-type.js";
import { cardFacts, creatureTypesOf, readCard, type TypedCard } from "./more-triggers.js";
import { isOfChosenType } from "./object.js";
import { perCard } from "./per-card.js";
import { withTokens } from "./tokens.js";

const KNOWN: readonly string[] = [...new Set(CREATURE_SUBTYPES)].sort();
/** What a choice for one effect leaves to the game: the count of what is out, and the cards of the graveyard. */
const SEEN: ReadonlySet<string> = new Set(["count", "back"]);
/** The value with every filter of the chosen type naming `type`; itself where there is none. `once`: of a choice for one effect. */
function named<T>(v: T, type: string, once: boolean): T {
  if (v === null || typeof v !== "object") return v;
  if (Array.isArray(v)) { const all = v.map((x: unknown) => named(x, type, once)); return all.some((x, i) => x !== v[i]) ? (all as T) : v; }
  const before = Object.entries(v), after = before.map(([k, x]): [string, unknown] => [k, once && SEEN.has(k) ? x : named(x, type, once)]);
  const out: Record<string, unknown> = after.some(([, x], i) => x !== before[i]![1]) ? Object.fromEntries(after) : (v as unknown as Record<string, unknown>);
  if (!isOfChosenType(v as unknown as SubjectFilter)) return out as T;
  const { chosenType: _t, chosenKind: _k, ...rest } = out;
  return { ...rest, subtype: type } as T;
}
/** Does the card keep the type it chooses: "As this artifact enters, choose a creature type"? */
const keeps = perCard((dc): boolean => /\bas [^.\n]{1,80} enters(?: the battlefield)?, choose a creature type\b/i.test(dc.card.oracleText ?? ""));
/** Is the permanent of the chosen type itself: "This creature is the chosen type in addition to its other types"? (Adaptive Automaton, Metallic Mimic, Roaming Throne, Titan of Littjara. A land that says it means a land type.) */
const becomes = perCard((dc): boolean => keeps(dc) && /(?:^|\n)[^\n.]* is the chosen type in addition to its other types\.(?:\n|$)/.test(dc.card.oracleText ?? ""));
/** What a clause of the card is run by: its units, the subject of its trigger, and the spells it makes cost less (`cost-reducer.ts`). What else an ability does to the chosen type (a size, mana) is no part of it. The card itself where nothing of it asks. One that is of the type itself is that while it is out (`TypedCard`). */
function withType(dc: DeckCard, type: string): DeckCard {
  const tags = dc.tags;
  if (becomes(dc)) dc = { ...dc, chosen: type } as TypedCard;
  if (tags?.units === undefined) return dc;
  const once = !keeps(dc), units = named(tags.units, type, once), said = tags.abilities.map((a) => [a.trigger, a.effect.kind === "cost-reduction" ? a.effect.subject : undefined] as const), now = named(said, type, once);
  return units === tags.units && now === said ? dc : { ...dc, tags: { ...tags, units, abilities: tags.abilities.map((a, i) => (now[i] === said[i] ? a : { ...a, trigger: now[i]![0], ...(now[i]![1] === undefined ? {} : { effect: { ...a.effect, subject: now[i]![1] } }) })) } as DeckCard["tags"] };
}
const asks = perCard((dc): boolean => withType(dc, "") !== dc);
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
