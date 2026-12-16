// @vitest-environment node
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import type { DeckCard } from "@edh-seer/matcher/types";
import { canonicalJson, preconSimBatch, preconSimCached, readEntry, simGraph, SIM_ENTRIES, SIM_HARNESS, SIM_TURNS, simulateBytes, type SimConfig, type SimJob } from "../../scripts/precon-sim-cache.mjs";

/** Mongo-free: a fake deck, a counting fake simulation, a scratch cache directory. */
const card = (name: string, extra: Record<string, unknown> = {}, tags: Record<string, unknown> | null = { tags: ["ramp"], deriveVersion: 611, normalizeVersion: 3, schemaVersion: 2 }): DeckCard =>
  ({ card: { name, manaValue: 2, ...extra }, tags } as unknown as DeckCard);
const job = (over: Partial<SimJob> = {}): SimJob => ({ slug: "deck", commanders: [card("Cmdr")], library: [card("Forest"), card("Forest"), card("Sol Ring")], ...over });

let dir: string;
let calls: number;
const base = (): SimConfig => ({ cacheDir: dir, graphHash: "g1", simulate: (j, t, u) => { calls++; return JSON.stringify({ n: j.library.length, t, u, call: "same" }); } });
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "sim-cache-")); calls = 0; });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

const misses = async (j: SimJob, cfg: SimConfig): Promise<boolean> => !(await preconSimCached(j, cfg)).hit;

/** #2034, owner ruling 2026-12-15 "Everything to T10": the product horizon is turn 10 (a bracket game is set up by about T9, so T11-T15 simulate a game that is over). */
test("the product sim horizon is turn 10", () => {
  expect(SIM_TURNS).toBe(10);
});

test("a second call is a hit that simulates nothing, and returns the bytes of the first", async () => {
  const a = await preconSimCached(job(), base());
  const b = await preconSimCached(job(), base());
  expect([a.hit, b.hit, calls]).toEqual([false, true, 1]);
  expect(b.bytes).toBe(a.bytes);
});

test("a DERIVE bump with no content change is a HIT; a changed tag is a MISS", async () => {
  await preconSimCached(job(), base());
  const bumped = job({ library: [card("Forest", {}, { tags: ["ramp"], deriveVersion: 612, normalizeVersion: 9, schemaVersion: 7, nested: { deep: { deriveVersion: 1 } } }), card("Forest"), card("Sol Ring")] });
  // the nested stripped key is new content only if it is NOT stripped: `nested` itself is content, so compare like with like
  const plain = job({ library: [card("Forest", {}, { tags: ["ramp"], deriveVersion: 612, normalizeVersion: 9, schemaVersion: 7 }), card("Forest"), card("Sol Ring")] });
  expect((await preconSimCached(plain, base())).hit).toBe(true);
  expect(await misses(bumped, base())).toBe(true);
  const retagged = job({ library: [card("Forest", {}, { tags: ["ramp", "fixing"] }), card("Forest"), card("Sol Ring")] });
  expect(await misses(retagged, base())).toBe(true);
});

test("the stripped keys go at any depth", () => {
  expect(canonicalJson({ a: { deriveVersion: 1, b: [{ normalizeVersion: 2, schemaVersion: 3, c: 1 }] }, z: 1 })).toBe(canonicalJson({ z: 1, a: { b: [{ c: 1 }] } }));
});

test("a commander retagged under the same name is a MISS", async () => {
  await preconSimCached(job(), base());
  const retagged = job({ commanders: [card("Cmdr", {}, { tags: ["ramp", "draw"] })] });
  expect(await misses(retagged, base())).toBe(true);
});

test("a card's printed content changing is a MISS", async () => {
  await preconSimCached(job(), base());
  expect(await misses(job({ library: [card("Forest"), card("Forest"), card("Sol Ring", { manaValue: 1 })] }), base())).toBe(true);
});

/** E5c (#1993): the census verdicts are a Mongo-sourced input of the bytes (`unhandled`, `needsOpponents`), so they are in the key. */
const reads = (cls = "benefit"): SimJob["clauseReads"] => new Map([["Sol Ring", { name: "Sol Ring", clauses: [{ id: 0, class: cls }] }], ["Forest", { name: "Forest", clauses: [] }]]) as unknown as SimJob["clauseReads"];

test("clauseReads: the same verdicts hit (whatever their insertion order); different verdicts, or none, miss", async () => {
  await preconSimCached(job({ clauseReads: reads() }), base());
  expect(await misses(job({ clauseReads: reads() }), base())).toBe(false);
  const rev = new Map([...reads()!].reverse());
  expect(await misses(job({ clauseReads: rev }), base())).toBe(false);
  expect(await misses(job({ clauseReads: reads("drawback") }), base())).toBe(true);
  await preconSimCached(job({ clauseReads: reads() }), base());
  expect(await misses(job(), base())).toBe(true);
});

test("a changed sim-graph hash is a MISS", async () => {
  await preconSimCached(job(), base());
  expect(await misses(job(), { ...base(), graphHash: "g2" })).toBe(true);
});

test("the trials, the turns and the arm set are each part of the key", async () => {
  // a miss rewrites the slug's entry, so each case primes its own directory state: the hit first, then each change on its own slug
  await preconSimCached(job(), base());
  expect(await misses(job(), base())).toBe(false);
  for (const [i, over] of ([{ trials: 1999 }, { turns: 14 }, { arms: ["greedy"] }] as Partial<SimConfig>[]).entries()) {
    await preconSimCached(job({ slug: `s${i}` }), base());
    expect(await misses(job({ slug: `s${i}` }), { ...base(), ...over })).toBe(true);
  }
});

test("the seed and the canonical list are part of the key; input order is not", async () => {
  await preconSimCached(job(), base());
  expect(await misses(job({ library: [card("Sol Ring"), card("Forest"), card("Forest")] }), base())).toBe(false);
  await preconSimCached(job({ slug: "s" }), base());
  expect(await misses(job({ slug: "s" }), { ...base(), seedOf: () => 7 })).toBe(true);
  await preconSimCached(job({ slug: "l" }), base());
  expect(await misses(job({ slug: "l", library: [card("Forest"), card("Sol Ring"), card("Island")] }), base())).toBe(true);
});

test("a truncated, altered or foreign entry is not served and is rewritten", async () => {
  const first = await preconSimCached(job(), base());
  const file = join(dir, readdirSync(dir).find((f) => f.endsWith(".sim"))!);
  const whole = readFileSync(file, "utf8");
  for (const bad of [whole.slice(0, whole.length - 5), whole.replace("same", "diff"), whole.slice(whole.indexOf("\n") + 1), "", whole.replace(first.key, "0".repeat(32))]) {
    writeFileSync(file, bad);
    expect(readEntry(dir, "deck", first.key)).toBeNull();
    const again = await preconSimCached(job(), base());
    expect(again.hit).toBe(false);
    expect(again.bytes).toBe(first.bytes);
    expect(readFileSync(file, "utf8")).toBe(whole);
  }
});

test("a write leaves no temporary file, and drops the slug's older entry only", async () => {
  await preconSimCached(job(), base());
  await preconSimCached(job({ slug: "other" }), base());
  await preconSimCached(job(), { ...base(), graphHash: "g2" });
  const names = readdirSync(dir).sort();
  expect(names.filter((n) => n.startsWith("deck@"))).toHaveLength(1);
  expect(names.filter((n) => n.startsWith("other@"))).toHaveLength(1);
  expect(names.some((n) => n.endsWith(".tmp"))).toBe(false);
});

test("a batch simulates its misses together, in order, and the hits not at all", async () => {
  await preconSimCached(job({ slug: "a" }), base());
  const seen: string[][] = [];
  const cfg: SimConfig = { ...base(), computeMisses: async (js) => { seen.push(js.map((j) => j.slug)); return js.map((j) => `{"s":"${j.slug}"}`); } };
  const out = await preconSimBatch([job({ slug: "b", library: [card("X")] }), job({ slug: "a" }), job({ slug: "c", library: [card("Y")] })], cfg);
  expect(seen).toEqual([["b", "c"]]);
  expect(out.map((o) => [o.slug, o.hit])).toEqual([["b", false], ["a", true], ["c", false]]);
  expect(out[0]!.bytes).toBe('{"s":"b"}');
});

test("an import graph's bytes are its hash: a changed module changes it, a touched-but-equal one does not", async () => {
  const repo = mkdtempSync(join(tmpdir(), "sim-graph-"));
  try {
    mkdirSync(join(repo, "m"));
    writeFileSync(join(repo, "m", "a.ts"), 'import { b } from "./b.js"; export const a = b + 1;');
    writeFileSync(join(repo, "m", "b.ts"), "export const b = 1;");
    const one = await simGraph(repo, ["m/a.ts"], []);
    writeFileSync(join(repo, "m", "b.ts"), "export const b = 1;");
    expect((await simGraph(repo, ["m/a.ts"], [])).hash).toBe(one.hash);
    writeFileSync(join(repo, "m", "b.ts"), "export const b = 2;");
    const two = await simGraph(repo, ["m/a.ts"], []);
    expect(two.hash).not.toBe(one.hash);
    expect([one.files, two.externals]).toEqual([2, []]);
    // the harness (the code that builds the call and the bytes around the sim) is in the hash too, though no module imports it
    writeFileSync(join(repo, "h.ts"), "export const x = 1;");
    const withH = await simGraph(repo, ["m/a.ts"], ["h.ts"]);
    expect(withH.hash).not.toBe(two.hash);
    expect(withH.files).toBe(two.files);
    writeFileSync(join(repo, "h.ts"), "export const x = 2;");
    expect((await simGraph(repo, ["m/a.ts"], ["h.ts"])).hash).not.toBe(withH.hash);
    writeFileSync(join(repo, "m", "c.ts"), 'import { readFileSync } from "node:fs"; export const c = () => readFileSync("x");');
    expect((await simGraph(repo, ["m/c.ts"], [])).externals).toEqual(["node:fs"]);
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test("THE SIM READS NO FILE AT RUNTIME: its real import graph holds no Node builtin (a module that does must join the key)", async () => {
  const g = await simGraph(join(import.meta.dirname, "..", "..", "..", ".."), SIM_ENTRIES);
  expect(g.externals).toEqual([]);
  expect(g.files).toBeGreaterThan(20);
  expect(g.paths).toContain("packages/matcher/src/sim/entry.ts");
  expect(g.paths).toContain("packages/matcher/src/sim/held-answers.ts");
});

test("the real graph hash covers the harness that builds the call: this module and the worker", async () => {
  const repo = join(import.meta.dirname, "..", "..", "..", "..");
  expect(SIM_HARNESS).toEqual(["packages/web/scripts/precon-sim-cache.mts", "packages/web/scripts/precon-sim-worker.mts"]);
  const withHarness = await simGraph(repo, SIM_ENTRIES);
  const without = await simGraph(repo, SIM_ENTRIES, []);
  expect(withHarness.hash).not.toBe(without.hash);
});

test("the real simulation is repeatable and the cached bytes are a fresh run's bytes", async () => {
  const deck = job({ commanders: [], library: [card("Forest", { typeLine: "Basic Land - Forest", oracleText: "{T}: Add {G}." })] });
  const real: SimConfig = { cacheDir: dir, graphHash: "g", trials: 20, turns: 3 };
  const cold = await preconSimCached(deck, real);
  const warm = await preconSimCached(deck, real);
  expect([cold.hit, warm.hit]).toEqual([false, true]);
  expect(warm.bytes).toBe(cold.bytes);
  expect(simulateBytes(deck, 20, 3)).toBe(cold.bytes);
});
