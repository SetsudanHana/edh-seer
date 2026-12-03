import { reportPlan, tagSummary } from "@edh-seer/matcher/on-plan";
import { slugOf } from "@edh-seer/matcher/slug";
import type { NamedGroup } from "@edh-seer/matcher/suggestions";
import type { AnalyzeResponse } from "../types.js";
import { suggestionBlock, type PreconSuggestionGroup } from "./precon-suggestions.js";

/** WHAT THE PRECON BUILD NEEDS OF A LOOKUP: `StaticLookup`'s two methods, so a test can hand in a fake. */
export interface SuggestSource {
  nameIndex(): Promise<{ name: string; slug: string }[]>;
  suggestionsFor(deck: { names: readonly string[]; commanders: readonly string[]; onPlan: (tag: string) => boolean; identity?: readonly string[] }): Promise<NamedGroup[] | null>;
}

/** THE PAGE RECORD'S SUGGESTION BLOCK (#1921), from the precon's OWN analysis (`analyzeDeckStatic`, the one `build-precons` already runs), the way the falsifier reads a deck:
 *   - the plan is `reportPlan(report.axis, null)` and a tag is on plan when `tagSummary([tag], plan).onPlan === 1`;
 *   - the deck's cards are the report's distinct cards, no commander, no companion;
 *   - the identity is the analysis's `commanderColorIdentity`, sorted.
 *  The commanders are asked by slug (a precon's names, by the whole name or the front face of a meld listing). `null` when the lookup has no block to give (an artifact without the facts file, or
 *  an ask the page does not make) or the commander is not in the index: the page then has no block. */
export async function preconSuggestions(lookup: SuggestSource, data: AnalyzeResponse, commanderNames: readonly string[]): Promise<PreconSuggestionGroup[] | null> {
  const index = await lookup.nameIndex();
  const slugs: string[] = [];
  for (const name of commanderNames) {
    const front = name.split(" // ")[0]!;
    const hit = index.find((e) => e.name === name) ?? index.find((e) => e.name === front) ?? index.find((e) => e.slug === slugOf(name));
    if (!hit) return null;
    slugs.push(hit.slug);
  }
  const plan = reportPlan((data.report.axis ?? []).map((a) => ({ tag: a.tag, weight: a.weight })), null)!;
  const memo = new Map<string, boolean>();
  const onPlan = (tag: string): boolean => { let v = memo.get(tag); if (v === undefined) { v = tagSummary([tag], plan).onPlan === 1; memo.set(tag, v); } return v; };
  const names = [...new Set(data.report.cards.filter((c) => !c.isCommander && c.isCompanion !== true).map((c) => c.cardName ?? c.name))].sort();
  const groups = await lookup.suggestionsFor({ names, commanders: slugs, onPlan, identity: [...(data.commanderColorIdentity ?? [])].sort() });
  if (!groups) return null;
  return suggestionBlock(groups, { deck: names, commanders: [...commanderNames, ...data.report.commanders] });
}
