/** FREE (Mongo read-only). THE FROZEN-EQUALITY GATE for the rebuilt simulation (rebuild unit 4.2, #1959; spec D1 3.2 F4).
 *
 *  Every calibration deck (OWN-71) and every precon (PRE-206), 2,000 trials, seed 20260822: the frozen greedy call (`combatTo: 20`) against the rebuilt one (no `combatTo`, every new option off), and the
 *  hold-up-2 call against its rebuilt twin. `manaAt`, `byCard`, `byCardCastable`, `byCardHeld` and `seenShare` are compared byte for byte on every priced turn. Prints the decks, the number differing and the time;
 *  exit 1 on any difference.
 *
 *  Usage: npx tsx packages/instruments/src/sim-frozen-equality.ts [--trials N] [--only <deck id substring>]
 *  Decks are loaded the way `sim-byte-identity.ts` loads them: `resolveDeck`, then `buildDeckCards`, commanders split from the library. `--trials`/`--only` shrink a smoke run and are printed; the gate is the default. */
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { performance } from "node:perf_hooks";
import { connect, loadConfig, mongoLookup, parseDecklistSections } from "@edh-seer/data";
import { parseCommanderBox } from "@edh-seer/data/sections";
import type { Precon } from "@edh-seer/data/precons";
import { createTagsLookup } from "@edh-seer/tagger";
import { buildDeckCards } from "@edh-seer/matcher/deck-cards";
import { resolveDeck } from "@edh-seer/matcher/orchestrate";
import { calibrationDecks, preconDecks } from "./frozen-snapshot-decks.js";
import { runDeck, summarise, TRIALS, type DeckInputs, type DeckRun } from "./sim-frozen-equality-core.js";

const { values } = parseArgs({ options: { trials: { type: "string" }, only: { type: "string" } }, strict: true });
const trials = values.trials ? Number(values.trials) : TRIALS;

const store = await connect(loadConfig());
const lookup = mongoLookup(store);
const tagsLookup = createTagsLookup(store.db);

async function load(id: string, decklist: string, commanderBox?: string): Promise<DeckInputs> {
  const sections = parseDecklistSections(decklist);
  const commanderNames = commanderBox?.trim() ? parseCommanderBox(commanderBox) : sections.commanders;
  const r = await resolveDeck(commanderNames, sections.deck, lookup, []);
  if (r.missing.length > 0) throw new Error(`${id}: ${r.missing.length} card(s) did not resolve: ${r.missing.slice(0, 5).join(", ")}`);
  const cmd = new Set(r.commanderResolved);
  const cards = await buildDeckCards(r.cards, lookup, tagsLookup);
  return { id, commanders: cards.filter((dc) => cmd.has(dc.card.name)), library: cards.filter((dc) => !cmd.has(dc.card.name)) };
}

const precons = JSON.parse(readFileSync("packages/data/precons.json", "utf8")) as Precon[];
const inputs = [...calibrationDecks(), ...preconDecks(precons)].filter((d) => values.only === undefined || d.id.includes(values.only));
const decks: DeckInputs[] = [];
for (const d of inputs) decks.push(await load(d.id, d.decklist, d.commanders));
await store.close();
console.log(`${decks.length} decks resolved (${decks.filter((d) => d.commanders.length === 0).length} without a commander); trials ${trials}${trials !== TRIALS || values.only !== undefined ? "  (NOT the gate's full run)" : ""}`);

const runs: DeckRun[] = decks.map((d) => runDeck(d, () => performance.now(), trials));
const s = summarise(runs);
for (const line of s.lines) console.log(line);
console.log(s.ok ? "frozen equality: PASS" : "frozen equality: FAIL");
process.exit(s.ok ? 0 : 1);
