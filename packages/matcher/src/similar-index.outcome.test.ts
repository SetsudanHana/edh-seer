import { describe, expect, test } from "vitest";
import type { CardTags } from "@edh-seer/tagger";
import fixtures from "./similar.fixtures.json" with { type: "json" };
import { compareCards, OUTCOME_DAMAGE_LABEL, OUTCOME_LOSS_LABEL, similarIndex, type SimilarCard } from "./similar.js";
import { ChipTable, decodeSimilar, encodeSimilar } from "./similar-shard.js";

/** The page index's `outcome` tier (#1876): damage <-> life loss to an opponent, through `similarIndex`. Oracle text (Mongo, 2026-11-30):
 *  Impact Tremors "Whenever a creature you control enters, this enchantment deals 1 damage to each opponent."
 *  Witty Roastmaster "Alliance -- Whenever another creature you control enters, this creature deals 1 damage to each opponent."
 *  Corpse Knight "Whenever another creature you control enters, each opponent loses 1 life." */
const names = ["Impact Tremors", "Witty Roastmaster", "Corpse Knight", "Blood Artist", "Zulaport Cutthroat", "Soul Warden", "Phyrexian Arena", "Lightning Bolt"] as const;
const cards: SimilarCard[] = names.map((n, i) => ({ id: i, name: n, tags: (fixtures[n] as unknown as { tags: CardTags }).tags }));
const id = (n: (typeof names)[number]) => cards.find((c) => c.name === n)!.id;
const idx = similarIndex(cards);
const PER = { same: 12, close: 12, output: 8, outcome: 8 };
const outcomeRows = (seed: (typeof names)[number], perTier: Partial<Record<"same" | "close" | "output" | "outcome", number>> = PER) =>
  idx.similarTo(id(seed), { perTier }).filter((r) => r.tier === "outcome");

describe("outcome rows, both ways", () => {
  test("a damage card's page lists the life-loss card, with the chip", () => {
    const rows = outcomeRows("Impact Tremors");
    const knight = rows.find((r) => r.name === "Corpse Knight");
    expect(knight?.chips).toContainEqual({ dim: "outcome", label: OUTCOME_LOSS_LABEL });
  });
  test("a life-loss card's page lists the damage card, with the chip", () => {
    const rows = outcomeRows("Corpse Knight");
    expect(rows.find((r) => r.name === "Impact Tremors")?.chips).toContainEqual({ dim: "outcome", label: OUTCOME_DAMAGE_LABEL });
  });
  test("a row matches what compareCards says with drainIsDamage", () => {
    const row = outcomeRows("Impact Tremors").find((r) => r.name === "Corpse Knight")!;
    const cmp = compareCards(cards.find((c) => c.name === "Impact Tremors")!, cards.find((c) => c.name === "Corpse Knight")!, { drainIsDamage: true })!;
    expect([row.tier, row.score, row.chips]).toEqual([cmp.tier, cmp.score, cmp.chips]);
  });
  test("you losing life is a drawback: Phyrexian Arena is no outcome row", () => {
    expect(outcomeRows("Impact Tremors").map((r) => r.name)).not.toContain("Phyrexian Arena");
  });
  test("a limit-only call keeps its three tiers", () => {
    expect(idx.similarTo(id("Impact Tremors"), { limit: 99 }).some((r) => r.tier === "outcome")).toBe(false);
  });
});

describe("no duplicates", () => {
  test("a pair the plain comparison matches is never also outcome", () => {
    const rows = idx.similarTo(id("Corpse Knight"), { perTier: PER });
    const roast = rows.filter((r) => r.name === "Witty Roastmaster" || r.name === "Impact Tremors");
    expect(roast.map((r) => [r.name, r.tier])).toContainEqual(["Impact Tremors", "outcome"]);
    expect(new Set(rows.map((r) => r.id)).size).toBe(rows.length);
    const plain = idx.similarTo(id("Impact Tremors"), { perTier: PER });
    expect(plain.filter((r) => r.name === "Witty Roastmaster")).toHaveLength(1);
    expect(plain.find((r) => r.name === "Witty Roastmaster")!.tier).not.toBe("outcome");
  });
});

describe("a card with both outputs is listed once, in its plain tier", () => {
  // Impact Tremors plus Corpse Knight's life-loss ability: it matches Impact Tremors plainly (damage) AND sits in the
  // swapped (life loss) bucket, so only the plain-hit guard keeps it from a second, outcome row.
  const tags = structuredClone((fixtures["Impact Tremors"] as unknown as { tags: CardTags }).tags);
  tags.abilities.push(structuredClone((fixtures["Corpse Knight"] as unknown as { tags: CardTags }).tags.abilities[0]!));
  const both: SimilarCard = { id: cards.length, name: "Synthetic Tremors", tags };
  const withBoth = similarIndex([...cards, both]);
  test("Impact Tremors' page lists it once, never as outcome", () => {
    const rows = withBoth.similarTo(id("Impact Tremors"), { perTier: PER }).filter((r) => r.name === "Synthetic Tremors");
    expect(rows).toHaveLength(1);
    expect(rows[0]!.tier).not.toBe("outcome");
  });
});

describe("caps and identity", () => {
  test("outcome: 0 or absent yields no outcome rows", () => {
    expect(outcomeRows("Impact Tremors", { same: 12, close: 12, output: 8, outcome: 0 })).toEqual([]);
    expect(outcomeRows("Impact Tremors", { same: 12, close: 12, output: 8 })).toEqual([]);
  });
  test("the cap is respected, the best by score then name kept", () => {
    const all = outcomeRows("Corpse Knight");
    expect(all.length).toBeGreaterThan(1);
    const one = outcomeRows("Corpse Knight", { outcome: 1 });
    expect(one.map((r) => r.name)).toEqual([all[0]!.name]);
    expect(all.map((r) => r.name)).toEqual([...all].sort((x, y) => x.score - y.score || (x.name < y.name ? -1 : 1)).map((r) => r.name));
  });
  test("identityWithin filters outcome candidates", () => {
    const rows = idx.similarTo(id("Corpse Knight"), { perTier: PER, identityWithin: ["B"] }).filter((r) => r.tier === "outcome");
    expect(rows.map((r) => r.name)).not.toContain("Impact Tremors");
    expect(outcomeRows("Corpse Knight").map((r) => r.name)).toContain("Impact Tremors");
  });
});

describe("shard round trip", () => {
  test("an outcome row survives encode and decode with its chip", () => {
    const hits = idx.similarTo(id("Impact Tremors"), { perTier: PER });
    const table = new ChipTable();
    const rows = encodeSimilar(hits, table);
    const back = decodeSimilar(rows, cards.map((c) => ({ slug: c.name.toLowerCase().replace(/ /g, "-"), name: c.name })), table.chips);
    const knight = back.find((r) => r.name === "Corpse Knight")!;
    expect(knight.tier).toBe("outcome");
    expect(knight.chips).toContainEqual({ dim: "outcome", label: OUTCOME_LOSS_LABEL });
  });
});
