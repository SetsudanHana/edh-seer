import { expect, test } from "vitest";
import type { CardTags } from "@edh-seer/tagger";
import type { DeckCard, Hierarchy } from "./types.js";
import { addBannedPages, bannedNamesOf, buildPartnerArtifact, commanderPlayable, partnerShardOf, type PartnerArtifact } from "./partners-core.js";
import { similarIndex } from "./similar.js";

/** PAGE-ONLY RECORDS FOR COMMANDER-BANNED CARDS (#1864, owner ruling on #1849). Feeding a banned card's tags into the partner build
 *  moves legal cards' entries (Sol Ring `q` 75 -> 83, measured on #1851), so a banned card's page is a record of its own, written AFTER the
 *  shared build, and every legal card's entry must be byte-identical with and without it. */
const H: Hierarchy = { goblin: ["creature"] };
const mk = (name: string, abilities: unknown[], over: Record<string, unknown> = {}, subtypes: string[] = []): DeckCard => ({
  card: { name, typeLine: "Creature", oracleText: "", keywords: [], colors: [], manaValue: 0, ...over } as unknown as DeckCard["card"],
  tags: {
    oracleId: name, schemaVersion: 1, promptVersion: 1, model: "t",
    characteristics: { types: ["creature"], subtypes, colors: [], identity: [], cmc: 0, power: null, toughness: null, token: false, keywords: [] },
    abilities,
  } as unknown as CardTags,
});
const krenko = mk("Krenko, Mob Boss", [{
  kind: "activated", cost: "{T}",
  effect: { kind: "token-generation", subject: { control: "any", token: true, type: "creature", subtype: "goblin" } },
  emits: [
    { verb: "create-token", subject: { control: "you", token: true, type: "creature", subtype: "goblin" } },
    { verb: "enters", subject: { control: "you", token: true, type: "creature", subtype: "goblin" } },
  ],
}], {}, ["goblin"]);
const tremors = mk("Impact Tremors", [{
  kind: "triggered", trigger: { verbs: ["enters"], subject: { type: "creature", control: "you", token: null } }, effect: { kind: "deal-damage" },
}]);
const millstone = mk("Millstone", [{ kind: "triggered", trigger: { verbs: ["upkeep"], subject: { control: "you", token: null } }, effect: { kind: "mill" } }]);
const bears = mk("Grizzly Bears", []);
const LEGAL = [krenko, tremors, millstone, bears];
/** A banned card that supplies exactly what a legal card asks for, and asks for what a legal card supplies: the worst case for a leak. */
const dockside = (tags: boolean): DeckCard => {
  const d = mk("Dockside Extortionist", [
    { kind: "triggered", trigger: { verbs: ["enters"], subject: { type: "creature", control: "you", token: null } }, effect: { kind: "deal-damage" },
      emits: [{ verb: "create-token", subject: { control: "you", token: true, type: "creature", subtype: "goblin" } }] },
  ], { commanderLegality: "banned", oracleText: "When this creature enters, deal 1 damage.", manaCost: "{1}{R}", colorIdentity: ["R"], artCrop: "https://cards.scryfall.io/art_crop/front/x/y/z.jpg" }, ["goblin"]);
  return tags ? d : { ...d, tags: null } as unknown as DeckCard;
};

const slugOfIndex = (a: PartnerArtifact, name: string) => a.index.find((e) => e.name === name)?.slug;
/** Everything the shared build writes, with the named slugs' own records taken out of the shards. */
const shared = (a: PartnerArtifact, without: readonly string[] = []) => JSON.stringify({
  index: a.index,
  // A shard that held only the banned card's record is the banned card's own file: left out with it.
  shards: [...a.shards.entries()].sort(([x], [y]) => x.localeCompare(y)).map(([k, v]) => [k, Object.fromEntries(Object.entries(v).filter(([s]) => !without.includes(s)))] as const)
    .filter(([, v]) => Object.keys(v).length > 0),
  events: [...a.events.entries()].sort(([x], [y]) => x.localeCompare(y)),
  freq: a.freq, consumers: a.consumers, freqByIdentity: a.freqByIdentity,
  partnerIds: [...a.partnerIds.entries()].sort(([x], [y]) => x.localeCompare(y)),
  tables: [a.typeNames, a.subtypeNames, a.keywordNames, a.pairTagNames],
});

test("a banned card's page record changes no legal card's entry: index, shards, events, freq, consumers, freqByIdentity, partnerIds", () => {
  const without = buildPartnerArtifact([...LEGAL], H);
  // build-static's input: the banned card is IN the card list, tagless, exactly as it ships.
  const withBanned = buildPartnerArtifact([...LEGAL, dockside(false)], H);
  const pages = addBannedPages(withBanned, [dockside(true)]);
  expect(pages.map((p) => p.slug)).toEqual(["dockside-extortionist"]);
  expect(shared(withBanned, ["dockside-extortionist"])).toBe(shared(without));
  // byte-identical, key by key as well, so a failure names the legal card
  for (const e of without.index) {
    const slug = e.slug, shard = partnerShardOf(slug);
    expect(JSON.stringify(withBanned.shards.get(shard)![slug]), slug).toBe(JSON.stringify(without.shards.get(shard)![slug]));
  }
});

test("the control: feeding the banned card's tags into the shared build DOES move legal entries (the reason for a separate record)", () => {
  const without = buildPartnerArtifact([...LEGAL], H);
  const fed = buildPartnerArtifact([...LEGAL, dockside(true)], H);
  expect(shared(fed, ["dockside-extortionist"])).not.toBe(shared(without));
});

test("the banned page is in no shared table: not in the name index, no event member, no partner row, no pi entry, no frequency", () => {
  const a = buildPartnerArtifact([...LEGAL, dockside(false)], H);
  addBannedPages(a, [dockside(true)]);
  expect(slugOfIndex(a, "Dockside Extortionist")).toBeUndefined();
  expect(JSON.stringify([...a.events.values()])).not.toContain("Dockside");
  expect(a.partnerIds.has("Dockside Extortionist")).toBe(false);
  for (const sh of a.shards.values()) for (const [slug, r] of Object.entries(sh)) {
    if (slug === "dockside-extortionist") continue;
    expect(JSON.stringify(r.partners), slug).not.toContain("Dockside");
  }
});

test("the banned record holds the card, its abilities and its clauses, says it is banned, and lists nothing", () => {
  const a = buildPartnerArtifact([...LEGAL, dockside(false)], H);
  addBannedPages(a, [dockside(true)]);
  const rec = a.shards.get(partnerShardOf("dockside-extortionist"))!["dockside-extortionist"]!;
  expect(rec.banned).toBe(true);
  expect(rec.name).toBe("Dockside Extortionist");
  expect(rec.manaCost).toBe("{1}{R}");
  expect(rec.abilities.length).toBeGreaterThan(0);
  expect(rec.clauses).toEqual([{ id: 1, text: "When this creature enters, deal 1 damage." }]);
  expect(rec.partners).toEqual([]);
  expect(rec.commander).toBe(false);
  expect(rec.artCrop).toContain("scryfall");
});

test("a banned card with no derived tags, or a name a legal card already holds, gets no record; a slug taken by a legal card is not reused", () => {
  const a = buildPartnerArtifact([...LEGAL, dockside(false)], H);
  expect(addBannedPages(a, [dockside(false)])).toEqual([]);
  const clash = { ...dockside(true), card: { ...dockside(true).card, name: "Millstone" } } as DeckCard;
  expect(addBannedPages(a, [clash])).toEqual([]);
  // "Grizzly Bears!" slugs to "grizzly-bears", which a legal card owns.
  const taken = { ...dockside(true), card: { ...dockside(true).card, name: "Grizzly Bears!" } } as DeckCard;
  const [p] = addBannedPages(a, [taken]);
  expect(p!.slug).toBe("grizzly-bears-2");
  expect(a.shards.get(partnerShardOf("grizzly-bears"))!["grizzly-bears"]!.name).toBe("Grizzly Bears");
});

/** THE SIMILAR INDEX, computed as build-static computes it: over the name index's cards, by position, each with its tags. A banned card is in no index entry, so it is
 *  nobody's candidate and nobody's neighbour. (`buildPartnerArtifact` never sets `sim`; this is where the similar lists come from.) */
test("the similar index is identical with and without the banned card", () => {
  // A legal twin of Krenko, so there ARE similar lists to compare (the banned card is a Krenko-alike too).
  const twin = mk("Goblin Chief", krenko.tags!.abilities as unknown[], {}, ["goblin"]);
  const legal = [...LEGAL, twin];
  const similarOf = (a: PartnerArtifact, decks: DeckCard[]) => {
    const byName = new Map(decks.map((d) => [d.card.name, d] as const));
    const si = similarIndex(a.index.flatMap((e, id) => { const d = byName.get(e.name); return d && commanderPlayable(d) ? [{ id, name: e.name, tags: d.tags }] : []; }));
    return a.index.map((_, id) => si.similarTo(id, { perTier: { same: 12, close: 12, output: 8 } }));
  };
  const without = buildPartnerArtifact(legal, H);
  const withBanned = buildPartnerArtifact([...legal, dockside(false)], H);
  addBannedPages(withBanned, [dockside(true)]);
  // the banned card is also offered to the similar pass WITH its tags, exactly as build-static's deckByName holds it: it is absent from the index, so it cannot be a candidate
  const a = similarOf(without, legal);
  const b = similarOf(withBanned, [...legal, dockside(true)]);
  expect(a.flat().length).toBeGreaterThan(0);
  expect(JSON.stringify(b)).toBe(JSON.stringify(a));
});

/** THE BANNED CARD IS FOUND BY NAME (#1849): a tiny file of its own, `[name, slug]` pairs and nothing else, beside the name index and never inside it. */
test("bannedNamesOf lists each page's name and slug, sorted by name, and the name index bytes are the same with and without it", () => {
  const a = buildPartnerArtifact([...LEGAL, dockside(false)], H);
  const before = JSON.stringify({ types: a.typeNames, cards: a.index });
  const pages = addBannedPages(a, [dockside(true), { ...dockside(true), card: { ...dockside(true).card, name: "Ancestral Recall" } }]);
  const names = bannedNamesOf(pages);
  expect(names).toEqual([["Ancestral Recall", "ancestral-recall"], ["Dockside Extortionist", "dockside-extortionist"]]);
  // nothing but the pair: no tags, no read state, no identity
  expect(JSON.stringify(names)).toBe('[["Ancestral Recall","ancestral-recall"],["Dockside Extortionist","dockside-extortionist"]]');
  // the name index as build-static writes it is byte-identical whether or not the names file was derived
  expect(JSON.stringify({ types: a.typeNames, cards: a.index })).toBe(before);
  expect(before).not.toContain("Dockside");
});
