import { expect, test } from "vitest";
import type { CardTags } from "@edh-seer/tagger";
import fx from "./fixtures/commander-themes-1896.json" with { type: "json" };
import { commanderThemes } from "./commander-themes.js";

/** REAL COMMANDERS: the derived tags and the theme-stats counts of their tags, frozen from the corpus (2026-12-01), so a regenerated
 *  theme-stats.json does not move this test. Each order is rarest first, read against the card's own text. */
const stats = { N: fx.N, counts: fx.counts as Record<string, number> };
const themesOf = (name: string, s = stats) => commanderThemes((fx.cards as Record<string, unknown>)[name] as CardTags, s);
const names = (name: string) => themesOf(name).map((t) => t.name);

test("rarest first on real commanders", () => {
  // "At the beginning of your end step, proliferate."
  expect(names("Atraxa, Praetors' Voice")).toEqual(["Proliferate", "End-step triggers"]);
  // "{T}: Create X 1/1 red Goblin creature tokens"
  expect(names("Krenko, Mob Boss")).toEqual(["Goblin tokens", "Goblin ETBs"]);
  expect(names("Yuriko, the Tiger's Shadow")).toEqual(["Ninja combat damage", "Life loss"]);
  expect(names("Edgar Markov")).toEqual(["Counters on Vampires", "Vampire tokens", "Vampire ETBs", "Attack triggers"]);
  expect(names("Korvold, Fae-Cursed King")).toEqual([
    "Permanents to the graveyard", "Permanent sacrifice", "Attack triggers", "Counters matter", "Card draw", "Creature ETBs",
  ]);
});

test("each share is the tag's count over N, to three figures", () => {
  const [first, second] = themesOf("Atraxa, Praetors' Voice");
  expect(first!.share).toBe(Number((fx.counts["proliferate:any" as never] as number / fx.N).toPrecision(3)));
  expect(second!.share!).toBeGreaterThan(first!.share!);
});

test("a card is not its own theme: no 'Legends matter' on a legend, no 'Angel ETBs' on an Angel", () => {
  for (const n of Object.keys(fx.cards)) {
    expect(names(n)).not.toContain("Legends matter");
    expect(names(n)).not.toContain("Human ETBs");
  }
});

test("a tag the statistics do not hold is unranked, carries no number, and sorts last", () => {
  const without = { N: stats.N, counts: Object.fromEntries(Object.entries(stats.counts).filter(([k]) => k !== "proliferate:any")) };
  const t = themesOf("Atraxa, Praetors' Voice", without);
  expect(t.map((x) => x.name)).toEqual(["End-step triggers", "Proliferate"]);
  expect(t[1]!.share).toBeNull();
});
