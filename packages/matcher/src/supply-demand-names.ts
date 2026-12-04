/** WHO SUPPLIES AND WHO WANTS EACH RESOURCE IN A DECK, BY NAME (#1939): the census behind `report.deckMath.demand`, with its members kept.
 *
 *  `deckMath.demand` keeps only counts, capped at six rows with a consumer. The new report names the cards, for every key that has a
 *  consumer or a producer. The numbers come from the SAME `buildCensus` call `deckAvailability` makes (the deck's tags, its printed texts,
 *  `members: true`), so a key `deckMath.demand` lists has the same producer and consumer counts here: `supply-demand-agreement.ts` checks it over
 *  every frozen-snapshot deck. Nothing is added to the analysis; the inputs are rebuilt from what the browser already holds.
 *
 *  THE RESOLVE PASSES are `analyzeDeckStructured`'s own, in its order (state, chosen types, shared types, free defenders, commander stamp), applied
 *  to the same one-entry-per-copy deck. They are repeated here and not shared, because that function is the frozen analysis; the agreement
 *  instrument is what keeps the two from drifting. */
import { normalizeName } from "@edh-seer/data/names";
import { docToCard, type CardDoc } from "@edh-seer/data/docs";
import type { GameState } from "@edh-seer/engine";
import type { CardTags } from "@edh-seer/tagger";
import { commanderIdentity } from "./answer-pool.js";
import { PHASE_VERBS } from "./availability.js";
import { buildCensus, type CensusRow } from "./census.js";
import { deckSubtypeCounts, resolveChosenTypes } from "./chosen-type.js";
import { commanderSubtypes, markCommander, resolveSharedTypes } from "./commander.js";
import { defenderScopes, freeDefenders } from "./defender-enablers.js";
import { loadHierarchy } from "./hierarchy.js";
import { applyState } from "./layers.js";
import { physicalCardsOf } from "./record-read.js";
import type { DeckCard, Hierarchy } from "./types.js";

/** The deck as `analyzeDeckStructured` resolves it before any census: tags read under the state and the deck's own chosen types. One entry per copy. */
export function resolveCensusDeck(
  inputs: readonly DeckCard[],
  commanderNames: ReadonlySet<string>,
  hierarchy: Hierarchy,
  state: GameState | undefined,
): DeckCard[] {
  const stated = applyState([...inputs], state);
  const counts = deckSubtypeCounts(stated);
  const sharedWith = commanderSubtypes(stated.filter((dc) => commanderNames.has(dc.card.name)).map((dc) => dc.tags));
  const chosenIdentity = commanderIdentity(stated, commanderNames);
  const defenderFree = defenderScopes(stated);
  return stated.map((dc) => {
    if (!dc.tags) return dc;
    const tags = freeDefenders(resolveSharedTypes(resolveChosenTypes(dc.tags, counts, hierarchy, chosenIdentity), sharedWith), defenderFree);
    return { card: dc.card, tags: commanderNames.has(dc.card.name) ? markCommander(tags) : tags };
  });
}

export interface ResourceRow {
  /** The census key, as `deckMath.demand` spells it. */
  key: string;
  /** One entry per physical copy in the deck, in deck order: a card in two copies is named twice, so the count is the census's own. */
  producers: string[];
  consumers: string[];
  /** The game or the card itself supplies this key, so there is no card to count as a producer: a self trigger, a phase, unnarrowed combat, a consumer-only verb,
   *  another player's routine action. Computed as `deckAvailability` computes the refusal (`available: null`); its `producers` is then the census's own and is not a count to show. */
  selfSupplied: boolean;
}

/** One row per census key with a consumer or a producer, from the resolved deck (`resolveCensusDeck`).
 *
 *  A consumer key (a trigger's event) carries the cards that listen for it and the cards whose emits satisfy it (`counterpartIndices`: what
 *  `deckAvailability` counts as `suppliers`). A key only a producer reaches carries the cards that emit it and the listeners it satisfies.
 *  A key on both sides is the consumer's row. Sorted by key. */
export function resourceRows(resolved: readonly DeckCard[], hierarchy: Hierarchy): ResourceRow[] {
  const withTags = resolved.filter((dc): dc is DeckCard & { tags: CardTags } => dc.tags != null);
  if (withTags.length === 0) return [];
  const census = buildCensus(withTags.map((dc) => dc.tags), hierarchy, { members: true, oracleTexts: withTags.map((dc) => dc.card.oracleText) });
  const names = (idx: readonly number[] | undefined): string[] => (idx ?? []).map((i) => withTags[i]!.card.name);
  const rows = new Map<string, ResourceRow>();
  const consumerKeys = new Set(census.consumers.map((r) => r.key));
  for (const r of census.consumers) {
    rows.set(r.key, { key: r.key, producers: names(r.counterpartIndices), consumers: names(r.cardIndices), selfSupplied: r.selfSupplied || PHASE_VERBS.has(r.key.split(":")[0]!) });
  }
  for (const r of census.producers as CensusRow[]) {
    if (consumerKeys.has(r.key)) continue;
    rows.set(r.key, { key: r.key, producers: names(r.cardIndices), consumers: names(r.counterpartIndices), selfSupplied: false });
  }
  return [...rows.values()].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

/** The rows a reader is shown: the keys at least one card of the deck asks for (the filter `deckMath.demand` makes, uncapped). */
export const demandedRows = (rows: readonly ResourceRow[]): ResourceRow[] => rows.filter((r) => r.consumers.length > 0);

/** What the browser's lookup answers (`StaticLookup`): the same two reads `buildDeckCards` makes. */
export interface DeckSource {
  findByName(normalized: string): Promise<CardDoc | null>;
  findOne(oracleId: string): Promise<CardTags | null>;
}
interface DeckReportCards {
  cards: readonly { name: string; cardName?: string; isCommander?: boolean; isCompanion?: boolean }[];
  quantities?: Readonly<Record<string, number>>;
  state?: GameState;
}

/** THE DECK THE ANALYSIS CENSUSED, REBUILT FROM ITS REPORT: each physical card once per copy (`quantities`), with its tags from `source`; the commanders are
 *  the report's `isCommander` rows. A card the source cannot find is left out and named in `missing`, never guessed. Returns the resolved deck and the
 *  state the report was computed under. */
export async function deckCardsOf(report: DeckReportCards, source: DeckSource): Promise<{ deck: DeckCard[]; commanders: Set<string>; missing: string[]; state: GameState | undefined }> {
  const commanders = new Set(report.cards.filter((c) => c.isCommander && !c.isCompanion).map((c) => c.cardName ?? c.name));
  const deck: DeckCard[] = [];
  const missing: string[] = [];
  for (const { name, copies } of physicalCardsOf(report)) {
    const doc = await source.findByName(normalizeName(name));
    if (!doc) { missing.push(name); continue; }
    const card = docToCard(doc);
    const tags = await source.findOne(doc._id);
    for (let i = 0; i < copies; i++) deck.push({ card, tags });
  }
  return { deck, commanders, missing, state: report.state };
}

/** THE COMPUTATION, from the rebuilt deck (`deckCardsOf`): resolved as the analysis resolved it, then censused. No lookup, so it is what the browser spends after the cards are in hand. */
export function resourceRowsFromDeck(
  built: { deck: readonly DeckCard[]; commanders: ReadonlySet<string>; state: GameState | undefined },
  hierarchy: Hierarchy = loadHierarchy(),
): ResourceRow[] {
  return resourceRows(resolveCensusDeck(built.deck, built.commanders, hierarchy, built.state), hierarchy);
}

/** THE WHOLE READ, as the browser makes it: the report's deck rebuilt from `source`, then `resourceRowsFromDeck`. `missing`: cards the source could not find. */
export async function resourceRowsOf(report: DeckReportCards, source: DeckSource, hierarchy: Hierarchy = loadHierarchy()): Promise<{ rows: ResourceRow[]; missing: string[] }> {
  const built = await deckCardsOf(report, source);
  return { rows: resourceRowsFromDeck(built, hierarchy), missing: built.missing };
}
