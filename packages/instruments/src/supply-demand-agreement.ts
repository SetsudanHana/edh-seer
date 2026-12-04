/** FREE (Mongo read-only). DOES THE NEW REPORT'S SUPPLY AND DEMAND AGREE WITH `report.deckMath.demand` OVER REAL DECKS? (#1939)
 *
 *  Every calibration decklist (71) and every precon (206) goes through `analyzeDecklist()` as the browser runs it. The deck is then REBUILT from the report and the
 *  card lookup, the way the new report does it (`deckCardsOf`, `resourceRowsFromDeck`: each physical card once per copy, tags from the lookup, resolved as the analysis resolved them), and
 *  censused. For every key `deckMath.demand` lists, the producer names must number its `suppliers` and the consumer names its `consumers`. Keys the new report lists
 *  beyond the six the analysis keeps are not compared. Also reports how many keys the section lists per deck (the keys some card asks for, `demandedRows`).
 *
 *  Prints every disagreement, then a total. Exit 1 on any disagreement, on a card the lookup could not find, and on no deck. Nothing is written.
 *
 *  Usage: npx tsx packages/instruments/src/supply-demand-agreement.ts [--limit N] [--state]
 *    --state     analyse every deck under the empty game state, so the anthems run (the browser's `?state=` path)
 *    --limit N   the first N decks only (a smoke run); default all 277 */
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { soleEdges } from "@edh-seer/matcher/sole-edges";
import { deckCardsOf, demandedRows, resourceRowsFromDeck } from "@edh-seer/matcher/supply-demand-names";
import { calibrationDecks, preconDecks } from "./frozen-snapshot-decks.js";
import { checkSupplyDemand, supplyAgreementVerdict } from "./supply-demand-agreement-core.js";

const { values } = parseArgs({ options: { limit: { type: "string" }, state: { type: "boolean" } }, strict: true });
const limit = values.limit === undefined ? Infinity : Number(values.limit);
if (!(limit > 0)) { console.error("--limit must be a positive number"); process.exit(1); }

const { connect, loadConfig, mongoLookup } = await import("@edh-seer/data");
const { createTagsLookup } = await import("@edh-seer/tagger");
const { loadTokenTags } = await import("@edh-seer/matcher");
const { analyzeDecklist } = await import("@edh-seer/matcher/orchestrate");

const precons = JSON.parse(readFileSync("packages/data/precons.json", "utf8"));
/** `--state`: every deck is analysed under the empty game state `{}`, which makes the analysis run its layer-7c anthems (`applyAnthems`) as it does under any state. */
const gameState = values.state ? {} : undefined;
const decks = [...calibrationDecks(), ...preconDecks(precons)].slice(0, Number.isFinite(limit) ? limit : undefined);

const store = await connect(loadConfig());
const disagreements: string[] = [];
let keys = 0, self = 0, selfShown = 0, shown: number[] = [], millis: number[] = [], soleMillis: number[] = [];
try {
  const lookup = mongoLookup(store), tagsLookup = createTagsLookup(store.db), tokenTags = await loadTokenTags(store.db);
  const sources = async () => ({ lookup, tagsLookup, tokenTags, tokenArt: async () => new Map<string, string>() });
  for (const [i, deck] of decks.entries()) {
    const { report } = await analyzeDecklist(deck.decklist, deck.commanders, sources, gameState);
    const built = await deckCardsOf(report, { findByName: (n) => lookup.findByName(n), findOne: (id) => tagsLookup.findOne(id), tokenTags: async () => tokenTags });
    const missing = built.missing;
    // TIMED: the computation after the cards are in hand (the browser's lookups are map reads; Mongo's are round trips and are not the section's cost).
    const t0 = performance.now();
    const listed = resourceRowsFromDeck(built);
    millis.push(performance.now() - t0);
    const t1 = performance.now();
    soleEdges(report);
    soleMillis.push(performance.now() - t1);
    if (missing.length > 0) disagreements.push(`${deck.id}: cards the lookup could not find: ${missing.join(", ")}`);
    const demand = report.deckMath?.demand ?? [];
    const r = checkSupplyDemand(deck.id, demand, listed);
    keys += r.keys;
    self += r.selfSupplied;
    selfShown += listed.filter((x) => x.consumers.length > 0 && x.selfSupplied).length;
    disagreements.push(...r.disagreements);
    shown.push(demandedRows(listed).length);
    if ((i + 1) % 20 === 0) console.error(`${i + 1}/${decks.length} decks`);
  }
} finally {
  await store.close();
}
for (const d of disagreements) console.log(d);
millis.sort((a, b) => a - b);
soleMillis.sort((a, b) => a - b);
shown.sort((a, b) => a - b);
console.log(`supply-demand-agreement${gameState ? " --state" : ""}: ${decks.length} decks, ${keys} deckMath.demand keys compared, ${disagreements.length} disagreements (producer count, consumer count, self-supplied flag = available null); ${self} of the deckMath keys self-supplied, ${selfShown} of all listed keys; keys listed per deck (only keys a card asks for): median ${shown[Math.floor(shown.length / 2)]}, max ${shown[shown.length - 1]}, ${shown.filter((n) => n > 12).length} decks over the 12-row fold; census time median ${millis[Math.floor(millis.length / 2)]?.toFixed(1)} ms, max ${millis[millis.length - 1]?.toFixed(1)} ms; edges-only-this-card-gives median ${soleMillis[Math.floor(soleMillis.length / 2)]?.toFixed(1)} ms, max ${soleMillis[soleMillis.length - 1]?.toFixed(1)} ms`);
const verdict = supplyAgreementVerdict({ decks: decks.length, keys, disagreements });
for (const reason of verdict.reasons) console.error(`FAIL: ${reason}`);
process.exit(verdict.code);
