import { describe, expect, test } from "vitest";
import { loadHierarchy } from "./hierarchy.js";
import { buildPartnerArtifact, partnerShardOf, type CardPageRecord } from "./partners-core.js";
import { assembleMatrix, attachMatrix, matrixScope, rowsInThread } from "./matrix-store.js";
import { commanderPlan, tagSummary } from "./on-plan.js";
import { tagName } from "@edh-seer/engine/theme-names";
import { commanderRoles, kindsFile, kindsOfFile, planWords, type KindKey } from "./commander-roles.js";
import { StaticLookup } from "./static-lookup.js";
import fixture from "./fixtures/matrix-union.fixture.json" with { type: "json" };
import type { DeckCard } from "./types.js";

/** THE BROWSER'S READ OF THE GROUPS (#1913): `StaticLookup.commanderRoles` for a pair or a chosen colour, over the same artifact the build would write. */
const POOL = fixture.cards as unknown as DeckCard[];
const H = loadHierarchy();
const art = buildPartnerArtifact(POOL, H);
const scope = matrixScope(POOL);
const at = new Map(art.index.map((e, i) => [e.name, i] as const));
const store = assembleMatrix(rowsInThread(scope.commanders, scope.columns, H, (n) => at.get(n)!), art.pairTagNames);
const get = (e: { slug: string }): CardPageRecord | undefined => art.shards.get(partnerShardOf(e.slug))?.[e.slug];
attachMatrix(store, art.index, get);
const slugOf = (n: string): string => art.index[at.get(n)!]!.slug;
const ALISAIE = "Alisaie Leveilleur", ALPHINAUD = "Alphinaud Leveilleur", CLARA = "Clara Oswald";
// A plan per commander: the even-numbered tags of its own row.
for (const e of art.index.filter((x) => x.commander)) {
  const tags = new Set<string>();
  for (const g of get(e)!.mx ?? []) for (const c of [...g[0], ...g[1]]) tags.add(store.tags[c]!);
  get(e)!.planTags = [...tags].sort().filter((_, i) => i % 2 === 0);
}
// A kind on two cards, so the file has something to carry.
const kinds = new Map<number, KindKey[]>([[at.get(art.index.find((e) => !e.commander)!.name)!, ["theft"]], [at.get(art.index.filter((e) => !e.commander)[1]!.name)!, ["bounce", "phasing"]]]);

const files = new Map<string, unknown>();
files.set("/name-index.json", { types: [], subtypes: [], keywords: [], pairTags: store.tags, pairTagCells: store.tagCells, similarChips: [], cards: art.index });
files.set("/interaction-kinds.json", kindsFile(kinds));
for (const [name, shard] of art.shards) files.set(`/partners/${name}.json`, shard);
const fakeOver = (map: Map<string, unknown>) => (async (url: string) => {
  const path = url.replace("https://x.test", "");
  return map.has(path) ? { ok: true, json: async () => map.get(path) } : { ok: false, json: async () => null };
}) as unknown as typeof fetch;
const lookup = () => new StaticLookup("https://x.test", fakeOver(files));
const direct = (names: string[], identity: string[]) => {
  const plan = commanderPlan(names.map((n) => get(art.index[at.get(n)!]!)!.planTags!));
  return commanderRoles(names.map((n) => ({ pos: at.get(n)!, mx: get(art.index[at.get(n)!]!)!.mx })), identity,
    { index: art.index, kinds, tags: store.tags, tagCells: store.tagCells }, (codes) => tagSummary(codes.map((c) => store.tags[c]!), plan).onPlan,
    planWords(names.map((n) => get(art.index[at.get(n)!]!)!.planTags!), (t) => tagName(t as never)));
};

describe("the kinds file", () => {
  test("round-trips: sorted positions per kind, and back to the same map", () => {
    expect(kindsOfFile(kindsFile(kinds))).toEqual(kinds);
    expect(Object.keys(kindsFile(kinds))).toEqual(["theft", "fog", "bounce", "phasing"]);
  });
});

describe("StaticLookup.commanderRoles", () => {
  test("a single commander, a licensed pair and a chosen colour are `commanderRoles` over the actual identity", async () => {
    expect(await lookup().commanderRoles([slugOf(ALISAIE)])).toEqual(direct([ALISAIE], ["W"]));
    expect(await lookup().commanderRoles([slugOf(ALISAIE), slugOf(ALPHINAUD)])).toEqual(direct([ALISAIE, ALPHINAUD], ["W", "U"]));
    expect(await lookup().commanderRoles([slugOf(CLARA)], "G")).toEqual(direct([CLARA], ["G"]));
  });

  test("the pair's groups differ from the lone commander's: the partner's colours widen the identity", async () => {
    const lone = await lookup().commanderRoles([slugOf(ALISAIE)]);
    const pair = await lookup().commanderRoles([slugOf(ALISAIE), slugOf(ALPHINAUD)]);
    expect(JSON.stringify(pair)).not.toBe(JSON.stringify(lone));
  });

  test("an ask the page does not make answers null, never a wider answer: no commander, an unlicensed pair, a colour nobody chooses", async () => {
    expect(await lookup().commanderRoles(["no-such-card"])).toBeNull();
    expect(await lookup().commanderRoles([slugOf(ALISAIE), slugOf(CLARA)])).toBeNull();
    expect(await lookup().commanderRoles([slugOf(ALISAIE)], "G")).toBeNull();
  });

  test("an artifact without the matrix, without the kinds file or with a commander that has no plan answers null: no block, not an empty one", async () => {
    const old = new Map(files);
    old.set("/name-index.json", { ...(files.get("/name-index.json") as object), pairTagCells: undefined });
    expect(await new StaticLookup("https://x.test", fakeOver(old)).commanderRoles([slugOf(ALISAIE)])).toBeNull();
    const noKinds = new Map(files);
    noKinds.delete("/interaction-kinds.json");
    expect(await new StaticLookup("https://x.test", fakeOver(noKinds)).commanderRoles([slugOf(ALISAIE)])).toBeNull();
    const rec = get(art.index[at.get(ALISAIE)!]!)!;
    const plan = rec.planTags;
    delete rec.planTags;
    expect(await lookup().commanderRoles([slugOf(ALISAIE)])).toBeNull();
    rec.planTags = plan!;
  });
});
