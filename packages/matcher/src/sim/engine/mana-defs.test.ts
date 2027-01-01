import { createHash } from "node:crypto";
import { expect, test } from "vitest";
import goldfishCards from "../../fixtures/goldfish-cards.json" with { type: "json" };
import type { DeckCard } from "../../types.js";
import { answerNames } from "../held-answers.js";
import { compileDefs, landfallTriggerOf } from "./compile.js";
import { simulateLegacy, zoneCheck, type LegacyOptions } from "./legacy.js";

/** THE MANA ABILITIES, STATICS AND TRIGGERS OF A CARD ARE COMPILED (E4b tasks 1-4, byte-equal then; re-pinned at the literal timings, E4b task 11). Each case runs the goldfish-cards fixture as the library with one commander (`alsoPrice`, an extra) of a kind the board reads differently: a dork, a rock, a gated rock, a floating dork, a landfall dork, a tap-bonus rock and dork, a static fixer, a land-fetch commander.
 *  The digests were computed on main 042df6d2 (before any E4b change) and held through tasks 1-10 (hindsight taps, today's timings). The literal timings (fixers and tap bonuses from the turn they enter, landfall for the lands after the source; owner ruling "Fix them inside E4b", 2026-12-11) move every case, because the fixture library holds fixer, tap-bonus and landfall cards: they are re-pinned at that commit, still with taps "hindsight", and a case that moves a byte fails. The commanders are real fixture cards; no card text is written here. */
const fixture = goldfishCards as unknown as DeckCard[];
const real = (n: string): DeckCard => { const c = fixture.find((x) => x.card.name === n); if (!c) throw new Error(`fixture has no ${n}`); return structuredClone(c); };
const json = (r: unknown): string => JSON.stringify(r, (_k, v) => (v instanceof Map ? [...v] : v instanceof Set ? [...v] : v));
const COMMANDERS = ["Llanowar Elves", "Sol Ring", "Mox Jasper", "Muerra, Trash Tactician", "Lotus Cobra", "Omnath, Locus of the Void", "Forsaken Monument", "Leyline of Abundance", "Crypt Ghast", "Chromatic Lantern", "Wood Elves", "Thran Dynamo", "Chandra, Torch of Defiance", "Nissa, Who Shakes the World", "Hulking Raptor"];
// RE-PINNED twice (#1993). With the activated abilities: the old fetch-at-cast branch went, and this arm (hindsight taps) uses no activated ability, so the library's Sakura-Tribe Elder fetches nothing. With the extra costs: Culling the Weak is a ritual with an additional cost, which is not cast. All 15 moved each time; with that one card out of the fixture all 15 are the same before and after. Four of them a third time, with the look at what the turn left (`lateCard`): in each of the four 2 of 150 games cast a card of the hand that the mana left paid for (Incubation Druid on turn 2). All 15 again with the harmless parts (`harmless.ts`): three cards of the fixture now run a clause (Abundant Growth draws, Forsaken Monument gains life, Leyline of Abundance puts counters); with those three out of it the 13 other decks are the same before and after. Eleven of them at derive 650: Silundi Vision, a card of the fixture, gained a reading (it looks at six cards and takes an instant or sorcery) and is played for it; with that reading out of the fixture all 15 are the same before and after. Nine of them with the cut to seven that keeps a payoff soon cast (`cutIndex`): the commit that brought it changed nothing else of the engine, and where every cut is the mulligan's again all 15 are the same before and after. Sol Ring's alone with the land drop that keeps a spell with a land on its back (`plainFirst`) while another land is as good: Silundi Vision is one, and without that step all 15 are the same. All 15 with the cost of that spell (`onlyLand`): Silundi Vision is paid for in blue, and no longer with any three mana; with that one card out of the fixture all 15 are the same before and after. Regenerate with PRINT_DIGEST=1.
const GOLDEN: Record<string, string> = {
  "Llanowar Elves": "51362958519fe69f13a544ef81bdcb3a5ae17342385172db3bc0d9d22857de09",
  "Sol Ring": "f9e87c3dec5a1ecea8bab49b634b68769ac283510f61c485f61a4927a8f82842",
  "Mox Jasper": "d63b54c132ffca3ba5de9bc9c23e9f5893b65bae02705379dfac29c208b58cfc",
  "Muerra, Trash Tactician": "38caffe1487b91f3eb373a842dcb8033f0da50678af7e646a84a231d09c9e1c2",
  "Lotus Cobra": "b6b4a18c6b6007ded940b2c541e09401f5bfe972495844cd793ff0359948721e",
  "Omnath, Locus of the Void": "69286ce5c60a9ad98b82f1f121dc876b4d1e98117a23b70cc8134c31b3425a40",
  "Forsaken Monument": "0819ad3bd6be1502a25cdc83f676772c2536d19dbc405f828d036b12ac48c1e6",
  "Leyline of Abundance": "fc4745760368cfabc8c0b485b96f162bbf1e1c11079ced35aa099aaca222d1fe",
  "Crypt Ghast": "9007074e05eac6969cf0124e0ccc7d37c366c3abccefb7dff4bf10b469ccb3bd",
  "Chromatic Lantern": "448bd8cf3a100405c5e454b0e9a36d53e273681c06e050751ec4add2c3661ecd",
  "Wood Elves": "638c6621fbf57505020a36847e63b85ce4c11f75f0fd16a343d57b649391502b",
  "Thran Dynamo": "eae2d15b652b5d419a4db8e75a9afa523afe80e7c34fa1254104f37440a1d28b",
  "Chandra, Torch of Defiance": "2bf20f5fec30a3cb646cd65535cb81b04f01bf21522291a22933823a907f5003",
  "Nissa, Who Shakes the World": "66fb5762985c009fa56602d160dc7602d848907e0abcdd8e7415ceecd0228105",
  "Hulking Raptor": "cc4625892db8d486f9278c895d6162fb7c3f730f0fbf374d5009bc4526901552",
};
const run = (cmd: string): string => {
  const d = fixture.filter((x) => x.card.name !== cmd);
  const o = { ...answerNames(d), trials: 150, turns: 9, seed: 11, holdUp: 1, alsoPrice: [real(cmd)], cardsAvailable: "perGame", doNothing: "perGame", heldManaUp: "perGame", landsInHand: "perGame" } as LegacyOptions;
  return createHash("sha256").update(json(simulateLegacy(structuredClone(d), { taps: "hindsight", ...o }))).digest("hex");
};
test.each(COMMANDERS)("a deck with %s as the commander is byte for byte the pinned one", (cmd) => {
  const got = run(cmd);
  if (process.env.PRINT_DIGEST) console.log(`GOLD ${JSON.stringify(cmd)}: ${JSON.stringify(got)},`);
  expect(got).toBe(GOLDEN[cmd]);
});
test("the exact zone check holds with a mana commander on the product path (the flag absent)", () => {
  zoneCheck.on = true; zoneCheck.checked = 0;
  try { run("Omnath, Locus of the Void"); } finally { zoneCheck.on = false; }
  expect(zoneCheck.checked).toBeGreaterThan(150 * 8 * 12);
});

test("every card and every commander has one compiled mana ability, and a commander has no activation", () => {
  const slots = fixture.map((d) => ({ name: d.card.name }));
  const cmds = ["Wood Elves", "Mox Jasper", "Llanowar Elves"].map(real);
  const xs = cmds.map((d) => ({ name: d.card.name }));
  const defs = compileDefs(fixture, slots, false, { gateDeck: [...fixture, ...cmds], cheapest: 1, vanillaUnread: false, landColours: undefined }, { cards: cmds, slots: xs });
  expect(defs.of.size).toBe(fixture.length + 3);
  for (const d of defs.of.values()) expect(d.manaAbilities.length).toBe(1);
  for (const x of xs) expect(defs.of.get(x)!.activated).toEqual([]);
  const at = (n: string) => defs.of.get(slots.find((s) => s.name === n)!)!.manaAbilities[0]!;
  expect(at("Forest").colors).toBe(1 << 4);
  expect(at("Forest").colourGate).toBeUndefined();
  expect(at("Thornspire Verge").colourGate).toBeDefined();
  expect(at("Thornspire Verge").baseColors).not.toBe(at("Thornspire Verge").colors);
  expect(at("Muerra, Trash Tactician").floats).toBe(true);
  expect(at("Llanowar Elves").floats).toBe(false);
  expect(defs.of.get(xs[1]!)!.manaAbilities[0]!.colourGate).toBeDefined();
});

test("a static colour fixer compiles to a StaticDef on the deck's card and not on a commander", () => {
  const lantern = real("Chromatic Lantern");
  const slots = fixture.map((d) => ({ name: d.card.name }));
  const xs = [{ name: "cmd" }];
  const defs = compileDefs(fixture, slots, false, { gateDeck: fixture, cheapest: 1, vanillaUnread: false, landColours: undefined }, { cards: [lantern], slots: xs });
  const st = defs.of.get(slots.find((s) => s.name === "Chromatic Lantern")!)!.statics;
  expect(st.length).toBe(1);
  expect(st[0]!.kind).toBe("fixer");
  expect(st[0]!.mask).toBe(31);
  expect(defs.of.get(slots.find((s) => s.name === "Forest")!)!.statics).toEqual([]);
  expect(defs.of.get(xs[0]!)!.statics).toEqual([]);
});

test("a tap bonus compiles to a triggered mana ability on tapped-for-mana, for a deck card and a commander", () => {
  const cmds = [real("Crypt Ghast")];
  const slots = fixture.map((d) => ({ name: d.card.name }));
  const xs = [{ name: "cmd" }];
  const defs = compileDefs(fixture, slots, false, { gateDeck: [...fixture, ...cmds], cheapest: 1, vanillaUnread: false, landColours: undefined }, { cards: cmds, slots: xs });
  const at = (n: string) => defs.of.get(slots.find((s) => s.name === n)!)!;
  expect(at("Forsaken Monument").triggeredMana).toEqual([{ trigger: "tapped-for-mana", need: "colorless", colors: at("Forsaken Monument").manaAbilities[0]!.colors }]);
  expect(at("Leyline of Abundance").triggeredMana.map((t) => t.need)).toEqual(["creature"]);
  expect(at("Nissa, Who Shakes the World").triggeredMana.map((t) => t.need)).toEqual(["land:forest"]);
  expect(defs.of.get(xs[0]!)!.triggeredMana.map((t) => t.need)).toEqual(["land:swamp"]);
  expect(at("Forest").triggeredMana).toEqual([]);
  expect(at("Sol Ring").triggeredMana).toEqual([]);
});

test("landfall mana compiles to an enters trigger on a land filter that adds mana, for a deck card and a commander", () => {
  const cmds = [real("Omnath, Locus of the Void")];
  const slots = fixture.map((d) => ({ name: d.card.name }));
  const xs = [{ name: "cmd" }];
  const defs = compileDefs(fixture, slots, false, { gateDeck: [...fixture, ...cmds], cheapest: 1, vanillaUnread: false, landColours: undefined }, { cards: cmds, slots: xs });
  const at = (n: string) => defs.of.get(slots.find((s) => s.name === n)!)!;
  const cobra = at("Lotus Cobra");
  expect(cobra.triggers).toEqual([{ kinds: ["enters"], filter: { land: true }, effect: { kind: "add-mana", mana: 1, colors: cobra.manaAbilities[0]!.colors } }]);
  expect(landfallTriggerOf(defs.of.get(xs[0]!)!)!.effect.mana).toBe(2);
  expect(at("Forest").triggers).toEqual([]);
  expect(at("Sol Ring").triggers).toEqual([]);
});

test("a walker's loyalty mana compiles to a ManaAbility limited to loyalty, sorcery timing, once a turn; a phase trigger and a tap source are not", () => {
  const slots = fixture.map((d) => ({ name: d.card.name }));
  const defs = compileDefs(fixture, slots, false, { gateDeck: fixture, cheapest: 1, vanillaUnread: false, landColours: undefined }, { cards: [], slots: [] });
  const at = (n: string) => defs.of.get(slots.find((s) => s.name === n)!)!.manaAbilities[0]!;
  for (const n of ["Chandra, Torch of Defiance", "Ugin, Eye of the Storms", "Domri, Anarch of Bolas"]) {
    expect(at(n).limits, n).toEqual({ loyalty: true, timing: "sorcery", oncePerTurn: true });
    expect(at(n).floats, n).toBe(true);
  }
  for (const n of ["Hulking Raptor", "Sol Ring", "Llanowar Elves", "Forest"]) expect(at(n).limits, n).toBeUndefined();
});
