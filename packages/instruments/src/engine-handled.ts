/** FREE (Mongo read-only). THE HANDLED-SHARE RATCHET (unit E5c, #1993). Over OWN-71 + PRE-206 (the sim instruments' 277 decks), per deck and overall: the printed clauses the engine HANDLES, the ones it leaves UNHANDLED by class
 *  (benefit / drawback / unknown) and the ones that NEED OPPONENTS. The verdicts are E0's WITH the stored clause records (`classifyWith`, `readCensusRecords`: what the precon build passes), and the result is the real join:
 *  `simulatePair` with `clauseReads` at 1 trial. The snapshot is `packages/instruments/engine-handled.json`, stamped with DERIVE_VERSION.
 *  Exit 1 when the overall handled share FALLS, and exit 1 when it RISES (or any count moves) and is not banked, as `scripts/check_ceiling_count.mjs` does. `--bank` rewrites the snapshot.
 *
 *  Usage: npx tsx packages/instruments/src/engine-handled.ts [--bank] */
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { connect, loadConfig, mongoLookup, parseDecklistSections } from "@edh-seer/data";
import { normalizeName } from "@edh-seer/data/names";
import { parseCommanderBox } from "@edh-seer/data/sections";
import type { Precon } from "@edh-seer/data/precons";
import { createTagsLookup, DERIVE_VERSION, readCensusRecords } from "@edh-seer/tagger";
import { buildDeckCards } from "@edh-seer/matcher/deck-cards";
import { resolveDeck } from "@edh-seer/matcher/orchestrate";
import { classifyWith, type CardCensus } from "@edh-seer/matcher/sim-clause-census";
import { canonicalDeck, simulatePair } from "@edh-seer/matcher/sim-entry";
import { answerNames } from "@edh-seer/matcher/sim-held-answers";
import { calibrationDecks, preconDecks } from "./frozen-snapshot-decks.js";
import { compareToSnapshot, countsOf, drawbackUnhandledShare, handledShare, snapshotProblems, sumCounts, type HandledSnapshot } from "./engine-handled-core.js";

const SNAPSHOT = "packages/instruments/engine-handled.json";
const { values } = parseArgs({ options: { bank: { type: "boolean", default: false } }, strict: true });

const store = await connect(loadConfig());
const lookup = mongoLookup(store);
const tagsLookup = createTagsLookup(store.db);
const precons = JSON.parse(readFileSync("packages/data/precons.json", "utf8")) as Precon[];
const inputs = [...calibrationDecks(), ...preconDecks(precons)];

const decks: Record<string, ReturnType<typeof countsOf>> = {};
for (const d of inputs) {
  const sections = parseDecklistSections(d.decklist);
  const commanderNames = d.commanders?.trim() ? parseCommanderBox(d.commanders) : sections.commanders;
  const r = await resolveDeck(commanderNames, sections.deck, lookup, []);
  if (r.missing.length > 0) throw new Error(`${d.id}: ${r.missing.length} card(s) did not resolve: ${r.missing.slice(0, 5).join(", ")}`);
  const cmd = new Set(r.commanderResolved);
  const cards = await buildDeckCards(r.cards, lookup, tagsLookup);
  // the census of each distinct card, as the precon build computes it (build-precons.mts `readsOf`)
  const ids = new Map<string, string>();
  for (const dc of cards) { const doc = await lookup.findByName(normalizeName(dc.card.name)); if (doc) ids.set(dc.card.name, doc._id); }
  const recs = await readCensusRecords(store.db as never, [...new Set(ids.values())]);
  const reads = new Map<string, CardCensus>();
  for (const [name, id] of ids) reads.set(name, classifyWith(cards.find((dc) => dc.card.name === name)!.card, (recs.get(id) ?? {}) as never));
  const c = canonicalDeck(cards.filter((dc) => cmd.has(dc.card.name)), cards.filter((dc) => !cmd.has(dc.card.name)));
  const held = answerNames([...c.commanders, ...c.library]);
  const pair = simulatePair(c.commanders, c.library, { trials: 1, turns: 10, answers: held.answers, protection: held.protection, clauseReads: reads });
  const g = pair.greedy as unknown as { unhandled: { clause: number; class: "benefit" | "drawback" | "unknown" }[]; needsOpponents: unknown[] };
  // the same distinct tagged cards the join walks: the clauses with rules text
  const names = new Set([...c.commanders, ...c.library].filter((dc) => dc.tags !== null).map((dc) => dc.card.name));
  let total = 0;
  for (const n of names) total += reads.get(n)?.clauses.filter((k) => k.rules).length ?? 0;
  // A CARD-LEVEL row (clause -1: the card's unknownTriggers, or an unclaimed action naming no rules clause) is a unit of its own beside the clauses: it counts in the total so handled = total - unhandled - needsOpponents holds.
  total += g.unhandled.filter((u) => u.clause < 0).length;
  decks[d.id] = countsOf(total, g.unhandled, g.needsOpponents.length);
}
await store.close();

const now: HandledSnapshot = { format: 1, deriveVersion: DERIVE_VERSION, decks, overall: sumCounts(Object.values(decks)) };
const bad = snapshotProblems(now);
if (bad.length > 0) { console.error(bad.join("\n")); process.exit(1); }
const o = now.overall;
const pct = (x: number): string => `${(100 * x).toFixed(2)}%`;
console.log(`engine-handled: DERIVE_VERSION ${DERIVE_VERSION}; ${Object.keys(decks).length} decks; ${o.total} clauses: handled ${o.handled} (${pct(handledShare(o))}), unhandled ${o.unhandled.benefit + o.unhandled.drawback + o.unhandled.unknown} (benefit ${o.unhandled.benefit}, drawback ${o.unhandled.drawback}, unknown ${o.unhandled.unknown}), needsOpponents ${o.needsOpponents}; drawback-unhandled share ${pct(drawbackUnhandledShare(o))}`);

if (values.bank) {
  writeFileSync(SNAPSHOT, `${JSON.stringify(now, null, 1)}\n`);
  console.log(`banked ${SNAPSHOT}`);
} else {
  const v = compareToSnapshot(now, JSON.parse(readFileSync(SNAPSHOT, "utf8")) as HandledSnapshot);
  console.log(`engine-handled: ${v.message}`);
  if (v.exit !== 0) process.exit(1);
}
