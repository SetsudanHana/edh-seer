/** THE ONE FUNCTION BEHIND `sim.json` (rebuild unit 4.9, #1993; spec §7): a deck, as commanders and library DeckCards, to the file's bytes. The precon build (`packages/web/scripts/precon-sim-cache.mts`, which caches the PAIR's bytes
 *  between `simulateBytes` and `simJsonBytes`) and the report's Worker (`packages/web/client/src/next/sim-worker-handler.ts`, which calls `simJsonOfDeck`) both come through here, so the seed (`canonicalDeck` / `seedOfText`, in
 *  `simulatePair`), the `answerNames` input, 2000 trials, ten turns, `payableShareBins`, `reportUnhandled`, `toSimJsonV1`, `recordsHash` and the stringify cannot drift between the two.
 *
 *  BROWSER-SAFE: no Node import, and `deck-sim.test.ts` bundles it for a browser to prove it. `recordsHash` is `sha256Hex` (pure, tested against node's crypto in `sim-json.test.ts`). The ENGINE hash is the one input that is not computed here: it is the sha256 of the sim's module
 *  graph's bytes (`simGraph`, esbuild and fs), so the build computes it with node and the Worker is handed the same value at build time (`VITE_REPORT_SIM_ENGINE`, from `client/vite.config.ts`); this module takes it as an argument and cuts it to 12 hex.
 *
 *  THIS FILE IS IN `SIM_HARNESS` (the cache key's graph hash), not in the sim's own import graph: nothing the sim reaches imports it. */
import { normalizeName } from "@edh-seer/data/names";
import { parseCommanderBox, parseDecklistSections } from "@edh-seer/data/sections";
import type { CardLookup } from "@edh-seer/data/resolve";
import { buildDeckCards, type CardTagsLookup } from "../deck-cards.js";
import { resolveDeck } from "../orchestrate.js";
import type { DeckCard } from "../types.js";
import { canonicalDeck, simulatePair } from "./entry.js";
import { answerNames } from "./held-answers.js";
import { recordsHash, toSimJsonV1 } from "./sim-json.js";

export const SIM_TRIALS = 2000;
/** Full games, T1-T10 (#2034, owner ruling 2026-12-15: the brackets set a deck up by about turn 9, so T11-T15 simulate a finished game). The sim is causal, so T1-T10 equal the first ten turns of a T15 run (measured on 277 decks). */
export const SIM_TURNS = 10;

export interface SimDeck { commanders: readonly DeckCard[]; library: readonly DeckCard[] }

/** The pair's JSON bytes for one deck, as `simulatePair` returns them: both arms under the one canonical seed. `answers` and `protection` are the deck's own (`answerNames`), as every sim instrument takes them. */
export function simulateBytes(job: SimDeck, trials: number = SIM_TRIALS, turns: number = SIM_TURNS): string {
  const c = canonicalDeck(job.commanders, job.library);
  const held = answerNames([...c.commanders, ...c.library]);
  return JSON.stringify(simulatePair(c.commanders, c.library, { trials, turns, answers: held.answers, protection: held.protection, payableShareBins: true, reportUnhandled: true }));
}

/** The 12 hex of the sim's module graph that `sim.json`'s `engine` carries: `simGraph(...).hash` (which already covers the harness), cut. */
export const engineOf = (graphHash: string): string => graphHash.slice(0, 12);

/** UNIT 4.8b: the page's `<slug>.sim.json` bytes from the PAIR's bytes (what the build's cache keeps: `toSimJsonV1` is not in the sim's import graph, so a change to the writer takes effect with no re-simulation).
 *  `meta.records` is `recordsHash` of the deck's cards. Compact JSON, no trailing newline. */
export function simJsonBytes(job: SimDeck, pairBytes: string, graphHash: string): string {
  return JSON.stringify(toSimJsonV1(JSON.parse(pairBytes), { engine: engineOf(graphHash), records: recordsHash(job.commanders, job.library) }));
}

/** UNIT 4.9: a deck to its `sim.json` bytes in one step, the report Worker's call. Equal, byte for byte, to what the build writes for the same deck and `graphHash`. */
export function simJsonOfDeck(job: SimDeck, graphHash: string, trials: number = SIM_TRIALS, turns: number = SIM_TURNS): string {
  return simJsonBytes(job, simulateBytes(job, trials, turns), graphHash);
}

/** What a lookup must offer to resolve a deck for the sim: the card docs, their tags, and (the static lookup) a prefetch of the shards the names live in. */
export type SimDeckSource = CardLookup & CardTagsLookup & { prefetch?(normalizedNames: string[]): Promise<void> };

/** A decklist to the sim's input, the way `analyzeDecklist` reads it and the way the precon build always did: the commander box wins over a Commanders section; every name is prefetched; `resolveDeck`; `buildDeckCards`; the commanders split from the library
 *  by name. `missing` is whatever did not resolve: the caller decides (the build throws; the Worker answers an error). */
export async function resolveSimDeck(decklist: string, commanderBox: string | undefined, source: SimDeckSource): Promise<SimDeck & { missing: string[] }> {
  const sections = parseDecklistSections(decklist);
  const commanderNames = commanderBox?.trim() ? parseCommanderBox(commanderBox) : sections.commanders;
  await source.prefetch?.([...commanderNames, ...sections.deck].map(normalizeName));
  const r = await resolveDeck(commanderNames, sections.deck, source, []);
  const cards = await buildDeckCards(r.cards, source, source);
  const cmd = new Set(r.commanderResolved);
  return { commanders: cards.filter((dc) => cmd.has(dc.card.name)), library: cards.filter((dc) => !cmd.has(dc.card.name)), missing: r.missing };
}
