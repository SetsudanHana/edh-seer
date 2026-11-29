import { expect, test } from "vitest";
import { indexRows, notLegalKind, partitionPopulation, phraseShape, readStateOf, scopeOf, serialise, serialiseCards, staleRow, summarise, sumsTo, type CardFacts, type CensusRow, type PopCard } from "./grammar-census-core.js";

const facts = (over: Partial<CardFacts>): CardFacts => ({ name: "Card", hasAnswer: true, answerMatchesText: true, grammarComplete: false, clausesRead: 0, clausesTotal: 1, ...over });

test("a card with NO clause record and a grammar that cannot read it is counted, as unread", () => {
  const r = readStateOf(facts({ name: "Orphan", hasAnswer: false, answerMatchesText: false, grammarComplete: false, clausesRead: 1, clausesTotal: 3, blocker: { kind: "action", phrase: "Orphan does 3 weird things" } }));
  expect(r).toEqual({ readState: "unread", reason: "no-record", clausesRead: 1, clausesTotal: 3, blocker: { kind: "action", shape: "~ does N weird things" } });
});

test("a record bought for text the card no longer prints is unread when the grammar is blocked, grammar-read when it is not", () => {
  expect(readStateOf(facts({ answerMatchesText: false, grammarComplete: false })).reason).toBe("stale-answer");
  expect(readStateOf(facts({ answerMatchesText: false, grammarComplete: true, rowSource: "grammar", clausesRead: 2, clausesTotal: 2 }))).toMatchObject({ readState: "grammar-read", reason: "grammar-only" });
});

test("the four read rules, in order", () => {
  expect(readStateOf(facts({ hasAnswer: false, answerMatchesText: false, grammarComplete: true, rowSource: "grammar" })).reason).toBe("grammar-only");
  expect(readStateOf(facts({ rowSource: "grammar", grammarComplete: true })).reason).toBe("switched");
  expect(readStateOf(facts({ rowSource: "model", grammarComplete: true, vsModel: { same: true } }))).toMatchObject({ readState: "grammar-read", reason: "same-as-stored" });
  expect(readStateOf(facts({ rowSource: "model", grammarComplete: true, vsModel: { same: false, key: "abilities:1->2" } }))).toMatchObject({ readState: "model-read", reason: "bought" });
  expect(readStateOf(facts({ rowSource: "model", grammarComplete: false }))).toMatchObject({ readState: "model-read", reason: "bought" });
});

test("phrase shapes fold the name, numbers and mana", () => {
  expect(phraseShape("Sol Ring deals 3 damage to {R}{R} each of the things", "Sol Ring")).toBe("~ deals N damage to {}{}");
  expect(phraseShape(undefined, "X")).toBe("(none)");
});

test("scope: a sticker, a banned card, a not-legal card and an upcoming spoiler", () => {
  expect(scopeOf({ sticker: false, commander: "legal", upcoming: false })).toBe("in");
  expect(scopeOf({ sticker: false, commander: "not_legal", upcoming: true })).toBe("in");
  // #1849: derive-corpus derives a banned card (it has a page), so it is in the denominator.
  expect(scopeOf({ sticker: false, commander: "banned", upcoming: false })).toBe("in");
  expect(scopeOf({ sticker: false, commander: "not_legal", upcoming: false })).toBe("not-legal");
  expect(scopeOf({ sticker: true, commander: "legal", upcoming: false })).toBe("sticker");
  expect(notLegalKind("Scheme", "scheme")).toBe("scheme");
  expect(notLegalKind("Artifact — Attraction", "normal")).toBe("attraction");
  expect(notLegalKind("Creature", "normal")).toBe("other");
});

// A FIXTURE OF ONE EACH: a token (outside the denominator), a grammar-only card, a model-read card, an unread card.
const row = (f: CardFacts, verbs: string[] = [], vs?: CensusRow["vs"]): CensusRow => ({ name: f.name, read: readStateOf(f), verbs, ...(vs ? { vs } : {}) });
const FIXTURE_CARDS: CardFacts[] = [
  facts({ name: "Grammar Only", hasAnswer: false, answerMatchesText: false, rowSource: "grammar", grammarComplete: true, clausesRead: 2, clausesTotal: 2 }),
  facts({ name: "Switched", rowSource: "grammar", grammarComplete: true, clausesRead: 1, clausesTotal: 1 }),
  facts({ name: "Bought", rowSource: "model", grammarComplete: true, clausesRead: 1, clausesTotal: 1 }),
  facts({ name: "Bought Blocked", rowSource: "model", grammarComplete: false, clausesRead: 1, clausesTotal: 2, blocker: { kind: "trigger", phrase: "Whenever Bought Blocked does 4 odd things" } }),
  facts({ name: "No Record", hasAnswer: false, answerMatchesText: false, grammarComplete: false, clausesRead: 0, clausesTotal: 1, blocker: { kind: "action", phrase: "weird" } }),
  facts({ name: "No Record Two", hasAnswer: false, answerMatchesText: false, grammarComplete: false, clausesRead: 0, clausesTotal: 1, blocker: { kind: "action", phrase: "weird" } }),
];

test("the fold of a fixture: states, rules, coverage, blockers, differ groups and verb carriers", () => {
  const rows = FIXTURE_CARDS.map((f) => row(f, f.name === "Switched" ? ["gains-control"] : f.name === "Bought" ? ["phases-out", "prevented"] : [], f.name === "Bought" ? { same: false, key: "abilities:1->2" } : undefined));
  const c = summarise(rows, { "abilities:1->2": "grammar right" });
  expect(c.states).toEqual({ "grammar-read": 2, "model-read": 2, unread: 2 });
  expect(sumsTo(c, FIXTURE_CARDS.length)).toBe(true);
  expect(c.reasons).toEqual({ "grammar-read:grammar-only": 1, "grammar-read:switched": 1, "model-read:bought": 2, "unread:no-record": 2 });
  expect(c.coverage).toEqual({ clausesRead: 5, clausesTotal: 8, cardsFullyRead: 3, cardsPartlyRead: 1, cardsNoneRead: 2 });
  expect(c.blockers.map((b) => [b.key, b.cards])).toEqual([["action: weird", 2], ["trigger: whenever ~ does N odd things", 1]]);
  expect(c.blockers[0]!.examples).toEqual(["No Record", "No Record Two"]);
  expect(c.vsModel).toMatchObject({ comparable: 1, same: 0, differ: 1, groups: { "abilities:1->2": { cards: 1, label: "grammar right", examples: ["Bought"] } } });
  expect(c.verbCarriers).toEqual({
    "gains-control": { "grammar-read": 1, "model-read": 0, unread: 0 },
    "phases-out": { "grammar-read": 0, "model-read": 1, unread: 0 },
    prevented: { "grammar-read": 0, "model-read": 1, unread: 0 },
  });
});


const card = (id: string, name: string, over: Partial<PopCard> & { commander?: string; upcoming?: boolean; sticker?: boolean } = {}): PopCard => ({
  id, name, typeLine: over.typeLine, layout: over.layout, derived: over.derived ?? false,
  scope: { sticker: over.sticker ?? false, commander: over.commander ?? "legal", upcoming: over.upcoming ?? false },
});

test("the partition classes every card once: legal, banned and upcoming in; not-legal and sticker out; an out-of-scope card with a clause doc is derived-outside, in no other class", () => {
  const cards = [
    card("1", "Legal"), card("2", "Spoiler", { commander: "not_legal", upcoming: true }),
    card("3", "Ban", { commander: "banned" }), card("4", "Scheme Card", { commander: "not_legal", typeLine: "Scheme", layout: "scheme" }),
    card("5", "Plain Not Legal", { commander: "not_legal" }), card("6", "Sticker Card", { sticker: true }),
    card("7", "Leisure Bicycle", { commander: "not_legal", derived: true }), card("8", "Banned But Bought", { commander: "banned", derived: true }),
    card("9", "Sticker Bought", { sticker: true, derived: true }),
  ];
  const p = partitionPopulation(cards);
  expect(p.inScope).toEqual(["1", "2", "3", "8"]);
  expect(p.excluded).toEqual({ banned: 0, "not-legal": 2, sticker: 2 });
  expect(p.bannedNames).toEqual([]);
  expect(p.notLegalKinds).toEqual({ scheme: 1, other: 1 });
  expect(p.derivedOutside).toEqual([{ id: "7", name: "Leisure Bicycle", scope: "not-legal" }]);
  // the classes partition `cards`: nothing counted twice, nothing dropped
  expect(p.inScope.length + p.excluded.banned + p.excluded["not-legal"] + p.excluded.sticker + p.derivedOutside.length).toBe(cards.length);
});

test("a token row is neither a census row nor a verb carrier: indexRows drops it, even under a card's own oracle id", () => {
  const rows = [
    { oracleId: "1", clauseSource: "grammar" as const, abilities: [{ emits: [{ verb: "gains-control" }] }] },
    { oracleId: "tok", isToken: true, clauseSource: "model" as const, abilities: [{ emits: [{ verb: "phases-out" }] }] },
    { oracleId: "2", isToken: true, clauseSource: "model" as const, abilities: [{ emits: [{ verb: "prevented" }] }] },
  ];
  const index = indexRows(rows);
  expect([...index.keys()]).toEqual(["1"]);
  // fold only the in-scope cards, reading verbs off the index, as the instrument does: the token rows' verbs never appear
  const inScope = ["1", "2"];
  const census: CensusRow[] = inScope.map((id) => ({ name: id, read: readStateOf(facts({ name: id, rowSource: index.get(id)?.clauseSource, grammarComplete: !!index.get(id) })), verbs: (index.get(id)?.abilities ?? []).flatMap((a) => a.emits.map((e) => e.verb)) }));
  const c = summarise(census);
  expect(census).toHaveLength(2);
  expect(c.verbCarriers["gains-control"]!["grammar-read"]).toBe(1);
  expect(c.verbCarriers["phases-out"]).toEqual({ "grammar-read": 0, "model-read": 0, unread: 0 });
  expect(c.verbCarriers.prevented).toEqual({ "grammar-read": 0, "model-read": 0, unread: 0 });
});

test("a MODEL row for a grammar-complete card whose answer is stale is a stale row (the census refuses it), and rule 1 needs a grammar row", () => {
  const stale = facts({ name: "Erratum", rowSource: "model", rowHash: "A", answerHash: "A", textHash: "B", hasAnswer: true, answerMatchesText: false, grammarComplete: true });
  expect(staleRow(stale)).toBe(true);
  // the same card with a fresh GRAMMAR row is fine, and is grammar-read by rule 1
  const fresh = facts({ name: "Erratum", rowSource: "grammar", rowHash: "B", answerHash: "A", textHash: "B", hasAnswer: true, answerMatchesText: false, grammarComplete: true });
  expect(staleRow(fresh)).toBe(false);
  expect(readStateOf(fresh)).toMatchObject({ readState: "grammar-read", reason: "grammar-only" });
  // rule 1 does not fire on the model row: the card is unread (its answer is for old text)
  expect(readStateOf(stale)).toMatchObject({ readState: "unread", reason: "stale-answer" });
  // a grammar row from other text, and a model row from an answer it does not carry, are stale too
  expect(staleRow(facts({ rowSource: "grammar", rowHash: "X", textHash: "B" }))).toBe(true);
  expect(staleRow(facts({ rowSource: "model", rowHash: "X", answerHash: "A", textHash: "A", answerMatchesText: true }))).toBe(true);
  expect(staleRow(facts({ rowSource: "model", rowHash: "A", answerHash: "A", textHash: "A", answerMatchesText: true, grammarComplete: true }))).toBe(false);
  expect(staleRow(facts({}))).toBe(false);
});

test("output is byte-identical whatever order the rows and keys arrive in", () => {
  const rows = FIXTURE_CARDS.map((f) => row(f));
  const a = serialise(summarise(rows)), b = serialise(summarise([...rows].reverse()));
  expect(b).toBe(a);
  expect(serialiseCards([...rows].reverse())).toBe(serialiseCards(rows));
  expect(serialise({ b: 1, a: { d: 1, c: 2 } })).toBe('{\n "a": {\n  "c": 2,\n  "d": 1\n },\n "b": 1\n}\n');
});
