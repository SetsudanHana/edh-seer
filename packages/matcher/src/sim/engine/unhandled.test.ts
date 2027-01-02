/** THE `unhandled` AND `needsOpponents` FIELDS (unit E5c task 2; spec 2.4, SYN-UNHANDLED). Cards are real: the oracle texts are quoted from the fixtures, never from memory. */
import { describe, expect, test } from "vitest";
import goldfishCards from "../../fixtures/goldfish-cards.json" with { type: "json" };
import wasteNot from "../../fixtures/e5c-waste-not.json" with { type: "json" };
import joinCards from "../../fixtures/e5c-join-cards.json" with { type: "json" };
import activated2 from "../../fixtures/e5c2-activated.json" with { type: "json" };
import entersFetch from "./__fixtures__/enters-fetch.json" with { type: "json" };
import elvenPassage from "./__fixtures__/elven-passage.json" with { type: "json" };
import lands2 from "../../fixtures/e5c2-lands.json" with { type: "json" };
import type { Unit } from "@edh-seer/tagger/schema";
import type { DeckCard } from "../../types.js";
import { simulatePair } from "../entry.js";
import { segment } from "@edh-seer/tagger/segment";
import { engineReasons, sentenceCount } from "./unit-gaps.js";
import { simulateLegacy, type LegacyOptions } from "./legacy.js";
import { planCard } from "./clause-plan.js";
import { NOTHING_DIES } from "./half-card.js";
import { searchRow } from "./__fixtures__/clause-rows.js";
import { NO_CARD_FORM, pureEntersTapped, rowsOf } from "./unhandled.js";

const pool = goldfishCards as unknown as DeckCard[];
const real = (n: string): DeckCard => { const c = pool.find((x) => x.card.name === n) ?? (wasteNot as unknown as DeckCard[]).find((x) => x.card.name === n) ?? (activated2 as unknown as DeckCard[]).find((x) => x.card.name === n) ?? (lands2 as unknown as DeckCard[]).find((x) => x.card.name === n) ?? (joinCards as unknown as DeckCard[]).find((x) => x.card.name.startsWith(n)); if (!c) throw new Error(`fixture has no ${n}`); return structuredClone(c); };
const filler = (i: number): DeckCard => ({ card: { name: `Five ${i}`, typeLine: "Sorcery", oracleText: "", keywords: [], colors: [], manaValue: 5, manaCost: "{4}{G}" } as never, tags: null });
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

  test("SYN-UNHANDLED: a read clause the clause engine does not run is listed with its class, and every other output is the same deck with that card vanilla (Mana Cylix: a mana ability the engine does not tap)", () => {
    const cylix = real("Mana Cylix");
    expect(cylix.tags!.units!.every((u) => u.read.complete)).toBe(true);
    const read = simulateLegacy(deckWith(cylix), { ...base, reportUnhandled: true });
    expect(read.unhandled).toEqual([{ card: "Mana Cylix", clause: 1, sentence: "Add one mana of any color.", sentenceCount: 1, reason: "mana: mana line", class: "benefit" }]);
    expect(read.needsOpponents).toEqual([]);
    const vanilla = simulateLegacy(deckWith({ ...cylix, tags: null }), { ...base });
    expect(vanilla.unread?.cards).toContain("Mana Cylix");
    expect(read.unread?.cards).not.toContain("Mana Cylix");
    expect(strip(read, ...FIELDS, "unread")).toBe(strip(vanilla, ...FIELDS, "unread"));
  });

  test("the reading gap comes first: a mode of Eldrazi Confluence is not read.complete, so its reason is the unit's own first unread reason, not an engine reason", () => {
    const confluence = real("Eldrazi Confluence");
    const u = confluence.tags!.units!.find((x) => x.clause === 3)!;
    expect(u.read.unread[0]).toBe("kind: modal");
    // The engine has a reason of its own too, and the row does not say it.
    expect(engineReasons(u, "")).toEqual(["action: exile, tap"]);
    const r = simulateLegacy(deckWith(confluence), { ...base, reportUnhandled: true });
    expect(r.unhandled!.find((x) => x.clause === 3)).toMatchObject({ card: "Eldrazi Confluence", reason: "kind: modal" });
  });
  test("a header derive read whole is no reading gap: Pitiless Plunderer runs whole, and nothing of it is named", () => {
    const plunderer = real("Pitiless Plunderer");
    expect(plunderer.tags!.units!.find((x) => x.clause === 1)!.read).toEqual({ complete: false, unread: ["cond: trigger (header read whole)"] });
    const r = simulateLegacy(deckWith(plunderer), { ...base, reportUnhandled: true });
    expect(r.unhandled).toEqual([]);
  });

  test("the join: Sol Ring's add-mana clause is handled (no row); a read.complete mana clause no path runs is the plan's `mana: mana line`", () => {
    const sol = real("Sol Ring"), cylix = real("Mana Cylix");
    const r = simulateLegacy(deckWith(sol, cylix), { ...base, reportUnhandled: true });
    expect(r.unhandled!.map((u) => [u.card, u.reason])).toEqual([["Mana Cylix", "mana: mana line"]]);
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
    // Cultivate's real row (`__fixtures__/clause-search-cards.json`): search, reveal, put, put, shuffle, complete; the clause engine runs it whole, so the reveal asks nothing of it.
    const tutor = searchRow("Cultivate");
    expect(rowsOf(tutor, new Set(), undefined, planCard(tutor, false, undefined, NOTHING_DIES)).unhandled).toEqual([]);
  });

  test("needsOpponents: a read.complete clause whose trigger waits for an opponent (unit.trigger.actor each-opponent) and that has no other gap is listed there, not as unhandled (Rhystic Study, with the verb given)", () => {
    const rs = real("Rhystic Study");
    const u = rs.tags!.units!.find((x) => x.clause === 1)!;
    expect(u.trigger?.actor).toBe("each-opponent");
    expect(u.read.complete).toBe(true);
    const r = rowsOf(rs, new Set(), undefined, planCard(rs, false, undefined, NOTHING_DIES));
    expect(r.unhandled).toEqual([]);
    expect(r.needsOpponents.map((x) => x.sentence)).toEqual([rs.card.oracleText]);
    expect(r.needsOpponents[0]!.reason).toBe("needs opponents: cast");
  });

  test("a card with tags but no units at all is named, never silently handled", () => {
    const dc = real("Sol Ring");
    const bare = { ...dc, tags: { ...dc.tags!, units: undefined } } as DeckCard;
    expect(rowsOf(bare, new Set(["add-mana"]), undefined, planCard(bare, false, undefined, NOTHING_DIES)).unhandled.map((x) => [x.clause, x.reason])).toEqual([[1, NO_CARD_FORM]]);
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

  test("a mana clause no engine path runs is the plan's `mana: mana line`: Mana Cylix (a mana ability the engine does not tap); Sol Ring and a Forest stay handled", () => {
    const cylix = real("Mana Cylix");
    expect(cylix.card.oracleText).toBe("{1}, {T}: Add one mana of any color.");
    expect(one(cylix).unhandled!.map((u) => [u.card, u.reason])).toEqual([["Mana Cylix", "mana: mana line"]]);
    expect(one(real("Sol Ring")).unhandled).toEqual([]);
    expect(one(real("Wayfarer's Bauble")).unhandled!.every((u) => !/add \{/i.test(u.sentence))).toBe(true);
    expect(one(real("Forest")).unhandled).toEqual([]);
  });

  test("Waste Not: its triggers are not read.complete (cond: trigger), so it is unhandled with that reason (its two other clauses are needs-opponents rows)", () => {
    const r = one(real("Waste Not"));
    // The clause plan (R3, owner 2026-12-18) asks the opponent's trigger header FIRST: the two draw/token clauses are needs-opponents rows whatever else they leave unread; the add-mana clause, whose trigger is not read, stays an unhandled row. Before (flag off): needsOpponents was [].
    expect(r.needsOpponents!.map((x) => [x.clause, x.reason])).toEqual([[1, "needs opponents: discard"], [3, "needs opponents: discard"]]);
    expect(rowFor(r.unhandled!, "Waste Not", "add {B}{B}")?.reason).toBe("cond: trigger");
  });

  test("a nonland 'enters tapped' clause is not run (a rock pays the turn it lands): Moss Diamond lists it", () => {
    const moss = real("Moss Diamond");
    expect(moss.card.oracleText).toContain("This artifact enters tapped.");
    expect(rowFor(one(moss).unhandled!, "Moss Diamond", "enters tapped")?.reason).toBe("unit: no step");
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
    expect(rowFor(one(inv).unhandled!, "Invasion of Zendikar", "Add one mana of any color")?.reason).toBe("mana: mana line");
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

  test("an activation whose cost is mana and the card's own sacrifice is handled, and its card's enters draw with it (Futurist Forge); beside a clause that is not read the card is refused whole (Spare Supplies: an artifact's own \"enters tapped\" has no step)", () => {
    const rows = (name: string): [number, string][] => one(real(name)).unhandled!.filter((x) => x.card === name).map((x) => [x.clause, x.reason]);
    expect(rows("Futurist Forge")).toEqual([]);
    expect(rows("Spare Supplies")).toEqual([[1, "unit: no step"], [2, "whole-card: unit: no step"], [3, "whole-card: unit: no step"]]);
  });
});

describe("a fetchland's own untap sentence is the land path's (#1993)", () => {
  // `activateFetch` untaps the found land when `untapsAt` other lands are down (`land.test.ts`), so the sentence it came from is run. Nothing else on the card is.
  const FABLED = "Search your library for a basic land card, put it onto the battlefield tapped, then shuffle. Then if you control four or more lands, untap that land.";
  const reasons = (dc: DeckCard): string[] => simulateLegacy(deckWith(dc), { ...base, reportUnhandled: true }).unhandled!.filter((u) => u.card === dc.card.name).map((u) => u.reason);
  /** SYNTHETIC: Fabled Passage with its text changed, and its unit where the change adds a step. */
  const changed = (from: string, to: string, edit: (u: Unit) => Unit = (u) => u): DeckCard => {
    const d = real("Fabled Passage"), text = d.card.oracleText!.replace(from, to);
    expect(text).not.toBe(d.card.oracleText);
    return { card: { ...d.card, oracleText: text }, tags: { ...d.tags!, units: d.tags!.units!.map(edit) } } as DeckCard;
  };
  const UNTAP = "Then if you control four or more lands, untap that land.";

  test("Fabled Passage: the reader leaves its `if` unread, the land path plays it, so the clause has no row", () => {
    const d = real("Fabled Passage");
    expect(d.card.oracleText).toBe(`{T}, Sacrifice this land: ${FABLED}`);
    expect(d.tags!.units!.map((u) => u.read.unread)).toEqual([["cond: if"]]);
    expect(reasons(d)).toEqual([]);
  });

  test("Elven Passage (real row, Mongo at DERIVE 647, 2026-12-26): the def untaps by the same words, but the card asks for an Elf, so its row stays", () => {
    const d = structuredClone(elvenPassage) as unknown as DeckCard;
    expect(d.card.oracleText).toContain("You may behold an Elf. If you do, untap that land.");
    expect(reasons(d)).toEqual(["link: if-did"]);
  });

  test.each([
    ["another number than the def's", UNTAP, "Then if you control five or more lands, untap that land."],
    ["a number the reader has no word for", UNTAP, "Then if you control umpteen or more lands, untap that land."],
    ["another condition", UNTAP, "Then if you control an Elf, untap that land."],
    ["a narrower count", UNTAP, "Then if you control four or more basic lands, untap that land."],
    ["more in the same sentence", UNTAP, "Then if you control four or more lands, untap that land and you gain 1 life."],
    ["a second condition beside it", UNTAP, `${UNTAP} If you control an Elf, you gain 1 life.`],
    ["a second condition before it", "then shuffle.", "then shuffle. If you control an Elf, you gain 1 life."],
    ["the sentence twice", UNTAP, `${UNTAP} ${UNTAP}`],
  ])("SYNTHETIC: %s keeps the row", (_what, from, to) => {
    expect(reasons(changed(from, to))).toEqual(["cond: if"]);
  });

  test("SYNTHETIC: another effect beside the sentence, and another reading gap, keep the row", () => {
    expect(reasons(changed(UNTAP, `${UNTAP} You gain 1 life.`, (u) => ({ ...u, steps: [...u.steps, { op: "gain-life" }] })))).toEqual(["cond: if"]);
    expect(reasons(changed(UNTAP, `${UNTAP} Untap target creature.`, (u) => ({ ...u, steps: [...u.steps, { op: "untap" }] })))).toEqual(["cond: if"]);
    expect(reasons(changed(UNTAP, `${UNTAP} Behold an Elf.`, (u) => ({ ...u, read: { complete: false, unread: ["cond: if", "op: behold"] } })))).toEqual(["cond: if"]);
  });

  test("a card whose def holds no untap keeps the row, whatever its text (no land path runs it)", () => {
    const d = real("Fabled Passage");
    expect(rowsOf(d, new Set(["search", "put", "shuffle"]), undefined, planCard(d, false, undefined, NOTHING_DIES)).unhandled.map((u) => u.reason)).toEqual(["cond: if"]);
  });
});

describe("a land sacrificed as it enters, which then finds another (#1993)", () => {
  const overlook = (text = entersFetch.card.oracleText): DeckCard => ({ ...structuredClone(entersFetch), card: { ...entersFetch.card, oracleText: text } }) as unknown as DeckCard;
  const WHOLE = "When this land enters, sacrifice it. When you do, search your library for a basic Swamp, Mountain, or Forest card, put it onto the battlefield tapped, then shuffle and you gain 1 life.";
  const rows = (dc: DeckCard): (string | number)[][] => simulateLegacy(deckWith(dc), { ...base, reportUnhandled: true }).unhandled!.filter((u) => u.card === dc.card.name).map((u) => [u.clause, u.reason]);
  test("Riveteers Overlook (real row at DERIVE 654): the land path plays it, so neither clause has a row", () => {
    expect(entersFetch.card.oracleText).toBe(WHOLE);
    expect(entersFetch.tags.units.map((u) => u.read.unread)).toEqual([["self: unplaced"], ["link: if-did", "cond: trigger"]]);
    expect(rows(overlook())).toEqual([]);
  });
  test("SYNTHETIC: with one thing more, or with no path that runs it, both rows stay", () => {
    expect(rows(overlook(WHOLE.replace("gain 1 life.", "gain 1 life. Draw a card.")))).toHaveLength(2);
    expect(rows(overlook(WHOLE.replace("sacrifice it.", "sacrifice it unless you pay {1}.")))).toHaveLength(2);
    expect(rowsOf(overlook(), new Set(), undefined, planCard(overlook(), false, undefined, NOTHING_DIES)).unhandled).toHaveLength(2);
  });
});
