import type { DeckSource } from "@edh-seer/matcher/supply-demand-names";
import type { CardDoc } from "@edh-seer/data/docs";
import { normalizeName } from "@edh-seer/data/names";
import type { CardTags } from "@edh-seer/tagger";
import { SAMPLE } from "../fixtures.js";
import type { AnalyzeResponse } from "../types.js";
import type { RecordSource } from "../lib/analysis-lookup.js";

/** A THREE-COLOUR DECK FOR THE COLOUR SOURCES SECTION (#1954), hand-built so every block the section can print is in it: three colours with sources and demand, a fixer, two to four colour gold costs
 *  (computed, and not computed), a source the engine could not read, a card in several copies, and a deck whose library is under 7 cards. The cards are as the lookup holds them: a document and its tags. */
/** A free `{T}: Add` line and the tags that carry it: the shape `mana-test-support` builds, kept here because that module pulls in the tagger's whole index, which reads files and is no part of a browser bundle. */
const FREE_TAP = { mana: 0, tap: true, sacrificeSelf: false, sacrificeOther: false, life: 0, counters: null, tapOther: false, loyalty: null, consumes: [], other: [] };
const mkLine = (over: Record<string, unknown> = {}) => ({
  face: 0, source: "activated", repeats: "per-cycle", cost: FREE_TAP, colours: [], colourless: 0, anyColour: null,
  amount: { fixed: 1, scales: null }, net: 1, unread: false, gate: null, restriction: null, timing: "now", producesToken: null, trigger: null, ...over,
});
const tapFor = (colours: readonly string[]) => {
  const wubrg = colours.filter((c) => c !== "C");
  return mkLine({ colours: wubrg, colourless: colours.includes("C") ? 1 : 0 });
};
const BLANK = { types: [], subtypes: [], supertypes: [], keywords: [], colors: [], identity: [], cmc: 0, power: null, toughness: null, token: false };
const manaTags = (lines: unknown[]): CardTags => ({ oracleId: "test", schemaVersion: 0, promptVersion: 0, model: "test", characteristics: BLANK, abilities: [], manaLines: lines }) as unknown as CardTags;

interface Spec { name: string; type: string; cost?: string; mv: number; produces?: string[]; tags?: CardTags; copies?: number; identity?: string[] }
const land = (name: string, produces: string[], copies: number): Spec => ({ name, type: "Basic Land", mv: 0, produces, tags: manaTags([tapFor(produces)]), copies });
const rock = (name: string, produces: string[], mv: number): Spec => ({ name, type: "Artifact", cost: `{${mv}}`, mv, produces, tags: manaTags([tapFor(produces)]) });
const spell = (name: string, cost: string, mv: number, copies = 1): Spec => ({ name, type: "Sorcery", cost, mv, copies });
const fixer = (name: string, mv: number, colours: string[] = ["U", "R", "G"]): Spec => ({ name, type: "Enchantment", cost: `{${mv}}`, mv, tags: { ...manaTags([]), staticFixer: { covers: "lands", colours } } as unknown as CardTags });

export const CS_COMMANDER = "Prism Warden";
const SPECS: Spec[] = [
  { name: CS_COMMANDER, type: "Legendary Creature", cost: "{1}{U}{R}{G}", mv: 4, identity: ["U", "R", "G"] },
  land("Forest", ["G"], 12), land("Island", ["U"], 9), land("Mountain", ["R"], 5),
  rock("Sol Ring", ["C"], 1), rock("Blue Signet", ["U", "G"], 2),
  // Rocks of rising mana value, so S climbs on consecutive turns (a turn that differs from the one before AND the one after).
  rock("Azure Rock", ["U"], 3), rock("Cobalt Rock", ["U"], 4), rock("Moss Rock", ["G"], 3), rock("Fern Rock", ["G"], 4),
  { name: "Odd Land", type: "Land", mv: 0, tags: manaTags([mkLine({ unread: true, cost: FREE_TAP })]) },
  fixer("Pulse Ring", 3), fixer("Verdant Mantle", 2, ["G"]),
  spell("Mind Sculpt", "{U}{U}", 2), spell("Wild Growth", "{2}{G}{G}", 4), spell("Ember Strike", "{1}{R}", 2, 2),
  spell("Gold Duo", "{G}{U}", 2), spell("Gold Trio", "{U}{R}{G}", 3), spell("Four Hues", "{W}{U}{B}{G}", 4),
  ...Array.from({ length: 8 }, (_, i) => spell(`Filler ${i}`, "{1}", 1)),
];

const docOf = (s: Spec): CardDoc => ({
  _id: s.name, name: s.name, typeLine: s.type, oracleText: "", keywords: [], colors: [], manaValue: s.mv, colorIdentity: s.identity ?? [],
  ...(s.cost ? { manaCost: s.cost } : {}), ...(s.produces ? { producedMana: s.produces } : {}),
} as unknown as CardDoc);

const sourceOf = (specs: readonly Spec[]): RecordSource & DeckSource => ({
  readStateOf: (n) => (n === "odd land" ? "unread" : n.startsWith("filler") ? "model-read" : "grammar-read"),
  findByName: async (n) => { const s = specs.find((x) => normalizeName(x.name) === n); return s ? docOf(s) : null; },
  findOne: async (id) => specs.find((x) => x.name === id)?.tags ?? null,
});
const deckOf = (specs: readonly Spec[], identity: string[]): AnalyzeResponse => {
  const template = SAMPLE.report.cards[1]!;
  return {
    ...SAMPLE, commanderColorIdentity: identity,
    report: {
      ...SAMPLE.report,
      cards: specs.map((s) => ({ ...template, name: s.name, isCommander: s.name === CS_COMMANDER, topPartners: [] })),
      quantities: Object.fromEntries(specs.map((s) => [s.name, s.copies ?? 1])),
    },
  } as unknown as AnalyzeResponse;
};

export const CS_SPECS = SPECS;
export const CS_DECK = deckOf(SPECS, ["U", "R", "G"]);
export const CS_SOURCE = sourceOf(SPECS);
/** The cards by name, as `buildDeckCards` would be given them: one per copy, in report order. */
export const csNames = (specs: readonly Spec[] = SPECS): string[] => specs.flatMap((s) => Array.from({ length: s.copies ?? 1 }, () => s.name));

/** A deck whose library is under 7 cards, with no fixer and no gold. */
const TINY_SPECS: Spec[] = [SPECS[0]!, land("Island", ["U"], 2), spell("Mind Sculpt", "{U}{U}", 2), spell("Filler 0", "{1}", 1)];
export const CS_TINY = deckOf(TINY_SPECS, ["U"]);
export const CS_TINY_SOURCE = sourceOf(TINY_SPECS);
/** A mono-colour deck: no gold block. */
const MONO_SPECS: Spec[] = [{ ...SPECS[0]!, cost: "{1}{U}", identity: ["U"] }, land("Island", ["U"], 14), spell("Mind Sculpt", "{U}{U}", 2, 3), ...Array.from({ length: 8 }, (_, i) => spell(`Filler ${i}`, "{1}", 1))];
export const CS_MONO = deckOf(MONO_SPECS, ["U"]);
export const CS_MONO_SOURCE = sourceOf(MONO_SPECS);

/** A five-colour deck of 100 cards: every block, a fixer that grants all five, and gold costs of two to five colours. */
const FIVE_SPECS: Spec[] = [
  { name: CS_COMMANDER, type: "Legendary Creature", cost: "{W}{U}{B}{R}{G}", mv: 5, identity: ["W", "U", "B", "R", "G"] },
  land("Plains", ["W"], 8), land("Island", ["U"], 8), land("Swamp", ["B"], 7), land("Mountain", ["R"], 7), land("Forest", ["G"], 8),
  rock("Sol Ring", ["C"], 1), rock("Arcane Signet", ["W", "U", "B", "R", "G"], 2), rock("Azure Rock", ["U"], 3), rock("Crimson Rock", ["R"], 3),
  { ...fixer("Prismatic Omen", 3), tags: { ...manaTags([]), staticFixer: { covers: "lands", colours: ["W", "U", "B", "R", "G"] } } as unknown as CardTags },
  spell("White Knight", "{1}{W}{W}", 3), spell("Mind Sculpt", "{U}{U}", 2), spell("Grave Tithe", "{2}{B}", 3, 2), spell("Ember Strike", "{1}{R}", 2, 2), spell("Wild Growth", "{2}{G}{G}", 4),
  spell("Dawn Duo", "{W}{U}", 2), spell("Dusk Duo", "{B}{R}", 2), spell("Gold Trio", "{U}{R}{G}", 3), spell("Gold Late", "{4}{W}{B}{G}", 7), spell("Four Hues", "{W}{U}{B}{G}", 4), spell("Rainbow Wrath", "{W}{U}{B}{R}{G}", 5),
  ...Array.from({ length: 26 }, (_, i) => spell(`Filler ${i}`, "{1}", 1)),
];
export const CS_FIVE = deckOf(FIVE_SPECS, ["W", "U", "B", "R", "G"]);
export const CS_FIVE_SOURCE = sourceOf(FIVE_SPECS);
