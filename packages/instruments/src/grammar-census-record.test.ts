import { expect, test } from "vitest";
import { segmentHash } from "@edh-seer/tagger";
import { readOfCard } from "@edh-seer/tagger/read-state";
import { StaleReadRowsError, attachPageReads, pageReadFor, type PageCardDoc, type PageReadSources } from "@edh-seer/matcher/page-read";
import { staleRow, summarise, type CensusRow } from "./grammar-census-core.js";

/** THE CENSUS AND THE CARD-PAGE RECORD AGREE (#1862): the same four cards read by the census path (`readOfCard` -> `summarise`) and by the record path
 *  (`pageReadFor`, what build-static writes into `CardPageRecord.read`). Same real card text as packages/matcher/src/page-read.test.ts. */
const ELVES: PageCardDoc = { _id: "id-elves", name: "Llanowar Elves", typeLine: "Creature — Elf Druid", keywords: [], oracleText: "{T}: Add {G}." };
const AJANI: PageCardDoc = { _id: "id-ajani", name: "Ajani Resolute", typeLine: "Legendary Planeswalker — Ajani", keywords: [], oracleText: "Whenever you gain life, put a loyalty counter on Ajani.\n0: You gain 1 life.\n−4: Create a 2/2 white Cat Soldier creature token named Ajani's Pridemate with \"Whenever you gain life, put a +1/+1 counter on this token.\"\n−10: You get an emblem with \"Creatures you control get +2/+2.\"" };
const KAYA: PageCardDoc = { _id: "id-kaya", name: "Kaya the Inexorable", typeLine: "Legendary Planeswalker — Kaya", keywords: [], oracleText: "+1: Put a ghostform counter on up to one target nontoken creature. It gains \"When this creature dies or is put into exile, return it to its owner's hand and create a 1/1 white Spirit creature token with flying.\"\n−3: Exile target nonland permanent.\n−7: You get an emblem with \"At the beginning of your upkeep, you may cast a legendary spell from your hand, from your graveyard, or from among cards you own in exile without paying its mana cost.\"" };
/** A card whose derived row is from older text than its stored answer: the census refuses the corpus for it. */
const OLD: PageCardDoc = { ...KAYA, _id: "id-old", name: "Kaya Old" };
const hashOf = (c: PageCardDoc) => segmentHash(c.oracleText ?? "", c.typeLine ?? "", c.keywords ?? []);
const SRC: PageReadSources = {
  answers: new Map([["id-ajani", { segmentHash: hashOf(AJANI), canonical: [] }]]),
  rows: new Map([["id-elves", { clauseSource: "grammar" as const, segmentHash: hashOf(ELVES) }], ["id-ajani", { clauseSource: "model" as const, segmentHash: hashOf(AJANI) }]]),
  byName: () => null,
};
SRC.answers = new Map([...SRC.answers, ["id-old", { segmentHash: "superseded", canonical: [] }]]);
SRC.rows = new Map([...SRC.rows, ["id-old", { clauseSource: "model" as const, segmentHash: "older" }]]);

test("per card, the record's `read` is the census row's read; over the fixture, the census totals are the records' totals", () => {
  const cards = [ELVES, AJANI, KAYA];
  const rows: CensusRow[] = cards.map((c) => {
    const answer = SRC.answers.get(c._id), row = SRC.rows.get(c._id);
    return { name: c.name, read: readOfCard(c, { ...(answer ? { answer } : {}), ...(row ? { row } : {}) }).read, verbs: [] };
  });
  const records = cards.map((c) => pageReadFor(c, SRC));
  rows.forEach((r, i) => {
    const rec = records[i]!;
    expect(rec.state).toBe(r.read.readState);
    expect(rec.clausesRead).toBe(r.read.clausesRead);
    expect(rec.clausesTotal).toBe(r.read.clausesTotal);
    expect(rec.blocker?.kind).toBe(r.read.blocker?.kind);
    expect(rec.blocker?.phrase).toBe(r.read.blocker?.shape);
  });
  const census = summarise(rows);
  const states = { "grammar-read": 0, "model-read": 0, unread: 0 };
  for (const r of records) states[r.state]++;
  expect(census.states).toEqual(states);
  expect(states).toEqual({ "grammar-read": 1, "model-read": 1, unread: 1 });
  expect(census.coverage.clausesRead).toBe(records.reduce((n, r) => n + r.clausesRead, 0));
  expect(census.coverage.clausesTotal).toBe(records.reduce((n, r) => n + r.clausesTotal, 0));
  expect(census.blockers.map((b) => b.key).sort()).toEqual(records.flatMap((r) => (r.blocker ? [`${r.blocker.kind}: ${r.blocker.phrase}`] : [])).sort());
});

test("a stale-row card is refused on both paths: the census's staleRow flags it, the page build throws naming it", () => {
  const answer = SRC.answers.get(OLD._id)!, row = SRC.rows.get(OLD._id)!;
  expect(staleRow(readOfCard(OLD, { answer, row }).facts)).toBe(true);
  for (const ok of [ELVES, AJANI, KAYA]) expect(staleRow(readOfCard(ok, { ...(SRC.answers.get(ok._id) ? { answer: SRC.answers.get(ok._id)! } : {}), ...(SRC.rows.get(ok._id) ? { row: SRC.rows.get(ok._id)! } : {}) }).facts)).toBe(false);
  const slug = "kaya-old", shard = (_: string) => "s";
  const shards = new Map([["s", { [slug]: { name: OLD.name } as never }]]);
  expect(() => attachPageReads(shards, [{ name: OLD.name, slug }], shard, () => OLD, SRC)).toThrow(StaleReadRowsError);
});
