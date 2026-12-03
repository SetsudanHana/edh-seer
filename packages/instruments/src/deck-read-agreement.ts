/** FREE (Mongo read-only). DOES THE NEW REPORT'S READ SHARE AGREE WITH THE HOSTED CARD PAGES? (#1923)
 *
 *  Two readings of the same card, over every physical card of the 277 frozen-snapshot decks (71 calibration, 206 precon):
 *    record  `readOfRecord` (`@edh-seer/matcher/record-read`), the new report's: the card's `cardTagsDerived` row, absent or with no
 *            `clauseSource` = unread, otherwise `clauseSource` (grammar-read / model-read). What a shard record's `tags` say.
 *    page    `pageReadFor` (`@edh-seer/matcher/page-read`), the path `build-static` writes the card page's `read.state` by, from
 *            `cardClauses` answers and `cardTagsDerived` rows: the census's `readOfCard`, which also weighs the stored answer
 *            against the printed text.
 *  The two are meant to differ in the census's three stated ways (its header), and this counts how often over real decks. A deck's
 *  cards are the report's own physical cards (`readDecklist` then `physicalCardsOf`), a two-faced card once.
 *
 *  REPORTS, DOES NOT GATE: exit 0 whatever it finds.
 *
 *  --static <dir> (THE FALSIFIER, no Mongo): the report's own path. Each deck is read through a `StaticLookup` over a built static-out directory (a
 *    filesystem `fetch`, as `build-precons.mts` does), and each card's `readStateOf` (the `read` build-static wrote on its shard entry) is compared with the
 *    `read.state` of its page record in the partner shards. They are one function (`cardReadState`/`pageReadFor`), so ANY disagreement is a defect: exit 1.
 *    A card with no page record (or no `read` on its entry) is counted and listed apart: it cannot be compared, and says the artifact is older than the field.
 *
 *  Usage: npx tsx packages/instruments/src/deck-read-agreement.ts [--limit N]                  (Mongo mode: reports, exit 0)
 *         npx tsx packages/instruments/src/deck-read-agreement.ts --static <static-out dir> [--limit N]   (exit 1 on any disagreement)
 *    --limit N   the first N decks only (a smoke run); default all 277 */
import { parseArgs } from "node:util";
import { staticVerdict } from "./deck-read-agreement-core.js";
import { calibrationDecks, preconDecks } from "./frozen-snapshot-decks.js";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const { values } = parseArgs({ options: { limit: { type: "string" }, static: { type: "string" } }, strict: true });
const limit = values.limit === undefined ? Infinity : Number(values.limit);
if (!(limit > 0)) { console.error("--limit must be a positive number"); process.exit(1); }

if (values.static !== undefined) await staticMode(values.static);

async function staticMode(dir: string): Promise<never> {
  const { StaticLookup } = await import("@edh-seer/matcher/static-lookup");
  const { readDecklist } = await import("@edh-seer/matcher/orchestrate");
  const { physicalCardsOf } = await import("@edh-seer/matcher/record-read");
  const { slugOf } = await import("@edh-seer/matcher/slug");
  const { normalizeName } = await import("@edh-seer/data/names");
  const decks = [...calibrationDecks(), ...preconDecks(JSON.parse(readFileSync("packages/data/precons.json", "utf8")))].slice(0, Number.isFinite(limit) ? limit : undefined);
  // A DIRECTORY IS SERVED AS IF IT WERE THE SITE (the same URLs `StaticLookup` asks a host for).
  const fetchImpl = (async (input: string | URL | Request) => {
    const path = join(dir, new URL(String(input)).pathname);
    return existsSync(path) ? new Response(readFileSync(path), { headers: { "content-type": "application/json" } }) : new Response("not found", { status: 404 });
  }) as typeof fetch;
  // ONE LOOKUP FOR THE NAME INDEX, A FRESH ONE PER DECK FOR THE CARDS, as `analyzeDeckStatic` does: `readByAlias` keeps the first value seen, so a lookup shared by
  // 277 decks could fill a key an earlier deck prefetched and hide a miss a reader would meet.
  const indexLookup = new StaticLookup("http://static.local", fetchImpl);
  // The slug a name's page record is under: the name index's own (a collision-safe one), else the banned list's, else the slug rule.
  const slugByName = new Map([...(await indexLookup.bannedNames()), ...(await indexLookup.nameIndex())].map((e) => [e.name, e.slug] as const));
  const tokenTags = await indexLookup.tokenTags();
  let cards = 0, disagree = 0, noPage = 0, noRead = 0, withRead = 0;
  const lines: string[] = [];
  for (const [i, deck] of decks.entries()) {
    const lookup = new StaticLookup("http://static.local", fetchImpl);
    const sources = async (names: string[]) => {
      await lookup.prefetch(names);
      return { lookup, tagsLookup: lookup, tokenTags, tokenArt: async () => new Map<string, string>() };
    };
    const report = await readDecklist(deck.decklist, deck.commanders, sources);
    for (const { name } of physicalCardsOf(report)) {
      const tried = normalizeName(name);
      const entry = lookup.readStateOf(tried);
      if (entry !== undefined) withRead++;
      const page = await lookup.cardPage(slugByName.get(name) ?? slugOf(name));
      if (entry === undefined) { noRead++; lines.push(`${deck.id}: ${name}: entry has no read under "${tried}" (page ${page?.read?.state ?? "has none"})`); continue; }
      if (!page?.read) { noPage++; lines.push(`${deck.id}: ${name}: no page record read to compare (page ${page ? "has no read" : "missing"}, entry ${entry})`); continue; }
      cards++;
      if (entry !== page.read.state) { disagree++; lines.push(`${deck.id}: ${name}: entry ${entry}, page ${page.read.state}`); }
    }
    if ((i + 1) % 20 === 0) console.error(`${i + 1}/${decks.length} decks`);
  }
  for (const l of lines) console.log(l);
  console.log(`deck-read-agreement --static: ${decks.length} decks, ${cards} cards compared, ${disagree} disagreements, ${noPage} with no page read, ${noRead} entries with no read`);
  const verdict = staticVerdict({ compared: cards, disagree, noRead, withRead });
  for (const r of verdict.reasons) console.error(`FAIL: ${r}`);
  process.exit(verdict.code);
}

const { connect, loadConfig, mongoLookup } = await import("@edh-seer/data");
const { createTagsLookup, DERIVE_VERSION, attachMeldResult, meldResultName } = await import("@edh-seer/tagger");
const { readOfCard } = await import("@edh-seer/tagger/read-state");
const { loadTokenTags } = await import("@edh-seer/matcher");
const { readDecklist } = await import("@edh-seer/matcher/orchestrate");
const { physicalCardsOf, readOfRecord } = await import("@edh-seer/matcher/record-read");
const { pageReadFor } = await import("@edh-seer/matcher/page-read");
const { normalizeName } = await import("@edh-seer/data/names");
type PageSources = import("@edh-seer/matcher/page-read").PageReadSources;
type PageDoc = import("@edh-seer/matcher/page-read").PageCardDoc;

const precons = JSON.parse(readFileSync("packages/data/precons.json", "utf8"));
const decks = [...calibrationDecks(), ...preconDecks(precons)].slice(0, Number.isFinite(limit) ? limit : undefined);

const store = await connect(loadConfig());
try {
  const lookup = mongoLookup(store), tagsLookup = createTagsLookup(store.db), tokenTags = await loadTokenTags(store.db);
  const sources = async () => ({ lookup, tagsLookup, tokenTags, tokenArt: async () => new Map<string, string>() });

  type Row = { clauseSource?: "grammar" | "model"; segmentHash?: string };
  const rows = new Map<string, Row>(), answers = new Map<string, { segmentHash: string; canonical: never[] }>();
  const rawByName = new Map<string, unknown>();
  const loaded = new Set<string>();
  /** The derived row and the bought answer of each id, read once (tokens are not deck cards, so are left out as `build-static` does). */
  async function load(ids: string[]): Promise<void> {
    const fresh = ids.filter((id) => !loaded.has(id));
    if (fresh.length === 0) return;
    for (const id of fresh) loaded.add(id);
    for (const r of await store.db.collection("cardTagsDerived").find({ oracleId: { $in: fresh } } as never).toArray() as unknown as (Row & { oracleId: string; isToken?: boolean })[]) {
      if (r.isToken !== true) rows.set(r.oracleId, r);
    }
    for (const d of await store.db.collection("cardClauses").find({ oracleId: { $in: fresh }, isToken: { $ne: true } } as never, { projection: { oracleId: 1, segmentHash: 1, canonical: 1 } }).toArray() as unknown as { oracleId: string; segmentHash: string; canonical: never[] }[]) {
      answers.set(d.oracleId, d);
    }
  }
  const page: PageSources = { answers, rows, byName: (name) => rawByName.get(name) };

  let cards = 0, disagree = 0, short = 0;
  const confusion = new Map<string, number>();
  const lines: string[] = [];
  for (const [i, deck] of decks.entries()) {
    const report = await readDecklist(deck.decklist, deck.commanders, sources);
    for (const { name } of physicalCardsOf(report)) {
      const doc = await store.cards.findOne({ searchNames: normalizeName(name) }) as unknown as (PageDoc & { _id: string }) | null;
      if (!doc) { short++; lines.push(`${deck.id}: ${name}: no card document, skipped`); continue; }
      await load([doc._id]);
      const meld = meldResultName(doc as never);
      if (meld !== undefined && !rawByName.has(meld)) rawByName.set(meld, await store.cards.findOne({ name: meld }));
      const record = readOfRecord({ tags: rows.get(doc._id) ?? null });
      const pageState = pageReadFor(doc, page).state;
      cards++;
      const key = `record ${record} / page ${pageState}`;
      confusion.set(key, (confusion.get(key) ?? 0) + 1);
      if (record === pageState) continue;
      disagree++;
      // The reason is not on the page's `read`; the census's own function gives it, with the meld result attached as `pageReadFor` does.
      const copy = { ...doc };
      if (meld !== undefined) attachMeldResult(copy, rawByName.get(meld) as never);
      const reason = readOfCard(copy, { ...(answers.get(doc._id) ? { answer: answers.get(doc._id)! } : {}), ...(rows.get(doc._id) ? { row: rows.get(doc._id)! } : {}) }).read.reason;
      lines.push(`${deck.id}: ${name}: record ${record}, page ${pageState}, reason ${reason}`);
    }
    if ((i + 1) % 20 === 0) console.error(`${i + 1}/${decks.length} decks`);
  }
  for (const l of lines) console.log(l);
  console.log(`DERIVE_VERSION ${DERIVE_VERSION}`);
  for (const [k, n] of [...confusion].sort()) console.log(`  ${k}: ${n}`);
  console.log(`deck-read-agreement: ${decks.length} decks, ${cards} cards, ${disagree} disagreements${short ? `, ${short} skipped (no card document)` : ""}`);
} finally {
  await store.close();
}
