/** THE ONE FUNCTION BEHIND `sim.json` (unit 4.9, #1993): a deck's DeckCards to the file's bytes, called by the precon build and by the report's Worker. Browser-safe, and identical to the pieces it was lifted from. */
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { describe, expect, test } from "vitest";
import goldfishCards from "../fixtures/goldfish-cards.json" with { type: "json" };
import type { DeckCard } from "../types.js";
import { answerNames } from "./held-answers.js";
import { canonicalDeck, simulatePair } from "./entry.js";
import { recordsHash, toSimJsonV1 } from "./sim-json.js";
import { engineOf, simJsonBytes, simJsonOfDeck, simulateBytes, SIM_TRIALS, SIM_TURNS } from "./deck-sim.js";

const pool = goldfishCards as unknown as DeckCard[];
const real = (n: string): DeckCard => { const c = pool.find((x) => x.card.name === n); if (!c) throw new Error(`fixture has no ${n}`); return structuredClone(c); };
const job = { commanders: [real("Jegantha, the Wellspring")], library: [...Array.from({ length: 20 }, () => real("Forest")), real("Sol Ring"), real("Mind Stone"), real("Llanowar Elves"), real("Wild Growth")] };
const GRAPH = "0123456789abcdef0123456789abcdef";

describe("deck-sim", () => {
  test("the build's constants: 2000 trials, ten turns", () => { expect([SIM_TRIALS, SIM_TURNS]).toEqual([2000, 10]); });

  test("simJsonOfDeck is the pair's bytes through toSimJsonV1, written by hand from the pieces", () => {
    const c = canonicalDeck(job.commanders, job.library);
    const held = answerNames([...c.commanders, ...c.library]);
    const pair = simulatePair(c.commanders, c.library, { trials: 20, turns: 10, answers: held.answers, protection: held.protection, payableShareBins: true, reportUnhandled: true });
    const by_hand = JSON.stringify(toSimJsonV1(pair, { engine: GRAPH.slice(0, 12), records: recordsHash(job.commanders, job.library) }));
    expect(simJsonOfDeck(job, GRAPH, 20, 10)).toBe(by_hand);
    expect(simJsonOfDeck(job, GRAPH, 20, 10)).toBe(simJsonBytes(job, simulateBytes(job, 20, 10), GRAPH));
    expect(JSON.parse(by_hand).engine).toBe(engineOf(GRAPH));
  });

  test("the module bundles for a browser: no Node builtin on its graph (so records and seed need no node crypto)", async () => {
    const root = fileURLToPath(new URL("../../../../", import.meta.url));
    const r = await build({ entryPoints: [fileURLToPath(new URL("./deck-sim.ts", import.meta.url))], bundle: true, platform: "browser", format: "esm", write: false, metafile: true, logLevel: "silent", absWorkingDir: root });
    const external = Object.values(r.metafile.inputs).flatMap((i) => i.imports.filter((x) => x.external).map((x) => x.path));
    expect(external).toEqual([]);
    expect(Object.keys(r.metafile.inputs).length).toBeGreaterThan(20);
  });
});
