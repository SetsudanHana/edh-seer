import { describe, expect, test } from "vitest";
import { deriveAsCorpus } from "../derive-worker.js";
import type { ClauseRecord } from "../canonicalize.js";
import type { SubjectFilter, Unit } from "../schema.js";
import { HEADER_READ } from "./census-shared.js";
import { normalizeTriggerVerb } from "./derive.js";
import { headerReadWhole } from "./trigger-header.js";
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
