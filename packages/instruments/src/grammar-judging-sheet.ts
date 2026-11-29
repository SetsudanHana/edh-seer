/** FREE (Mongo read-only, no model, no API). THE GRAMMAR CORRECTNESS JUDGING SHEET (#1856): how often the grammar reads a card RIGHT, beside the grammar
 *  census's coverage figure (how much it parses).
 *
 *  Population: the census's comparable cards (a bought model answer matching the printed text, a stored row still "model", and a complete grammar
 *  reading) that DERIVE DIFFERENTLY. The comparison is `storedVersusGrammar`, the census's own; the counts are checked against
 *  packages/instruments/grammar-census.json and the run fails if they disagree (re-run the census first). A difference is not an error: each card is
 *  judged against the PRINTED TEXT.
 *
 *  Sample: about 300 cards, stratified over the differ groups, seed fixed (`SEED`): a group of 5 or more cards is its own stratum with at least one
 *  slot, the smaller groups are one pooled stratum, and slots are proportional to cards. Written to packages/instruments/grammar-judging-sample.json,
 *  byte-identical on every run over the same corpus.
 *
 *  Verdicts: packages/instruments/grammar-judging-verdicts.json (checked in, keyed by oracle id: `{verdict, reason, uncertain?}`), written by the judge.
 *  The bar (grammar-right + both-right over judged, 95% Wilson interval, PASS at >= 95% with a lower bound >= 90%) is printed and NEVER blocks: exit 0
 *  either way. The pair panel's by-name ratchet is not used here.
 *
 *  Usage: npx tsx packages/instruments/src/grammar-judging-sheet.ts [--out <dir>]   (the HTML sheet defaults to the scratch directory) */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { connect, isStickerCard, loadConfig, type CardDoc } from "@edh-seer/data";
import { DERIVE_VERSION, attachMeldResult, grammarClauseRecords, meldResultName, segmentHash, type ClauseRecord } from "@edh-seer/tagger";
import { storedVersusGrammar } from "./grammar-census-compare.js";
import { indexRows, partitionPopulation } from "./grammar-census-core.js";
import { listSome, versionDrift, type VersionGroup } from "./role-ratchet-core.js";
import { VERDICTS, drawSample, grammarBar, isDispute, summariseAbility, type Verdict, type VerdictEntry } from "./grammar-judging-core.js";
import { renderJudgingSheet, type JudgingRow } from "./grammar-judging-html.js";

const SEED = 1856;
const TOTAL = 300;
const MIN_GROUP = 5;
const POOL = "(groups of fewer than 5 cards)";
const SAMPLE = "packages/instruments/grammar-judging-sample.json";
const VERDICTS_FILE = "packages/instruments/grammar-judging-verdicts.json";
const CENSUS = "packages/instruments/grammar-census.json";
const { values } = parseArgs({ options: { out: { type: "string" } }, strict: true });

const store = await connect(loadConfig());
const derivedCol = store.db.collection("cardTagsDerived");
const drift = versionDrift(await derivedCol.aggregate<VersionGroup>([{ $group: { _id: "$deriveVersion", n: { $sum: 1 } } }]).toArray(), DERIVE_VERSION);
if (drift.length > 0) {
  console.error(`cardTagsDerived is not at DERIVE_VERSION ${DERIVE_VERSION}: ${drift.map((g) => `v${g._id ?? "none"} x${g.n}`).join(", ")}. Re-run derive-corpus.`);
  await store.close();
  process.exit(1);
}

interface Row { oracleId: string; clauseSource?: "grammar" | "model"; isToken?: boolean }
interface ClauseDoc { oracleId: string; segmentHash: string; canonical: ClauseRecord[] }
const rows = indexRows(await derivedCol.find({}, { projection: { oracleId: 1, isToken: 1, clauseSource: 1 } }).toArray() as unknown as Row[]);
const answers = new Map((await store.db.collection("cardClauses").find({ isToken: { $ne: true } } as never, { projection: { oracleId: 1, segmentHash: 1, canonical: 1 } }).toArray() as unknown as ClauseDoc[]).map((d) => [d.oracleId, d] as const));
const allDocs = (await store.cards.find({}).sort({ _id: 1 }).toArray()) as unknown as (CardDoc & { upcoming?: unknown; legalities?: { commander?: string }; layout?: string })[];
const pop = partitionPopulation(allDocs.map((d) => ({
  id: d._id, name: d.name, typeLine: d.typeLine, layout: d.layout, derived: answers.has(d._id) || rows.has(d._id),
  scope: { sticker: isStickerCard(d), commander: d.legalities?.commander, upcoming: d.upcoming !== undefined },
})));
const byId = new Map(allDocs.map((d) => [d._id, d] as const));

interface Differ { oracleId: string; name: string; typeLine: string; oracleText: string; group: string; grammar: string[]; model: string[] }
const differ: Differ[] = [];
let comparable = 0;
for (const id of pop.inScope) {
  const doc = byId.get(id)!, answer = answers.get(id);
  if (!answer || rows.get(id)?.clauseSource !== "model") continue;
  if (answer.segmentHash !== segmentHash(doc.oracleText ?? "", doc.typeLine ?? "", doc.keywords ?? [])) continue;
  const meld = meldResultName(doc as never);
  if (meld !== undefined) attachMeldResult(doc, await store.cards.findOne({ name: meld } as never));
  const g = grammarClauseRecords(doc as never);
  if (!g.complete) continue;
  comparable++;
  const { stored, grammar, key } = storedVersusGrammar(doc, answer.canonical, g);
  if (key === null) continue;
  differ.push({ oracleId: id, name: doc.name, typeLine: doc.typeLine ?? "", oracleText: doc.oracleText ?? "", group: key, grammar: grammar.map(summariseAbility), model: stored.map(summariseAbility) });
}
await store.close();

// THE CENSUS IS THE DEFINITION: this population must be the one it reports, or the sheet measures something else.
const census = (JSON.parse(readFileSync(CENSUS, "utf8")) as { deriveVersion: number; vsModel: { comparable: number; differ: number; groups: Record<string, unknown> } });
const groupCount = new Set(differ.map((d) => d.group)).size;
if (census.deriveVersion !== DERIVE_VERSION || census.vsModel.comparable !== comparable || census.vsModel.differ !== differ.length || Object.keys(census.vsModel.groups).length !== groupCount) {
  console.error(`the sheet's population (${comparable} comparable, ${differ.length} differ, ${groupCount} groups, DERIVE ${DERIVE_VERSION}) is not the census's (${census.vsModel.comparable}, ${census.vsModel.differ}, ${Object.keys(census.vsModel.groups).length}, DERIVE ${census.deriveVersion}). Re-run grammar-census.ts first.`);
  process.exit(1);
}

const byGroup = new Map<string, Differ[]>();
for (const d of differ) byGroup.set(d.group, [...(byGroup.get(d.group) ?? []), d]);
const strata = new Map<string, { key: string; items: Differ[]; min: number }>();
for (const [group, items] of byGroup) {
  const key = items.length >= MIN_GROUP ? group : POOL;
  const s = strata.get(key) ?? { key, items: [], min: items.length >= MIN_GROUP ? 1 : 0 };
  s.items.push(...items);
  strata.set(key, s);
}
const drawn = drawSample([...strata.values()], TOTAL, SEED, (d) => d.oracleId);
const sampleRows: JudgingRow[] = drawn.map((d) => ({ oracleId: d.oracleId, name: d.name, typeLine: d.typeLine, oracleText: d.oracleText, group: d.group, grammar: d.grammar, model: d.model, verdict: null }));
const slotsOf = new Map<string, number>();
for (const d of drawn) { const k = strata.get(d.group)?.key ?? POOL; slotsOf.set(k, (slotsOf.get(k) ?? 0) + 1); }
writeFileSync(SAMPLE, `${JSON.stringify({ format: 1, deriveVersion: DERIVE_VERSION, seed: SEED, population: { comparable, differ: differ.length, groups: groupCount }, rows: sampleRows }, null, 1)}\n`);

// THE VERDICTS: read, never written; an entry for a card outside the sample, or a verdict that is not one of the four, is a mistake in the file.
const verdictFile = JSON.parse(readFileSync(VERDICTS_FILE, "utf8")) as { verdicts: Record<string, VerdictEntry> };
const inSample = new Set(sampleRows.map((r) => r.oracleId));
const bad = Object.entries(verdictFile.verdicts).filter(([id, v]) => !inSample.has(id) || !(VERDICTS as readonly string[]).includes(v.verdict));
if (bad.length > 0) { console.error(`${bad.length} verdict(s) name a card outside the sample or an unknown verdict: ${listSome(bad.map(([id]) => id), 5)}`); process.exit(1); }
const counts: Record<Verdict, number> = { "grammar-right": 0, "model-right": 0, "both-wrong": 0, "both-right": 0 };
for (const [id, v] of Object.entries(verdictFile.verdicts)) if (inSample.has(id)) counts[v.verdict]++;
const bar = grammarBar(counts);
const disputeIds = new Set(sampleRows.filter((r) => isDispute(verdictFile.verdicts[r.oracleId])).map((r) => r.oracleId));

// The sheet is read by a person, never by another bin, so a fresh private directory per run is right (CodeQL js/insecure-temporary-file;
// scratchDir's stable path is for sample -> score handoffs).
const outDir = values.out ?? mkdtempSync(join(tmpdir(), "edh-seer-grammar-judging-"));
if (values.out) mkdirSync(outDir, { recursive: true });
const sheet = join(outDir, "grammar-judging-sheet.html");
writeFileSync(sheet, renderJudgingSheet(sampleRows, verdictFile.verdicts, disputeIds, bar));

console.log(`POPULATION (the census's): ${comparable} comparable, ${differ.length} differ in ${groupCount} groups; ${[...strata.values()].filter((s) => s.key !== POOL).length} groups of ${MIN_GROUP}+ cards, ${strata.get(POOL)?.items.length ?? 0} cards in the smaller groups`);
console.log(`SAMPLE: ${sampleRows.length} cards, seed ${SEED}, written to ${SAMPLE}`);
console.log(`LARGEST STRATA (slots / cards): ${[...slotsOf].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, 5).map(([k, n]) => `${k} ${n}/${strata.get(k)!.items.length}`).join(" | ")}`);
console.log(`JUDGED: ${bar.judged} of ${sampleRows.length} (grammar-right ${counts["grammar-right"]}, both-right ${counts["both-right"]}, model-right ${counts["model-right"]}, both-wrong ${counts["both-wrong"]})`);
console.log(`DISPUTES (listed first on the sheet): ${disputeIds.size}`);
console.log(bar.judged === 0
  ? "BAR: no verdicts yet (nothing judged)"
  : `BAR: grammar correctness ${bar.correct}/${bar.judged} = ${bar.rate.toFixed(1)}%, 95% Wilson [${bar.lower.toFixed(1)}, ${bar.upper.toFixed(1)}]: ${bar.pass ? "PASS" : "FAIL"} (>= ${95}% with lower bound >= ${90}%; reports, never blocks)`);
console.log(`SHEET: ${sheet}${existsSync(sheet) ? "" : " (not written)"}`);
