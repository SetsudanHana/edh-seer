/** The census's classification of the twelve gap-table cards (spec section 2.9) against that table. Mongo-free: the card text, its stored clause record and its derived abilities are
 *  checked in (`fixtures/engine-census-gap-cards.json`, dumped from Mongo at DERIVE_VERSION 611); the segmenter and the grammar run live on the text. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { grammarClauseRecords, segment } from "@edh-seer/tagger";
import { classifyCard, E5B_COVERAGE, LITERAL_OPTIONS, sentenceCount, type AbilityLike, type CardCensus, type StoredClause } from "@edh-seer/matcher/sim-clause-census";
import { cf2Composition, deckShares, headline, laterSizing, marginalGains, quantile, worklist, type PopCard } from "./engine-census-core.js";

interface Fx { landFetch?: { tapped?: boolean }; name: string; oracleText: string; keywords: string[]; typeLine: string; clauseSource: "grammar" | "model"; stored?: StoredClause[]; abilities: AbilityLike[]; unknownTriggers?: unknown[]; unclaimed?: unknown[] }
const FIXTURE = JSON.parse(readFileSync(new URL("./fixtures/engine-census-gap-cards.json", import.meta.url), "utf8")) as Fx[];

function census(name: string): CardCensus {
  const f = FIXTURE.find((x) => x.name === name)!;
  const grammar = grammarClauseRecords({ name: f.name, oracleText: f.oracleText, keywords: f.keywords, typeLine: f.typeLine });
  return classifyCard({ name, segments: segment(f.oracleText, f.keywords, f.typeLine), ...(f.stored ? { stored: f.stored } : {}), abilities: f.abilities, clauseSource: f.clauseSource, ...(f.landFetch ? { landFetch: f.landFetch } : {}), grammar },
    { unknownTriggers: (f.unknownTriggers?.length ?? 0) > 0, unclaimed: (f.unclaimed?.length ?? 0) > 0 });
}
const rules = (c: CardCensus) => c.clauses.filter((k) => k.rules);

describe("the gap table (spec 2.9): class, and the step the census credits", () => {
  // [card, 2.9's class column, executable now, with CF1, with CF1+CF2, the census's step, why]. The census credits work to the step 2.9 assigns it, not to "now": bundling (one resolution over several ability
  // records), a cost also stored as an action, who performs an action and self on the effect subject are CF1/CF2; a put's tapped state with no `landFetch.tapped` and CF3's cost fields are later.
  const rows: [string, string, boolean, boolean, boolean, string][] = [
    ["Braids, Arisen Nightmare", "(b) CF4", false, false, false, "CF4"],       // may CF1; if-did / who doesn't / for-each per player CF4; the opponents' choice is CF4
    ["Faithless Looting", "(a); keyword cost (b)", false, true, true, "CF1"],  // (a): the bundle (draw + discard are two ability records). The flashback keyword clause is not a rules clause and is not counted
    ["Evolving Wilds", "(a)", false, true, true, "CF1"],                       // (a): the sacrifice is also stored as an action and an ability (cost), four records; the tapped state is held by landFetch.tapped
    ["Sol Ring", "none", true, true, true, "none"],                            // none
    ["Tireless Tracker", "(a)", false, true, true, "CF1"],                     // (a): self from the grammar reading
    ["Big Score", "(b)", false, false, false, "CF3"],                          // (b): cost.discard is an additional cost, CF3's field; the census gates it there
    ["Rhystic Study", "(a)", false, true, true, "CF1"],                        // (a): may from the stored clause
    ["Austere Command", "(a)", false, false, false, "action"],                   // 2.9 is about the form (modes, CF1); the census also asks the coverage list and `destroy` is outside it, so never executable here
    ["Jet Medallion", "none", true, true, true, "none"],                       // none (a reduction of ours is the assumed cost-modify)
    ["Fertilid", "(a)", false, false, true, "CF2"],                            // (a): cost + bundle CF1, and "target player searches" is who, CF2
    ["Artisan of Kozilek", "(a); keyword (b)", false, true, true, "CF1"],      // (a): may; annihilator is a keyword clause, not counted
    ["Kamiz, Obscura Oculus", "(b)", false, false, false, "unit"],             // 2.9 says grammar extension; the census sees cant / connive / grant-ability outside the list first
  ];
  for (const [name, table, now, cf1, cf12, step] of rows) {
    it(`${name} (2.9: ${table})`, () => {
      const c = census(name);
      expect([c.executable.now, c.executable.cf1, c.executable.cf12, c.step]).toEqual([now, cf1, cf12, step]);
    });
  }
  it("a class (a) row clears by CF2 or is held by the coverage list; a class (b) row is CF3 or later or held by the list", () => {
    for (const [name, table, , , cf12, step] of rows) {
      if (table.startsWith("(a)") && !cf12) expect(["action", "CF3"]).toContain(step);   // Austere Command: only the list holds it
      if (table.startsWith("(b)") && cf12) throw new Error(`${name}: a (b) row cannot be executable by CF2`);
    }
  });
  it("the fixture holds exactly the twelve cards", () => { expect(FIXTURE.map((f) => f.name).sort()).toEqual(rows.map((r) => r[0]).sort()); });
});

describe("per-card detail the table states", () => {
  it("Braids: may is on the stored clause only; the if-did family and for-each are carried nowhere; the grammar stops at the opponents' link; draw is stored before the life loss", () => {
    const [k] = rules(census("Braids, Arisen Nightmare"));
    expect(k!.links.map((l) => [l.name, l.derive, l.stored, l.carriedBy])).toEqual([["may", false, true, "CF1"], ["if-did", false, false, null], ["for-each", false, false, null]]);
    expect(k!.reasons).toContainEqual({ text: "link: may", step: "CF1" });
    expect(k!.reasons).toContainEqual({ text: "link: if you do, who doesn't, for each", step: "CF4" });
    expect(k!.reasons).toContainEqual({ text: "who: an action performed by another player", step: "CF4" });
    expect(k!.holdsDrawback).toBe(true);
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
  it("Evolving Wilds: the sacrifice is the cost (CF1 carries it), so the performed actions are search, put, shuffle; landFetch holds the tapped state", () => {
    const k = rules(census("Evolving Wilds"))[0]!;
    expect(k.costActions).toEqual(["sacrifice"]);
    expect(k.actions).toEqual(["search", "put", "shuffle"]);
    expect(k.reasons).toContainEqual({ text: "derive: cost also stored as an action and an ability", step: "CF1" });
    expect(k.reasons.some((r) => r.text.includes("tapped"))).toBe(false);
    expect(census("Evolving Wilds").unclaimed).toBe(true);
  });
  it("Tireless Tracker: investigate is create; the counter's subject lost the self the grammar reading has", () => {
    const [a, b] = rules(census("Tireless Tracker"));
    expect(a!.actions).toEqual(["create"]);
    expect(b!.reasons).toEqual([{ text: "derive: self on the effect subject", step: "CF1" }]);
  });
  it("Big Score: the additional cost is CF3's, the discard is a drawback", () => {
    const [a, b] = rules(census("Big Score"));
    expect(a!.laterNeeds).toEqual(["additional-cost"]);
    expect(a!.reasons).toEqual([{ text: "later: additional-cost", step: "CF3" }]);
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
    expect(c.clauses[1]!.reasons).toEqual([{ text: "kind: mode", step: "CF1" }, { text: "action: destroy", step: "action" }]);
    expect(E5B_COVERAGE.has("destroy")).toBe(false);
  });
  it("Fertilid: the remove-counter cost and its `counter-removed` event are not actions", () => {
    const k = rules(census("Fertilid"))[1]!;
    expect(k.costActions).toEqual(["remove-counter"]);
    expect(k.actions).toEqual(["search", "put", "shuffle"]);
    expect(k.reasons).toContainEqual({ text: "who: an action performed by another player", step: "CF2" });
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
    expect(census("Sol Ring").clauses[0]!.reasons).toEqual([]);
  });
});

describe("helpers", () => {
  it("headline counts rules clauses and cards at each level", () => {
    const h = headline([census("Sol Ring"), census("Rhystic Study")]);
    expect(h).toMatchObject({ rulesClauses: 2, rulesCards: 2, now: { clauses: 1, cards: 1 }, cf1: { clauses: 2, cards: 2 } });
  });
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
  it("a shuffle INTO a library is outside the list; a shuffle of the library is covered (Chaos Warp, Echo of Eons, Elixir of Immortality vs Evolving Wilds)", () => {
    expect(one("The owner of target permanent shuffles it into their library.", [{ verb: "shuffle", object: "target permanent" }]).actionsOutside).toEqual(["put:library"]);
    expect(one("Shuffle this artifact and your graveyard into their owner's library.", [{ verb: "shuffle", object: "this artifact and your graveyard" }]).executable.now).toBe(false);
    expect(one("Search your library for a card, then shuffle.", [{ verb: "search", object: "x" }, { verb: "shuffle", object: "your library" }]).actionsOutside).toEqual([]);
  });
  it("cost-modify: a reduction of ours is covered, a tax (Thalia) is not", () => {
    expect(one("Black spells you cast cost {1} less to cast.", [{ verb: "cost-modify", object: "Black spells you cast", amount: "-1" }]).actionsOutside).toEqual([]);
    expect(one("Noncreature spells cost {1} more to cast.", [{ verb: "cost-modify", object: "noncreature spells", amount: "+1" }]).actionsOutside).toEqual(["cost-modify:tax"]);
  });
  it("who: an opponent's trigger subject is not the performer; an edict is CF4, another player's draw or life loss is CF2", () => {
    const trig = (text: string, verb: string) => classifyCard({ name: "X", segments: [{ id: 1, kind: "ability", text, abilityType: "triggered" }], stored: [{ id: 1, actions: [{ verb, object: "a card" }] }], abilities: [] }).clauses[0]!.reasons.filter((r) => r.text.startsWith("who"));
    expect(trig("Whenever an opponent draws a card, you gain 1 life.", "gain-life")).toEqual([]);
    expect(trig("When this creature enters, each player sacrifices a creature of their choice.", "sacrifice")).toEqual([{ text: "who: an action performed by another player", step: "CF4" }]);
    expect(trig("When this creature enters, each opponent loses 2 life.", "lose-life")).toEqual([{ text: "who: an action performed by another player", step: "CF2" }]);
  });
  it("the event of tapping creatures as a cost is no action (Voice of the Woods)", () => {
    const k = classifyCard({ name: "X", segments: [{ id: 1, kind: "ability", text: "Create a 7/7 token.", abilityType: "activated", cost: "Tap five untapped Elves you control" }], stored: [{ id: 1, actions: [{ verb: "create", object: "a token" }] }], abilities: [{ clause: 1, effect: { kind: "" }, emits: [{ verb: "taps" }] }] }).clauses[0]!;
    expect(k.actions).toEqual(["create"]);
  });
  it("damage to its own controller is a drawback (Talisman); a tapped put with no landFetch is grammar's, with landFetch.tapped it is held", () => {
    const talisman = one("{T}: Add {U} or {B}. This artifact deals 1 damage to you.", [{ verb: "add-mana", object: "{U} or {B}" }, { verb: "deal-damage", object: "you", amount: "1" }]);
    expect(talisman.holdsDrawback).toBe(true);
    expect(talisman.class).toBe("unknown");
    const put = (landFetch?: { tapped?: boolean }) => classifyCard({ name: "X", segments: [{ id: 1, kind: "ability", text: "Search your library for a basic land card, put it onto the battlefield tapped, then shuffle.", abilityType: "spell" }], stored: [{ id: 1, actions: [{ verb: "search", object: "x" }, { verb: "put", object: "a basic land card" }, { verb: "tap", object: "something else" }, { verb: "shuffle", object: "your library" }] }], abilities: [], ...(landFetch ? { landFetch } : {}) }).clauses[0]!;
    expect(put().reasons).toEqual([{ text: "derive: put state (tapped)", step: "grammar" }]);
    expect(put({ tapped: true }).reasons).toEqual([]);
  });
  it("holdsDrawback precision: damage to a creature you don't control is removal; damage to you is a drawback; an edict aimed at another player is a benefit", () => {
    const dmg = (object: string) => one("Deal damage.", [{ verb: "deal-damage", object, amount: "4" }]);
    expect(dmg("target creature you don't control").holdsDrawback).toBe(false);
    expect(dmg("each creature your opponents control").holdsDrawback).toBe(false);
    expect(dmg("you").holdsDrawback).toBe(true);
    const edict = one("Each opponent sacrifices a creature.", [{ verb: "sacrifice", object: "a creature" }]);
    expect(edict.holdsDrawback).toBe(false);
    expect(edict.class).toBe("benefit");
    expect(one("Sacrifice a creature.", [{ verb: "sacrifice", object: "a creature" }]).class).toBe("drawback");
  });
  it("a drain derive already carries (player-life-loss on an opponent) is not who-gated; without it, it is CF2", () => {
    const drain = (abilities: AbilityLike[]) => one("Each opponent loses 2 life.", [{ verb: "lose-life", object: "each opponent", amount: "2" }], abilities).reasons.filter((r) => r.text.startsWith("who"));
    expect(drain([{ clause: 1, effect: { kind: "player-life-loss", subject: { control: "opp" } } }])).toEqual([]);
    expect(drain([{ clause: 1, effect: { kind: "player-life-loss", subject: { control: "any" } } }])).toEqual([]);
    expect(drain([])).toEqual([{ text: "who: an action performed by another player", step: "CF2" }]);
  });
  it("bundling is charged only when the clause's ability records differ", () => {
    const rec = (kind: string, emits: string[] = []): AbilityLike => ({ clause: 1, kind: "triggered", effect: { kind }, emits: emits.map((verb) => ({ verb })) });
    const b = (abilities: AbilityLike[]) => one("Draw a card.", [{ verb: "draw", object: "a card" }], abilities).reasons.filter((r) => r.text.startsWith("derive: one resolution"));
    expect(b([rec("draw-card"), rec("draw-card")])).toEqual([]);
    expect(b([rec("draw-card"), rec("")])).toHaveLength(1);
    expect(b([rec("", ["draw"]), rec("", ["discard"])])).toHaveLength(1);
  });
  it("trigger gate: a triggered clause needs a derived trigger whose verbs are all in E5b's trigger list", () => {
    const trig = (abilities: AbilityLike[], opts?: Parameters<typeof classifyCard>[2]) => classifyCard({ name: "X", segments: [{ id: 1, kind: "ability", text: "Whenever a creature attacks, draw a card.", abilityType: "triggered" }], stored: [{ id: 1, actions: [{ verb: "draw", object: "a card" }] }], abilities }, {}, opts).clauses[0]!;
    const ab = (verbs: string[]): AbilityLike[] => [{ clause: 1, kind: "triggered", effect: { kind: "draw-card" }, trigger: { verbs } }];
    expect(trig(ab(["attacks"])).reasons).toEqual([{ text: "trigger: attacks", step: "trigger" }]);
    expect(trig(ab(["enters", "dies"])).reasons).toEqual([]);
    expect(trig([{ clause: 1, kind: "triggered", effect: { kind: "draw-card" } }]).reasons).toEqual([{ text: "trigger: none derived", step: "trigger" }]);
    expect(trig(ab(["attacks"]), LITERAL_OPTIONS).reasons).toEqual([]);
  });
  it("the list step splits: an action with a Step.op is 'action', a continuous effect with no unit is 'unit'; no maximum hand size is its own label", () => {
    expect(one("Destroy target creature.", [{ verb: "destroy", object: "target creature" }]).reasons).toEqual([{ text: "action: destroy", step: "action" }]);
    expect(one("Creatures you control have flying.", [{ verb: "grant-ability", object: "creatures" }]).reasons).toEqual([{ text: "unit: grant-ability", step: "unit" }]);
    expect(one("You have no maximum hand size.", [{ verb: "other", object: "" }]).actions).toEqual(["other:no-max-hand-size"]);
    expect(one("Do something odd.", [{ verb: "other", object: "" }]).actions).toEqual(["other"]);
  });
  it("a land's enters-tapped replacement is E4a's whatever its condition (Prairie Stream); the same words on a nonland keep their link", () => {
    const land = (isLand: boolean) => classifyCard({ name: "X", isLand, segments: [{ id: 1, kind: "ability", text: "This land enters tapped unless you control two or more basic lands.", abilityType: "static" }], stored: [{ id: 1, actions: [{ verb: "tap", object: "this land", unless: { cost: "x", payer: "you" } }] }], abilities: [] }).clauses[0]!;
    expect(land(true).reasons).toEqual([]);
    expect(land(true).executable.now).toBe(true);
    expect(land(false).reasons.length).toBeGreaterThan(0);
    const pc: PopCard = { id: "l", name: "l", isLand: true, decks: 2, census: classifyCard({ name: "X", isLand: true, segments: [{ id: 1, kind: "ability", text: "This land enters tapped.", abilityType: "static" }], stored: [{ id: 1, actions: [{ verb: "tap", object: "this land" }] }], abilities: [] }) };
    expect(marginalGains([pc]).now.base).toEqual({ clauses: 1, cards: 1, slots: 2 });   // the marginal count agrees with the headline: an E4a land clause has no outside verb
  });
  it("marginalGains: what each outside verb buys alone, greedily, and all together", () => {
    const mk = (id: string, decks: number, verb: string): PopCard => ({ id, name: id, isLand: false, decks, census: classifyCard({ name: id, segments: [{ id: 1, kind: "ability", text: "x", abilityType: "spell" }], stored: [{ id: 1, actions: [{ verb }] }], abilities: [] }) });
    const cards = [mk("a", 10, "destroy"), mk("b", 3, "exile"), mk("c", 4, "exile"), mk("d", 5, "draw"), mk("e", 1, "grant-ability")];
    const m = marginalGains(cards).now;
    expect(m.base).toEqual({ clauses: 1, cards: 1, slots: 5 });
    expect(m.rows.map((r) => [r.verb, r.clauses, r.cards, r.slots])).toEqual([["destroy", 1, 1, 10], ["exile", 2, 2, 7], ["grant-ability", 1, 1, 1]]);
    expect(m.greedy.map((g) => g.verb)).toEqual(["destroy", "exile", "grant-ability"]);
    expect(m.all).toEqual({ clauses: 5, cards: 5, slots: 23 });
  });
  it("cf2Composition names what holds the CF2 cards", () => {
    const f = FIXTURE.find((x) => x.name === "Fertilid")!;
    const c = census("Fertilid");
    const comp = cf2Composition([{ id: "f", name: "Fertilid", isLand: false, decks: 5, census: c }]);
    expect(f.name).toBe("Fertilid");
    expect(comp).toEqual([{ key: "who", cards: 1, slots: 5, examples: ["Fertilid"] }]);
  });
  it("laterSizing: counted amounts with no scaling record, durations and keyword parameters among executable clauses", () => {
    const cardWith = (text: string): PopCard => ({ id: text, name: text, isLand: false, decks: 1, census: classifyCard({ name: "X", segments: [{ id: 1, kind: "ability", text, abilityType: "spell" }, { id: 2, kind: "keyword", text: "Cycling {2}" }], stored: [{ id: 1, actions: [{ verb: "draw", object: "cards" }] }], abilities: [] }) });
    const z = laterSizing([cardWith("Draw cards equal to the number of creatures you control."), cardWith("Draw a card. Until end of turn, nothing."), cardWith("Draw a card.")]);
    expect(z.now).toEqual({ countedNoScaling: 1, duration: 1, keywordCards: 3 });
  });
  it("damage to its own controller is its own verb, deal-damage:self (a drawback with a Step.op); damage to others stays deal-damage", () => {
    expect(one("This land deals 1 damage to you.", [{ verb: "deal-damage", object: "you", amount: "1" }]).actions).toEqual(["deal-damage:self"]);
    expect(one("Deal 4 damage to target creature you don't control.", [{ verb: "deal-damage", object: "target creature you don't control", amount: "4" }]).actions).toEqual(["deal-damage"]);
    expect(one("This land deals 1 damage to you.", [{ verb: "deal-damage", object: "you", amount: "1" }]).reasons).toEqual([{ text: "action: deal-damage:self", step: "action" }]);
  });
  it("marginalGains groups: every action verb added, every unit verb added, both", () => {
    const mk = (id: string, decks: number, verb: string): PopCard => ({ id, name: id, isLand: false, decks, census: classifyCard({ name: id, segments: [{ id: 1, kind: "ability", text: "x", abilityType: "spell" }], stored: [{ id: 1, actions: [{ verb }] }], abilities: [] }) });
    const g = marginalGains([mk("a", 10, "destroy"), mk("b", 4, "grant-ability"), mk("c", 5, "draw")]).now.groups;
    expect([g.action.slots, g.unit.slots, g.both.slots]).toEqual([15, 9, 19]);
  });
  it("the literal definition keeps the cost verbs and the bundle in the picture: Evolving Wilds' tap is outside the list", () => {
    const f = FIXTURE.find((x) => x.name === "Evolving Wilds")!;
    const g = grammarClauseRecords({ name: f.name, oracleText: f.oracleText, keywords: f.keywords, typeLine: f.typeLine });
    const lit = classifyCard({ name: f.name, segments: segment(f.oracleText, f.keywords, f.typeLine), stored: f.stored!, abilities: f.abilities, grammar: g }, {}, LITERAL_OPTIONS);
    expect(lit.executable.now).toBe(false);
    expect(lit.clauses[0]!.actionsOutside).toEqual(["tap", "shuffle"]);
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
