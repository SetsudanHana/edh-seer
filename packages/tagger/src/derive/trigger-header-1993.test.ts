import { describe, expect, test } from "vitest";
import { deriveAsCorpus } from "../derive-worker.js";
import type { ClauseRecord } from "../canonicalize.js";
import type { SubjectFilter, Unit } from "../schema.js";
import { HEADER_READ } from "./census-shared.js";
import { normalizeTriggerVerb } from "./derive.js";
import { eventOf, headerReadWhole } from "./trigger-header.js";
import { residueOf, type ResidueFacts } from "./residue.js";
import fixtures from "./trigger-header-1993.fixtures.json" with { type: "json" };

/** A TRIGGER HEADER READ WHOLE (#1993, "more triggers" T1). The cards are the corpus's own: printed text and stored clause record, dumped from Mongo 2026-12-24 at DERIVE 639. */
type Fx = { source: Record<string, unknown> & { oracleText: string }; canonical: ClauseRecord[]; segmentHash?: string };
const F = fixtures as unknown as Record<string, Fx>;
const derive = (name: string) => { const f = F[name]!; return deriveAsCorpus({ doc: { oracleId: name, name, canonical: f.canonical, segmentHash: f.segmentHash } as never, source: f.source, isToken: false }).tags; };
const unitsWith = (name: string, words: string): Unit[] => { const lines = F[name]!.source.oracleText.split("\n"); expect(lines.some((l) => l.includes(words)), `${name} prints "${words}"`).toBe(true); return derive(name).units!.filter((u) => u.kind === "triggered"); };

describe("a header whose every word the unit holds says so, in the place of `cond: trigger`", () => {
  test.each([
    ["Beast Whisperer", "Whenever you cast a creature spell", "cast", { type: "creature" }],
    ["Elemental Bond", "Whenever a creature you control with power 3 or greater enters", "enters", { type: "creature", stats: [{ metric: "power", op: "gte", value: 3 }] }],
    ["Garruk's Packleader", "Whenever another creature you control with power 3 or greater enters", "enters", { type: "creature", other: true, stats: [{ metric: "power", op: "gte", value: 3 }] }],
    ["Soul of the Harvest", "Whenever another nontoken creature you control enters", "enters", { type: "creature", other: true, token: false }],
    ["Mesa Enchantress", "Whenever you cast an enchantment spell", "cast", { type: "enchantment" }],
    ["Enchantress's Presence", "Whenever you cast an enchantment spell", "cast", { type: "enchantment" }],
    ["Tatyova, Benthic Druid", "Whenever a land you control enters", "enters", { type: "land" }],
    ["Kurgadon", "Whenever you cast a creature spell with mana value 6 or greater", "cast", { type: "creature", stats: [{ metric: "mana-value", op: "gte", value: 6 }] }],
  ])("%s: %s", (name, header, event, subject) => {
    const u = unitsWith(name, header)[0]!;
    expect(u.trigger).toEqual({ events: [event], actor: "you" });
    // It is a reason still: the unit is not complete for a reader that does not ask for it.
    expect(u.read.complete).toBe(false);
    expect(u.read.unread).toContain(HEADER_READ);
    expect(u.read.unread).not.toContain("cond: trigger");
    const stored = derive(name).abilities.filter((a) => a.clause === u.clause && a.kind === "triggered").map((a) => a.trigger!.subject);
    for (const s of stored) expect(s).toEqual({ token: null, control: "you", ...subject });
  });
  test("an opponent's event is read as the opponent's, never as ours", () => {
    const u = unitsWith("Nezahal, Primal Tide", "Whenever an opponent casts a noncreature spell").find((x) => x.trigger?.events.includes("cast"))!;
    expect(u.trigger!.actor).toBe("each-opponent");
    expect(u.read.unread).toContain(HEADER_READ);
  });
});

describe("any other header stays unread, with the reason it had", () => {
  test.each([
    ["Kindred Discovery", "of the chosen type"], ["Vanquisher's Banner", "of the chosen type"], ["Sunstar Lightsmith", "your second spell each turn"],
    ["The Lost and the Damned", "from anywhere other than your hand"], ["Venat, Heart of Hydaelyn // Hydaelyn, the Mothercrystal", "This ability triggers only once each turn"],
    ["Welcoming Vampire", "Whenever one or more other creatures you control with power 2 or less enter"], ["Bequeathal", "When enchanted creature dies"], ["Sharp-Eyed Rookie", "Whenever a creature you control enters, if its power"],
  ])("%s: %s", (name, words) => {
    const us = unitsWith(name, words);
    expect(us.length).toBeGreaterThan(0);
    for (const u of us) expect(u.read.unread).not.toContain(HEADER_READ);
    expect(us.some((u) => !u.read.complete)).toBe(true);
  });
  test("Danny Pink's draw is an ability it gives others: no unit of the card draws by a header of its own", () => {
    for (const u of derive("Danny Pink").units!) expect(u.read.unread).not.toContain(HEADER_READ);
    expect(derive("Danny Pink").units!.some((u) => u.read.complete && u.steps.some((s) => s.op === "draw"))).toBe(false);
  });
  test("Waste Not: two classes at once (\"noncreature, nonland\") are not read, its other two headers are", () => {
    const us = unitsWith("Waste Not", "Whenever an opponent discards a noncreature, nonland card");
    expect(us.map((u) => u.read.unread.includes(HEADER_READ))).toEqual([true, true, false]);
  });
  test("a \"you may pay\" and a mana line keep their own answer: only the header is read", () => {
    expect(unitsWith("Mentor of the Meek", "you may pay {1}")[0]!.read.unread.length).toBeGreaterThan(1);
  });
});

/** The two readers, one word at a time: `subject` is what the unit would store. */
describe("each word is held by a field and each field by a word", () => {
  const read = (header: string, event: string, subject: object, actor = "you", more: object = {}): boolean =>
    headerReadWhole(`${header}, draw a card.`, "Test Card", { events: [event], actor, ...more } as Unit["trigger"], [{ verbs: [event], subject: { token: null, control: actor === "you" ? "you" : actor === "each-opponent" ? "opp" : "any", ...subject } as SubjectFilter }], normalizeTriggerVerb);
  const C = { type: "creature" };
  test("a word the subject lacks, a field no word says", () => {
    expect(read("Whenever a creature you control enters", "enters", C)).toBe(true);
    expect(read("Whenever another creature you control enters", "enters", C)).toBe(false);
    expect(read("Whenever a creature you control enters", "enters", { ...C, other: true })).toBe(false);
    expect(read("Whenever a nontoken creature you control enters", "enters", C)).toBe(false);
    expect(read("Whenever a creature you control enters", "enters", { ...C, token: false })).toBe(false);
    expect(read("Whenever a creature you control with power 4 or greater enters", "enters", { ...C, stats: [{ metric: "power", op: "gte", value: 3 }] })).toBe(false);
    expect(read("Whenever a creature you control with power 4 or greater enters", "enters", { ...C, stats: [{ metric: "toughness", op: "gte", value: 4 }] })).toBe(false);
    expect(read("Whenever a creature you control with power 4 or greater enters", "enters", C)).toBe(false);
  });
  test("whose it is", () => {
    expect(read("Whenever an opponent casts a creature spell", "cast", C, "each-opponent")).toBe(true);
    expect(read("Whenever an opponent casts a creature spell", "cast", C)).toBe(false);
    expect(read("Whenever a player casts a creature spell", "cast", C)).toBe(false);
    expect(read("Whenever a creature enters", "enters", C)).toBe(false);
    expect(read("Whenever a creature an opponent controls enters", "enters", C)).toBe(false);
    expect(read("At the beginning of each opponent's upkeep", "upkeep", {}, "each-opponent")).toBe(true);
    expect(read("At the beginning of each opponent's upkeep", "upkeep", {})).toBe(false);
  });
  test("two events, another event, a limit, the card itself", () => {
    expect(read("Whenever a creature you control enters", "dies", C)).toBe(false);
    expect(read("Whenever a creature you control enters or attacks", "enters", C)).toBe(false);
    expect(read("Whenever a creature you control enters", "enters", C, "you", { oncePerTurn: true })).toBe(false);
    expect(read("Whenever a creature you control enters", "enters", C, "you", { self: true })).toBe(false);
    expect(read("Whenever Test Card or another creature you control enters", "enters", C)).toBe(false);
    expect(read("Whenever enchanted creature dies", "dies", C, "each-player")).toBe(false);
    expect(read("Whenever one or more creatures you control enter", "enters", C)).toBe(false);
  });
  test("a list is one kind of thing, and two words side by side are not a list", () => {
    expect(read("Whenever you cast an instant or sorcery spell", "cast", { type: ["instant", "sorcery"] })).toBe(true);
    expect(read("Whenever you cast an instant or sorcery spell", "cast", { type: "instant" })).toBe(false);
    expect(read("Whenever a Spider Hero you control enters", "enters", { subtype: ["spider", "hero"] })).toBe(false);
    expect(read("Whenever a Spider or Hero you control enters", "enters", { subtype: ["spider", "hero"] })).toBe(true);
    expect(read("Whenever an artifact creature you control enters", "enters", { type: ["artifact", "creature"] })).toBe(false);
  });
});

/** Both readers can refuse most headers, so a guard of one is hidden by the other: each is asked alone. */
describe("the word reader alone", () => {
  const words = (header: string, subject: object) => eventOf(header, { token: null, control: "you", ...subject } as SubjectFilter);
  const enters = (what: string, subject: object): boolean => words(`Whenever ${what} enters`, subject) !== undefined;
  const cast = (what: string, subject: object): boolean => words(`Whenever you cast ${what}`, subject) !== undefined;
  const power = (op: string) => ({ type: "creature", stats: [{ metric: "power", op, value: 3 }] });
  test("a number's direction", () => {
    expect([enters("a creature you control with power 3 or greater", power("gte")), enters("a creature you control with power 3 or greater", power("lte"))]).toEqual([true, false]);
    expect([enters("a creature you control with power 3 or less", power("lte")), enters("a creature you control with power 3 or less", power("gte"))]).toEqual([true, false]);
    expect(enters("a creature you control with power 3 or greater", { type: "creature", stats: [{ ...power("gte").stats[0], base: true }] })).toBe(false);
  });
  test("what the number counts, and the number", () => {
    const of = (metric: string, value: number) => ({ type: "creature", stats: [{ metric, op: "gte", value }] });
    expect([of("power", 3), of("toughness", 3), of("mana-value", 3), of("power", 4)].map((s) => enters("a creature you control with power 3 or greater", s))).toEqual([true, false, false, false]);
  });
  test("a colour, and a colour it is not", () => {
    expect([cast("a red spell", { type: "spell", colors: ["R"] }), cast("a red spell", { type: "spell", colors: ["G"] }), cast("a red spell", { type: "spell" }), cast("a spell", { type: "spell", colors: ["R"] })]).toEqual([true, false, false, false]);
    expect([cast("a red or green spell", { type: "spell", colors: ["R", "G"] }), cast("a red green spell", { type: "spell", colors: ["R", "G"] })]).toEqual([true, false]);
    expect([cast("a nonblack spell", { type: "spell", notColors: ["B"] }), cast("a nonblack spell", { type: "spell", colors: ["B"] })]).toEqual([true, false]);
  });
  test("\"noncreature\" names every other type a spell can have, and never a creature", () => {
    const rest = ["artifact", "battle", "enchantment", "instant", "planeswalker", "sorcery"];
    expect(cast("a noncreature spell", { type: rest, notType: ["creature"] })).toBe(true);
    expect(cast("a noncreature spell", { type: rest.slice(1), notType: ["creature"] })).toBe(false);
    expect(cast("a noncreature spell", { type: [...rest, "creature"], notType: ["creature"] })).toBe(false);
    expect(cast("a noncreature spell", { type: rest })).toBe(false);
    expect(cast("a noncreature spell", { type: rest, notType: ["land"] })).toBe(false);
  });
  test("whose: the player who acts and the words after the object", () => {
    expect(words("Whenever you cast a creature spell", { type: "creature" })).toEqual({ event: "cast", whose: "you" });
    expect(words("Whenever an opponent casts a creature spell", { type: "creature" })).toBeUndefined();
    expect(words("Whenever an opponent casts a creature spell", { type: "creature", control: "opp" })).toEqual({ event: "cast", whose: "opp" });
    expect(words("Whenever a player casts a creature spell", { type: "creature" })).toBeUndefined();
    expect(enters("a creature an opponent controls", { type: "creature" })).toBe(false);
    expect(enters("a creature", { type: "creature" })).toBe(false);
    expect(words("Whenever a creature an opponent controls enters under your control", { type: "creature" })).toBeUndefined();
    expect(words("Whenever you sacrifice a creature an opponent controls", { type: "creature", control: "opp" })).toBeUndefined();
  });
});

describe("what the unit stores beside the words", () => {
  const S = { token: null, control: "you", type: "creature" } as unknown as SubjectFilter;
  type Stored = Parameters<typeof headerReadWhole>[3];
  const ask = (text: string, stored: unknown[], actor = "you", events = ["enters"]): boolean => headerReadWhole(text, "Test Card", { events, actor } as Unit["trigger"], stored as Stored, normalizeTriggerVerb);
  const H = "Whenever a creature you control enters, draw a card.", T = { verbs: ["enters"], subject: S };
  test("THE GRAMMAR ALONE refuses an intervening \"if\": the words of the header are all held", () => {
    const step = { verbs: ["end-step"], subject: { control: "any", token: null } };
    expect(ask("At the beginning of each end step, draw a card.", [step], "each-player", ["end-step"])).toBe(true);
    expect(ask("At the beginning of each end step, if you gained 3 or more life this turn, draw a card.", [step], "each-player", ["end-step"])).toBe(false);
  });
  test("the grammar's own subject and event: the words hold a reading that it does not give", () => {
    const nonland = { ...S, type: "permanent", notType: ["land"] } as unknown as SubjectFilter, token = { control: "you", token: true, subtype: "elf" } as unknown as SubjectFilter;
    expect([eventOf("Whenever a nonland permanent you control enters", nonland), eventOf("Whenever a token Elf you control enters", token)]).toEqual([{ event: "enters", whose: "you" }, { event: "enters", whose: "you" }]);
    // The grammar names each type of the first, and does not read the second at all.
    expect(ask("Whenever a nonland permanent you control enters, draw a card.", [{ ...T, subject: nonland }])).toBe(false);
    expect(ask("Whenever a token Elf you control enters, draw a card.", [{ ...T, subject: token }])).toBe(false);
    expect(headerReadWhole(H, "Test Card", { events: ["enters"], actor: "you" }, [T] as unknown as Stored, () => "dies")).toBe(false);
  });
  test("one event, the same in the unit and in its ability", () => {
    expect(ask(H, [T], "you", ["enters", "dies"])).toBe(false);
    expect(ask(H, [{ ...T, verbs: ["dies"] }])).toBe(false);
  });
  test("a trigger field more, a verb more, an absent field", () => {
    expect(ask(H, [T])).toBe(true);
    expect(ask(H, [{ ...T, batched: undefined }])).toBe(true);
    for (const more of [{ batched: true }, { host: true }, { cause: "opp" }]) expect(ask(H, [{ ...T, ...more }]), JSON.stringify(more)).toBe(false);
    expect(ask(H, [{ ...T, verbs: ["enters", "dies"] }])).toBe(false);
    expect(ask(H, [])).toBe(false);
  });
  test("two abilities of one unit agree on the subject, whatever the order of its fields", () => {
    expect(ask(H, [T, { ...T, subject: { type: "creature", control: "you" } }])).toBe(true);
    expect(ask(H, [T, { ...T, subject: { ...S, other: true } }])).toBe(false);
  });
  test("the unit's actor is the one the words name", () => {
    expect(ask(H, [T], "each-opponent")).toBe(false);
    expect(ask(H, [T], "each-player")).toBe(false);
  });
});

describe("the residue says a header is read for the one header it was asked about", () => {
  const part = (text: string): ResidueFacts["parts"][number] => ({ text, abilityType: "triggered", records: [] }) as unknown as ResidueFacts["parts"][number];
  const A = "Whenever you cast a creature spell, draw a card.", B = "Whenever a land you control enters, draw a card.", PLAIN = "Whenever you draw a card, draw a card.";
  const conds = (texts: string[], more: Partial<ResidueFacts> = {}): string[] =>
    residueOf({ kinds: [], parts: texts.map(part), steps: [], cardNames: ["Test Card"], abilities: [], flags: [], keywords: [], structured: true, isCardLevel: false, selfPlaced: false, fromGrammar: true, derive: { unclaimed: false, refused: false, unknownTriggers: false }, triggerEvents: 1, headerRead: true, ...more }).filter((r) => r.startsWith("cond: trigger"));
  test("one header, asked and read", () => {
    expect(conds([A])).toEqual([HEADER_READ]);
    expect(conds([A], { headerRead: false })).toEqual(["cond: trigger"]);
    expect(conds([PLAIN])).toEqual([]);
  });
  test("two headers, or one that is not the unit's own line", () => {
    expect(conds([A, B])).toEqual(["cond: trigger"]);
    expect(conds([PLAIN, A])).toEqual(["cond: trigger"]);
  });
  test("an actor the card form cannot map", () => {
    expect(conds([A], { actorUnmapped: true })).toEqual(["cond: trigger"]);
  });
});
