/** `censusInputOf` (unit E5c): the stored-free input the product sim can build from a `DeckCard`. The gap-card fixture is the instruments one (dumped from Mongo at DERIVE_VERSION 611). */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { CardTags } from "@edh-seer/tagger";
import type { DeckCard } from "../types.js";
import { censusExtraOf, censusInputOf, classifyCard, unclaimedIds, type AbilityLike } from "./clause-census.js";

interface Fx { name: string; oracleText: string; keywords: string[]; typeLine: string; clauseSource: "grammar" | "model"; abilities: AbilityLike[]; landFetch?: { tapped?: boolean }; unknownTriggers?: unknown[]; unclaimed?: unknown[] }
const FIXTURE = JSON.parse(readFileSync(new URL("../../../instruments/src/fixtures/engine-census-gap-cards.json", import.meta.url), "utf8")) as Fx[];
const dcOf = (f: Fx): DeckCard => ({
  card: { name: f.name, oracleText: f.oracleText, keywords: f.keywords, typeLine: f.typeLine } as DeckCard["card"],
  tags: { abilities: f.abilities, ...(f.landFetch ? { landFetch: f.landFetch } : {}), ...(f.unknownTriggers?.length ? { unknownTriggers: f.unknownTriggers } : {}), ...(f.unclaimed?.length ? { unclaimed: f.unclaimed } : {}) } as unknown as CardTags,
});
const fx = (name: string): Fx => FIXTURE.find((x) => x.name === name)!;

describe("censusInputOf", () => {
  it("builds an input with no stored record and no clause source", () => {
    const i = censusInputOf(dcOf(fx("Sol Ring")));
    expect(i.stored).toBeUndefined();
    expect(i.clauseSource).toBeUndefined();
    expect(i.segments.length).toBeGreaterThan(0);
    expect(i.grammar).toBeDefined();
    expect(i.isLand).toBe(false);
  });
  it("a grammar-sourced card, whose grammar reads it completely, gets the verdict it gets with the stored path", () => {
    for (const name of ["Sol Ring", "Faithless Looting", "Jet Medallion"]) {
      const f = fx(name), dc = dcOf(f);
      const free = classifyCard(censusInputOf(dc), censusExtraOf(dc));
      const full = classifyCard({ ...censusInputOf(dc), clauseSource: f.clauseSource }, censusExtraOf(dc));
      expect([name, free.executable, free.step, free.class]).toEqual([name, full.executable, full.step, full.class]);
    }
  });
  it("reads landFetch and the land type from the card", () => {
    const f = fx("Evolving Wilds");
    const i = censusInputOf(dcOf(f));
    expect(i.isLand).toBe(true);
    expect(i.landFetch).toEqual(f.landFetch);
  });
  it("a card with no tags classifies without abilities", () => {
    const i = censusInputOf({ card: dcOf(fx("Sol Ring")).card, tags: null });
    expect(i.abilities).toEqual([]);
  });
});

describe("unclaimedIds (E5c)", () => {
  it("a number or an all-digit string only: null, '', whitespace, decimals and non-entries are ignored (Number('') and Number(null) are 0)", () => {
    expect(unclaimedIds([{ clause: null }, { clause: "" }, { clause: " 1" }, { clause: "1.5" }, { clause: -1 }, { clause: 2.5 }, { clause: "x" }, null, {}, { clause: 2 }, { clause: "3" }, { clause: "3" }, { clause: 0 }])).toEqual([0, 2, 3]);
    expect(unclaimedIds(undefined)).toEqual([]);
  });
});
