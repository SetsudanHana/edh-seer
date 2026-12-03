/** FREE (Mongo read-only). THE WORLD THE SUGGESTIONS FALSIFIER READS (#1919): the pieces `build-static` hands the commander page's groups, built by the build's own calls,
 *  and nothing reimplemented.
 *
 *   - the name index (`buildPartnerArtifactInWorkers`: positions, identity, roles `r`), read state (`attachPageReads`), commander legality (`commanderPlayable`), the Game Changer flag
 *     and the interaction kinds (`interactionKinds`), all as `build-static` computes them;
 *   - the commander x card matrix: EVERY commander's row (`matrixRowsInWorkers` -> `assembleMatrix`), because the tie-break's specificity reads `tagCells`, the count of own-identity cells
 *     per tag over the WHOLE matrix, and a partial matrix would reorder ties. Only the rows of the commanders the decks play are kept (`mx`); the rest are dropped after `tagCells` is counted;
 *   - the decks: the 71 calibration lists and the 206 precons through `analyzeDecklist`, as `frozen-snapshot.ts` runs them: the commanders, the deck's cards, the identity and the inferred axis.
 *
 *  Slow (the matrix step is ~4 s per commander per core: ~80 minutes on 3 workers, measured 2026-12-02), so the result is cached in one JSON file (`--cache`), valid for one DERIVE_VERSION and one
 *  card count. Delete it after any change to the engine, the corpus or the build. */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { performance } from "node:perf_hooks";
import { connect, docToCard, loadConfig, mongoLookup } from "@edh-seer/data";
import { DERIVED_COLLECTION, DERIVE_VERSION, bannedOracleIds, createTagsLookup, type CardTags } from "@edh-seer/tagger";
import { loadTokenTags, loadHierarchy } from "@edh-seer/matcher";
import { analyzeDecklist } from "@edh-seer/matcher/orchestrate";
import { staleRows, shippedTags } from "@edh-seer/matcher/build-static-core";
import { buildPartnerArtifactInWorkers } from "@edh-seer/matcher/partners-parallel";
import { commanderPlayable, hasPage, partnerShardOf } from "@edh-seer/matcher/partners-core";
import { attachPageReads } from "@edh-seer/matcher/page-read";
import { interactionKinds } from "@edh-seer/matcher/interaction-kind";
import { matrixRowsInWorkers } from "@edh-seer/matcher/matrix-parallel";
import { assembleMatrix, matrixScope, type MatrixGroup } from "@edh-seer/matcher/matrix-store";
import { KIND_KEYS, type KindKey } from "@edh-seer/matcher/commander-roles";
import type { DeckCard } from "@edh-seer/matcher/types";
import { calibrationDecks, preconDecks, type DeckInput } from "./frozen-snapshot-decks.js";

export interface WorldCard { name: string; slug: string; identity: string[]; commander: boolean; r?: number[]; read: boolean; legal: boolean; gameChanger: boolean }
export interface WorldDeck {
  id: string;
  set: "precons" | "calibration";
  commanders: string[];
  /** The deck's cards, by name: distinct, no commander, no companion. */
  cards: string[];
  identity: string[];
  axis: { tag: string; weight: number }[];
}
export interface World {
  derive: number;
  cardCount: number;
  index: WorldCard[];
  kinds: [number, KindKey[]][];
  /** The matrix's tag table and `pairTagCells`, over all commanders. */
  tags: string[];
  tagCells: number[];
  /** `mx` of the commanders the decks play, by name-index position. */
  mx: [number, MatrixGroup[]][];
  decks: WorldDeck[];
  secs: { decks: number; partners: number; matrix: number };
}

const log = (s: string): void => console.error(`[world ${new Date().toISOString().slice(11, 19)}] ${s}`);

/** THE ANALYSIS SOURCES `frozen-snapshot.ts` runs a deck against (Mongo, as the browser's static sources would answer). */
export async function liveSources(store: Awaited<ReturnType<typeof connect>>) {
  const lookup = mongoLookup(store), tagsLookup = createTagsLookup(store.db), tokenTags = await loadTokenTags(store.db);
  const textById = new Map((await store.db.collection<{ _id: string; oracleText?: string }>("tokens").find({}, { projection: { oracleText: 1 } }).toArray()).flatMap((t) => (t.oracleText ? [[t._id, t.oracleText] as const] : [])));
  return async () => ({
    lookup, tagsLookup, tokenTags, tokenArt: async () => new Map<string, string>(),
    tokenText: async (ids: string[]) => new Map(ids.flatMap((id) => (textById.has(id) ? [[id, textById.get(id)!] as const] : []))),
  });
}

/** Every deck input of both sets, by the id the world uses. */
export function deckInputs(): Map<string, DeckInput> {
  const precons = JSON.parse(readFileSync("packages/data/precons.json", "utf8"));
  return new Map([...calibrationDecks(), ...preconDecks(precons)].map((d) => [d.id, d] as const));
}

async function analyseDecks(store: Awaited<ReturnType<typeof connect>>): Promise<WorldDeck[]> {
  const precons = JSON.parse(readFileSync("packages/data/precons.json", "utf8"));
  const live = await liveSources(store);
  const all: [DeckInput, WorldDeck["set"]][] = [...calibrationDecks().map((d) => [d, "calibration"] as [DeckInput, WorldDeck["set"]]), ...preconDecks(precons).map((d) => [d, "precons"] as [DeckInput, WorldDeck["set"]])];
  const out: WorldDeck[] = [];
  for (const [i, [deck, set]] of all.entries()) {
    const a = await analyzeDecklist(deck.decklist, deck.commanders, live);
    const cards = [...new Set(a.report.cards.filter((c) => !c.isCommander && c.isCompanion !== true).map((c) => c.cardName ?? c.name))].sort();
    out.push({ id: deck.id, set, commanders: [...a.report.commanders], cards, identity: [...a.commanderColorIdentity].sort(), axis: (a.report.axis ?? []).map((x) => ({ tag: x.tag, weight: x.weight })) });
    if ((i + 1) % 25 === 0) log(`analysed ${i + 1}/${all.length} decks`);
  }
  return out;
}

/** The world, from the cache when it is valid for this corpus, else built (slow) and cached. */
export async function loadWorld(cachePath: string, workers: number): Promise<World> {
  const store = await connect(loadConfig());
  try {
    const cards = await store.cards.find({}).toArray();
    const derivedRows = await store.db.collection<CardTags>(DERIVED_COLLECTION).find({}).toArray();
    const stale = staleRows(derivedRows as { deriveVersion?: number }[], DERIVE_VERSION);
    if (stale.length > 0) throw new Error(`${stale.length} of ${derivedRows.length} cardTagsDerived rows are below DERIVE_VERSION ${DERIVE_VERSION}: run derive-corpus.ts first`);
    // Read without a separate existence check (no check-then-use race); a missing file is a cache miss.
    let text: string | null = null;
    try { text = readFileSync(cachePath, "utf8"); } catch (e) { if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e; }
    if (text !== null) {
      const w = JSON.parse(text) as World;
      if (w.derive === DERIVE_VERSION && w.cardCount === cards.length) { log(`cache ${cachePath} is valid (DERIVE_VERSION ${w.derive}, ${w.cardCount} cards)`); return w; }
      log(`cache ${cachePath} is for DERIVE_VERSION ${w.derive}, ${w.cardCount} cards: rebuilding`);
    }
    // THE DECKS ARE ANALYSED ON THIS THREAD WHILE THE WORKERS BUILD (they need none of it until the commanders are picked out at the end).
    const t0 = performance.now();
    let tDecks = 0;
    const decksDone = analyseDecks(store).then((d) => { tDecks = (performance.now() - t0) / 1000; log(`${d.length} decks analysed in ${tDecks.toFixed(0)} s`); return d; });

    // THE BUILD'S OWN INPUTS (build-static.ts): every page card, a commander-banned card tagless, tags without `unclaimed`.
    const tagsByOracle = new Map(derivedRows.map((r) => [r.oracleId, shippedTags(r) as CardTags]));
    const pageCards = cards.filter(hasPage);
    const bannedIds = await bannedOracleIds(store.cards as never);
    const partnerDeckCards = pageCards.map((card) => ({ card: { ...card, ...docToCard(card) }, tags: bannedIds.has(card._id) ? null : tagsByOracle.get(card._id) ?? null })) as unknown as DeckCard[];
    const t1 = performance.now();
    const partners = await buildPartnerArtifactInWorkers(partnerDeckCards, pageCards.map((c) => c._id), loadHierarchy(), { workers });
    const tPartners = (performance.now() - t1) / 1000;
    log(`partner artifact: ${partners.index.length} index cards in ${tPartners.toFixed(0)} s`);

    const deckByName = new Map<string, DeckCard>();
    for (const d of partnerDeckCards) if (!deckByName.has(d.card.name)) deckByName.set(d.card.name, d);
    // READ STATE, as the build writes it onto the records (`attachPageReads`).
    const answers = new Map((await store.db.collection("cardClauses").find({ isToken: { $ne: true } } as never, { projection: { oracleId: 1, segmentHash: 1, canonical: 1 } })
      .toArray() as unknown as { oracleId: string; segmentHash: string; canonical: never[] }[]).map((d) => [d.oracleId, d] as const));
    const rows = new Map((derivedRows as unknown as { oracleId: string; isToken?: boolean; clauseSource?: "grammar" | "model"; segmentHash?: string }[]).filter((r) => r.isToken !== true).map((r) => [r.oracleId, r] as const));
    const rawById = new Map(cards.map((c) => [c._id, c] as const));
    const rawByName = new Map<string, (typeof cards)[number]>();
    for (const c of cards) if (!rawByName.has(c.name)) rawByName.set(c.name, c);
    attachPageReads(partners.shards, [...partners.index], partnerShardOf, (name) => { const id = (deckByName.get(name)?.card as { _id?: string } | undefined)?._id; return (id === undefined ? undefined : rawById.get(id)) as never; }, { answers, rows, byName: (name) => rawByName.get(name) });

    const index: WorldCard[] = partners.index.map((e) => {
      const d = deckByName.get(e.name);
      const rec = partners.shards.get(partnerShardOf(e.slug))?.[e.slug];
      return {
        name: e.name, slug: e.slug, identity: [...e.identity], commander: e.commander, ...(e.r ? { r: [...e.r] } : {}),
        read: rec?.read?.state !== "unread", legal: d ? commanderPlayable(d) : false, gameChanger: (d?.card as { gameChanger?: boolean } | undefined)?.gameChanger === true,
      };
    });
    const kinds: [number, KindKey[]][] = [];
    partners.index.forEach((e, pos) => {
      const d = deckByName.get(e.name);
      const have = d ? interactionKinds(d).map((k) => k.kind as KindKey) : [];
      const ks = KIND_KEYS.filter((k) => have.includes(k));
      if (ks.length > 0) kinds.push([pos, ks]);
    });

    // THE MATRIX, whole, as the build computes it.
    const t2 = performance.now();
    const positionOfName = new Map(partners.index.map((e, i) => [e.name, i] as const));
    const scope = matrixScope(partnerDeckCards);
    const matrixRows = await matrixRowsInWorkers(scope.commanders.length, pageCards.map((c) => c._id), [...positionOfName], { workers });
    const matrix = assembleMatrix(matrixRows, partners.pairTagNames);
    const tMatrix = (performance.now() - t2) / 1000;
    log(`matrix: ${scope.commanders.length} commanders, ${matrix.cells} cells in ${tMatrix.toFixed(0)} s`);
    const decks = await decksDone;
    const needed = new Set(decks.flatMap((d) => d.commanders));
    const mx: [number, MatrixGroup[]][] = [];
    for (const name of needed) {
      const pos = positionOfName.get(name);
      const g = pos === undefined ? undefined : matrix.mx.get(pos);
      if (pos !== undefined && g) mx.push([pos, g]);
    }
    mx.sort((a, b) => a[0] - b[0]);
    const world: World = { derive: DERIVE_VERSION, cardCount: cards.length, index, kinds, tags: matrix.tags, tagCells: matrix.tagCells, mx, decks, secs: { decks: tDecks, partners: tPartners, matrix: tMatrix } };
    mkdirSync(dirname(cachePath), { recursive: true });
    writeFileSync(cachePath, JSON.stringify(world));
    log(`cached ${cachePath}`);
    return world;
  } finally {
    await store.close();
  }
}
