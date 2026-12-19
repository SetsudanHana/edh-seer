/** THE OWNER'S RULINGS OF 2026-12-18 ON THE CLAUSE PATH (E5b-F3, #1993). Real rows from Mongo at DERIVE 626 (`__fixtures__/clause-rulings-cards.json`), oracle text as stored.
 *  R1: a sibling unit that is only a continuous modification (a grant of an ability, a +N/+N, a "can't") has no goldfish effect, so it does not refuse the card; a granted MANA ability still does.
 *  R2: a spell that needs an opponent's target (a counterspell, a destroy) stays refused (CR 601.2c, 115.1): the owner said no.
 */
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import type { DeckCard } from "../../types.js";
import { planCard } from "./clause-plan.js";

const fx = JSON.parse(readFileSync(new URL("./__fixtures__/clause-rulings-cards.json", import.meta.url), "utf8")) as Record<string, { card: Record<string, unknown>; tags: Record<string, any> }>;
const real = (n: string): DeckCard => structuredClone(fx[n]) as unknown as DeckCard;
const opsOf = (n: string): string[][] => planCard(real(n), false).run.map((d) => d.steps.map((s) => s.op));

describe("R1: an inert continuous sibling does not refuse the card", () => {
  test.each([
    ["Expedite", [["draw"]]], ["Poison the Blade", [["draw"]]], ["Energybending", [["draw"]]], ["Crash Through", [["draw"]]], ["Warlord's Fury", [["draw"]]],
    ["Ancestral Anger", [["draw"]]], ["Renegade Tactics", [["draw"]]], ["Overmaster", [["draw"]]], ["Slip Through Space", [["draw"]]],
    ["Ground Seal", [["draw"]]], ["Shielding Plax", [["draw"]]], ["Unquestioned Authority", [["draw"]]], ["Angelic Gift", [["draw"]]], ["Nerd Rage", [["draw"]]],
    ["Beanstalk Giant // Fertile Footsteps", [["search", "put", "shuffle"]]], ["Ulvenwald Hydra", [["search", "put", "shuffle"]]],
  ])("%s runs its other unit", (n, ops) => {
    const p = planCard(real(n as string), false);
    expect(p.refusal, n as string).toBeUndefined();
    expect(opsOf(n as string)).toEqual(ops);
  });
  test("the inert sibling is skipped, not run, and keeps its reason for the report", () => {
    const p = planCard(real("Expedite"), false);
    expect([...p.ran]).toEqual([2]);
    expect(p.reasons.get(1)).toBe("op: grant-ability");
  });
  test.each([
    ["Abundant Growth", "a granted mana ability (the unit that grants it holds the mana in its text)"],
    ["Karametra's Favor", "a granted mana ability"],
    ["Rile", "a sibling that deals damage is no continuous modification"],
    ["Annihilate", "a sibling that destroys"],
    ["Kenrith's Transformation", "a sibling that animates"],
    ["Syr Elenora, the Discerning", "a sibling that changes costs"],
    ["Dress Down", "a second sibling the engine cannot run (the end-step sacrifice)"],
  ])("%s still refuses: %s", (n) => {
    const p = planCard(real(n as string), false);
    expect(p.run, n as string).toEqual([]);
    expect(p.refusal, n as string).toBeDefined();
  });
  test("Sword of the Animist keeps a second refusal: its attack trigger is unread", () => {
    const p = planCard(real("Sword of the Animist"), false);
    expect(p.run).toEqual([]);
    expect(p.reasons.get(2)).toBe("cond: trigger");
  });
});

describe("R2: a spell that needs an opponent's target stays refused (owner 2026-12-18: no)", () => {
  test.each(["Slice in Twain", "Dismiss", "Exclude", "Deathsprout"])("%s runs nothing", (n) => {
    const p = planCard(real(n), false);
    expect(p.run, n).toEqual([]);
    expect(p.ran.size, n).toBe(0);
  });
  test("the refusals are the targeted effect's, not a modelling gap R1 reads as inert", () => {
    expect(planCard(real("Slice in Twain"), false).refusal).toBe("action: destroy");
    expect(planCard(real("Dismiss"), false).refusal).toBe("op: counter-spell");
    expect(planCard(real("Exclude"), false).refusal).toBe("op: counter-spell");
    expect(planCard(real("Deathsprout"), false).reasons.get(1)).toBe("action: destroy");
  });
});
