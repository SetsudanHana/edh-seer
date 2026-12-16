/** Writes one page file per Commander precon, plus an index, for `/precons/<slug>` (Precon mockup,
 *  2026-09-27). Each page is the precon's own report, cut down to what the page shows
 *  (`lib/precon-page.ts`), computed by the SAME code the report runs in a browser: the analysis.
 *
 *  Run after `build-static` (it reads the card shards it wrote) and before `assemble-deploy`:
 *
 *    npx tsx packages/web/scripts/build-precons.mts [--static static-out] [--precons packages/data/precons.json]
 *
 *  `--sim` also runs the no-opponents pair for every precon through the SIM CACHE (`precon-sim-cache.mts`, unit 4.7) and prints hits, misses and time. The cache lives OUTSIDE `static-out`
 *  (`build-static` wipes it): `--sim-cache <dir>`, else `$EDH_SEER_SIM_CACHE`, else `~/.cache/edh-seer/precon-sim`. UNIT 4.8b: it then writes `<slug>.sim.json` (`edh-seer.sim/1`, `toSimJsonV1`)
 *  beside each page, from the cached pair. THOSE FILES ARE NOT DEPLOYED UNDER INERT SEATS (owner, survey 2): a plain `build:precons` (no `--sim`) writes none and sheds any an earlier `--sim` run left (the stamp
 *  records the sim graph hash, and a stamp with one is never "current" for a plain run), and `assemble-deploy` refuses any it finds whose `"opponents"` is `"inert"` (`check-sim-deploy.mjs`).
 *  `--sim` also skips the "pages are current" shortcut; `--sim-only` runs the step and stops, writing nothing into `static-out`. Misses run on worker threads (`--sim-workers N`, default every core but one).
 *
 *  `--static` may also be a URL (`https://edhseer.cards/static`) with `--out <dir>`, to try the
 *  pages against a deployed corpus. An explicit `--out` writes the files flat into that directory and
 *  nothing else.
 *
 *  THE PAGES' URL IS THEIR BYTES (#1121). Locally they are built into `<version>/precons/.staging`,
 *  and a clean run renames that to `<version>/precons/p-<hash of the output>`, which `manifest.json`
 *  names as `precons`. `<version>` hashes the DATA, so an engine-only change rebuilds the pages
 *  under the same version, and `/static/v-*` is served immutable for a year and cached first by the
 *  service worker: a fixed URL would keep the old bytes in every returning browser. Same principle
 *  as the shards; the manifest is the one revalidated file. The build stamp only decides whether to
 *  rebuild. A failed or `--only` run promotes nothing and leaves the manifest as it was: on the last
 *  good directory if one exists, but `build-static` wipes `static-out` (and rewrites the manifest as
 *  `{version}`), so straight after it there is none. A local failure therefore exits non-zero, so the
 *  `npm run deploy` chain stops rather than shipping a site with no precon pages. */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { normalizeName } from "@edh-seer/data/names";
import { parseCommanderBox, parseDecklistSections } from "@edh-seer/data/sections";
import { buildDeckCards } from "@edh-seer/matcher/deck-cards";
import { resolveDeck } from "@edh-seer/matcher/orchestrate";
import { preconDecklist, type Precon } from "@edh-seer/data/precons";
import { slugOf } from "@edh-seer/matcher/slug";
import { analyzeDeckStatic } from "../client/src/api.static.ts";
import { preconPage, type PreconPage } from "../client/src/lib/precon-page.ts";
import { lookupOf } from "../client/src/lib/analysis-lookup.ts";
import { encodeShare, shareUrl } from "../client/src/lib/share-link.ts";
import { preconSuggestions } from "../client/src/lib/precon-suggest-build.ts";
import { StaticLookup } from "@edh-seer/matcher/static-lookup";
import type { SimJob } from "./precon-sim-cache.mts";
import type { SimWork } from "./precon-sim-worker.mts";

const arg = (name: string, fallback?: string) => { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : fallback; };
const repo = resolve(import.meta.dirname, "..", "..", "..");
const source = arg("--static", join(repo, "static-out"))!;
const preconsPath = arg("--precons", join(repo, "packages", "data", "precons.json"))!;
const onlyIdx = arg("--only");
const simOnly = process.argv.includes("--sim-only");
const wantSim = simOnly || process.argv.includes("--sim");

// A DIRECTORY IS SERVED AS IF IT WERE THE SITE: the same URLs `StaticLookup` asks a host for.
const remote = /^https?:\/\//.test(source);
const baseUrl = remote ? source.replace(/\/$/, "") : "http://static.local";
const fetchImpl: typeof fetch = remote ? fetch : (async (input: string | URL | Request) => {
  const path = join(source, new URL(String(input)).pathname);
  if (!existsSync(path)) return new Response("not found", { status: 404 });
  return new Response(readFileSync(path), { headers: { "content-type": "application/json" } });
}) as typeof fetch;

const version = (await (await fetchImpl(`${baseUrl}/manifest.json`)).json() as { version: string }).version;
const explicitOut = arg("--out");
const preconsRoot = join(source, version, "precons");
const stagingDir = join(preconsRoot, ".staging");
const outDir = explicitOut ?? stagingDir;
const manifestPath = join(source, "manifest.json");
/** Point the manifest at a precon directory, keeping every other key (`build-static` writes `{version}` only). */
const pointManifest = (dir: string) => {
  const m = JSON.parse(readFileSync(manifestPath, "utf8")) as Record<string, unknown>;
  writeFileSync(manifestPath, JSON.stringify({ ...m, precons: dir }));
};

// SKIP WHEN NOTHING THE PAGES READ HAS CHANGED (P5, docs/plans/2026-10-04-precon-build-time.md): a
// UI-only deploy used to pay the whole ~16-minute build. The manifest version covers the DATA but
// not the code (a matcher-only change keeps it), so the stamp is the version plus every file this
// script imports, found by esbuild's import graph rather than a hand list that would go stale. The
// pages' code runs in a browser, so every input is an import; precons.json is read by fs and the
// lockfile pins the dependencies. A failed precon writes no stamp, so the next run retries.
const stampPath = join(explicitOut ?? preconsRoot, "build-stamp.json");
// A SIM RUN'S PAGES HOLD `.sim.json` FILES, A PLAIN RUN'S DO NOT (unit 4.8b): the stamp the `--sim` run leaves carries `sim` (the sim graph hash), and a plain run never takes such a directory as current, so
// `npm run deploy` (no `--sim`) always ends on pages with no sim file. The sim's 78-module graph is NOT in `inputs`: a sim-graph edit must not rebuild the pages of a plain run, and a `--sim` run never skips.
const inputs = Object.keys((await build({
  entryPoints: [fileURLToPath(import.meta.url)], bundle: true, write: false, metafile: true,
  platform: "node", format: "esm", logLevel: "silent", absWorkingDir: repo,
})).metafile.inputs).filter((p) => !p.includes("node_modules")).concat(relative(repo, preconsPath), "package-lock.json").sort();
const hash = createHash("sha256").update(version);
for (const p of inputs) hash.update(p).update(readFileSync(join(repo, p)));
const stamp = hash.digest("hex");
if (!onlyIdx && !wantSim && !process.argv.includes("--force") && existsSync(stampPath)) {
  const saved = JSON.parse(readFileSync(stampPath, "utf8")) as { stamp?: string; dir?: string; sim?: string };
  const dir = explicitOut ? "" : saved.dir;
  const index = explicitOut ? join(explicitOut, "index.json") : dir && join(preconsRoot, dir, "index.json");
  if (saved.stamp === stamp && saved.sim === undefined && (explicitOut || dir) && index && existsSync(index)) {
    // The manifest may have been rewritten without wiping this directory (by hand): put the pointer
    // back. After `build-static` the directory and the stamp are gone too, so this path is not taken.
    if (dir) pointManifest(dir);
    console.log(`precon pages in ${explicitOut ?? join(preconsRoot, dir!)} are current (${inputs.length} inputs unchanged): skipped, --force to rebuild`);
    process.exit(0);
  }
}
if (!simOnly) {
  rmSync(stampPath, { force: true }); // a run that dies, or an `--only` one, leaves no stamp to trust
  if (!explicitOut) rmSync(stagingDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
}

// ONE LOOKUP FOR THE WHOLE BUILD: which card names have a page.
const lookup = new StaticLookup(baseUrl, fetchImpl);
const precons = (JSON.parse(readFileSync(preconsPath, "utf8")) as Precon[]).filter((p) => !onlyIdx || p.name === onlyIdx);
const pagedIndex = await lookup.nameIndex();
const paged = { names: new Set(pagedIndex.map((e) => e.name)), slugs: new Set(pagedIndex.map((e) => e.slug)) };
if (paged.names.size === 0) throw new Error("name-index.json is empty: every card would read as having no page");
/** THE SET IN THE SLUG: a deck name is reprinted across products ("Draconic Domination"). */
const assignSlug = (p: Precon, taken: Set<string>): string => {
  let slug = slugOf(`${p.name} ${p.setName}`);
  for (let n = 2; taken.has(slug); n++) slug = `${slugOf(`${p.name} ${p.setName}`)}-${n}`;
  taken.add(slug);
  return slug;
};
const taken = new Set<string>();
const index: Pick<PreconPage, "slug" | "name" | "setCode" | "setName" | "releaseDate" | "commanders" | "identity" | "theme">[] = [];
// THE SIM STEP (unit 4.7, `--sim`): the no-opponents pair of every precon, through the cache. The decks are resolved here the way `analyzeDecklist` resolves them (`resolveDecklist`), from the
// same lookup, so the records the key hashes are the ones the report reads. The results are held; the page loop below writes each precon's `<slug>.sim.json` beside its page (unit 4.8b).
const simFiles = new Map<string, string>();
let simGraphHash: string | undefined;
if (wantSim) {
  // LOADED BY A VARIABLE SPECIFIER, NOT SEEN BY THE STAMP: esbuild follows a literal `import("./x")` into the page stamp's graph but leaves this one alone, so the sim's 78-module graph and
  // `@edh-seer/data/parallel` do not make an unrelated edit rebuild the pages. The sim's own bytes are in the cache key (`simGraph`). UNIT 4.8b: the pages do not EMBED the pair (the edge reads `<slug>.sim.json` beside the page), so the module graph joins the stamp only as `sim: graph.hash`, written by a `--sim` run: see `stampPath` above.
  const cacheModule = "./precon-sim-cache.mts", parallelModule = "@edh-seer/data/parallel";
  const { defaultCacheDir, preconSimBatch, simGraph, simJsonBytes, SIM_TRIALS, SIM_TURNS } = await import(cacheModule) as typeof import("./precon-sim-cache.mts");
  const { createPool } = await import(parallelModule) as typeof import("@edh-seer/data/parallel");
  const t0 = performance.now();
  const cacheDir = resolve(arg("--sim-cache") ?? defaultCacheDir());
  if (!remote && (cacheDir + "/").startsWith(resolve(source) + "/")) throw new Error(`--sim-cache ${cacheDir} is inside ${source}, which build-static wipes`);
  // THE CENSUS VERDICTS (E5c, owner 2026-12-16): the build has Mongo, so it reads each card's stored clause record as E0's `engine-census.ts` does (`censusOf` + `readCensusRecords`) and passes
  // the verdict to the sim. The sim never reads Mongo. They join the cache key (`SimJob.clauseReads`).
  // Variable specifiers again: the stamp does not follow them (the sim's bytes are in the cache key, the verdicts too).
  const dataModule = "@edh-seer/data", taggerModule = "@edh-seer/tagger", censusModule = "@edh-seer/matcher/sim-clause-census";
  const { connect, loadConfig } = await import(dataModule) as typeof import("@edh-seer/data");
  const { readCensusRecords } = await import(taggerModule) as typeof import("@edh-seer/tagger");
  const { classifyWith } = await import(censusModule) as typeof import("@edh-seer/matcher/sim-clause-census");
  const store = await connect(loadConfig());
  const readsOf = async (cards: Awaited<ReturnType<typeof buildDeckCards>>): Promise<Map<string, import("@edh-seer/matcher/sim-clause-census").CardCensus>> => {
    const ids = new Map<string, string>();
    for (const dc of cards) { const doc = await lookup.findByName(normalizeName(dc.card.name)); if (doc) ids.set(dc.card.name, doc._id); }
    const recs = await readCensusRecords(store.db as never, [...new Set(ids.values())]);
    return new Map([...ids].map(([name, id]) => [name, classifyWith(cards.find((dc) => dc.card.name === name)!.card, (recs.get(id) ?? {}) as never)] as const));
  };
  const jobs: SimJob[] = [];
  const slugs = new Set<string>();
  for (const p of precons) {
    const sections = parseDecklistSections(preconDecklist(p));
    const commanderNames = parseCommanderBox(p.commanders.join("\n"));
    await lookup.prefetch([...commanderNames, ...sections.deck].map(normalizeName));
    const r = await resolveDeck(commanderNames, sections.deck, lookup, []);
    if (r.missing.length > 0) throw new Error(`${p.name}: ${r.missing.length} card(s) did not resolve for the sim: ${r.missing.slice(0, 5).join(", ")}`);
    const cards = await buildDeckCards(r.cards, lookup, lookup);
    const cmd = new Set(r.commanderResolved);
    jobs.push({ slug: assignSlug(p, slugs), commanders: cards.filter((dc) => cmd.has(dc.card.name)), library: cards.filter((dc) => !cmd.has(dc.card.name)), clauseReads: await readsOf(cards) });
  }
  await store.close();
  const graph = await simGraph(repo);
  if (graph.externals.length > 0) throw new Error(`the sim's import graph reaches ${graph.externals.join(", ")}: a runtime read the cache key does not cover`);
  const workers = Number(arg("--sim-workers") ?? 0) || undefined;
  // One pool for the whole step; the misses go to it in chunks, each written to the cache as it lands.
  let pool: ReturnType<typeof createPool<number, string>> | undefined;
  const sims = await preconSimBatch(jobs, {
    cacheDir, graphHash: graph.hash, chunk: 24,
    computeMisses: async (todo, trials, turns) => {
      pool ??= createPool<number, string>(new URL("./precon-sim-worker.mts", import.meta.url), { workers });
      await pool.broadcast({ jobs: todo, trials, turns } satisfies SimWork);
      return pool.map(todo.map((_, i) => i));
    },
    onProgress: (done, total) => console.log(`sim: ${done}/${total} misses written, ${Math.round((performance.now() - t0) / 1000)} s`),
  });
  await pool?.close();
  simGraphHash = graph.hash;
  sims.forEach((o, i) => simFiles.set(o.slug, simJsonBytes(jobs[i]!, o.bytes, graph.hash)));
  const hits = sims.filter((o) => o.hit).length;
  console.log(`sim.json: ${simFiles.size} files, engine ${simGraphHash.slice(0, 12)}`);
  console.log(`sim: ${sims.length} precons at ${SIM_TRIALS} trials, T1-T${SIM_TURNS}, both arms | ${hits} hits, ${sims.length - hits} misses | graph ${graph.files} files, ${graph.bytes} bytes | cache ${cacheDir} | ${Math.round(performance.now() - t0)} ms`);
}
if (simOnly) process.exit(0);
let failed = 0;
/** Pages written WITHOUT a suggestion block (#1921 review): `preconSuggestions` answers null for a commander outside the name index, a `deckOf` refusal, an artifact
 *  with no or a mismatched `suggest-facts.json`, or no matrix; zero groups also leaves the field off. Said per line and counted at the end, never silent. */
let noBlock = 0;
for (const p of precons) {
  const slug = assignSlug(p, taken);
  try {
    const data = await analyzeDeckStatic(preconDecklist(p), p.commanders.join("\n"), baseUrl, fetchImpl);
    // THE MAP'S DATA (#1937) comes from the lookup this analysis used. With none there is no page: this precon fails, and nothing is promoted.
    const used = lookupOf(data);
    if (!used) throw new Error(`${p.name}: the analysis left no lookup, so the map's data cannot be built`);
    const page = preconPage({ slug, name: p.name, setCode: p.setCode, setName: p.setName, releaseDate: p.releaseDate, commanders: p.commanders }, data, used);
    // THE SUGGESTION BLOCK (#1921): `suggestAll` over the static matrix, by name, with the plan of THIS analysis (`report.axis`). Absent on an artifact without `suggest-facts.json`.
    const suggestions = await preconSuggestions(lookup, data, p.commanders);
    if (suggestions && suggestions.length > 0) page.suggestions = suggestions;
    else noBlock++;
    // NO LINK TO A PAGE THAT DOES NOT EXIST (#1003 review): only a substantive card has one, so a
    // basic, a shock land or Command Tower is named as text. Checked by name and by slug, as a
    // double-faced card is indexed by its whole name.
    const unpaged = [...new Set(p.cards.map((c) => c.name))].filter((n) => !paged.names.has(n) && !paged.slugs.has(slugOf(n))).sort();
    if (unpaged.length) page.unpaged = unpaged;
    // THE FULL REPORT IS ONE LINK AWAY, the same link "Copy link" makes, so it opens the list ready to edit.
    const payload = await encodeShare({ commanders: p.commanders.join("\n"), decklist: p.cards.map((c) => `${c.count} ${c.name}`).join("\n") });
    if (payload) page.report = shareUrl("", "/", payload);
    writeFileSync(join(outDir, `${slug}.json`), JSON.stringify(page));
    const simBytes = simFiles.get(slug);
    if (simBytes !== undefined) writeFileSync(join(outDir, `${slug}.sim.json`), simBytes);
    index.push({ slug, name: p.name, setCode: p.setCode, setName: p.setName, releaseDate: p.releaseDate, commanders: p.commanders, identity: page.identity, theme: page.theme });
    // A NAME THAT DID NOT RESOLVE IS A CARD THE PAGE SILENTLY LACKS (a meld card listed with its
    // back did, 2026-09-27): said on every line, so the log shows it.
    console.log(`${slug}: ${page.decklist.reduce((n, g) => n + g.cards.length, 0)} cards${page.suggestions ? "" : " | no suggestions"}${data.missing.length ? ` | UNRESOLVED ${data.missing.join("; ")}` : ""}`);
  } catch (err) {
    failed++;
    console.warn(`${slug}: failed`, err);
  }
}
writeFileSync(join(outDir, "index.json"), JSON.stringify(index));
console.log(`suggestion blocks: ${index.length - noBlock} of ${index.length} pages${noBlock ? `, ${noBlock} without one (see "| no suggestions" above)` : ""}`);
if (explicitOut) {
  if (!onlyIdx && !failed) writeFileSync(stampPath, JSON.stringify({ stamp, ...(simGraphHash ? { sim: simGraphHash } : {}) }));
  console.log(`${index.length} precon pages in ${outDir}${failed ? `, ${failed} failed` : ""}`);
} else if (failed || onlyIdx) {
  // NOT PROMOTED: the manifest keeps pointing at the last good directory, which is left alone.
  console.log(`${index.length} precon pages in ${outDir}${failed ? `, ${failed} failed` : ""}: staging kept for inspection, manifest and live pages untouched`);
  if (failed) {
    console.error(`${failed} precon page(s) failed: nothing promoted, and with no earlier build the site would ship without precon pages. Exiting non-zero.`);
    process.exitCode = 1;
  }
} else {
  // NAME THEN BYTES, SORTED (as `build-static` hashes its shards), so two files swapping contents is a different directory.
  const h = createHash("sha256");
  for (const f of readdirSync(stagingDir).sort()) h.update(f).update(readFileSync(join(stagingDir, f)));
  const dir = `p-${h.digest("hex").slice(0, 12)}`;
  rmSync(join(preconsRoot, dir), { recursive: true, force: true });
  renameSync(stagingDir, join(preconsRoot, dir));
  // ONE DIRECTORY SURVIVES: the previous flat layout's files and older `p-*` directories go.
  for (const e of readdirSync(preconsRoot)) if (e !== dir && e !== "build-stamp.json") rmSync(join(preconsRoot, e), { recursive: true, force: true });
  writeFileSync(stampPath, JSON.stringify({ stamp, dir, ...(simGraphHash ? { sim: simGraphHash } : {}) }));
  pointManifest(dir);
  console.log(`${index.length} precon pages in ${join(preconsRoot, dir)}, manifest points at ${dir}`);
}
