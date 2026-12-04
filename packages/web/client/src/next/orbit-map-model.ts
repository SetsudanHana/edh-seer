import { normalizeName } from "@edh-seer/data/names";
import { orbitData, focusView, verifiedEdges, OTHER_GROUP, type DeckOrbitData, type OrbitData, type OrbitRead, type OrbitEdge } from "@edh-seer/matcher/orbit-data";
import type { Plan } from "@edh-seer/matcher/on-plan";
import type { AnalyzeResponse } from "../types.js";
import type { RecordSource } from "../lib/analysis-lookup.js";
import type { EngineCard, Link } from "../lib/engine-model.js";
import type { OrbitModel, OrbitPartner, OrbitSector } from "../lib/orbit-model.js";
import type { MapPartner, PartnerLook } from "../components/Constellation.js";

/** WHAT THE NEW MAP DRAWS, FROM `OrbitData` ALONE (#1931). A card's judged strength and a pair's never enter: widths are the pair's edge count in three steps,
 *  the named partners are picked round-robin over the groups in `focusView` order, and the marks are the least-read of a pair's edges. */

/** `OrbitData` built the way the other sections of the new report build theirs. */
export function orbitDataOf(data: AnalyzeResponse, source: RecordSource | null, plan: Plan | null): DeckOrbitData {
  return orbitData({
    report: data.report, graph: data.graph, plan,
    readStateOf: (n) => source?.readStateOf(normalizeName(n)),
    effectKindsOf: (n) => (source?.effectKindsOf ? source.effectKindsOf(normalizeName(n)) : []),
  });
}

export const OTHER_NAME = "Other pairings";
const OTHER_HUE = "#6b5f7d";
/** Stroke widths for the three edge-count steps: 1, 2, 3 or more. */
export const WIDTH_STEPS = [1.6, 2.8, 4.2] as const;
export const widthStep = (edges: number): 1 | 2 | 3 => (edges >= 3 ? 3 : edges === 2 ? 2 : 1);
const RANK: Record<OrbitRead, number> = { unread: 0, model: 1, grammar: 2 };
export const leastRead = (reads: readonly OrbitRead[]): OrbitRead => reads.reduce((m, x) => (RANK[x] < RANK[m] ? x : m), "grammar" as OrbitRead);

/** `edges` are those with a sentence here (the pairing edge among them); `unseen` more verified ones have none; `verified` counts both, never the pairing edge. */
export interface MapPartnerInfo { id: string; group: string; edges: OrbitEdge[]; unseen: number; verified: number; step: 1 | 2 | 3; mark: OrbitRead; onPlan: boolean }
export interface OrbitMapModel {
  orbit: OrbitModel;
  /** Every partner of the focus in `focusView` order (groups, then partners within), by id. */
  partners: Map<string, MapPartnerInfo>;
  look: PartnerLook;
  /** The picker: round-robin across the groups, up to `cap`. */
  pick: (o: OrbitModel, cap: number) => MapPartner[];
  /** `named` is the picks (a leading pair among them); `total` counts the verified partners only, which the pair is not. */
  named: (cap: number) => { named: string[]; total: number };
  total: number;
  /** The partners that are a pairing, not a verified edge: drawn, never counted. */
  lead: ReadonlySet<string>;
}

// The drawing engine reads no strength field; none is set.
const cardOf = (data: OrbitData, id: string): EngineCard => {
  const c = data.cards[id]!;
  return {
    id, name: c.name, typeLine: c.typeLine, text: "", ...(c.art !== undefined ? { art: c.art } : {}), ...(c.image !== undefined ? { image: c.image } : {}), isToken: c.isToken, isCommander: c.isCommander, isLand: c.isLand,
    isFace: false, roles: [], manaCost: "", physical: c.name,
  } as unknown as EngineCard;
};

/** Every node of the deck as a card the drawing engine can place, by id; stable across focus changes so the map keeps its places. */
export const engineCardsOf = (data: OrbitData): Map<string, EngineCard> => new Map(Object.keys(data.cards).map((id) => [id, cardOf(data, id)] as const));

/** The names the map names, round-robin: one from each group in turn, each group's partners in `focusView` order, up to `cap`. Total: the same for any input order. */
export function pickRoundRobin(groups: readonly { partners: readonly { id: string }[] }[], cap: number): string[] {
  const out: string[] = [];
  for (let i = 0; out.length < cap; i++) {
    let any = false;
    for (const g of groups) {
      const p = g.partners[i];
      if (p === undefined) continue;
      any = true;
      if (out.length < cap) out.push(p.id);
    }
    if (!any) break;
  }
  return out;
}

export function orbitMapModel(data: OrbitData, focusId: string): OrbitMapModel | null {
  if (data.cards[focusId] === undefined) return null;
  const fv = focusView(data, focusId);
  const pairOf = new Map<string, OrbitData["pairs"][number]>();
  for (const p of data.pairs) if (p.a === focusId || p.b === focusId) pairOf.set(p.a === focusId ? p.b : p.a, p);
  const hueOf = new Map(data.groups.map((g) => [g.key, g] as const));

  const partners = new Map<string, MapPartnerInfo>();
  const sectors: OrbitSector[] = [];
  for (const g of fv.groups) {
    const meta = hueOf.get(g.key);
    const list: OrbitPartner[] = [];
    for (const fp of g.partners) {
      const pair = pairOf.get(fp.id)!;
      partners.set(fp.id, {
        id: fp.id, group: g.key, edges: pair.edges, unseen: pair.unseen ?? 0, verified: verifiedEdges(pair), step: widthStep(verifiedEdges(pair)),
        // The line's glyph is the least-read of the edges whose read is known; a pair of the pairing edge alone takes that edge's.
        mark: leastRead((pair.edges.some((e) => e.lead !== true) ? pair.edges.filter((e) => e.lead !== true) : pair.edges).map((e) => e.read)),
        onPlan: pair.edges.some((e) => e.lead !== true && e.onPlan === true),
      });
      const links: Link[] = pair.edges.map((e) => ({ from: e.from, to: e.to, tag: e.tag, text: e.text, repeat: e.repeat ?? "triggered" }));
      list.push({ card: cardOf(data, fp.id), links, // a source with no repeat class draws no one-shot dash
      once: data.capabilities.repeat && pair.edges.length > 0 && pair.edges.every((e) => e.repeat === "oneshot"), strength: 0 });
    }
    sectors.push({ key: g.key, name: meta?.name ?? OTHER_NAME, hue: g.key === OTHER_GROUP || !meta ? OTHER_HUE : meta.hue, partners: list });
  }
  const orbit: OrbitModel = {
    focus: cardOf(data, focusId), sectors, direct: fv.partners.cards, directTokens: fv.partners.tokens, near: [], through: [], far: [], farLands: 0,
  };
  const lead = new Set(data.pairs.filter((p) => verifiedEdges(p) === 0).map((p) => (p.a === focusId ? p.b : p.a)));
  const total = partners.size - [...lead].filter((id) => partners.has(id)).length;
  const named = (cap: number) => ({ named: pickRoundRobin(fv.groups, cap), total });
  const pick = (o: OrbitModel, cap: number): MapPartner[] => {
    const byId = new Map(o.sectors.flatMap((s) => s.partners.map((p) => [p.card.id, { p, hue: s.hue }] as const)));
    return pickRoundRobin(fv.groups, cap).map((id) => byId.get(id)!);
  };
  const look: PartnerLook = {
    widthOf: (id) => WIDTH_STEPS[partners.get(id)!.step - 1]!,
    markOf: (id) => partners.get(id)!.mark,
    onPlanOf: (id) => partners.get(id)!.onPlan,
  };
  return { orbit, partners, look, pick, named, total, lead };
}
