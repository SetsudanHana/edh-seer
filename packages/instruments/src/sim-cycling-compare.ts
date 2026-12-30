/** THE COMPARISON OF CYCLING (#1993): the option `cycling` off and on, greedy and hold-up, over every real deck, paired by game. What it asks: `sim-cycling-compare-core.ts`; how a game is held to the play rules and the printed cards: `-watch.ts`; how the two arms are played: `-run.ts`.
 *
 *  Usage: npx tsx packages/instruments/src/sim-cycling-compare.ts --dry [--trials N] [--only <deck id substring>]... [--skip <substring>]... [--workers N] [--parts DIR [--join]] [--seconds N] [--json FILE] [--md FILE] [--allow-dirty]
 *         ... --prereg RULES --port LOG --dry-pass JSON [--workers N] [--parts DIR [--join]] [--seconds N] [--json FILE] [--md FILE]
 *
 *  `--dry` plays both arms with every check on and says the cards, how often each check was asked, the faults and how many games moved; no figure of play is worked out. Any decks, any number of games; the tool's own small decks are played too.
 *  Without it the figures are made, once, by the frozen rules: refused before a deck is loaded unless the rules file is the approved one, R6's port check says SAME, and the dry pass of this very code, all decks and games, passed.
 *  `--parts DIR`: one file a piece of a deck, written as it is done, so a stopped run goes on where it was; `--join` plays nothing and makes the verdict of them. `--seconds N`: N seconds after the first piece no piece is begun, those begun are finished, and the run says how many are left (exit 3).
 *  THE CARDS' ROWS ARE DERIVED HERE, in memory, by this tree's own derive code from the stored clause answers: Mongo is only read. Exit 0: every rule asked holds; 1: one does not; 2: refused; 3: not done yet. */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { parseArgs } from "node:util";
import { setFlagsFromString } from "node:v8";
import { connect, loadConfig, mongoLookup, parseDecklistSections } from "@edh-seer/data";
import { createPool } from "@edh-seer/data/parallel";
import type { Precon } from "@edh-seer/data/precons";
import { parseCommanderBox } from "@edh-seer/data/sections";
import { buildDeckCards } from "@edh-seer/matcher/deck-cards";
import { resolveDeck } from "@edh-seer/matcher/orchestrate";
import type { DeckCard } from "@edh-seer/matcher/types";
import { attachMeldResult, createTagsLookup, DERIVE_VERSION, meldResultName } from "@edh-seer/tagger";
import { deriveAsCorpus, deriveGrammarOnly, grammarOnlyReading } from "@edh-seer/tagger/derive-worker";
import { calibrationDecks, preconDecks } from "./frozen-snapshot-decks.js";
import { portDeck, provenanceLine, type PortDeck } from "./sim-engine-port-core.js";
import { codeLine, codeOf, filesRun } from "./sim-cycling-compare-code.js";
import { dryProblem, expectedProblem, joinDeck, openProblem, piecesOf, portProblem, ranLines, ranOf, refusal, REGISTERED, reportOf, shortOf, type CyclingDeck, type DryPass, type PieceRow, type WholeRow } from "./sim-cycling-compare-core.js";
import { smallDecks } from "./sim-cycling-compare-decks.js";
import { cannotWrite, cardsOf, dropParts, filesOf, readParts, whole, writeEach, type Stamp } from "./sim-cycling-compare-parts.js";
import type { Item, Reply, Row } from "./sim-cycling-compare-worker.js";

const refuse = (why: string): never => { console.log(`sim-cycling-compare: REFUSED, ${why}`); process.exit(2); };
const { values } = parseArgs({ options: { dry: { type: "boolean" }, trials: { type: "string" }, only: { type: "string", multiple: true }, skip: { type: "string", multiple: true }, workers: { type: "string" }, parts: { type: "string" }, join: { type: "boolean" }, seconds: { type: "string" }, json: { type: "string" }, md: { type: "string" }, prereg: { type: "string" }, port: { type: "string" }, "dry-pass": { type: "string" }, "allow-dirty": { type: "boolean" } }, strict: true });
if (values.join === true && values.parts === undefined) refuse("--join reads the parts of --parts DIR");
const dry = values.dry === true, trials = Number(values.trials ?? REGISTERED.trials), workers = Number(values.workers ?? 4), only = values.only ?? [], skip = values.skip ?? [], seconds = values.seconds === undefined ? undefined : Number(values.seconds);
if (seconds !== undefined && (!(seconds > 0) || values.parts === undefined)) refuse("--seconds is a number over 0, and needs --parts");
if (!Number.isInteger(trials) || trials < 1 || !Number.isInteger(workers) || workers < 1) refuse("--trials and --workers are whole numbers over 0");
const sha = (f: string): string => createHash("sha256").update(readFileSync(f)).digest("hex"), git = (...a: string[]): string => execFileSync("git", a, { encoding: "utf8" }).trim(), textOf = (f: string | undefined): string | undefined => (f === undefined ? undefined : readFileSync(f, "utf8"));
const head = git("rev-parse", "HEAD"), describe = git("describe", "--always", "--dirty"), dirty = describe.endsWith("-dirty"), LEGACY = "packages/matcher/src/sim/engine/legacy.ts";
console.log(`sim-cycling-compare: DERIVE_VERSION ${DERIVE_VERSION}; commit ${head}`);
console.log(provenanceLine(describe, sha(LEGACY)));
if (dirty && values["allow-dirty"] !== true) refuse("the working tree is dirty, so its commit does not say what ran; --allow-dirty is for a dry smoke");
// EVERYTHING THAT RUNS: the dry pass and the port log hold for as long as this is the same.
const files = await filesRun(), code = codeOf(files);
console.log(codeLine(files, code));

const all = [...calibrationDecks(), ...preconDecks(JSON.parse(readFileSync("packages/data/precons.json", "utf8")) as Precon[])].filter((d) => (only.length === 0 || only.some((s) => d.id.includes(s))) && !skip.some((s) => d.id.includes(s)));
const rules = values.prereg === undefined ? undefined : sha(values.prereg), port = portProblem(textOf(values.port), { code, derive: DERIVE_VERSION }), dryText = textOf(values["dry-pass"]);
const no = refusal(dry, rules, shortOf({ realDecks: all.length, trials, only, skip, dirty }), port, dry ? undefined : dryProblem(dryText, { code, derive: DERIVE_VERSION }));
if (no !== undefined) refuse(no);
const sizes = values.prereg === undefined ? undefined : openProblem(readFileSync(values.prereg, "utf8")) ?? expectedProblem(readFileSync(values.prereg, "utf8"));
if (sizes !== undefined) refuse(sizes);
// A measured run leaves a record beside its output, and says those of the runs before it.
const output = values.json ?? values.md, record = output === undefined ? undefined : output + ".ran.json";
if (!dry && record === undefined) refuse("a measured run is written: give --json FILE or --md FILE");
const played_ = dry ? "" : createHash("sha256").update(JSON.stringify((JSON.parse(dryText!) as DryPass).digests)).digest("hex"), before = dry || !existsSync(record!) ? [] : ranOf(readFileSync(record!, "utf8"));
for (const line of ranLines(before, played_)) console.log(line);
const closed = cannotWrite([values.json, values.md]);
if (closed.length > 0) refuse(`a file asked for can not be written: ${closed.join("; ")}`);
if (all.length === 0) refuse("no deck is left");
const passed = dry ? undefined : (JSON.parse(dryText!) as DryPass), digests = passed?.digests;

// THE DECKS, with every card's row derived anew.
const rows = new Map<string, DeckCard["tags"] | undefined>();
let anew = 0, stored = 0, decks: PortDeck[] = [];
type Store = Awaited<ReturnType<typeof connect>>;
async function derived(dc: DeckCard, store: Store): Promise<DeckCard> {
  const { name } = dc.card;
  if (!rows.has(name)) {
    const source = await store.cards.findOne({ name } as never) as unknown as ({ _id: string; name: string } & Record<string, unknown>) | null;
    let tags: object | undefined;
    if (source !== null) {
      const meld = meldResultName(source as never);
      if (meld !== undefined) attachMeldResult(source, await store.cards.findOne({ name: meld } as never));
      const doc = await store.db.collection("cardClauses").findOne({ oracleId: source._id, isToken: { $ne: true } } as never) as { segmentHash?: string } | null, own = grammarOnlyReading(source as never, doc?.segmentHash)?.g;
      tags = own !== undefined ? deriveGrammarOnly(source as never, source._id, name, own) : doc === null ? undefined : deriveAsCorpus({ doc: doc as never, source, isToken: false }).tags;
    }
    if (tags === undefined) stored++; else anew++;
    rows.set(name, tags === undefined ? undefined : { ...dc.tags, ...tags } as DeckCard["tags"]);
  }
  const tags = rows.get(name);
  return tags === undefined ? dc : { ...dc, tags };
}
async function load(id: string, decklist: string, box: string | undefined, store: Store): Promise<PortDeck> {
  const lookup = mongoLookup(store), tagsLookup = createTagsLookup(store.db), sections = parseDecklistSections(decklist), r = await resolveDeck(box !== undefined && box.trim() !== "" ? parseCommanderBox(box) : sections.commanders, sections.deck, lookup, []);
  if (r.missing.length > 0) throw new Error(`${id}: ${r.missing.length} card(s) did not resolve: ${r.missing.slice(0, 5).join(", ")}`);
  const heads = new Set(r.commanderResolved), cards: DeckCard[] = [];
  for (const dc of await buildDeckCards(r.cards, lookup, tagsLookup)) cards.push(await derived(dc, store));
  return portDeck({ id, commanders: cards.filter((dc) => heads.has(dc.card.name)), library: cards.filter((dc) => !heads.has(dc.card.name)) });
}
// Deriving them takes minutes, so a run of parts keeps them beside its parts: for this very code, these decks, and what Mongo held as it began.
const KEPT = values.parts === undefined ? undefined : `${values.parts}/decks.json`, kept = KEPT !== undefined && existsSync(KEPT) ? (JSON.parse(readFileSync(KEPT, "utf8"), (_k, v: unknown) => (typeof v === "object" && v !== null && "aSet" in v ? new Set(v.aSet as string[]) : v)) as { of: string; anew: number; stored: number; decks: PortDeck[] }) : undefined, ofRun = JSON.stringify([code, DERIVE_VERSION, all.map((d) => d.id)]);
if (kept?.of === ofRun) ({ decks, anew, stored } = kept);
else {
  const store = await connect(loadConfig());
  try { for (const d of all) decks.push(await load(d.id, d.decklist, d.commanders, store)); } finally { await store.close(); }
  if (KEPT !== undefined) { mkdirSync(values.parts!, { recursive: true }); writeFileSync(`${KEPT}.tmp`, JSON.stringify({ of: ofRun, anew, stored, decks }, (_k, v: unknown) => (v instanceof Set ? { aSet: [...v] } : v))); renameSync(`${KEPT}.tmp`, KEPT); }
}
const from = `The rows of ${anew} cards were derived in memory by this tree at DERIVE ${DERIVE_VERSION}${stored === 0 ? "" : `; ${stored} have no clause answer and keep what is stored`}.`;
console.log(`${decks.length} decks, ${trials} games an arm, ${workers} workers. ${from}`);

// THE PIECES: each deck whole, as the product call plays it, and then in runs of games. The tool's own small decks come after the real ones, in a dry run.
const real = decks.length, small = dry ? smallDecks() : [], every = [...decks, ...small], SMALL = 60, gamesOf = (i: number): number => (i < real ? trials : SMALL);
const stamp: Stamp = { commit: head, code, derive: DERIVE_VERSION, trials, measure: !dry, rules: rules ?? "" }, dir = values.parts;
const units = every.flatMap((d, deck) => { const cards = cardsOf(d); return [undefined, ...piecesOf(gamesOf(deck))].map((piece) => ({ deck, piece, cards, key: `${deck < real ? "" : "small/"}${d.id} ${piece === undefined ? "whole" : `from ${piece.from}`}` })); });
const want = new Map(units.map((u) => [u.key, u.cards])), parts = (d: string): ReturnType<typeof readParts<Row>> => readParts<Row>(filesOf(d), want, stamp), had = dir === undefined ? undefined : parts(dir);
if (had !== undefined) { const why = had.problems.length > 0 || values.join === true ? whole(had) : undefined; if (why !== undefined) refuse(`the parts of ${dir} make no verdict: ${why}`); console.log(`parts: ${had.rows.size} of ${units.length} pieces are there`); }
const until = seconds === undefined ? undefined : Date.now() + seconds * 1000;
// Whole decks first: they are the longest, and a run that ends with one waits for it.
const items = units.filter((u) => had?.rows.has(u.key) !== true).sort((a, b) => Number(a.piece !== undefined) - Number(b.piece !== undefined)).map((u): Item => ({ deck: u.deck, key: u.key, trials: gamesOf(u.deck), ...(u.piece === undefined ? {} : { piece: u.piece }), ...(digests === undefined ? {} : { against: digests[every[u.deck]!.id]! }), ...(dir === undefined ? {} : { part: { dir, stamp, cards: u.cards } }), ...(until === undefined ? {} : { until }) }));
const t0 = performance.now();
let byKey = new Map<string, Row>();
if (items.length > 0) {
  setFlagsFromString("--max-old-space-size=2560");
  const pool = createPool<Item, Reply>(new URL("./sim-cycling-compare-worker.ts", import.meta.url), { workers });
  try { await pool.broadcast(every); for (const { key, row } of await pool.map(items)) if (row !== undefined) byKey.set(key, row); } finally { await pool.close(); }
}
if (dir !== undefined) {
  const done = parts(dir);
  if (done.problems.length === 0 && done.missing.length > 0 && until !== undefined) { console.log(`NOT DONE: ${done.missing.length} of ${units.length} pieces are left; run it again. wall ${Math.round((performance.now() - t0) / 1000)} s`); process.exit(3); }
  const why = whole(done);
  if (why !== undefined) refuse(`the parts of ${dir} make no verdict: ${why}`);
  byKey = done.rows;
}
const joined = every.map((_, i): CyclingDeck => { const rows = units.filter((u) => u.deck === i).map((u) => byKey.get(u.key)!); return joinDeck((rows[0] as { whole: WholeRow }).whole, rows.slice(1).map((r) => (r as { piece: PieceRow }).piece)); }), played = joined.slice(0, real);
if (digests !== undefined) for (const d of played) for (const a of ["greedy off", "greedy on", "hold-up off", "hold-up on"]) if (d.digests[a] !== digests[d.deck]?.[a]) { d.faults.replay.n++; d.faults.replay.first.push(`${a}, whole`); }
const { markdown, json, pass } = reportOf({ decks: played, small: joined.slice(real), trials, dry, full: real === REGISTERED.decks, rules, port, commit: describe.endsWith("-dirty") ? `${head}-dirty` : head, code, derive: DERIVE_VERSION, rows: from, shares: passed?.shares });
if (dir !== undefined && !dry && "withheld" in json) { dropParts(dir); console.log(`the parts of ${dir} are deleted: they hold figures, and the run is not sound`); }
for (const line of markdown) console.log(line);
const lost = writeEach([[values.json, () => JSON.stringify(json, null, 1)], [values.md, () => `${markdown.join("\n")}\n`]]);
if (!dry && "measured" in json && lost.length === 0) writeFileSync(record!, `${JSON.stringify([...before, { date: new Date().toISOString().slice(0, 10), commit: head, rules: rules!, digests: played_ }], null, 1)}\n`);
for (const x of lost) console.error(`NOT WRITTEN: ${x}`);
const time = [...played].sort((a, b) => b.ms - a.ms), worker = joined.reduce((n, r) => n + r.ms, 0) / 1000;
console.log(`wall ${Math.round((performance.now() - t0) / 1000)} s on ${workers} workers (this run); worker time ${worker.toFixed(1)} s, all runs; most: ${time.slice(0, 5).map((d) => `${d.deck} ${(d.ms / 1000).toFixed(1)} s, its longest piece ${(d.longest / 1000).toFixed(1)}`).join("; ")}; ${pass ? "PASS" : "FAIL"}${dry ? " (a dry run)" : " (of R1 to R6; R7 is not asked here)"}`);
process.exit(pass && lost.length === 0 ? 0 : 1);
