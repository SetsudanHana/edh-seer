import { describe, expect, test } from "vitest";
import { commanderSimilarBy } from "./commander-similar.js";
import type { CardTags } from "@edh-seer/tagger";
import fixtures from "./similar.fixtures.json" with { type: "json" };
import { identityKeyOf } from "./partners-core.js";
import { similarIndex, type SimilarCard } from "./similar.js";
import type { SimilarRow } from "./similar-shard.js";

/** PER-IDENTITY SIMILAR LISTS (#1917): one list per identity a commander can reach, keyed by `identityKeyOf`, and none that repeats the own list. */
const listFor = (by: Record<string, SimilarRow[]>) => (identity: readonly string[]): SimilarRow[] => by[identityKeyOf(identity)] ?? [];

describe("commanderSimilarBy", () => {
  const own: SimilarRow = [1, 0];
  const wide: SimilarRow = [2, 0];

  test("keys each reachable identity by identityKeyOf (WUBRG order, C for none) and skips the own identity", () => {
    const by = commanderSimilarBy(["W"], [["W"], ["W", "U"], ["B", "W"]], listFor({ W: [own], WU: [own, wide], WB: [own, wide] }));
    expect(by).toEqual({ WU: [own, wide], WB: [own, wide] });
  });

  test("a list equal to the own-identity list is not repeated", () => {
    const by = commanderSimilarBy(["W"], [["W"], ["W", "U"], ["W", "B"]], listFor({ W: [own], WU: [own], WB: [own, wide] }));
    expect(Object.keys(by!)).toEqual(["WB"]);
  });

  test("a commander that reaches only its own identity has no keyed lists (undefined, not {})", () => {
    expect(commanderSimilarBy(["W"], [["W"]], listFor({ W: [own] }))).toBeUndefined();
  });

  test("deterministic: the reach order does not change the bytes", () => {
    const ids = [["W"], ["W", "U"], ["W", "B"], ["W", "R"], ["W", "G"]];
    const l = listFor({ W: [own], WU: [wide], WB: [wide, own], WR: [own, wide], WG: [wide] });
    const a = JSON.stringify(commanderSimilarBy(["W"], ids, l));
    const b = JSON.stringify(commanderSimilarBy(["W"], [...ids].reverse(), l));
    expect(b).toBe(a);
  });

  test("rows come from similarTo with identityWithin: a card outside the pair's identity never appears, one outside the own identity only under the pair", () => {
    const names = Object.keys(fixtures);
    const cards: SimilarCard[] = names.map((n, i) => ({ id: i + 1, name: n, tags: (fixtures as unknown as Record<string, { tags: CardTags }>)[n]!.tags, manaCost: null }));
    const idOf = (n: string) => cards.find((c) => c.name === n)!.id;
    const identityOf = (n: string): string[] => (fixtures as unknown as Record<string, { card: { colorIdentity: string[] } }>)[n]!.card.colorIdentity;
    const idx = similarIndex(cards);
    const seed = idOf("Soul Warden");
    const rows = (identity: readonly string[]) => idx.similarTo(seed, { perTier: { same: 12, close: 12, output: 8, outcome: 8 }, identityWithin: identity })
      .map((h) => [h.id, 0] as SimilarRow);
    const nameOf = (r: SimilarRow) => cards[r[0] - 1]!.name;
    const ownList = rows(["W"]);
    const by = commanderSimilarBy(["W"], [["W"], ["B", "W"]], rows)!;
    const pair = by.WB!;
    expect(ownList.map(nameOf)).not.toContain("Blood Artist");
    expect(pair.map(nameOf)).toContain("Blood Artist");
    // Every row of every list is inside its key's identity; Essence Warden (green) is in neither.
    for (const [key, list] of [["W", ownList], ["WB", pair]] as const) {
      for (const r of list) expect(identityOf(nameOf(r)).every((c) => key.includes(c))).toBe(true);
    }
    expect([...ownList, ...pair].map(nameOf)).not.toContain("Essence Warden");
  });
});
