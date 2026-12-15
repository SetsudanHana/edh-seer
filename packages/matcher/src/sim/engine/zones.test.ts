import { describe, expect, test } from "vitest";
import zoneCards from "../../fixtures/zones-cards.json" with { type: "json" };
import type { DeckCard } from "../../types.js";
import { compileDefs, type CardDef } from "./compile.js";

/** THE BATTLEFIELD'S PERMANENT AND THE COMMAND ZONE ARE THE DEF'S (E4e): what a card is once it is on the battlefield (CR 110.1, 400.1) and whether it starts in the command zone (CR 408.1, 903.6) are read off its compiled def, on real cards. The fixture is STORED rows (Mongo `cards` and `cardTagsDerived`, 2026-12-15), the printed text as stored:
 *  Llanowar Elves (Creature — Elf Druid, power 1), Sol Ring (Artifact), Forest (Basic Land — Forest), Command Tower (Land), Lightning Bolt (Instant), Atraxa, Praetors' Voice (Legendary Creature, power 4), Delver of Secrets // Insectile Aberration (a double-faced card: power on its first face). */
const fixture = zoneCards as unknown as DeckCard[];
interface Slot { name: string }
const find = (n: string): DeckCard => structuredClone(fixture.find((d) => d.card.name === n)!);
const LIBRARY = ["Llanowar Elves", "Sol Ring", "Forest", "Command Tower", "Lightning Bolt", "Delver of Secrets // Insectile Aberration"];
function compile(commanders: string[] = []): { at: (n: string) => CardDef<Slot>; cmd: (n: string) => CardDef<Slot> } {
  const deck = LIBRARY.map(find);
  const slots: Slot[] = deck.map((d) => ({ name: d.card.name }));
  const cards = commanders.map(find);
  const cs: Slot[] = cards.map((d) => ({ name: d.card.name }));
  const defs = compileDefs(deck, slots, false, { gateDeck: deck, cheapest: 0, vanillaUnread: false, landColours: undefined }, { cards, slots: cs }, { stripDraws: false, isAccelerant: () => false });
  return { at: (n) => defs.of.get(slots.find((s) => s.name === n)!)!, cmd: (n) => defs.of.get(cs.find((s) => s.name === n)!)! };
}

describe("a def carries the permanent its card is once it enters (CR 110.1, 400.1)", () => {
  test("the fixture is the cards named, each with its stored tags", () => {
    expect(fixture.map((d) => d.card.name)).toEqual(["Llanowar Elves", "Sol Ring", "Forest", "Command Tower", "Lightning Bolt", "Atraxa, Praetors' Voice", "Delver of Secrets // Insectile Aberration"]);
    expect(fixture.every((d) => d.tags !== null)).toBe(true);
  });
  test("a creature: its types, subtypes, mana value and printed power", () => {
    const p = compile().at("Llanowar Elves").perm!;
    expect([...p.types]).toEqual(["creature"]);
    expect([...p.subtypes].sort()).toEqual(["druid", "elf"]);
    expect(p).toMatchObject({ name: "Llanowar Elves", land: false, manaValue: 1, basic: false, power: 1 });
  });
  test("an artifact is a permanent with no power", () => {
    expect(compile().at("Sol Ring").perm).toMatchObject({ name: "Sol Ring", land: false, manaValue: 1, basic: false, power: null });
    expect(compile().at("Sol Ring").perm!.types.has("artifact")).toBe(true);
  });
  test("a land: basic or not", () => {
    const c = compile();
    expect(c.at("Forest").perm).toMatchObject({ land: true, basic: true, power: null });
    expect(c.at("Forest").perm!.types.has("land")).toBe(true);
    expect(c.at("Forest").perm!.subtypes.has("forest")).toBe(true);
    expect(c.at("Command Tower").perm).toMatchObject({ land: true, basic: false, power: null });
  });
  test("an instant is no permanent", () => {
    expect(compile().at("Lightning Bolt").perm).toBeNull();
  });
  test("a double-faced card reads its first face's power", () => {
    expect(compile().at("Delver of Secrets // Insectile Aberration").perm).toMatchObject({ land: false, power: 1 });
  });
  test("each card's permanent is its own object, made once", () => {
    const c = compile();
    expect(c.at("Llanowar Elves").perm).toBe(c.at("Llanowar Elves").perm);
    expect(c.at("Llanowar Elves").perm).not.toBe(c.at("Sol Ring").perm);
  });
});

describe("a commander starts in the command zone (CR 408.1, 903.6)", () => {
  test("a commander's def says so and compiles its permanent; no card of the library does", () => {
    const c = compile(["Atraxa, Praetors' Voice"]);
    const a = c.cmd("Atraxa, Praetors' Voice");
    expect(a.startsInCommand).toBe(true);
    expect(a.perm).toMatchObject({ name: "Atraxa, Praetors' Voice", land: false, manaValue: 4, power: 4 });
    expect(a.perm!.types.has("creature")).toBe(true);
    for (const n of LIBRARY) expect(c.at(n).startsInCommand, n).toBe(false);
  });
});
