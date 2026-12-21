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
// REBANKED at E5b T8-3 (#1993) on the default (clause) path, all 15 digests moved with the flag-off engine going; regenerate with PRINT_DIGEST=1.
const GOLDEN: Record<string, string> = {
  "Llanowar Elves": "a3f9c818a250f69e0b00951de245bbaa822717ea54553da781f5f1ea8d61ee30",
  "Sol Ring": "06604057507da53c8e5d2b7590cd64359d1bdd5ab13d110aeba43072ff4d76c3",
  "Mox Jasper": "f376016628685b2fac9c99f32a806817ebfb674f62b4e0b8ba81d4e8fe9cb9ac",
  "Muerra, Trash Tactician": "22a5c26fed2ad5e1a038417142da5403ff38bf4ce0bff4845868febf5d28f128",
  "Lotus Cobra": "6b15403ec776cad207750b302a54fd47757e85636041b141566592dc6a6ed904",
  "Omnath, Locus of the Void": "783b6a7fef1065e724bb1030599f5a00acb6409fb1135a14d08de11e6a31bcf5",
  "Forsaken Monument": "d04901ada9dca058e2c348555aa12679d4718f19cd8eaabe623f74cbd8583221",
  "Leyline of Abundance": "7e467803540fbdf9219708297bd55c8cc0416615ebbbd9b2da26d9f9a7bee7c5",
  "Crypt Ghast": "52f5225381366722ae0d4b93fa85cda68382e980cedb7fcc878334851ccbf35f",
  "Chromatic Lantern": "5e15810024d54984ade9ac9627af85cc1fea859b9e1d04a6a46fcd633dc4d137",
  "Wood Elves": "9008756e8bb6fd66c92aa7527b580be710c090eff75dac60554803b37a9a998e",
  "Thran Dynamo": "cb2df2c617ad7258e06c2e4786673ee7f14ea95aa58fd179497c08e7c5e00c38",
  "Chandra, Torch of Defiance": "b9d213841f704d73387218fb4d6d932903711b8500a2ccd6cb30deaf289bb7da",
  "Nissa, Who Shakes the World": "9f3645081f4c45600bf2ad2ea3f957827b7c81d492a211e1d53a039e4b4aa155",
  "Hulking Raptor": "5340ab02250ebf20fdd0585b1fee5c8612c7c6d9fe800d6c00a9f9e6e280826d",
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
