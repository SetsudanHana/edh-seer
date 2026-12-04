import { analyzeDeckStructured } from "@edh-seer/matcher/analyze";
import type { DeckSource } from "@edh-seer/matcher/supply-demand-names";
import type { DeckCard } from "@edh-seer/matcher/types";
import { normalizeName } from "@edh-seer/data/names";
import fixtures from "../../../../matcher/src/similar.fixtures.json" with { type: "json" };
import { SAMPLE } from "../fixtures.js";
import type { AnalyzeResponse } from "../types.js";
import type { RecordSource } from "../lib/analysis-lookup.js";

/** A DECK THE ANALYSIS REALLY RAN ON (#1941), from the real tagged fixtures `similar.ts` is tested on: Impact Tremors, Witty Roastmaster (its own damage, same job),
 *  Blood Artist and Zulaport Cutthroat (each drains on a death), Sol Ring and Swords to Plowshares (no job the others share), Corpse Knight (drain on a creature entering). */
type Fx = { card: Record<string, unknown> & { name: string }; tags: { oracleId: string } };
const FX = fixtures as unknown as Record<string, Fx>;
export const SIM_NAMES = ["Impact Tremors", "Witty Roastmaster", "Corpse Knight", "Blood Artist", "Zulaport Cutthroat", "Sol Ring", "Swords to Plowshares"];
export const SIM_COMMANDER = "Impact Tremors";
const cards: DeckCard[] = SIM_NAMES.map((n) => ({ card: FX[n]!.card as never, tags: FX[n]!.tags as never }));
const report = analyzeDeckStructured(cards, [SIM_COMMANDER]);
const node = (id: string) => ({ id, label: id, copies: 1, types: ["creature"], subtypes: [], supertypes: [], colors: [], cmc: 1 });
export const SIM_DECK = {
  ...SAMPLE, report, commanderColorIdentity: ["R", "W", "B"],
  graph: { ...SAMPLE.graph, nodes: SIM_NAMES.map(node) },
} as unknown as AnalyzeResponse;

export const SIM_SOURCE: RecordSource & DeckSource = {
  readStateOf: (n) => (n === "sol ring" ? "unread" : "grammar-read"),
  findByName: async (n) => {
    const name = SIM_NAMES.find((x) => normalizeName(x) === n);
    return name ? ({ _id: FX[name]!.tags.oracleId, ...FX[name]!.card } as never) : null;
  },
  findOne: async (id) => (SIM_NAMES.map((n) => FX[n]!).find((f) => f.tags.oracleId === id)?.tags ?? null) as never,
};
