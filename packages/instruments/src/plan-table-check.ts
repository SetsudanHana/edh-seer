/** FREE (Mongo read-only). IS THE NEW REPORT'S PLAN TABLE INTERNALLY CONSISTENT OVER REAL DECKS? (#1925)
 *
 *  Every calibration decklist (71) and every precon (206) goes through `analyzeDecklist()` as the browser runs it, and the Plan section's numbers
 *  (`@edh-seer/matcher/deck-plan`) are computed from the report and graph it returns, twice: under the inferred plan, and under a one-tag pin of
 *  the deck's top axis tag. For each: on-plan <= edges for every card row and for the deck's totals. A card row's edges and the deck's are the sums
 *  the page shows; a violation here is a counting defect, not a judgement.
 *
 *  A card with no front-face node cannot be placed in the table (its type and mana value are unknown): each is counted and named, never silent.
 *
 *  Exit 1 on any violation, on any unplaced card, and on zero decks. Nothing is written.
 *
 *  Usage: npx tsx packages/instruments/src/plan-table-check.ts [--limit N]
 *    --limit N   the first N decks only (a smoke run); default all 277 */
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { calibrationDecks, preconDecks } from "./frozen-snapshot-decks.js";
import { checkDeck, planCheckVerdict } from "./plan-table-check-core.js";

const { values } = parseArgs({ options: { limit: { type: "string" } }, strict: true });
const limit = values.limit === undefined ? Infinity : Number(values.limit);
if (!(limit > 0)) { console.error("--limit must be a positive number"); process.exit(1); }

const { connect, loadConfig, mongoLookup } = await import("@edh-seer/data");
const { createTagsLookup } = await import("@edh-seer/tagger");
const { loadTokenTags } = await import("@edh-seer/matcher");
const { analyzeDecklist } = await import("@edh-seer/matcher/orchestrate");

const precons = JSON.parse(readFileSync("packages/data/precons.json", "utf8"));
const decks = [...calibrationDecks(), ...preconDecks(precons)].slice(0, Number.isFinite(limit) ? limit : undefined);

const store = await connect(loadConfig());
const violations: string[] = [], unplaced: string[] = [];
let rows = 0, pinned = 0;
try {
  const lookup = mongoLookup(store), tagsLookup = createTagsLookup(store.db), tokenTags = await loadTokenTags(store.db);
  const sources = async () => ({ lookup, tagsLookup, tokenTags, tokenArt: async () => new Map<string, string>() });
  for (const [i, deck] of decks.entries()) {
    const { report, graph } = await analyzeDecklist(deck.decklist, deck.commanders, sources);
    const r = checkDeck(deck.id, report, graph);
    violations.push(...r.violations);
    unplaced.push(...r.unplaced.map((n) => `${deck.id}: ${n}`));
    rows += r.rows;
    if (r.pinned) pinned++;
    if ((i + 1) % 20 === 0) console.error(`${i + 1}/${decks.length} decks`);
  }
} finally {
  await store.close();
}
for (const v of violations) console.log(v);
for (const u of unplaced) console.log(`unplaced (no front node): ${u}`);
console.log(`plan-table-check: ${decks.length} decks (${pinned} with an axis to pin), ${rows} card rows, ${violations.length} violations, ${unplaced.length} unplaced cards`);
const verdict = planCheckVerdict({ decks: decks.length, violations, unplaced });
for (const reason of verdict.reasons) console.error(`FAIL: ${reason}`);
process.exit(verdict.code);
