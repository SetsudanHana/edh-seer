import { describe, expect, test } from "vitest";
import { loadHierarchy } from "./hierarchy.js";
import { buildPartnerArtifact, partnerShardOf, type CardPageRecord } from "./partners-core.js";
import { StaticLookup } from "./static-lookup.js";
import fixture from "./fixtures/matrix-union.fixture.json" with { type: "json" };
import type { DeckCard } from "./types.js";

/** THE BROWSER'S READ OF THE SIMILAR PANEL FOR A PAIR OR A CHOSEN COLOUR (#1917): the list at the deck's ACTUAL identity, from the commander's own record. */
const POOL = fixture.cards as unknown as DeckCard[];
const art = buildPartnerArtifact(POOL, loadHierarchy());
const at = new Map(art.index.map((e, i) => [e.name, i] as const));
const get = (e: { slug: string }): CardPageRecord | undefined => art.shards.get(partnerShardOf(e.slug))?.[e.slug];
const slugOf = (n: string): string => art.index[at.get(n)!]!.slug;
const ALISAIE = "Alisaie Leveilleur", ALPHINAUD = "Alphinaud Leveilleur", CLARA = "Clara Oswald", TENTH = "The Tenth Doctor";
const others = art.index.filter((e) => !["Alisaie Leveilleur", "Alphinaud Leveilleur", "Clara Oswald", "The Tenth Doctor"].includes(e.name));
const [OWN, WIDE, CHOSEN] = others.slice(0, 3).map((e) => e.name) as [string, string, string];
const row = (n: string) => [at.get(n)!, 0] as [number, number];
// Alisaie: her own list is OWN; with Alphinaud (WU) it adds WIDE. Clara chooses a colour: G adds CHOSEN, other colours repeat her own list.
get(art.index[at.get(ALISAIE)!]!)!.commanderSim = [row(OWN)];
get(art.index[at.get(ALISAIE)!]!)!.commanderSimBy = { WU: [row(OWN), row(WIDE)] };
get(art.index[at.get(CLARA)!]!)!.commanderSim = [row(OWN)];
get(art.index[at.get(CLARA)!]!)!.commanderSimBy = { G: [row(OWN), row(CHOSEN)] };

const files = new Map<string, unknown>();
files.set("/name-index.json", { types: [], subtypes: [], keywords: [], pairTags: [], pairTagCells: [], similarChips: [], cards: art.index });
for (const [name, shard] of art.shards) files.set(`/partners/${name}.json`, shard);
const fakeOver = (map: Map<string, unknown>) => (async (url: string) => {
  const path = url.replace("https://x.test", "");
  return map.has(path) ? { ok: true, json: async () => map.get(path) } : { ok: false, json: async () => null };
}) as unknown as typeof fetch;
const lookup = () => new StaticLookup("https://x.test", fakeOver(files));
const names = (r: { name: string }[] | null) => r?.map((x) => x.name);

describe("StaticLookup.commanderSimilarFor", () => {
  test("the lone commander is her own list; the licensed pair is the list at the pair's identity, which holds a card the lone list lacks", async () => {
    expect(names(await lookup().commanderSimilarFor([slugOf(ALISAIE)]))).toEqual([OWN]);
    expect(names(await lookup().commanderSimilarFor([slugOf(ALISAIE), slugOf(ALPHINAUD)]))).toEqual([OWN, WIDE]);
  });

  test("a chosen colour reads the list at the widened identity, and a colour with no keyed list is the own list (not repeated in storage)", async () => {
    expect(names(await lookup().commanderSimilarFor([slugOf(CLARA)], "G"))).toEqual([OWN, CHOSEN]);
    expect(names(await lookup().commanderSimilarFor([slugOf(CLARA)], "R"))).toEqual([OWN]);
  });

  test("the list is the FIRST commander's, at the identity of the whole ask", async () => {
    // Clara first with Tenth: her list at the pair's identity, never the Doctor's.
    expect(await lookup().commanderSimilarFor([slugOf(CLARA), slugOf(TENTH)], "B")).not.toBeNull();
  });

  test("an ask the page does not make answers null, never an own-list answer: no commander, an unlicensed pair, a colour nobody chooses", async () => {
    expect(await lookup().commanderSimilarFor(["no-such-card"])).toBeNull();
    expect(await lookup().commanderSimilarFor([slugOf(ALISAIE), slugOf(CLARA)])).toBeNull();
    expect(await lookup().commanderSimilarFor([slugOf(ALISAIE)], "G")).toBeNull();
  });

  test("a record with no commanderSim at all is an empty list, not null: the commander is real, the panel has no rows", async () => {
    expect(await lookup().commanderSimilarFor([slugOf(TENTH)])).toEqual([]);
  });
});
