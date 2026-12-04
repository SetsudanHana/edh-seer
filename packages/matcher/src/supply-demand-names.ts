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
import { normalizeZoneEvent, zoneEventKeyRaw } from "./zones.js";
import { applyAnthems, applyState } from "./layers.js";
import { collectTokenNodes, disambiguateFaceNames } from "./analyze.js";
import { faceDeckCards } from "./faces.js";
import type { TokenRef } from "./tokens.js";
import { physicalCardsOf } from "./record-read.js";
import type { DeckCard, Hierarchy } from "./types.js";

/** What a game state's anthems read besides the deck (`applyAnthems(pairPool)`, `analyze.ts`): the companion and the deck's token nodes both carry static pumps that reach the deck's creatures. */
export interface AnthemPool {
  /** The companion as the analysis got it: raw tags, outside the 100. */
  companions: readonly DeckCard[];
  tokenTags: ((ref: TokenRef) => CardTags | null) | undefined;
}

/** The deck as `analyzeDeckStructured` resolves it before any census: tags read under the state and the deck's own chosen types. One entry per copy.
 *
 *  UNDER A STATE the analysis also runs LAYER 7c over its pair pool (`applyAnthems`), and that writes the pumped power and toughness into the FIRST copy of each
 *  single-faced card of `resolved` (the pool holds those very objects; a two-faced card's faces are copies, so it is not pumped there), which is what
 *  `computeDeckMath` then censuses. It is repeated here with the pool built as the analysis builds it: the deck's first copies split into faces, the companion
 *  (not when it is also in the deck), then the token nodes. Without a state nothing is pumped. */
export function resolveCensusDeck(
  inputs: readonly DeckCard[],
  commanderNames: ReadonlySet<string>,
  hierarchy: Hierarchy,
  state: GameState | undefined,
  pool: AnthemPool = { companions: [], tokenTags: undefined },
): DeckCard[] {
  const stated = applyState([...inputs], state);
  const counts = deckSubtypeCounts(stated);
  const sharedWith = commanderSubtypes(stated.filter((dc) => commanderNames.has(dc.card.name)).map((dc) => dc.tags));
  const chosenIdentity = commanderIdentity(stated, commanderNames);
  const defenderFree = defenderScopes(stated);
  const resolved: DeckCard[] = stated.map((dc) => {
    if (!dc.tags) return dc;
    const tags = freeDefenders(resolveSharedTypes(resolveChosenTypes(dc.tags, counts, hierarchy, chosenIdentity), sharedWith), defenderFree);
    return { card: dc.card, tags: commanderNames.has(dc.card.name) ? markCommander(tags) : tags };
  });
  if (state !== undefined) {
    const inDeck = new Set(resolved.map((dc) => dc.card.name));
    const companionResolved: DeckCard[] = pool.companions
      .filter((dc) => !inDeck.has(dc.card.name))
      .map((dc) => (dc.tags ? { card: dc.card, tags: resolveSharedTypes(resolveChosenTypes(dc.tags, counts, hierarchy, chosenIdentity), sharedWith) } : dc));
    const firstCopy = new Map<string, DeckCard>();
    for (const dc of resolved) if (!firstCopy.has(dc.card.name)) firstCopy.set(dc.card.name, dc);
    const unique = disambiguateFaceNames([...[...firstCopy.values()].flatMap(faceDeckCards), ...companionResolved.flatMap(faceDeckCards)]);
    const tokenNodes = pool.tokenTags ? collectTokenNodes(unique, pool.tokenTags, hierarchy).nodes : [];
    applyAnthems([...unique, ...tokenNodes], hierarchy);
  }
  return resolved;
}

export interface ResourceRow {
  /** The census key, as `deckMath.demand` spells it. */
  key: string;
  /** One entry per physical copy in the deck, in deck order: a card in two copies is named twice, so the count is the census's own. */
  producers: string[];
  consumers: string[];
  /** The key needs no particular card to supply it, so `producers` is not a count to show: a self trigger, a phase, unnarrowed combat, a consumer-only verb,
   *  another player's routine action (opponents do it), a deck-level "whenever you cast a spell". Computed as `deckAvailability` computes the refusal
   *  (`available: null`); `producers` is then the census's own. */
  selfSupplied: boolean;
  /** Consumers (physical names) whose every trigger on this key's verb is about the card itself (`subject.self`). On a key that mixes such a trigger with a real
   *  demand the census counts both (`rollUp` unions the cards), so the count stays; this says which of them are not asking anything of the rest of the deck. */
  ownOnly: string[];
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
  /** The verb a trigger's key starts with, as the census keys it (a graveyard entry is `enters-graveyard`). */
  const verbOf = (v: NonNullable<CardTags["abilities"][number]["trigger"]>["verbs"][number], subject: NonNullable<CardTags["abilities"][number]["trigger"]>["subject"]): string => {
    const e = normalizeZoneEvent({ verb: v, subject });
    return zoneEventKeyRaw(e.verb, e.subject.zone, "-").split(":")[0]!;
  };
  const ownOnlyOf = (key: string, idx: readonly number[] | undefined): string[] => {
    const prefix = key.split(":")[0]!;
    const out = new Set<string>();
    for (const i of idx ?? []) {
      const triggers = (withTags[i]!.tags.abilities ?? []).flatMap((a) => (a.trigger ? a.trigger.verbs.map((v) => ({ verb: verbOf(v, a.trigger!.subject), self: a.trigger!.subject.self === true })) : []))
        .filter((t) => t.verb === prefix);
      if (triggers.length > 0 && triggers.every((t) => t.self)) out.add(withTags[i]!.card.name);
    }
    return [...out];
  };
  for (const r of census.consumers) {
    rows.set(r.key, { key: r.key, producers: names(r.counterpartIndices), consumers: names(r.cardIndices), selfSupplied: r.selfSupplied || PHASE_VERBS.has(r.key.split(":")[0]!), ownOnly: ownOnlyOf(r.key, r.cardIndices) });
  }
  for (const r of census.producers as CensusRow[]) {
    if (consumerKeys.has(r.key)) continue;
    rows.set(r.key, { key: r.key, producers: names(r.cardIndices), consumers: names(r.counterpartIndices), selfSupplied: false, ownOnly: [] });
  }
  return [...rows.values()].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

/** The rows a reader is shown: the keys at least one card of the deck asks for (the filter `deckMath.demand` makes, uncapped). */
export const demandedRows = (rows: readonly ResourceRow[]): ResourceRow[] => rows.filter((r) => r.consumers.length > 0);

/** What the browser's lookup answers (`StaticLookup`): the same two reads `buildDeckCards` makes. */
export interface DeckSource {
  findByName(normalized: string): Promise<CardDoc | null>;
  findOne(oracleId: string): Promise<CardTags | null>;
  /** The token resolver the analysis used (`StaticLookup.tokenTags`). Needed only under a state, whose anthems read the token nodes. */
  tokenTags?(): Promise<(ref: TokenRef) => CardTags | null>;
}
interface DeckReportCards {
  cards: readonly { name: string; cardName?: string; isCommander?: boolean; isCompanion?: boolean }[];
  quantities?: Readonly<Record<string, number>>;
  state?: GameState;
  /** The companion's name, outside the 100. */
  companions?: readonly string[];
}

/** THE DECK THE ANALYSIS CENSUSED, REBUILT FROM ITS REPORT: each physical card once per copy (`quantities`), with its tags from `source`; the commanders are
 *  the report's `isCommander` rows. A card the source cannot find is left out and named in `missing`, never guessed. Returns the resolved deck and the
 *  state the report was computed under. */
export async function deckCardsOf(report: DeckReportCards, source: DeckSource): Promise<{ deck: DeckCard[]; commanders: Set<string>; missing: string[]; state: GameState | undefined; pool: AnthemPool; incomplete: boolean }> {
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
  const companions: DeckCard[] = [];
  for (const name of report.companions ?? []) {
    const doc = await source.findByName(normalizeName(name));
    if (!doc) { missing.push(name); continue; }
    companions.push({ card: docToCard(doc), tags: await source.findOne(doc._id) });
  }
  // A STATE'S ANTHEMS READ THE TOKEN NODES: a source that cannot give the token resolver cannot reproduce the analysis under a state, and says so (`incomplete`).
  const tokenTags = report.state !== undefined ? await source.tokenTags?.() : undefined;
  const incomplete = report.state !== undefined && tokenTags === undefined;
  return { deck, commanders, missing, state: report.state, pool: { companions, tokenTags }, incomplete };
}

/** THE COMPUTATION, from the rebuilt deck (`deckCardsOf`): resolved as the analysis resolved it, then censused. No lookup, so it is what the browser spends after the cards are in hand. */
export function resourceRowsFromDeck(
  built: { deck: readonly DeckCard[]; commanders: ReadonlySet<string>; state: GameState | undefined; pool?: AnthemPool },
  hierarchy: Hierarchy = loadHierarchy(),
): ResourceRow[] {
  return resourceRows(resolveCensusDeck(built.deck, built.commanders, hierarchy, built.state, built.pool), hierarchy);
}

/** THE WHOLE READ, as the browser makes it: the report's deck rebuilt from `source`, then `resourceRowsFromDeck`. `missing`: cards the source could not find. */
export async function resourceRowsOf(report: DeckReportCards, source: DeckSource, hierarchy: Hierarchy = loadHierarchy()): Promise<{ rows: ResourceRow[]; missing: string[]; incomplete: boolean }> {
  const built = await deckCardsOf(report, source);
  // Under a state with no token resolver the rows would be a guess: none are returned.
  return { rows: built.incomplete ? [] : resourceRowsFromDeck(built, hierarchy), missing: built.missing, incomplete: built.incomplete };
}
