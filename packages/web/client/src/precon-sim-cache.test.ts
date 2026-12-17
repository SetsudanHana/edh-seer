// @vitest-environment node
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import type { DeckCard } from "@edh-seer/matcher/types";
import { shippedTags } from "@edh-seer/matcher/build-static-core";
import goldfish from "../../../matcher/src/fixtures/goldfish-cards.json" with { type: "json" };
import { canonicalJson, KEY_FORMAT, preconSimBatch, preconSimCached, readEntry, simGraph, simJsonBytes, simKey, SIM_ENTRIES, SIM_HARNESS, SIM_TURNS, simulateBytes, type SimConfig, type SimJob } from "../../scripts/precon-sim-cache.mjs";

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

/** E5c-2: the not-run rows come from each card's own units, which ride in the DeckCards (and so in the `records` part of the key); there is no census part. A changed unit is a MISS. */
test("a card's units changing is a MISS (they are in the key through the DeckCards); no census input remains", async () => {
  const withUnits = (read: unknown): DeckCard => card("Sol Ring", {}, { tags: ["ramp"], units: [{ clause: 1, kind: "activated", steps: [], read }] });
  const a = job({ library: [card("Forest"), withUnits({ complete: true, unread: [] })] });
  await preconSimCached(a, base());
  expect(await misses(job({ library: [card("Forest"), withUnits({ complete: true, unread: [] })] }), base())).toBe(false);
  expect(await misses(job({ library: [card("Forest"), withUnits({ complete: false, unread: ["unit: no step"] })] }), base())).toBe(true);
  expect("clauseReads" in a).toBe(false);
});

test("KEY_FORMAT 4: an entry written in the old format 3 under the current key is never served", async () => {
  const j = job();
  const key = simKey(j, base());
  const bytes = JSON.stringify({ n: 3, old: "format 3: rows from the stored-record census" });
  const sha = createHash("sha256").update(bytes).digest("hex");
  writeFileSync(join(dir, `deck@${key}.sim`), `${JSON.stringify({ format: 3, key, sha256: sha, length: bytes.length })}\n${bytes}`);
  expect(KEY_FORMAT).toBe(4);
  expect(readEntry(dir, "deck", key)).toBeNull();
  const r = await preconSimCached(j, base());
  expect(r.hit).toBe(false);
  expect(r.bytes).not.toBe(bytes);
  expect(readEntry(dir, "deck", key)).toBe(r.bytes);
});

/** THE SEED OF 4.9's GATE (E5c-2): the build's path and a Worker-shaped call give identical `sim.json` bytes with no Mongo. The build resolves DeckCards from a `StaticLookup` (the shipped shards: `shippedTags`, JSON, no `unclaimed`); the Worker does the same
 *  from the same shards. Here the one fixture precon is given as full Mongo-shaped tags (the build's DeckCards of before E5c-2 read stored records off them) and as the shard shape (JSON round trip, `unclaimed` dropped): the rows, and so the bytes, are the same. */
test("sim.json bytes: DeckCards from the full tags and DeckCards from the shipped-shard shape (no Mongo) give identical toSimJsonV1 bytes", () => {
  const pool = goldfish as unknown as DeckCard[];
  const pick = (n: string): DeckCard => structuredClone(pool.find((c) => c.card.name === n)!);
  const NAMES = ["Sol Ring", "Mind Stone", "Llanowar Elves", "Nature's Lore", "Kodama's Reach", "Wild Growth", "Pitiless Plunderer", "Mana Drain", "Culling the Weak", "Selesnya Sanctuary"].filter((n) => pool.some((c) => c.card.name === n));
  expect(NAMES.length).toBeGreaterThan(6);
  const cards = (): DeckCard[] => [...Array.from({ length: 30 }, () => pick("Forest")), ...NAMES.map(pick)];
  const shardShape = (dc: DeckCard): DeckCard => ({ card: JSON.parse(JSON.stringify(dc.card)), tags: dc.tags === null ? null : (shippedTags(JSON.parse(JSON.stringify(dc.tags)) as object) as never) });
  const full = job({ commanders: [pick("Wood Elves")], library: cards() });
  const shard = job({ commanders: [shardShape(pick("Wood Elves"))], library: cards().map(shardShape) });
  expect(full.library.some((c) => (c.tags as { unclaimed?: unknown } | null)?.unclaimed !== undefined)).toBe(true);
  expect(shard.library.some((c) => (c.tags as { unclaimed?: unknown } | null)?.unclaimed !== undefined)).toBe(false);
  const bytesOf = (j: SimJob): string => simJsonBytes(j, simulateBytes(j, 40, 10), "0123456789abcdef");
  const a = bytesOf(full), b = bytesOf(shard);
  expect(JSON.parse(a).read.unhandled.length).toBeGreaterThan(0);
  // `records` hashes the tags the run read, `unclaimed` included, so the two shapes differ there and only there; two shard-shaped DeckCards (the build's and the Worker's) are byte-identical whole.
  const noRecords = (x: string): string => JSON.stringify({ ...JSON.parse(x), records: undefined });
  expect(noRecords(b)).toBe(noRecords(a));
  expect(bytesOf(job({ commanders: [shardShape(pick("Wood Elves"))], library: cards().map(shardShape) }))).toBe(b);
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
  expect(SIM_HARNESS).toEqual(["packages/web/scripts/precon-sim-cache.mts", "packages/web/scripts/precon-sim-worker.mts", "packages/matcher/src/sim/deck-sim.ts"]);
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
