/** FREE (Mongo read-only). THE NEW REPORT'S "SIMILAR IN THIS DECK" OVER THE FROZEN-SNAPSHOT DECKS (#1941): what it costs, and whether it agrees with the card drawer.
 *
 *  Every calibration decklist (71) goes through `analyzeDecklist()` as the browser runs it. `inDeckRedundancy` then runs over the deck with a lookup whose cards are all in
 *  memory (the browser's `StaticLookup` after the analysis: map reads, no round trip), and is TIMED on a second run, after a first run has filled that memory.
 *  Then for every deck card, `redundancyFor` (the drawer's search) runs with the same lookup and its `inDeck` hits are compared with the section's row: names, tiers, scores,
 *  chips, deck chips, shared partners, order. `id` and `slug` come from the name index and are not compared.
 *
 *  WHAT THIS PROVES, AND WHAT IT DOES NOT. Both sides run the SAME helpers (partners, amplifiers, in-deck candidates), so agreement here does not test those helpers. It checks the
 *  section's own wiring (the seed read through `deckOfName`, `withJobChips`, the exclusion of an unreadable card, `id` and `slug` being the only fields that differ) over real decks,
 *  and the timing. The drawer side is a stub lookup with an empty name index and no events (a Mongo run cannot read the event shards), so it has no off-deck pool. In-deck equality
 *  with an off-deck pool present is the unit test's (`redundancy-static-deck.test.ts`: Witty Roastmaster is off the deck, in the damage bucket, and the drawer lists it).
 *
 *  Prints each disagreement, then one line. Exit 1 on any disagreement or no deck. Nothing is written.
 *
 *  Usage: npx tsx packages/instruments/src/similar-in-deck-check.ts [--limit N]   (the first N decks only, a smoke run; default all) */
import { parseArgs } from "node:util";
import { calibrationDecks } from "./frozen-snapshot-decks.js";

const { values } = parseArgs({ options: { limit: { type: "string" } }, strict: true });
const limit = values.limit === undefined ? Infinity : Number(values.limit);
if (!(limit > 0)) { console.error("--limit must be a positive number"); process.exit(1); }

const { connect, loadConfig, mongoLookup } = await import("@edh-seer/data");
const { createTagsLookup } = await import("@edh-seer/tagger");
const { loadTokenTags } = await import("@edh-seer/matcher");
const { analyzeDecklist } = await import("@edh-seer/matcher/orchestrate");
const { inDeckRedundancy, redundancyFor } = await import("@edh-seer/matcher/redundancy-static");
type Row = Record<string, unknown>;
const bare = ({ id: _id, slug: _slug, ...r }: Row): string => JSON.stringify(r);

const decks = calibrationDecks().slice(0, Number.isFinite(limit) ? limit : undefined);
const store = await connect(loadConfig());
const disagreements: string[] = [];
const millis: number[] = [], listedCards: number[] = [];
let cards = 0, rows = 0, hits = 0;
try {
  const lookup = mongoLookup(store), tagsLookup = createTagsLookup(store.db), tokenTags = await loadTokenTags(store.db);
  const sources = async () => ({ lookup, tagsLookup, tokenTags, tokenArt: async () => new Map<string, string>() });
  for (const [i, deck] of decks.entries()) {
    const analysis = await analyzeDecklist(deck.decklist, deck.commanders, sources);
    const { report, commanderColorIdentity } = analysis;
    // The lookup as the browser holds it after the analysis: every read a map hit. Filled by the first run, which is not timed.
    const docs = new Map<string, Awaited<ReturnType<typeof lookup.findByName>>>(), tags = new Map<string, Awaited<ReturnType<typeof tagsLookup.findOne>>>();
    const memory = {
      findByName: async (n: string) => { if (!docs.has(n)) docs.set(n, await lookup.findByName(n)); return docs.get(n)!; },
      findOne: async (id: string) => { if (!tags.has(id)) tags.set(id, await tagsLookup.findOne(id)); return tags.get(id)!; },
    };
    await inDeckRedundancy({ report, commanderColorIdentity, lookup: memory as never });
    const t0 = performance.now();
    const { hits: section } = await inDeckRedundancy({ report, commanderColorIdentity, lookup: memory as never });
    millis.push(performance.now() - t0);

    // The drawer's search over the same memory, with nothing to fetch: no index, no events, no page records.
    const stub = {
      ...memory, prefetch: async () => undefined, nameIndex: async () => [],
      nameIndexVocabulary: async () => ({ types: [], subtypes: [], keywords: [], pairTags: [], similarChips: [] }),
      eventMembers: async () => null, cardPage: async () => null, similarOf: async () => ({ similar: [] }),
    };
    for (const seed of new Set(report.cards.filter((c) => !c.isCompanion).map((c) => c.cardName ?? c.name))) {
      const drawer = await redundancyFor({ report, seed, commanderColorIdentity, baseUrl: "/static", lookup: stub as never });
      const want = drawer.hits.filter((h) => h.inDeck).map((h) => bare(h as never));
      const got = (section.get(seed) ?? []).map((h) => bare(h as never));
      // A seed the section could not read has no entry; the drawer answers it with no hits.
      cards++;
      rows += got.length > 0 ? 1 : 0;
      hits += got.length;
      if (JSON.stringify(want) !== JSON.stringify(got)) disagreements.push(`${deck.id}: ${seed}: drawer ${want.length} in-deck hits, section ${got.length}`);
    }
    const listed = [...section.values()].filter((h) => h.length > 0).length;
    listedCards.push(listed);
    console.log(`${deck.id} ${millis[millis.length - 1]!.toFixed(1)} ms ${listed} rows`);
    if ((i + 1) % 20 === 0) console.error(`${i + 1}/${decks.length} decks`);
  }
} finally {
  await store.close();
}
for (const d of disagreements) console.log(d);
millis.sort((a, b) => a - b);
listedCards.sort((a, b) => a - b);
const at = (xs: number[], q: number) => xs[Math.floor(xs.length * q)] ?? NaN;
console.log(`similar-in-deck-check: ${decks.length} decks, ${cards} cards compared with the drawer's in-deck hits, ${disagreements.length} differ; ${rows} cards have a row, ${hits} hits; rows per deck median ${at(listedCards, 0.5)}, max ${listedCards[listedCards.length - 1]}; whole-deck time after the lookup is filled: median ${at(millis, 0.5).toFixed(1)} ms, max ${millis[millis.length - 1]?.toFixed(1)} ms (budget 300 ms median)`);
process.exit(decks.length > 0 && disagreements.length === 0 ? 0 : 1);
