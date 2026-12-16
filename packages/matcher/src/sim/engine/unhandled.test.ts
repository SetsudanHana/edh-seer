/** THE `unhandled` AND `needsOpponents` FIELDS (unit E5c task 2; spec 2.4, SYN-UNHANDLED). Cards are real: the oracle texts are quoted from the fixtures, never from memory. */
import { describe, expect, test } from "vitest";
import goldfishCards from "../../fixtures/goldfish-cards.json" with { type: "json" };
import wasteNot from "../../fixtures/e5c-waste-not.json" with { type: "json" };
import joinCards from "../../fixtures/e5c-join-cards.json" with { type: "json" };
import type { DeckCard } from "../../types.js";
import { censusExtraOf, censusInputOf, classifyCard, classifyWith, type CardCensus } from "../clause-census.js";
import { simulatePair } from "../entry.js";
import { simulateLegacy, type LegacyOptions } from "./legacy.js";
import type { CardDef } from "./compile.js";
import { defVerbsOf, NO_HANDLER, pureEntersTapped, rowsOf } from "./unhandled.js";

const pool = goldfishCards as unknown as DeckCard[];
const real = (n: string): DeckCard => { const c = pool.find((x) => x.card.name === n) ?? (wasteNot as unknown as DeckCard[]).find((x) => x.card.name === n) ?? (joinCards as unknown as DeckCard[]).find((x) => x.card.name.startsWith(n)); if (!c) throw new Error(`fixture has no ${n}`); return structuredClone(c); };
const filler = (i: number): DeckCard => ({ card: { name: `Five ${i}`, typeLine: "Sorcery", oracleText: "", keywords: [], colors: [], manaValue: 5, manaCost: "{4}{G}" } as never, tags: null });
const censusOf = (dc: DeckCard): CardCensus => classifyCard(censusInputOf(dc), censusExtraOf(dc));
const readsOf = (cards: readonly DeckCard[], reverse = false): Map<string, CardCensus> => {
  const rows = cards.filter((c) => c.tags !== null).map((c) => [c.card.name, censusOf(c)] as const);
  return new Map(reverse ? rows.reverse() : rows);
};
const deckWith = (...cards: DeckCard[]): DeckCard[] => [...Array.from({ length: 36 }, () => real("Forest")), ...cards, ...Array.from({ length: 60 - cards.length }, (_, i) => filler(i))];
const base: LegacyOptions = { answers: new Set<string>(), protection: new Set<string>(), trials: 30, turns: 6, seed: 7 } as LegacyOptions;
const json = (r: unknown): string => JSON.stringify(r, (_k, v) => (v instanceof Map ? [...v] : v instanceof Set ? [...v] : v));
const strip = <T extends object>(r: T, ...keys: string[]): string => json(Object.fromEntries(Object.entries(r).filter(([k]) => !keys.includes(k))));
const FIELDS = ["unhandled", "needsOpponents"];

describe("E5c: unhandled and needsOpponents", () => {
  test("the fixtures say what the tests assume", () => {
    expect(real("Pitiless Plunderer").card.oracleText).toContain("create a Treasure token");
    expect(real("Sol Ring").card.oracleText).toContain("Add {C}{C}");
    expect((wasteNot as unknown as DeckCard[])[0]!.card.oracleText).toBe("Whenever an opponent discards a creature card, create a 2/2 black Zombie creature token.\nWhenever an opponent discards a land card, add {B}{B}.\nWhenever an opponent discards a noncreature, nonland card, draw a card.");
  });

  test("SYN-UNHANDLED: a clause on a verb with no def is listed with its class, and every other output is the same deck with that card vanilla", () => {
    const plunderer = real("Pitiless Plunderer");
    const read = simulateLegacy(deckWith(plunderer), { ...base, clauseReads: readsOf([plunderer]) });
    expect(read.unhandled).toEqual([{ card: "Pitiless Plunderer", clause: expect.any(Number), sentence: expect.stringContaining("create a Treasure token"), sentenceCount: expect.any(Number), reason: NO_HANDLER, class: "benefit" }]);
    expect(read.needsOpponents).toEqual([]);
    const vanilla = simulateLegacy(deckWith({ ...plunderer, tags: null }), { ...base });
    expect(vanilla.unread?.cards).toContain("Pitiless Plunderer");
    expect(read.unread?.cards).not.toContain("Pitiless Plunderer");
    expect(strip(read, ...FIELDS, "unread")).toBe(strip(vanilla, ...FIELDS, "unread"));
  });

  test("the join: Sol Ring's add-mana clause is handled (no row); a census-executable clause on a verb with no def is 'engine: no handler (E5b)'", () => {
    const sol = real("Sol Ring"), plunderer = real("Pitiless Plunderer");
    expect(censusOf(plunderer).clauses.find((c) => c.rules)!.executable.now).toBe(true);
    const r = simulateLegacy(deckWith(sol, plunderer), { ...base, clauseReads: readsOf([sol, plunderer]) });
    expect(r.unhandled!.map((u) => [u.card, u.reason])).toEqual([["Pitiless Plunderer", NO_HANDLER]]);
  });

  test("one row per printed ability, not per sentence: the row holds the whole clause text and its sentence count", () => {
    const dc = real("Culling the Weak");
    const c = censusOf(dc);
    const r = simulateLegacy(deckWith(dc), { ...base, clauseReads: readsOf([dc]) });
    // every rules clause of this card is named: the census-unhandled one, and "Add {B}{B}{B}{B}." too (a ritual the engine does not read: its cost sacrifices a creature)
    const rules = c.clauses.filter((x) => x.rules);
    expect(rules.length).toBeGreaterThan(1);
    expect(r.unhandled!.filter((u) => u.card === dc.card.name).length).toBe(rules.length);
    for (const u of r.unhandled!) { const cl = c.clauses.find((x) => x.id === u.clause)!; expect(u.sentence).toBe(cl.text); expect(u.sentenceCount).toBe(cl.sentences); }
  });

  test("needsOpponents: a clause whose triggers all wait for an opponent and that has no other gap (every verb run) is listed there, not as unhandled (Waste Not, with the verbs given)", () => {
    const wn = real("Waste Not");
    const c = censusOf(wn);
    const r = rowsOf(wn, c, new Set(["add-mana", "create", "draw"]));
    expect(r.unhandled).toEqual([]);
    expect(r.needsOpponents.map((u) => u.sentence)).toEqual(c.clauses.filter((x) => x.rules).map((x) => x.text));
    expect(r.needsOpponents[0]!.reason).toMatch(/^needs opponents: /);
  });

  test("no clauseReads: neither field is on the result", () => {
    const r = simulateLegacy(deckWith(real("Pitiless Plunderer")), { ...base });
    expect("unhandled" in r).toBe(false);
    expect("needsOpponents" in r).toBe(false);
  });

  const fixtureDeck = (): DeckCard[] => {
    const cards = pool.filter((x) => x.tags !== null && !/\bLand\b/.test(x.card.typeLine ?? "")).slice(0, 50);
    const lands = pool.filter((x) => x.tags !== null && /\bLand\b/.test(x.card.typeLine ?? "") && x.card.name !== "Forest").slice(0, 8);
    return [...Array.from({ length: 30 }, () => real("Forest")), ...lands, ...cards.map((c) => structuredClone(c)), ...Array.from({ length: 11 }, (_, i) => filler(i))];
  };
  const cmd = (): DeckCard[] => [real("Wood Elves")];

  test("strip-equality: with clauseReads, minus the two fields, both arms are byte-equal to the run without it", () => {
    const deck = fixtureDeck();
    const o = { answers: new Set<string>(), protection: new Set<string>(), trials: 30, turns: 6 };
    const without = simulatePair(cmd(), deck, o);
    const withReads = simulatePair(cmd(), deck, { ...o, clauseReads: readsOf([...deck, ...cmd()]) });
    expect(withReads.greedy).toHaveProperty("unhandled");
    expect((withReads.greedy as { unhandled: unknown[] }).unhandled.length).toBeGreaterThan(0);
    for (const arm of ["greedy", "holdUp"] as const) expect(strip(withReads[arm], ...FIELDS)).toBe(json(without[arm]));
    expect(json((withReads.greedy as { unhandled: unknown }).unhandled)).toBe(json((withReads.holdUp as { unhandled: unknown }).unhandled));
  });

  test("determinism: two runs, and a shuffled clauseReads insertion order, give identical bytes", () => {
    const deck = fixtureDeck();
    const o = { answers: new Set<string>(), protection: new Set<string>(), trials: 20, turns: 5 };
    const a = simulatePair(cmd(), deck, { ...o, clauseReads: readsOf([...deck, ...cmd()]) });
    const b = simulatePair(cmd(), deck, { ...o, clauseReads: readsOf([...deck, ...cmd()]) });
    const c = simulatePair(cmd(), deck, { ...o, clauseReads: readsOf([...deck, ...cmd()], true) });
    expect(json(b)).toBe(json(a));
    expect(json(c)).toBe(json(a));
    const rows = (a.greedy as { unhandled: { card: string; clause: number }[] }).unhandled;
    const sorted = [...rows].sort((x, y) => (x.card < y.card ? -1 : x.card > y.card ? 1 : x.clause - y.clause));
    expect(rows).toEqual(sorted);
  });
});

/** E5c review round: a clause is HANDLED only if the engine runs it under the options of the call. Cards are the Mongo records (`e5c-join-cards.json`, DERIVE_VERSION 611) or the goldfish fixtures; text is quoted from them. */
describe("E5c: the join reads what the engine really runs", () => {
  /** The product's verdict: WITH the stored clause record (the fixture carries `stored`, `cardClauses.canonical`) and the derived row, as the build computes it. */
  const readStored = (dc: DeckCard): CardCensus => classifyWith(dc.card, { stored: (dc as unknown as { stored?: never }).stored, derived: (dc.tags ?? undefined) as never });
  const one = (dc: DeckCard, o: Partial<LegacyOptions> = {}) => simulateLegacy(deckWith(dc), { ...base, ...o, clauseReads: new Map([[dc.card.name, readStored(dc)]]) });
  const rowFor = (rows: { card: string; sentence: string; reason: string; clause: number }[], card: string, text: string) => rows.find((u) => u.card.startsWith(card) && u.sentence.includes(text));

  test("Birgi's cast-trigger mana: castTriggerMana off -> no handler; on -> handled", () => {
    const birgi = real("Birgi");
    expect(birgi.card.oracleText).toContain("Whenever you cast a spell, add {R}.");
    expect(readStored(birgi).clauses.find((c) => c.text.startsWith("Whenever you cast a spell"))!.executable.now).toBe(true);
    expect(rowFor(one(birgi).unhandled!, "Birgi", "Whenever you cast a spell, add {R}")?.reason).toBe(NO_HANDLER);
    expect(rowFor(one(birgi, { castTriggerMana: true }).unhandled!, "Birgi", "Whenever you cast a spell, add {R}")).toBeUndefined();
  });

  test("a mana clause no engine path runs is no handler: Mana Cylix (a mana ability the engine does not tap); Sol Ring and a Forest stay handled", () => {
    const cylix = real("Mana Cylix");
    expect(cylix.card.oracleText).toBe("{1}, {T}: Add one mana of any color.");
    expect(readStored(cylix).clauses.find((c) => c.rules)!.executable.now).toBe(true);
    expect(one(cylix).unhandled!.map((u) => [u.card, u.reason])).toEqual([["Mana Cylix", NO_HANDLER]]);
    expect(one(real("Sol Ring")).unhandled).toEqual([]);
    expect(one(real("Wayfarer's Bauble")).unhandled!.every((u) => !/add \{/i.test(u.sentence))).toBe(true);
    expect(one(real("Forest")).unhandled).toEqual([]);
  });

  test("Waste Not: its effect has no compiled def, so it is unhandled and NOT needsOpponents", () => {
    const wn = real("Waste Not");
    const r = one(wn);
    expect(r.needsOpponents).toEqual([]);
    expect(rowFor(r.unhandled!, "Waste Not", "add {B}{B}")?.reason).toBe(NO_HANDLER);
  });

  test("a nonland 'enters tapped' clause is not run (a rock pays the turn it lands): Moss Diamond -> no handler", () => {
    // Moss Diamond's record carries an `unclaimed` entry on this very clause (derive's own gap, a row of its own below); it is taken off here so the join's reason is the one under test.
    const moss = real("Moss Diamond");
    delete moss.tags!.unclaimed;
    expect(moss.card.oracleText).toContain("This artifact enters tapped.");
    expect(readStored(moss).clauses.find((c) => c.text === "This artifact enters tapped.")!.actions).toEqual([]);
    expect(rowFor(one(moss).unhandled!, "Moss Diamond", "enters tapped")?.reason).toBe(NO_HANDLER);
  });

  test("a nonland fetch (def.searchNames) runs search, put and shuffle (legacy: policy.chooseFetched(def.searchNames)); a def with none does not", () => {
    const def = (searchNames: ReadonlySet<string> | undefined): CardDef => ({ manaAbilities: [], triggers: [], triggeredMana: [], statics: [], replacements: [], activated: [], onResolve: [], searchNames }) as unknown as CardDef;
    expect([...defVerbsOf(def(new Set(["Forest"])), false)].sort()).toEqual(["put", "search", "shuffle"]);
    expect([...defVerbsOf(def(undefined), false)]).toEqual([]);
    // the real thing: Sakura-Tribe Elder's search clause is census-unhandled with its stored record's reasons (nothing for the join to decide), so it is named, not run
    expect(rowFor(one(real("Sakura-Tribe Elder")).unhandled!, "Sakura-Tribe Elder", "Search your library")?.reason).toMatch(/^derive:/);
  });

  test("derive flags are unhandled (spec 2.4 item 2): unknownTriggers is a card-level row, unclaimed on a non-land clause a clause row (Moss Diamond)", () => {
    const relic = real("Coalition Relic");
    expect(relic.tags!.unknownTriggers).toEqual(["main-phase"]);
    expect(one(relic).unhandled!.filter((u) => u.card === "Coalition Relic" && u.clause === -1).map((u) => [u.reason, u.class, u.sentenceCount])).toEqual([["derive: unknownTriggers", "unknown", 0]]);
    const moss = real("Moss Diamond");
    expect(moss.tags!.unclaimed).toEqual([{ clause: 1, verb: "tap", object: "This artifact" }]);
    const rows = one(moss).unhandled!.filter((u) => u.reason === "derive: unclaimed");
    expect(rows.map((u) => [u.clause, u.sentence])).toEqual([[1, "This artifact enters tapped."]]);
  });

  test("unclaimed comes from the CENSUS, not the card's tags (the shipped shards drop it): the same rows with and without tags.unclaimed (Moss Diamond, Selesnya Sanctuary)", () => {
    for (const name of ["Moss Diamond", "Selesnya Sanctuary"]) {
      const full = real(name);
      expect(full.tags!.unclaimed!.length).toBeGreaterThan(0);
      const shipped = structuredClone(full);
      delete shipped.tags!.unclaimed;
      const census = readStored(full);
      expect(census.unclaimedClauses.length).toBeGreaterThan(0);
      const run = (dc: DeckCard) => simulateLegacy(deckWith(dc), { ...base, clauseReads: new Map([[dc.card.name, census]]) });
      expect(json(run(shipped).unhandled)).toBe(json(run(full).unhandled));
    }
  });

  test("a land's E4a enters-tapped clause is handled whatever derive says of it: Selesnya Sanctuary and Godless Shrine list no derive: unclaimed row on it", () => {
    for (const [name, text] of [["Selesnya Sanctuary", "This land enters tapped."], ["Godless Shrine", "As this land enters, you may pay 2 life."]] as const) {
      const dc = real(name);
      const c = readStored(dc).clauses.find((x) => x.text.includes(text))!;
      expect(c.e4aLand && c.executable.now).toBe(true);
      expect(dc.tags!.unclaimed!.some((u) => Number(u.clause) === c.id)).toBe(true);
      expect(one(dc).unhandled!.filter((u) => u.clause === c.id)).toEqual([]);
    }
  });

  test("a land-fetch accelerant mark runs only its fetch, no mana: Invasion of Zendikar's \"{T}: Add one mana of any color.\" is no handler", () => {
    const inv = real("Invasion of Zendikar");
    expect(inv.card.oracleText).toContain("{T}: Add one mana of any color.");
    const c = readStored(inv).clauses.find((x) => x.text.includes("Add one mana of any color"))!;
    expect(c.executable.now).toBe(true);
    expect(c.id).toBe(5);
    expect(rowFor(one(inv).unhandled!, "Invasion of Zendikar", "Add one mana of any color")?.reason).toBe(NO_HANDLER);
  });

  test("E4a is exempt only for a clause that is NOTHING BUT the tapped condition: Vivid Crag ('with two charge counters') and Thriving Bluff ('choose a color') are listed, Canopy Vista is not", () => {
    const vivid = real("Vivid Crag"), thriving = real("Thriving Bluff"), vista = real("Canopy Vista");
    expect(vivid.card.oracleText).toContain("This land enters tapped with two charge counters on it.");
    expect(thriving.card.oracleText).toContain("This land enters tapped. As it enters, choose a color other than red.");
    const tapped = (dc: DeckCard) => readStored(dc).clauses.find((x) => x.e4aLand)!;
    for (const dc of [vivid, thriving, vista]) expect(tapped(dc).executable.now).toBe(true);
    expect(one(vivid).unhandled!.some((u) => u.clause === tapped(vivid).id)).toBe(true);
    expect(one(thriving).unhandled!.some((u) => u.clause === tapped(thriving).id)).toBe(true);
    expect(one(vista).unhandled!.some((u) => u.clause === tapped(vista).id)).toBe(false);
  });

  test("pureEntersTapped: the E4a condition forms in, other effects out", () => {
    for (const t of ["This land enters tapped.", "This land enters tapped unless you control two or more basic lands.", "As this land enters, you may pay 2 life. If you don't, it enters tapped.", "As this land enters, you may reveal a Mountain or Forest card from your hand. If you don't, this land enters tapped.", "If you control two or more other lands, this land enters tapped.", "Rivendell enters tapped unless you control a legendary creature.", "This land enters tapped unless you control a Swamp. (reminder text)"]) expect(pureEntersTapped(t), t).toBe(true);
    for (const t of ["This land enters tapped with two charge counters on it.", "This land enters tapped. As it enters, choose a color.", "This land enters tapped. Draw a card.", "When this land enters, you gain 1 life."]) expect(pureEntersTapped(t), t).toBe(false);
  });

  test("landsUntapped drops the tapped replacement, so the E4a clause is not run and is listed: Godless Shrine", () => {
    const shrine = real("Godless Shrine");
    const c = readStored(shrine).clauses.find((x) => x.e4aLand)!;
    expect(one(shrine).unhandled!.some((u) => u.clause === c.id)).toBe(false);
    expect(one(shrine, { landsUntapped: true }).unhandled!.some((u) => u.clause === c.id)).toBe(true);
  });
});
