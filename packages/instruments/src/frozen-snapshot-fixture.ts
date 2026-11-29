/** THE MONGO-FREE TIER of the frozen-report snapshot (#1846): ten decks (see `fixtureSubset`) with every card they
 *  touch checked in, so `npm test` catches a move of the report without a database.
 *
 *  `src/fixtures/frozen-snapshot-inputs.json.gz` is what `analyzeDecklist` READ for those decks, recorded from
 *  Mongo by `frozen-snapshot.ts --capture-fixture`: each card document by normalised name (a miss is recorded as
 *  null), each card's derived tags by oracle id, each token's tags by printing id, each token's rules text by oracle id, and the combos that name a card of
 *  the ten decks. It is gzip like `packages/tagger/actions.jsonl.gz`: ~3 MB of JSON, ~0.4 MB checked in.
 *  `frozen-snapshot-fixture.json` (next to the package.json) is the banked digest of those ten decks over THESE inputs.
 *
 *  What it guards and what it does not: the matcher, the report and the simulation, over frozen card tags. A change to
 *  DERIVE does not move it (the tags are frozen), so the full 277-deck run against Mongo is what sees derive. */
import { gunzipSync, gzipSync } from "node:zlib";
import { readFileSync, writeFileSync } from "node:fs";
import { normalizeName } from "@edh-seer/data/names";
import type { CardDoc, ComboDoc } from "@edh-seer/data";
import type { AnalysisSources } from "@edh-seer/matcher/orchestrate";
import type { CardTags } from "@edh-seer/tagger";
import type { DeckDigest, Snapshot } from "./frozen-snapshot-core.js";
import type { DeckInput } from "./frozen-snapshot-decks.js";

export const INPUTS = new URL("./fixtures/frozen-snapshot-inputs.json.gz", import.meta.url);
export const EXPECTED = new URL("../frozen-snapshot-fixture.json", import.meta.url);

export interface FixtureInputs {
  decks: DeckInput[];
  /** Normalised name -> the card document, or null when the name did not resolve. */
  cards: Record<string, CardDoc | null>;
  /** Oracle id -> derived tags, or null when the card was never tagged. */
  tags: Record<string, CardTags | null>;
  /** Printing id -> token tags, or null. */
  tokenTags: Record<string, CardTags | null>;
  /** Token oracle id -> rules text, for the tokens a deck's graph holds (the browser's `tokenText`, #983). */
  tokenText: Record<string, string>;
  combos: ComboDoc[];
}

const sortedObject = <T>(o: Record<string, T>): Record<string, T> => Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]!]));

export function readInputs(): FixtureInputs {
  return JSON.parse(gunzipSync(readFileSync(INPUTS)).toString("utf8")) as FixtureInputs;
}

/** Sorted keys, so a re-capture of unchanged data is byte-identical. */
export function writeInputs(inputs: FixtureInputs): number {
  const text = JSON.stringify({ decks: inputs.decks, cards: sortedObject(inputs.cards), tags: sortedObject(inputs.tags), tokenTags: sortedObject(inputs.tokenTags), tokenText: sortedObject(inputs.tokenText), combos: inputs.combos });
  const gz = gzipSync(Buffer.from(text), { level: 9 });
  writeFileSync(INPUTS, gz);
  return gz.length;
}

/** `makeSources` over the checked-in inputs. `searchNames` is how production finds a card by name; the map keys are
 *  those names, so a lookup is a key read. */
export function fixtureSources(inputs: FixtureInputs): () => Promise<AnalysisSources> {
  return async () => ({
    lookup: { findByName: async (n: string) => inputs.cards[n] ?? null, allCombos: async () => inputs.combos },
    tagsLookup: { findOne: async (id: string) => inputs.tags[id] ?? null },
    tokenTags: (ref) => (ref.printingId !== undefined ? inputs.tokenTags[ref.printingId] ?? null : null),
    tokenArt: async () => new Map<string, string>(),
    tokenText: async (ids: string[]) => new Map(ids.flatMap((id) => (inputs.tokenText[id] ? [[id, inputs.tokenText[id]!] as const] : []))),
  });
}

/** Wraps live sources and records everything the analysis reads. Run the decks, then `inputs()`. */
export function recorder(real: () => Promise<AnalysisSources>, decks: DeckInput[]) {
  const cards: Record<string, CardDoc | null> = {};
  const tags: Record<string, CardTags | null> = {};
  const tokenTags: Record<string, CardTags | null> = {};
  const tokenText: Record<string, string> = {};
  let combos: ComboDoc[] = [];
  const makeSources = async (): Promise<AnalysisSources> => {
    const s = await real();
    return {
      ...s,
      lookup: {
        findByName: async (n) => { const d = await s.lookup.findByName(n); cards[n] = d; return d; },
        allCombos: async () => { combos = await s.lookup.allCombos(); return combos; },
      },
      tagsLookup: { findOne: async (id) => { const t = await s.tagsLookup.findOne(id); tags[id] = t; return t; } },
      tokenText: async (ids) => { const m = await s.tokenText!(ids); for (const [id, t] of m) tokenText[id] = t; return m; },
      tokenTags: (ref) => { const t = s.tokenTags(ref); if (ref.printingId !== undefined) tokenTags[ref.printingId] = t; return t; },
    };
  };
  return {
    makeSources,
    /** Combos are cut to those whose every card some deck resolved: `resolveNames` keeps only the combos CONTAINED in a
     *  deck's own cards (`combosContainedIn`), so no other can touch these decks, and the full 120k would be 34 MB. */
    inputs: (): FixtureInputs => {
      const names = new Set(Object.values(cards).flatMap((d) => (d ? [normalizeName(d.name)] : [])));
      return { decks, cards, tags, tokenTags, tokenText, combos: combos.filter((c) => c.cards.every((n) => names.has(normalizeName(n)))) };
    },
  };
}

export const readExpected = (): Snapshot => JSON.parse(readFileSync(EXPECTED, "utf8")) as Snapshot;
export type ExpectedDecks = Record<string, DeckDigest>;
