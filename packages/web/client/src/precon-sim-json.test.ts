// @vitest-environment node
import { mkdtempSync, rmSync, writeFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import goldfishCards from "../../../matcher/src/fixtures/goldfish-cards.json" with { type: "json" };
import { recordsHash, toSimJsonV1 } from "@edh-seer/matcher/sim-json";
import { canonicalDeck, simulatePair } from "@edh-seer/matcher/sim-entry";
import { answerNames } from "@edh-seer/matcher/sim-held-answers";
import type { DeckCard } from "@edh-seer/matcher/types";
import { engineOf, preconSimBatch, readEntry, simJsonBytes, simKey, simulateBytes, type SimConfig, type SimJob } from "../../scripts/precon-sim-cache.mjs";

/** UNIT 4.8b: the build writes `<slug>.sim.json` from the cached pair. A small real job (the golden fixture's cards), not a fake simulation: the bytes are the sim's own. */
const pool = goldfishCards as unknown as DeckCard[];
const real = (n: string): DeckCard => { const c = pool.find((x) => x.card.name === n); if (!c) throw new Error(`fixture has no ${n}`); return structuredClone(c); };
const job = (slug: string, forests = 20): SimJob => ({
  slug, commanders: [real("Jegantha, the Wellspring")],
  library: [...Array.from({ length: forests }, () => real("Forest")), real("Sol Ring"), real("Mind Stone"), real("Llanowar Elves"), real("Wild Growth")],
});
const GRAPH = "0123456789abcdef0123456789abcdef";

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "sim-json-")); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

test("the pair the cache holds carries the payable-share bins, so toSimJsonV1 accepts it", () => {
  const pair = JSON.parse(simulateBytes(job("a"), 20, 10));
  expect(pair.greedy.payableShareBins).toHaveLength(10);
  expect(pair.holdUp.payableShareBins).toHaveLength(10);
});

test("sim.json from the cached bytes is the schema: inert seats, no bracket, a 12-hex engine and records", () => {
  const j = job("a");
  const bytes = simJsonBytes(j, simulateBytes(j, 20, 10), GRAPH);
  const sim = JSON.parse(bytes);
  expect(sim.schema).toBe("edh-seer.sim/1");
  expect([sim.opponents, sim.bracket, sim.trials, sim.turns]).toEqual(["inert", null, 20, 10]);
  expect(sim.engine).toBe(GRAPH.slice(0, 12));
  expect(sim.engine).toBe(engineOf(GRAPH));
  expect(sim.records).toMatch(/^[0-9a-f]{12}$/);
  expect(sim.records).toBe(recordsHash(j.commanders, j.library));
  expect(Object.keys(sim.arms)).toEqual(["greedy", "holdUp"]);
});

test("the pair read back from JSON writes the bytes the live pair writes (the cache loses nothing the writer reads)", () => {
  const j = job("a");
  const c = canonicalDeck(j.commanders, j.library);
  const held = answerNames([...c.commanders, ...c.library]);
  const live = simulatePair(c.commanders, c.library, { trials: 20, turns: 10, answers: held.answers, protection: held.protection, payableShareBins: true, reportUnhandled: true });
  const meta = { engine: engineOf(GRAPH), records: recordsHash(j.commanders, j.library) };
  expect(simJsonBytes(j, simulateBytes(j, 20, 10), GRAPH)).toBe(JSON.stringify(toSimJsonV1(live, meta)));
});

/** TWO COLD BUILDS: each into its own fresh cache directory, so nothing is served from the first. `extra` is a test hook on the config. */
async function coldTwice(extra: Partial<SimConfig> = {}): Promise<{ jobs: SimJob[]; a: string[]; b: string[]; hits: boolean[] }> {
  const jobs = [job("a"), job("b", 18)];
  const dirs = [mkdtempSync(join(tmpdir(), "sim-cold-a-")), mkdtempSync(join(tmpdir(), "sim-cold-b-"))];
  try {
    const runs = [] as Awaited<ReturnType<typeof preconSimBatch>>[];
    for (const cacheDir of dirs) runs.push(await preconSimBatch(jobs, { cacheDir, graphHash: GRAPH, trials: 20, turns: 10, ...extra }));
    return { jobs, a: jobs.map((j, i) => simJsonBytes(j, runs[0]![i]!.bytes, GRAPH)), b: jobs.map((j, i) => simJsonBytes(j, runs[1]![i]!.bytes, GRAPH)), hits: runs.flatMap((r) => r.map((o) => o.hit)) };
  } finally { for (const d of dirs) rmSync(d, { recursive: true, force: true }); }
}

test("two COLD builds, into two fresh caches, give byte-identical sim.json", async () => {
  const r = await coldTwice();
  expect(r.hits).toEqual([false, false, false, false]);
  expect(r.a).toEqual(r.b);
});

test("NOT VACUOUS: a simulation that drifts between runs makes two cold builds differ (comparing a cache hit with itself would never see it)", async () => {
  let calls = 0;
  const r = await coldTwice({ simulate: (j, t, u) => simulateBytes(j, t + calls++, u) });
  expect(r.a).not.toEqual(r.b);
});

test("a second run over the same cache is all hits (no re-simulation)", async () => {
  const jobs = [job("a"), job("b", 18)];
  const cfg = { cacheDir: dir, graphHash: GRAPH, trials: 20, turns: 10 };
  await preconSimBatch(jobs, cfg);
  expect((await preconSimBatch(jobs, cfg)).every((o) => o.hit)).toBe(true);
});

test("the key moved with the cached content: an entry of the old format (a pair without the bins) is never served", async () => {
  const j = job("a");
  const cfg = { cacheDir: dir, graphHash: GRAPH, trials: 20, turns: 10 };
  const key = simKey(j, cfg);
  const body = "{}";
  const { createHash } = await import("node:crypto");
  writeFileSync(join(dir, `a@${key}.sim`), `${JSON.stringify({ format: 2, key, sha256: createHash("sha256").update(body).digest("hex"), length: body.length })}\n${body}`);
  expect(readdirSync(dir)).toHaveLength(1);
  expect(readEntry(dir, "a", key)).toBeNull();
});
