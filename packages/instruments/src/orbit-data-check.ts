/** FREE (Mongo read-only). IS THE NEW REPORT'S DECK-MAP DATA INTERNALLY CONSISTENT OVER REAL DECKS? (#1929)
 *
 *  Every calibration decklist (71) and every precon (206) goes through `analyzeDecklist()` as the browser runs it, and `orbitData` (`@edh-seer/matcher/orbit-data`)
 *  is built from the report and graph it returns, under the inferred plan, under a one-tag pin of the deck's top axis tag, and under no plan. For each: G1 (the
 *  marks sum to the edges, per pair and for the deck), the least-read rule (recomputed from the report's reasons, apart from the module), G2 (on-plan <= edges per
 *  pair, per card and for the deck; absent with no plan), G3 (`threeGroup` equals three-groups), G8 (the read-share lists are disjoint and cover every physical
 *  card), and the focus order independent of the pair order. The read state of a card is the record's own, as in three-group-check.
 *
 *  Prints the deck totals: edges by mark, on-plan, pairs, groups, dropped reasons. Exit 1 on any violation, on any dropped reason and on zero decks. Nothing is written.
 *
 *  Usage: npx tsx packages/instruments/src/orbit-data-check.ts [--limit N]
 *    --limit N   the first N decks only (a smoke run); default all 277 */
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { physicalCardsOf, readOfRecord, type RecordRead } from "@edh-seer/matcher/record-read";
import { calibrationDecks, preconDecks } from "./frozen-snapshot-decks.js";
import { addTotals, checkOrbitDeck, NO_TOTALS, orbitCheckVerdict } from "./orbit-data-check-core.js";

const { values } = parseArgs({ options: { limit: { type: "string" } }, strict: true });
const limit = values.limit === undefined ? Infinity : Number(values.limit);
if (!(limit > 0)) { console.error("--limit must be a positive number"); process.exit(1); }

const { connect, loadConfig, mongoLookup } = await import("@edh-seer/data");
const { normalizeName } = await import("@edh-seer/data/names");
const { createTagsLookup } = await import("@edh-seer/tagger");
const { loadTokenTags } = await import("@edh-seer/matcher");
const { analyzeDecklist } = await import("@edh-seer/matcher/orchestrate");

const precons = JSON.parse(readFileSync("packages/data/precons.json", "utf8"));
const decks = [...calibrationDecks(), ...preconDecks(precons)].slice(0, Number.isFinite(limit) ? limit : undefined);

const store = await connect(loadConfig());
const violations: string[] = [];
let totals = NO_TOTALS;
try {
  const lookup = mongoLookup(store), tagsLookup = createTagsLookup(store.db), tokenTags = await loadTokenTags(store.db);
  const sources = async () => ({ lookup, tagsLookup, tokenTags, tokenArt: async () => new Map<string, string>() });
  for (const [i, deck] of decks.entries()) {
    const { report, graph } = await analyzeDecklist(deck.decklist, deck.commanders, sources);
    const states = new Map<string, RecordRead | undefined>(), kinds = new Map<string, string[] | undefined>();
    for (const { name } of physicalCardsOf(report)) {
      const doc = await lookup.findByName(normalizeName(name));
      const tags = doc ? await tagsLookup.findOne(doc._id) : null;
      states.set(name, doc ? readOfRecord({ tags }) : undefined);
      kinds.set(name, tags ? tags.abilities.map((a) => a.effect.kind) : undefined);
    }
    const r = checkOrbitDeck(deck.id, report, graph, (n) => states.get(n), (n) => kinds.get(n));
    violations.push(...r.violations);
    totals = addTotals(totals, r.totals);
    if ((i + 1) % 20 === 0) console.error(`${i + 1}/${decks.length} decks`);
  }
} finally {
  await store.close();
}
for (const v of violations) console.log(v);
console.log(`orbit-data-check: ${decks.length} decks, ${totals.cards} nodes, ${totals.pairs} pairs, ${totals.groups} groups (${(totals.groups / decks.length).toFixed(2)} per deck), ${totals.edges} edges: ${totals.grammar} grammar, ${totals.model} model, ${totals.unread} unread; ${totals.onPlan} on-plan (inferred plan), ${totals.dropped} dropped reasons, ${violations.length} violations`);
const verdict = orbitCheckVerdict({ decks: decks.length, violations, dropped: totals.dropped });
for (const reason of verdict.reasons) console.error(`FAIL: ${reason}`);
process.exit(verdict.code);
