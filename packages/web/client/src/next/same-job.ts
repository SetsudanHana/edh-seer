import { reportPlan, tagSummary, type Plan } from "@edh-seer/matcher/on-plan";
import { actualIdentity } from "@edh-seer/matcher/matrix-store";
import { slugOf } from "@edh-seer/matcher/slug";
import type { NamedGroup } from "@edh-seer/matcher/suggestions";
import type { AnalyzeResponse } from "../types.js";
import { suggestionBlock, suggestionViews, type SuggestGroupView } from "../lib/precon-suggestions.js";

/** THE SAME-JOB BLOCK OF THE NEW REPORT, as data (#1958): `StaticLookup.suggestionsFor` for the deck the analysis holds, through the one view model the precon page is written from
 *  (`suggestionViews`). The ordering, the cap and the "a deck card is never a candidate" rule are the matcher's and the view model's; nothing here re-implements them. The one thing the
 *  report adds to the precon build's ask is the plan: the `?plan=` pin when there is one, else the deck's own. */

/** What the block needs of a lookup: `StaticLookup`'s two methods, so a test can hand in a fake. */
export interface SameJobSource {
  nameIndex(): Promise<{ name: string; slug: string; commander?: boolean }[]>;
  /** A commander's page record (`StaticLookup.cardPage`): `null` for no such card and for a shard that did not load. Optional: a source without it cannot tell a refused pair from a failed read. */
  cardPage?(slug: string): Promise<{ choosesColour?: boolean; pairsWith?: { slug: string; choosesColour?: true }[] } | null>;
  suggestionsFor(deck: { names: readonly string[]; commanders: readonly string[]; onPlan: (tag: string) => boolean; identity?: readonly string[] }): Promise<NamedGroup[] | null>;
}

/** A source that can give the block (`StaticLookup` can; a fixture's plain object does not). */
export const canGiveSameJob = (source: unknown): source is SameJobSource =>
  !!source && ["nameIndex", "suggestionsFor"].every((k) => typeof (source as Record<string, unknown>)[k] === "function");

/** `unavailable`: the suggestion data could not be read. `unsupported`: it was read, and the site cannot answer for this commander or pairing. */
export type SameJob = { status: "unavailable" } | { status: "unsupported" } | { status: "ready"; groups: SuggestGroupView[]; deckNames: string[] };

/** The deck's cards as the precon build asks for them: distinct, no commander, no companion, by the card's own name, sorted. */
export const deckNamesOf = (data: AnalyzeResponse): string[] =>
  [...new Set(data.report.cards.filter((c) => !c.isCommander && c.isCompanion !== true).map((c) => c.cardName ?? c.name))].sort();

/** The commanders' slugs in the name index, by the whole name, the front face, then the slug. `"empty"` for an empty index: `StaticLookup.nameIndex()` answers `[]` for a failed read, so it says nothing
 *  about the commander. `"unsupported"` only for a NON-empty index that lacks a commander or marks it as no commander. */
async function commanderSlugs(source: SameJobSource, names: readonly string[]): Promise<string[] | "empty" | "unsupported"> {
  const index = await source.nameIndex();
  if (index.length === 0) return "empty";
  const slugs: string[] = [];
  for (const name of names) {
    const front = name.split(" // ")[0]!;
    const hit = index.find((e) => e.name === name) ?? index.find((e) => e.name === front) ?? index.find((e) => e.slug === slugOf(name));
    // `commander === false` is what `StaticLookup` refuses; an index without the field (a fixture) is not refused here.
    if (!hit || hit.commander === false) return "unsupported";
    slugs.push(hit.slug);
  }
  return slugs;
}

/** WHETHER THE SITE REFUSES THE COMMANDER LIST ITSELF, from records that were read: more than two commanders, or a pair whose first record does not license the second (`actualIdentity`'s own rule,
 *  which `StaticLookup.deckOf` applies). A record that did not load (`cardPage` answers null for a failed shard as for a missing card), or a source that cannot read one, is not a refusal. */
async function refusesPair(source: SameJobSource, slugs: readonly string[]): Promise<boolean> {
  if (slugs.length > 2) return true;
  if (slugs.length < 2 || typeof source.cardPage !== "function") return false;
  const recs = await Promise.all(slugs.map((slug) => source.cardPage!(slug)));
  if (recs.some((r) => !r)) return false;
  const sides = slugs.map((slug, i) => ({ slug, identity: [] as string[], commander: true, choosesColour: recs[i]!.choosesColour === true, pairsWith: recs[i]!.pairsWith }));
  return actualIdentity(sides) === null;
}

/** A tag is on plan when the plan counts it once; no plan (an empty pin) counts none. */
export function onPlanOf(plan: Plan | null): (tag: string) => boolean {
  if (plan === null) return () => false;
  const memo = new Map<string, boolean>();
  return (tag) => { let v = memo.get(tag); if (v === undefined) { v = tagSummary([tag], plan).onPlan === 1; memo.set(tag, v); } return v; };
}

/** The plan with no pin: the deck's own axis. */
export const inferredPlan = (data: AnalyzeResponse): Plan => reportPlan((data.report.axis ?? []).map((a) => ({ tag: a.tag, weight: a.weight })), null)!;

/** THE BLOCK FOR A DECK UNDER A PLAN. `unavailable` when the data could not be read (no facts file, no matrix, a fetch error); `unsupported` when it was read and the site cannot answer for this commander or pairing. Never an empty list standing for that. */
export async function sameJobOf(source: SameJobSource, data: AnalyzeResponse, plan: Plan | null): Promise<SameJob> {
  const commanders = data.report.commanders;
  const slugs = await commanderSlugs(source, commanders);
  if (slugs === "empty") return { status: "unavailable" };
  if (slugs === "unsupported") return { status: "unsupported" };
  const names = deckNamesOf(data);
  const ask = { names, onPlan: onPlanOf(plan), identity: [...(data.commanderColorIdentity ?? [])].sort() };
  const groups = await source.suggestionsFor({ ...ask, commanders: slugs });
  // `suggestionsFor` answers null alike for unread data and for a refused ask; the refusal is read from the commanders' own records, never inferred from a second answer.
  if (!groups) return { status: (await refusesPair(source, slugs)) ? "unsupported" : "unavailable" };
  const block = suggestionBlock(groups, { deck: names, commanders });
  // A name with no card page is text, not a link: the rule the precon build applies, over the names the block prints.
  const index = await source.nameIndex();
  const paged = new Set(index.flatMap((e) => [e.name, e.slug]));
  const unpaged = new Set(block.flatMap((g) => [...g.deck.map((r) => r.name), ...g.candidates.map((c) => c.name)]).filter((n) => !paged.has(n) && !paged.has(slugOf(n))));
  return { status: "ready", groups: suggestionViews(block, unpaged), deckNames: names };
}
