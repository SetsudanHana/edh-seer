import { expect, test } from "vitest";
import { SD_DECK, SD_SOURCE } from "./supply-demand-fixture.js";
import { sortRows, supplyDemandOf, type SupplyDemandRow } from "./supply-demand.js";

test("every key deckMath.demand lists has the producers and consumers it counts, named", async () => {
  const demand = SD_DECK.report.deckMath!.demand;
  expect(demand.length).toBeGreaterThan(0);
  const { rows, missing } = await supplyDemandOf(SD_DECK.report, SD_SOURCE);
  expect(missing).toEqual([]);
  for (const d of demand) {
    const row = rows.find((r) => r.key === d.key)!;
    expect(row, d.key).toBeDefined();
    expect(row.producers, d.key).toHaveLength(d.suppliers);
    expect(row.consumers, d.key).toHaveLength(d.consumers);
  }
  const dies = rows.find((r) => r.key === "dies:type:creature")!;
  expect(dies.label).toBe("a creature dying");
  expect(dies.consumers.filter((n) => n === "Grave Pilferer")).toHaveLength(2);
});

test("only keys some card asks for are listed, and there can be more than deckMath.demand's six", async () => {
  const { rows } = await supplyDemandOf(SD_DECK.report, SD_SOURCE);
  expect(rows.length).toBeGreaterThan(0);
  expect(rows.every((r) => r.consumers.length > 0)).toBe(true);
});

test("sorted by producers plus consumers, then by label", () => {
  const row = (label: string, p: number, c: number, selfSupplied = false): SupplyDemandRow => ({ key: label, label, producers: Array(p).fill("x"), consumers: Array(c).fill("y"), selfSupplied, ownOnly: [] });
  expect(sortRows([row("b", 1, 1), row("c", 3, 0), row("a", 1, 1), row("d", 0, 5)]).map((r) => r.label)).toEqual(["d", "c", "a", "b"]);
});

test("a self-supplied row counts no producers when it is sorted, whatever the census holds", () => {
  const row = (label: string, p: number, c: number, selfSupplied: boolean): SupplyDemandRow => ({ key: label, label, producers: Array(p).fill("x"), consumers: Array(c).fill("y"), selfSupplied, ownOnly: [] });
  expect(sortRows([row("big self", 16, 1, true), row("two", 1, 1, false)]).map((r) => r.label)).toEqual(["two", "big self"]);
});
