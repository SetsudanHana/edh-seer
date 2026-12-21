import { createHash } from "node:crypto";
import { expect, test } from "vitest";
import goldfishCards from "../../fixtures/goldfish-cards.json" with { type: "json" };
import type { DeckCard } from "../../types.js";
import { answerNames } from "../held-answers.js";
import { compileDefs, landfallTriggerOf } from "./compile.js";
import { simulateLegacy, zoneCheck, type LegacyOptions } from "./legacy.js";

/** THE MANA ABILITIES, STATICS AND TRIGGERS OF A CARD ARE COMPILED (E4b tasks 1-4, byte-equal then; re-pinned at the literal timings, E4b task 11). Each case runs the goldfish-cards fixture as the library with one commander (`alsoPrice`, an extra) of a kind the board reads differently: a dork, a rock, a gated rock, a floating dork, a landfall dork, a tap-bonus rock and dork, a static fixer, a land-fetch commander.
 *  The digests were computed on main 042df6d2 (before any E4b change) and held through tasks 1-10 (hindsight taps, today's timings). The literal timings (fixers and tap bonuses from the turn they enter, landfall for the lands after the source; owner ruling "Fix them inside E4b", 2026-12-11) move every case, because the fixture library holds fixer, tap-bonus and landfall cards: they are re-pinned at that commit, still with taps "hindsight", and a case that moves a byte fails. The commanders are real fixture cards; no card text is written here. */
const NO_SPELLS = { stripDraws: false, isAccelerant: () => false };
const fixture = goldfishCards as unknown as DeckCard[];
const real = (n: string): DeckCard => { const c = fixture.find((x) => x.card.name === n); if (!c) throw new Error(`fixture has no ${n}`); return structuredClone(c); };
const json = (r: unknown): string => JSON.stringify(r, (_k, v) => (v instanceof Map ? [...v] : v instanceof Set ? [...v] : v));
const COMMANDERS = ["Llanowar Elves", "Sol Ring", "Mox Jasper", "Muerra, Trash Tactician", "Lotus Cobra", "Omnath, Locus of the Void", "Forsaken Monument", "Leyline of Abundance", "Crypt Ghast", "Chromatic Lantern", "Wood Elves", "Thran Dynamo", "Chandra, Torch of Defiance", "Nissa, Who Shakes the World", "Hulking Raptor"];
const GOLDEN: Record<string, string> = {
  "Llanowar Elves": "d2d482808b742c46bb9397e797d707a8bf2f8d531170fec8883e296d792cac8b",
  "Sol Ring": "1f3eb595d28b39163103ef0d03c0e2b3cee4ceac00d3ef92ea45a1c77ee2e104",
  "Mox Jasper": "5b1d8fe627f0b42d4518c85700266e1a4a7af29fd6d28fa729f6687a614d7606",
  "Muerra, Trash Tactician": "822f9f141dc20629dd2a84577d36c326df1bbe24bad3946e697202fb144f9376",
  "Lotus Cobra": "7ce1d877c6473f02868be55ca5597ba06b40746ccc83524d7b6afd4b06d78da4",
  "Omnath, Locus of the Void": "d4cd51e048b1038e55b3d419feab9e1936d4d847058d20a9d5b896e48129f8fa",
  "Forsaken Monument": "fed8559086b918b38d4d1bb20067c6df13ca9e039706df25af05b91cf32d773c",
  "Leyline of Abundance": "0c73d1da644e92d6806f19bc05506ccb643ee08acc5ac9c60b4c931de73c2fa7",
  "Crypt Ghast": "e04ef1ec8076e41d28533554ab6f89d72d6ff25ca26e0e1d7bf1a770e53419a7",
  "Chromatic Lantern": "2a289a6f2fda558bf50f135346f3759c9b2ae2b077db87efbf3937aaa12a36d2",
  "Wood Elves": "c822a06e615ea41df3a7f5d1db582211dba49a53292574155995007dfedd87f3",
  "Thran Dynamo": "41cc860c6c5fe6a57854f970de60071a728c71b8e9f0f93a6906efa04d00a258",
  "Chandra, Torch of Defiance": "0a0d33cf918aba69e776b4e23d297cd4e0159b1d757ff6b0d8a2c387a9507a8f",
  "Nissa, Who Shakes the World": "9e54cd2b669b9fc88b02c50c55b31c85a9aabdb847c22c5f8374def299c80c82",
  "Hulking Raptor": "b1eedbed0583a589889991011c76f49ec7fc11de77340ea4a98e51ebae909d1e",
};
const run = (cmd: string, flagOff = true): string => {
  const d = fixture.filter((x) => x.card.name !== cmd);
  const o = { ...answerNames(d), trials: 150, turns: 9, seed: 11, holdUp: 1, alsoPrice: [real(cmd)], cardsAvailable: "perGame", doNothing: "perGame", heldManaUp: "perGame", landsInHand: "perGame", ...(flagOff ? { clauses: false } : {}) } as LegacyOptions;
  return createHash("sha256").update(json(simulateLegacy(structuredClone(d), { taps: "hindsight", ...o }))).digest("hex");
};
test.each(COMMANDERS)("a deck with %s as the commander is byte for byte the pinned one", (cmd) => {
  const got = run(cmd);
  if (process.env.PRINT_DIGEST) console.log(`GOLD ${JSON.stringify(cmd)}: ${JSON.stringify(got)},`);
  expect(got).toBe(GOLDEN[cmd]);
});
test("the exact zone check holds with a mana commander", () => {
  zoneCheck.on = true; zoneCheck.checked = 0;
  try { run("Omnath, Locus of the Void"); } finally { zoneCheck.on = false; }
  expect(zoneCheck.checked).toBeGreaterThan(150 * 8 * 12);
});
test("the exact zone check holds with a mana commander on the product path (the flag absent)", () => {
  zoneCheck.on = true; zoneCheck.checked = 0;
  try { run("Omnath, Locus of the Void", false); } finally { zoneCheck.on = false; }
  expect(zoneCheck.checked).toBeGreaterThan(150 * 8 * 12);
});

test("every card and every commander has one compiled mana ability, and a commander has no search pool", () => {
  const slots = fixture.map((d) => ({ name: d.card.name }));
  const cmds = ["Wood Elves", "Mox Jasper", "Llanowar Elves"].map(real);
  const xs = cmds.map((d) => ({ name: d.card.name }));
  const defs = compileDefs(fixture, slots, false, { gateDeck: [...fixture, ...cmds], cheapest: 1, vanillaUnread: false, landColours: undefined }, { cards: cmds, slots: xs }, NO_SPELLS);
  expect(defs.of.size).toBe(fixture.length + 3);
  for (const d of defs.of.values()) expect(d.manaAbilities.length).toBe(1);
  for (const x of xs) expect(defs.of.get(x)!.searchNames).toBeUndefined();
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
  const defs = compileDefs(fixture, slots, false, { gateDeck: fixture, cheapest: 1, vanillaUnread: false, landColours: undefined }, { cards: [lantern], slots: xs }, NO_SPELLS);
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
  const defs = compileDefs(fixture, slots, false, { gateDeck: [...fixture, ...cmds], cheapest: 1, vanillaUnread: false, landColours: undefined }, { cards: cmds, slots: xs }, NO_SPELLS);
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
  const defs = compileDefs(fixture, slots, false, { gateDeck: [...fixture, ...cmds], cheapest: 1, vanillaUnread: false, landColours: undefined }, { cards: cmds, slots: xs }, NO_SPELLS);
  const at = (n: string) => defs.of.get(slots.find((s) => s.name === n)!)!;
  const cobra = at("Lotus Cobra");
  expect(cobra.triggers).toEqual([{ kinds: ["enters"], filter: { land: true }, effect: { kind: "add-mana", mana: 1, colors: cobra.manaAbilities[0]!.colors } }]);
  expect(landfallTriggerOf(defs.of.get(xs[0]!)!)!.effect.mana).toBe(2);
  expect(at("Forest").triggers).toEqual([]);
  expect(at("Sol Ring").triggers).toEqual([]);
});

test("a walker's loyalty mana compiles to a ManaAbility limited to loyalty, sorcery timing, once a turn; a phase trigger and a tap source are not", () => {
  const slots = fixture.map((d) => ({ name: d.card.name }));
  const defs = compileDefs(fixture, slots, false, { gateDeck: fixture, cheapest: 1, vanillaUnread: false, landColours: undefined }, { cards: [], slots: [] }, NO_SPELLS);
  const at = (n: string) => defs.of.get(slots.find((s) => s.name === n)!)!.manaAbilities[0]!;
  for (const n of ["Chandra, Torch of Defiance", "Ugin, Eye of the Storms", "Domri, Anarch of Bolas"]) {
    expect(at(n).limits, n).toEqual({ loyalty: true, timing: "sorcery", oncePerTurn: true });
    expect(at(n).floats, n).toBe(true);
  }
  for (const n of ["Hulking Raptor", "Sol Ring", "Llanowar Elves", "Forest"]) expect(at(n).limits, n).toBeUndefined();
});
