// @vitest-environment node
/** UNIT 4.9: the report's Worker answers a request with the bytes the precon build writes for the same deck. The handler runs here in node, with no real Worker: the CI half of the gate
 *  (`report-worker-gate.ts` runs the built Worker in Chromium against a named precon). */
import { expect, test } from "vitest";
import goldfishCards from "../../../../matcher/src/fixtures/goldfish-cards.json" with { type: "json" };
import type { DeckCard } from "@edh-seer/matcher/types";
import { normalizeName } from "@edh-seer/data/names";
import { shardOf } from "@edh-seer/matcher/build-static-core";
import { StaticLookup } from "@edh-seer/matcher/static-lookup";
import { SIM_TRIALS, SIM_TURNS, resolveSimDeck, simJsonOfDeck } from "@edh-seer/matcher/sim-deck";
import { simJsonBytes, simulateBytes } from "../../../scripts/precon-sim-cache.mjs";
import { handleSimRequest, type SimRequest } from "./sim-worker-handler.js";

const pool = goldfishCards as unknown as DeckCard[];
const real = (n: string): DeckCard => { const c = pool.find((x) => x.card.name === n); if (!c) throw new Error(`fixture has no ${n}`); return structuredClone(c); };
const commanders = [real("Jegantha, the Wellspring")];
const library = [...Array.from({ length: 20 }, () => real("Forest")), real("Sol Ring"), real("Mind Stone"), real("Llanowar Elves"), real("Wild Growth")];
const GRAPH = "0123456789abcdef0123456789abcdef";
const req = (over: Partial<Extract<SimRequest, { kind: "deck" }>> = {}): SimRequest => ({ kind: "deck", id: 7, engine: GRAPH, commanders, library, trials: 20, turns: 10, ...over });

test("the Worker's bytes equal the build's sim.json bytes for the same deck, byte for byte", async () => {
  const out = await handleSimRequest(req());
  expect(out).toEqual({ id: 7, ok: true, bytes: simJsonBytes({ commanders, library }, simulateBytes({ commanders, library }, 20, 10), GRAPH) });
});

test("a failure posts back as an error with the request's id, and never throws", async () => {
  const out = await handleSimRequest(req({ library: [{ card: null, tags: null } as never] }));
  expect(out.ok).toBe(false);
  expect(out.id).toBe(7);
  expect(typeof (out as { error: string }).error).toBe("string");
});

test("a request of an unknown kind is an error, not a hang", async () => {
  const out = await handleSimRequest({ kind: "nope", id: 3 } as never);
  expect(out).toMatchObject({ id: 3, ok: false });
});

/** THE `text` REQUEST, the form the report sends: a stubbed fetch over shards written from the golden fixture's cards (the shape `redundancy-static-deck.test.ts` writes), so shard fetch, `resolveSimDeck` and the sim all run. */
const VERSION = "v-test";
const NAMES = ["Jegantha, the Wellspring", "Forest", "Sol Ring", "Mind Stone", "Llanowar Elves", "Wild Growth"];
function shardFiles(): Record<string, unknown> {
  const files: Record<string, Record<string, unknown>> = {};
  for (const n of NAMES) {
    const dc = real(n), key = normalizeName(n), path = `/static/${VERSION}/cards/${shardOf(key)}.json`;
    files[path] = { ...(files[path] ?? {}), [key]: { card: { ...dc.card, _id: dc.tags!.oracleId, searchNames: [key], colors: dc.card.colors }, tags: dc.tags, combos: [] } };
  }
  return { "/static/manifest.json": { version: VERSION }, [`/static/${VERSION}/tokens.json`]: {}, ...files };
}
const stubFetch = ((files: Record<string, unknown>) => (async (url: string) => {
  const body = files[new URL(String(url), "http://x").pathname];
  return body === undefined ? ({ ok: false, status: 404, json: async () => ({}) } as Response) : ({ ok: true, status: 200, json: async () => body } as Response);
}) as unknown as typeof fetch)(shardFiles());
const DECKLIST = "1 Forest\n1 Sol Ring\n1 Mind Stone\n1 Llanowar Elves\n1 Wild Growth\n";
const textReq = (over: Record<string, unknown> = {}): SimRequest => ({ kind: "text", id: 11, engine: GRAPH, decklist: DECKLIST, commanders: "Jegantha, the Wellspring", base: "/static", ...over }) as SimRequest;

test("a text request answers simJsonOfDeck of the deck resolveSimDeck reads, with the build's defaults (2000 trials, 10 turns)", async () => {
  const deck = await resolveSimDeck(DECKLIST, "Jegantha, the Wellspring", new StaticLookup("/static", stubFetch));
  expect(deck.missing).toEqual([]);
  expect([deck.commanders.length, deck.library.length]).toEqual([1, 5]);
  const out = await handleSimRequest(textReq(), stubFetch);
  expect(out).toEqual({ id: 11, ok: true, bytes: simJsonOfDeck(deck, GRAPH) });
  const sim = JSON.parse((out as { bytes: string }).bytes);
  expect([sim.trials, sim.turns, sim.engine]).toEqual([SIM_TRIALS, SIM_TURNS, GRAPH.slice(0, 12)]);
}, 120_000);

test("a text request with a card the shards do not have answers an error naming it", async () => {
  const out = await handleSimRequest(textReq({ decklist: `${DECKLIST}1 Not A Real Card Xyzzy\n` }), stubFetch);
  expect(out).toMatchObject({ id: 11, ok: false });
  expect((out as { error: string }).error).toContain("did not resolve");
  expect((out as { error: string }).error).toContain("Not A Real Card Xyzzy");
});
