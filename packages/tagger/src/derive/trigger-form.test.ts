import { describe, expect, test } from "vitest";
import { deriveAsCorpus } from "../derive-worker.js";
import type { ClauseRecord } from "../canonicalize.js";
import type { SubjectFilter, TriggerHeader, Unit } from "../schema.js";
import { segment } from "../segment.js";
import { normalizeTriggerVerb } from "./derive.js";
import { triggerFormOf } from "./trigger-form.js";
import { headerPrinted } from "./trigger-header.js";
import fixtures from "./trigger-form.fixtures.json" with { type: "json" };

/** `Unit.header` (#1993, "more triggers" T4 and T5): the steps of our turn, the Nth spell or card, batches, counters on the card, and the condition right after the event. The cards are the corpus's own: printed text and stored clause record, dumped from Mongo 2026-12-24. */
type Fx = { source: Record<string, unknown> & { oracleText: string }; canonical: ClauseRecord[]; segmentHash?: string };
const F = fixtures as unknown as Record<string, Fx>;
const unit = (name: string, words: string): Unit => {
  const f = F[name]!, us = deriveAsCorpus({ doc: { oracleId: name, name, canonical: f.canonical, segmentHash: f.segmentHash } as never, source: f.source, isToken: false }).tags.units!;
  const id = segment(f.source.oracleText, (f.source.keywords ?? []) as string[], f.source.typeLine as string).find((g) => g.text.includes(words))?.id ?? 0;
  expect(id, `${name} prints "${words}"`).toBeGreaterThan(0);
  return us.find((u) => u.clause === id)!;
};
const MINE = { control: "you", token: null };
const POWER4 = { kind: "control", need: 1, nouns: ["creature"], minPower: 4, text: "you control a creature with power 4 or greater" };

describe("the header of a real card, read whole", () => {
  test.each<[string, string, unknown]>([
    ["Colossal Majesty", "At the beginning of your upkeep", { events: ["upkeep"], if: POWER4 }],
    ["Garruk's Uprising", "When this enchantment enters", { events: ["enters"], self: true, if: POWER4 }],
    ["Loyal Drake", "At the beginning of combat", { events: ["begin-combat"], if: { kind: "commander", text: "you control your commander" } }],
    ["Plaza of Harmony", "When this land enters", { events: ["enters"], self: true, if: { kind: "control", need: 2, nouns: ["gate"], text: "you control two or more Gates" } }],
    ["Loan Shark", "When this creature enters", { events: ["enters"], self: true, if: { kind: "cast", need: 2, subject: { ...MINE, type: "spell" }, text: "you've cast two or more spells this turn" } }],
    ["Four Knocks", "At the beginning of your first main phase", { events: ["first-main"] }],
    ["Ninja Pizza", "At the beginning of your second main phase", { events: ["second-main"] }],
    ["Grafted Skullcap", "At the beginning of your draw step", { events: ["draw-step"] }],
    ["Alphinaud Leveilleur", "Whenever you cast your second spell", { events: ["cast"], subject: { ...MINE, type: "spell" }, nth: 2 }],
    ["Tuvasa the Sunlit", "Whenever you cast your first enchantment spell", { events: ["cast"], subject: { ...MINE, type: "enchantment" }, nth: 1 }],
    ["Morska, Undersea Sleuth", "Whenever you draw your second card", { events: ["draw"], nth: 2 }],
    ["Welcoming Vampire", "Whenever one or more other creatures", { events: ["enters"], subject: { ...MINE, type: "creature", other: true, stats: [{ metric: "power", op: "lte", value: 2 }] }, batch: true }],
    ["Camellia, the Seedmiser", "Whenever you sacrifice one or more Foods", { events: ["sacrifice"], subject: { ...MINE, subtype: "food" }, batch: true }],
    ["Exemplar of Light", "Whenever you put one or more", { events: ["counter-added"], self: true, counter: "+1/+1", batch: true }],
    ["Dusk Legion Duelist", "Whenever one or more +1/+1 counters", { events: ["counter-added"], self: true, counter: "+1/+1", batch: true }],
    ["Dina, Essence Brewer", "Whenever you sacrifice a creature", { events: ["sacrifice"], subject: { ...MINE, type: "creature" } }],
  ])("%s: %s", (name, words, header) => {
    const u = unit(name, words);
    expect(u.header).toEqual(header);
    // The old reasons stay: a reader that does not ask for `header` refuses the unit as before.
    expect(u.read.complete).toBe(false);
    expect(u.read.unread.some((r) => r === "cond: trigger" || r === "cond: if")).toBe(true);
  });
  test("a spell of a kind: \"a noncreature spell\" is every other type a spell can have", () => {
    expect(unit("Mister Fantastic", "At the beginning of combat").header!.if).toMatchObject({ kind: "cast", need: 1, subject: { notType: ["creature"] } });
  });
  test("THE THREE LIMITS stay three fields", () => {
    expect(unit("Welcoming Vampire", "Whenever one or more").trigger).toMatchObject({ oncePerTurn: true });
    expect(unit("Vanguard Seraph", "Whenever you gain life").trigger).toMatchObject({ firstEachTurn: true });
    expect(unit("Leonardo, the Balance", "Whenever a token").limits).toEqual({ doOnce: true });
    for (const [n, w] of [["Vanguard Seraph", "Whenever you gain life"], ["Leonardo, the Balance", "Whenever a token"], ["Gavel of the Righteous", "At the beginning of combat"]] as const) expect(unit(n, w).header).toBeUndefined();
  });
});

describe("another player's, a condition or a word the form cannot hold: no header", () => {
  test.each([
    ["Howling Mine", "At the beginning of each player's draw step"], ["Morbid Opportunist", "Whenever one or more other creatures die"], ["Dreamtide Whale", "Whenever a player casts their second spell"],
    ["Loyal Subordinate", "At the beginning of combat"], ["Padeem, Consul of Innovation", "At the beginning of your upkeep"], ["Discreet Retreat", "Whenever you cast your first outlaw spell"], ["Dour Port-Mage", "Whenever one or more other creatures"], ["Simic Ascendancy", "Whenever one or more +1/+1 counters"],
  ])("%s: %s", (name, words) => {
    const u = unit(name, words);
    expect(u.header).toBeUndefined();
    expect(u.read.complete).toBe(false);
  });
});

describe("the form, one word at a time", () => {
  const form = (text: string, trigger?: Unit["trigger"], stored: { verbs: string[]; subject: object }[] = []): TriggerHeader | undefined => triggerFormOf(text, "Test Card", trigger, stored as never, normalizeTriggerVerb)?.form;
  const D = ", draw a card.";
  test("the main phases of our turn: first, second, each, and one that is not named", () => {
    expect(["your first main phase", "your precombat main phase", "your second main phase", "your postcombat main phase", "each of your main phases", "each of your postcombat main phases", "your main phase", "each player's first main phase", "each main phase"].map((w) => form(`At the beginning of ${w}${D}`)?.events))
      .toEqual([["first-main"], ["first-main"], ["second-main"], ["second-main"], ["first-main", "second-main"], ["second-main"], undefined, undefined, undefined]);
  });
  test("combat on our turn, never each combat; our draw step, never each player's", () => {
    expect(["combat on your turn", "each combat", "your draw step", "each player's draw step", "each opponent's draw step"].map((w) => form(`At the beginning of ${w}${D}`)?.events)).toEqual([["begin-combat"], undefined, ["draw-step"], undefined, undefined]);
  });
  test("the count, whose turn it is counted in, and who acts", () => {
    expect(["your first spell each turn", "your second spell each turn", "your third spell each turn", "your second spell in a turn"].map((w) => form(`Whenever you cast ${w}${D}`)?.nth)).toEqual([1, 2, 3, 2]);
    for (const h of ["Whenever you cast your second spell each game", "Whenever you cast your second spell during each opponent's turn", "Whenever a player casts their second spell each turn", "Whenever an opponent casts their second spell each turn", "Whenever you cast your next spell each turn", "Whenever you draw your second artifact card each turn", "Whenever you play your second land each turn", "Whenever you cast your second spell each turn with mana value 3 or less"]) expect(form(h + D), h).toBeUndefined();
  });
  test("a batch: the noun of one, and \"all\" in no field", () => {
    expect(form(`Whenever one or more artifact creatures you control enter${D}`)).toMatchObject({ events: ["enters"], batch: true, subject: { allTypes: ["artifact", "creature"] } });
    expect(form(`Whenever one or more Elves you control enter${D}`)?.subject).toMatchObject({ subtype: "elf" });
    expect(form(`Whenever one or more tokens you control enter${D}`)?.subject).toMatchObject({ token: true });
    for (const h of ["Whenever one or more creatures die", "Whenever one or more creatures enter", "Whenever one or more creatures an opponent controls enter", "Whenever two or more creatures you control enter", "Whenever one or more creatures you control attack", "Whenever one or more creatures and/or artifacts you control enter"]) expect(form(h + D), h).toBeUndefined();
  });
  test("the stored trigger must be the same", () => {
    const T = (over: object, more: object = {}) => form(`Whenever one or more creatures you control enter${D}`, { events: ["enters"], actor: "you" }, [{ verbs: ["enters"], subject: { ...MINE, type: "creature", scope: "all", ...over }, ...more }]);
    expect(T({}, { batched: true })).toBeDefined();
    expect(T({ other: true }, { batched: true })).toBeUndefined();
    expect(T({ type: "artifact" }, { batched: true })).toBeUndefined();
    expect(T({}, { batched: true, host: true })).toBeUndefined();
    expect(form(`Whenever one or more creatures you control enter${D}`, { events: ["dies"], actor: "you" })).toBeUndefined();
    expect(form(`Whenever one or more creatures you control enter${D}`, { events: ["enters"], actor: "each-player" })).toBeUndefined();
  });
  test("counters: on the card alone, and of the kind it names", () => {
    const S = { verbs: ["counter-added"], subject: { ...MINE, type: "creature", self: true, counter: "+1/+1" } }, t = { events: ["counter-added"], actor: "you", self: true } as Unit["trigger"];
    expect(form(`Whenever you put one or more +1/+1 counters on this creature${D}`, t, [S])).toEqual({ events: ["counter-added"], self: true, counter: "+1/+1", batch: true });
    expect(form(`Whenever you put one or more charge counters on this creature${D}`, t, [S])).toBeUndefined();
    expect(form(`Whenever you put one or more +1/+1 counters on a creature you control${D}`, { events: ["counter-added"], actor: "you" }, [S])).toBeUndefined();
  });
  test("the condition: what the engine can count, and nothing else", () => {
    const at = (c: string) => form(`At the beginning of your upkeep, if ${c}${D}`)?.if;
    expect(at("you control three or more artifacts")).toEqual({ kind: "control", need: 3, nouns: ["artifact"], text: "you control three or more artifacts" });
    expect(at("you control a commander")).toEqual({ kind: "commander", text: "you control a commander" });
    expect(at("you've cast two or more instant and/or sorcery spells this turn")).toMatchObject({ kind: "cast", need: 2, subject: { type: ["instant", "sorcery"] } });
    // The closed list of `condition.ts`, which has its own test.
    expect(at("you control no creatures")).toMatchObject({ kind: "control", none: true });
    for (const c of ["you control an outlaw", "you control three or more modified creatures", "you control no tapped creatures", "an opponent controls a creature", "you control a tapped creature", "you control the artifact with the greatest mana value", "a creature died this turn", "you lost life this turn", "an opponent has no cards in hand", "it's your turn", "an opponent cast a spell this turn", "you've cast a spell from exile this turn", "you control a creature with power 4 or less"]) expect(at(c), c).toBeUndefined();
  });
  test("an \"if\" in the effect is none of the header's, and a clause of two conditions is not read", () => {
    expect(form("At the beginning of your upkeep, draw a card if you control a creature.")?.if).toBeUndefined();
    for (const list of ["a creature, an artifact, and a land", "an artifact, creature, or land", "an artifact, or another creature", "a creature, two Forests, and a land"]) expect(form(`At the beginning of your upkeep, if you control ${list}, draw a card.`), list).toBeUndefined();
  });
});

describe("a modal trigger: the header is read, and each mode must be too", () => {
  /** The unit of the card with other printed text, off the grammar alone (no stored answer matches it). */
  const printed = (name: string, change: (text: string) => string): Unit => { const f = F[name]!; return deriveAsCorpus({ doc: { oracleId: name, name, canonical: f.canonical, segmentHash: "another text" } as never, source: { ...f.source, oracleText: change(f.source.oracleText) }, isToken: false }).tags.units!.find((u) => u.clause === 1)!; };
  test("Black Market Connections: the first main phase, one or more of three modes, each with the life it costs", () => {
    const u = unit("Black Market Connections", "At the beginning of your first main phase");
    expect(u.header).toEqual({ events: ["first-main"] });
    expect([u.modes!.choose, u.modes!.upTo, u.modes!.min]).toEqual([3, true, 1]);
    expect(u.modes!.modes.map((m) => m.map((s) => [s.op, s.amount]))).toEqual([[["create", { fixed: 1 }], ["lose-life", { fixed: 1 }]], [["draw", { fixed: 1 }], ["lose-life", { fixed: 2 }]], [["create", { fixed: 1 }], ["lose-life", { fixed: 3 }]]]);
    // The reason it had stays beside it, for a reader that does not ask for the header.
    expect(u.read).toEqual({ complete: false, unread: ["cond: trigger"] });
  });
  test("Cosmogrand Zenith: a count before a \"choose one\"", () => { expect(unit("Cosmogrand Zenith", "your second spell").header).toMatchObject({ events: ["cast"], nth: 2 }); });
  test("another player's phase, a word more in the header, a choice nobody counts, or a mode with more than is read keeps it out", () => {
    const B = "Black Market Connections";
    expect(printed(B, (t) => t).header).toEqual({ events: ["first-main"] });
    for (const [from, to] of [["your first main phase", "each player's first main phase"], ["phase, choose", "phase, if you control an outlaw, choose"], ["choose one or more", "choose one that hasn't been chosen"], ["Draw a card. You lose 2 life.", "Draw a card. You lose 2 life unless you control a Swamp."], ["Draw a card.", "Each opponent draws a card."]] as const) {
      const text = F[B]!.source.oracleText;
      expect(text).toContain(from);
      const u = printed(B, (t) => t.replace(from, to));
      expect([u.kind, u.header, u.read.complete], to).toEqual(["triggered", undefined, false]);
    }
  });
});

/** The second reading of a plain header (T3, moved here from the matcher): the words the stored subject makes are the words printed. */
test("headerPrinted: \"a colorless spell\", a list with a subtype, and a word more", () => {
  const ask = (text: string, event: string, subject: object, more: object = {}): boolean => headerPrinted(`${text}, draw a card.`, { events: [event], actor: "you", ...more } as Unit["trigger"], [{ verbs: [event], subject: { ...MINE, ...subject } as SubjectFilter }]);
  expect(ask("Whenever you cast a colorless spell", "cast", { type: "spell", colors: ["C"] })).toBe(true);
  expect(ask("Whenever you cast a colorless spell", "cast", { type: "spell" })).toBe(false);
  expect(ask("Whenever another nontoken Vehicle you control enters", "enters", { subtype: "vehicle", other: true, token: false })).toBe(true);
  expect(ask("Whenever another nontoken Vehicle you control enters", "enters", { subtype: "vehicle", other: true })).toBe(false);
  expect(ask("Whenever you cast a colorless spell", "cast", { type: "spell", colors: ["C"] }, { oncePerTurn: true })).toBe(false);
});

describe("headerPrinted, a word or a field at a time: Canoptek Spyder", () => {
  const SPYDER = "Whenever another nontoken artifact creature or Vehicle you control enters, draw a card.";
  const S = { ...MINE, token: false, other: true, anyOf: [{ allTypes: ["artifact", "creature"], type: ["artifact", "creature"] }, { subtype: "vehicle" }] };
  const T = { events: ["enters"], actor: "you" };
  const ask = (text: string, subject: object = {}, trigger: object = {}): boolean => headerPrinted(text, { ...T, ...trigger } as Unit["trigger"], [{ verbs: ["enters"], subject: { ...S, ...subject } as unknown as SubjectFilter }]);
  test("as printed", () => { expect(ask(SPYDER)).toBe(true); });
  test.each([
    ["a word more", SPYDER.replace("Vehicle", "untapped Vehicle")], ["a word less", SPYDER.replace("nontoken ", "")], ["another's", SPYDER.replace("you control", "an opponent controls")], ["any, not another", SPYDER.replace("another", "a")],
    ["one or more", SPYDER.replace("another nontoken", "one or more other nontoken")], ["from a zone", SPYDER.replace("enters,", "enters from exile,")], ["and, not or", SPYDER.replace(" or ", " and ")], ["another event", SPYDER.replace("enters,", "dies,")], ["a second trigger", SPYDER.replace("draw a card.", "draw a card, and whenever you do, sacrifice it.")],
  ])("%s keeps it unread", (_why, text) => { expect(ask(text)).toBe(false); });
  test("a field the words do not say keeps it unread", () => {
    for (const more of [{ keyword: ["haste"] }, { stats: [{ metric: "power", op: "gte", value: 3 }] }, { type: "creature" }, { legendary: true }, { control: "any" }, { other: undefined }]) expect(ask(SPYDER, more), JSON.stringify(more)).toBe(false);
    for (const field of [{ self: true }, { union: true }, { actor: "each-player" }]) expect(ask(SPYDER, {}, field), JSON.stringify(field)).toBe(false);
  });
});
