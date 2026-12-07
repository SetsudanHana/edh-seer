/** The census's classification of the twelve gap-table cards (spec section 2.9) against that table. Mongo-free: the card text, its stored clause record and its derived abilities are
 *  checked in (`fixtures/engine-census-gap-cards.json`, dumped from Mongo at DERIVE_VERSION 611); the segmenter and the grammar run live on the text. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { grammarClauseRecords, segment } from "@edh-seer/tagger";
import { classifyCard, deckShares, E5B_COVERAGE, quantile, sentenceCount, worklist, type PopCard, type AbilityLike, type CardCensus, type StoredClause } from "./engine-census-core.js";

interface Fx { name: string; oracleText: string; keywords: string[]; typeLine: string; clauseSource: "grammar" | "model"; stored?: StoredClause[]; abilities: AbilityLike[]; unknownTriggers?: unknown[]; unclaimed?: unknown[] }
const FIXTURE = JSON.parse(readFileSync(new URL("./fixtures/engine-census-gap-cards.json", import.meta.url), "utf8")) as Fx[];

function census(name: string): CardCensus {
  const f = FIXTURE.find((x) => x.name === name)!;
  const grammar = grammarClauseRecords({ name: f.name, oracleText: f.oracleText, keywords: f.keywords, typeLine: f.typeLine });
  return classifyCard({ name, segments: segment(f.oracleText, f.keywords, f.typeLine), ...(f.stored ? { stored: f.stored } : {}), abilities: f.abilities, clauseSource: f.clauseSource, grammar },
    { unknownTriggers: (f.unknownTriggers?.length ?? 0) > 0, unclaimed: (f.unclaimed?.length ?? 0) > 0 });
}
const rules = (c: CardCensus) => c.clauses.filter((k) => k.rules);

describe("the gap table (spec 2.9): executable now / with CF1 / with CF1+CF2, and the step that clears the card", () => {
  // [card, now, cf1, cf12, step that first makes it executable]
  const rows: [string, boolean, boolean, boolean, string][] = [
    ["Braids, Arisen Nightmare", false, false, false, "CF4"],   // (b), CF4
    ["Faithless Looting", true, true, true, "none"],           // (a); flashback is a keyword clause, not a rules clause
    ["Evolving Wilds", true, true, true, "none"],              // (a): the cost is paid, not performed; `tap it` is the put's state
    ["Sol Ring", true, true, true, "none"],                    // none
    ["Tireless Tracker", false, true, true, "CF1"],            // (a): self on the effect subject, from the grammar reading
    ["Big Score", true, true, true, "none"],                   // (b): the additional cost is a CF3 field, reported as laterNeeds, not gating
    ["Rhystic Study", false, true, true, "CF1"],               // (a): may from the stored clause; unless already on derive
    ["Austere Command", false, false, false, "list"],          // modes are CF1's; `destroy` is outside E5b's coverage list
    ["Jet Medallion", true, true, true, "none"],               // none
    ["Fertilid", true, true, true, "none"],                    // (a): the remove-counter is the cost
    ["Artisan of Kozilek", false, true, true, "CF1"],          // (a): may; annihilator is a keyword clause
    ["Kamiz, Obscura Oculus", false, false, false, "list"],    // (b): cant / connive / grant-ability are outside the list
  ];
  for (const [name, now, cf1, cf12, step] of rows) {
    it(name, () => {
      const c = census(name);
      expect([c.executable.now, c.executable.cf1, c.executable.cf12, c.step]).toEqual([now, cf1, cf12, step]);
    });
  }
  it("the fixture holds exactly the twelve cards", () => { expect(FIXTURE.map((f) => f.name).sort()).toEqual(rows.map((r) => r[0]).sort()); });
});

describe("per-card detail the table states", () => {
  it("Braids: may is on the stored clause only; the if-did family and for-each are carried nowhere; the grammar stops at the opponents' link; draw is stored before the life loss", () => {
    const [k] = rules(census("Braids, Arisen Nightmare"));
    expect(k!.links.map((l) => [l.name, l.derive, l.stored, l.carriedBy])).toEqual([["may", false, true, "CF1"], ["if-did", false, false, null], ["for-each", false, false, null]]);
    expect(k!.reasons).toEqual([{ text: "link: may", step: "CF1" }, { text: "link: if you do, who doesn't, for each", step: "CF4" }]);
    expect(k!.actions).toEqual(["sacrifice", "draw", "lose-life"]);
    expect(k!.nAbilities).toBe(3);
    expect(k!.class).toBe("unknown");
    expect(k!.grammar).toEqual({ complete: false, stopsAt: "for each opponent who doesn't", clauseRead: false });
    expect(k!.order).toMatchObject({ comparable: true, same: false, stored: ["sacrifice", "draw", "lose-life"], printed: ["sacrifice", "lose-life", "draw"] });
  });
  it("Faithless Looting: the discard lives in the stored clause and in a `\"\"` ability's emits; `then` is order only", () => {
    const k = rules(census("Faithless Looting"))[0]!;
    expect(k.actions).toEqual(["draw", "discard"]);
    expect(k.emptyKindAbilities).toBe(1);
    expect(k.links.map((l) => l.name)).toEqual(["then"]);
    expect(k.order).toMatchObject({ comparable: true, source: "grammar", same: true });
    expect(census("Faithless Looting").clauses.find((c) => c.kind === "keyword")!.rules).toBe(false);
  });
  it("Evolving Wilds: the sacrifice is the cost, so the performed actions are search, put, shuffle", () => {
    const k = rules(census("Evolving Wilds"))[0]!;
    expect(k.costActions).toEqual(["sacrifice"]);
    expect(k.actions).toEqual(["search", "put", "shuffle"]);
    expect(census("Evolving Wilds").unclaimed).toBe(true);
  });
  it("Tireless Tracker: investigate is create; the counter's subject lost the self the grammar reading has", () => {
    const [a, b] = rules(census("Tireless Tracker"));
    expect(a!.actions).toEqual(["create"]);
    expect(b!.reasons).toEqual([{ text: "derive: self on the effect subject", step: "CF1" }]);
  });
  it("Big Score: the additional cost is reported as a later need (CF3), the discard is a drawback", () => {
    const [a, b] = rules(census("Big Score"));
    expect(a!.laterNeeds).toEqual(["additional-cost"]);
    expect(a!.class).toBe("drawback");
    expect(b!.laterNeeds).toEqual([]);
  });
  it("Rhystic Study: may is stored, not derived; unless is derived", () => {
    const k = rules(census("Rhystic Study"))[0]!;
    expect(k.links.map((l) => [l.name, l.derive, l.stored, l.carriedBy])).toEqual([["may", false, true, "CF1"], ["unless", true, true, "derive"]]);
  });
  it("Austere Command: the header is unhandled by kind, each mode too, and the modes' destroy is outside the coverage list", () => {
    const c = census("Austere Command");
    expect(c.clauses.map((k) => k.kind)).toEqual(["modal", "mode", "mode", "mode", "mode"]);
    expect(c.clauses[0]!.reasons).toEqual([{ text: "kind: modal", step: "CF1" }]);
    expect(c.clauses[0]!.executable).toEqual({ now: false, cf1: true, cf12: true });
    expect(c.clauses[1]!.reasons).toEqual([{ text: "kind: mode", step: "CF1" }, { text: "action: destroy", step: "list" }]);
    expect(E5B_COVERAGE.has("destroy")).toBe(false);
  });
  it("Fertilid: the remove-counter cost and its `counter-removed` event are not actions", () => {
    const k = rules(census("Fertilid"))[1]!;
    expect(k.costActions).toEqual(["remove-counter"]);
    expect(k.actions).toEqual(["search", "put", "shuffle"]);
  });
  it("Artisan of Kozilek: the cast trigger's may is stored, not derived", () => {
    const k = rules(census("Artisan of Kozilek"))[0]!;
    expect(k.links.map((l) => [l.name, l.derive, l.stored])).toEqual([["may", false, true]]);
    expect(k.executable).toEqual({ now: false, cf1: true, cf12: true });
  });
  it("Kamiz: the grammar stops at 'then choose another attacking creature with lesser power'; the connive's draw and discard are not separate actions", () => {
    const k = rules(census("Kamiz, Obscura Oculus"))[0]!;
    expect(k.grammar.stopsAt).toBe("then choose another attacking creature with lesser power");
    expect(k.actions).toEqual(["cant", "connive", "grant-ability"]);
    expect(k.actionsOutside).toEqual(["cant", "connive", "grant-ability"]);
  });
  it("Sol Ring and Jet Medallion: nothing outstanding", () => {
    expect(rules(census("Sol Ring"))[0]!.actions).toEqual(["add-mana"]);
    expect(rules(census("Jet Medallion"))[0]!.reasons).toEqual([]);
  });
});

describe("helpers", () => {
  it("sentenceCount folds quoted text", () => { expect(sentenceCount('Draw a card. It gains "Do this. Do that." until end of turn.')).toBe(2); });
  it("quantile is the floor index", () => { expect(quantile([1, 2, 3, 4], 0.5)).toBe(2); expect(quantile([], 0.5)).toBeNaN(); });
});

describe("synthetic clauses", () => {
  const one = (text: string, stored: StoredClause["actions"], abilities: AbilityLike[] = [], kind: "ability" | "chapter" = "ability") =>
    classifyCard({ name: "X", segments: [{ id: 1, kind, text, abilityType: "static" }], stored: [{ id: 1, actions: stored }], abilities, clauseSource: "model" }).clauses[0]!;
  it("a bare stored `tap` in an enters-tapped clause is the state, not an action", () => {
    expect(one("This land enters tapped.", [{ verb: "tap", object: "this land" }]).executable.now).toBe(true); // E4a's replacement, no effect action to run
    expect(one("This land enters tapped.", [{ verb: "tap", object: "this land" }]).actions).toEqual([]);
  });
  it("a tap right after a put of the same object is the put's state (Cultivate, Terramorphic Expanse)", () => {
    const k = one("Search your library for a basic land card, put it onto the battlefield tapped, then shuffle.", [{ verb: "search", object: "x" }, { verb: "put", object: "a basic land card" }, { verb: "tap", object: "a basic land card" }, { verb: "shuffle", object: "your library" }]);
    expect(k.actions).toEqual(["search", "put", "shuffle"]);
  });
  it("a chapter clause is unhandled by kind at every level", () => {
    const k = one("Draw a card.", [{ verb: "draw", object: "a card" }], [], "chapter");
    expect(k.executable).toEqual({ now: false, cf1: false, cf12: false });
    expect(k.reasons).toEqual([{ text: "kind: chapter", step: "kind" }]);
  });
  it("an unexplained empty-kind emit is an action, an explained one is not", () => {
    const ab = (verbs: string[]): AbilityLike[] => [{ clause: 1, effect: { kind: "" }, emits: verbs.map((verb) => ({ verb })) }];
    expect(one("Destroy target creature.", [], ab(["dies"])).actions).toEqual(["dies"]);
    expect(one("Sacrifice a creature.", [{ verb: "sacrifice", object: "a creature" }], ab(["sacrifice", "dies"])).actions).toEqual(["sacrifice"]);
  });
  it("a link the stored clause alone carries is CF1's; one nothing carries is not scheduled", () => {
    expect(one("You may draw a card.", [{ verb: "draw", object: "a card", optional: true }]).reasons).toEqual([{ text: "link: may", step: "CF1" }]);
    expect(one("Draw a card. Otherwise, discard a card.", [{ verb: "draw", object: "a card" }, { verb: "discard", object: "a card" }]).reasons).toEqual([{ text: "link: otherwise", step: "grammar" }]);
  });
  it("worklist orders by deck weight; deckShares counts distinct nonland cards with rules text", () => {
    const mk = (id: string, decks: number, exec: boolean, isLand = false): PopCard => ({ id, name: id, isLand, decks, census: { ...classifyCard({ name: id, segments: [{ id: 1, kind: "ability", text: "x" }], stored: [{ id: 1, actions: [{ verb: exec ? "draw" : "destroy" }] }], abilities: [] }) } });
    const cards = [mk("a", 1, false), mk("b", 5, false), mk("c", 9, true), mk("l", 9, false, true)];
    expect(worklist(cards).map((w) => w.name)).toEqual(["l", "b", "a"]);
    const d = deckShares([{ id: "d", cardIds: ["a", "b", "c", "c", "l"] }], new Map(cards.map((c) => [c.id, c])));
    expect(d.perDeck[0]).toMatchObject({ n: 3, now: 1 / 3 });
  });
});
