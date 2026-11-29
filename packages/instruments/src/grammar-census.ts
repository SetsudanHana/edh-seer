/** FREE (Mongo read-only). THE WHOLE-CORPUS GRAMMAR CENSUS (#1848): for every card derive-corpus derives, how it is read (grammar /
 *  model / unread), how many of its clauses the grammar reads and what blocks the first it does not, how the grammar's reading compares
 *  with the stored model answer, the blockers ordered by card count, and the cards carrying `gains-control`, `phases-out` and
 *  `prevented` by read state. The rules, the denominator and its excluded classes are in grammar-census-core.ts.
 *
 *  It succeeds `grammar-only.ts`, which walked only the non-token `cardClauses` rows and so never saw a card read by the grammar alone or a
 *  card with no clause record at all.
 *
 *  Usage: npx tsx packages/instruments/src/grammar-census.ts [--cards <path>]
 *  Writes packages/instruments/grammar-census.json (the summary), byte-identical across runs on the same corpus: sorted keys, no
 *  timestamp, no duration. (docs/measurements is local-only, so the output lives here.) `--cards <path>` also writes one card per line
 *  to <path>; by default no per-card file is written (owner 2026-11-29: the summary is the tracked artifact).
 *  Refuses a corpus whose `cardTagsDerived` is not at DERIVE_VERSION, or whose rows were not derived from the answers read here. */
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { performance } from "node:perf_hooks";
import { connect, isStickerCard, loadConfig, type CardDoc } from "@edh-seer/data";
import { DERIVE_VERSION, attachMeldResult, deriveCardTags, deriveDiff, deriveInputOf, grammarClauseRecords, meldResultName, segment, segmentHash, type ClauseRecord } from "@edh-seer/tagger";
import { carryStoredAmounts } from "@edh-seer/tagger/derive-worker";
import { listSome, versionDrift, type VersionGroup } from "./role-ratchet-core.js";
import {
  notLegalKind, readStateOf, scopeOf, serialise, serialiseCards, summarise, sumsTo, type CardFacts, type CensusRow,
} from "./grammar-census-core.js";

const OUT = "packages/instruments/grammar-census.json";
const { values } = parseArgs({ options: { cards: { type: "string" } }, strict: true });
const t0 = performance.now();
const store = await connect(loadConfig());
const derivedCol = store.db.collection("cardTagsDerived");
const drift = versionDrift(await derivedCol.aggregate<VersionGroup>([{ $group: { _id: "$deriveVersion", n: { $sum: 1 } } }]).toArray(), DERIVE_VERSION);
if (drift.length > 0) {
  console.error(`cardTagsDerived is not at DERIVE_VERSION ${DERIVE_VERSION}: ${drift.map((g) => `v${g._id ?? "none"} x${g.n}`).join(", ")}. Re-run derive-corpus.`);
  await store.close();
  process.exit(1);
}

interface Row { oracleId: string; clauseSource?: "grammar" | "model"; segmentHash?: string; isToken?: boolean; abilities?: { emits?: { verb?: string }[] }[] }
interface ClauseDoc { oracleId: string; segmentHash: string; canonical: ClauseRecord[]; isToken?: boolean }
const rows = new Map((await derivedCol.find({ isToken: { $ne: true } } as never, { projection: { oracleId: 1, clauseSource: 1, segmentHash: 1, "abilities.emits.verb": 1 } }).toArray() as unknown as Row[]).map((r) => [r.oracleId, r] as const));
const answers = new Map((await store.db.collection("cardClauses").find({ isToken: { $ne: true } } as never, { projection: { oracleId: 1, segmentHash: 1, canonical: 1 } }).toArray() as unknown as ClauseDoc[]).map((d) => [d.oracleId, d] as const));
const triage = JSON.parse(readFileSync("packages/tagger/grammar-only-triage.json", "utf8")) as { groups: Record<string, { label: string }> };
const labels = Object.fromEntries(Object.entries(triage.groups).map(([k, v]) => [k, v.label]));

// THE DENOMINATOR AND WHAT IS OUTSIDE IT: every document in `cards`, classed once.
const excluded = { sticker: 0, banned: 0, "not-legal": 0 };
const notLegalKinds: Record<string, number> = {};
const census: CensusRow[] = [];
const staleRows: string[] = [];
const noRow: string[] = [];
const bannedNames: string[] = [];
let total = 0;
const derivedOptions = { foldGrantTwins: false, collapseZoneSearches: false } as const;
for await (const card of store.cards.find({}).sort({ _id: 1 })) {
  total++;
  const doc = card as unknown as CardDoc & { upcoming?: unknown; legalities?: { commander?: string }; layout?: string };
  const scope = scopeOf({ sticker: isStickerCard(doc), commander: doc.legalities?.commander, upcoming: doc.upcoming !== undefined });
  if (scope !== "in") {
    excluded[scope]++;
    if (scope === "banned") bannedNames.push(doc.name);
    if (scope === "not-legal") { const k = notLegalKind(doc.typeLine, doc.layout); notLegalKinds[k] = (notLegalKinds[k] ?? 0) + 1; }
    continue;
  }
  // The same source derive-corpus reads: a meld card carries the card it melds into.
  const meld = meldResultName(card as never);
  if (meld !== undefined) attachMeldResult(card, await store.cards.findOne({ name: meld } as never));
  const hash = segmentHash(doc.oracleText ?? "", doc.typeLine ?? "", doc.keywords ?? []);
  const answer = answers.get(doc._id), row = rows.get(doc._id);
  const matches = answer !== undefined && answer.segmentHash === hash;
  // THE ROW MUST BE THE ONE DERIVED FROM WHAT IS READ HERE (like dropped-clauses): a grammar row from this text, a model row from its answer.
  if (!row) noRow.push(doc.name);
  else if (row.segmentHash !== (row.clauseSource === "grammar" ? hash : answer?.segmentHash)) staleRows.push(doc.name);
  const g = grammarClauseRecords(card as never);
  const clauses = segment(doc.oracleText ?? "", doc.keywords ?? [], doc.typeLine ?? "");
  // A reminder-only line states nothing and has no record, except a Saga's own reminder line (clause-record.ts).
  const counted = clauses.filter((c) => !(c.kind === "reminder" && !/^\(As this Saga enters\b/.test(c.text)));
  const ids = new Set(counted.map((c) => c.id));
  const clausesTotal = counted.length;
  const clausesRead = g.complete ? clausesTotal : g.records.filter((r) => ids.has(r.id as number)).length;
  let vs: CensusRow["vs"];
  if (matches && g.complete && row?.clauseSource === "model") {
    // The switch's own comparison (derive-worker `deriveRow`): the stored answer against the grammar's reading with the stored amounts carried.
    const stored = deriveCardTags(deriveInputOf(card as never, doc._id, doc.name, answer.canonical), derivedOptions).abilities;
    const grammar = deriveCardTags(deriveInputOf(card as never, doc._id, doc.name, carryStoredAmounts(g.records, answer.canonical), undefined, g.readings), derivedOptions).abilities;
    const key = deriveDiff(stored, grammar);
    vs = key === null ? { same: true } : { same: false, key };
  }
  const facts: CardFacts = {
    name: doc.name, hasAnswer: answer !== undefined, answerMatchesText: matches, ...(row?.clauseSource ? { rowSource: row.clauseSource } : {}),
    grammarComplete: g.complete, ...(vs ? { vsModel: vs } : {}), clausesRead, clausesTotal,
    ...(g.blocker ? { blocker: { kind: g.blocker.kind, ...(g.blocker.phrase !== undefined ? { phrase: g.blocker.phrase } : {}) } } : {}),
  };
  census.push({ name: doc.name, read: readStateOf(facts), verbs: [...new Set((row?.abilities ?? []).flatMap((a) => (a.emits ?? []).flatMap((e) => (e.verb ? [e.verb] : []))))], ...(vs ? { vs } : {}) });
}
// TOKENS are not in `cards`: their own collection, counted for the record, never in the denominator.
const tokenDocs = await store.db.collection("tokens").countDocuments({});
const tokenAnswers = await store.db.collection("cardClauses").countDocuments({ isToken: true } as never);
await store.close();

if (staleRows.length > 0) {
  console.error(`${staleRows.length} derived row(s) were not derived from the answer or text read here: ${listSome(staleRows, 5)}. Re-run derive-corpus.`);
  process.exit(1);
}
const result = summarise(census, labels);
const inScope = census.length;
if (!sumsTo(result, inScope) || inScope + excluded.sticker + excluded.banned + excluded["not-legal"] !== total) {
  console.error(`BUG: the states (${JSON.stringify(result.states)}) or the classes do not sum: in scope ${inScope}, excluded ${JSON.stringify(excluded)}, cards ${total}`);
  process.exit(1);
}
const summary = {
  format: 1,
  deriveVersion: DERIVE_VERSION,
  denominator: {
    cards: total,
    inScope,
    rule: "every card in `cards` that derive-corpus derives (deriveScopeFilter: commander-legal, or an upcoming spoiler)",
    excluded: {
      banned: { cards: excluded.banned, names: [...bannedNames].sort(), why: "commander-banned: derive-corpus does not derive it" },
      "not-legal": { cards: excluded["not-legal"], byKind: Object.fromEntries(Object.keys(notLegalKinds).sort().map((k) => [k, notLegalKinds[k]])), why: "not commander-legal and not an upcoming spoiler: derive-corpus does not derive it" },
      sticker: { cards: excluded.sticker, why: "a Stickers card: dropped from the whole engine (owner 2026-10-02, 2026-10-14); ingest skips it, so none is in `cards`" },
      token: { docs: tokenDocs, withClauseRecords: tokenAnswers, why: "a token is a `tokens` document, not a `cards` one; it has its own derived row and is never in the denominator" },
    },
  },
  rules: "see packages/instruments/src/grammar-census-core.ts: grammar-read = grammar-only | switched (clauseSource grammar) | same-as-stored (grammar complete, deriveDiff null, row still model); model-read = a stored answer matches the text and no grammar rule holds; unread = no matching answer and the grammar is blocked (no-record, or stale-answer). Coverage is the grammar's, whatever the state.",
  derivedRowMissing: noRow.length,
  ...result,
};
writeFileSync(OUT, serialise(summary));
if (values.cards) writeFileSync(values.cards, serialiseCards(census));

const pct = (n: number, d: number): string => `${(100 * n / (d || 1)).toFixed(1)}%`;
const s = result.states;
console.log(`DERIVE_VERSION ${DERIVE_VERSION}; ${total} cards in \`cards\`: ${inScope} in the denominator; excluded banned ${excluded.banned}, not-legal ${excluded["not-legal"]} (${Object.entries(notLegalKinds).sort().map(([k, v]) => `${k} ${v}`).join(", ")}), sticker ${excluded.sticker}; tokens (separate collection) ${tokenDocs}, ${tokenAnswers} with clause records`);
console.log(`READ STATE: grammar-read ${s["grammar-read"]} (${pct(s["grammar-read"], inScope)}), model-read ${s["model-read"]} (${pct(s["model-read"], inScope)}), unread ${s.unread} (${pct(s.unread, inScope)}); sum ${s["grammar-read"] + s["model-read"] + s.unread} = ${inScope}`);
console.log(`BY RULE: ${Object.entries(result.reasons).map(([k, v]) => `${k} ${v}`).join("; ")}`);
console.log(`COVERAGE: ${result.coverage.clausesRead} of ${result.coverage.clausesTotal} clauses read by the grammar (${pct(result.coverage.clausesRead, result.coverage.clausesTotal)}); cards fully read ${result.coverage.cardsFullyRead}, partly ${result.coverage.cardsPartlyRead}, none ${result.coverage.cardsNoneRead}`);
console.log(`GRAMMAR vs STORED ANSWER: ${result.vsModel.comparable} comparable (model row, matching answer, grammar complete): same ${result.vsModel.same} (counted grammar-read: rule same-as-stored), differ ${result.vsModel.differ} in ${Object.keys(result.vsModel.groups).length} groups`);
for (const [k, v] of Object.entries(result.vsModel.groups).slice(0, 8)) console.log(`  ${String(v.cards).padStart(5)}  ${k}${v.label ? ` [${v.label}]` : ""}  e.g. ${v.examples.slice(0, 3).join("; ")}`);
console.log(`BLOCKERS (${result.blockers.length} shapes, ${result.blockers.reduce((n, b) => n + b.cards, 0)} cards):`);
for (const b of result.blockers.slice(0, 15)) console.log(`  ${String(b.cards).padStart(5)}  ${b.key}  e.g. ${b.examples.slice(0, 3).join("; ")}`);
console.log(`VERB CARRIERS (cards with an ability that emits the verb), by read state:`);
for (const [v, c] of Object.entries(result.verbCarriers)) console.log(`  ${v.padEnd(14)} grammar-read ${c["grammar-read"]}, model-read ${c["model-read"]}, unread ${c.unread}`);
if (noRow.length > 0) console.log(`NOTE: ${noRow.length} in-scope card(s) have no derived row: ${listSome(noRow, 5)}`);
console.log(`wrote ${OUT}${values.cards ? ` and ${values.cards}` : ""} in ${((performance.now() - t0) / 1000).toFixed(0)} s (the time is printed, never stored)`);
