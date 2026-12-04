import { expect, it } from "vitest";
import { checkSupplyDemand, supplyAgreementVerdict } from "./supply-demand-agreement-core.js";

const row = (key: string, p: number, c: number) => ({ key, producers: Array(p).fill("p"), consumers: Array(c).fill("c") });
const demand = (key: string, suppliers: number, consumers: number) => ({ key, suppliers, consumers });

it("a key whose producer and consumer counts equal deckMath's is no disagreement; extra keys are allowed", () => {
  const r = checkSupplyDemand("d", [demand("dies:type:creature", 2, 3)], [row("dies:type:creature", 2, 3), row("enters:type:creature", 1, 0)]);
  expect(r).toEqual({ keys: 1, disagreements: [] });
});

it("a producer count, a consumer count, or a missing key is reported with the deck and the key", () => {
  const r = checkSupplyDemand("d1", [demand("a", 2, 3), demand("b", 1, 1), demand("c", 0, 2)], [row("a", 1, 3), row("b", 1, 2)]);
  expect(r.keys).toBe(3);
  expect(r.disagreements).toEqual([
    "d1: a: producers 1 vs deckMath suppliers 2",
    "d1: b: consumers 2 vs deckMath consumers 1",
    "d1: c: no row for a key deckMath.demand lists",
  ]);
});

it("the verdict fails on any disagreement, and on a run that checked no key", () => {
  expect(supplyAgreementVerdict({ decks: 2, keys: 5, disagreements: [] })).toEqual({ code: 0, reasons: [] });
  expect(supplyAgreementVerdict({ decks: 2, keys: 5, disagreements: ["x"] }).code).toBe(1);
  expect(supplyAgreementVerdict({ decks: 0, keys: 0, disagreements: [] }).code).toBe(1);
  expect(supplyAgreementVerdict({ decks: 2, keys: 0, disagreements: [] }).code).toBe(1);
});
