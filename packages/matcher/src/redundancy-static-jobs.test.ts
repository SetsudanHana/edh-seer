import { expect, test } from "vitest";
import type { DeckReport } from "@edh-seer/engine";
import { normalizeName } from "@edh-seer/data/names";
import { shardOf } from "./bin/build-static-core.js";
import fixtures from "./similar-jobs.fixtures.json" with { type: "json" };
import { redundancyFor } from "./redundancy-static.js";

/** THE DECK DRAWER'S ROWS CARRY THE JOB CHIPS TOO (#1882): the seed Divination (Draw two cards.) with Harmonize (Draw three cards.) in the deck. */
type Fx = { card: { name: string; typeLine: string; oracleText: string; manaCost: string; colorIdentity: string[] }; tags: { oracleId: string; characteristics: { cmc: number; types: string[] } } };
const FX = fixtures as unknown as Record<string, Fx>;
const ORDER = ["Divination", "Harmonize"];
const VERSION = "v-test";

function files(): Record<string, unknown> {
  const out: Record<string, Record<string, unknown>> = {};
  for (const n of ORDER) {
    const fx = FX[n]!, key = normalizeName(n), path = `/static/${VERSION}/cards/${shardOf(key)}.json`;
    out[path] = { ...(out[path] ?? {}), [key]: { card: { ...fx.card, _id: fx.tags.oracleId, keywords: [], colors: fx.card.colorIdentity, manaValue: fx.tags.characteristics.cmc, power: null, toughness: null, searchNames: [key] }, tags: fx.tags, combos: [] } };
  }
  return {
    "/static/manifest.json": { version: VERSION },
    [`/static/${VERSION}/name-index.json`]: {
      types: ["instant", "sorcery"], subtypes: [], keywords: [], pairTags: [], similarChips: [],
      cards: ORDER.map((n) => ({ slug: n.toLowerCase(), name: n, identity: FX[n]!.card.colorIdentity, commander: false, t: [1], mv: FX[n]!.tags.characteristics.cmc })),
    },
    [`/static/${VERSION}/event-frequency.json`]: { supply: {}, consume: {}, byIdentity: {} },
    ...out,
  };
}
const fetchOf = (f: Record<string, unknown>): typeof fetch => (async (url: string) => {
  const body = f[String(url)];
  return body === undefined ? ({ ok: false, status: 404, json: async () => ({}) } as Response) : ({ ok: true, status: 200, json: async () => body } as Response);
}) as unknown as typeof fetch;

test("a deck card that does the seed's job carries the job chip beside similar.ts's own chips", async () => {
  const report = { cards: ORDER.map((name) => ({ name, isCommander: false })), edges: [], buildParents: [], cutList: [] } as unknown as DeckReport;
  const r = await redundancyFor({ report, seed: "Divination", commanderColorIdentity: ["U", "G"], baseUrl: "/static", fetchImpl: fetchOf(files()) });
  const harmonize = r.hits.find((h) => h.name === "Harmonize")!;
  expect(harmonize.inDeck).toBe(true);
  expect(harmonize.chips.filter((c) => c.dim === "job")).toEqual([{ dim: "job", label: "1 more card to hand" }]);
  expect(harmonize.chips.find((c) => c.dim === "cost")).toBeDefined();
});
