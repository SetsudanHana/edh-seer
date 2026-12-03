/** FREE (Mongo read-only). IS THE NEW REPORT'S THREE-GROUPS STRIP INTERNALLY CONSISTENT OVER REAL DECKS? (#1927)
 *
 *  Every calibration decklist (71) and every precon (206) goes through `analyzeDecklist()` as the browser runs it, and the strip's partition
 *  (`@edh-seer/matcher/three-groups`) is computed from the report and graph it returns, under the inferred plan, under a one-tag pin of the deck's top
 *  axis tag, and under no plan. For each: the three groups are disjoint and sum to the deck's copies (faces once, companion out); the bins sum to the
 *  Read cards; every non-land card's edges and on-plan equal its Plan table row. The read state of a card is the record's own (`readOfRecord`: its derived
 *  tags' `clauseSource`); a card with no corpus row has none, and is counted apart. The effect kinds are `tags.abilities[].effect.kind`; a card with no derived tags has none known, and one with no edges is Unread, counted apart.
 *
 *  Prints the totals per group over all decks. Exit 1 on any violation and on zero decks. Nothing is written.
 *
 *  Usage: npx tsx packages/instruments/src/three-group-check.ts [--limit N]
 *    --limit N   the first N decks only (a smoke run); default all 277 */
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { physicalCardsOf, readOfRecord, type RecordRead } from "@edh-seer/matcher/record-read";
import { calibrationDecks, preconDecks } from "./frozen-snapshot-decks.js";
import { addTotals, checkDeck, groupCheckVerdict, NO_TOTALS } from "./three-group-check-core.js";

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
    const r = checkDeck(deck.id, report, graph, (n) => states.get(n), (n) => kinds.get(n));
    violations.push(...r.violations);
    totals = addTotals(totals, r.totals);
    if ((i + 1) % 20 === 0) console.error(`${i + 1}/${decks.length} decks`);
  }
} finally {
  await store.close();
}
for (const v of violations) console.log(v);
console.log(`three-group-check: ${decks.length} decks, ${totals.cards} cards: ${totals.unread} Unread (${totals.noState} with no read state, ${totals.noKinds} with unknown ability kinds), ${totals.role} Role by design, ${totals.read} Read cards, ${violations.length} violations`);
const verdict = groupCheckVerdict({ decks: decks.length, violations });
for (const reason of verdict.reasons) console.error(`FAIL: ${reason}`);
process.exit(verdict.code);
