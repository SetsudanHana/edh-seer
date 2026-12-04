import { ComboIndex } from "@edh-seer/engine";
import { analyzeDeckStructured } from "@edh-seer/matcher/analyze";
import type { ComboDoc } from "@edh-seer/data/docs";
import { SD_CARDS, SD_COMMANDER, SD_DECK, SD_HIERARCHY, SD_SOURCE } from "./supply-demand-fixture.js";

/** A DECK WITH COMBOS (#1943): the supply-and-demand deck, Spellbook-shaped combos over it (complete, one short, off-colour, banned, unreadable), and a source that answers them. */
const rec = (name: string, over: Record<string, unknown> = {}) => ({ _id: name, name, colorIdentity: [], legalities: { commander: "legal" }, ...over });
export const COMBO_DOCS: ComboDoc[] = [
  { _id: "1", cards: ["Bone Maker", "Pit Altar"], result: "Infinite creatures" },
  { _id: "2", cards: ["Bone Reader", "Pit Altar", "Skull Marshal"], result: "Infinite life", requires: ["Creature with undying"] },
  { _id: "3", cards: ["Pit Altar", "Sol Ring"], result: "Infinite mana" },
  { _id: "4", cards: ["Bone Maker", "Sol Ring", "Pit Altar"], result: "Infinite mana, twice" },
  { _id: "5", cards: ["Bone Maker", "Green Guy"], result: "Green loop" },
  { _id: "6", cards: ["Bone Maker", "Cursed Guy"], result: "Banned loop" },
  { _id: "7", cards: ["Bone Maker", "Ghost Guy"], result: "Unread loop" },
  { _id: "8", cards: ["Bone Maker", "Playtest Guy"], result: "Playtest loop" },
];
const RECORDS = { "sol ring": rec("Sol Ring"), "green guy": rec("Green Guy", { colorIdentity: ["G"] }), "cursed guy": rec("Cursed Guy", { legalities: { commander: "banned" } }), "playtest guy": rec("Playtest Guy", { legalities: { commander: "legal" } }) };
export const fetched: string[][] = [];
export const CB_SOURCE = {
  ...SD_SOURCE,
  allCombos: async () => COMBO_DOCS,
  prefetch: async (names: string[]) => { fetched.push(names); },
  findByName: async (n: string) => (RECORDS as unknown as Record<string, never>)[n] ?? SD_SOURCE.findByName(n),
};
export const CB_DECK = {
  ...SD_DECK,
  commanderColorIdentity: ["R"],
  report: analyzeDeckStructured(SD_CARDS, [SD_COMMANDER], SD_HIERARCHY, undefined, new ComboIndex(COMBO_DOCS.map((c) => ({ cards: c.cards, result: c.result })))),
} as typeof SD_DECK;
