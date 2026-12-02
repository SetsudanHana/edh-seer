
import { expect, test } from "vitest";
import type { CardTags } from "@edh-seer/tagger";
import fx from "./fixtures/commander-themes-1896.json" with { type: "json" };
import { themeShareLabel } from "./theme-share.js";
import { commanderThemes, commanderThemeFields } from "./commander-themes.js";


/** REAL COMMANDERS: the derived tags and the theme-stats counts of their tags, frozen from the corpus (2026-12-01), so a regenerated
 *  theme-stats.json does not move this test. Each expectation is written from the card's ORACLE TEXT (quoted beside it), not from what the
 *  code printed: a theme is what the commander does to OTHER cards, rarest first. */
const stats = { N: fx.N, counts: fx.counts as Record<string, number> };
const themesOf = (name: string, s = stats) => commanderThemes((fx.cards as Record<string, unknown>)[name] as CardTags, s);
const names = (name: string) => themesOf(name).map((t) => t.name);

test("rarest first on real commanders", () => {
  // "At the beginning of your end step, proliferate."
  expect(names("Atraxa, Praetors' Voice")).toEqual(["Proliferate", "End-step triggers"]);
  // "{T}: Create X 1/1 red Goblin creature tokens"
  expect(names("Krenko, Mob Boss")).toEqual(["Goblin tokens", "Goblin ETBs"]);
  // "Whenever a Ninja you control deals combat damage to a player, ... Each opponent loses life"
  expect(names("Yuriko, the Tiger's Shadow")).toEqual(["Ninja combat damage", "Life loss"]);
  // "Whenever you cast another Vampire spell ... create a 1/1 Vampire token." "Whenever Edgar attacks, put a +1/+1 counter on each Vampire you control."
  // The attack is Edgar's own: no "Attack triggers". The counters go on OTHER cards, so they stay.
  expect(names("Edgar Markov")).toEqual(["Counters on Vampires", "Vampire tokens", "Vampire ETBs"]);
  // "Whenever Korvold enters or attacks, sacrifice another permanent." "Whenever you sacrifice a permanent, put a +1/+1 counter on Korvold and draw a card."
  // His own entering and attacking are no theme, nor is the counter he puts on HIMSELF (owner 2026-12-01); the other permanent, and the card drawn, are.
  expect(names("Korvold, Fae-Cursed King")).toEqual(["Permanents to the graveyard", "Permanent sacrifice", "Card draw"]);
  // "Whenever Loki attacks, create a tapped and attacking token that's a copy of another target Villain... Sacrifice that token... Whenever one or more Villains you control deal combat damage to a player, draw a card."
  const loki = names("Loki, the Deceiver");
  expect(loki).toContain("Villain tokens");
  expect(loki).toContain("Card draw");
  expect(loki).not.toContain("Attack triggers");
});

test("a commander's own trigger is no theme of its own class", () => {
  // "When Kairi dies, choose one -- return nonland permanents to hand; mill six, then return instants/sorceries from your graveyard." Its own death is not Aristocrats.
  const kairi = names("Kairi, the Swirling Sky");
  expect(kairi).not.toContain("Aristocrats");
  expect(kairi).toContain("Mill");
  // Its modal "choose one" is a supplied Star Trek dilemma (#1349), not a theme Kairi has: only a trigger on facing one is.
  expect(kairi).not.toContain("Facing a dilemma");
  // "When Ozox dies, create Jumblebones, a ... Skeleton creature token": the Skeleton is the theme, the death is not.
  const ozox = names("Ozox, the Clattering King");
  expect(ozox).not.toContain("Aristocrats");
  expect(ozox).toContain("Skeleton tokens");
  // "Whenever Jareth blocks, it gets +7/+7 until end of turn." Nothing is done to another card.
  expect(names("Jareth, Leonine Titan")).toEqual([]);
  // "When you cast this spell, create X 0/1 Kobold tokens" and "Sacrifice another creature: Prossh gets +1/+0".
  const prossh = names("Prossh, Skyraider of Kher");
  expect(prossh).not.toContain("Cast triggers");
  expect(prossh).toEqual(expect.arrayContaining(["Kobold tokens", "Sacrifice"]));
  // "Whenever Korvold enters or attacks": neither is a theme.
  const korvold = names("Korvold, Fae-Cursed King");
  for (const own of ["Creature ETBs", "Attack triggers"]) expect(korvold).not.toContain(own);
});

test("an effect on the commander itself is no theme (owner 2026-12-01)", () => {
  // "{3}{W}{W}, Sacrifice Major Teroh: Exile all black creatures." The sacrifice is a cost paid with itself; the exile is done to other cards.
  const teroh = names("Major Teroh");
  for (const own of ["Aristocrats", "Permanent sacrifice"]) expect(teroh).not.toContain(own);
  expect(teroh).toEqual(expect.arrayContaining(["Creatures exiled", "Creatures leaving the battlefield"]));
  // "Whenever you cast your first spell with {X} ..., put two +1/+1 counters on Zimone." Counters on itself.
  expect(names("Zimone, Infinite Analyst")).toEqual([]);
  // "...create Primo, the Indivisible, a ... Fractal creature token, then put that many +1/+1 counters on it." The counters go on ANOTHER card: they stay.
  expect(names("Zimone, All-Questioning")).toEqual(expect.arrayContaining(["Fractal tokens", "Counters matter"]));
  // "You may cast this card from your graveyard using its blitz ability." Casting itself, leaving its own graveyard: neither is done to another card.
  expect(names("Sabin, Master Monk")).toEqual([]);
});

test("a cast a commander only causes is not 'Cast triggers' (Data: discover)", () => {
  // "Whenever you draw your second card each turn, discover 4." It has no cast trigger; the name would say it does.
  expect(names("Data, Exploring Humanity")).not.toContain("Cast triggers");
});

test("each theme carries its exact count, never a rounded share", () => {
  const [first, second] = themesOf("Atraxa, Praetors' Voice");
  expect(first!.n).toBe(fx.counts["proliferate:any" as never]);
  expect(second!.n!).toBeGreaterThan(first!.n!);
  expect(commanderThemeFields((fx.cards as Record<string, unknown>)["Krenko, Mob Boss"] as CardTags, stats).themeCards).toBe(fx.N);
});

test("496 of 33,079 is 1.4994%, which says 1 in 67, not the 2% a rounded share gave", () => {
  expect(themeShareLabel(496, 33079)).toBe("1 in 67");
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
  expect(t[1]!.n).toBeNull();
});

test("'land-play:land' is named for what it is, not 'Land land drops'", () => {
  const c = { abilities: [{ kind: "triggered", trigger: { verbs: ["land-play"], subject: { control: "you", token: null, type: "land" } }, emits: [], effect: { kind: "" } }], characteristics: { types: ["creature"] } } as unknown as CardTags;
  const t = commanderThemes(c, { N: 100, counts: { "land-play:land": 5 } });
  expect(t.map((x) => x.name)).toEqual(["Lands played"]);
});

test("commanderPlanTags (#1908): axisThemeTags, sorted by code unit, [] without derived tags", async () => {
  const { commanderPlanTags } = await import("./commander-themes.js");
  const { axisThemeTags } = await import("./edges.js");
  const tags = (fx.cards as Record<string, unknown>)["Edgar Markov"] as CardTags;
  const out = commanderPlanTags(tags);
  expect(out.length).toBeGreaterThan(0);
  expect(new Set(out)).toEqual(axisThemeTags(tags));
  expect(out).toEqual([...out].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
  expect(commanderPlanTags(undefined)).toEqual([]);
});
