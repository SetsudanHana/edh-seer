/** FREE (Mongo read-only). THE NEW REPORT'S BRACKET FACTS OVER THE FROZEN-SNAPSHOT DECKS (#1946): do the section's counts equal `report.bracket`.
 *
 *  Every frozen-snapshot deck (the calibration decklists and the precons, as `frozen-snapshot.ts` reads them) goes through `analyzeDecklist()` as the browser runs it. The section's
 *  view-model (`bracketFactsOf`) is then read off the report, and compared with `report.bracket` on: the Game Changers (names), the infinite combos, and the two-card infinite combos
 *  at or under the cheap total mana value (`cheapCombos`). The two-card set must also contain every cheap combo, by `comboKey`. Expected: 0 disagreements.
 *
 *  Prints each disagreement, then one line with the distribution. Exit 1 on any disagreement or no deck. Nothing is written.
 *
 *  Usage: npx tsx packages/instruments/src/bracket-facts-check.ts [--limit N]   (the first N decks only, a smoke run; default all) */
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { calibrationDecks, preconDecks } from "./frozen-snapshot-decks.js";
import { checkDeck, summaryLine, type DeckFacts } from "./bracket-facts-core.js";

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
const problems: string[] = [], all: DeckFacts[] = [];
try {
  const lookup = mongoLookup(store), tagsLookup = createTagsLookup(store.db), tokenTags = await loadTokenTags(store.db);
  const sources = async () => ({ lookup, tagsLookup, tokenTags, tokenArt: async () => new Map<string, string>() });
  for (const [i, deck] of decks.entries()) {
    const { report } = await analyzeDecklist(deck.decklist, deck.commanders, sources);
    const { problems: p, counts } = checkDeck(deck.id, report);
    problems.push(...p);
    if (counts) all.push(counts);
    if ((i + 1) % 20 === 0) console.error(`${i + 1}/${decks.length} decks`);
  }
} finally {
  await store.close();
}
for (const p of problems) console.log(p);
console.log(summaryLine(decks.length, problems, all));
process.exit(decks.length > 0 && problems.length === 0 ? 0 : 1);
