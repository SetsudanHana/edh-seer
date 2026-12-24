/** THE LAND-FETCH MARK (#1993): a card is cast in the ramp step, ahead of the other spells, only when something of it that runs puts a land onto the battlefield. Real rows from Mongo at DERIVE 639 (`__fixtures__/land-fetch-cards.json`), no model call.
 *  Read off the games: in a turn that casts the card and a plain card of the same mana value, a marked card is always the first of the two; without the mark the plain step casts them in either order. */
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import type { DeckCard } from "../../types.js";
import { legacyCallOf, pairArmOptions } from "../entry.js";
import { planCard } from "./clause-plan.js";
import { EV_CAST } from "./events.js";
import { NOTHING_DIES } from "./half-card.js";
import { simulateLegacy } from "./legacy.js";

const fx = JSON.parse(readFileSync(new URL("./__fixtures__/land-fetch-cards.json", import.meta.url), "utf8")) as Record<string, DeckCard>;
const card = (name: string, typeLine: string, manaValue: number, colour?: string): DeckCard => ({ card: { name, typeLine, oracleText: colour === undefined ? "" : `({T}: Add {${colour}}.)`, keywords: [], colors: [], colorIdentity: colour === undefined ? [] : [colour], ...(colour === undefined ? {} : { producedMana: [colour] }), manaValue, manaCost: manaValue === 0 ? "" : `{${manaValue}}`, ...(colour === undefined ? { power: "1", toughness: "1" } : {}), layout: "normal" }, tags: null }) as unknown as DeckCard;
const lands = Array.from({ length: 24 }, (_, i) => [card("Forest", "Basic Land — Forest", 0, "G"), card("Swamp", "Basic Land — Swamp", 0, "B")][i % 2]!);
/** Of the turns that cast both the card and a plain card of its mana value, the share in which the card came first. A creature may be given up for a cost; an enchantment never is. */
const firstShare = (name: string, copies = 8, typeLine = "Creature — Bear"): number => {
  const real = fx[name]!, turns = new Map<string, string[]>();
  const c = legacyCallOf([], [...Array.from({ length: copies }, () => real), ...Array.from({ length: 12 }, () => card("Rival", typeLine, real.card.manaValue)), ...lands], pairArmOptions({ trials: copies === 1 ? 1000 : 300, turns: 9, answers: new Set<string>(), protection: new Set<string>() }, 0));
  simulateLegacy(c.library, { ...c.options, clauseTrace: (e) => { if (e.kind !== "emit" || e.event !== EV_CAST) return; const k = `${e.trial} ${e.turn}`; turns.set(k, [...(turns.get(k) ?? []), e.card]); } });
  const both = [...turns.values()].filter((o) => o.includes(name) && o.includes("Rival"));
  expect(both.length, name).toBeGreaterThan(30);
  return both.filter((o) => o[0] === name).length / both.length;
};

describe("the land-fetch mark", () => {
  // "When this artifact enters and when you sacrifice it" is a trigger no event list holds, and the ability beside it gains life.
  test("Heaped Harvest, whose search does not run, has none", () => { expect(firstShare("Heaped Harvest")).toBeLessThan(0.8); });
  test("Bloomvine Regent, whose own trigger gains life, has none", () => {
    expect(planCard(fx["Bloomvine Regent // Claim Territory"]!, false, undefined, NOTHING_DIES).run.map((d) => d.clause)).toEqual([2]);
    expect(firstShare("Bloomvine Regent // Claim Territory")).toBeLessThan(0.8);
  });
  test("Wight of the Reliquary has it with a creature to give up, and not without one", () => {
    expect(firstShare("Wight of the Reliquary")).toBe(1);
    expect(firstShare("Wight of the Reliquary", 1, "Enchantment")).toBeLessThan(0.8);
  });
  test.each(["Rampant Growth", "Wood Elves"])("a spell and a trigger that find one keep it: %s", (n) => { expect(firstShare(n)).toBe(1); });
});
