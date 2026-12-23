import { describe, expect, test } from "vitest";
import { deriveAsCorpus } from "../derive-worker.js";
import type { ClauseRecord } from "../canonicalize.js";
import type { Unit } from "../schema.js";
import { additionalCostOf, costWordsLeftOver, paymentOf } from "./payment.js";
import { reindexUnits } from "./units.js";
import fixtures from "./extra-cost.fixtures.json" with { type: "json" };

/** COSTS READ EXACTLY (#1993, the extra-costs unit). The cards are the corpus's own: printed text and stored clause record, dumped from Mongo 2026-12-23 at DERIVE 637. */
type Fx = { source: Record<string, unknown> & { oracleText: string }; canonical: ClauseRecord[]; segmentHash?: string };
const F = fixtures as unknown as Record<string, Fx>;
const derive = (name: string) => { const f = F[name]!; return deriveAsCorpus({ doc: { oracleId: name, name, canonical: f.canonical, segmentHash: f.segmentHash } as never, source: f.source, isToken: false }).tags; };
const unit = (name: string, clause: number): Unit => derive(name).units!.find((u) => u.clause === clause)!;
const LEFT = "cost: words left over";

describe("an additional cost of the spell (CR 118.8), read whole, is the unit's `additional`", () => {
  const one = (type?: string | string[]) => ({ amount: "1", subject: { control: "you", token: null, ...(type ? { type } : {}) } });
  test.each([
    ["Thrill of Possibility", { discard: [one()] }],
    ["Cathartic Reunion", { discard: [{ ...one(), amount: "2" }] }],
    ["Magmatic Insight", { discard: [one("land")] }],
    ["Village Rites", { sacrifice: [one("creature")] }],
    ["Vile Mutilator", { sacrifice: [one(["creature", "enchantment"])] }],
    ["Deadly Dispute", { sacrifice: [one(["creature", "artifact"])] }],
  ])("%s", (name, want) => {
    const u = unit(name, 1);
    expect(u.additional).toEqual(want);
    // the cost is no step: its ability is attributed to the cost, and nothing is left unread
    expect(u.steps).toEqual([]);
    expect(u.costAbilities).toEqual([0]);
    expect(u.read).toEqual({ complete: true, unread: [] });
  });
  test.each(["Demand Answers", "Skaab Ruinator", "Toxic Deluge"])("%s: a choice, a cost the form has no exact words for and an X stay unread", (name) => {
    const u = unit(name, 1);
    expect(u.additional).toBeUndefined();
    expect(u.read.unread).toContain("later: additional-cost");
  });
  test("the exact sentence only", () => {
    const s = (cost: string) => additionalCostOf(`As an additional cost to cast this spell, ${cost}.`, "Foo");
    expect(s("pay 3 life")).toEqual({ life: "3" });
    for (const bad of ["you may sacrifice a creature", "discard a card and sacrifice a creature", "sacrifice a creature or pay {4}", "discard a card at random", "sacrifice all creatures", "sacrifice any number of creatures",
      "sacrifice X creatures", "pay X life", "sacrifice a creature, discard a card, or pay 4 life", "sacrifice a creature that dealt damage this turn", "sacrifice half the lands you control", "exile a card from your graveyard", "discard your hand and pay 2 life"]) expect(s(bad), bad).toBeUndefined();
    expect(additionalCostOf("As an additional cost to cast this spell, discard a card. Draw two cards.", "Foo")).toBeUndefined();
    expect(additionalCostOf("As an additional cost to cast black permanent spells, you may pay 2 life.", "Foo")).toBeUndefined();
  });
  test("the abilities the edges read are untouched, and reindexUnits carries the field", () => {
    expect(derive("Thrill of Possibility").abilities[0]).toMatchObject({ clause: 1 });
    expect(derive("Thrill of Possibility").abilities.some((a) => a.payment !== undefined)).toBe(false);
    const u = unit("Thrill of Possibility", 1), a = {} as never, b = {} as never;
    expect(reindexUnits([u], [a, b], [a])[0]!.additional).toEqual(u.additional);
  });
});

describe("an activation's cost is read only if its whole phrase is held", () => {
  test.each([
    ["Five Hundred Year Diary", 3, "its own name reads as five permanents"], ["Ogre Shaman", 1, "at random"], ["Krovikan Sorcerer", 1, "nonblack"], ["Jandor's Ring", 1, "the last card you drew"],
    ["Transmutation Font", 2, "with different names"], ["Ormos, Archive Keeper", 3, "with different names"], ["Jungle Patrol", 2, "named Wood"], ["Mold Folk", 2, "`another` is the creature's alone"],
    ["Drowner of Hope", 3, "an Eldrazi AND a Scion"],
  ])("%s#%d stays unread: %s", (name, clause) => { const r = unit(name, clause).read; expect(r.complete).toBe(false); expect(r.unread[0]).toBe(LEFT); expect(r.unread.slice(1)).toEqual(name === "Ogre Shaman" ? ["self: unplaced"] : []); });
  test.each([["Krovikan Sorcerer", 2], ["Trade Routes", 2], ["Great Hall of Starnheim", 3], ["Jan Jansen, Chaos Crafter", 2], ["Jan Jansen, Chaos Crafter", 3], ["Viscera Seer", 1]])("%s#%d reads whole", (name, clause) => { expect(unit(name, clause as number).read.complete).toBe(true); });
  test("the exact forms", () => {
    for (const ok of ["{2}, {T}, Sacrifice this artifact", "Sacrifice Foo", "Sacrifice this land and a creature you control", "Sacrifice three white creatures", "Sacrifice a Goblin", "Sacrifice two Saprolings", "Sacrifice a Forest or Plains", "Sacrifice another Vampire or Zombie",
      "Sacrifice a token", "Sacrifice a nontoken artifact", "Sacrifice a Caribou token", "Sacrifice a creature with defender", "Sacrifice a non-Eldrazi creature", "Sacrifice two other creatures", "Sacrifice X Goats", "Discard your hand", "Discard this card", "Discard a legendary card", "Discard two land cards",
      "Pay 2 life", "Pay X life", "Sacrifice a white creature, a blue creature, and a black creature"]) expect(costWordsLeftOver(ok, "Foo"), ok).toBe(false);
    for (const bad of ["Sacrifice a Swamp and a Forest", "Sacrifice another creature or token", "Discard a legendary card with the same name as a legendary permanent you control", "Discard two nonland cards with the same name", "Reveal two cards from your hand that share a color",
      "Sacrifice a creature with power 4 or greater", "Discard a card or sacrifice a creature"]) expect(costWordsLeftOver(bad, "Foo"), bad).toBe(true);
    // parts the engine never pays are not asked here
    expect(costWordsLeftOver("{T}, Remove a charge counter from this artifact, Exile a card from your graveyard", "Foo")).toBe(false);
  });
});

test("War Room: the life is a count of the commander's colours, on the unit only (`Ability.payment` keeps the words)", () => {
  const u = unit("War Room", 2);
  expect(u.cost).toEqual({ mana: "{3}", tap: true, lifeCount: "commander-colors" });
  expect(u.read.complete).toBe(true);
  const words = "Pay life equal to the number of colors in your commanders' color identity";
  expect(derive("War Room").abilities.find((a) => a.clause === 2)!.payment).toEqual({ mana: "{3}", tap: true, other: [words] });
  expect(paymentOf(words)).toEqual({ other: [words] });
});
