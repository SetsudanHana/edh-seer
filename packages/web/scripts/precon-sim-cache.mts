/** THE PRECON BUILD'S SIM CACHE (rebuild unit 4.7, #1989; spec 2026-11-18 §7a "Build mechanics", owner ruling O6).
 *
 *  Per precon, the no-opponents pair (`simulatePair`: greedy and hold-up, ONE seed) at `SIM_TRIALS` trials over T1-T`SIM_TURNS`, run through a cache that lives OUTSIDE `static-out`
 *  (`build-static` wipes that directory). UNIT 4.8b: it still holds the PAIR's bytes, now run with `payableShareBins: true` (`KEY_FORMAT` 3, so no format-2 entry is served); `simJsonBytes` writes the page's
 *  `<slug>.sim.json` from them at build time, so a change to `toSimJsonV1` needs no re-simulation. `preconSimCached` answers the pair's JSON BYTES and whether they came from the cache; a hit simulates nothing.
 *
 *  THE KEY (sha256, first 32 hex digits) is the canonical JSON of:
 *   (a) `graph`    -- the bytes of `SIM_HARNESS` (this module, which builds the call and the bytes, and the worker) and of every module the sim reaches (`simGraph`: esbuild's import graph from `sim/entry.ts` AND `sim/held-answers.ts`, the module that decides `answers` and
 *                     `protection`, which the entry takes as input and so does not import). Static JSON imports are inputs of that graph, so they are in it.
 *   (b) `records`  -- the precon's resolved DeckCards (the card as the sim reads it, with its tags), commanders then library in canonical order, `deriveVersion`, `normalizeVersion` and
 *                     `schemaVersion` stripped at any depth: a DERIVE bump that changes no card's content hits.
 *   (c) runtime data files -- NONE: the graph holds no Node builtin (`SimGraph.externals` is empty and `precon-sim-cache.test.ts` fails if one appears). A module that reads a file at
 *                     runtime would import `node:fs`; when one does, its file must join the key here.
 *   (d) `arms`, (e) `seed` (the entry's own: FNV-1a of the canonical decklist) and its `text`, (f) `trials`, and `turns`.
 *   (g) `reads`   -- the census verdict of every card of the deck (`SimJob.clauseReads`, E5c): it is computed from Mongo's stored clause records, which the DeckCards do not hold, so it joins the key
 *                     whole (sorted by card name). A different verdict is different `unhandled` bytes; a cache hit never serves another verdict's.
 *  An entry is `<slug>@<key>.sim`: a header line (`{"format","key","sha256","length"}`) then the pair's bytes. It is read back only when the key, the length and the digest all agree;
 *  anything else is a miss. It is written to a temporary name and renamed, so a reader never sees half a file; a write also drops the slug's older entries, so the directory stays one
 *  entry per precon. */
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { build } from "esbuild";
import { canonicalDeck, seedOfText, simulatePair } from "@edh-seer/matcher/sim-entry";
import { answerNames } from "@edh-seer/matcher/sim-held-answers";
import type { DeckCard } from "@edh-seer/matcher/types";
import type { CardCensus } from "@edh-seer/matcher/sim-clause-census";
import { recordsHash, toSimJsonV1 } from "@edh-seer/matcher/sim-json";

export const SIM_TRIALS = 2000;
/** Full games, T1-T10 (#2034, owner ruling 2026-12-15: the brackets set a deck up by about turn 9, so T11-T15 simulate a finished game). The sim is causal, so T1-T10 equal the first ten turns of a T15 run (measured on 277 decks). */
export const SIM_TURNS = 10;
export const SIM_ARMS: readonly string[] = ["greedy", "holdUp"];
/** The modules the sim is built from. `held-answers.ts` is outside `entry.ts`'s own graph (`transcendental.test.ts`) but its output is an input of every run. */
export const SIM_ENTRIES: readonly string[] = ["packages/matcher/src/sim/entry.ts", "packages/matcher/src/sim/held-answers.ts"];
/** The code that is not in the sim's import graph but decides its bytes: `simulateBytes` (the options, the `answerNames` input, the stringify) lives here, and the worker runs it. Their bytes join the graph hash. */
export const SIM_HARNESS: readonly string[] = ["packages/web/scripts/precon-sim-cache.mts", "packages/web/scripts/precon-sim-worker.mts"];
/** Written by a derive or a normalize, never read by the sim. */
export const STRIPPED_KEYS: ReadonlySet<string> = new Set(["deriveVersion", "normalizeVersion", "schemaVersion"]);
/** Bumped when the key's own shape or the entry format changes, and when the CACHED CONTENT does: 3 (unit 4.8b) is a pair run with `payableShareBins: true`, which `toSimJsonV1` needs; a format-2 entry lacks the bins, so it must miss. */
const KEY_FORMAT = 3;

/** Where the cache lives unless told otherwise: outside the repo and outside `static-out`. */
export const defaultCacheDir = (): string => process.env.EDH_SEER_SIM_CACHE ?? join(process.env.XDG_CACHE_HOME ?? join(homedir(), ".cache"), "edh-seer", "precon-sim");

/** JSON with every object's keys sorted and `STRIPPED_KEYS` left out at any depth; `undefined` members vanish as `JSON.stringify` drops them. */
export function canonicalJson(value: unknown): string {
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") {
      const out: Record<string, unknown> = {};
      for (const k of Object.keys(v).sort()) if (!STRIPPED_KEYS.has(k)) out[k] = walk((v as Record<string, unknown>)[k]);
      return out;
    }
    return v;
  };
  return JSON.stringify(walk(value));
}

export interface SimGraph { hash: string; files: number; /** The graph's modules, repo-relative, sorted. */ paths: string[]; bytes: number; /** Node builtins or packages the graph leaves external: each is a runtime read the key does not cover. */ externals: string[] }

/** The bytes of every module `entries` transitively import, hashed with their repo-relative paths, then the bytes of the `harness` files (`files` and `bytes` count the graph alone). */
export async function simGraph(repo: string, entries: readonly string[] = SIM_ENTRIES, harness: readonly string[] = SIM_HARNESS): Promise<SimGraph> {
  const { metafile } = await build({
    entryPoints: [...entries], bundle: true, write: false, outdir: "out", metafile: true, platform: "node", format: "esm", logLevel: "silent", absWorkingDir: repo,
  });
  const inputs = Object.keys(metafile.inputs).sort();
  const hash = createHash("sha256");
  let bytes = 0;
  for (const p of inputs) {
    const buf = readFileSync(join(repo, p));
    bytes += buf.length;
    hash.update(p).update("\0").update(String(buf.length)).update("\0").update(buf);
  }
  for (const p of harness) hash.update("harness\0").update(p).update("\0").update(readFileSync(join(repo, p)));
  const externals = [...new Set(Object.values(metafile.inputs).flatMap((i) => i.imports.filter((x) => x.external).map((x) => x.path)))].sort();
  return { hash: hash.digest("hex"), files: inputs.length, paths: inputs, bytes, externals };
}

export interface SimJob {
  slug: string; commanders: readonly DeckCard[]; library: readonly DeckCard[];
  /** E5c: the census verdict of each card by name (with the stored clause records, as E0 reads them), computed by the build from Mongo. Absent: the sim runs without `unhandled`. */
  clauseReads?: ReadonlyMap<string, CardCensus>;
}

export interface SimConfig {
  cacheDir: string;
  /** `simGraph(...).hash`. */
  graphHash: string;
  trials?: number;
  turns?: number;
  arms?: readonly string[];
  /** Test hook: another seed rule. */
  seedOf?: (text: string) => number;
  /** Test hook: the simulation, one job to the pair's bytes. */
  simulate?: (job: SimJob, trials: number, turns: number) => string;
  /** The misses of a batch, simulated together (a worker pool); answers one string per job, in order. Default: `simulate`, one after another. */
  computeMisses?: (jobs: SimJob[], trials: number, turns: number) => Promise<string[]>;
  /** Misses go to `computeMisses` this many at a time, and each chunk is written before the next starts: a run that dies keeps what it finished. Default: all at once. */
  chunk?: number;
  /** Called after each chunk is written: misses done, misses in all. */
  onProgress?: (done: number, total: number) => void;
}

export interface SimOutcome { slug: string; key: string; bytes: string; hit: boolean }

/** The pair's JSON bytes for one deck, as `simulatePair` returns them: both arms under the one canonical seed. `answers` and `protection` are the deck's own (`answerNames`), as every sim instrument takes them. */
export function simulateBytes(job: SimJob, trials: number = SIM_TRIALS, turns: number = SIM_TURNS): string {
  const c = canonicalDeck(job.commanders, job.library);
  const held = answerNames([...c.commanders, ...c.library]);
  return JSON.stringify(simulatePair(c.commanders, c.library, { trials, turns, answers: held.answers, protection: held.protection, payableShareBins: true, ...(job.clauseReads ? { clauseReads: job.clauseReads } : {}) }));
}

/** The 12 hex of the sim's module graph that `sim.json`'s `engine` carries: `simGraph(...).hash` (which already covers the harness), cut. */
export const engineOf = (graphHash: string): string => graphHash.slice(0, 12);

/** UNIT 4.8b: the page's `<slug>.sim.json` bytes from the cached PAIR bytes. The cache keeps the pair, not this: `toSimJsonV1` is not in the sim's import graph, so a change to the writer takes effect on the next build with no 8-minute re-simulation,
 *  while a cache of the output would serve the old writer's bytes under a key that did not move. `meta.records` is `recordsHash` of the job's cards, a function of what the key already holds. Compact JSON, a trailing newline-free string. */
export function simJsonBytes(job: Pick<SimJob, "commanders" | "library">, pairBytes: string, graphHash: string): string {
  return JSON.stringify(toSimJsonV1(JSON.parse(pairBytes), { engine: engineOf(graphHash), records: recordsHash(job.commanders, job.library) }));
}

export function simKey(job: SimJob, cfg: Pick<SimConfig, "graphHash" | "trials" | "turns" | "arms" | "seedOf">): string {
  const c = canonicalDeck(job.commanders, job.library);
  const seed = (cfg.seedOf ?? seedOfText)(c.text);
  const body = canonicalJson({
    format: KEY_FORMAT, graph: cfg.graphHash, arms: cfg.arms ?? SIM_ARMS, seed, text: c.text, trials: cfg.trials ?? SIM_TRIALS, turns: cfg.turns ?? SIM_TURNS,
    commanders: c.commanders, library: c.library,
    reads: job.clauseReads ? [...job.clauseReads].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)) : null,
  });
  return createHash("sha256").update(body).digest("hex").slice(0, 32);
}

const entryPath = (dir: string, slug: string, key: string): string => join(dir, `${slug}@${key}.sim`);
const sha = (s: string): string => createHash("sha256").update(s).digest("hex");

/** The cached bytes, or null: absent, torn, or not the entry for this key. */
export function readEntry(dir: string, slug: string, key: string): string | null {
  let raw: string;
  try { raw = readFileSync(entryPath(dir, slug, key), "utf8"); } catch { return null; }
  const nl = raw.indexOf("\n");
  if (nl < 0) return null;
  try {
    const h = JSON.parse(raw.slice(0, nl)) as { format?: number; key?: string; sha256?: string; length?: number };
    const body = raw.slice(nl + 1);
    return h.format === KEY_FORMAT && h.key === key && h.length === body.length && h.sha256 === sha(body) ? body : null;
  } catch { return null; }
}

/** Temporary name, then rename: a reader sees the old entry or the whole new one. Older entries of the slug go after it is in place. */
export function writeEntry(dir: string, slug: string, key: string, bytes: string): void {
  mkdirSync(dir, { recursive: true });
  const path = entryPath(dir, slug, key), tmp = `${path}.${process.pid}.${randomUUID()}.tmp`;
  try {
    writeFileSync(tmp, `${JSON.stringify({ format: KEY_FORMAT, key, sha256: sha(bytes), length: bytes.length })}\n${bytes}`);
    renameSync(tmp, path);
  } catch (err) { rmSync(tmp, { force: true }); throw err; }
  for (const f of readdirSync(dir)) if (f.startsWith(`${slug}@`) && f.endsWith(".sim") && f !== `${slug}@${key}.sim`) rmSync(join(dir, f), { force: true });
}

/** Many precons through the cache: hits read, misses simulated together and written. Results in input order. */
export async function preconSimBatch(jobs: readonly SimJob[], cfg: SimConfig): Promise<SimOutcome[]> {
  const trials = cfg.trials ?? SIM_TRIALS, turns = cfg.turns ?? SIM_TURNS;
  const keys = jobs.map((j) => simKey(j, cfg));
  const out: (SimOutcome | undefined)[] = jobs.map((j, i) => {
    const bytes = readEntry(cfg.cacheDir, j.slug, keys[i]!);
    return bytes === null ? undefined : { slug: j.slug, key: keys[i]!, bytes, hit: true };
  });
  const missing = out.flatMap((o, i) => (o ? [] : [i]));
  if (missing.length > 0) {
    const sim = cfg.simulate ?? simulateBytes;
    const compute = cfg.computeMisses ?? (async (js: SimJob[], t: number, u: number) => js.map((j) => sim(j, t, u)));
    const size = Math.max(1, cfg.chunk ?? missing.length);
    for (let from = 0; from < missing.length; from += size) {
      const idx = missing.slice(from, from + size);
      const todo = idx.map((i) => jobs[i]!);
      const done = await compute(todo, trials, turns);
      if (done.length !== todo.length) throw new Error(`sim cache: ${todo.length} misses, ${done.length} results`);
      idx.forEach((i, n) => {
        writeEntry(cfg.cacheDir, jobs[i]!.slug, keys[i]!, done[n]!);
        out[i] = { slug: jobs[i]!.slug, key: keys[i]!, bytes: done[n]!, hit: false };
      });
      cfg.onProgress?.(from + idx.length, missing.length);
    }
  }
  return out as SimOutcome[];
}

/** One precon's pair bytes and whether the cache supplied them. */
export async function preconSimCached(job: SimJob, cfg: SimConfig): Promise<SimOutcome> {
  return (await preconSimBatch([job], cfg))[0]!;
}

