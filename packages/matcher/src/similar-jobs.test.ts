import { describe, expect, test } from "vitest";
import { countBannedWords } from "@edh-seer/data/banned-words";
import fixtures from "./similar-jobs.fixtures.json" with { type: "json" };
import { sameJob } from "./same-job.js";
import { rolesOfCard } from "./quality.js";
import { jobChips, withJobChips } from "./similar-jobs.js";
import type { Chip } from "./similar.js";
import type { DeckCard } from "./types.js";

/** Real cards, as the corpus derives them (DERIVE_VERSION in the fixture rows; oracle text quoted beside each test). */
const card = (name: keyof typeof fixtures) => fixtures[name] as unknown as DeckCard;
const labels = (seed: keyof typeof fixtures, cand: keyof typeof fixtures, existing: Chip[] = []) => jobChips(card(seed), card(cand), existing).map((c) => c.label);

describe("a chip per job family, signed from the listed card's side (#1882)", () => {
  test("ramp: Gilded Lotus ({T}: Add three mana of any one color.) against Khalni Gem ({T}: Add two mana of any one color.)", () => {
    expect(sameJob(card("Gilded Lotus"), card("Khalni Gem"), "ramp")).toBe(true);
    expect(labels("Gilded Lotus", "Khalni Gem")).toEqual(["makes 1 less mana"]);
  });
  test("ramp, both facts: Implements of Sacrifice ({1}, {T}, Sacrifice this artifact: Add two mana of any one color.) against Gilded Lotus", () => {
    expect(sameJob(card("Implements of Sacrifice"), card("Gilded Lotus"), "ramp")).toBe(true);
    expect(labels("Implements of Sacrifice", "Gilded Lotus")).toEqual(["repeats each time it untaps", "makes 1 more mana"]);
  });
  test("draw: Divination (Draw two cards.) against Harmonize (Draw three cards.), and back", () => {
    expect(labels("Divination", "Harmonize")).toEqual(["1 more card to hand"]);
    expect(labels("Harmonize", "Divination")).toEqual(["1 fewer card to hand"]);
  });
  test("tutor: Demonic Tutor (Search your library for a card…) against Increasing Ambition (…instead search your library for two cards… if cast from a graveyard) gets no amount chip: cast from hand it finds 1, the same, so its 0-2 span overlaps Demonic Tutor's 1", () => {
    expect(sameJob(card("Demonic Tutor"), card("Increasing Ambition"), "tutor")).toBe(true);
    expect(labels("Demonic Tutor", "Increasing Ambition")).toEqual([]);
  });
  test("removal: Aeolipile ({1}, {T}, Sacrifice this artifact: It deals 2 damage to any target.) against Blasting Station ({T}, Sacrifice a creature: … 1 damage to any target. Whenever a creature enters, you may untap this artifact.)", () => {
    expect(sameJob(card("Aeolipile"), card("Blasting Station"), "targetedRemoval")).toBe(true);
    expect(labels("Aeolipile", "Blasting Station")).toEqual(["repeats each time it untaps"]);
  });
  test("every chip is the `job` dimension", () => {
    expect(jobChips(card("Divination"), card("Harmonize")).every((c) => c.dim === "job")).toBe(true);
  });
});

describe("no chip where there is nothing to say", () => {
  test("a pair that is not the same job gets none: Sol Ring ({T}: Add {C}{C}.) and Arcane Signet share ramp, their amounts differ, and sameJob refuses them", () => {
    const sol = card("Sol Ring"), signet = card("Arcane Signet");
    expect(rolesOfCard(sol)).toContain("ramp");
    expect(rolesOfCard(signet)).toContain("ramp");
    expect(sameJob(sol, signet, "ramp")).toBe(false);
    expect(jobChips(sol, signet)).toEqual([]);
  });
  test("a pair with no role in common gets none: Sol Ring and Swords to Plowshares", () => {
    expect(jobChips(card("Sol Ring"), card("Swords to Plowshares"))).toEqual([]);
  });
  test("equal facts get none: Night's Whisper and Divination both draw two cards, once, and Swords to Plowshares and Path to Exile are both once", () => {
    expect(sameJob(card("Night's Whisper"), card("Divination"), "draw")).toBe(true);
    expect(labels("Night's Whisper", "Divination")).toEqual([]);
    expect(labels("Swords to Plowshares", "Path to Exile")).toEqual([]);
  });
  test("a price difference alone gets none (the cost chip owns price): Demonic Tutor and Diabolic Tutor", () => {
    expect(sameJob(card("Demonic Tutor"), card("Diabolic Tutor"), "tutor")).toBe(true);
    expect(labels("Demonic Tutor", "Diabolic Tutor")).toEqual([]);
  });
  test("a fact not read on one side gets none: Standing Stones has no amount read, Mana Geode makes 1, both repeat per untap", () => {
    expect(sameJob(card("Standing Stones"), card("Mana Geode"), "ramp")).toBe(true);
    expect(labels("Standing Stones", "Mana Geode")).toEqual([]);
    expect(labels("Mana Geode", "Standing Stones")).toEqual([]);
  });
  test("a repeats chip similar.ts already put on the row is not said twice", () => {
    expect(labels("Aeolipile", "Blasting Station", [{ dim: "repeats", label: "every time it happens" }])).toEqual([]);
    expect(labels("Implements of Sacrifice", "Gilded Lotus", [{ dim: "repeats", label: "every time it happens" }])).toEqual(["makes 1 more mana"]);
  });
});

describe("withJobChips, the seam both the build and the redundancy drawer call", () => {
  const hits = [
    { name: "Harmonize", tier: "same", chips: [{ dim: "cost" as const, label: "2 mana more" }] },
    { name: "Night's Whisper", tier: "same", chips: [] as Chip[] },
    { name: "Unknown Card", tier: "close", chips: [] as Chip[] },
  ];
  const deckOf = (n: string) => (n in fixtures ? card(n as keyof typeof fixtures) : undefined);
  test("appends after the row's own chips, keeps order, leaves unknown cards and an unknown seed alone", () => {
    const out = withJobChips(hits, card("Divination"), deckOf);
    expect(out.map((h) => h.name)).toEqual(hits.map((h) => h.name));
    expect(out[0]!.chips).toEqual([{ dim: "cost", label: "2 mana more" }, { dim: "job", label: "1 more card to hand" }]);
    expect(out[1]!.chips).toEqual([]);
    expect(out[2]!.chips).toEqual([]);
    expect(withJobChips(hits, undefined, deckOf)).toEqual(hits);
  });
  test("does not mutate its input", () => {
    withJobChips(hits, card("Divination"), deckOf);
    expect(hits[0]!.chips).toHaveLength(1);
  });
});

describe("the ban on verdict words covers the chips", () => {
  test("every job chip over every fixture pair says no banned word and no verdict", () => {
    const names = Object.keys(fixtures) as (keyof typeof fixtures)[];
    const seen = new Set<string>();
    for (const a of names) for (const b of names) {
      if (a === b) continue;
      for (const c of jobChips(card(a), card(b))) {
        seen.add(c.label);
        expect(Object.keys(countBannedWords(c.label)), c.label).toEqual([]);
        expect(c.label, "a verdict word").not.toMatch(/\b(better|worse|strictly|superior|inferior|upgrade)\b/i);
      }
    }
    expect(seen.size, "the loop is not vacuous").toBeGreaterThanOrEqual(5);
  });
});
