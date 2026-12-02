/** THE COMMANDER PAGE'S ROLE GROUPS AND STRATEGY GROUP (#1913): "which ramp / draw / removal ... cards does this commander have an edge with?", read from the commander's
 *  matrix row (`mx`, #1905) the way the card page's block 2 reads `mxc` (#1910), so a pair reads the same on both sides.
 *
 *  A LEAF, like `card-commanders.ts`: it imports only that, `role-parents.ts` and `role-facts.ts` (both leaves), so the build, the browser and the Pages Function can all take it
 *  as a value. It knows nothing of on-plan or of the interaction kinds' sentences: the caller hands in `onPlan` (a function of tag codes) and the kind of each card. The Function
 *  does not call `commanderRoles` at all: it prints the wire the build wrote on the commander's record (`rg`).
 *
 *  WHAT A GROUP HOLDS. One group per role parent (`ROLE_PARENTS`, no table of its own): the commander's edged cards, inside the deck's identity, that fill one of the parent's
 *  leaf roles. A card that fills two parents is in both (Mind Stone: ramp and card advantage). `total` is every card in that identity that fills the role, edged or not, so a
 *  group with no edged card still says how many there are and where to look.
 *
 *  THE INTERACTION KINDS (theft, fog, bounce, phasing) are page facts the build wrote on card records (`interaction-kind.ts`); they never reach the deck report. Edged cards
 *  with a kind are listed under each kind they have and are NOT also under the parent's own group: the kinds split the parent's own edged rows, so a card with a kind and no
 *  interaction role is in no kind group. A kind group exists only where it holds a card, and has no `total` (the search has no kind filter to link to).
 *
 *  THE ORDER is `byTieBreak` (card-commanders.ts): edges, specificity, name-index position; never arrival order.
 *
 *  AN EDGE is a distinct reason tag of the commander's cell, F and R together. For a pair (`?with=`) a card's count is the sum of its two commanders' counts, each read from
 *  its own cell (`readRows`' contract), and its specificity is the most specific tag of either. */
import { byTieBreak, cellSpecificity, groupPositions, type CellGroup } from "./card-commanders.js";
import { ROLE_CODES } from "./role-facts.js";
import { ROLE_PARENTS, type RoleParentIdentity } from "./role-parents.js";

/** How many cards a group lists. */
export const ROLE_GROUP_CAP = 10;

/** The interaction kinds, in the order their groups are listed. */
export const KIND_KEYS = ["theft", "fog", "bounce", "phasing"] as const;
export type KindKey = (typeof KIND_KEYS)[number];
export type RoleParentKey = RoleParentIdentity["key"];
export type GroupId = RoleParentKey | KindKey;

/** One listed card: `[name, slug, edges]`. */
export type RoleRow = [name: string, slug: string, edges: number];
/** One strategy row: `[name, slug, edges, on-plan edges]`. */
export type PlanRow = [name: string, slug: string, edges: number, onPlan: number];
export interface RoleGroupWire {
  id: GroupId;
  /** Cards in the identity that fill the role; `null` on a kind group. */
  total: number | null;
  /** The true number of edged cards, of which `rows` is the first `ROLE_GROUP_CAP`. */
  n: number;
  rows: RoleRow[];
}
/** THE RECORD'S FIELD (`CardPageRecord.rg`, commander records only) and what the browser computes for a pair. `s` is the strategy group. */
export interface CommanderRolesWire {
  g: RoleGroupWire[];
  s: { n: number; r: PlanRow[] };
  /** THE PLAN IN PLAYER WORDS (`planWords`): the commanders' `planTags`, named, so the strategy group can say what the plan is. Under a pair, the union of both. */
  plan: string[];
}

/** THE PLAN'S WORDS: the union of the commanders' plan tags, each named by `nameOf` (the engine's `tagName`, the one name a player reads for a theme), deduplicated, in code-unit order. */
export function planWords(tagLists: readonly (readonly string[])[], nameOf: (tag: string) => string): string[] {
  const names = new Set<string>();
  for (const l of tagLists) for (const t of l) names.add(nameOf(t));
  return [...names].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/** WHICH COMMANDER RECORDS GET `rg`: one with a matrix row, a plan list (an artifact from #1908 on) and READ abilities. A commander the engine read nothing on (the page's `unread`) has no groups to
 *  show: its row would be a block of empty claims. */
export const hasRoleGroups = (rec: { mx?: readonly unknown[] | undefined; planTags?: readonly string[] | undefined; abilities?: readonly unknown[] | undefined }): boolean =>
  rec.mx !== undefined && rec.planTags !== undefined && (rec.abilities?.length ?? 0) > 0;

/** What the groups read of a name-index entry; `NameIndexEntry` fits. `r` is the entry's role codes (`ROLE_CODES`). */
export interface RoleCard { name: string; slug: string; identity: readonly string[]; r?: readonly number[] | undefined }
export interface RoleInputs {
  /** The name index, by position. */
  index: readonly RoleCard[];
  /** Position -> the kinds the card has. A position with none has no entry. */
  kinds: ReadonlyMap<number, readonly KindKey[]>;
  /** The tag table the cells' codes index (`pairTags`), kept for callers; the groups themselves read only `tagCells`. */
  tags: readonly string[];
  /** Own-identity cells per tag code (`pairTagCells`). */
  tagCells: readonly number[];
}

/** THE KINDS OF EVERY CARD, from the page fields the build writes on a record (`theft`, `fog`, `bounce`, `phasing`), by position. Records may be undefined. */
export function kindsOfRecords(records: readonly (Partial<Record<KindKey, unknown>> | undefined)[]): Map<number, KindKey[]> {
  const out = new Map<number, KindKey[]>();
  records.forEach((r, pos) => {
    const k = KIND_KEYS.filter((key) => r?.[key] !== undefined);
    if (k.length > 0) out.set(pos, k);
  });
  return out;
}

/** `interaction-kinds.json`: per kind, the name-index positions that have it, ascending. Written by the build, read by the browser for a pair or a chosen colour (the edge prints the build's own wire). */
export type KindsFile = Record<KindKey, number[]>;
export const kindsFile = (kinds: ReadonlyMap<number, readonly KindKey[]>): KindsFile => {
  const out: KindsFile = { theft: [], fog: [], bounce: [], phasing: [] };
  for (const [pos, ks] of [...kinds].sort((a, b) => a[0] - b[0])) for (const k of ks) out[k].push(pos);
  return out;
};
export const kindsOfFile = (file: KindsFile): Map<number, KindKey[]> => {
  const out = new Map<number, KindKey[]>();
  for (const k of KIND_KEYS) for (const pos of file[k] ?? []) { const l = out.get(pos); if (l) l.push(k); else out.set(pos, [k]); }
  return new Map([...out].sort((a, b) => a[0] - b[0]));
};

const parentOfCode = new Map<number, RoleParentKey>();
ROLE_CODES.forEach((role, code) => { const p = ROLE_PARENTS.find((x) => (x.leaves as readonly string[]).includes(role)); if (p) parentOfCode.set(code, p.key); });
/** The role parents a name-index entry fills, in `ROLE_PARENTS` order. */
export const parentsOfCard = (card: Pick<RoleCard, "r">): RoleParentKey[] => {
  const held = new Set<RoleParentKey>();
  for (const c of card.r ?? []) { const k = parentOfCode.get(c); if (k) held.add(k); }
  return ROLE_PARENTS.filter((p) => held.has(p.key)).map((p) => p.key);
};

/** THE JOBS A CARD IS LISTED UNDER: one id per role parent it fills, with the interaction parent split by kind (a card with a kind is under each kind and NOT under plain `interaction`; a card with
 *  a kind and no interaction role is under no kind). Burn, stax and lands fill no parent, so they have no job. `kinds` is the card's own kinds (`undefined` or empty: none). The ONE definition
 *  of a group's membership: the commander page's groups (`commanderRoles`) and the deck suggestions (`suggestions.ts`) both read it, so a page and a suggestion cannot disagree about a job. */
export function jobsOfCard(card: Pick<RoleCard, "r">, kinds?: readonly KindKey[]): GroupId[] {
  const out: GroupId[] = [];
  for (const p of parentsOfCard(card)) {
    if (p !== "interaction") { out.push(p); continue; }
    if (!kinds || kinds.length === 0) { out.push(p); continue; }
    for (const k of KIND_KEYS) if (kinds.includes(k)) out.push(k);
  }
  return out;
}

/** The job ids in the order the groups are listed: each role parent, the interaction kinds straight after `interaction`. */
export const JOB_ORDER: readonly GroupId[] = ROLE_PARENTS.flatMap((p) => (p.key === "interaction" ? [p.key, ...KIND_KEYS] : [p.key]));

const within = (card: readonly string[], identity: ReadonlySet<string>): boolean => card.every((c) => identity.has(c));

const totalsCache = new WeakMap<readonly RoleCard[], Map<string, Record<RoleParentKey, number>>>();
/** Per role parent, the cards of the index inside `identity` that fill it. Cached per index and identity: 32 identities, one pass each. */
function totalsOf(index: readonly RoleCard[], identity: readonly string[]): Record<RoleParentKey, number> {
  let byId = totalsCache.get(index);
  if (!byId) { byId = new Map(); totalsCache.set(index, byId); }
  const key = [...identity].sort().join("");
  let t = byId.get(key);
  if (!t) {
    t = { consistency: 0, ramp: 0, interaction: 0, boardWipes: 0 };
    const inside = new Set(identity);
    for (const card of index) if (within(card.identity, inside)) for (const p of parentsOfCard(card)) t[p]++;
    byId.set(key, t);
  }
  return t;
}

interface Row { pos: number; edges: number; onPlan: number; spec: number }

/** THE GROUPS OF A DECK: the commanders asked (`sides`: position and stored `mx`), the identity they play in (`actualIdentity`'s answer; the caller has refused every ask
 *  that is not one the page makes), and `onPlan`, the on-plan count of one cell's tag codes under the deck's plan. */
export function commanderRoles(
  sides: readonly { pos: number; mx: readonly CellGroup[] | undefined }[], identity: readonly string[], inputs: RoleInputs, onPlan: (codes: readonly number[]) => number,
  plan: readonly string[] = [],
): CommanderRolesWire {
  const { index, kinds, tagCells } = inputs;
  const inside = new Set(identity);
  const asked = new Set(sides.map((s) => s.pos));
  const rows = new Map<number, { edges: number; onPlan: number; codes: Set<number> }>();
  for (const side of sides) {
    for (const g of side.mx ?? []) {
      const codes = [...new Set<number>([...g[0], ...g[1]])];
      if (codes.length === 0) continue;
      const plan = onPlan(codes);
      for (const pos of groupPositions(g)) {
        const card = index[pos];
        if (!card || asked.has(pos) || !within(card.identity, inside)) continue;
        let row = rows.get(pos);
        if (!row) { row = { edges: 0, onPlan: 0, codes: new Set() }; rows.set(pos, row); }
        row.edges += codes.length;
        row.onPlan += plan;
        for (const c of codes) row.codes.add(c);
      }
    }
  }
  const all: Row[] = [...rows].map(([pos, r]) => ({ pos, edges: r.edges, onPlan: r.onPlan, spec: cellSpecificity(r.codes, tagCells) })).sort(byTieBreak);
  const rowOf = (r: Row): RoleRow => { const c = index[r.pos]!; return [c.name, c.slug, r.edges]; };
  const group = (id: GroupId, total: number | null, list: Row[]): RoleGroupWire => ({ id, total, n: list.length, rows: list.slice(0, ROLE_GROUP_CAP).map(rowOf) });

  const totals = totalsOf(index, identity);
  const g: RoleGroupWire[] = [];
  for (const id of JOB_ORDER) {
    const mine = all.filter((r) => jobsOfCard(index[r.pos]!, kinds.get(r.pos)).includes(id));
    // A kind group exists only where it holds a card, and has no `total` (the search has no kind filter to link to).
    if ((KIND_KEYS as readonly string[]).includes(id)) { if (mine.length > 0) g.push(group(id, null, mine)); continue; }
    g.push(group(id, totals[id as RoleParentKey], mine));
  }
  const onPlanRows = all.filter((r) => r.onPlan > 0);
  return { g, s: { n: onPlanRows.length, r: onPlanRows.slice(0, ROLE_GROUP_CAP).map((r): PlanRow => { const c = index[r.pos]!; return [c.name, c.slug, r.edges, r.onPlan]; }) }, plan: [...plan] };
}
