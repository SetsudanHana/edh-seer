/** THE DECK'S CARDS IN THREE GROUPS (#1927): the pure partition behind the new report's strip. Counts only: no ratio, no score, no blend of edges and on-plan.
 *
 *  THE PRECEDENCE IS FIXED, and every physical card (faces once, copies counted, the companion out) lands in exactly one group:
 *    1. UNREAD: the card's read state is `unread`, or it has none in this version of the data (counted apart, never placed elsewhere). So is a card with
 *       0 edges whose ability kinds are UNKNOWN (`effectKindsOf` gives `undefined`) and that is not a land: its role cannot be told, and it is never read as "no role".
 *       A land with 0 edges is a role either way, and a card with edges is a Read card either way (its role cannot change that).
 *    2. ROLE BY DESIGN: 0 edges, and it is a land or one of its abilities has an effect kind in `ROLE_NOT_SYNERGY` (the engine keeps those out of pairwise edges).
 *    3. READ CARDS: everyone else, binned by edge count; the hollow bar of a bin counts the cards whose ON-PLAN count falls in it.
 *
 *  A card's edges and on-plan are `cardCounts` of `deck-plan.ts`, the function the Plan table uses, so the two surfaces cannot disagree. */
import { cardCounts, type PlanGraph, type PlanReport } from "./deck-plan.js";
import { ROLE_NOT_SYNERGY } from "./edges.js";
import type { Plan } from "./on-plan.js";
import type { RecordRead } from "./record-read.js";

export interface GroupCard { name: string; copies: number; edges: number; onPlan: number | null }
export const BINS = [
  { id: "0", label: "0", lo: 0, hi: 0 }, { id: "1", label: "1", lo: 1, hi: 1 }, { id: "2", label: "2", lo: 2, hi: 2 },
  { id: "3-5", label: "3–5", lo: 3, hi: 5 }, { id: "6-10", label: "6–10", lo: 6, hi: 10 }, { id: "11+", label: "11+", lo: 11, hi: Infinity },
] as const;
export type BinId = (typeof BINS)[number]["id"];
/** The role chips, in the order they are shown: the land, then each engine role kind. */
export const ROLE_ORDER: readonly string[] = ["land", "tax", "win-game", "extra-turn", "extra-phase"];

export const binOf = (n: number): BinId => BINS.find((b) => n >= b.lo && n <= b.hi)!.id;

export interface RoleChip { role: string; count: number; cards: GroupCard[] }
export interface Bin { id: BinId; label: string; count: number; cards: GroupCard[]; /** Cards whose on-plan count falls here; `null` with no plan. */ onPlan: number | null; onPlanCards: GroupCard[] }
export interface ThreeGroups {
  /** Σ copies over the physical cards. */
  total: number;
  hasPlan: boolean;
  /** Every physical card once, deck order. */
  all: GroupCard[];
  unread: { count: number; cards: GroupCard[]; /** Of them, the cards with no read state at all (copies). */ noState: number; noStateCards: GroupCard[];
    /** Of them, the read cards with no edges whose ability kinds are not in this version of the data (copies). */ noKinds: number; noKindsCards: GroupCard[] };
  role: { count: number; cards: GroupCard[]; roles: RoleChip[] };
  read: { count: number; cards: GroupCard[]; bins: Bin[] };
}

const sum = (cs: readonly { copies: number }[]): number => cs.reduce((n, c) => n + c.copies, 0);

export function threeGroups(
  report: PlanReport,
  graph: PlanGraph,
  /** The census state of one physical card by name, or undefined when its record has none. */
  readStateOf: (name: string) => RecordRead | undefined,
  /** The effect kinds of the card's abilities; `undefined` when they are not known (never fetched, or no derived tags): unknown is not "none". */
  effectKindsOf: (name: string) => readonly string[] | undefined,
  plan: Plan | null,
): ThreeGroups {
  const all: GroupCard[] = [], lands = new Set<string>();
  for (const c of cardCounts(report, graph, plan).cards) {
    all.push({ name: c.name, copies: c.copies, edges: c.edges, onPlan: c.onPlan });
    if (c.land) lands.add(c.name);
  }
  const unread: GroupCard[] = [], noState: GroupCard[] = [], noKinds: GroupCard[] = [], role: GroupCard[] = [], read: GroupCard[] = [];
  const chips = new Map<string, GroupCard[]>(ROLE_ORDER.map((r) => [r, []]));
  for (const c of all) {
    const state = readStateOf(c.name);
    if (state === undefined) { unread.push(c); noState.push(c); continue; }
    if (state === "unread") { unread.push(c); continue; }
    const known = effectKindsOf(c.name);
    if (known === undefined && c.edges === 0 && !lands.has(c.name)) { unread.push(c); noKinds.push(c); continue; }
    const kinds = new Set((known ?? []).filter((k) => ROLE_NOT_SYNERGY.has(k)));
    const roles = [...(lands.has(c.name) ? ["land"] : []), ...kinds];
    if (c.edges === 0 && roles.length > 0) {
      role.push(c);
      for (const r of roles) (chips.get(r) ?? chips.set(r, []).get(r)!).push(c);
    } else read.push(c);
  }
  const hasPlan = plan !== null;
  const bins: Bin[] = BINS.map((b) => {
    const cards = read.filter((c) => binOf(c.edges) === b.id);
    const onPlanCards = hasPlan ? read.filter((c) => binOf(c.onPlan ?? 0) === b.id) : [];
    return { id: b.id, label: b.label, count: sum(cards), cards, onPlan: hasPlan ? sum(onPlanCards) : null, onPlanCards };
  });
  const order = [...ROLE_ORDER, ...[...chips.keys()].filter((k) => !ROLE_ORDER.includes(k))];
  return {
    total: sum(all), hasPlan, all,
    unread: { count: sum(unread), cards: unread, noState: sum(noState), noStateCards: noState, noKinds: sum(noKinds), noKindsCards: noKinds },
    role: { count: sum(role), cards: role, roles: order.map((r) => ({ role: r, count: sum(chips.get(r) ?? []), cards: chips.get(r) ?? [] })).filter((r) => r.cards.length > 0) },
    read: { count: sum(read), cards: read, bins },
  };
}
