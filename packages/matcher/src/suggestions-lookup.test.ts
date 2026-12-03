import { describe, expect, test } from "vitest";
import { loadHierarchy } from "./hierarchy.js";
import { buildPartnerArtifact, commanderPlayable, partnerShardOf, type CardPageRecord } from "./partners-core.js";
import { assembleMatrix, attachMatrix, matrixScope, readRows, rowsInThread } from "./matrix-store.js";
import { tagSpecificity } from "./card-commanders.js";
import { kindsFile, type KindKey } from "./commander-roles.js";
import { namedGroups, rowsByPosition, suggest, type SuggestCard } from "./suggestions.js";
import { suggestFactsOf, sameKeysOfCard } from "./suggest-facts-build.js";
import { StaticLookup } from "./static-lookup.js";
import fixture from "./fixtures/matrix-union.fixture.json" with { type: "json" };
import type { DeckCard } from "./types.js";

/** THE BROWSER-SIDE (PRECON BUILD'S) READ OF THE SUGGESTIONS (#1921): `StaticLookup.suggestionsFor` over the artifact the build would write, against `suggest` over inputs assembled straight from
 *  the raw `DeckCard`s the way the falsifier's world does. */
const POOL = fixture.cards as unknown as DeckCard[];
const H = loadHierarchy();
const art = buildPartnerArtifact(POOL, H);
const scope = matrixScope(POOL);
const at = new Map(art.index.map((e, i) => [e.name, i] as const));
const store = assembleMatrix(rowsInThread(scope.commanders, scope.columns, H, (n) => at.get(n)!), art.pairTagNames);
const get = (e: { slug: string }): CardPageRecord | undefined => art.shards.get(partnerShardOf(e.slug))?.[e.slug];
attachMatrix(store, art.index, get);
const deckByName = new Map<string, DeckCard>();
for (const d of POOL) if (!deckByName.has(d.card.name)) deckByName.set(d.card.name, d);
const kinds = new Map<number, KindKey[]>([[at.get("Aang's Iceberg")!, ["bounce"]]]);
const unread = new Set([at.get("Academy Raider")!]);
const facts = suggestFactsOf(art.index, (n) => deckByName.get(n), (pos) => !unread.has(pos), kinds);

const files = new Map<string, unknown>();
files.set("/name-index.json", { types: [], subtypes: [], keywords: [], pairTags: store.tags, pairTagCells: store.tagCells, similarChips: [], cards: art.index });
files.set("/interaction-kinds.json", kindsFile(kinds));
files.set("/suggest-facts.json", JSON.parse(JSON.stringify(facts)));
for (const [name, shard] of art.shards) files.set(`/partners/${name}.json`, shard);
const fakeOver = (map: Map<string, unknown>) => (async (url: string) => {
  const path = url.replace("https://x.test", "");
  return map.has(path) ? { ok: true, json: async () => map.get(path) } : { ok: false, json: async () => null };
}) as unknown as typeof fetch;
const lookup = (map = files) => new StaticLookup("https://x.test", fakeOver(map));
const slugOf = (n: string): string => art.index[at.get(n)!]!.slug;

const ALISAIE = "Alisaie Leveilleur";
const DECK = ["Academy Manufactor", "Abzan Devotee", "Aang's Iceberg", "Abbot of Keral Keep", "Academy Raider", "Aether Syphon", "Aerial Assault"];
const onPlan = (t: string): boolean => t.length % 2 === 0;

/** The falsifier's way: raw `DeckCard`s, `commanderPlayable`, the card document's flag, `sameKeysOfCard` per job. */
function direct(commander: string, deck: string[], identity: string[]) {
  const index: SuggestCard[] = art.index.map((e, pos) => {
    const d = deckByName.get(e.name);
    return { name: e.name, slug: e.slug, identity: e.identity, r: e.r, read: !unread.has(pos), legal: d ? commanderPlayable(d as never) : false, gameChanger: (d?.card as { gameChanger?: boolean } | undefined)?.gameChanger === true };
  });
  const cmd = at.get(commander)!;
  const cells = readRows([{ pos: cmd, mx: get(art.index[cmd]!)!.mx }], store.tags, index, identity);
  const codeOf = new Map(store.tags.map((t, i) => [t, i] as const));
  return suggest({
    index, rows: rowsByPosition(cells, index), deck: deck.map((n) => at.get(n)!), commanders: [cmd], identity, kinds, onPlan,
    specificity: (t) => tagSpecificity(codeOf.get(t) ?? -1, store.tagCells),
    sameKey: (pos, job) => sameKeysOfCard(deckByName.get(index[pos]!.name), index[pos]!.r, job),
  });
}

describe("StaticLookup.suggestionsFor", () => {
  test("is `suggest` over the falsifier's inputs, by name: groups, order, cap, total, Game Changer flag", async () => {
    const want = namedGroups(direct(ALISAIE, DECK, ["W"]), art.index);
    const got = await lookup().suggestionsFor({ names: DECK, commanders: [slugOf(ALISAIE)], onPlan, identity: ["W"] });
    expect(got).toEqual(want);
    // Not vacuous: groups, deck rows and candidates exist, and every row is a name.
    expect(want.length).toBeGreaterThan(0);
    expect(want.some((g) => g.candidates.length > 0)).toBe(true);
    for (const g of want) { expect(g.candidates.length).toBeLessThanOrEqual(5); expect(g.total).toBeGreaterThanOrEqual(g.candidates.length); }
  });

  test("no candidate is in the deck or is a commander; an unread card is not a candidate", async () => {
    const got = (await lookup().suggestionsFor({ names: DECK, commanders: [slugOf(ALISAIE)], onPlan, identity: ["W"] }))!;
    for (const g of got) for (const c of g.candidates) {
      expect(DECK).not.toContain(c.name);
      expect(c.name).not.toBe(ALISAIE);
      expect(c.name).not.toBe("Academy Raider");
    }
  });

  test("the cap shows the first five of an uncapped list and the total counts all of it", async () => {
    const got = (await lookup().suggestionsFor({ names: DECK, commanders: [slugOf(ALISAIE)], onPlan, identity: ["W"] }))!;
    const full = namedGroups(direct(ALISAIE, DECK, ["W"]), art.index);
    expect(got.map((g) => [g.job, g.total])).toEqual(full.map((g) => [g.job, g.total]));
    for (const g of got) expect(g.candidates.length).toBe(Math.min(5, g.total));
  });

  test("an ask the page does not make, or an artifact without the facts file, answers null: no block", async () => {
    expect(await lookup().suggestionsFor({ names: DECK, commanders: ["no-such-card"], onPlan })).toBeNull();
    const none = new Map(files);
    none.delete("/suggest-facts.json");
    expect(await lookup(none).suggestionsFor({ names: DECK, commanders: [slugOf(ALISAIE)], onPlan, identity: ["W"] })).toBeNull();
  });
});
