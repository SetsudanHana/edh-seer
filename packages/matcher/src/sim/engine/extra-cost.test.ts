/** EXTRA COSTS COMPILED (#1993, option `extraCosts`): what a card's plan says with the option on, and that nothing changes with it off. Real rows from Mongo at DERIVE 638, Harrow, Blighted Woodland and Skyshroud Claim at 639 (`__fixtures__/extra-cost-cards.json`), oracle text as stored. */
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import type { DeckCard } from "../../types.js";
import { planCard, type ClausePlan } from "./clause-plan.js";
import type { ClauseDef } from "./clauses.js";
import { deathsOf } from "./half-card.js";
import { activationExtra, extraCostOf, unpayable } from "./extra-cost.js";
import { rowsOf } from "./unhandled.js";
import { noOpponentsOptions } from "../entry.js";

const fx = JSON.parse(readFileSync(new URL("./__fixtures__/extra-cost-cards.json", import.meta.url), "utf8")) as Record<string, unknown>;
const activation = JSON.parse(readFileSync(new URL("./__fixtures__/activation-cards.json", import.meta.url), "utf8")) as Record<string, unknown>;
const real = (n: string): DeckCard => { if (fx[n] === undefined) throw new Error(n); return structuredClone(fx[n]) as DeckCard; };
const on = (dc: DeckCard): ClausePlan => planCard(dc, false, undefined, undefined, true);
const off = (dc: DeckCard): ClausePlan => planCard(dc, false);
const rows = (dc: DeckCard, extra: boolean, kept: string[] = []): [number, string, string][] => rowsOf(dc, new Set(kept), undefined, extra ? on(dc) : off(dc), undefined, extra).unhandled.map((r) => [r.clause, r.reason, r.class]);

describe("a cost the engine pays", () => {
  test.each([["Thrill of Possibility", { discard: { n: 1 } }, 2], ["Cathartic Reunion", { discard: { n: 2 } }, 3], ["Magmatic Insight", { discard: { n: 1, land: true } }, 2]])("%s: on, the draw is planned with its cost; off, today's words", (n, extra, drawn) => {
    const p = on(real(n));
    expect(p.run.map((d) => d.steps)).toMatchObject([[{ op: "draw", amount: { fixed: drawn } }]]);
    expect(p.run[0]!.cost?.discard).toHaveLength(1);
    expect(p.cost).toEqual({ clause: 1, extra });
    expect(rows(real(n), true)).toEqual([]);
    expect(off(real(n)).run).toEqual([]);
    expect(off(real(n)).cost).toBeUndefined();
    expect(rows(real(n), false)).toEqual([[1, "later: additional-cost", "drawback"], [2, "later: additional-cost (sibling clause)", "benefit"]]);
  });
  test("a sacrifice: Village Rites draws, Diabolic Intent finds a card, and Vile Mutilator is cast for its body", () => {
    const creature = { control: "you", token: null, type: "creature" };
    expect(on(real("Village Rites")).cost).toEqual({ clause: 1, extra: { sacrifice: { n: 1, filter: creature } } });
    expect(on(real("Village Rites")).run.map((d) => d.steps)).toMatchObject([[{ op: "draw", amount: { fixed: 2 } }]]);
    expect(on(real("Diabolic Intent")).run.map((d) => d.steps.map((s) => s.op))).toEqual([["search", "put", "shuffle"]]);
    for (const n of ["Village Rites", "Diabolic Intent"]) expect(rows(real(n), true), n).toEqual([]);
    const p = on(real("Vile Mutilator"));
    expect(p.cost).toEqual({ clause: 1, extra: { sacrifice: { n: 1, filter: { ...creature, type: ["creature", "enchantment"] } } } });
    expect(p.ran.has(1)).toBe(true);
  });
  test("a commander with such a cost is not cast, and its row says so", () => {
    expect(planCard(real("Vile Mutilator"), true, undefined, undefined, true).cost?.waits).toBe("cost: a commander that costs more than mana is not cast");
  });
  test("a permanent is cast for its body: Mardu Outrider's discard is paid though nothing else of it runs", () => {
    const p = on(real("Mardu Outrider"));
    expect(p.run).toEqual([]);
    expect(p.cost).toEqual({ clause: 1, extra: { discard: { n: 1 } } });
    expect(p.ran.has(1)).toBe(true);
  });
});

describe("a card that waits in the hand, and says why", () => {
  test("Big Score: the cost is read and nothing of the card runs, so it is not cast", () => {
    const p = on(real("Big Score"));
    expect(p.run).toEqual([]);
    expect(p.cost).toMatchObject({ clause: 1, extra: { discard: { n: 1 } } });
    expect(p.cost!.waits).toBe(p.refusal);
    expect(p.refusal).toMatch(/create/);
    expect(rows(real("Big Score"), true)).toEqual([[1, `whole-card: ${p.refusal}`, "drawback"], [2, p.refusal, "benefit"]]);
  });
  test.each([["Demand Answers", "later: additional-cost"], ["Toxic Deluge", "later: additional-cost"], ["Skaab Ruinator", "later: additional-cost"]])("%s: %s", (n, waits) => {
    const p = on(real(n));
    expect(p.run).toEqual([]);
    expect(p.cost?.waits).toBe(waits);
    // The row says why the card waits, not the first thing its clause leaves unread (Skaab Ruinator's: `kind: static-effect`).
    expect(rows(real(n), true)[0]!.slice(0, 2)).toEqual([1, waits]);
  });
  test("a land for as many lands or more: Crop Rotation and Harrow run", () => {
    const p = on(real("Crop Rotation"));
    expect(p.run.map((d) => d.steps.map((s) => s.op))).toEqual([["search", "put", "shuffle"]]);
    expect(p.cost).toEqual({ clause: 1, extra: { sacrifice: { n: 1, filter: { control: "you", token: null, type: "land" } } } });
    expect(rows(real("Crop Rotation"), true)).toEqual([]);
    expect(off(real("Crop Rotation")).run).toEqual([]);
    const h = on(real("Harrow"));
    expect(h.run.map((d) => d.steps.map((s) => s.op))).toEqual([["search", "put", "shuffle"]]);
    expect(h.cost).toEqual(p.cost);
    expect(rows(real("Harrow"), true)).toEqual([]);
    expect(off(real("Harrow")).run).toEqual([]);
  });
  test("the put of the lands a search found (DERIVE 639) is read with the option only; without it the words are today's", () => {
    for (const [n, clause] of [["Skyshroud Claim", 1], ["Blighted Woodland", 2]] as const) {
      expect(on(real(n)).run.find((d) => d.clause === clause)?.steps.map((s) => s.op), n).toEqual(["search", "put", "shuffle"]);
      expect(rows(real(n), true, ["add-mana"]), n).toEqual([]);
      expect(off(real(n)).run, n).toEqual([]);
      expect(rows(real(n), false, ["add-mana"]).map((r) => r.slice(0, 2)), n).toEqual([[clause, "filter: no object"]]);
    }
  });
  test("Culling the Weak: a ritual that is never cast makes no mana, so its mana clause is a row", () => {
    expect(rows(real("Culling the Weak"), false, ["add-mana"]).map((r) => r[0])).toEqual([1]);
    const why = "whole-card: cost: a ritual that costs more than mana is not cast";
    expect(rows(real("Culling the Weak"), true, ["add-mana"])).toEqual([[1, why, "drawback"], [2, why, "benefit"]]);
  });
  test("Kazuul's Fury is played as its land: the spell waits, the land's mana is no row", () => {
    const fury = real("Kazuul's Fury // Kazuul's Cliffs");
    expect(rows(fury, false, ["add-mana"]).map((r) => r[0])).toEqual([1, 2, 3]);
    expect(rows(fury, true, ["add-mana"]).map((r) => r[0])).toEqual([1, 2, 3]);
    expect(on(fury).cost?.waits).toBe("self: other source");
  });
  test("an optional cost holds nothing back (CR 118.8b), nor does a card without one", () => {
    expect(on(real("Gorex, the Tombshell")).cost).toBeUndefined();
    expect(on(real("Sol Ring"))).toEqual(off(real("Sol Ring")));
  });
});

test("a sacrifice the engine cannot test or will not make, by name", () => {
  const you = { control: "you", token: null } as const;
  expect(unpayable({ sacrifice: { n: 1, filter: { ...you, type: "land" } } })).toBeUndefined();
  expect(unpayable({ sacrifice: { n: 1, filter: { ...you, type: "creature", keyword: ["defender"] } } })).toBe("filter: keyword");
  expect(unpayable({ sacrifice: { n: 1, filter: { ...you, type: ["creature", "land"] } } })).toBeUndefined();
  expect(unpayable({ life: 3 })).toBe("action: pay life");
});

test("what a payment asks for: an X, a class the pilot has no choice for and a part of another kind are no extra cost", () => {
  const you = { control: "you", token: null } as const;
  expect(extraCostOf({ life: "3" })).toEqual({ life: 3 });
  expect(extraCostOf({ sacrifice: [{ amount: "2", subject: { ...you, type: "creature" } }] })).toEqual({ sacrifice: { n: 2, filter: { ...you, type: "creature" } } });
  for (const p of [{ life: "X" }, { discard: [{ amount: "X", subject: you }] }, { discard: [{ amount: "all", subject: you }] }, { discard: [{ amount: "1", subject: { ...you, type: "creature" } }] }, { sacrifice: [{ amount: "1", subject: { self: true as const } }] }, { exile: [{ amount: "1", subject: you }] }, { discard: [{ amount: "1", subject: you }], other: ["Blight 1"] }]) expect(extraCostOf(p), JSON.stringify(p)).toBeUndefined();
});

test("the deck's death proofs: a compiled sacrifice cost lets a permanent of ours die, only with the option on", () => {
  expect(deathsOf([real("Village Rites")], true)).toEqual({ any: true, creature: false });
  expect(deathsOf([real("Vile Mutilator")], true).any).toBe(true);
  expect(deathsOf([real("Thrill of Possibility")], true).any).toBe(false);
  expect(deathsOf([real("Village Rites"), real("Vile Mutilator")])).toEqual({ any: false, creature: false });
});

test("the entry passes the option on, and leaves it out when it is off", () => {
  const o = { answers: new Set<string>(), protection: new Set<string>() };
  expect(noOpponentsOptions({ ...o, extraCosts: true })).toMatchObject({ extraCosts: true });
  expect(noOpponentsOptions(o)).not.toHaveProperty("extraCosts");
});

/** The one activated clause of the card's plan at `clause`, or undefined when it is not run. */
const act = (dc: DeckCard, clause: number, extra = true): ClauseDef | undefined => planCard(dc, false, undefined, undefined, extra).run.find((d) => d.clause === clause);
const WHOLE = { mana: "{B}", tap: false, sacrificeSelf: false, landsPut: 0 };
describe("an activation that costs life", () => {
  test("Greed and War Room run with the option on, and only then", () => {
    const greed = structuredClone(activation["Greed"]) as DeckCard;
    expect(act(greed, 1)?.activation).toEqual({ ...WHOLE, extra: { life: 2 } });
    expect(act(real("War Room"), 2)?.activation).toEqual({ mana: "{3}", tap: true, sacrificeSelf: false, landsPut: 0, extra: { life: "commander-colors" } });
    expect([act(greed, 1, false), act(real("War Room"), 2, false)]).toEqual([undefined, undefined]);
    expect([rows(greed, false), rows(greed, true)]).toEqual([[[1, "action: pay life", "benefit"]], []]);
    expect([rows(real("War Room"), false, ["add-mana"]), rows(real("War Room"), true, ["add-mana"])]).toEqual([[[2, "action: pay other", "benefit"]], []]);
  });
  test("a cost with a part nobody pays is refused whole, by that part", () => {
    const greed = structuredClone(activation["Greed"]) as DeckCard, u = greed.tags!.units![0]! as unknown as { cost: object }, tags = greed.tags as unknown as object;
    greed.tags = { ...tags, units: [{ ...u, cost: { ...u.cost, removeCounter: [{ amount: "1", subject: { self: true }, counter: "charge" }] } }] } as never;
    expect(rows(greed, true)).toEqual([[1, "action: pay remove-counter, life", "benefit"]]);
    greed.tags = { ...tags, units: [{ ...u, cost: { mana: "{B}", life: "X" } }] } as never;
    expect(rows(greed, true)).toEqual([[1, "action: pay life", "benefit"]]);
  });
});

describe("an activation that costs another permanent or a card", () => {
  const creature = { control: "you", token: null, type: "creature" };
  test("the sacrifice and the discard are carried with what they ask for; off, today's words", () => {
    expect(act(real("Dockside Chef"), 1)?.activation).toEqual({ mana: "{1}{B}", tap: false, sacrificeSelf: false, landsPut: 0, extra: { sacrifice: { n: 1, filter: { ...creature, type: ["creature", "artifact"] } } } });
    expect(act(real("Vampiric Rites"), 1)?.activation?.extra).toEqual({ sacrifice: { n: 1, filter: creature } });
    expect(rows(real("Dockside Chef"), false)).toEqual([[1, "action: pay sacrifice", "benefit"]]);
    expect(rows(real("Dockside Chef"), true)).toEqual([]);
    const half = { any: false, creature: false };
    expect(planCard(real("Trade Routes"), false, undefined, half, true).run.map((d) => [d.clause, d.activation?.extra])).toEqual([[2, { discard: { n: 1, land: true } }]]);
    expect(planCard(real("Trade Routes"), false, undefined, half).run).toEqual([]);
  });
  test("a cost of nothing but a sacrifice is no free ability (Viscera Seer)", () => {
    expect(rows(real("Viscera Seer"), false)).toEqual([[1, "action: pay sacrifice", "benefit"]]);
    expect(act(real("Viscera Seer"), 1)?.activation).toEqual({ tap: false, sacrificeSelf: false, landsPut: 0, extra: { sacrifice: { n: 1, filter: creature } } });
  });
  test("a land is no payment, nor is a class the engine cannot test, by name", () => {
    expect(rows(real("Zuran Orb"), true).map((r) => r[1])).toEqual(["action: pay sacrifice (a land)"]);
    expect(rows(real("Portcullis Vine"), true).filter((r) => r[0] === 2).map((r) => r[1])).toEqual(["filter: keyword"]);
  });
  test("a permanent of ours can die in a deck with such an ability, used or not, with the option on alone", () => {
    for (const n of ["Dockside Chef", "High Market"]) expect([deathsOf([real(n)], true).any, deathsOf([real(n)]).any], n).toEqual([true, false]);
  });
});

describe("activationExtra", () => {
  const unit = (cost: Record<string, unknown>): Parameters<typeof activationExtra>[0] => ({ clause: 1, kind: "activated", cost, steps: [{ op: "draw", amount: { fixed: 1 } }], read: { complete: true, unread: [] } }) as never;
  test("a counted life payment is paid alone; beside any other part the whole cost is refused, never half of it", () => {
    expect(activationExtra(unit({ mana: "{3}", tap: true, lifeCount: "commander-colors" }))).toEqual({ life: "commander-colors" });
    for (const more of [{ discard: [{ amount: "1", subject: { control: "you", token: null } }] }, { sacrifice: [{ amount: "1", subject: { control: "you", token: null, type: "creature" } }] }, { life: "2" }, { energy: "1" }])
      expect(activationExtra(unit({ tap: true, lifeCount: "commander-colors", ...more })), Object.keys(more)[0]).toBeUndefined();
  });
});
