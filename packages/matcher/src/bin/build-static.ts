/** Writes `SHARD_COUNT` JSON files under `<out>/cards/`, each an object keyed by card name whose
 *  values carry the card, its derived tags and every combo anchored on it (see
 *  `build-static-core.ts`), plus the resolved token-tags map and the token-art map the browser
 *  needs for token nodes. Free — Mongo reads only, no model call.
 *
 *  THE CLI IS SPLIT FROM ITS LOGIC ON PURPOSE: importing a bin RUNS it (the recorded
 *  `isMoxfieldUrl` trap), so everything testable lives in `build-static-core.ts` and this file is
 *  the Mongo wiring only.
 *
 *    set -a && source packages/tagger/.env && set +a
 *    npx tsx packages/matcher/src/bin/build-static.ts [--out <dir>] */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { totalmem } from "node:os";
import { getHeapStatistics } from "node:v8";
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { connect, docToCard, loadConfig, normalizeName } from "@edh-seer/data";
import { DERIVED_COLLECTION, DERIVE_VERSION, bannedOracleIds, type CardTags } from "@edh-seer/tagger";
import type { ReadState } from "@edh-seer/tagger/read-state";
import { tokenGapMessage, unresolvedTokenMakers } from "@edh-seer/data/ingest-tokens-core";
import { loadTokenTags } from "../index.js";
import { SHARD_COUNT, comboIndex, resolveKeyOwners, shardOf, shippedTags, shippedTokenTags, staleRows, type StaticCombo } from "./build-static-core.js";
import { addBannedPages, bannedNamesOf, browseSlices, buildPartnerArtifact, commanderPlayable, hasPage, isLandPoolMember, partnerShardOf, reachIdentitiesOf, settleThin, type PartnerId } from "../partners-core.js";
import { commanderPlanTags, commanderThemeFields } from "../commander-themes.js";
import { loadThemeStats } from "../theme-stats.js";
import { similarIndex } from "../similar.js";
import { ChipTable, encodeSimilar } from "../similar-shard.js";
import { commanderSimilarBy } from "../commander-similar.js";
import { withJobChips } from "../similar-jobs.js";
import { bounceWire, fogWire, interactionKinds, phasingWire, theftWire } from "../interaction-kind.js";
import type { DeckCard } from "../types.js";
import { StaleReadRowsError, attachCardReads, attachPageReads } from "../page-read.js";
import { attachOnPlan, attachPartnerReads } from "../partner-row-facts.js";
import { eventShards } from "./events-index-core.js";
import { eventPatterns, patternFrequency } from "../event-pattern.js";
import { loadHierarchy } from "../hierarchy.js";
import { buildPartnerArtifactInWorkers } from "../partners-parallel.js";
import { defaultWorkers } from "@edh-seer/data/parallel";
import { assembleMatrix, attachMatrix, decodeMx, matrixScope, rowsInThread } from "../matrix-store.js";
import { commandersOf, tableOf } from "../card-commanders.js";
import { tagName } from "@edh-seer/engine/theme-names";
import { commanderRoles, hasRoleGroups, kindsFile, kindsOfRecords, planWords } from "../commander-roles.js";
import { suggestFactsOf } from "../suggest-facts-build.js";
import { commanderPlan, tagSummary } from "../on-plan.js";
import { matrixRowsInWorkers } from "../matrix-parallel.js";
import { MAX_ADDED_GZIP_BYTES, buildRatio, checkAddedBytes, checkBuildTime, checkParse, gzip6, measureShards, parseMedianMs } from "../matrix-ceilings.js";

// A PARALLEL BUILD NEEDS A BIGGER MAIN HEAP: this thread holds its own partner context and every
// card's result, and at V8's default limit assembly spent ~60 s collecting (2026-09-29). A heap limit
// can only be set when Node starts, so the build relaunches itself once with one -- half the machine's
// memory, at most 12 GB -- unless it is building in one thread (`--workers 1`) or already relaunched.
// `--workers N`, parsed ONCE: a missing or non-numeric value is the default, never NaN -- NaN slipped
// past every `<=` and `??` and started a pool with no workers, which waited forever (review).
const workersIdx = process.argv.indexOf("--workers");
const workersArg = workersIdx >= 0 ? Number(process.argv[workersIdx + 1]) : Number.NaN;
const workers = Number.isFinite(workersArg) ? Math.max(1, Math.floor(workersArg)) : defaultWorkers();
{
  const oneThread = workers <= 1;
  const wantMb = Math.min(12288, Math.floor(totalmem() / 1024 / 1024 / 2));
  if (!oneThread && !process.env.EDH_SEER_BUILD_RELAUNCHED && getHeapStatistics().heap_size_limit / 1024 / 1024 < wantMb * 0.9) {
    const r = spawnSync(process.execPath, [...process.execArgv, `--max-old-space-size=${wantMb}`, ...process.argv.slice(1)],
      { stdio: "inherit", env: { ...process.env, EDH_SEER_BUILD_RELAUNCHED: "1" } });
    process.exit(r.status ?? 1);
  }
}

const outIdx = process.argv.indexOf("--out");
const outDir = outIdx >= 0 ? process.argv[outIdx + 1] : "static-out";

// THE ARTIFACTS ARE WRITTEN TWICE: once to a staging directory to find out what they hash to, then
// moved under `v-<hash>/`. A shard's filename hashes the card NAMES inside it, so `1be5.json` is
// still `1be5.json` after a rebuild that changed every card in it -- the URL cannot say which build
// it came from, which makes every cache between here and a reader a guess between stale and slow.
// Under a content-addressed directory a shard URL changes exactly when its bytes do, so it can be
// cached forever and correctly, and only `manifest.json` has to stay fresh.
const stagingDir = join(outDir, ".staging");
rmSync(stagingDir, { recursive: true, force: true });
const cardsDir = join(stagingDir, "cards");
mkdirSync(cardsDir, { recursive: true });

const store = await connect(loadConfig());

// EVERY CARD, NOT ONLY THE COMMANDER-LEGAL ONES. `legality.ts` reports colour-identity violations,
// duplicate nonbasics and format-illegal cards, and it can only do that for a card it can RESOLVE.
// Ship only the legal 31,829 and a Black Lotus paste reads `missing` — the wrong answer, not a
// missing one. Measured 2026-08-30, re-verified against the live corpus (not just quoted): 35,713
// distinct searchNames across all 34,433 cards against 33,164 among the 31,829 commander-legal
// ones alone, so shipping every card costs 2,549 files (7.7%).
// (Sticker cards are not in `cards` since 2026-10-14: ingest skips them, so no page and no shard entry,
// and a paste naming one reads as an unknown card.)
const cards = await store.cards.find({}).toArray();
const derivedRows = await store.db.collection<CardTags>(DERIVED_COLLECTION).find({}).toArray();
// A CORPUS DERIVED UNDER AN OLDER DERIVE_VERSION IS NOT SHIPPED (#1264 review): run derive-corpus --force first.
const stale = staleRows(derivedRows as { deriveVersion?: number }[], DERIVE_VERSION);
if (stale.length > 0) {
  const nameOf = new Map(cards.map((c) => [c._id, c.name]));
  const listed = stale.slice(0, 10).map((r) => { const id = (r as { oracleId?: string }).oracleId ?? "?"; return `  ${id}  ${nameOf.get(id) ?? "(no card)"}  deriveVersion ${r.deriveVersion ?? "none"}`; });
  console.error(`build-static refused: ${stale.length} of ${derivedRows.length} cardTagsDerived rows have deriveVersion below ${DERIVE_VERSION}. Run derive-corpus.ts --force first.\n`
    + `First ${listed.length}:\n${listed.join("\n")}\n`
    + "derive-corpus only rewrites rows it visits, so an orphan row (a card that left the scan, or a missing clause doc) stays old after --force: delete it.");
  await store.close();
  process.exit(1);
}
// Loaded here, not later, so a refusal does not waste the card pass.
const tokens = await store.db.collection<{ _id: string; artCrop?: string; oracleText?: string; printingIds: string[] }>(
  "tokens",
).find({}).toArray();
// A SHIPPED BUILD WITH SILENTLY MISSING TOKEN NODES IS A SILENT WRONG ANSWER (#1709): a card whose all_parts
// names a token printing no `tokens` row holds gets no token node. Refuse, like the stale-rows gate above.
const tokenGap = tokenGapMessage(unresolvedTokenMakers(cards as never, tokens));
if (tokenGap) {
  console.error(`build-static refused: ${tokenGap}`);
  await store.close();
  process.exit(1);
}
const tagsByOracle = new Map(derivedRows.map((r) => [r.oracleId, shippedTags(r) as CardTags]));
const combos = await store.combos.find().toArray();
const combosByAnchor = comboIndex(combos.map((c) => ({ cards: c.cards, result: c.result, ...(c.requires?.length ? { requires: c.requires } : {}) })));

// `searchNames` keys collide across cards (packages/data/src/docs.ts, ~79 corpus-wide) — one file
// per name means a colliding name collapses to one winner, so the file count legitimately lands
// BELOW the pre-collision name count. Tracked here rather than guessed: `occurrences` counts every
// (card, name) pair written, and any name written more than once is a real collision, resolved
// below.
type CardEntry = { card: (typeof cards)[number]; tags: CardTags | null; combos: StaticCombo[]; pi?: PartnerId[]; read?: ReadState };
const entryOf = (card: (typeof cards)[number]): CardEntry => ({
  card,
  tags: tagsByOracle.get(card._id) ?? null,
  combos: combosByAnchor.get(card.name) ?? [],
});

// BUILT IN MEMORY, WRITTEN ONCE. The previous layout wrote a file per name as it went and then
// rewrote the colliding ones; a shard holds many names, so a second pass over the same file would
// have to read it back and merge. Holding the map instead makes the collision fix a `set` on a
// plain object, and the whole corpus is 100 MB of JSON in a bin that already loads every card.
let occurrences = 0;
const occurrencesByName = new Map<string, number>();
const entryByName = new Map<string, CardEntry>();
for (const card of cards) {
  const entry = entryOf(card);
  for (const name of card.searchNames) {
    occurrencesByName.set(name, (occurrencesByName.get(name) ?? 0) + 1);
    entryByName.set(name, entry);
    occurrences++;
  }
}
const collisions = [...occurrencesByName.entries()].filter(([, n]) => n > 1);

// PARITY WITH THE LIVE PATH, NOT A NICER-LOOKING WINNER. The loop above writes every card in
// `find({})` order, so a colliding name's file was left holding whichever card was processed
// LAST — an arbitrary winner that need not agree with `mongoLookup.findByName`
// (`db.ts`: `cards.findOne({ searchNames: name })`), the query every live lookup in this app
// actually runs. `findOne` on an indexed field answers in INDEX order, which `find({})`'s
// natural-order stream does not reproduce, so imitating it is guessing — re-querying it directly,
// once per colliding name (53 here, nothing), is exact by construction instead. Rewriting only
// these files after the fact — rather than resolving every name through `findOne` up front — keeps
// the common case (no collision) a single bulk read.
// A KEY'S OWNER IS DECIDED BY `resolveKeyOwners` (#1790), NOT BY `findOne` ALONE: a card's own name beats
// another card's alias, so the split "Smelt // Herd // Saw" no longer holds the key "smelt" over the real
// Smelt (it keeps "smelt herd saw"). `findOne` survives only to separate claimants the rule cannot
// (same-name duplicates, alias-only keys), restricted to those claimants, which keeps live-path parity.
const keyOwners = resolveKeyOwners(cards, normalizeName);
if (keyOwners.unresolved.size > 0) {
  const lines = [...keyOwners.unresolved].slice(0, 20).map(([k, cs]) => `  "${k}": ${cs.map((c) => `${c.name} (${c._id})`).join(" vs ")}`);
  console.error(`build-static refused: ${keyOwners.unresolved.size} shard key(s) claimed as their own name by two different cards:\n${lines.join("\n")}`);
  await store.close();
  process.exit(1);
}
const winners = new Map<string, { _id: string }>(); // colliding keys only; read back from disk below as the proof
for (const [name, claimants] of keyOwners.tied) {
  const winner = await store.cards.findOne({ searchNames: name, _id: { $in: claimants.map((c) => c._id) } });
  if (!winner) continue; // cannot happen: the claimants were just read from this collection
  entryByName.set(name, entryOf(winner));
  winners.set(name, winner);
}
// Every key the rule decided outright is set from its owner, whatever order `cards` came in.
for (const [name, owner] of keyOwners.owners) {
  if (keyOwners.tied.has(name)) continue;
  entryByName.set(name, entryOf(owner));
  if ((occurrencesByName.get(name) ?? 0) > 1) winners.set(name, owner);
}
console.log(
  `key owners: ${keyOwners.owners.size} keys, ${keyOwners.tied.size} tied (same-name duplicates / alias-only, findOne order), ` +
    `${keyOwners.shadowed.length} card(s) lose their own key to a better-named card: ${keyOwners.shadowed.map((s) => `${s.card.name} -> ${s.owner.name}`).join("; ")}`,
);

const resolveToken = await loadTokenTags(store.db);
const tokenTags = shippedTokenTags(tokens.flatMap((t) => t.printingIds), (pid) => resolveToken({ name: "", typeLine: "", printingId: pid }));
writeFileSync(join(stagingDir, "token-tags.json"), JSON.stringify(tokenTags));

// KEYED ON THE COLLECTION'S OWN `_id` — that IS the oracle id, and `AnalysisSources.tokenArt`
// takes oracle ids on both sides (`orchestrate.ts` does the ONLY node-id translation, on purpose,
// so neither caller has to). Small enough to ship whole (995 tokens): sharding it the way `cards/`
// is sharded would buy nothing and cost a second lookup for something the browser wants in one
// shot alongside `token-tags.json`.
//
// FOUND MISSING 2026-08-30, after Task 5 shipped `StaticLookup.tokenArt` against what
// `build-static.ts` actually wrote and it was an empty `Map` on every deck: this bin called
// `loadTokenTags` for the `CardTags` resolver and never touched the SAME `tokens` documents' own
// `artCrop` field, which the Mongo path's `tokenArt` reads directly
// (`{_id: {$in: oracleIds}}, {projection: {artCrop: 1}}`).
const tokenArt: Record<string, string> = {};
for (const t of tokens) if (t.artCrop) tokenArt[t._id] = t.artCrop;
writeFileSync(join(stagingDir, "token-art.json"), JSON.stringify(tokenArt));
// THE TOKEN'S RULES TEXT, the same shape and the same documents (#983): the drawer a reason's token
// name opens needs the text the claim rests on, and a token joins no corpus row to carry it.
const tokenText: Record<string, string> = {};
for (const t of tokens) if (t.oracleText) tokenText[t._id] = t.oracleText;
writeFileSync(join(stagingDir, "token-text.json"), JSON.stringify(tokenText));

// THE PARTNER ARTIFACT: one record per substantive card -- its derived events and its most specific
// partners, each with the sentence `directedReasons` wrote for it. Free, like everything else here:
// Mongo reads and pure functions, no model call.
//
// WRITTEN INTO STAGING, BEFORE THE HASH, and hashed with everything else. A partner list that
// changed without moving the version would be served from an `immutable` cache for a year, which is
// the one failure `/static/v-*` exists to make impossible.
//
// NO CARD RULES TEXT IN THESE RECORDS (spec D2, reversed 2026-09-04): name, type line and mana cost
// are metadata, and the evidence a reader checks a claim against is the engine's reason sentence,
// not the card's printed text.
// THE CARD THE ENGINE READS, OVER THE RAW DOCUMENT. Two fields are derived on read in `docToCard`
// (data/docs.ts) and exist on no document: `meldPartner` off `allParts` -- without it the meld
// channel found nothing on this branch's first real build (2026-09-05, 0 meld rows) -- and a
// double-faced card's `manaCost` off its front face, which 359 records (129 commanders) were
// shipping as null. The document's own fields the mapper drops (`legalities`, `artCrop`) survive
// underneath the spread.
// A CARD LEGAL IN NO FORMAT GETS NO PAGE (roadmap X4). The corpus keeps every card so a paste can
// RESOLVE it, but a 2021 Mystery Booster playtest Red Herring shared its name and its slug with
// the 2024 Clue Fish, and the page it took was the real card's. Banned and restricted count as
// legal somewhere; a card whose legalities are all `not_legal` is a playtest or an un-card.
// AN UPCOMING SPOILER (owner 2026-10-25) is not_legal everywhere only until release: `hasPage` keeps it.
const pageCards = cards.filter(hasPage);
console.log(`cards with a page: ${pageCards.length} of ${cards.length} (${cards.length - pageCards.length} legal in no format)`);
// A COMMANDER-BANNED CARD IS DERIVED FOR ITS PAGE ALONE (#1849): its shard row carries its tags, but the partner, similar and event
// indexes (corpus statistics every legal card's page reads) see it tagless, as before it was derived.
const bannedIds = await bannedOracleIds(store.cards as never);
const partnerDeckCards = pageCards.map((card) => ({
  card: { ...card, ...docToCard(card) },
  tags: bannedIds.has(card._id) ? null : tagsByOracle.get(card._id) ?? null,
}));
// EVERY CORE (owner 2026-09-29): `--workers N` (default: cores - 1); `--workers 1` builds in this
// thread. Same steps either way, so the same bytes -- the manifest version below is the check.
const partnerStart = performance.now();
const partners = workers <= 1
  ? buildPartnerArtifact(partnerDeckCards as never, loadHierarchy())
  : await buildPartnerArtifactInWorkers(partnerDeckCards as never, pageCards.map((c) => c._id), loadHierarchy(), { workers });
// T (#1903): the wall seconds of today's partner step, the figure the matrix step's B is held against.
const T = (performance.now() - partnerStart) / 1000;
console.log(`partner step: T = ${T.toFixed(1)} s`);
// CARDS THAT DO THE SAME OR A SIMILAR JOB (#1341): one list per page card, and a second inside the
// colour identity for a commander. CANDIDATES ARE PAGE CARDS THAT CAN BE IN A COMMANDER DECK, because
// the UI links each one: the index is built over exactly `partners.index`, so a candidate's id IS its
// name-index position and the shard row needs no slug. Computed here, after the partner build, on the
// main thread (workers return only after the index is final).
// PER TIER, so Blood Artist-style `output` rows show beside a full `close` tier. `outcome` (#1876): damage <-> life loss, the drain counterpart.
const PER_TIER = { same: 12, close: 12, output: 8, outcome: 8 };
const similarStart = Date.now();
const themeStats = loadThemeStats();
const deckByName = new Map<string, (typeof partnerDeckCards)[number]>();
for (const d of partnerDeckCards) if (!deckByName.has(d.card.name)) deckByName.set(d.card.name, d);
const similar = similarIndex(partners.index.flatMap((e, id) => {
  const d = deckByName.get(e.name);
  return d && commanderPlayable(d as never) ? [{ id, name: e.name, tags: d.tags, manaCost: (d.card as { manaCost?: string }).manaCost ?? null }] : [];
}));
const chipTable = new ChipTable();
let similarRows = 0;
// THE MATRIX'S SCOPE IS NEEDED HERE (#1917): a commander's reach is read against every commander once, as the matrix row reads it.
const matrixScoped = matrixScope(partnerDeckCards as never);
let keyedCommanders = 0;
const keyedLists: number[] = [];
// JOB CHIPS (#1882) ARE A POST-PASS over the rows `similar.ts` produced: it reads tags only, `sameJob` needs the whole DeckCard, which `deckByName` holds. Rows keep their order and tier.
const deckOfName = (n: string): DeckCard | undefined => deckByName.get(n) as unknown as DeckCard | undefined;
partners.index.forEach((e, id) => {
  const rec = partners.shards.get(partnerShardOf(e.slug))?.[e.slug];
  if (!rec) return;
  const seedDeck = deckOfName(e.name);
  // THEFT (#1884): a page-level fact read off the derived tags, in no build category and in nothing the deck report reads; the record carries the compact words.
  const theft = seedDeck ? interactionKinds(seedDeck).find((k) => k.kind === "theft") : undefined;
  if (theft) rec.theft = theftWire(theft);
  // FOG (#1886): the same, a second kind beside theft (a card can be both).
  const fog = seedDeck ? interactionKinds(seedDeck).find((k) => k.kind === "fog") : undefined;
  if (fog) rec.fog = fogWire(fog);
  // BOUNCE (#1888): a third kind; a card is only one of them when its removal is only the return to hand, so it never shares a record with the removal kinds the deck report reads.
  const bounce = seedDeck ? interactionKinds(seedDeck).find((k) => k.kind === "bounce") : undefined;
  if (bounce) rec.bounce = bounceWire(bounce);
  // PHASING (#1891): a fourth kind, page-only; phasing out is not removal, and a card whose removal is also something else is not phasing, so it never shares a record with the removal kinds the deck report reads.
  const phasing = seedDeck ? interactionKinds(seedDeck).find((k) => k.kind === "phasing") : undefined;
  if (phasing) rec.phasing = phasingWire(phasing);
  // THE ORDER INSIDE A KIND (#1891) needs the mana value; carried once on the record, not once per kind.
  if (seedDeck && (rec.theft || rec.fog || rec.bounce || rec.phasing)) rec.mv = (seedDeck.card as { manaValue?: number }).manaValue ?? 0;
  const own = withJobChips(similar.similarTo(id, { perTier: PER_TIER }), seedDeck, deckOfName);
  if (own.length > 0) { rec.sim = encodeSimilar(own, chipTable); similarRows += own.length; }
  if (e.commander) {
    // THE COMMANDER'S OWN THEMES, RARITY-RANKED (#1896): the corpus statistics are read here, so the client never loads them. A card with no derived tags has none.
    if (seedDeck?.tags) Object.assign(rec, commanderThemeFields(seedDeck.tags, themeStats));
    // THE COMMANDER'S PLAN (#1908): the theme tags the on-plan attribute weighs 1 each (`on-plan.ts`), the ones the deck report builds its axis anchor from.
    rec.planTags = commanderPlanTags(seedDeck?.tags);
    // ONE LIST PER IDENTITY THE COMMANDER CAN REACH (#1917): the own identity's is `commanderSim`; each wider identity (a licensed partner's, a chosen colour: `reachIdentitiesOf`, the matrix's own reach)
    // is `commanderSimBy[identityKeyOf]`, and a list equal to the own one is not stored.
    const listAt = (identity: readonly string[]) => withJobChips(similar.similarTo(id, { perTier: PER_TIER, identityWithin: identity }), seedDeck, deckOfName);
    const within = listAt(e.identity);
    if (within.length > 0) { rec.commanderSim = encodeSimilar(within, chipTable); similarRows += within.length; }
    if (seedDeck) {
      const by = commanderSimilarBy(e.identity, reachIdentitiesOf(seedDeck, matrixScoped.commanders), listAt, (hits) => encodeSimilar(hits, chipTable));
      if (by) { rec.commanderSimBy = by; keyedCommanders++; keyedLists.push(Object.keys(by).length); for (const l of Object.values(by)) similarRows += l.length; }
    }
  }
});
{
  const dist: Record<number, number> = {};
  for (const n of keyedLists) dist[n] = (dist[n] ?? 0) + 1;
  console.log(`commander similar lists (#1917): ${keyedCommanders} commanders gain keyed lists (${keyedLists.reduce((a, b) => a + b, 0)} lists); lists per commander: ${JSON.stringify(dist)}`);
}
console.log(`similar: ${similarRows} rows, ${chipTable.chips.length} distinct chips, ${((Date.now() - similarStart) / 1000).toFixed(1)} s`);
// A COMMANDER-BANNED CARD'S PAGE (#1864): a record of its own in its shard, written after every shared table above is final and read by none of them.
// It is in no name index, event list, frequency, partner or similar list, and not in the sitemap (which is built from the name index): reached by its URL.
const bannedDecks = pageCards.filter((c) => bannedIds.has(c._id)).map((card) => ({ card: { ...card, ...docToCard(card) }, tags: tagsByOracle.get(card._id) ?? null }));
const bannedPages = addBannedPages(partners, bannedDecks as never);
console.log(`banned pages: ${bannedPages.length} of ${bannedDecks.length} commander-banned page cards (page-only records, in no shared index)`);
// THE SEARCH BOX FINDS THEM BY NAME (#1849): a file of its own, `[name, slug]` and nothing else, hashed into the version below. Not a row in the name index.
writeFileSync(join(stagingDir, "banned-names.json"), JSON.stringify(bannedNamesOf(bannedPages)));
// HOW WELL THE CARD IS READ (#1862): every page record carries `read`, from the grammar census's own per-card function (`readOfCard`), so the page and
// the census cannot disagree. One extra Mongo read: the bought answers (`cardClauses`, tokens left out), by oracle id; the derived rows are already loaded.
{
  const answers = new Map((await store.db.collection("cardClauses").find({ isToken: { $ne: true } } as never, { projection: { oracleId: 1, segmentHash: 1, canonical: 1 } })
    .toArray() as unknown as { oracleId: string; segmentHash: string; canonical: never[] }[]).map((d) => [d.oracleId, d] as const));
  const rows = new Map((derivedRows as unknown as { oracleId: string; isToken?: boolean; clauseSource?: "grammar" | "model"; segmentHash?: string }[])
    .filter((r) => r.isToken !== true).map((r) => [r.oracleId, r] as const));
  // The card a name-index row stands for is the one `deckByName` (the similar pass above) takes; its RAW document, not `docToCard`'s, is what derive-corpus read.
  const rawById = new Map(cards.map((c) => [c._id, c] as const));
  const rawByName = new Map<string, (typeof cards)[number]>();
  for (const c of cards) if (!rawByName.has(c.name)) rawByName.set(c.name, c);
  const t0 = Date.now();
  let n = 0;
  try {
    n = attachPageReads(partners.shards, [...partners.index, ...bannedPages], partnerShardOf, (name) => { const id = deckByName.get(name)?.card._id; return (id === undefined ? undefined : rawById.get(id)) as never; }, { answers, rows, byName: (name) => rawByName.get(name) });
  } catch (e) {
    if (!(e instanceof StaleReadRowsError)) throw e;
    console.error(`build-static refused: ${e.message}`);
    await store.close();
    process.exit(1);
  }
  console.log(`read state: ${n} page records, ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  // EVERY CARD ENTRY CARRIES THE SAME STATE (#1923): `read` beside `card`/`tags`/`combos`, from the same `readFor` as the page record, so the new report's per-card
  // state and the card page's cannot disagree. Additive: `StaticLookup` ignores a field it does not read. A token is not in `cards`, so has no entry and no field.
  try {
    const c = attachCardReads(new Set(entryByName.values()), (id) => rawById.get(id) as never, { answers, rows, byName: (name) => rawByName.get(name) });
    console.log(`card read states: ${c["grammar-read"] + c["model-read"] + c.unread} records (${c["grammar-read"]} grammar-read, ${c["model-read"]} model-read, ${c.unread} unread)`);
  } catch (e) {
    if (!(e instanceof StaleReadRowsError)) throw e;
    console.error(`build-static refused: ${e.message}`);
    await store.close();
    process.exit(1);
  }
  // ONE INDEXING RULE (#1870): `thin` / `thinCommander` are re-decided now that read state and similar rows are on the records, by the
  // functions the edge asks of the same record, so the sitemap, IndexNow and the browse letters cannot list a page the edge marks `noindex`.
  const moved = settleThin(partners.index, (slug) => partners.shards.get(partnerShardOf(slug)));
  console.log(`indexability: ${moved.newlyThin} more page cards noindex, ${moved.newlyIndexable} fewer (read state and similar rows applied)`);
}
// THE COMMANDER x CARD MATRIX (#1903): `matrixRow` (@edh-seer/matcher/matrix-oracle) for every commander in the partner build against every commander-playable
// card in it, brute force: no candidate set and no index decides who is asked. Stored as `mx` (the commander's row) and `mxc` (the transpose) on the page records, as
// codes into `pairTags` (matrix tags appended AFTER every tag `pi` interned) and positions in the name index. B is this step's wall time, workers loading included.
const matrixStart = performance.now();
const positionOfName = new Map(partners.index.map((e, i) => [e.name, i] as const));
{
  const inIndex = new Set(partners.index.flatMap((e) => (e.commander ? [e.name] : [])));
  const want = matrixScoped.commanders.map((d) => d.card.name);
  if (inIndex.size !== want.length || want.some((n) => !inIndex.has(n))) throw new Error(`matrix: the name index holds ${inIndex.size} commanders, the matrix rows ${want.length}`);
}
const matrixRows = workers <= 1
  ? rowsInThread(matrixScoped.commanders, matrixScoped.columns, loadHierarchy(), (n) => { const p = positionOfName.get(n); if (p === undefined) throw new Error(`matrix: "${n}" is not in the name index`); return p; })
  : await matrixRowsInWorkers(matrixScoped.commanders.length, pageCards.map((c) => c._id), [...positionOfName], { workers });
if (matrixRows.length !== matrixScoped.commanders.length) throw new Error(`matrix: ${matrixRows.length} rows for ${matrixScoped.commanders.length} commanders`);
const matrix = assembleMatrix(matrixRows, partners.pairTagNames);
const attached = attachMatrix(matrix, partners.index, (e) => partners.shards.get(partnerShardOf(e.slug))?.[e.slug]);
// TWO FACTS ON EVERY PARTNER ROW (#1935), written now that every record has its `read` (attachPageReads), `planTags` (the similar pass) and `mx` (just above): `read` from the PARTNER's own record,
// `onPlan` on commander lists from the commander's `mx` cell with the row's card against its `planTags`. Both additive; absent = grammar-read / not on plan.
{
  const recordOf = (slug: string) => partners.shards.get(partnerShardOf(slug))?.[slug];
  const all = [...partners.shards.values()].flatMap((sh) => Object.values(sh));
  const reads = attachPartnerReads(all, recordOf);
  let onPlanRows = 0, commanderRows = 0;
  for (const rec of all) {
    if (!rec.commander || !rec.mx || !rec.planTags) continue;
    const byCard = new Map(decodeMx(rec.mx, matrix.tags, (pos) => partners.index[pos]!.name).map(([card, f, r]) => [card, [...f, ...r]] as const));
    onPlanRows += attachOnPlan(rec, (name) => byCard.get(name));
    commanderRows += (rec.commanderPartners?.length ?? 0) + Object.values(rec.commanderPartnersBy ?? {}).reduce((a, v) => a + v.partners.length, 0);
  }
  console.log(`partner row facts (#1935): read on ${reads} rows; onPlan on ${onPlanRows} of ${commanderRows} commander-list rows`);
}
// THE COMMANDER PAGE'S ROLE GROUPS (#1913): per commander, `commanderRoles` over its own `mx` at its own identity, with the cards' roles from the name index (`r`), the interaction kinds from the
// records the similar pass wrote them on, and the commander's `planTags`. A pair or a chosen colour is computed by the browser from the same function and `interaction-kinds.json`.
const kindsByPos = kindsOfRecords(partners.index.map((e) => partners.shards.get(partnerShardOf(e.slug))?.[e.slug]));
const kindsFileText = JSON.stringify(kindsFile(kindsByPos));
let rgRecords = 0;
const groupCoverage: Record<string, number> = {};
const rgDropped: Record<string, number> = {};
partners.index.forEach((e, pos) => {
  const rec = e.commander ? partners.shards.get(partnerShardOf(e.slug))?.[e.slug] : undefined;
  if (!rec) return;
  // A COMMANDER WITH NO MATRIX ROW, NO PLAN LIST OR NO READ ABILITIES GETS NO `rg` (an unread commander's groups would be a block of empty claims): counted, and the page shows no block.
  if (!hasRoleGroups(rec)) {
    const why = rec.mx === undefined ? "no matrix row" : (rec.abilities?.length ?? 0) === 0 ? "unread" : "no plan list";
    rgDropped[why] = (rgDropped[why] ?? 0) + 1;
    return;
  }
  const plan = commanderPlan([rec.planTags!]);
  rec.rg = commanderRoles([{ pos, mx: rec.mx }], e.identity, { index: partners.index, kinds: kindsByPos, tags: matrix.tags, tagCells: matrix.tagCells },
    (codes) => tagSummary(codes.map((c) => matrix.tags[c]!), plan).onPlan, planWords([rec.planTags!], (t) => tagName(t as never)));
  rgRecords++;
  for (const g of rec.rg.g) if (g.n > 0) groupCoverage[g.id] = (groupCoverage[g.id] ?? 0) + 1;
  if (rec.rg.s.n > 0) groupCoverage.strategy = (groupCoverage.strategy ?? 0) + 1;
});
console.log(`role groups (#1913): rg on ${rgRecords} commander records; commanders with at least one edged row per group: ${JSON.stringify(groupCoverage)}; cards with a kind: ${kindsByPos.size}; commanders dropped (no rg): ${JSON.stringify(rgDropped)}`);
// BLOCKS 2 AND 3 (#1910), MEASURED ON THIS BUILD: block 2's coverage (cards with at least one commander row) and the distribution of N, read the way the edge and the browser read it.
const commanderTable = tableOf(partners.index, matrix.tagCells);
{
  const bucket = (n: number): string => (n === 0 ? "0" : n <= 5 ? "1-5" : n <= 20 ? "6-20" : n <= 100 ? "21-100" : n <= 500 ? "101-500" : n <= 1500 ? "501-1500" : ">1500");
  const dist: Record<string, number> = {};
  const ns: number[] = [];
  let withRows = 0;
  for (const e of partners.index) {
    const rec = partners.shards.get(partnerShardOf(e.slug))?.[e.slug];
    if (!rec) continue;
    const n = commandersOf(rec.mxc, e, commanderTable).n;
    ns.push(n);
    if (n > 0) withRows++;
    dist[bucket(n)] = (dist[bucket(n)] ?? 0) + 1;
  }
  ns.sort((a, b) => a - b);
  console.log(`block 2: ${withRows} of ${ns.length} page cards have at least one commander row; N: median ${ns[Math.floor(ns.length / 2)]}, p90 ${ns[Math.floor(ns.length * 0.9)]}, max ${ns[ns.length - 1]}; distribution ${JSON.stringify(dist)}`);
  let rows = 0, withEdges = 0, withMore = 0;
  for (const sh of partners.shards.values()) for (const r of Object.values(sh)) {
    for (const p of r.partners) { rows++; if (p.edges !== undefined) withEdges++; }
    if (r.more !== undefined) withMore++;
  }
  console.log(`block 3: ${withEdges} of ${rows} partner rows carry an edge count; ${withMore} records carry "N more verified"`);
}
const B = (performance.now() - matrixStart) / 1000;
console.log(`matrix: ${matrixScoped.commanders.length} commanders, ${matrixScoped.columns.length} columns, ${matrix.cells} non-empty cells (${matrix.ownCells} own identity), mx on ${attached.mx} records, mxc on ${attached.mxc}, `
  + `${matrix.tags.length - partners.pairTagNames.length} tags appended to ${partners.pairTagNames.length}, B = ${B.toFixed(1)} s`);
console.log(`build time: T = ${T.toFixed(1)} s, B = ${B.toFixed(1)} s, (T + B) / T = ${buildRatio(T, B).toFixed(2)} (ceiling 2.5, enforced only with --enforce-build-time)`);
// THE REPORT'S CANDIDATE POOL RIDES IN THE CARD SHARDS (spec 2026-09-24 deck suggestions, §1): the
// report already prefetches these, so `pi` costs it no request, where reading `partners/` would
// have cost about 9 MB a report. One entry object serves every alias of a card, so setting it once
// covers all of its names. The shard write below therefore happens AFTER the partner build.
for (const entry of new Set(entryByName.values())) {
  const pi = partners.partnerIds.get(entry.card.name);
  if (pi && pi.length > 0) entry.pi = pi;
}
// ONE FILE PER SHARD, and every shard is written even when it is empty: a missing file is a 404,
// and a 404 means "no such card" to `StaticLookup`. That is the right answer for a name nobody
// has, but a shard file that does not exist because no corpus card hashed into it would make the
// host's 404 mean two different things. `{}` says "this shard is real and holds nothing".
const shards = new Map<string, Record<string, CardEntry>>();
for (let i = 0; i < SHARD_COUNT; i++) shards.set(i.toString(16).padStart(4, "0"), {});
for (const [name, entry] of entryByName) shards.get(shardOf(name))![name] = entry;
for (const [shard, body] of shards) {
  writeFileSync(join(cardsDir, `${shard}.json`), JSON.stringify(body));
}

// PROOF, NOT ASSERTION: read every rewritten file back and confirm its card matches the live
// lookup's answer, rather than trusting the write above did what it says.
let parityOk = 0;
const parityMismatches: string[] = [];
for (const [name, winner] of winners) {
  const onDisk = JSON.parse(
    readFileSync(join(cardsDir, `${shardOf(name)}.json`), "utf8"),
  ) as Record<string, { card: { _id: string } }>;
  if (onDisk[name]?.card._id === winner._id) parityOk++;
  else parityMismatches.push(name);
}
const partnersDir = join(stagingDir, "partners");
mkdirSync(partnersDir, { recursive: true });
// THE MATRIX'S BYTE CEILING (#1903) is measured on the shards as they are written: gzip level 6 with and without `mx` and `mxc`.
const shardBytes = measureShards(partners.shards, (name, text) => writeFileSync(join(partnersDir, `${name}.json`), text));
// THE COUNTS EVERY EVENT PICKER PRINTS (roadmap AJ3): how many cards can cause each event, how
// many ask for it, and the corpus count split into the 32 colour identities so a row's figure
// narrows with the colour chips instead of repeating AJ5's defect one surface along.
// AND ONE ROW PER EVENT, NARROWED ONLY WHEN ASKED (owner, 2026-09-29): every pattern -- `dies|*|*|*`,
// `dies|creature|*|*`, `sacrifice|*|*|t` -- is written into the event index beside the keys it
// unions, with its counts here, so the search lists an event once and narrows it to a target.
const patterns = eventPatterns(partners.events);
const patternFreq = patternFrequency(patterns, (i) => partners.index[i]?.identity ?? []);
for (const [key, members] of patterns) partners.events.set(key, members);
console.log(`event patterns: ${patterns.size}`);
writeFileSync(join(stagingDir, "event-frequency.json"), JSON.stringify({
  supply: { ...partners.freq, ...patternFreq.supply },
  consume: { ...partners.consumers, ...patternFreq.consume },
  byIdentity: { ...partners.freqByIdentity, ...patternFreq.byIdentity },
}));
// AN OBJECT, NOT THE BARE ARRAY, SINCE 2026-09-21: the rows now carry `t`/`s` codes and the tables
// they point into have to ship with them. `loadNameIndex` reads either shape, so an artifact built
// before today still loads -- a reader given the new object where it expected an array would
// otherwise report a corpus of zero cards rather than a changed format.
const nameIndex = {
  types: partners.typeNames, subtypes: partners.subtypeNames, keywords: partners.keywordNames,
  pairTags: matrix.tags,
  // PER TAG CODE, the OWN-identity matrix cells carrying it (#1903); the union rows (#1906) do not move it. The specificity tie-break of a later issue reads it.
  pairTagCells: matrix.tagCells,
  similarChips: chipTable.chips,
  cards: partners.index,
};
const nameIndexText = JSON.stringify(nameIndex);
writeFileSync(join(stagingDir, "name-index.json"), nameIndexText);
// BLOCK 2's TABLE (#1910): every commander's position, name, slug and colours, and `pairTagCells`. The edge reads it beside a card's shard and derives "Commanders it has an edge
// with" from the shard's own `mxc` before it strips it, so no shard carries block-2 bytes. The same rows the name index holds; written once, 3,791 commanders.
const commanderTableText = JSON.stringify(commanderTable);
writeFileSync(join(stagingDir, "commanders.json"), commanderTableText);
// THE INTERACTION KINDS BY POSITION (#1913): sparse, read by the browser for a pair's role groups. Derived from the page records, which are hashed, so it is not hashed on its own.
writeFileSync(join(stagingDir, "interaction-kinds.json"), kindsFileText);
// THE SUGGESTIONS' FACTS (#1921): read state, commander legality, the Game Changer flag and the same-job keys by name-index position, the inputs `suggestions.ts` needs that the index lacks. One
// function (`suggestFactsOf`) builds it for this file and for the falsifier's world, so the two cannot drift. Only the precon build (and later the report) fetches it. Read state is the records',
// attached above; it is hashed into the version below.
const suggestFactsText = JSON.stringify(suggestFactsOf(partners.index, deckOfName, (pos) => partners.shards.get(partnerShardOf(partners.index[pos]!.slug))?.[partners.index[pos]!.slug]?.read?.state !== "unread", kindsByPos));
writeFileSync(join(stagingDir, "suggest-facts.json"), suggestFactsText);
console.log(`suggest-facts.json (#1921): ${Buffer.byteLength(suggestFactsText).toLocaleString("en-US")} B raw, ${gzip6(suggestFactsText).toLocaleString("en-US")} B gzip-6`);
{
  // THE CEILINGS (#1903). The name index's share: its own gzip with and without the new table and the appended tags.
  const { pairTagCells: _cells, ...rest } = nameIndex;
  const nameIndexBefore = gzip6(JSON.stringify({ ...rest, pairTags: partners.pairTagNames }));
  const nameIndexOnly = gzip6(JSON.stringify({ ...rest, pairTags: matrix.tags }));
  const cellsGz = gzip6(nameIndexText) - nameIndexOnly;
  const tagsGz = nameIndexOnly - nameIndexBefore;
  const mxGz = shardBytes.withMx.gzip - shardBytes.without.gzip;
  const mxcGz = shardBytes.withMxc.gzip - shardBytes.without.gzip;
  const planGz = shardBytes.withPlanTags.gzip - shardBytes.without.gzip;
  const blocksGz = shardBytes.withBlocks.gzip - shardBytes.without.gzip;
  const tableGz = gzip6(commanderTableText);
  const rolesGz = shardBytes.withRoles.gzip - shardBytes.without.gzip;
  const kindsGz = gzip6(kindsFileText);
  const added = shardBytes.all.gzip - shardBytes.without.gzip + (gzip6(nameIndexText) - nameIndexBefore) + tableGz + kindsGz;
  const parse = parseMedianMs(shardBytes.largest.text);
  const pad = (n: number): string => n.toLocaleString("en-US");
  console.log(`matrix bytes, partner shards, gzip-6: ${pad(shardBytes.without.gzip)} without -> ${pad(shardBytes.all.gzip)} with (mx alone +${pad(mxGz)}, mxc alone +${pad(mxcGz)}); raw ${pad(shardBytes.without.raw)} -> ${pad(shardBytes.all.raw)}`
    + ` (mx alone +${pad(shardBytes.withMx.raw - shardBytes.without.raw)}, mxc alone +${pad(shardBytes.withMxc.raw - shardBytes.without.raw)})`);
  console.log(`planTags bytes, partner shards: gzip-6 +${pad(planGz)}, raw +${pad(shardBytes.withPlanTags.raw - shardBytes.without.raw)} (inside the ADDED figure below)`);
  console.log(`blocks 2 and 3 bytes (#1910), gzip-6: rows' edges + more in the partner shards +${pad(blocksGz)}, raw +${pad(shardBytes.withBlocks.raw - shardBytes.without.raw)}; commanders.json +${pad(tableGz)}, raw ${pad(Buffer.byteLength(commanderTableText))} (both inside the ADDED figure below)`);
  console.log(`role groups bytes (#1913), gzip-6: rg in the partner shards +${pad(rolesGz)}, raw +${pad(shardBytes.withRoles.raw - shardBytes.without.raw)}; interaction-kinds.json +${pad(kindsGz)}, raw ${pad(Buffer.byteLength(kindsFileText))} (both inside the ADDED figure below)`);
  console.log(`row facts bytes (#1935), gzip-6: read + onPlan on partner rows +${pad(shardBytes.withRowFacts.gzip - shardBytes.without.gzip)}, raw +${pad(shardBytes.withRowFacts.raw - shardBytes.without.raw)} (inside the ADDED figure below)`);
  console.log(`matrix bytes, name-index.json, gzip-6: appended pairTags +${pad(tagsGz)}, pairTagCells +${pad(cellsGz)}; raw pairTagCells +${pad(Buffer.byteLength(JSON.stringify(matrix.tagCells)))}`);
  console.log(`matrix bytes ADDED, gzip-6: ${pad(added)} of ${pad(MAX_ADDED_GZIP_BYTES)} allowed`);
  console.log(`largest partner shard: ${shardBytes.largest.name} ${pad(shardBytes.largest.bytes)} B raw, JSON.parse median of 30 = ${parse.toFixed(2)} ms (3 x = ${(3 * parse).toFixed(1)} ms, ceiling 50 ms)`);
  console.log(`non-empty matrix cells: ${matrix.cells} (own identity ${matrix.ownCells}, added by the union rows ${matrix.cells - matrix.ownCells})`);
  const failures = [checkAddedBytes(added), checkParse(parse), checkBuildTime(T, B, process.argv.includes("--enforce-build-time"))].filter((m): m is string => m !== undefined);
  if (failures.length > 0) {
    for (const m of failures) console.error(`build-static refused: ${m}`);
    await store.close();
    process.exit(1);
  }
}
// EVERY LAND A COMMANDER DECK CAN PLAY (#767), by name and colour identity. The name index holds only
// substantive cards, and a plain dual -- Godless Shrine, an untapped check land -- has no emit and no
// trigger, so it is not there; the precon upgrade package reads this to find a better land. Front
// faces only: a spell that transforms into a land is not played as one.
// DELIBERATELY NOT `isLand` (#1167): that counts a modal DFC's land back, and this pool is the
// swap-in lands for the upgrade package -- adding the modal DFCs' land backs to it is a separate
// decision (and a static rebuild), not part of making the deck's own count agree.
const lands = [...new Map(cards
  .filter(isLandPoolMember)
  .map((c) => [c.name, { name: c.name, identity: c.colorIdentity ?? [] }] as const)).values()]
  .sort((a, b) => a.name.localeCompare(b.name));
writeFileSync(join(stagingDir, "lands.json"), JSON.stringify(lands));
console.log(`lands: ${lands.length}`);
// THE EVENT INDEX (roadmap AJ3): who causes each event and who asks for it, as positions in the
// name index the page has already fetched. Sharded like the card and partner artifacts, so a
// reader pays for the events they picked and not for the 1,187 they did not.
const eventsDir = join(stagingDir, "events");
mkdirSync(eventsDir, { recursive: true });
for (const [name, shard] of eventShards(partners.events)) {
  writeFileSync(join(eventsDir, `${name}.json`), JSON.stringify(shard));
}
const memberships = [...partners.events.values()].reduce((n, m) => n + m.p.length + m.c.length, 0);
console.log(`events: ${partners.events.size} keys, ${memberships} memberships, ${eventShards(partners.events).size} shards`);

// THE BROWSE SLICES: one file per letter, so `/browse/cards/<letter>` costs one small fetch at the
// edge instead of parsing the 1.6 MB name index on every request. `#` holds the names that do not
// start with a letter, so walking the alphabet reaches every card rather than almost every card.
const browseDir = join(stagingDir, "browse");
mkdirSync(browseDir, { recursive: true });
// A CARD THAT CAN NEVER BE IN A DECK IS NOT LISTED (#1870): the browse letters, the sitemap and IndexNow cover the cards a deck can hold, the way the rule that sets `thin` does.
const slices = browseSlices(partners.index, (slug) => partners.shards.get(partnerShardOf(slug)));
for (const [letter, rows] of slices) {
  writeFileSync(join(browseDir, `${letter === "#" ? "0" : letter.toLowerCase()}.json`), JSON.stringify(rows));
}
console.log(`browse slices: ${slices.size} letters, largest `
  + `${[...slices].sort((a, b) => b[1].length - a[1].length)[0]![0]} with `
  + `${Math.max(...[...slices.values()].map((r) => r.length))} cards`);

await store.close();

// THE VERSION IS THE CONTENT, so a rebuild that changes nothing produces the same directory and a
// reader's cache stays warm, while any change to any card moves every URL. Names go into the hash
// alongside bytes: two files swapping contents is a different corpus and must not hash the same.
const hash = createHash("sha256");
for (const f of readdirSync(cardsDir).sort()) {
  hash.update(f);
  hash.update(readFileSync(join(cardsDir, f)));
}
for (const f of ["token-tags.json", "token-art.json", "token-text.json", "event-frequency.json", "name-index.json", "lands.json", "banned-names.json", "suggest-facts.json"]) {
  hash.update(f);
  hash.update(readFileSync(join(stagingDir, f)));
}
// The browse slices are derived from the index that is already hashed, but they are SHIPPED files
// and a rebuild that changed how they are cut must move the version -- otherwise a reader keeps a
// year-immutable copy of the old shape.
for (const f of readdirSync(browseDir).sort()) {
  hash.update(f);
  hash.update(readFileSync(join(browseDir, f)));
}
// The partner shards hash the same way the card shards do: name then bytes, sorted, so two files
// swapping contents is a different corpus and cannot hash the same.
for (const f of readdirSync(partnersDir).sort()) {
  hash.update(f);
  hash.update(readFileSync(join(partnersDir, f)));
}
// The event shards are SHIPPED files and they are not derivable from anything already hashed --
// a change to what an event lists must move the version, or a reader keeps the old lists under an
// `immutable, max-age=31536000` URL and the search answers last week's corpus.
for (const f of readdirSync(eventsDir).sort()) {
  hash.update(f);
  hash.update(readFileSync(join(eventsDir, f)));
}
const version = `v-${hash.digest("hex").slice(0, 12)}`;

// EXACTLY ONE VERSION SURVIVES IN THE OUTPUT. Leaving the old directory beside the new one would
// double the file count against a 20,000-file deploy cap for artifacts nothing points at any more.
for (const entry of readdirSync(outDir)) {
  if (entry !== ".staging") rmSync(join(outDir, entry), { recursive: true, force: true });
}
const versionDir = join(outDir, version);
renameSync(stagingDir, versionDir);
// The one file that is not content-addressed, and so the only one a cache must revalidate.
writeFileSync(join(outDir, "manifest.json"), JSON.stringify({ version, deriveVersion: DERIVE_VERSION }));

const versionedCards = join(versionDir, "cards");
// EVERY SHIPPED BYTE, not a hand-picked subset: the old three-line sum skipped name-index.json --
// the single largest file a visitor downloads -- plus the event and partner shards and the browse
// slices, so the printed size understated the deploy and never moved when a new artifact was added.
const bytesUnder = (dir: string): number => readdirSync(dir, { withFileTypes: true })
  .reduce((n, e) => n + (e.isDirectory() ? bytesUnder(join(dir, e.name)) : statSync(join(dir, e.name)).size), 0);
const totalBytes = bytesUnder(versionDir) + statSync(join(outDir, "manifest.json")).size;

const actualFiles = readdirSync(versionedCards).length;
console.log(`version: ${version}`);
console.log(`cards: ${cards.length}`);
console.log(`searchNames occurrences (pre-collision): ${occurrences}`);
console.log(`names: ${entryByName.size}`);
console.log(`files on disk: ${actualFiles} (shards, fixed at ${SHARD_COUNT})`);
const perShard = [...shards.values()].map((o) => Object.keys(o).length);
console.log(
  `names per shard: min ${Math.min(...perShard)} · mean ` +
    `${(entryByName.size / SHARD_COUNT).toFixed(1)} · max ${Math.max(...perShard)}`,
);
console.log(
  `colliding names: ${collisions.length} (shortfall ${occurrences - entryByName.size})` +
    (collisions.length ? ` -> ${collisions.map(([n, c]) => `${n} x${c}`).join(", ")}` : ""),
);
console.log(
  `collision parity with findOne: ${parityOk}/${winners.size}` +
    (parityMismatches.length ? `; MISMATCHES: ${parityMismatches.join(", ")}` : ""),
);
console.log(`token-tags entries: ${Object.keys(tokenTags).length}`);
console.log(`token-art entries: ${Object.keys(tokenArt).length} (of ${tokens.length} tokens)`);
console.log(`bytes on disk: ${totalBytes} (${(totalBytes / 1024 / 1024).toFixed(1)} MB)`);
