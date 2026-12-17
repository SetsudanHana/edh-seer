/** FREE (Mongo read-only), REPORT-ONLY. THE CLAUSE SHADOW (E5b T1, #1993): over the 277 decks (OWN-71 + PRE-206), every card in one class (kept / gained / changed / lost / neither) by comparing today's extractors with the ClauseDefs compiled
 *  from the card form. The pure half, with the definitions, is `clause-shadow-core.ts`. DeckCards are built from Mongo tags (full `units`), as `sim-unread.ts` does.
 *
 *  Usage: npx tsx packages/instruments/src/clause-shadow.ts [--out <report.md>]   (JSON beside it, same stem) */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { connect, loadConfig, mongoLookup, parseDecklistSections } from "@edh-seer/data";
import { parseCommanderBox } from "@edh-seer/data/sections";
import type { Precon } from "@edh-seer/data/precons";
import { createTagsLookup, DERIVE_VERSION } from "@edh-seer/tagger";
import { buildDeckCards } from "@edh-seer/matcher/deck-cards";
import { resolveDeck } from "@edh-seer/matcher/orchestrate";
import { calibrationDecks, preconDecks } from "./frozen-snapshot-decks.js";
import { reportOf, shadowOf, summarise, worklistOf, type ShadowDeck } from "./clause-shadow-core.js";

const { values } = parseArgs({ options: { out: { type: "string" } }, strict: true });
// The default is a fresh private directory (mkdtemp, mode 0700), never a fixed name in the shared temp dir.
const out = values.out ?? join(mkdtempSync(join(tmpdir(), "edh-seer-clause-shadow-")), "clause-shadow.md");
const commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], { encoding: "utf8" }).trim();

const store = await connect(loadConfig());
const lookup = mongoLookup(store);
const tagsLookup = createTagsLookup(store.db);
const precons = JSON.parse(readFileSync("packages/data/precons.json", "utf8")) as Precon[];
const decks: ShadowDeck[] = [];
for (const d of [...calibrationDecks(), ...preconDecks(precons)]) {
  const sections = parseDecklistSections(d.decklist);
  const commanderNames = d.commanders?.trim() ? parseCommanderBox(d.commanders) : sections.commanders;
  const r = await resolveDeck(commanderNames, sections.deck, lookup, []);
  if (r.missing.length > 0) throw new Error(`${d.id}: ${r.missing.length} card(s) did not resolve`);
  const cmd = new Set(r.commanderResolved);
  const cards = await buildDeckCards(r.cards, lookup, tagsLookup);
  decks.push({ id: d.id, commanders: cards.filter((dc) => cmd.has(dc.card.name)), library: cards.filter((dc) => !cmd.has(dc.card.name)) });
}
await store.close();

const shadow = shadowOf(decks);
const meta = { deriveVersion: DERIVE_VERSION, commit };
writeFileSync(out, reportOf(shadow, meta));
writeFileSync(out.replace(/\.md$/, "") + ".json", JSON.stringify({ meta, decks: shadow.decks, distinct: shadow.distinct, deckDependent: shadow.deckDependent, summary: summarise(shadow.rows), scry: shadow.scry, reveal: shadow.reveal, worklist: worklistOf(shadow.rows), rows: shadow.rows }, null, 1) + "\n");
const s = summarise(shadow.rows);
console.log(`clause-shadow: DERIVE_VERSION ${DERIVE_VERSION}; commit ${commit}; ${shadow.decks} decks; ${shadow.distinct} distinct cards`);
console.log(`reveal compiled clauses ${JSON.stringify(shadow.reveal)}`);
console.log(`scry/surveil compiled clauses ${JSON.stringify(shadow.scry)}`);
console.log(`distinct ${JSON.stringify(s.distinct)}\nweighted ${JSON.stringify(s.weighted)}\nwritten ${out}`);
