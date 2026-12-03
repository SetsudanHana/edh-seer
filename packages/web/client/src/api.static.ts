import type { GameState } from "@edh-seer/engine";
import { StaticLookup } from "@edh-seer/matcher/static-lookup";
import { analyzeDecklist, readDecklist, type AnalysisSources } from "@edh-seer/matcher/orchestrate";
import type { DeckReport } from "@edh-seer/engine";
import type { AnalyzeResponse } from "./types.js";
import { rememberLookup } from "./lib/analysis-lookup.js";

/** A decklist analysed in the browser against the `/static` shards: `analyzeDecklist`, with the
 *  cards read from `StaticLookup`. There is no server anywhere on this path (and since 2026-09-25,
 *  no server at all). Node tools call it too, pointed at a `/static` URL -- `fixtures/capture.ts`. */
export async function analyzeDeckStatic(
  decklist: string, commanders: string | undefined, baseUrl: string, fetchImpl: typeof fetch = fetch,
  state?: GameState,
): Promise<AnalyzeResponse> {
  // THE LOOKUP THIS ANALYSIS USED IS KEPT BESIDE ITS RESULT, not on it: the new report reads each card's
  // record from the shards already fetched, so it needs no second fetch and `DeckAnalysis` gains no field.
  let used: StaticLookup | undefined;
  const result = await analyzeDecklist(decklist, commanders, staticSources(baseUrl, fetchImpl, (l) => { used = l; }), state);
  if (used) rememberLookup(result, used);
  return result;
}

/** The report's numbers without its mana simulation or graph (`readDecklist`): the precon keeper's
 *  reading of a swapped list. Never shown to a reader. */
export async function readDeckStatic(
  decklist: string, commanders: string | undefined, baseUrl: string, fetchImpl: typeof fetch = fetch,
): Promise<DeckReport> {
  return readDecklist(decklist, commanders, staticSources(baseUrl, fetchImpl));
}

const staticSources = (baseUrl: string, fetchImpl: typeof fetch, onLookup?: (l: StaticLookup) => void) => async (names: string[]): Promise<AnalysisSources> => {
  // `StaticLookup` binds `fetchImpl` itself (see its constructor) -- the receiver-check defect
  // that fixed lives at the one place every caller routes through, not at each call site.
  const lookup = new StaticLookup(baseUrl, fetchImpl);
  onLookup?.(lookup);
  // Every name the list mentions, fetched before anything resolves: a shard per name prefix,
  // loaded once, rather than one round trip per card as resolution walks the list.
  await lookup.prefetch(names);
  return {
    lookup, tagsLookup: lookup,
    tokenTags: await lookup.tokenTags(),
    tokenArt: (ids: string[]) => lookup.tokenArt(ids),
    tokenText: (ids: string[]) => lookup.tokenText(ids),
  };
};
