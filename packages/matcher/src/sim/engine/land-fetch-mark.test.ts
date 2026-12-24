/** THE LAND-FETCH MARK (#1993): a card is cast in the ramp step, ahead of the other spells, only when something of it that runs puts a land onto the battlefield. Real rows from Mongo at DERIVE 639 (`__fixtures__/land-fetch-cards.json`), no model call. */
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import type { DeckCard } from "../../types.js";
import { legacyCallOf, pairArmOptions } from "../entry.js";
import { EV_CAST } from "./events.js";
import { simulateLegacy, type CardReading, type LegacyOptions } from "./legacy.js";

const fx = JSON.parse(readFileSync(new URL("./__fixtures__/land-fetch-cards.json", import.meta.url), "utf8")) as Record<string, DeckCard>;
const card = (name: string, typeLine: string, manaValue: number, colour?: string): DeckCard => ({ card: { name, typeLine, oracleText: colour === undefined ? "" : `({T}: Add {${colour}}.)`, keywords: [], colors: [], colorIdentity: colour === undefined ? [] : [colour], ...(colour === undefined ? {} : { producedMana: [colour] }), manaValue, manaCost: manaValue === 0 ? "" : `{${manaValue}}`, ...(colour === undefined ? { power: "1", toughness: "1" } : {}), layout: "normal" }, tags: null }) as unknown as DeckCard;
const lands = Array.from({ length: 24 }, (_, i) => [card("Forest", "Basic Land — Forest", 0, "G"), card("Swamp", "Basic Land — Swamp", 0, "B")][i % 2]!);
const bears = (mv: number): DeckCard[] => Array.from({ length: 12 }, () => card(`Bear ${mv}`, "Creature — Bear", mv));
const STATES = { off: {}, "half cards": { halfCards: true }, both: { halfCards: true, extraCosts: true } } as const;
const run = (name: string, o: object, others: DeckCard[], trials = 0, extra: Partial<LegacyOptions> = {}, copies = 6): CardReading => {
  let read: CardReading | undefined;
  const c = legacyCallOf([], [...Array.from({ length: copies }, () => fx[name]!), ...others, ...lands], pairArmOptions({ trials, turns: 6, answers: new Set<string>(), protection: new Set<string>(), ...o }, 0));
  simulateLegacy(c.library, { ...c.options, ...extra, readTrace: (r) => { read = r.find((x) => x.name === name); } });
  return read!;
};
const marked = (name: string, o: object, others: DeckCard[], copies?: number): boolean => run(name, o, others, 0, {}, copies).marks.includes("land-fetch");

describe("the land-fetch mark", () => {
  // "When this artifact enters and when you sacrifice it" is a trigger no event list holds, and the ability beside it gains life.
  for (const [state, o] of Object.entries(STATES)) test(`Heaped Harvest, whose search does not run, has none: ${state}`, () => { expect(marked("Heaped Harvest", o, bears(3))).toBe(false); });
  for (const [state, o] of Object.entries(STATES)) test(`Bloomvine Regent, whose own trigger gains life, has none: ${state}`, () => {
    expect(run("Bloomvine Regent // Claim Territory", o, bears(3)).run).toEqual([2]);
    expect(marked("Bloomvine Regent // Claim Territory", o, bears(3))).toBe(false);
  });
  test("Wight of the Reliquary has it with a creature to give up, and not without one", () => {
    expect(marked("Wight of the Reliquary", STATES.both, bears(1))).toBe(true);
    expect(marked("Wight of the Reliquary", STATES.both, Array.from({ length: 12 }, () => card("Relic", "Enchantment", 3)), 1)).toBe(false);
    expect(marked("Wight of the Reliquary", STATES.off, bears(1))).toBe(false);
  });
  for (const [state, o] of Object.entries(STATES)) test(`a spell and a trigger that find one keep it: ${state}`, () => { expect([marked("Rampant Growth", o, bears(3)), marked("Wood Elves", o, bears(3))]).toEqual([true, true]); });
  test("without it Heaped Harvest is not cast ahead of a dearer spell the same mana pays for", () => {
    // Three mana on turn 3: the harvest or a bear of the same cost, by the plain step's choice, not the harvest every time.
    const first = new Map<number, string>();
    run("Heaped Harvest", STATES["half cards"], bears(3), 200, { clauseTrace: (e) => { if (e.kind === "emit" && e.event === EV_CAST && !first.has(e.trial)) first.set(e.trial, e.card); } });
    const both = [...first.values()];
    expect(both.length).toBeGreaterThan(150);
    expect(both.filter((n) => n === "Bear 3").length / both.length).toBeGreaterThan(0.5);
  });
});
