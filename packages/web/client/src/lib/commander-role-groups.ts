import { ROLE_PARENTS } from "@edh-seer/matcher/role-parents";
import { KIND_KEYS, type CommanderRolesWire, type GroupId, type KindKey } from "@edh-seer/matcher/commander-roles";
import { commanderEdges } from "./card-edges.js";

/** THE COMMANDER PAGE'S ROLE GROUPS (#1913): the words, and ONE VIEW-MODEL both readers print.
 *
 *  The served HTML (`rolesHtml` in `inject.ts`, inside a Cloudflare Function) and the React page (`CommanderRoles.tsx`) are both written from `roleGroupViews`, so the groups, their
 *  counts and their order cannot differ between them. Imports nothing but two leaves and `card-edges.ts`: a Function's tsconfig has no node types.
 *
 *  THE WORD "EDGES" FOLLOWS A NUMBER ONLY WHEN THE NUMBER IS ONE (the ban test's wording rule): the distinct reason tags of the commander's matrix cell with the card.
 *  A group's total is a count of CARDS that fill a role, never of edges. No verdict word, and no claim larger than the edges: a card is listed because it has an edge. */

export const ROLES_HEADING = "Cards with an edge, by role";
const EDGE_IS = "An edge is a link our rules read in two cards' text: one makes something happen that the other cares about.";
/** The glossary under the block's heading. For two commanders (`?with=`) it says whose edges, and that the count ADDS the two commanders' counts (#1907's contract), so a kind of edge both share counts twice. */
export const rolesGlossary = (commanders: number): string => commanders > 1
  ? `${EDGE_IS} Each group lists the cards in this deck's colours that fill the role and have at least one edge with these commanders, most edges first. `
    + "The count beside a card adds the edges it has with each commander, so a kind of edge both share counts twice."
  : `${EDGE_IS} Each group lists the cards in this deck's colours that fill the role and have at least one edge with this commander, most edges first. `
    + "The count beside a card is how many different kinds of edge join the two.";
export const STRATEGY_HEADING = "Edges on its plan";
/** THE STRATEGY GROUP NAMES ITS PLAN ITSELF: the commander's `planTags`, in player words (`rg.plan`, from the engine's `tagName`), never "the themes listed above" (the plan is not the authored themes list). Under a pair, the union of both. */
export const strategyGlossary = (plan: readonly string[], commanders: number): string =>
  `${plan.length === 0 ? "" : commanders > 1 ? `Their plan, both commanders' plans together: ${plan.join(", ")}. ` : `Its plan: ${plan.join(", ")}. `}`
  + "An edge is on plan when its kind serves one of these themes. The on-plan count is part of the edge count, never added to it.";
/** Under a kind group: what it is a part of, and why it has no search link of its own. */
export const KIND_NOTE = "Interaction cards of this kind, not repeated in Interaction above.";
export const ROLES_NAV_LABEL = "Jump to a group";

const plural = (n: number, one: string, many: string): string => (n === 1 ? one : many);
const num = (n: number): string => n.toLocaleString("en-US");

/** What the cards of a role are called in the link's text. */
const NOUN: Record<string, string> = { consistency: "card advantage", ramp: "ramp", interaction: "interaction", boardWipes: "board wipe" };
const KIND_LABEL: Record<KindKey, string> = { theft: "theft", fog: "fog", bounce: "bounce", phasing: "phasing" };
const PARENT_NAME = new Map<string, string>(ROLE_PARENTS.map((p) => [p.key, p.name]));

/** A JOB'S LABEL, the one the commander page's groups and the precon page's suggestion block both print ("Interaction: bounce" for a kind). */
export const jobLabel = (id: GroupId): string =>
  (KIND_KEYS as readonly string[]).includes(id) ? `${PARENT_NAME.get("interaction")}: ${KIND_LABEL[id as KindKey]}` : PARENT_NAME.get(id) ?? id;

export interface RoleRowView { name: string; slug: string; text: string }
export interface RoleGroupView {
  id: string;
  /** The DOM id, and the chip's target. */
  anchor: string;
  label: string;
  /** "204 cards fill this role in these colours"; `null` on a kind group, which has no total. */
  totalLine: string | null;
  /** A sentence under the label: the strategy group's plan, or a kind group's note. */
  note: string | null;
  /** "10 of 143 cards with an edge, most edges first"; `null` where no card has an edge. */
  listLine: string | null;
  /** The search for the whole role in these colours; `null` on a kind group, and where the role has no card. */
  link: { href: string; text: string } | null;
  rows: RoleRowView[];
}
export interface RoleGroupViews { groups: RoleGroupView[]; strategy: RoleGroupView | null; chips: { anchor: string; label: string }[] }

/** "10 of 143 cards with an edge, most edges first" when the cap cut the list, "7 cards with an edge, most edges first" when it is whole. */
export const listLine = (n: number, shown: number, suffix = "with an edge"): string =>
  `${shown < n ? `${num(shown)} of ${num(n)} cards` : `${num(n)} ${plural(n, "card", "cards")}`} ${suffix}, most edges first`;
export const totalLine = (total: number): string => `${num(total)} ${plural(total, "card fills", "cards fill")} this role in these colours`;
/** A strategy row: its edges, and how many of them are on plan. Never the second without the first. */
export const planRowText = (edges: number, onPlan: number): string => `${commanderEdges(edges)}, ${num(onPlan)} on plan`;

/** The role search for a parent in the deck's colours: any of its leaf roles (`fany`, one leaf is `f`), `colors=C` for a colourless deck (the search's own spelling). */
export function roleSearchHref(key: string, identity: readonly string[]): string {
  const leaves = ROLE_PARENTS.find((p) => p.key === key)?.leaves ?? [];
  const params = new URLSearchParams();
  for (const leaf of leaves) params.append(leaves.length === 1 ? "f" : "fany", `r:${leaf}`);
  params.set("colors", identity.length > 0 ? identity.join("") : "C");
  return `/cards?${params.toString()}`;
}

/** THE VIEW-MODEL. `identity` is the deck's actual identity (the commander's own, plus a partner's or a chosen colour). */
export function roleGroupViews(rg: CommanderRolesWire, identity: readonly string[], commanders = 1): RoleGroupViews {
  const pair = commanders > 1;
  const groups = rg.g.map((g): RoleGroupView => {
    const isKind = g.total === null;
    const label = jobLabel(g.id as GroupId);
    return {
      id: g.id, anchor: `roles-${g.id}`, label, note: isKind ? KIND_NOTE : null,
      totalLine: isKind ? null : totalLine(g.total!),
      listLine: g.n > 0 ? listLine(g.n, g.rows.length, pair ? "with an edge to these commanders" : "with an edge") : null,
      link: !isKind && g.total! > 0 ? { href: roleSearchHref(g.id, identity), text: `Search ${num(g.total!)} ${NOUN[g.id] ?? g.id} ${plural(g.total!, "card", "cards")} in these colours` } : null,
      rows: g.rows.map(([name, slug, edges]) => ({ name, slug, text: commanderEdges(edges) })),
    };
  });
  const strategy: RoleGroupView | null = rg.s.n > 0 ? {
    id: "plan", anchor: "roles-plan", label: STRATEGY_HEADING, note: strategyGlossary(rg.plan ?? [], commanders), totalLine: null, link: null,
    listLine: listLine(rg.s.n, rg.s.r.length, pair ? "with an edge to these commanders on their plan" : "with an edge on its plan"),
    rows: rg.s.r.map(([name, slug, edges, onPlan]) => ({ name, slug, text: planRowText(edges, onPlan) })),
  } : null;
  return { groups, strategy, chips: [...groups, ...(strategy ? [strategy] : [])].map((g) => ({ anchor: g.anchor, label: g.label })) };
}
