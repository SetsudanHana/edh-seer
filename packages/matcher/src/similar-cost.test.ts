import { describe, expect, test } from "vitest";
import type { CardTags } from "@edh-seer/tagger";
import base from "./similar.fixtures.json" with { type: "json" };
import extra from "./similar.cost.fixtures.json" with { type: "json" };
import { compareCards, type SimilarCard } from "./similar.js";

/** Real cards read from Mongo at the current derive; text beside each tag row is the card's own oracle text in the fixture. */
const all = { ...base, ...extra } as unknown as Record<string, { card: { manaCost: string }; tags: CardTags }>;
const card = (n: string): SimilarCard => ({ id: Object.keys(all).indexOf(n) + 1, name: n, tags: all[n]!.tags, manaCost: all[n]!.card.manaCost });
const cost = (a: string, b: string) => compareCards(card(a), card(b))?.chips.filter((c) => c.dim === "cost").map((c) => c.label) ?? ["NO MATCH"];
const labels = (a: string, b: string) => compareCards(card(a), card(b))?.chips.filter((c) => c.dim === "extra" || c.dim === "missing").map((c) => c.label).sort() ?? ["NO MATCH"];

describe("an activation that needs no cast is priced at the activation alone (#1879)", () => {
  test("Magma Opus, {U/R}{U/R} + discard for a Treasure: 2 against Strike It Rich's 1, not 9", () => {
    expect(cost("Strike It Rich", "Magma Opus")).toEqual(["1 mana more"]);
  });
  test("Sunblade Samurai, channel {2} against Gift of Estates' {1}{W}: equal, no chip (not 5 more)", () => {
    expect(cost("Gift of Estates", "Sunblade Samurai")).toEqual([]);
  });
  test("Faerie Dreamthief, {2}{B} + exile from the graveyard: 3 against Opt's 1, so 2 more (not 3)", () => {
    expect(cost("Opt", "Faerie Dreamthief")).toEqual(["2 mana more"]);
  });
});

describe("a multi-face card has no cost chip (#1879)", () => {
  test("Fire // Ice {1}{R} // {1}{U} against Shock", () => {
    expect(cost("Shock", "Fire // Ice")).toEqual([]);
    expect(cost("Fire // Ice", "Shock")).toEqual([]);
  });
  test("an adventure (Bonecrusher Giant // Stomp) against Shock", () => {
    expect(cost("Shock", "Bonecrusher Giant // Stomp")).toEqual([]);
    expect(cost("Bonecrusher Giant // Stomp", "Shock")).toEqual([]);
  });
});

describe("X: only an activation on an X-cost card is refused (rate.ts)", () => {
  /** Shock's tags as an activated ability {1}: an X card cannot price the cast that comes first. */
  const activated = (manaCost: string): SimilarCard => {
    const tags = structuredClone(all["Shock"]!.tags) as CardTags;
    for (const a of tags.abilities) { a.kind = "activated"; a.cost = "{1}"; }
    return { id: 9100, name: "Activated", tags, manaCost };
  };
  test("the same activation on {X}{R} gets no chip, on {1}{R} it is priced cast + activation", () => {
    const shock = card("Shock");
    expect(compareCards(shock, activated("{X}{R}"))!.chips.some((c) => c.dim === "cost")).toBe(false);
    const plain = activated("{1}{R}");
    plain.tags!.characteristics.cmc = 2;
    expect(compareCards(shock, plain)!.chips.filter((c) => c.dim === "cost").map((c) => c.label)).toEqual(["2 mana more"]);
  });
});

describe("who benefits, in the opponent's name (#1879)", () => {
  test("Generous Gift gives an Elephant, Beast Within a Beast: each names its token", () => {
    expect(labels("Generous Gift", "Beast Within")).toEqual(["opponent gets a Beast token", "opponent gets no Elephant token"]);
    expect(labels("Beast Within", "Generous Gift")).toEqual(["opponent gets an Elephant token", "opponent gets no Beast token"]);
  });
  test("Swords and Path", () => {
    expect(labels("Swords to Plowshares", "Path to Exile")).toEqual(["opponent gains no life", "opponent gets a land"]);
    expect(labels("Path to Exile", "Swords to Plowshares")).toEqual(["opponent gains life", "opponent gets no land"]);
  });
});

describe("a hand ability and a cast with no printed cost (#1879 review)", () => {
  // Pride of the Clouds: "Forecast -- {2}{W}{U}, Reveal this card from your hand: Create a 1/1 white and blue Bird creature token with flying."
  // Battle Screech {2}{W}{W}: "Create two 1/1 white Bird creature tokens with flying."
  test("forecast is activated from the hand: priced at its activation alone, 4 against Battle Screech's 4, so no chip", () => {
    expect(cost("Battle Screech", "Pride of the Clouds")).toEqual([]);
  });
  // Living End has no mana cost ("Suspend 3--{2}{B}{B}"): rate.ts refuses a cast with no printed cost, so no chip either way.
  test("a nonland with no printed cost is unpriced, not a 0", () => {
    expect(cost("Living Death", "Living End")).toEqual([]);
    expect(cost("Living End", "Living Death")).toEqual([]);
  });
});
