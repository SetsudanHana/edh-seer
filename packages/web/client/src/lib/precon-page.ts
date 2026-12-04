import type { AnalyzeResponse, DeckReport } from "../types.js";
import { primaryType } from "./deck-shape.js";
import { buildEngineModel } from "./engine-model.js";
import type { PreconSuggestionGroup } from "./precon-suggestions.js";
import { mainTheme } from "./main-theme.js";
import { buildOrbit } from "./orbit-model.js";
import { unpinnedOrbitData } from "./deck-orbit-data.js";
import { orbitMapModel } from "../next/orbit-map-model.js";
import type { RecordSource } from "./analysis-lookup.js";
import type { DeckOrbitData } from "@edh-seer/matcher/orbit-data";

/** WHAT A PRECON PAGE SHOWS (Precon mockup, 2026-09-27), computed once per static build from the
 *  deck's own report and written beside the card shards: the page reads this, never the engine,
 *  so a crawler and a reader see the same page. Card NAMES only --
 *  no rules text (the site publishes its derivation, not the cards), and never a price. */
export interface PreconPage {
  slug: string;
  name: string;
  setCode: string;
  setName: string;
  releaseDate: string | null;
  commanders: string[];
  /** WUBRG letters. */
  identity: string[];
  theme: string | null;
  /** Cards the commander works with, as the commander's map counts them. */
  commanderLinks: number;
  /** THE COMMANDER'S MAP, as `OrbitMap` draws it (#1937): the deck's `OrbitData` built here by the adapter the report uses, with the plan the report infers when nothing is pinned. The page runs no analysis.
   *  Absent on a page built without the analysis's lookup (older builds, a fixture): the page then says the map is not available. */
  orbit?: DeckOrbitData;
  /** The list by type, lands last: names only. */
  decklist: { group: string; cards: { name: string; count: number }[] }[];
  /** CARDS THE PAGE NAMES THAT HAVE NO CARD PAGE (#1003 review: Godless Shrine, Plains, Command
   *  Tower 404'd). A card page exists only for a substantive card (`isSubstantive`), so a shock land
   *  or a basic is named here as text, never as a link to a 404. Written by `build-precons.mts`. */
  unpaged?: string[];
  /** THE SUGGESTION BLOCK (#1921): per job the deck holds, its cards with their edges and the cards not in the deck that share the job. Written by `build-precons.mts` from
   *  `StaticLookup.suggestionsFor`; absent on a page built from an artifact without `suggest-facts.json`. */
  suggestions?: PreconSuggestionGroup[];
  /** The report's own link for this list (`/#deck=…`), when the list fits in one. */
  report?: string;
}

const TYPE_GROUP: Record<string, string> = {
  creature: "Creatures", planeswalker: "Planeswalkers", battle: "Battles",
  instant: "Instants and sorceries", sorcery: "Instants and sorceries",
  artifact: "Artifacts and enchantments", enchantment: "Artifacts and enchantments",
};
const GROUP_ORDER = ["Creatures", "Planeswalkers", "Battles", "Instants and sorceries", "Artifacts and enchantments", "Other", "Lands"];

/** THE COMMANDER'S CARD IN THE MAP'S DATA: by the whole name or its front face (MTGJSON names a meld card with its partner), the first of `commanders` that is a card of the deck. */
export function commanderIdOf(orbit: DeckOrbitData, commanders: readonly string[]): string | undefined {
  for (const c of commanders) {
    const wanted = new Set([c, c.split(" // ")[0]!]);
    const id = Object.entries(orbit.cards).find(([, card]) => !card.isToken && wanted.has(card.name))?.[0];
    if (id !== undefined) return id;
  }
  return undefined;
}

/** The page, from the precon's report. `source` is the lookup that analysis used (`lookupOf(data)`): with it the page carries the map's data. */
export function preconPage(meta: Pick<PreconPage, "slug" | "name" | "setCode" | "setName" | "releaseDate" | "commanders">,
  data: AnalyzeResponse, source: RecordSource | null = null): PreconPage {
  const report: DeckReport = data.report;
  const graph = data.graph;
  const model = graph ? buildEngineModel(report, graph) : null;
  // BY THE WHOLE NAME OR ITS FRONT FACE: MTGJSON names a meld card with its partner
  // ("Gisela, the Broken Blade // Brisela, Voice of Nightmares"), the deck by the card it prints.
  const wanted = new Set(meta.commanders.flatMap((c) => [c, c.split(" // ")[0]!]));
  const commanderId = graph?.nodes.find((n) => !n.face && !n.isToken && (wanted.has(n.cardName ?? n.label) || wanted.has(n.label)))?.id;
  const orbit = model && commanderId ? buildOrbit(model, commanderId) : null;
  const mapData = source ? unpinnedOrbitData(data, source) : undefined;
  const mapId = mapData ? commanderIdOf(mapData, meta.commanders) : undefined;
  // THE LINE AND THE MAP CANNOT DISAGREE: with the map's data, the count is the one the map prints for its commander. CEILING: without it (no lookup) the count is the old graph's, which a page with no map can still say.
  const commanderLinks = mapData && mapId !== undefined ? (orbitMapModel(mapData, mapId)?.total ?? 0) : orbit ? orbit.direct : 0;
  const theme = mainTheme(report);
  const nodes = new Map((graph?.nodes ?? []).filter((n) => !n.face && !n.isToken).map((n) => [n.cardName ?? n.label, n]));
  const byGroup = new Map<string, { name: string; count: number }[]>();
  for (const c of report.cards) {
    if (c.face || c.isCommander) continue;
    const name = c.cardName ?? c.name;
    const t = nodes.get(name)?.types ?? [];
    const group = t.some((x) => x.toLowerCase() === "land") ? "Lands" : TYPE_GROUP[primaryType(t) ?? ""] ?? "Other";
    const list = byGroup.get(group) ?? [];
    if (!list.some((x) => x.name === name)) list.push({ name, count: nodes.get(name)?.copies ?? 1 });
    byGroup.set(group, list);
  }
  return {
    ...meta,
    identity: data.commanderColorIdentity ?? [],
    theme: theme?.name ?? null,
    commanderLinks,
    ...(mapData ? { orbit: mapData } : {}),
    decklist: GROUP_ORDER.filter((g) => byGroup.has(g)).map((g) => ({ group: g, cards: byGroup.get(g)!.sort((a, b) => a.name.localeCompare(b.name)) })),
  };
}
