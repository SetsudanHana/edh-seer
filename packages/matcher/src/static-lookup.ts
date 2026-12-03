import type { CardTags } from "@edh-seer/tagger";
import type { CardDoc, ComboDoc } from "@edh-seer/data/docs";
import type { ReadState } from "@edh-seer/tagger/read-state";
import type { CardLookup } from "@edh-seer/data/resolve";
import type { CardTagsLookup } from "./deck-cards.js";
import type { AnalysisSources } from "./orchestrate.js";
import { normalizeName } from "@edh-seer/data/names";
import { shardOf } from "./bin/build-static-core.js";
import { cardPagePlan, commanderPlan, tagSummary } from "./on-plan.js";
import { tagName } from "@edh-seer/engine/theme-names";
import { commanderRoles, kindsOfFile, planWords, type CommanderRolesWire, type KindKey, type KindsFile } from "./commander-roles.js";
import { commandersOf, tableOf, tagSpecificity, type CommanderTable, type CommandersWire } from "./card-commanders.js";
import { decodeSimilar, type SimilarItem } from "./similar-shard.js";
import { actualIdentity, readCardCells, readRows, type CellParts, type CommanderSide, type MatrixGroup, type RowCell } from "./matrix-store.js";
import { identityKeyOf, partnerShardOf, type CardPageRecord, type EventFrequencyFile, type EventMembers, type NameIndexEntry } from "./partners-core.js";
import { eventShardOf } from "./bin/events-index-core.js";
import { namedGroups, rowsByPosition, suggest, type NamedGroup } from "./suggestions.js";
import { readSuggestFacts, type SuggestFactsFile } from "./suggest-facts.js";

/** Re-exported so a consumer of this module can address a shard the way it does -- the client's
 *  own tests build their fixture files from it, which is what keeps them honest when the layout
 *  changes. `build-static-core.ts` stays the single definition. */
export { shardOf };

/** One card's entry inside a shard, as `build-static.ts` writes it: the card, its derived tags
 *  (absent when the card was never tagged) and every combo anchored on it. */
interface CardEntry {
  card: CardDoc;
  tags: CardTags | null;
  combos: ComboDoc[];
  /** Partner positions in the name index + scores (spec 2026-09-24 deck suggestions, §1). Absent on
   *  a card with none. */
  /** `PartnerId`s: `[position, score, ...reason tag codes into the name index's `pairTags`]`. */
  pi?: [number, number, ...number[]][];
  /** The census's read state of the card (`attachCardReads`, #1923). Absent in an artifact built before it. */
  read?: ReadState;
}

/** A shard file: every card name that hashes into it, keyed by name. */
type ShardFile = Record<string, CardEntry>;

/** What `manifest.json` says: the directory the current artifacts live in. */
interface StaticManifest { version: string }

/** The one URL under `<baseUrl>` that is NOT content-addressed, and so the only one that must not
 *  be cached hard. Everything else hangs off the version it names. */
const MANIFEST_PATH = "/manifest.json";

/** The client's data plane: `CardLookup` + `CardTagsLookup` + the two token facts
 * `AnalysisSources` needs, all answered over `fetch` against the artifacts `build-static.ts`
 * writes, instead of Mongo.
 *
 * PREFETCH IS NOT AN OPTIMISATION, IT IS THE POINT. `resolveNames` awaits `findByName` PER NAME,
 * sequentially — over HTTP that is 100 serial round trips. Changing `resolveNames` would touch the
 * Nest server's path too, so the parallelism lives here instead and `findByName` becomes a map
 * read. It also makes `allCombos` deterministic: every deck name has been seen by the time it is
 * called. */
export class StaticLookup implements CardLookup, CardTagsLookup {
  private readonly byName = new Map<string, CardDoc | null>();
  /** EVERY OTHER NAME A FETCHED CARD ANSWERS TO, consulted only when `byName` misses.
   *
   *  THE DEFECT THIS CLOSES, owner-reported on a Jodah deck: "98 of 100 cards read · all 100 lines
   *  matched a card", with Command Tower and the commander itself listed as unread. A card that
   *  resolves but carries no tags forms no edges and reaches no archetype, so two of the deck's
   *  cards were silently outside every synergy number on the page.
   *
   *  `buildDeckCards` re-looks each resolved card up by its CANONICAL name
   *  (`normalizeName(card.name)`) to recover its oracle id, while `prefetch` was handed the names
   *  the DECKLIST used. Those differ whenever a line names an alternate printing: the corpus maps
   *  `spongebob squarepants` and `warrior of light` to Jodah, the Unifier, and SIX names to Command
   *  Tower (`tower of rasmodius`, `cybertron`, `summoners rift`, …). The alternate was fetched and
   *  cached; the canonical name was never requested, so the second lookup missed the map and the
   *  card came back untagged. Mongo re-queries and never noticed — which is also why 71/71 parity
   *  is silent on it: every calibration deck is written in canonical names.
   *
   *  SEPARATE MAP, NOT MERGED INTO `byName`, because 53 names in the corpus resolve to more than
   *  one card. An alias learned from a card we happened to fetch must never pre-empt a later
   *  explicit `prefetch` of that same name, whose answer is the one the build resolved. `byName`
   *  always wins; this only answers what it does not. */
  private readonly byAlias = new Map<string, CardDoc>();
  private readonly byId = new Map<string, CardTags | null>();
  /** The card's `read` field, by every name it was fetched under; a name whose entry has none is absent. */
  private readonly readByName = new Map<string, ReadState>();
  /** Likewise by every other name a fetched card answers to, consulted only when `readByName` misses (the same rule as `byAlias`). */
  private readonly readByAlias = new Map<string, ReadState>();
  private readonly piByName = new Map<string, readonly (readonly [number, number, ...number[]])[]>();
  private readonly combos: ComboDoc[] = [];
  private manifestPromise: Promise<string> | null = null;
  private tokenTagsPromise: Promise<Record<string, CardTags>> | null = null;
  private tokenArtPromise: Promise<Record<string, string>> | null = null;
  private tokenTextPromise: Promise<Record<string, string>> | null = null;
  private nameIndexPromise: Promise<NameIndexEntry[] | { types?: string[]; subtypes?: string[]; cards?: NameIndexEntry[] } | null> | undefined;
  private eventFrequencyPromise: Promise<EventFrequencyFile> | null = null;

  private readonly fetchImpl: typeof fetch;

  /** `fetchImpl` is BOUND here, not stored bare: `fetchCached` calls it as `this.fetchImpl(url)`, a
   *  property access, and native `fetch` brand-checks its receiver — called through any other
   *  object it throws `Illegal invocation`. `new StaticLookup(baseUrl)` (the default parameter)
   *  hands it the bare global, which is exactly the shape that breaks. Node's global `fetch` does
   *  NOT enforce this check, which is why no unit test caught it — only a real browser does. */
  constructor(
    private readonly baseUrl: string,
    fetchImpl: typeof fetch = fetch,
  ) {
    this.fetchImpl = fetchImpl.bind(globalThis);
  }

  /** THE ARTIFACTS' VERSION DIRECTORY, fetched once and remembered.
   *
   *  WHY THE DATA IS ADDRESSED BY CONTENT AND THE MANIFEST IS NOT. A shard's filename hashes the
   *  card NAMES inside it, so `1be5.json` is still `1be5.json` after a corpus rebuild that changed
   *  every card in it — the URL cannot say which build it came from, which makes every cache along
   *  the way a guess between stale and slow. Under a version directory the shard URL changes
   *  whenever its bytes do, so it can be cached forever and correctly, and exactly one small file
   *  has to stay fresh.
   *
   *  That is also the precondition for a service worker: cache-first on a shard URL is safe now and
   *  would have frozen a reader on last month's oracle text before.
   *
   *  A MISSING MANIFEST FALLS BACK TO THE FLAT LAYOUT rather than failing. A deploy mid-upload, or
   *  a cached bundle newer than the artifacts beside it, would otherwise 404 on every card; the
   *  unversioned paths are what the previous build wrote and are still there. */
  private version(): Promise<string> {
    return (this.manifestPromise ??= (async () => {
      try {
        const res = await this.fetchImpl(`${this.baseUrl}${MANIFEST_PATH}`);
        if (!res.ok) return "";
        const manifest = await res.json() as StaticManifest;
        return typeof manifest.version === "string" ? manifest.version : "";
      } catch {
        return "";
      }
    })());
  }

  /** Reads-through the Cache API when it exists (a real browser), and falls straight to
   * `fetchImpl` when it does not (jsdom, a plain `fetch` shim, Node) — so this module works
   * identically under every test environment and under `static-parity.ts`'s filesystem shim.
   *
   * THE CACHE IS NAMED AFTER THE VERSION, so a corpus rebuild does not have to invalidate anything:
   * the new build reads a new cache and `caches.delete` drops the old one whole. */
  private async fetchCached(path: string): Promise<Response> {
    const version = await this.version();
    const prefix = version ? `${this.baseUrl}/${version}` : this.baseUrl;
    const url = `${prefix}${path}`;
    if (typeof caches === "undefined") return this.fetchImpl(url);
    const cacheName = `edh-seer-cards-${version || "flat"}`;
    // ONLY EVICT WHEN WE KNOW WHICH VERSION IS CURRENT. Measured while testing offline: a manifest
    // read that failed sent this down the flat fallback, and evicting from there threw away a
    // correctly-cached corpus on the strength of a request that did not answer. An unknown version
    // keeps everything; the next successful read cleans up.
    if (version) void this.evictOtherVersions(cacheName);
    const cache = await caches.open(cacheName);
    const hit = await cache.match(url);
    if (hit) return hit;
    const res = await this.fetchImpl(url);
    if (res.ok) await cache.put(url, res.clone());
    return res;
  }

  /** Drops every cache this app opened for a DIFFERENT version. Fire-and-forget and once per
   *  instance: a browser that has analysed decks across two corpus builds would otherwise carry
   *  the older one's shards forever, and storage pressure evicts by origin, not by usefulness. */
  private evictedOthers = false;
  private async evictOtherVersions(keep: string): Promise<void> {
    if (this.evictedOthers || typeof caches === "undefined" || !("keys" in caches)) return;
    this.evictedOthers = true;
    try {
      for (const name of await caches.keys()) {
        if (name.startsWith("edh-seer-cards-") && name !== keep) await caches.delete(name);
      }
    } catch { /* a browser that refuses cache enumeration keeps its old entries; harmless */ }
  }

  /** Fetch every shard the deck touches, in parallel, and fill the maps. MUST be awaited before
   *  `findByName`.
   *
   *  ONE FETCH PER SHARD, NOT PER NAME. Two names in the same shard used to be two requests; a
   *  100-card deck now pulls the ~100 DISTINCT shards its names hash into, and a deck with two
   *  cards in one shard pulls it once.
   *
   *  ONLY THE REQUESTED NAMES ARE READ OUT OF A SHARD, which is not an optimisation but a
   *  correctness rule: a shard carries ~2 unrelated cards, and taking their combos too would put
   *  combos in `allCombos()` for cards the deck does not contain. */
  async prefetch(names: string[]): Promise<void> {
    const wanted = [...new Set(names)].filter((n) => !this.byName.has(n));
    const byShard = new Map<string, string[]>();
    for (const n of wanted) {
      // THE SAME RULE AS THE BUILD, IMPORTED RATHER THAN COPIED: `shardOf` lives in
      // `build-static-core.ts`, which the build split out precisely so it is importable (it has
      // zero imports of its own — nothing Node-hostile rides along) — one rule, one copy, so the
      // build and the client cannot drift about where a card lives.
      const shard = shardOf(n);
      const bucket = byShard.get(shard);
      if (bucket) bucket.push(n);
      else byShard.set(shard, [n]);
    }
    await Promise.all([...byShard].map(async ([shard, shardNames]) => {
      const res = await this.fetchCached(`/cards/${shard}.json`);
      // A 404 IS "no such card" for every name in this shard — the same answer the missing file
      // used to give one name at a time.
      // ONLY A 404 MEANS "NO SUCH CARD". A failed request (a 5xx, a dropped fill) cached its names as
      // missing for the life of the lookup, and one lookup serves a whole precon build: a combo piece
      // read as absent once was absent for every precon after it, so the bracket guard saw no combo
      // (Squirreled Away at bracket 2, 2026-10-03). Left unread, a later prefetch asks again.
      if (!res.ok && res.status !== 404) return;
      const file = res.ok ? await res.json() as ShardFile : {};
      for (const n of shardNames) {
        const entry = file[n];
        if (!entry) { this.byName.set(n, null); continue; }
        this.byName.set(n, entry.card);
        if (entry.read) this.readByName.set(n, entry.read);
        this.piByName.set(n, entry.pi ?? []);
        // Every name this card answers to, so a later lookup by any of them hits without a second
        // request. The entry is the same object under every one of its names in the build, so the
        // card, its tags and its combos are all already here.
        for (const alias of entry.card.searchNames ?? []) {
          if (!this.byAlias.has(alias)) this.byAlias.set(alias, entry.card);
          if (entry.read && !this.readByAlias.has(alias)) this.readByAlias.set(alias, entry.read);
          if (!this.piByName.has(alias)) this.piByName.set(alias, entry.pi ?? []);
        }
        this.byId.set(entry.card._id, entry.tags ?? null);
        for (const c of entry.combos ?? []) this.combos.push(c);
      }
    }));
  }

  /** THE REPORT'S CANDIDATE POOL, one card's worth: read from the shard `prefetch` already fetched,
   *  so the suggestions cost the report no request. Null = never prefetched, or no such card. */
  partnerIds(normalized: string): readonly (readonly [number, number, ...number[]])[] | null {
    // Every name the card answers to, like `findByName`'s alias fallback -- a paste that named an
    // alternate printing must not drop the card from the pool when it is later read by its own name.
    if (!this.byName.get(normalized) && !this.byAlias.has(normalized)) return null;
    return this.piByName.get(normalized) ?? [];
  }

  async findByName(normalized: string): Promise<CardDoc | null> {
    const fetched = this.byName.get(normalized);
    if (fetched !== undefined) return fetched;
    return this.byAlias.get(normalized) ?? null;
  }

  /** The accumulated union of every fetched card's anchored combos — empty before `prefetch`. */
  async allCombos(): Promise<ComboDoc[]> {
    return this.combos;
  }

  /** THE CENSUS STATE of a fetched card by its normalized name (the one `findByName` takes), or undefined: never fetched, or an artifact built before the field. */
  readStateOf(normalized: string): ReadState | undefined {
    return this.readByName.get(normalized) ?? this.readByAlias.get(normalized);
  }

  /** THE EFFECT KIND OF EACH ABILITY of a fetched card by its normalized name (`tags.abilities[].effect.kind`, what `deckCards` reads through `findByName` and
   *  `findOne`), without a round trip: both maps are filled by `prefetch`. Undefined: never fetched, or the card has no derived tags (#1927). */
  effectKindsOf(normalized: string): string[] | undefined {
    const doc = this.byName.get(normalized) ?? this.byAlias.get(normalized);
    const tags = doc ? this.byId.get(doc._id) : undefined;
    return tags ? tags.abilities.map((a) => a.effect.kind) : undefined;
  }

  async findOne(oracleId: string): Promise<CardTags | null> {
    return this.byId.get(oracleId) ?? null;
  }

  /** Reads `token-art.json` — `{ [oracleId]: artCrop }` over every token the `tokens` collection
   * carries art for, written by `build-static.ts` from the SAME documents `loadTokenTags` reads
   * for `token-tags.json` (a `CardTags` resolver, which carries no art). Filtered to the requested
   * ids, mirroring the Mongo path's `{_id: {$in: oracleIds}}, {projection: {artCrop: 1}}` — an id
   * with no art (or not in the file at all) is simply absent from the returned Map, never
   * present with `undefined`. */
  async tokenArt(oracleIds: string[]): Promise<Map<string, string>> {
    const byOracleId = await this.loadTokenArtFile();
    const out = new Map<string, string>();
    for (const id of oracleIds) {
      const art = byOracleId[id];
      if (art) out.set(id, art);
    }
    return out;
  }

  /** Reads `token-text.json`, `{ [oracleId]: oracleText }`, the same way `tokenArt` reads art: a
   *  token joins no corpus row, so its rules text rides beside its art (#983). A version built before
   *  the file existed answers 404, and every token keeps the empty text it had. */
  async tokenText(oracleIds: string[]): Promise<Map<string, string>> {
    const byOracleId = await (this.tokenTextPromise ??= (async () => {
      const res = await this.fetchCached("/token-text.json");
      return res.ok ? (await res.json() as Record<string, string>) : {};
    })());
    const out = new Map<string, string>();
    for (const id of oracleIds) {
      const text = byOracleId[id];
      if (text) out.set(id, text);
    }
    return out;
  }

  private loadTokenArtFile(): Promise<Record<string, string>> {
    return (this.tokenArtPromise ??= (async () => {
      const res = await this.fetchCached("/token-art.json");
      return res.ok ? (await res.json() as Record<string, string>) : {};
    })());
  }

  /** Same resolver shape `loadTokenTags(db)` produces on the Mongo path, over the one file the
   * build writes instead of two collections. Fetched once, memoized — every deck's token nodes
   * share it. */
  async tokenTags(): Promise<AnalysisSources["tokenTags"]> {
    const byPrintingId = await this.loadTokenTagsFile();
    return (ref) => (ref.printingId !== undefined ? byPrintingId[ref.printingId] ?? null : null);
  }

  private loadTokenTagsFile(): Promise<Record<string, CardTags>> {
    return (this.tokenTagsPromise ??= (async () => {
      const res = await this.fetchCached("/token-tags.json");
      return res.ok ? (await res.json() as Record<string, CardTags>) : {};
    })());
  }

  /** ONE CARD'S PAGE RECORD, or null when there is no such card.
   *
   *  THE CARD PAGES RIDE THIS CLASS RATHER THAN READING THE ARTIFACTS THEMSELVES, and the reason is
   *  everything above: the manifest read that resolves the version directory, the Cache API
   *  read-through and its version-scoped eviction, the flat-layout fallback for a deploy caught
   *  mid-upload, and the `fetchImpl.bind` in the constructor that no unit test can catch the
   *  absence of. A second module fetching `/partners/*.json` on its own would have to be right
   *  about all five, and would be a second place to fix when one of them is wrong.
   *
   *  A MISSING SHARD AND A SHARD WITHOUT THE SLUG ARE THE SAME ANSWER. Slugs share shards whenever
   *  they hash together, so a 200 on the file proves nothing about the card. */
  async cardPage(slug: string): Promise<CardPageRecord | null> {
    const res = await this.fetchCached(`/partners/${partnerShardOf(slug)}.json`);
    if (!res.ok) return null;
    const shard = await res.json() as Record<string, CardPageRecord>;
    return shard[slug] ?? null;
  }

  /** THE COMMANDERS ASKED, AS `actualIdentity` WANTS THEM, and the deck's identity they play in (`colour`: the `&color=` choice). `null` when a slug is not in the name
   *  index, is no commander, has no record, or the ask is not one the page makes (`actualIdentity`): a rejected ask never widens into a wider answer. */
  private async deckOf(slugs: readonly string[], colour: string | undefined): Promise<{ positions: number[]; identity: string[]; mx: (MatrixGroup[] | undefined)[]; plans: (string[] | undefined)[]; recs: CardPageRecord[] } | null> {
    const index = await this.nameIndex();
    const sides: CommanderSide[] = [];
    const positions: number[] = [];
    const mx: (MatrixGroup[] | undefined)[] = [];
    const plans: (string[] | undefined)[] = [];
    const recs: CardPageRecord[] = [];
    for (const slug of slugs) {
      const pos = index.findIndex((e) => e.slug === slug);
      const rec = pos < 0 ? null : await this.cardPage(slug);
      if (!rec || !index[pos]!.commander) return null;
      positions.push(pos);
      mx.push(rec.mx);
      plans.push(rec.planTags);
      recs.push(rec);
      sides.push({ slug, identity: index[pos]!.identity, commander: true, choosesColour: rec.choosesColour === true, pairsWith: rec.pairsWith });
    }
    const identity = actualIdentity(sides, colour);
    return identity ? { positions, identity, mx, plans, recs } : null;
  }

  /** AN ARTIFACT BUILT BEFORE THE MATRIX (#1903) HAS NO `mx`/`mxc` ANYWHERE, and an absent field there means "not built", not "no cell". The build writes
   *  `pairTagCells` beside the matrix tags in the same body, so its absence marks the artifact as unmatrixed and both readers answer `null`. */
  private async hasMatrix(): Promise<boolean> {
    const body = await this.nameIndexBody();
    return !!body && !Array.isArray(body) && Array.isArray((body as { pairTagCells?: unknown }).pairTagCells);
  }

  /** THE MATRIX CELLS OF ONE COMMANDER OR A PAIR (#1906), kept to the deck's ACTUAL identity: the commanders' own, plus a licensed partner's, plus the `colour` choice
   *  (`actualIdentity`). Loads each commander's shard, the name index and the tag table, and calls `readRows`; nothing is stored per pair. One part per slug asked, in
   *  order, never merged. `null` when the ask is not one the page makes: a slug that is no commander, a pair that is not licensed, a colour nobody chooses or that is
   *  not WUBRG. An answer of "no cells" would be a claim. */
  async matrixRows(slugs: readonly string[], colour?: string): Promise<RowCell[] | null> {
    if (!(await this.hasMatrix())) return null;
    const [index, vocab] = await Promise.all([this.nameIndex(), this.nameIndexVocabulary()]);
    const deck = await this.deckOf(slugs, colour);
    if (!deck) return null;
    return readRows(deck.positions.map((pos, i) => ({ pos, mx: deck.mx[i] })), vocab.pairTags, index, deck.identity);
  }

  /** A CARD'S CELLS WITH EACH COMMANDER ASKED, from its own `mxc` (#1906): one part per commander slug, in order, `null` where there is no cell, the card is outside
   *  the deck's identity, or the card is itself one of the commanders. `null` for the whole answer on the rejected asks of `matrixRows`, and for a card with no `mxc`
   *  column (not in the name index, or a commander-banned page-only record), where "no cell" would be a claim. */
  async cardMatrix(cardSlug: string, commanderSlugs: readonly string[], colour?: string): Promise<(CellParts | null)[] | null> {
    if (!(await this.hasMatrix())) return null;
    const [index, vocab] = await Promise.all([this.nameIndex(), this.nameIndexVocabulary()]);
    const deck = await this.deckOf(commanderSlugs, colour);
    if (!deck) return null;
    const pos = index.findIndex((e) => e.slug === cardSlug);
    const rec = pos < 0 ? null : await this.cardPage(cardSlug);
    if (!rec || rec.banned) return null;
    return readCardCells(rec.mxc, pos, index[pos]!.identity, deck.identity, deck.positions, vocab.pairTags);
  }

  /** THE COMMANDER PAGE'S ROLE GROUPS AND STRATEGY GROUP (#1913) FOR THE DECK ASKED, a pair (`?with=`) or a chosen colour: `commanderRoles` over the deck's union identity, the
   *  commanders' `mx`, the name index's roles, the interaction kinds file and the commanders' `planTags` (the union plan). The bare commander is the build's `rg` on its record
   *  and is computed by the same function. `null` for every ask `deckOf` refuses, for an artifact without the matrix or the kinds file, and for a commander with no `planTags`:
   *  no block then, never an empty one. */
  async commanderRoles(commanderSlugs: readonly string[], colour?: string): Promise<CommanderRolesWire | null> {
    if (!(await this.hasMatrix())) return null;
    const [index, vocab, body, kinds] = await Promise.all([this.nameIndex(), this.nameIndexVocabulary(), this.nameIndexBody(), this.interactionKinds()]);
    const deck = await this.deckOf(commanderSlugs, colour);
    if (!deck || !kinds || deck.plans.some((p) => p === undefined)) return null;
    const plan = commanderPlan(deck.plans as string[][]);
    const tagCells = (body as { pairTagCells?: number[] }).pairTagCells ?? [];
    return commanderRoles(deck.positions.map((pos, i) => ({ pos, mx: deck.mx[i] })), deck.identity, { index, kinds, tags: vocab.pairTags, tagCells },
      (codes) => tagSummary(codes.map((c) => vocab.pairTags[c]!), plan).onPlan, planWords(deck.plans as string[][], (t) => tagName(t as never)));
  }

  /** THE COMMANDER PAGE'S SIMILAR CARDS FOR THE DECK ASKED, a pair (`?with=`) or a chosen colour (#1917): the FIRST commander's list at the deck's actual identity (`actualIdentity`),
   *  decoded. The build stores one list per identity the commander can reach under `commanderSimBy`; a key that is absent is the own list (`commanderSim`), which is how a list equal
   *  to it is stored. `null` for every ask `deckOf` refuses: no panel then, never an own-list answer to a pair the page does not offer. An empty array is a real commander with no rows. */
  async commanderSimilarFor(commanderSlugs: readonly string[], colour?: string): Promise<SimilarItem[] | null> {
    const deck = await this.deckOf(commanderSlugs, colour);
    if (!deck) return null;
    const rec = deck.recs[0]!;
    const rows = rec.commanderSimBy?.[identityKeyOf(deck.identity)] ?? rec.commanderSim;
    if (!rows?.length) return [];
    const [index, vocab] = await Promise.all([this.nameIndex(), this.nameIndexVocabulary()]);
    return decodeSimilar(rows, index, vocab.similarChips);
  }

  /** THE SUGGESTIONS FOR A DECK, BY NAME (#1921): `suggest` over the commanders' matrix cells (`readRows`, as `matrixRows` reads them), the name index, the interaction kinds, the tag
   *  specificity (`pairTagCells`) and `suggest-facts.json` (read, legal, Game Changer, same-job keys), the same inputs the falsifier assembles. `names` is the deck's cards (a name the index
   *  does not hold is dropped; the commanders are not cards of the deck), `commanders` their slugs, `onPlan` the deck's plan (`tagSummary([tag], reportPlan(axis, null)).onPlan === 1`).
   *  `identity` is the deck's colour identity when the caller has one (the report's `commanderColorIdentity`, which the falsifier reads); default `actualIdentity`'s answer (with `colour`).
   *  `null` for every ask `deckOf` refuses and for an artifact without the matrix, the kinds file or the facts file (or one for another index): no block then, never an empty one. */
  async suggestionsFor(deck: { names: readonly string[]; commanders: readonly string[]; onPlan: (tag: string) => boolean; identity?: readonly string[]; colour?: string }): Promise<NamedGroup[] | null> {
    if (!(await this.hasMatrix())) return null;
    const [index, vocab, body, kinds, factsFile] = await Promise.all([this.nameIndex(), this.nameIndexVocabulary(), this.nameIndexBody(), this.interactionKinds(), this.suggestFacts()]);
    const asked = await this.deckOf(deck.commanders, deck.colour);
    if (!asked || !kinds || !factsFile) return null;
    const facts = readSuggestFacts(factsFile, index);
    if (!facts) return null;
    const identity = deck.identity ?? asked.identity;
    const cells = readRows(asked.positions.map((pos, i) => ({ pos, mx: asked.mx[i] })), vocab.pairTags, index, identity);
    const tagCells = (body as { pairTagCells?: number[] }).pairTagCells ?? [];
    const codeOf = new Map(vocab.pairTags.map((t, i) => [t, i] as const));
    const at = new Map(index.map((e, i) => [e.name, i] as const));
    const commanders = new Set(asked.positions);
    const cards = [...new Set(deck.names.flatMap((n) => { const p = at.get(n); return p === undefined || commanders.has(p) ? [] : [p]; }))];
    return namedGroups(suggest({
      index: facts.cards, rows: rowsByPosition(cells, index), deck: cards, commanders: asked.positions, identity, kinds, onPlan: deck.onPlan,
      specificity: (tag) => tagSpecificity(codeOf.get(tag) ?? -1, tagCells), sameKey: facts.sameKey,
    }), index);
  }

  /** `suggest-facts.json` (#1921), once; `null` where the artifact has none. A miss is not remembered, as for the kinds file. */
  private suggestFacts(): Promise<SuggestFactsFile | null> {
    const p = (this.factsPromise ??= (async () => {
      const res = await this.fetchCached("/suggest-facts.json");
      return res.ok ? await res.json() as SuggestFactsFile : null;
    })());
    void p.then((f) => { if (f === null && this.factsPromise === p) this.factsPromise = undefined; }, () => { if (this.factsPromise === p) this.factsPromise = undefined; });
    return p;
  }
  private factsPromise: Promise<SuggestFactsFile | null> | undefined;

  /** The cards that carry an interaction kind (`interaction-kinds.json`), by position; `null` where the artifact has no such file. */
  private async interactionKinds(): Promise<Map<number, KindKey[]> | null> {
    const p = (this.kindsPromise ??= (async () => {
      const res = await this.fetchCached("/interaction-kinds.json");
      return res.ok ? kindsOfFile(await res.json() as KindsFile) : null;
    })());
    // A MISS IS NOT REMEMBERED: a transient failure must not pin "no block" for the session.
    void p.then((k) => { if (k === null && this.kindsPromise === p) this.kindsPromise = undefined; }, () => { if (this.kindsPromise === p) this.kindsPromise = undefined; });
    return p;
  }
  private kindsPromise: Promise<Map<number, KindKey[]> | null> | undefined;

  /** ON-PLAN EDGES FOR A CARD PAGE IN A COMMANDER CONTEXT (#1910): for each card the page lists, how many of the tags joining it to this card are on the commander's plan
   *  (`on-plan.ts`; the plan is the commander's `planTags`, and `?with=` adds the partner's). Read from this card's own `pi`, so the count is of the same tags the page's
   *  "verified edges" count, and `onPlan <= edges` by construction. By the listed card's SLUG. `null` when the ask is not one the page makes (`deckOf`: no commander, an unlicensed
   *  pair, a colour nobody chooses), when a commander has no `planTags` (an artifact older than #1908), or when the card has no `pi`: no column then, never a zero. */
  async onPlanOf(cardSlug: string, commanderSlugs: readonly string[], colour?: string): Promise<Map<string, number> | null> {
    if (!(await this.hasMatrix())) return null;
    const [index, vocab] = await Promise.all([this.nameIndex(), this.nameIndexVocabulary()]);
    const deck = await this.deckOf(commanderSlugs, colour);
    if (!deck || deck.plans.some((p) => p === undefined)) return null;
    const pos = index.findIndex((e) => e.slug === cardSlug);
    if (pos < 0) return null;
    const name = normalizeName(index[pos]!.name);
    await this.prefetch([name]);
    const pi = this.partnerIds(name);
    if (!pi) return null;
    const plan = cardPagePlan(deck.plans as string[][])!;
    const out = new Map<string, number>();
    for (const [at, , ...codes] of pi) {
      const partner = index[at];
      if (partner) out.set(partner.slug, tagSummary(codes.map((c) => vocab.pairTags[c]!), plan).onPlan);
    }
    return out;
  }

  /** BLOCK 2 OF A CARD PAGE (#1910), from the card's own record: `commandersOf` over its `mxc`, the commander rows from the name index and `pairTagCells`. The browser's twin of
   *  what the edge computes before it strips the matrix (the same function, the same inputs), for a page reached without the edge's inline record. `null` where the artifact has no
   *  matrix, or the record has none to read (a commander-banned page-only record, or a card not in the name index): "no commander" would be a claim there. */
  async commandersFor(rec: Pick<CardPageRecord, "mxc" | "banned">, slug: string): Promise<CommandersWire | null> {
    if (rec.banned || !(await this.hasMatrix())) return null;
    const [index, body] = await Promise.all([this.nameIndex(), this.nameIndexBody()]);
    const at = index.findIndex((e) => e.slug === slug);
    if (at < 0 || !body || Array.isArray(body)) return null;
    const table: CommanderTable = (this.commanderTable ??= tableOf(index, (body as { pairTagCells?: number[] }).pairTagCells ?? []));
    return commandersOf(rec.mxc, index[at]!, table);
  }
  private commanderTable: CommanderTable | undefined;

  /** Every substantive card's slug, name, colour identity and commander flag: what the search and
   *  commander listing pages filter over. One file, fetched once, memoized like the token maps --
   *  it is the same shape of artifact and gets the same treatment.
   *
   *  AN ABSENT INDEX IS EMPTY, NOT FATAL, for the reason the token files are: a search page that
   *  renders "no cards" is recoverable and a page that throws is not. */
  /** BOTH SHAPES, AND THIS IS THE ONLY PLACE THAT KNOWS THERE ARE TWO. Until 2026-09-21 the file
   *  WAS the array; it is now `{ types, subtypes, cards }`, because the rows carry `t`/`s` codes
   *  and the tables they point into have to travel with them. A reader expecting an array and
   *  handed the object would report a corpus of ZERO CARDS rather than a changed format -- the
   *  silent-wrong-answer shape this repo refuses -- and an artifact built before today is still
   *  sitting in a browser cache somewhere. */
  /** ONE FETCH AND ONE PARSE, WHICH THE TWO PUBLIC READERS SHARE. They were a method each, and each
   *  called `fetchCached` on its own: with no Cache API (tests, and any path without one) that is a
   *  guaranteed second download of a 4.3 MB file and a second parse of it, while `partners.ts`
   *  claimed one request per session. The rows and the tables come out of the same body because
   *  they ARE the same body. */
  private nameIndexBody(): Promise<NameIndexEntry[] | { types?: string[]; subtypes?: string[]; keywords?: string[]; pairTags?: string[]; similarChips?: [string, string][]; cards?: NameIndexEntry[] } | null> {
    return (this.nameIndexPromise ??= (async () => {
      const res = await this.fetchCached("/name-index.json");
      return res.ok ? await res.json() as NameIndexEntry[] | { cards?: NameIndexEntry[] } : null;
    })());
  }

  /** EVERY COMMANDER-LEGAL LAND by name and identity (#767), or empty on a build from before
   *  `lands.json` existed, which the caller reads as "fall back to the name index's lands". */
  async lands(): Promise<{ name: string; identity: string[] }[]> {
    const res = await this.fetchCached("/lands.json");
    return res.ok ? (await res.json() as { name: string; identity: string[] }[]) : [];
  }

  /** THE COMMANDER-BANNED CARDS' NAMES (#1849), for the search box's name match only: they have page records but no index facts. Empty on a build from before the file existed. */
  async bannedNames(): Promise<{ name: string; slug: string }[]> {
    const res = await this.fetchCached("/banned-names.json");
    return res.ok ? (await res.json() as [string, string][]).map(([name, slug]) => ({ name, slug })) : [];
  }

  async nameIndex(): Promise<NameIndexEntry[]> {
    const body = await this.nameIndexBody();
    if (!body) return [];
    return Array.isArray(body) ? body : body.cards ?? [];
  }

  /** The tables `NameIndexEntry.t`/`.s`/`.k` index into, or empty on an artifact built before they
   *  existed -- in which case no row carries a code either, so the two agree. `keywords` arrived
   *  after the first two and is missing from an artifact built between, which the same `?? []`
   *  covers: an absent table means no row has a `k`, so the keyword row matches nothing and offers
   *  nothing rather than offering words it cannot answer. */
  async nameIndexVocabulary(): Promise<{ types: string[]; subtypes: string[]; keywords: string[]; pairTags: string[]; similarChips: [string, string][] }> {
    const body = await this.nameIndexBody();
    if (!body || Array.isArray(body)) return { types: [], subtypes: [], keywords: [], pairTags: [], similarChips: [] };
    return { types: body.types ?? [], subtypes: body.subtypes ?? [], keywords: body.keywords ?? [], pairTags: body.pairTags ?? [], similarChips: body.similarChips ?? [] };
  }

  /** The version directory this lookup reads from ("" on the flat layout): what a caller compares an inlined record's stamp to. */
  staticVersion(): Promise<string> { return this.version(); }

  /** A PAGE RECORD'S SIMILAR LISTS, DECODED against the name index and chip table this lookup already
   *  holds (#1341). Both lists are empty for a record from a shard built before they shipped, and
   *  when the index cannot be read: the section is then absent, never wrong. */
  async similarOf(rec: Pick<CardPageRecord, "sim" | "commanderSim">): Promise<{ similar: SimilarItem[]; commanderSimilar: SimilarItem[] }> {
    if (!rec.sim?.length && !rec.commanderSim?.length) return { similar: [], commanderSimilar: [] };
    const [index, vocab] = await Promise.all([this.nameIndex(), this.nameIndexVocabulary()]);
    return {
      similar: decodeSimilar(rec.sim, index, vocab.similarChips),
      commanderSimilar: decodeSimilar(rec.commanderSim, index, vocab.similarChips),
    };
  }

  /** ONE EVENT'S CARDS (roadmap AJ3), from the shard its key hashes into -- one fetch per event a
   *  reader actually picked, never the whole index.
   *
   *  A MISSING SHARD AND A SHARD WITHOUT THE KEY ARE THE SAME ANSWER, and it is `null`. An empty
   *  array would render as "no card causes this", which is a claim; `null` is the page saying it
   *  cannot answer, which is the honest one and the rule this repo keeps. */
  async eventMembers(key: string): Promise<EventMembers | null> {
    const res = await this.fetchCached(`/events/${eventShardOf(key)}.json`);
    if (!res.ok) return null;
    const shard = await res.json() as Record<string, EventMembers>;
    return shard[key] ?? null;
  }

  /** The counts an event picker prints: how many cards can cause each event, how many ask for it,
   *  and the corpus count split into the 32 colour identities. Empty on a miss for the reason the
   *  name index is: a page that offers no events is recoverable, a page that throws is not. */
  async eventFrequency(): Promise<EventFrequencyFile> {
    return (this.eventFrequencyPromise ??= (async () => {
      const res = await this.fetchCached("/event-frequency.json");
      return res.ok
        ? (await res.json() as EventFrequencyFile)
        : { supply: {}, consume: {}, byIdentity: {} };
    })());
  }
}
