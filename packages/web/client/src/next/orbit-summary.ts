import { focusView, type OrbitData } from "@edh-seer/matcher/orbit-data";

/** THE MIDDLE CARD IN WORDS (#1931 G4): counts and names only, no ranking, no verdict. Pure. */
const ROLE_LABEL: Record<string, string> = { land: "land", tax: "tax", "win-game": "win the game", "extra-turn": "extra turn", "extra-phase": "extra phase" };
const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export interface FarGroups { role: string[]; unread: string[]; read: string[] }
export interface MapSummary {
  /** "{Name}: N edges with M cards (and T tokens). K on plan." or the zero sentence. */
  sentence: string;
  /** For a card with no edges: "Role by design: tax", "Unread", or null for a read card. */
  group: string | null;
  /** Deck cards (ids) one partner away from a partner, sorted by name. */
  twoSteps: string[];
  /** The remaining deck cards (ids), in the three groups, each sorted by name. */
  far: FarGroups;
}

export const twoStepsText = (n: number): string => `${plural(n, "card")} ${n === 1 ? "is" : "are"} two steps away.`;
export const farText = (n: number): string => `${plural(n, "card")} ${n === 1 ? "is" : "are"} more than two steps away.`;

export function summaryOf(data: OrbitData, focusId: string): MapSummary {
  const fv = focusView(data, focusId);
  const name = data.cards[focusId]?.name ?? focusId;
  const partners = new Set(fv.groups.flatMap((g) => g.partners.map((p) => p.id)));
  const t = data.threeGroup;
  let sentence: string;
  let group: string | null = null;
  if (fv.edges === 0) {
    sentence = `${name}: 0 edges with the other cards in this deck.`;
    const roles = t.role.roles.filter((r) => r.cards.some((c) => c.name === focusId)).map((r) => ROLE_LABEL[r.role] ?? r.role);
    if (roles.length > 0) group = `Role by design: ${roles.join(", ")}`;
    else if (t.unread.cards.some((c) => c.name === focusId) || data.cards[focusId]?.read === "unread") group = "Unread";
  } else {
    const tokens = fv.partners.tokens > 0 ? ` and ${plural(fv.partners.tokens, "token")}` : "";
    const plan = fv.onPlan !== undefined ? ` ${fv.onPlan} on plan.` : "";
    sentence = `${name}: ${plural(fv.edges, "edge")} with ${plural(fv.partners.cards, "card")}${tokens}.${plan}`;
  }

  const neighbours = new Map<string, Set<string>>();
  for (const p of data.pairs) {
    (neighbours.get(p.a) ?? neighbours.set(p.a, new Set()).get(p.a)!).add(p.b);
    (neighbours.get(p.b) ?? neighbours.set(p.b, new Set()).get(p.b)!).add(p.a);
  }
  const two = new Set<string>();
  for (const via of partners) for (const id of neighbours.get(via) ?? []) {
    if (id !== focusId && !partners.has(id) && data.cards[id] && !data.cards[id]!.isToken) two.add(id);
  }
  const byName = (a: string, b: string) => cmp(data.cards[a]!.name, data.cards[b]!.name) || cmp(a, b);
  const rest = Object.keys(data.cards).filter((id) => !data.cards[id]!.isToken && id !== focusId && !partners.has(id) && !two.has(id));
  const inRole = new Set(t.role.cards.map((c) => c.name)), inUnread = new Set(t.unread.cards.map((c) => c.name));
  const far: FarGroups = { role: [], unread: [], read: [] };
  for (const id of rest) {
    // CEILING: a card the three groups do not list (the companion, outside the hundred) is placed by its own read state: unread, else read cards.
    if (inRole.has(id)) far.role.push(id);
    else if (inUnread.has(id) || (!t.all.some((c) => c.name === id) && data.cards[id]!.read === "unread")) far.unread.push(id);
    else far.read.push(id);
  }
  for (const l of [far.role, far.unread, far.read]) l.sort(byName);
  return { sentence, group, twoSteps: [...two].sort(byName), far };
}
