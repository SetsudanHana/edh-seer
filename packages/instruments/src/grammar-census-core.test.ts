import { expect, test } from "vitest";
import { notLegalKind, phraseShape, readStateOf, scopeOf, serialise, serialiseCards, summarise, sumsTo, type CardFacts, type CensusRow } from "./grammar-census-core.js";

const facts = (over: Partial<CardFacts>): CardFacts => ({ name: "Card", hasAnswer: true, answerMatchesText: true, grammarComplete: false, clausesRead: 0, clausesTotal: 1, ...over });

test("a card with NO clause record and a grammar that cannot read it is counted, as unread", () => {
  const r = readStateOf(facts({ name: "Orphan", hasAnswer: false, answerMatchesText: false, grammarComplete: false, clausesRead: 1, clausesTotal: 3, blocker: { kind: "action", phrase: "Orphan does 3 weird things" } }));
  expect(r).toEqual({ readState: "unread", reason: "no-record", clausesRead: 1, clausesTotal: 3, blocker: { kind: "action", shape: "~ does N weird things" } });
});

test("a record bought for text the card no longer prints is unread when the grammar is blocked, grammar-read when it is not", () => {
  expect(readStateOf(facts({ answerMatchesText: false, grammarComplete: false })).reason).toBe("stale-answer");
  expect(readStateOf(facts({ answerMatchesText: false, grammarComplete: true, clausesRead: 2, clausesTotal: 2 }))).toMatchObject({ readState: "grammar-read", reason: "grammar-only" });
});

test("the four read rules, in order", () => {
  expect(readStateOf(facts({ hasAnswer: false, answerMatchesText: false, grammarComplete: true })).reason).toBe("grammar-only");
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
  expect(scopeOf({ sticker: false, commander: "banned", upcoming: false })).toBe("banned");
  expect(scopeOf({ sticker: false, commander: "not_legal", upcoming: false })).toBe("not-legal");
  expect(scopeOf({ sticker: true, commander: "legal", upcoming: false })).toBe("sticker");
  expect(notLegalKind("Scheme", "scheme")).toBe("scheme");
  expect(notLegalKind("Artifact — Attraction", "normal")).toBe("attraction");
  expect(notLegalKind("Creature", "normal")).toBe("other");
});

// A FIXTURE OF ONE EACH: a token (outside the denominator), a grammar-only card, a model-read card, an unread card.
const row = (f: CardFacts, verbs: string[] = [], vs?: CensusRow["vs"]): CensusRow => ({ name: f.name, read: readStateOf(f), verbs, ...(vs ? { vs } : {}) });
const FIXTURE_CARDS: CardFacts[] = [
  facts({ name: "Grammar Only", hasAnswer: false, answerMatchesText: false, grammarComplete: true, clausesRead: 2, clausesTotal: 2 }),
  facts({ name: "Switched", rowSource: "grammar", grammarComplete: true, clausesRead: 1, clausesTotal: 1 }),
  facts({ name: "Bought", rowSource: "model", grammarComplete: true, clausesRead: 1, clausesTotal: 1 }),
  facts({ name: "Bought Blocked", rowSource: "model", grammarComplete: false, clausesRead: 1, clausesTotal: 2, blocker: { kind: "trigger", phrase: "Whenever Bought Blocked does 4 odd things" } }),
  facts({ name: "No Record", hasAnswer: false, answerMatchesText: false, grammarComplete: false, clausesRead: 0, clausesTotal: 1, blocker: { kind: "action", phrase: "weird" } }),
  facts({ name: "No Record Two", hasAnswer: false, answerMatchesText: false, grammarComplete: false, clausesRead: 0, clausesTotal: 1, blocker: { kind: "action", phrase: "weird" } }),
];

test("the three states sum to the denominator on the fixture; the token is outside it and counted by class", () => {
  const tokenScope = { sticker: false, commander: undefined, upcoming: false };
  // A token is not a `cards` document at all: the census reads `tokens` separately and never builds a row for it.
  expect(scopeOf(tokenScope)).toBe("not-legal");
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

test("output is byte-identical whatever order the rows and keys arrive in", () => {
  const rows = FIXTURE_CARDS.map((f) => row(f));
  const a = serialise(summarise(rows)), b = serialise(summarise([...rows].reverse()));
  expect(b).toBe(a);
  expect(serialiseCards([...rows].reverse())).toBe(serialiseCards(rows));
  expect(serialise({ b: 1, a: { d: 1, c: 2 } })).toBe('{\n "a": {\n  "c": 2,\n  "d": 1\n },\n "b": 1\n}\n');
});
