import { describe, expect, test } from "vitest";
import type { CardTags } from "@edh-seer/tagger";
import type { DeckReport } from "@edh-seer/engine";
import { normalizeName } from "@edh-seer/data/names";
import { shardOf } from "./bin/build-static-core.js";
import { partnerShardOf } from "./partner-shard.js";
import { eventShardOf } from "./bin/events-index-core.js";
import { packFact } from "./member-facts.js";
import similarFixtures from "./similar.fixtures.json" with { type: "json" };
import extraFixtures from "./redundancy.fixtures.json" with { type: "json" };
import { StaticLookup } from "./static-lookup.js";
import { inDeckRedundancy, redundancyFor } from "./redundancy-static.js";

const VERSION = "v-test";
type Fx = { card: { name: string; typeLine: string; oracleText: string; colorIdentity: string[] }; tags: CardTags };
const FX = { ...similarFixtures, ...extraFixtures } as unknown as Record<string, Fx>;

// INDEX ORDER IS THE POSITION `pi` AND `sim` POINT AT.
const ORDER = ["Impact Tremors", "Witty Roastmaster", "Corpse Knight", "Hordeling Outburst", "Fiery Emancipation", "Lightning Bolt", "Swords to Plowshares", "Goblin Instigator", "Warstorm Surge", "Soul Warden"];
/** Witty Roastmaster is NOT in the deck: it sits in the damage bucket and `compareCards` keeps it for Impact Tremors (close), so the drawer's search has an off-deck candidate the section must not show. */
const TYPES = ["creature", "enchantment", "instant", "sorcery", "land"];
const slugOf = (n: string) => n.toLowerCase().replace(/[^a-z]+/g, "-");

function staticFiles(opts: { pi?: Record<string, [number, number][]>; pages?: Record<string, unknown>; events?: Record<string, { p: number[]; pf?: number[][] }> } = {}): Record<string, unknown> {
  const out: Record<string, Record<string, unknown>> = {};
  for (const n of ORDER) {
    const fx = FX[n]!;
    const key = normalizeName(n);
    const path = `/static/${VERSION}/cards/${shardOf(key)}.json`;
    out[path] = {
      ...(out[path] ?? {}),
      [key]: {
        card: {
          _id: fx.tags.oracleId, name: n, typeLine: fx.card.typeLine, oracleText: fx.card.oracleText, keywords: [], colors: fx.card.colorIdentity,
          manaValue: fx.tags.characteristics.cmc, colorIdentity: fx.card.colorIdentity, power: null, toughness: null, searchNames: [key],
        },
        tags: fx.tags, combos: [],
        ...(opts.pi?.[n] ? { pi: opts.pi[n] } : {}),
      },
    };
  }
  const pages: Record<string, Record<string, unknown>> = {};
  for (const [slug, rec] of Object.entries(opts.pages ?? {})) {
    const p = `/static/${VERSION}/partners/${partnerShardOf(slug)}.json`;
    pages[p] = { ...(pages[p] ?? {}), [slug]: rec };
  }
  const events: Record<string, Record<string, unknown>> = {};
  for (const [key, m] of Object.entries(opts.events ?? {})) {
    const path = `/static/${VERSION}/events/${eventShardOf(key)}.json`;
    events[path] = { ...(events[path] ?? {}), [key]: { c: [], ...m } };
  }
  return {
    "/static/manifest.json": { version: VERSION },
    [`/static/${VERSION}/name-index.json`]: {
      types: TYPES, subtypes: [], keywords: [], pairTags: [], similarChips: [],
      cards: ORDER.map((n) => ({ slug: slugOf(n), name: n, identity: FX[n]!.card.colorIdentity, commander: false, t: FX[n]!.tags.characteristics.types.map((t) => TYPES.indexOf(t)), mv: FX[n]!.tags.characteristics.cmc })),
    },
    [`/static/${VERSION}/event-frequency.json`]: { supply: {}, consume: {}, byIdentity: {} },
    ...out, ...pages, ...events,
  };
}
function fetchOf(f: Record<string, unknown>): typeof fetch {
  return (async (url: string) => {
    const body = f[String(url)];
    return body === undefined
      ? ({ ok: false, status: 404, json: async () => ({}) } as Response)
      : ({ ok: true, status: 200, json: async () => body } as Response);
  }) as unknown as typeof fetch;
}

// Impact Tremors' buckets (probed with `seedBuckets`): its damage, and the drain counterpart.
const PING = packFact({ kind: "triggered", repeats: "repeatable", amount: { kind: "fixed", value: 1 } });
const EVENTS = {
  "non-combat-damage|-|-|-": { p: [1, 5], pf: [[PING], [PING]] },
  "lose-life|-|-|-": { p: [2], pf: [[PING]] },
};
const reason = (producer: string, consumer: string, tag: string, extra: object = {}) => ({ tag, text: `${producer} -> ${consumer}`, producer, consumer, ...extra });
const edge = (a: string, b: string, reasons: object[]) => ({ a, b, score: 1, reasons });
const cardRow = (name: string, extra: object = {}) => ({ name, isCommander: false, ...extra });

/** Every non-land fixture card is in the deck, so the in-deck candidates of each seed are the others; edges give shared partners and an amplifier. */
const DECK_NAMES = ["Impact Tremors", "Corpse Knight", "Hordeling Outburst", "Fiery Emancipation", "Lightning Bolt", "Goblin Instigator", "Warstorm Surge", "Soul Warden"];
/** Witty Roastmaster is NOT in the deck: it sits in the damage bucket and `compareCards` keeps it for Impact Tremors (close), so the drawer's search has an off-deck candidate the section must not show. */
const report = {
  cards: DECK_NAMES.map((n) => cardRow(n)),
  edges: [
    edge("Hordeling Outburst", "Impact Tremors", [reason("Hordeling Outburst", "Impact Tremors", "creature-enters", { producerAbility: 0, consumerAbility: 0 })]),
    edge("Fiery Emancipation", "Impact Tremors", [reason("Fiery Emancipation", "Impact Tremors", "non-combat-damage:any", { producerAbility: 0, consumerAbility: 0 })]),
    edge("Hordeling Outburst", "Witty Roastmaster", [reason("Hordeling Outburst", "Witty Roastmaster", "creature-enters")]),
    edge("Hordeling Outburst", "Corpse Knight", [reason("Hordeling Outburst", "Corpse Knight", "creature-enters")]),
  ],
  buildParents: [], cutList: [],
} as unknown as DeckReport;
const IDENTITY = ["R", "B", "W"];
/** The row without what only the name index gives (`id`, `slug`). */
const bare = ({ id: _id, slug: _slug, ...r }: Record<string, unknown>) => r;

async function filled(files: Record<string, unknown>, counter?: { n: number }) {
  const inner = fetchOf(files);
  const counted = (async (url: string) => { if (counter) counter.n++; return inner(url); }) as unknown as typeof fetch;
  const lookup = new StaticLookup("/static", counted);
  await lookup.prefetch(DECK_NAMES.map(normalizeName));
  return lookup;
}

describe("inDeckRedundancy", () => {
  test("every deck card's hits equal redundancyFor's in-deck hits: names, tiers, scores, chips, partners, order", async () => {
    const files = staticFiles({ events: EVENTS });
    const section = await inDeckRedundancy({ report, commanderColorIdentity: IDENTITY, lookup: await filled(files) });
    expect([...section.hits.keys()].sort()).toEqual([...DECK_NAMES].sort());
    let total = 0, shared = 0, amplifier = 0, offDeckSeeds = 0;
    for (const seed of DECK_NAMES) {
      const drawer = await redundancyFor({ report, seed, commanderColorIdentity: IDENTITY, baseUrl: "/static", fetchImpl: fetchOf(files) });
      const want = drawer.hits.filter((h) => h.inDeck).map((h) => bare(h as never));
      if (drawer.hits.some((h) => !h.inDeck)) offDeckSeeds++;
      expect(section.hits.get(seed)!.map((r) => bare(r as never)), seed).toEqual(want);
      total += want.length;
      for (const h of section.hits.get(seed)!) { if (h.deckChips.some((c) => c.dim === "shared")) shared++; if (h.deckChips.some((c) => c.dim === "amplifier")) amplifier++; }
    }
    // The comparison is not vacuous: the fixture has in-deck hits, with a partner chip among them.
    // The drawer ran WITH an off-deck pool (Warstorm Surge), so equality of the in-deck hits is not a comparison of two empty pools.
    expect(offDeckSeeds).toBeGreaterThan(0);
    expect(total).toBeGreaterThan(2);
    expect(shared).toBeGreaterThan(0);
    expect(amplifier).toBeGreaterThan(0);
  });

  test("a tier cap does not touch an in-deck hit: under a cap of 0 the drawer drops its off-deck hits and keeps every in-deck one", async () => {
    const files = staticFiles({ events: EVENTS });
    const section = await inDeckRedundancy({ report, commanderColorIdentity: IDENTITY, lookup: await filled(files) });
    const open = await redundancyFor({ report, seed: "Impact Tremors", commanderColorIdentity: IDENTITY, baseUrl: "/static", fetchImpl: fetchOf(files) });
    const capped = await redundancyFor({ report, seed: "Impact Tremors", commanderColorIdentity: IDENTITY, baseUrl: "/static", fetchImpl: fetchOf(files), perTier: { same: 0, close: 0, output: 0, outcome: 0 } });
    expect(open.hits.some((h) => !h.inDeck)).toBe(true);
    expect(capped.hits.filter((h) => !h.inDeck)).toEqual([]);
    expect(capped.hits.map((h) => h.name)).toEqual(section.hits.get("Impact Tremors")!.map((h) => h.name));
    expect(open.hits.filter((h) => h.inDeck).map((h) => h.name)).toEqual(capped.hits.map((h) => h.name));
  });

  test("computing it fetches nothing once the deck's shards are in the lookup", async () => {
    const counter = { n: 0 };
    const lookup = await filled(staticFiles({ events: EVENTS }), counter);
    const before = counter.n;
    expect(before).toBeGreaterThan(0);
    const section = await inDeckRedundancy({ report, commanderColorIdentity: IDENTITY, lookup });
    expect(counter.n).toBe(before);
    expect([...section.hits.values()].some((r) => r.length > 0)).toBe(true);
  });

  test("a card the lookup cannot find and a card with no reading are told apart, and neither has an entry", async () => {
    const withGhost = { ...report, cards: [...report.cards, cardRow("Unknown Card")] } as DeckReport;
    const inner = await filled(staticFiles({ events: EVENTS }));
    const wardenId = FX["Soul Warden"]!.tags.oracleId;
    const lookup = { findByName: (n: string) => inner.findByName(n), findOne: async (id: string) => (id === wardenId ? null : inner.findOne(id)) };
    const section = await inDeckRedundancy({ report: withGhost, commanderColorIdentity: IDENTITY, lookup });
    expect(section.notFound).toEqual(["Unknown Card"]);
    expect(section.noReading).toEqual(["Soul Warden"]);
    expect(section.hits.has("Soul Warden")).toBe(false);
    for (const rows of section.hits.values()) expect(rows.map((r) => r.name)).not.toContain("Soul Warden");
  });

  test("a deck card the lookup does not hold is no candidate and has no entry, and nothing throws", async () => {
    const withGhost = { ...report, cards: [...report.cards, cardRow("Unknown Card")] } as DeckReport;
    const section = await inDeckRedundancy({ report: withGhost, commanderColorIdentity: IDENTITY, lookup: await filled(staticFiles({ events: EVENTS })) });
    expect(section.hits.has("Unknown Card")).toBe(false);
    expect(section.hits.has("Impact Tremors")).toBe(true);
    for (const rows of section.hits.values()) expect(rows.map((r) => r.name)).not.toContain("Unknown Card");
  });
});
