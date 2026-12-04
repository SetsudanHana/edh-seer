import { analyzeDeckStructured } from "@edh-seer/matcher/analyze";
import type { DeckSource } from "@edh-seer/matcher/supply-demand-names";
import type { DeckCard, Hierarchy } from "@edh-seer/matcher/types";
import type { CardTags } from "@edh-seer/tagger";
import { SAMPLE } from "../fixtures.js";
import type { AnalyzeResponse } from "../types.js";
import type { RecordSource } from "../lib/analysis-lookup.js";

/** A DECK THE ANALYSIS REALLY RAN ON (#1939), for the supply-and-demand tests and the banned-word surface: hand-tagged cards through `analyzeDeckStructured`, so
 *  `report.deckMath.demand` is the engine's own, and a source that answers the lookups the browser's `StaticLookup` answers. */
const H: Hierarchy = { wizard: ["creature"], zombie: ["creature"] };
const me = { type: "creature", control: "you", token: null } as const;
const tagsOf = (name: string, abilities: CardTags["abilities"]): CardTags => ({
  oracleId: name, schemaVersion: 1, promptVersion: 1, model: "t",
  characteristics: { types: ["creature"], subtypes: [], colors: [], identity: [], cmc: 1, power: null, toughness: null, token: false, keywords: [] },
  abilities,
});
const dc = (name: string, abilities: CardTags["abilities"]): DeckCard => ({ card: { name, typeLine: "Creature", oracleText: "", keywords: [], colors: [], manaValue: 1 } as never, tags: tagsOf(name, abilities) });
const payoff = (name: string) => dc(name, [{ kind: "triggered", trigger: { verbs: ["dies"], subject: me }, effect: { kind: "lifegain" } }]);
const outlet = (name: string) => dc(name, [{ kind: "activated", effect: { kind: "sacrifice", subject: me }, emits: [{ verb: "dies", subject: me }] }]);
const watcher = (name: string) => dc(name, [{ kind: "triggered", trigger: { verbs: ["enters"], subject: { ...me, token: true } }, effect: { kind: "lifegain" } }]);
const listener = (name: string, verb: string) => dc(name, [{ kind: "triggered", trigger: { verbs: [verb as never], subject: me }, effect: { kind: "lifegain" } }]);
const selfEtb = (name: string, type = "artifact", self = true) => dc(name, [{ kind: "triggered", trigger: { verbs: ["enters"], subject: self ? { type, self: true } : { type, control: "you", token: null } }, effect: { kind: "lifegain" } } as never]);
const maker = (name: string) => dc(name, [{ kind: "activated", effect: { kind: "token-generation", subject: { ...me, token: true } }, emits: [{ verb: "enters", subject: { ...me, token: true } }] }]);

export const SD_COMMANDER = "Skull Marshal";
export const SD_CARDS: DeckCard[] = [
  outlet(SD_COMMANDER), payoff("Grave Pilferer"), payoff("Grave Pilferer"), payoff("Bone Reader"), outlet("Pit Altar"), maker("Bone Maker"), watcher("Token Watcher"), selfEtb("Own Entry A"), selfEtb("Own Entry B"), selfEtb("Mixed Own A", "enchantment"), selfEtb("Mixed Own B", "enchantment"), selfEtb("Mixed Watcher", "enchantment", false), listener("Raid Singer", "attacks"), listener("Card Hoarder", "draw"), listener("Spell Chanter", "cast"),
  ...Array.from({ length: 9 }, (_, i) => dc(`Plain Bear ${i}`, [])),
];
const report = analyzeDeckStructured(SD_CARDS, [SD_COMMANDER], H);
const node = (id: string) => ({ id, label: id, copies: 1, types: ["creature"], subtypes: [], supertypes: [], colors: [], cmc: 1 });
export const SD_DECK = {
  ...SAMPLE,
  report,
  graph: { ...SAMPLE.graph, nodes: [...new Set(SD_CARDS.map((c) => c.card.name))].map(node) },
} as unknown as AnalyzeResponse;
export const SD_HIERARCHY = H;

/** The lookups `StaticLookup` answers, from the same hand-tagged cards. */
export const SD_SOURCE: RecordSource & DeckSource = {
  readStateOf: (n) => (n.startsWith("bone") ? "model-read" : n.startsWith("plain") ? "unread" : "grammar-read"),
  findByName: async (n) => {
    const c = SD_CARDS.find((x) => x.card.name.toLowerCase() === n);
    return c ? ({ _id: c.card.name, name: c.card.name, typeLine: "Creature", oracleText: "", keywords: [], colors: [], manaValue: 1 } as never) : null;
  },
  findOne: async (id) => SD_CARDS.find((x) => x.card.name === id)?.tags ?? null,
};
