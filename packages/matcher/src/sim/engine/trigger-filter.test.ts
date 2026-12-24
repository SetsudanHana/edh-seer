/** WHAT A TRIGGER'S HEADER ASKS OF THE OBJECT (#1993, T3; `moreTriggers`, off by default): spells named by a colour, a subtype, legendary or historic, lists of kinds, "or less". Real rows from Mongo at DERIVE 640 (`__fixtures__/trigger-filter-cards.json`), some with their cost changed so the games reach them. Every game runs with the engine's checks on. */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import type { SubjectFilter } from "@edh-seer/tagger";
import type { DeckCard } from "../../types.js";
import { manaTags } from "../../mana-test-support.js";
import { planCard } from "./clause-plan.js";
import type { ClauseDef } from "./clauses.js";
import { createDispatcher } from "./dispatch.js";
import { EV_CAST, EV_DIES, EV_DISCARD, EV_ENTERS, EVENT_OF_VERB } from "./events.js";
import { NOTHING_DIES } from "./half-card.js";
import { boardCheck, extraCheck, simulateLegacy, zoneCheck, type LegacyOptions } from "./legacy.js";
import { cardFacts, hearing, permanentFacts, spellFacts, trustedCard } from "./more-triggers.js";
import { filterGaps, objectSatisfies, type EngineFilter } from "./object.js";

vi.setConfig({ testTimeout: 30_000 });
const fx = JSON.parse(readFileSync(new URL("./__fixtures__/trigger-filter-cards.json", import.meta.url), "utf8")) as Record<string, unknown>;
const real = (n: string, over: Record<string, unknown> = {}): DeckCard => { const d = structuredClone(fx[n]) as DeckCard; d.card = { ...d.card, ...over } as never; return d; };
const cheap = (n: string, over: Record<string, unknown> = {}): DeckCard => real(n, { manaCost: "{1}", manaValue: 1, ...over });
const times = (n: number, f: (i: number) => DeckCard): DeckCard[] => Array.from({ length: n }, (_, i) => f(i));
const forest = (): DeckCard => ({ card: { name: "Forest", typeLine: "Basic Land — Forest", oracleText: "({T}: Add {G}.)", keywords: [], colors: [], colorIdentity: ["G"], producedMana: ["G"], manaValue: 0, manaCost: "", layout: "normal" }, tags: null }) as unknown as DeckCard;
const vanilla = (name: string, typeLine: string, over: Record<string, unknown> = {}): DeckCard => ({ card: { name, typeLine, oracleText: "", keywords: [], colors: [], colorIdentity: [], manaValue: 1, manaCost: "{1}", power: null, toughness: null, layout: "normal", ...over }, tags: manaTags([]) }) as unknown as DeckCard;
const bear = (power = "2"): DeckCard => vanilla(`Bear ${power}`, "Creature — Bear", { power, toughness: power });
const KINDS = (): DeckCard[] => [bear(), vanilla("Rock", "Artifact"), vanilla("Legend", "Legendary Creature — Human"), vanilla("Tale", "Enchantment — Saga"), vanilla("Rite", "Enchantment"), vanilla("Aura", "Enchantment — Aura"), vanilla("Sword", "Artifact — Equipment"), vanilla("Car", "Artifact — Vehicle", { power: "3", toughness: "3" }), vanilla("Golem", "Artifact Creature — Golem", { power: "1", toughness: "1" })];

type Trace = Parameters<NonNullable<LegacyOptions["clauseTrace"]>>[0];
const play = (deck: DeckCard[], extra: Partial<LegacyOptions> = {}): Trace[] => {
  const ev: Trace[] = [];
  simulateLegacy(deck, { answers: new Set<string>(), protection: new Set<string>(), trials: 60, turns: 8, seed: 5, holdUp: 0, mulligan: false, memoCheck: true, moreTriggers: true, clauseTrace: (e) => ev.push(e), ...extra } as LegacyOptions);
  return ev;
};
const heard = (ev: Trace[], id: string): string[] => [...new Set(ev.filter((e) => e.kind === "fire" && e.clause === id).map((e) => e.card))].sort();
const defOf = (dc: DeckCard): ClauseDef => { const run = planCard(trustedCard(dc), false, undefined, NOTHING_DIES).run.filter((d) => d.kind === "triggered"); expect(run.length, dc.card.name).toBe(1); return run[0]!; };
/** Which of the cards the clause hears at its own event. */
const hears = (d: ClauseDef, cards: readonly DeckCard[]): string[] => [...hearing([d], cards.map((c) => [c.card.name, c] as const)).get(d)![EVENT_OF_VERB[d.listen[0]!]!]!].sort();
/** Beast Whisperer's draw under another header ("investigate", Bygone Bishop's effect, makes a token, which is not run). */
const asks = (event: string, subject: object): DeckCard => {
  const d = real("Beast Whisperer"), t = d.tags as unknown as { units: { trigger: object }[]; abilities: { trigger?: unknown }[] };
  t.units[0]!.trigger = { events: [event], actor: "you" };
  for (const a of t.abilities) if (a.trigger !== undefined) a.trigger = { verbs: [event], subject: { control: "you", token: null, ...subject } };
  return d;
};
const stat = (metric: string, op: string, value: number): object => ({ type: "creature", stats: [{ metric, op, value }] });

beforeAll(() => { extraCheck.on = true; boardCheck.on = true; zoneCheck.on = true; });
afterAll(() => { extraCheck.on = false; boardCheck.on = false; zoneCheck.on = false; });

describe("the named cards, played", () => {
  test("Jhoira, Weatherlight Captain: an artifact, a legendary, a Saga; not a plain creature or enchantment", () => {
    const ev = play([...times(8, () => cheap("Jhoira, Weatherlight Captain")), ...KINDS(), ...KINDS(), ...KINDS(), ...times(24, forest)]);
    expect(new Set(ev.filter((e) => e.kind === "emit" && e.event === EV_CAST).map((e) => e.card)).size).toBe(KINDS().length + 1);
    const id = "Jhoira, Weatherlight Captain#1";
    expect(heard(ev, id)).toEqual(["Car", "Golem", "Jhoira, Weatherlight Captain", "Legend", "Rock", "Sword", "Tale"]);
    expect(ev.filter((e) => e.kind === "step" && e.clause === id && e.card === "draw").length).toBe(ev.filter((e) => e.kind === "fire" && e.clause === id).length);
  });
  test("Sram, Senior Edificer: an Aura, an Equipment, a Vehicle, and nothing else, himself neither", () => {
    const ev = play([...times(8, () => cheap("Sram, Senior Edificer")), ...KINDS(), ...KINDS(), ...KINDS(), ...times(24, forest)]);
    expect(heard(ev, "Sram, Senior Edificer#1")).toEqual(["Aura", "Car", "Sword"]);
  });
  test("Canoptek Spyder: another artifact creature or Vehicle, never itself", () => {
    const id = "Canoptek Spyder#2", ev = play([cheap("Canoptek Spyder"), ...KINDS(), ...KINDS(), ...KINDS(), ...times(12, forest)], { trials: 200 });
    expect(ev.some((e) => e.kind === "emit" && e.event === EV_ENTERS && e.card === "Canoptek Spyder")).toBe(true);
    expect(heard(ev, id)).toEqual(["Car", "Golem"]);
    // A second copy is another one.
    expect(heard(play([...times(6, () => cheap("Canoptek Spyder")), ...times(12, forest)]), id)).toEqual(["Canoptek Spyder"]);
  });
  test("with the option off none of them runs, and each keeps the reason it had", () => {
    for (const [n, why] of [["Jhoira, Weatherlight Captain", "cond: trigger"], ["Sram, Senior Edificer", "cond: trigger"], ["Canoptek Spyder", "cond: trigger"], ["Inexorable Tide", "filter: type spell"]] as const) {
      const p = planCard(real(n), false, undefined, NOTHING_DIES);
      expect([p.run.length, [...p.reasons.values()]]).toEqual([0, [why]]);
    }
  });
});

describe("a colour, a subtype", () => {
  test("a blue spell (Aragorn, the Uniter): the spell's colours, not the card's identity", () => {
    const blue = (name: string, over: object): DeckCard => vanilla(name, "Artifact", over as Record<string, unknown>);
    const d = planCard(trustedCard(real("Aragorn, the Uniter")), false, undefined, NOTHING_DIES).run.find((x) => x.clause === 2)!;
    expect(hears(d, [blue("Blue", { colors: ["U"] }), blue("Identity", { colorIdentity: ["U"] }), blue("Gold", { colors: ["W", "U"] }), blue("Red", { colors: ["R"] })])).toEqual(["Blue", "Gold"]);
  });
  test("colourless is no colour at all, and devoid is colourless as it prints", () => {
    const d = defOf(asks("cast", { type: "spell", colors: ["C"] }));
    expect(hears(d, [real("Touch of the Void"), real("Blaze"), real("Walking Ballista"), real("Pacifism")])).toEqual(["Touch of the Void", "Walking Ballista"]);
  });
  test("a double-faced card is its front: the stored colours are both faces'", () => {
    const extus = real("Extus, Oriq Overlord // Awaken the Blood Avatar"), halvar = real("Halvar, God of Battle // Sword of the Realms");
    expect(extus.card.colors).toContain("R");
    expect(cardFacts(extus).colors).toEqual(["w", "b"]);
    expect(hears(defOf(real("Sram, Senior Edificer")), [halvar, extus])).toEqual([]);
    expect(cardFacts(halvar)).toMatchObject({ types: ["creature"], subtypes: ["god"], supertypes: ["legendary"] });
    expect(cardFacts(real("Bonecrusher Giant // Stomp"))).toMatchObject({ types: ["creature"], manaValue: 3 });
  });
  test("a double-faced card whose front is a land has no colour, whatever its back is (Westvale Abbey, CR 202.2)", () => {
    const abbey = real("Westvale Abbey // Ormendahl, Profane Prince");
    expect(abbey.card.colors).toEqual(["B"]);
    expect(cardFacts(abbey)).toMatchObject({ types: ["land"], colors: [] });
    expect(hears(defOf(asks("discard", { colors: ["B"] })), [abbey, vanilla("Black", "Artifact", { colors: ["B"] })])).toEqual(["Black"]);
  });
  test("Relic Amulet hears Stonework Packbeast: the types a card's own text adds to its line are its types", () => {
    const beast = real("Stonework Packbeast");
    expect(beast.card.typeLine).toBe("Artifact Creature — Beast");
    expect(hears(defOf(real("Relic Amulet")), [beast, bear(), vanilla("Rite", "Sorcery")])).toEqual(["Rite", "Stonework Packbeast"]);
  });
  test("Jarvis hears a Hero spell, and a changeling is one, a creature or not", () => {
    const d = defOf(real("Jarvis, Earth's Mightiest Butler"));
    expect(hears(d, [vanilla("Hero", "Creature — Human Hero"), bear(), real("Taurean Mauler"), real("Crib Swap"), vanilla("Rock", "Artifact")])).toEqual(["Crib Swap", "Hero", "Taurean Mauler"]);
    // Every creature type is no other kind of type (CR 702.73a).
    expect(hears(defOf(real("Sram, Senior Edificer")), [real("Taurean Mauler"), real("Crib Swap")])).toEqual([]);
  });
  test("a God below its devotion is no God on the battlefield, and is one as a spell", () => {
    const god = real("Purphoros, God of the Forge");
    expect(permanentFacts(god)!.subtypes).toEqual([]);
    expect(hears(defOf(asks("cast", { type: "spell", subtype: "god" })), [god])).toEqual([god.card.name]);
    expect(hears(defOf(asks("enters", { subtype: "god" })), [god])).toEqual([]);
  });
});

describe("a number", () => {
  const SPELLS = ["Blaze", "Walking Ballista", "Pacifism", "Fire // Ice", "Breaking // Entering", "Ancestral Vision"];
  const at = (op: string, value: number, event = "cast"): string[] => hears(defOf(asks(event, { type: "spell", stats: [{ metric: "mana-value", op, value }] })), SPELLS.map((n) => real(n)));
  test("mana value N or less of a spell: one with {X} is never heard (CR 202.3e: X is the number chosen); a split card counts half by half", () => {
    expect(real("Blaze").card.manaValue).toBe(1);
    expect(at("lte", 3)).toEqual(["Ancestral Vision", "Fire // Ice", "Pacifism"]);
    expect(at("lte", 5)).toEqual(["Ancestral Vision", "Fire // Ice", "Pacifism"]);
    // Breaking (2) and Entering (6) have fuse: cast together they are an 8.
    expect([at("lte", 7), at("lte", 8)].map((x) => x.includes("Breaking // Entering"))).toEqual([false, true]);
  });
  test("N or greater: what the printed cost alone makes sure of; no half of Fire // Ice is a 4", () => {
    expect(real("Fire // Ice").card.manaValue).toBe(4);
    expect(at("gte", 4)).toEqual([]);
    expect(at("gte", 2)).toEqual(["Breaking // Entering", "Fire // Ice", "Pacifism"]);
    expect(at("gte", 1)).toContain("Blaze");
  });
  test("both halves of a fused spell are cast (CR 709.4d), so it may be the whole card", () => {
    const fused = real("Fire // Ice", { keywords: ["Fuse"] });
    expect(spellFacts(fused).map((f) => f.manaValue)).toEqual([2, 2, 4]);
    // A cost nobody has may hold an X.
    expect(spellFacts(real("Pacifism", { manaCost: undefined })).map((f) => f.manaValue)).toEqual([2, Infinity]);
    expect(spellFacts(real("Fire // Ice")).map((f) => [f.manaValue, f.colors])).toEqual([[2, ["r"]], [2, ["u"]]]);
  });
  test("a card discarded, and a permanent, have X at none and both halves", () => {
    expect(hears(defOf(asks("discard", stat("mana-value", "lte", 0))), [real("Walking Ballista")])).toEqual(["Walking Ballista"]);
    expect(hears(defOf(asks("enters", stat("mana-value", "lte", 0))), [real("Walking Ballista")])).toEqual(["Walking Ballista"]);
    expect(cardFacts(real("Fire // Ice")).manaValue).toBe(4);
  });
  test("Bygone Bishop's header, 'a creature spell with mana value 3 or less', is read; Tanufel's '4 or greater' runs", () => {
    expect(trustedCard(real("Bygone Bishop")).tags!.units!.find((u) => u.clause === 2)!.read.unread).toEqual([]);
    expect(hears(defOf(real("Tanufel Rimespeaker")), [real("Sire of the Storm"), real("Pacifism")])).toEqual(["Sire of the Storm"]);
  });
  test("Snarling Gorehound, power 2 or less: not one that may enter bigger, nor any beside an anthem", () => {
    const id = "Snarling Gorehound#2", deck = [...times(6, () => cheap("Snarling Gorehound")), ...times(6, () => bear("2")), ...times(6, () => bear("3")), ...times(6, () => real("Servant of the Scale", { manaCost: "{1}" })), ...times(20, forest)];
    const ev = play(deck);
    expect(ev.some((e) => e.kind === "emit" && e.event === EV_ENTERS && e.card === "Servant of the Scale")).toBe(true);
    expect(heard(ev, id)).toEqual(["Bear 2", "Snarling Gorehound"]);
    // One with no card form is played as a blank, and its printed words still count.
    expect(heard(play(deck.map((d) => (d.card.name === "Servant of the Scale" ? { ...d, tags: null } : d))), id)).toEqual(["Bear 2", "Snarling Gorehound"]);
    const with_ = play([...deck, ...times(12, () => cheap("Glorious Anthem"))]);
    let out = false, trial = -1, after = 0;
    for (const e of with_) {
      if (e.trial !== trial) { trial = e.trial; out = false; }
      if (e.kind === "emit" && e.event === EV_ENTERS && e.card === "Glorious Anthem") out = true;
      if (e.kind === "emit" && e.event === EV_ENTERS && e.card === "Bear 2" && out) after++;
      if (e.kind === "fire" && e.clause === id) expect(out).toBe(false);
    }
    expect(after).toBeGreaterThan(10);
  });
});

describe("a header derive leaves unread, read by printing its subject", () => {
  const unread = (dc: DeckCard, clause: number): readonly string[] => trustedCard(dc).tags!.units!.find((u) => u.clause === clause)!.read.unread;
  test.each([["Canoptek Spyder", 2], ["Sire of the Storm", 2], ["Forsaken Monument", 3], ["Relic Amulet", 1]] as const)("%s#%i", (n, clause) => { expect(real(n).tags!.units!.find((u) => u.clause === clause)!.read.unread).toEqual(["cond: trigger"]); expect(unread(real(n), clause)).toEqual([]); });
  const SPYDER = "Whenever another nontoken artifact creature or Vehicle you control enters, draw a card.";
  test.each([
    ["a word more", SPYDER.replace("Vehicle", "untapped Vehicle")], ["a word less", SPYDER.replace("nontoken ", "")], ["another's", SPYDER.replace("you control", "an opponent controls")], ["any, not another", SPYDER.replace("another", "a")],
    ["one or more", SPYDER.replace("another nontoken", "one or more other nontoken")], ["from a zone", SPYDER.replace("enters,", "enters from exile,")], ["and, not or", SPYDER.replace(" or ", " and ")], ["another event", SPYDER.replace("enters,", "dies,")], ["a second trigger", SPYDER.replace("draw a card.", "draw a card, and whenever you do, sacrifice it.")],
  ])("%s keeps it unread", (_why, text) => {
    const d = real("Canoptek Spyder");
    expect(d.card.oracleText).toContain(SPYDER);
    d.card = { ...d.card, oracleText: d.card.oracleText!.replace(SPYDER, text) } as never;
    expect(unread(d, 2)).toEqual(["cond: trigger"]);
  });
  test("a field the words do not say keeps it unread", () => {
    for (const more of [{ keyword: ["haste"] }, { stats: [{ metric: "power", op: "gte", value: 3 }] }, { type: "creature" }, { legendary: true }, { control: "any" }, { other: undefined }]) {
      const d = real("Canoptek Spyder");
      for (const a of d.tags!.abilities) if (a.clause === 2 && a.trigger !== undefined) Object.assign(a.trigger.subject, more);
      expect(unread(d, 2), JSON.stringify(more)).toEqual(["cond: trigger"]);
    }
    for (const field of [{ self: true }, { union: true }, { actor: "each-player" }]) {
      const d = real("Canoptek Spyder");
      Object.assign(d.tags!.units!.find((u) => u.clause === 2)!.trigger!, field);
      expect(unread(d, 2), JSON.stringify(field)).toEqual(["cond: trigger"]);
    }
  });
});

describe("what stays refused", () => {
  const ask = (event: string, subject: object): string[] => [...planCard(trustedCard(asks(event, subject)), false, undefined, NOTHING_DIES).reasons.values()];
  test("a word the engine cannot test", () => {
    expect(ask("cast", { type: "spell", keyword: ["flying"] })).toEqual(["filter: keyword"]);
    expect(ask("cast", { type: "spell", colorCount: "multi" })).toEqual(["filter: colorCount"]);
    expect(ask("cast", { type: "spell", targets: { control: "you" } })).toEqual(["filter: targets"]);
    expect(ask("cast", { type: "spell", anyOf: [{ subtype: "equipment" }, { keyword: ["flash"] }] })).toEqual(["filter: anyOf"]);
    expect(ask("cast", { type: "spell", historic: true, anyOf: [{ subtype: "elf" }] })).toEqual(["filter: historic"]);
    expect(ask("enters", { type: "spell" })).toEqual(["filter: type spell"]);
  });
  test("'when you cast this spell' is no trigger of a permanent (Nulldrifter)", () => {
    expect(planCard(trustedCard(real("Nulldrifter")), false, undefined, NOTHING_DIES).run).toEqual([]);
    expect(ask("cast", { type: "spell", self: true })).toEqual(["filter: type spell"]);
  });
  test("power 2 or less of a creature that dies, whose counters are not read", () => { expect(ask("dies", stat("power", "lte", 2))).toEqual(["cond: trigger"]); });
});

describe("the answers are worked out before the game", () => {
  test("each kind of event asks its own object, and a death with no type is a creature's", () => {
    const god = real("Purphoros, God of the Forge"), of = (event: string, subject: object): ReadonlySet<string> | undefined => { const d = defOf(asks(event, subject)); return hearing([d], [["god", god], ["bear", bear()], ["rock", vanilla("Rock", "Artifact")]]).get(d)?.[EVENT_OF_VERB[event]!]; };
    expect([...of("cast", { type: "creature" })!]).toEqual(["god", "bear"]);
    expect([...of("discard", { type: "creature" })!]).toEqual(["god", "bear"]);
    expect([...of("enters", { type: "creature" })!]).toEqual(["bear"]);
    expect([...of("dies", {})!]).toEqual(["bear"]);
    expect(of("enters", {})).toBeUndefined();
    expect([EV_CAST, EV_DISCARD, EV_ENTERS, EV_DIES].every((k) => k >= 0)).toBe(true);
  });
  test("a clause on its own card or another of a class hears itself, whatever the class says (CR 603.2)", () => {
    const union = { ...defOf(asks("enters", { type: "artifact" })), self: true }, fired: string[] = [];
    const d = createDispatcher<string>({ facts: () => { throw new Error("asked at the event"); }, heard: (x) => hearing([x], [["me", bear()], ["rock", vanilla("Rock", "Artifact")], ["bear", bear()]]).get(x), fire: (_s, _k, c) => fired.push(c!) });
    d.subscribe(union, "me");
    for (const c of ["me", "rock", "bear"]) d.emit(EV_ENTERS, c);
    expect(fired).toEqual(["me", "rock"]);
  });
  test("`among` is any one of its filters, beside every other key, and its gaps are named", () => {
    const f = { control: "you", token: null, legendary: false, among: [{ type: "artifact" }, { subtype: "saga" }] } as EngineFilter as SubjectFilter;
    const o = (typeLine: string) => cardFacts(vanilla("x", typeLine));
    expect(["Artifact", "Enchantment — Saga", "Legendary Artifact", "Enchantment"].map((t) => objectSatisfies(f, o(t)))).toEqual([true, true, false, false]);
    expect(filterGaps({ control: "you", token: null, among: [{ keyword: ["flash"] }, { type: "spell" }] } as EngineFilter as SubjectFilter)).toEqual(["filter: keyword", "filter: type spell"]);
  });
});
