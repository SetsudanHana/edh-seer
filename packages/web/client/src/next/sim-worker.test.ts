// @vitest-environment node
/** UNIT 4.9: the report's Worker answers a request with the bytes the precon build writes for the same deck. The handler runs here in node, with no real Worker: the CI half of the gate
 *  (`report-worker-gate.ts` runs the built Worker in Chromium against a named precon). */
import { expect, test } from "vitest";
import goldfishCards from "../../../../matcher/src/fixtures/goldfish-cards.json" with { type: "json" };
import type { DeckCard } from "@edh-seer/matcher/types";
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
