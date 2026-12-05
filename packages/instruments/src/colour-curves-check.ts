/** FREE (Mongo read-only). THE COLOUR-CURVES CHECK OVER THE FROZEN-SNAPSHOT DECKS (#1949): 71 calibration decks and 206 precons, each analysed as the snapshot does
 *  (`analyzeDecklist` over the live lookup), and the deck's resolved cards (the same `resolveDeck` + `buildDeckCards` the analysis runs) read by `colourCurves`.
 *
 *  Per deck: the frozen consistency against `report.deckMath.colors` (`supplied` equals; a `worst` without `fixedBy` has S(worst.turn) equal to `worst.available`; with
 *  `fixedBy`, S(worst.turn) at most `worst.available`), the shape falsifiers (S non-decreasing and at most `supplied`; P in order of turn and k; no-mulligan at most mulligan),
 *  and the module's own compute time. Every disagreement prints with deck, colour, turn and both numbers. The module is never bent to match.
 *
 *  Usage: npx tsx packages/instruments/src/colour-curves-check.ts [--only <deck id substring>] [--json <path>] */
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { performance } from "node:perf_hooks";
import { parseCommanderBox, parseDecklistSections } from "@edh-seer/data/sections";
import { buildDeckCards } from "@edh-seer/matcher/deck-cards";
import { analyzeDecklist, resolveDeck, type AnalysisSources } from "@edh-seer/matcher/orchestrate";
import { colourCurves } from "@edh-seer/matcher/colour-curves";
import { calibrationDecks, preconDecks, type DeckInput } from "./frozen-snapshot-decks.js";
import { compareToFrozen, median, shapeViolations, type FrozenColour, type FrozenResult, type Violation } from "./colour-curves-core.js";

const { values } = parseArgs({ options: { only: { type: "string" }, json: { type: "string" } }, strict: true });
const { connect, loadConfig, mongoLookup } = await import("@edh-seer/data");
const { createTagsLookup } = await import("@edh-seer/tagger");
const { loadTokenTags } = await import("@edh-seer/matcher");

const store = await connect(loadConfig());
const precons = JSON.parse(readFileSync("packages/data/precons.json", "utf8"));
const decks: DeckInput[] = [...calibrationDecks(), ...preconDecks(precons)].filter((d) => !values.only || d.id.includes(values.only));
const lookup = mongoLookup(store), tagsLookup = createTagsLookup(store.db), tokenTags = await loadTokenTags(store.db);
const live = async (): Promise<AnalysisSources> => ({ lookup, tagsLookup, tokenTags, tokenArt: async () => new Map<string, string>() });

interface Row { id: string; frozen: FrozenResult; violations: Violation[]; lowAboveHigh: number; ms: number; frozenColours: number }
const rows: Row[] = [];
for (const deck of decks) {
  const data = await analyzeDecklist(deck.decklist, deck.commanders, live);
  const sections = parseDecklistSections(deck.decklist);
  const commanderNames = deck.commanders?.trim() ? parseCommanderBox(deck.commanders) : sections.commanders;
  const resolved = await resolveDeck(commanderNames, sections.deck, lookup, sections.companions);
  const deckCards = await buildDeckCards(resolved.cards, lookup, tagsLookup);
  const t0 = performance.now();
  const curves = colourCurves(deckCards, resolved.commanderResolved);
  const ms = performance.now() - t0;
  const frozen = (data.report.deckMath?.colors ?? []) as FrozenColour[];
  const shape = shapeViolations(curves);
  rows.push({ id: deck.id, frozen: compareToFrozen(curves, frozen), violations: shape.violations, lowAboveHigh: shape.lowAboveHigh, ms, frozenColours: frozen.length });
  if (rows.length % 40 === 0) console.error(`${rows.length}/${decks.length} decks`);
}
await store.close();

for (const r of rows) {
  for (const d of r.frozen.disagreements) console.log(`DISAGREES ${r.id} ${d.colour}${d.turn ? ` turn ${d.turn}` : ""} ${d.check}: colour-curves ${d.curves}, deckMath ${d.frozen}`);
  for (const l of r.frozen.lifted) console.log(`LIFTED ${r.id} ${l.colour} turn ${l.turn}: S ${l.curves} (a source online on an earlier turn), deckMath available ${l.frozen}`);
  for (const v of r.violations) console.log(`VIOLATES ${r.id} ${v.colour}${v.turn ? ` turn ${v.turn}` : ""} ${v.check}: ${v.detail}`);
}
const count = (check: string) => rows.reduce((n, r) => n + r.frozen.disagreements.filter((d) => d.check === check).length, 0);
const sum = (f: (r: Row) => number) => rows.reduce((n, r) => n + f(r), 0);
const violations = sum((r) => r.violations.length), lifted = sum((r) => r.frozen.lifted.length), breaches = sum((r) => r.lowAboveHigh);
const bad = count("supplied") + count("worst-unfixed") + count("worst-fixed") + violations;
console.log(
  `colour-curves: ${rows.length} decks, ${sum((r) => r.frozenColours)} frozen colour rows; ` +
  `ran: supplied ${sum((r) => r.frozen.ran.supplied)}, worst unfixed ${sum((r) => r.frozen.ran.unfixed)}, worst fixed ${sum((r) => r.frozen.ran.fixed)}, lifted ${sum((r) => r.frozen.ran.lifted)}; ` +
  `skipped: missing colour ${sum((r) => r.frozen.skipped.missingColour)}, worst.turn > 15 ${sum((r) => r.frozen.skipped.beyondTurn15)}; ` +
  `disagreements: supplied ${count("supplied")}, worst unfixed ${count("worst-unfixed")}, worst fixed ${count("worst-fixed")}; lifted (a source online on an earlier turn): ${lifted}; ` +
  `shape violations ${violations}; no-mulligan above mulligan (not a failure) ${breaches} cells; ` +
  `compute time median ${median(rows.map((r) => r.ms)).toFixed(1)} ms, max ${Math.max(...rows.map((r) => r.ms)).toFixed(1)} ms per deck`,
);
if (values.json) writeFileSync(values.json, JSON.stringify(rows, null, 1));
process.exit(bad > 0 ? 1 : 0);
