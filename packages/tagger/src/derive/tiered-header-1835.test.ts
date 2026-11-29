import { expect, test } from "vitest";
import { deriveAbilities } from "./derive.js";
import type { ClauseRecord } from "../canonicalize.js";

// #1835 review. deriveAbilities(clauses, name, clauseTexts, clauseCosts, oracleText, grantedToken, clauseFaces, instant, requires, readings, curse, creature, clauseGrants).
const run = (clauses: unknown[], texts: Record<number, string>, oracle: string, grants: Record<number, number>) =>
  deriveAbilities(clauses as ClauseRecord[], "Test Card", texts, undefined, oracle, undefined, undefined, undefined, undefined, undefined, undefined, undefined, grants).abilities;

test("a quoted grant is no mode header: a trigger-less triggered clause after it inherits nothing (#1835)", () => {
  const oracle = "Target creature gains \"When this creature dies, draw a card.\"\nScry 1.";
  const abilities = run([
    { id: 1, abilityType: "spell", actions: [{ verb: "other", object: "target creature" }] },
    { id: 2, abilityType: "triggered", trigger: { event: "dies", subject: "this creature", control: "you" }, actions: [{ verb: "draw", object: "a card", amount: "1" }] },
    { id: 3, abilityType: "triggered", actions: [{ verb: "other", object: "scry 1" }] },
  ], { 1: "Target creature gains", 2: "When this creature dies, draw a card.", 3: "Scry 1." }, oracle, { 2: 1 });
  expect(abilities.filter((a) => a.clause === 3 && a.trigger !== undefined)).toEqual([]);
});

test("a Tiered clause with a real effect is not skipped, only an inert mode line is (#1835)", () => {
  const oracle = "Tiered\nChoose one —\n• Zap — {1} — Deal 2 damage to target creature.";
  const abilities = run([
    { id: 1, abilityType: "triggered", actions: [{ verb: "deal-damage", object: "target creature", amount: "2" }] },
  ], { 1: "• Zap — {1} — Deal 2 damage to target creature." }, oracle, {});
  expect(abilities.length).toBeGreaterThan(0);
});
