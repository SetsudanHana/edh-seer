import { expect, test } from "vitest";
import { segmentHash } from "@edh-seer/tagger";
import { partnerShardOf, type CardPageRecord } from "./partners-core.js";
import { StaleReadRowsError, attachPageReads, pageReadFor, type PageCardDoc, type PageReadSources } from "./page-read.js";

/** REAL CARD TEXT (Mongo `cards`, 2026-11-29), the same cards the census coverage test reads. */
const ELVES: PageCardDoc = { _id: "id-elves", name: "Llanowar Elves", typeLine: "Creature — Elf Druid", keywords: [], oracleText: "{T}: Add {G}." };
const AJANI: PageCardDoc = { _id: "id-ajani", name: "Ajani Resolute", typeLine: "Legendary Planeswalker — Ajani", keywords: [], oracleText: "Whenever you gain life, put a loyalty counter on Ajani.\n0: You gain 1 life.\n−4: Create a 2/2 white Cat Soldier creature token named Ajani's Pridemate with \"Whenever you gain life, put a +1/+1 counter on this token.\"\n−10: You get an emblem with \"Creatures you control get +2/+2.\"" };
const KAYA: PageCardDoc = { _id: "id-kaya", name: "Kaya the Inexorable", typeLine: "Legendary Planeswalker — Kaya", keywords: [], oracleText: "+1: Put a ghostform counter on up to one target nontoken creature. It gains \"When this creature dies or is put into exile, return it to its owner's hand and create a 1/1 white Spirit creature token with flying.\"\n−3: Exile target nonland permanent.\n−7: You get an emblem with \"At the beginning of your upkeep, you may cast a legendary spell from your hand, from your graveyard, or from among cards you own in exile without paying its mana cost.\"" };
const hashOf = (c: PageCardDoc) => segmentHash(c.oracleText ?? "", c.typeLine ?? "", c.keywords ?? []);

/** Elves: no stored answer, the derived row says grammar (grammar-only). Ajani: a bought answer for the printed text, grammar blocked (model-read). Kaya: no clause record,
 *  grammar blocked (unread). Kaya-old: a record bought for text since changed, grammar blocked (unread, stale-answer). */
const SOURCES: PageReadSources = {
  answers: new Map([["id-ajani", { segmentHash: hashOf(AJANI), canonical: [] }], ["id-old", { segmentHash: "superseded", canonical: [] }]]),
  rows: new Map([["id-elves", { clauseSource: "grammar" as const, segmentHash: hashOf(ELVES) }], ["id-ajani", { clauseSource: "model" as const, segmentHash: hashOf(AJANI) }]]),
  byName: () => null,
};
const OLD: PageCardDoc = { ...KAYA, _id: "id-old", name: "Kaya Old" };
/** OLD's derived row is from older text than its answer's: a stale row, which the census refuses a corpus for. */
SOURCES.rows = new Map([...SOURCES.rows, ["id-old", { clauseSource: "model" as const, segmentHash: "older" }]]);

test("a grammar-read card carries state grammar-read, every clause read, no blocker", () => {
  expect(pageReadFor(ELVES, SOURCES)).toEqual({ state: "grammar-read", clausesRead: 1, clausesTotal: 1 });
});

test("a model-read card (a bought answer for its printed text) is read, marked model-read, and keeps the grammar's coverage and blocker", () => {
  const r = pageReadFor(AJANI, SOURCES);
  expect(r.state).toBe("model-read");
  expect(r.clausesTotal).toBe(5);
  expect(r.clausesRead).toBe(4);
  expect(r.blocker).toEqual({ kind: "action", phrase: "put a loyalty counter on ajani" });
});

test("an unread card (no clause record, grammar blocked) and a stale-answer card are unread, and a blocked card never reads N of N", () => {
  for (const c of [KAYA, OLD]) {
    const r = pageReadFor(c, SOURCES);
    expect(r.state).toBe("unread");
    expect(r.clausesRead).toBeLessThan(r.clausesTotal);
    expect(r.blocker?.kind).toBeDefined();
  }
});

test("attachPageReads writes `read` on the record of every page card, by slug, and leaves the card document alone", () => {
  const cards = [ELVES, AJANI, KAYA];
  const slugOf = (c: PageCardDoc) => c.name.toLowerCase().replace(/ /g, "-");
  const shards = new Map<string, Record<string, CardPageRecord>>();
  for (const c of cards) {
    const s = partnerShardOf(slugOf(c));
    shards.set(s, { ...(shards.get(s) ?? {}), [slugOf(c)]: { name: c.name } as CardPageRecord });
  }
  const before = JSON.stringify(cards);
  const n = attachPageReads(shards, cards.map((c) => ({ name: c.name, slug: slugOf(c) })), partnerShardOf, (name) => cards.find((c) => c.name === name), SOURCES);
  expect(n).toBe(3);
  const read = (c: PageCardDoc) => shards.get(partnerShardOf(slugOf(c)))![slugOf(c)]!.read;
  expect([ELVES, AJANI, KAYA].map((c) => read(c)?.state)).toEqual(["grammar-read", "model-read", "unread"]);
  expect(JSON.stringify(cards)).toBe(before);
});

test("an old shard record with no `read` is a valid CardPageRecord and loads as is", () => {
  const old = JSON.parse('{"name":"Llanowar Elves"}') as CardPageRecord;
  expect(old.read).toBeUndefined();
});

test("a stale derived row refuses the build, naming the card (the census's staleRow, on the page path)", () => {
  const slug = "kaya-old";
  const shards = new Map([[partnerShardOf(slug), { [slug]: { name: OLD.name } as CardPageRecord }]]);
  const run = () => attachPageReads(shards, [{ name: OLD.name, slug }], partnerShardOf, () => OLD, SOURCES);
  expect(run).toThrow(StaleReadRowsError);
  expect(run).toThrow(/Kaya Old/);
  expect(shards.get(partnerShardOf(slug))![slug]!.read).toBeUndefined();
});

import { grammarClauseRecords } from "@edh-seer/tagger";
import { attachCardReads, cardReadState } from "./page-read.js";

/** SAME-AS-STORED (census rule 3): a bought answer for the printed text that the grammar reads identically, so the card is grammar-read although its derived row says model. */
const SAME: PageCardDoc = { ...ELVES, _id: "id-same", name: "Same As Stored" };
const SAME_SOURCES: PageReadSources = {
  ...SOURCES,
  answers: new Map([...SOURCES.answers, ["id-same", { segmentHash: hashOf(SAME), canonical: (grammarClauseRecords(SAME as never) as unknown as { records: never[] }).records }]]),
  rows: new Map([...SOURCES.rows, ["id-same", { clauseSource: "model" as const, segmentHash: hashOf(SAME) }]]),
};

test("cardReadState is the page's state, including a same-as-stored card whose row says model", () => {
  expect(cardReadState(SAME, SAME_SOURCES)).toBe("grammar-read");
  expect(cardReadState(SAME, SAME_SOURCES)).toBe(pageReadFor(SAME, SAME_SOURCES).state);
  expect([ELVES, AJANI, KAYA].map((c) => cardReadState(c, SOURCES))).toEqual(["grammar-read", "model-read", "unread"]);
});

test("attachCardReads writes `read` on each entry, skips a card with no document, and refuses a stale row without writing", () => {
  const cards = [ELVES, AJANI, KAYA, SAME];
  const entries = [...cards, { _id: "id-gone" }].map((card) => ({ card }) as { card: { _id: string }; read?: string });
  const counts = attachCardReads(entries as never, (id) => cards.find((c) => c._id === id), SAME_SOURCES);
  expect(entries.map((e) => e.read)).toEqual(["grammar-read", "model-read", "unread", "grammar-read", undefined]);
  expect(counts).toEqual({ "grammar-read": 2, "model-read": 1, unread: 1 });
  const stale = [{ card: OLD }, { card: ELVES }] as { card: { _id: string }; read?: string }[];
  expect(() => attachCardReads(stale as never, (id) => [OLD, ELVES].find((c) => c._id === id), SOURCES)).toThrow(StaleReadRowsError);
  expect(stale.map((e) => e.read)).toEqual([undefined, undefined]);
});
