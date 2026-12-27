/** THE KINDS OF TOKEN the engine makes and the rows a game holds of them (#1993, `tokens.ts`), apart from how a card is read for them. Pure, and imports nothing. */

/** The kinds: each a colourless artifact with one subtype (CR 111.10a-c, f-h, s). Treasure and Gold are sacrificed for one mana of any colour (`MANA_KINDS`; when, is `withTreasure` in legacy.ts); a Clue, a Food and a Blood are sacrificed for what they say (`TOKEN_ABILITY`, tokens.ts); a Map's explore is not played, nor is a Powerstone's mana, which no nonartifact spell may use. */
export const TOKEN_KINDS = ["treasure", "gold", "clue", "food", "blood", "map", "powerstone"] as const;
export type ArtifactKind = (typeof TOKEN_KINDS)[number];
/** What a creature token is, written out: types, subtypes, colours, power, toughness, keywords. */
export type CreatureSpec = readonly [types: readonly string[], subtypes: readonly string[], colors: readonly string[], power: number, toughness: number, keywords: readonly string[]];
export const CREATURE = "creature:";
export type TokenKind = ArtifactKind | `${typeof CREATURE}${string}`;
export const specOf = (kind: TokenKind): CreatureSpec | undefined => (kind.startsWith(CREATURE) ? JSON.parse(kind.slice(CREATURE.length)) as CreatureSpec : undefined);
/** Is it one of the table (CR 111.10)? */
export const isArtifactKind = (kind: TokenKind): kind is ArtifactKind => !kind.startsWith(CREATURE);
export const MANA_KINDS: ReadonlySet<TokenKind> = new Set<TokenKind>(["treasure", "gold"]);
/** `n` tokens one effect made, all alike: untapped as they enter, in the turn `enteredTurn`. Each token of a game has a number of its own, `first` to `first + n - 1`; the last goes first. `counters`: the ones each of them has (only what puts them on a whole class runs, so the tokens of a row never differ). */
export interface TokenRow { kind: TokenKind; n: number; first: number; tapped: boolean; enteredTurn: number; counters?: Record<string, number> }
/** Does it die as it is, with no counter on it (CR 704.5f)? */
export const diesAsMade = (kind: TokenKind): boolean => (specOf(kind)?.[4] ?? 1) <= 0;
