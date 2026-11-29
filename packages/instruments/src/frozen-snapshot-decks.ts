/** The decks the frozen-report snapshot runs, and how one is analysed (#1846). Shared by the Mongo instrument
 *  (`frozen-snapshot.ts`) and the Mongo-free fixture test, so both read a deck the same way.
 *
 *  A deck goes through `analyzeDecklist()` as the browser runs it: the pasted list, the commander field, a
 *  `makeSources` that returns the cards, their tags and the token tags. Calibration decks are pasted as they are
 *  (no commander field); a precon is its `preconDecklist` with its commanders in the commander field, the way the
 *  precon pages and `precon-package-score` read it. */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { CALIBRATION_DECKS } from "@edh-seer/data";
import { preconDecklist, type Precon } from "@edh-seer/data/precons";
import { analyzeDecklist, type AnalysisSources } from "@edh-seer/matcher/orchestrate";
import { REPORT_TRIALS } from "@edh-seer/matcher/goldfish";
import { fixtureSources, type FixtureInputs } from "./frozen-snapshot-fixture.js";
import { digestOf, FLOAT_DECIMALS, FORMAT, type DeckDigest, type Snapshot } from "./frozen-snapshot-core.js";

export interface DeckInput { id: string; decklist: string; commanders?: string }

/** The mana simulation reads no clock: `manaModel` is seeded (default seed 20260822) and runs REPORT_TRIALS trials. Both are
 *  the production defaults, written into the snapshot header so a change of either shows as a header diff, not a mystery. */
export const MANA_SEED = 20260822;
export const FIXED = {
  analysis: "analyzeDecklist(decklist, commanders, makeSources) with the production defaults",
  manaSeed: MANA_SEED,
  manaTrials: REPORT_TRIALS,
  tokenArt: "none supplied (art crops are looked up by id from the tokens collection and are not an engine judgement)",
  tokenText: "supplied from tokens.oracleText, as the browser's token-text.json does, so a token node's oracleText is digested",
  excluded: "only token art (not supplied): it is an art-crop URL looked up by id from the tokens collection, not an engine judgement. The report holds no clock, no Map and no random draw (canonicalize throws on a Date or a function)",
} as const;

export function calibrationDecks(): DeckInput[] {
  return readdirSync(CALIBRATION_DECKS).filter((f) => f.endsWith(".txt")).sort()
    .map((f) => ({ id: `calibration/${f.slice(0, -4)}`, decklist: readFileSync(join(CALIBRATION_DECKS, f), "utf8") }));
}

export function preconDecks(precons: readonly Precon[]): DeckInput[] {
  return precons.map((p) => ({ id: `precon/${p.fileName}`, decklist: preconDecklist(p), commanders: p.commanders.join("\n") }))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** The fixture subset: every 14th calibration deck (5 of 71) and every 41st precon (5 of 206), in id order. A rule, not a
 *  hand-pick, so a regenerated fixture picks the same decks while the corpus is unchanged. */
export function fixtureSubset(calibration: readonly DeckInput[], precons: readonly DeckInput[]): DeckInput[] {
  return [...[0, 1, 2, 3, 4].map((i) => calibration[i * 14]!), ...[0, 1, 2, 3, 4].map((i) => precons[i * 41]!)];
}

export async function digestDeck(deck: DeckInput, makeSources: () => Promise<AnalysisSources>): Promise<DeckDigest> {
  return digestOf(await analyzeDecklist(deck.decklist, deck.commanders, makeSources));
}

export const emptySnapshot = (decks: Record<string, DeckDigest>): Snapshot => ({
  format: FORMAT, floatDecimals: FLOAT_DECIMALS, fixed: { ...FIXED }, decks,
});

/** The digest of every deck in the checked-in fixture, over its checked-in inputs. No Mongo. */
export async function digestFixture(inputs: FixtureInputs): Promise<Record<string, DeckDigest>> {
  const sources = fixtureSources(inputs);
  const out: Record<string, DeckDigest> = {};
  for (const deck of inputs.decks) out[deck.id] = await digestDeck(deck, sources);
  return out;
}
