import type { OrbitCard, OrbitData, OrbitEdge, OrbitGroup, OrbitPair, OrbitRead } from "@edh-seer/matcher/orbit-data";
import { eventKeyAction, eventKeyClause } from "../lib/demand-sentence.js";
import { groupDirection } from "../lib/inject.js";
import type { CardPageData, PartnerRow } from "../lib/partners.js";
import { printingImageUrl } from "../components/card-node.js";

/** A CARD PAGE OR A COMMANDER PAGE AS `OrbitData` (#1935). The page's rows, drawn by the one renderer the new report uses.
 *
 *  This lives in the client, beside `OrbitMap`, because the record types it reads (`CardPageData`, `PartnerRow`) and the words it names its groups with
 *  (`demand-sentence`, `inject`) are the client's; it imports nothing of the deck pipeline.
 *
 *  NODES. The page's card, each row's partner, and a commander's picked partner. An id is the card's slug.
 *  EDGES. One per row, running from the card that causes the event to the card that waits for it (`row.producer` says the partner causes it). Its read is the
 *  least-read of three things: the page card's own state, the partner's `read` (absent = grammar-read, as on an old record) and the row's `unread` flag.
 *  ON PLAN. `row.onPlan`, on a commander page whose record has `planTags`; otherwise no edge carries it and the totals have none, so the map shows no chip.
 *  GROUPS. By the row's event, named as the page names them, in the page's order; a commander's pair leads in its own group.
 *  ORDER. Nothing here ranks: the renderer orders a group by `focusView` (edges, specificity, degree, name), never by the row order or a row's own figure.
 *  A row's repeat class is not on the record, so no edge has one. */

/** One colour per event, in the page's order. The report's theme colours, then round again. */
const HUES = ["#1c8db7", "#c0703a", "#21a28f", "#b5577a", "#9a6bc0", "#8a8f3a", "#6b89f9", "#7ab648", "#4f7fa0", "#277310", "#5b40f6"];
export const hueOf = (i: number): string => HUES[i % HUES.length]!;
/** The pair's own colour: the page's accent, which no event group uses. */
export const PAIR_HUE = "var(--accent)";
export const PAIR_KEY = "pair";

const RANK: Record<OrbitRead, number> = { unread: 0, model: 1, grammar: 2 };
const leastRead = (xs: readonly OrbitRead[]): OrbitRead => xs.reduce((m, x) => (RANK[x] < RANK[m] ? x : m), "grammar" as OrbitRead);
const readOf = (state: "grammar-read" | "model-read" | "unread" | undefined): OrbitRead => (state === "model-read" ? "model" : state === "unread" ? "unread" : "grammar");
/** The page's card, whole: an art crop would owe the artist a credit this corpus cannot give, and the full card prints it. */
const wholeCard = (artCrop: string): string => artCrop.replace(/\/art_crop\//, "/small/");

export interface HostedPair { slug: string; name: string; artCrop: string | null }

export function hostedOrbitData(page: CardPageData, slug: string, rows: readonly PartnerRow[], opts: { pair?: HostedPair; commander: boolean; walk?: "navigate" | "in-place" }): OrbitData {
  const pageRead = readOf(page.read?.state);
  // A commander PAIR's rows merge both halves, each half's `onPlan` judged against its own plan: with a pair there is no one plan, so no chip and no second count.
  const planned = opts.commander && page.planTags !== undefined && !opts.pair;
  const cards: Record<string, OrbitCard> = {
    [slug]: {
      name: page.name, typeLine: page.typeLine, ...(page.artCrop ? { image: wholeCard(page.artCrop) } : {}),
      isToken: false, isLand: false, isCommander: opts.commander, read: pageRead,
    },
  };

  const groups: OrbitGroup[] = [];
  const edgesByPartner = new Map<string, OrbitEdge[]>();
  const tagsByPartner = new Map<string, string[]>();
  /** Adds the edge unless the pair already has one for that event from that card; says whether it did. `more` are the pair's further edges, which have no sentence here. */
  const push = (partner: string, edge: OrbitEdge, more: OrbitEdge[] = []): boolean => {
    const have = edgesByPartner.get(partner) ?? edgesByPartner.set(partner, []).get(partner)!;
    if (have.some((e) => e.tag === edge.tag && e.from === edge.from && e.text !== "")) return false;
    have.push(edge, ...more);
    (tagsByPartner.get(partner) ?? tagsByPartner.set(partner, []).get(partner)!).push(edge.tag);
    return true;
  };
  const lead = new Set<string>();

  if (opts.pair && opts.pair.slug !== slug) {
    const p = opts.pair;
    cards[p.slug] = { name: p.name, typeLine: "", ...(p.artCrop ? { image: wholeCard(p.artCrop) } : {}), isToken: false, isLand: false, isCommander: false, read: "grammar" };
    groups.push({ key: PAIR_KEY, name: `Leads beside ${page.name}`, hue: PAIR_HUE, helper: false });
    lead.add(p.slug);
    push(p.slug, { from: slug, to: p.slug, tag: PAIR_KEY, text: `${page.name} and ${p.name} lead the deck together`, read: leastRead([pageRead, "grammar"]), ...(planned ? { onPlan: false } : {}) });
  }
  let events = 0;
  for (const row of rows) {
    if (row.slug === slug) continue;
    if (!groups.some((g) => g.key === row.event)) {
      const same = rows.filter((r) => r.event === row.event);
      const name = groupDirection(same) === "asks" ? eventKeyClause(row.event) : eventKeyAction(row.event) ?? eventKeyClause(row.event);
      groups.push({ key: row.event, name, hue: hueOf(events++), helper: false });
    }
    if (!cards[row.slug]) {
      const image = row.art ? printingImageUrl(row.art) : null;
      cards[row.slug] = { name: row.name, typeLine: "", ...(image ? { image } : {}), ...(row.pos !== undefined ? { rank: row.pos } : {}), isToken: false, isLand: false, isCommander: false, read: row.read ?? "grammar" };
    }
    const partnerRead = cards[row.slug]!.read;
    // A card page's row carries `edges`, the pair's verified reason count: that many edges, the first with the row's own sentence. Whether the OTHER reasons' effect halves were read is
    // known only for the shown one, so theirs are the least-read of the two cards alone, and they carry no sentence. A commander-list row has no `edges`: one edge per row.
    const base = { from: row.producer ? row.slug : slug, to: row.producer ? slug : row.slug, tag: row.event };
    const extra = Array.from({ length: Math.max(0, (row.edges ?? 1) - 1) }, (): OrbitEdge => ({
      ...base, text: "", read: leastRead([pageRead, partnerRead]), ...(planned ? { onPlan: row.onPlan === true } : {}),
    }));
    push(row.slug, { ...base, text: row.reason, read: leastRead([pageRead, partnerRead, row.unread ? "unread" : "grammar"]), ...(planned ? { onPlan: row.onPlan === true } : {}) }, extra);
  }

  const rank = new Map(groups.map((g, i) => [g.key, i] as const));
  const pairs: OrbitPair[] = [...edgesByPartner.entries()].map(([partner, edges]) => {
    const group = tagsByPartner.get(partner)!.reduce((m, t) => (rank.get(t)! < rank.get(m)! ? t : m));
    const [a, b] = slug < partner ? [slug, partner] : [partner, slug];
    return { a, b, group, edges, ...(lead.has(partner) ? { lead: true as const } : {}) };
  }).sort((x, y) => (x.a + x.b < y.a + y.b ? -1 : 1));
  // The picked pair's line is a pairing, not a verified edge: in no total.
  const counted = pairs.filter((p) => p.lead !== true);
  const edges = counted.reduce((n, p) => n + p.edges.length, 0);
  const onPlan = counted.reduce((n, p) => n + p.edges.filter((e) => e.onPlan === true).length, 0);
  // `more` is a CARD page's: the verified pairs beyond the rows its own list shows. A commander page's lists are another ranking, and a walked-to page's rows are its own.
  const withheld = !opts.commander && rows === page.partners && page.more ? page.more : undefined;
  return {
    cards, pairs, groups,
    totals: { edges, ...(planned ? { onPlan } : {}), ...(withheld !== undefined ? { withheld } : {}) },
    capabilities: { walk: opts.walk ?? (opts.commander ? "in-place" : "navigate"), plan: planned, deck: false, repeat: false },
    dropped: { reasons: 0, examples: [] },
  };
}
