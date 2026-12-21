/** THE `unhandled` AND `needsOpponents` FIELDS (unit E5c task 2; spec 2.4, SYN-UNHANDLED). Cards are real: the oracle texts are quoted from the fixtures, never from memory. */
import { describe, expect, test } from "vitest";
import goldfishCards from "../../fixtures/goldfish-cards.json" with { type: "json" };
import wasteNot from "../../fixtures/e5c-waste-not.json" with { type: "json" };
import joinCards from "../../fixtures/e5c-join-cards.json" with { type: "json" };
import activated2 from "../../fixtures/e5c2-activated.json" with { type: "json" };
import lands2 from "../../fixtures/e5c2-lands.json" with { type: "json" };
import type { DeckCard } from "../../types.js";
import { simulatePair } from "../entry.js";
import { segment } from "@edh-seer/tagger/segment";
import { sentenceCount } from "./unit-gaps.js";
import { simulateLegacy, type LegacyOptions } from "./legacy.js";
import type { CardDef } from "./compile.js";
import { defVerbsOf, NO_HANDLER, NO_CARD_FORM, pureEntersTapped, rowsOf } from "./unhandled.js";

const pool = goldfishCards as unknown as DeckCard[];
const real = (n: string): DeckCard => { const c = pool.find((x) => x.card.name === n) ?? (wasteNot as unknown as DeckCard[]).find((x) => x.card.name === n) ?? (activated2 as unknown as DeckCard[]).find((x) => x.card.name === n) ?? (lands2 as unknown as DeckCard[]).find((x) => x.card.name === n) ?? (joinCards as unknown as DeckCard[]).find((x) => x.card.name.startsWith(n)); if (!c) throw new Error(`fixture has no ${n}`); return structuredClone(c); };
const filler = (i: number): DeckCard => ({ card: { name: `Five ${i}`, typeLine: "Sorcery", oracleText: "", keywords: [], colors: [], manaValue: 5, manaCost: "{4}{G}" } as never, tags: null });
const deckWith = (...cards: DeckCard[]): DeckCard[] => [...Array.from({ length: 36 }, () => real("Forest")), ...cards, ...Array.from({ length: 60 - cards.length }, (_, i) => filler(i))];
const base: LegacyOptions = { answers: new Set<string>(), protection: new Set<string>(), trials: 30, turns: 6, seed: 7, clauses: false } as LegacyOptions;
const json = (r: unknown): string => JSON.stringify(r, (_k, v) => (v instanceof Map ? [...v] : v instanceof Set ? [...v] : v));
const strip = <T extends object>(r: T, ...keys: string[]): string => json(Object.fromEntries(Object.entries(r).filter(([k]) => !keys.includes(k))));
const FIELDS = ["unhandled", "needsOpponents"];

describe("E5c: unhandled and needsOpponents", () => {
  test("the fixtures say what the tests assume", () => {
    expect(real("Pitiless Plunderer").card.oracleText).toContain("create a Treasure token");
    expect(real("Sol Ring").card.oracleText).toContain("Add {C}{C}");
    expect((wasteNot as unknown as DeckCard[])[0]!.card.oracleText).toBe("Whenever an opponent discards a creature card, create a 2/2 black Zombie creature token.\nWhenever an opponent discards a land card, add {B}{B}.\nWhenever an opponent discards a noncreature, nonland card, draw a card.");
  });

  test("SYN-UNHANDLED: a read clause on a verb with no def is listed with its class, and every other output is the same deck with that card vanilla (Mana Cylix: a mana ability the engine does not tap)", () => {
    const cylix = real("Mana Cylix");
    expect(cylix.tags!.units!.every((u) => u.read.complete)).toBe(true);
    const read = simulateLegacy(deckWith(cylix), { ...base, reportUnhandled: true });
    expect(read.unhandled).toEqual([{ card: "Mana Cylix", clause: 1, sentence: "Add one mana of any color.", sentenceCount: 1, reason: NO_HANDLER, class: "benefit" }]);
    expect(read.needsOpponents).toEqual([]);
    const vanilla = simulateLegacy(deckWith({ ...cylix, tags: null }), { ...base });
    expect(vanilla.unread?.cards).toContain("Mana Cylix");
    expect(read.unread?.cards).not.toContain("Mana Cylix");
    expect(strip(read, ...FIELDS, "unread")).toBe(strip(vanilla, ...FIELDS, "unread"));
  });

  test("the reading gap comes first: Pitiless Plunderer's unit is not read.complete, so its reason is the unit's own first unread reason, not an engine reason", () => {
    const plunderer = real("Pitiless Plunderer");
    const u = plunderer.tags!.units!.find((x) => x.clause === 1)!;
    expect(u.read.complete).toBe(false);
    const r = simulateLegacy(deckWith(plunderer), { ...base, reportUnhandled: true });
    expect(r.unhandled).toEqual([{ card: "Pitiless Plunderer", clause: 1, sentence: expect.stringContaining("create a Treasure token"), sentenceCount: expect.any(Number), reason: u.read.unread[0], class: "benefit" }]);
  });

  test("the join: Sol Ring's add-mana clause is handled (no row); a read.complete clause on a verb with no def is 'engine: no handler (E5b)'", () => {
    const sol = real("Sol Ring"), cylix = real("Mana Cylix");
    const r = simulateLegacy(deckWith(sol, cylix), { ...base, reportUnhandled: true });
    expect(r.unhandled!.map((u) => [u.card, u.reason])).toEqual([["Mana Cylix", NO_HANDLER]]);
  });

  test("one row per printed ability, not per sentence: the row holds the whole clause text and its sentence count (from segment(), not from Mongo)", () => {
    const dc = real("Culling the Weak");
    const r = simulateLegacy(deckWith(dc), { ...base, reportUnhandled: true });
    const segs = segment(dc.card.oracleText!, [], dc.card.typeLine!).filter((x) => x.kind === "ability");
    expect(segs.length).toBeGreaterThan(1);
    const mine = r.unhandled!.filter((u) => u.card === dc.card.name);
    expect(mine.map((u) => u.clause)).toEqual(segs.map((x) => x.id));
    for (const u of mine) { const sg = segs.find((x) => x.id === u.clause)!; expect(u.sentence).toBe(sg.text); expect(u.sentenceCount).toBe(sentenceCount(sg.text)); }
  });

  test("CF1b round 2: a tutor's printed reveal is no verb the engine must run: the clause is handled by search, put and shuffle alone", () => {
    // Sylvan Scrying's unit as derive writes it (units.test.ts): search, reveal, put, shuffle, complete.
    const tutor = { card: { name: "Sylvan Scrying", typeLine: "Sorcery", oracleText: "Search your library for a land card, reveal it, put it into your hand, then shuffle.", keywords: [], colors: ["G"], manaValue: 2, manaCost: "{1}{G}" }, tags: { units: [{ clause: 1, kind: "spell", steps: [{ op: "search", amount: { fixed: 1 } }, { op: "reveal" }, { op: "put", to: "hand" }, { op: "shuffle" }], read: { complete: true, unread: [] } }] } } as unknown as DeckCard;
    expect(rowsOf(tutor, new Set(["search", "put", "shuffle"])).unhandled).toEqual([]);
    expect(rowsOf(tutor, new Set(["search", "put"])).unhandled.map((r) => r.reason)).toEqual([NO_HANDLER]);
  });

  test("needsOpponents: a read.complete clause whose trigger waits for an opponent (unit.trigger.actor each-opponent) and that has no other gap is listed there, not as unhandled (Rhystic Study, with the verb given)", () => {
    const rs = real("Rhystic Study");
    const u = rs.tags!.units!.find((x) => x.clause === 1)!;
    expect(u.trigger?.actor).toBe("each-opponent");
    expect(u.read.complete).toBe(true);
    const r = rowsOf(rs, new Set(["draw"]));
    expect(r.unhandled).toEqual([]);
    expect(r.needsOpponents.map((x) => x.sentence)).toEqual([rs.card.oracleText]);
    expect(r.needsOpponents[0]!.reason).toBe("needs opponents: cast");
    // no def for the verb: the gap is the engine's, not the seat's
    expect(rowsOf(rs, new Set()).needsOpponents).toEqual([]);
    expect(rowsOf(rs, new Set()).unhandled.map((x) => x.reason)).toEqual([NO_HANDLER]);
  });

  test("a card with tags but no units at all is named, never silently handled", () => {
    const dc = real("Sol Ring");
    const bare = { ...dc, tags: { ...dc.tags!, units: undefined } } as DeckCard;
    expect(rowsOf(bare, new Set(["add-mana"])).unhandled.map((x) => [x.clause, x.reason])).toEqual([[1, NO_CARD_FORM]]);
  });

  test("no reportUnhandled: neither field is on the result", () => {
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

  test("strip-equality: with reportUnhandled, minus the two fields, both arms are byte-equal to the run without it", () => {
    const deck = fixtureDeck();
    const o = { answers: new Set<string>(), protection: new Set<string>(), trials: 30, turns: 6 };
    const without = simulatePair(cmd(), deck, o);
    const withReads = simulatePair(cmd(), deck, { ...o, reportUnhandled: true });
    expect(withReads.greedy).toHaveProperty("unhandled");
    expect((withReads.greedy as { unhandled: unknown[] }).unhandled.length).toBeGreaterThan(0);
    for (const arm of ["greedy", "holdUp"] as const) expect(strip(withReads[arm], ...FIELDS)).toBe(json(without[arm]));
    expect(json((withReads.greedy as { unhandled: unknown }).unhandled)).toBe(json((withReads.holdUp as { unhandled: unknown }).unhandled));
  });

  test("determinism: two runs, and a reversed deck, give identical bytes", () => {
    const deck = fixtureDeck();
    const o = { answers: new Set<string>(), protection: new Set<string>(), trials: 20, turns: 5 };
    const a = simulatePair(cmd(), deck, { ...o, reportUnhandled: true });
    const b = simulatePair(cmd(), deck, { ...o, reportUnhandled: true });
    const c = simulatePair(cmd(), [...deck].reverse(), { ...o, reportUnhandled: true });
    expect(json(b)).toBe(json(a));
    expect(json(c)).toBe(json(a));
    const rows = (a.greedy as { unhandled: { card: string; clause: number }[] }).unhandled;
    const sorted = [...rows].sort((x, y) => (x.card < y.card ? -1 : x.card > y.card ? 1 : x.clause - y.clause));
    expect(rows).toEqual(sorted);
  });
});

/** E5c review round, on the card form (E5c-2): a clause is HANDLED only if its unit is read.complete AND the engine runs it under the options of the call. Cards are the Mongo rows at DERIVE 621 (`e5c-join-cards.json`, `e5c2-lands.json`) or the goldfish fixtures; text is quoted from them. */
describe("E5c-2: the join reads what the engine really runs", () => {
  const one = (dc: DeckCard, o: Partial<LegacyOptions> = {}) => simulateLegacy(deckWith(dc), { ...base, ...o, reportUnhandled: true });
  const rowFor = (rows: { card: string; sentence: string; reason: string; clause: number }[], card: string, text: string) => rows.find((u) => u.card.startsWith(card) && u.sentence.includes(text));
  const clauseOf = (dc: DeckCard, text: string): number => segment(dc.card.oracleText!, [...(dc.card.keywords ?? [])], dc.card.typeLine!).find((x) => x.text.includes(text))!.id;

  test("Birgi's cast-trigger mana: its unit is not read.complete (a duration), so the reading reason names it with castTriggerMana on or off", () => {
    const birgi = real("Birgi");
    expect(birgi.card.oracleText).toContain("Whenever you cast a spell, add {R}.");
    expect(rowFor(one(birgi).unhandled!, "Birgi", "Whenever you cast a spell, add {R}")?.reason).toBe("later: duration");
    expect(rowFor(one(birgi, { castTriggerMana: true }).unhandled!, "Birgi", "Whenever you cast a spell, add {R}")?.reason).toBe("later: duration");
  });

  test("a mana clause no engine path runs is no handler: Mana Cylix (a mana ability the engine does not tap); Sol Ring and a Forest stay handled", () => {
    const cylix = real("Mana Cylix");
    expect(cylix.card.oracleText).toBe("{1}, {T}: Add one mana of any color.");
    expect(one(cylix).unhandled!.map((u) => [u.card, u.reason])).toEqual([["Mana Cylix", NO_HANDLER]]);
    expect(one(real("Sol Ring")).unhandled).toEqual([]);
    expect(one(real("Wayfarer's Bauble")).unhandled!.every((u) => !/add \{/i.test(u.sentence))).toBe(true);
    expect(one(real("Forest")).unhandled).toEqual([]);
  });

  test("Waste Not: its triggers are not read.complete (cond: trigger), so it is unhandled with that reason and NOT needsOpponents", () => {
    const r = one(real("Waste Not"));
    expect(r.needsOpponents).toEqual([]);
    expect(rowFor(r.unhandled!, "Waste Not", "add {B}{B}")?.reason).toBe("cond: trigger");
  });

  test("a nonland 'enters tapped' clause is not run (a rock pays the turn it lands): Moss Diamond lists it", () => {
    const moss = real("Moss Diamond");
    expect(moss.card.oracleText).toContain("This artifact enters tapped.");
    expect(rowFor(one(moss).unhandled!, "Moss Diamond", "enters tapped")?.reason).toBe("unit: no step");
  });

  test("a nonland fetch (def.searchNames) runs search, put and shuffle (legacy: policy.chooseFetched(def.searchNames)); a def with none does not", () => {
    const def = (searchNames: ReadonlySet<string> | undefined): CardDef => ({ manaAbilities: [], triggers: [], triggeredMana: [], statics: [], replacements: [], activated: [], onResolve: [], searchNames }) as unknown as CardDef;
    expect([...defVerbsOf(def(new Set(["Forest"])), false)].sort()).toEqual(["put", "search", "shuffle"]);
    expect([...defVerbsOf(def(undefined), false)]).toEqual([]);
  });

  test("derive flags are unhandled (spec 2.4 item 2): unknownTriggers is a card-level row from the clause-0 unit (Coalition Relic); unclaimed on a non-land clause is that clause's reading reason (Vivid Crag)", () => {
    const relic = real("Coalition Relic");
    expect(relic.tags!.unknownTriggers).toEqual(["main-phase"]);
    expect(one(relic).unhandled!.filter((u) => u.card === "Coalition Relic" && u.clause === -1).map((u) => [u.reason, u.class, u.sentenceCount, u.sentence])).toEqual([["derive: unknownTriggers", "unknown", 0, ""]]);
    const vivid = real("Vivid Crag");
    expect(rowFor(one(vivid).unhandled!, "Vivid Crag", "enters tapped with two charge counters")?.reason).toBe("derive: unclaimed");
  });

  test("the rows do not read `tags.unclaimed` (the shipped shards drop it): the same rows with and without it (Moss Diamond, Selesnya Sanctuary)", () => {
    for (const name of ["Moss Diamond", "Selesnya Sanctuary"]) {
      const full = real(name);
      const shipped = structuredClone(full);
      delete shipped.tags!.unclaimed;
      expect(json(one(shipped).unhandled)).toBe(json(one(full).unhandled));
    }
  });

  test("E4a: a land's own enters-tapped clause is handled whatever the unit's reading says of it (CF1 flags `unit: no step`, `derive: unclaimed`, `self: unplaced`): Selesnya Sanctuary, Godless Shrine, Bojuka Bog, Path of Ancestry list no row on it", () => {
    for (const [name, text] of [["Selesnya Sanctuary", "This land enters tapped."], ["Godless Shrine", "As this land enters, you may pay 2 life."], ["Bojuka Bog", "This land enters tapped."], ["Path of Ancestry", "This land enters tapped."]] as const) {
      const dc = real(name);
      const id = clauseOf(dc, text);
      const u = dc.tags!.units!.find((x) => x.clause === id)!;
      if (name !== "Godless Shrine") expect(u.read.complete, `${name}: CF1 does not read this clause, the exemption is what handles it`).toBe(false);
      expect(one(dc).unhandled!.filter((x) => x.clause === id)).toEqual([]);
    }
  });

  test("E4a, the rest of the card stays on its own path: Bojuka Bog's exile trigger and Path of Ancestry's scry trigger are rows, their mana abilities are not", () => {
    const bog = one(real("Bojuka Bog")).unhandled!;
    expect(bog.map((u) => [u.clause, u.reason])).toEqual([[2, "zone: graveyard"]]);
    const path = one(real("Path of Ancestry")).unhandled!;
    expect(path.map((u) => [u.clause, u.reason])).toEqual([[-1, "derive: unknownTriggers"], [2, "filter: commander"], [3, "cond: trigger"]]);
  });

  test("a tapped dual: Canopy Vista ('enters tapped unless you control two or more basic lands') lists nothing", () => {
    expect(one(real("Canopy Vista")).unhandled).toEqual([]);
  });

  test("a land-fetch accelerant mark runs only its fetch, no mana: Invasion of Zendikar's \"{T}: Add one mana of any color.\" is no handler", () => {
    const inv = real("Invasion of Zendikar");
    expect(inv.card.oracleText).toContain("{T}: Add one mana of any color.");
    expect(rowFor(one(inv).unhandled!, "Invasion of Zendikar", "Add one mana of any color")?.reason).toBe(NO_HANDLER);
  });

  test("E4a is exempt only for a clause that is NOTHING BUT the tapped condition: Vivid Crag ('with two charge counters') and Thriving Bluff ('choose a color') are listed", () => {
    const vivid = real("Vivid Crag"), thriving = real("Thriving Bluff");
    expect(vivid.card.oracleText).toContain("This land enters tapped with two charge counters on it.");
    expect(thriving.card.oracleText).toContain("This land enters tapped. As it enters, choose a color other than red.");
    expect(one(vivid).unhandled!.some((u) => u.clause === clauseOf(vivid, "enters tapped"))).toBe(true);
    expect(one(thriving).unhandled!.some((u) => u.clause === clauseOf(thriving, "enters tapped"))).toBe(true);
  });

  test("pureEntersTapped: the E4a condition forms in, other effects out", () => {
    for (const t of ["This land enters tapped.", "This land enters tapped unless you control two or more basic lands.", "As this land enters, you may pay 2 life. If you don't, it enters tapped.", "As this land enters, you may reveal a Mountain or Forest card from your hand. If you don't, this land enters tapped.", "If you control two or more other lands, this land enters tapped.", "Rivendell enters tapped unless you control a legendary creature.", "This land enters tapped unless you control a Swamp. (reminder text)"]) expect(pureEntersTapped(t), t).toBe(true);
    for (const t of ["This land enters tapped with two charge counters on it.", "This land enters tapped. As it enters, choose a color.", "This land enters tapped. Draw a card.", "When this land enters, you gain 1 life."]) expect(pureEntersTapped(t), t).toBe(false);
  });

  test("landsUntapped drops the tapped replacement, so the E4a clause is not run and is listed: Godless Shrine", () => {
    const shrine = real("Godless Shrine");
    const id = clauseOf(shrine, "As this land enters, you may pay 2 life.");
    expect(one(shrine).unhandled!.some((u) => u.clause === id)).toBe(false);
    expect(one(shrine, { landsUntapped: true }).unhandled!.some((u) => u.clause === id)).toBe(true);
  });

  test("an ACTIVATED unit is handled only if the engine pays its whole cost: a sacrifice-this draw is no activation the engine runs, though the same card's enters draw is (Spare Supplies clause 3, Futurist Forge clause 2)", () => {
    for (const [name, clause, enters] of [["Spare Supplies", 3, 2], ["Futurist Forge", 2, 1]] as const) {
      const dc = real(name);
      const u = dc.tags!.units!.find((x) => x.clause === clause)!;
      expect(u.read.complete).toBe(true);
      expect(u.cost?.sacrifice?.length).toBe(1);
      const rows = one(dc).unhandled!.filter((x) => x.card === name);
      expect(rows.find((x) => x.clause === clause)?.reason, name).toBe("action: pay sacrifice");
      expect(rows.some((x) => x.clause === enters), `${name}: the enters draw the engine runs stays handled`).toBe(false);
    }
  });
});
