/** FREE (Mongo read-only). THE HELD-ARM SMOKE (H1, #1993): every deck of the frozen-snapshot set (277: calibration decks and precons) through `simulateCanonical` on the product's "held" arm, a few trials each, and the decks that THROW are listed. Exit 1 on any. The choice (`choosePlain`) throws when its two phases disagree on a set, which only a non-monotone payability can make; this is what found it (precon/BuiltFromScratch_C14, trial 108, T12).
 *
 *  Usage: npx tsx packages/instruments/src/sim-held-smoke.ts [--trials N] [--turns N] [--only SUBSTRING] [--memo-check] [--no-cast-trigger] [--no-scaling]   (the product reads cast-trigger mana (L1) and scaling mana literally (L2), so the smoke does; `--no-cast-trigger` and `--no-scaling` opt out; `--memo-check` runs the engine with `memoCheck` on: every memo hit is recomputed and the committed steps are replayed under each reserve read; defaults 500 trials, 10 turns, every deck) */
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { connect, loadConfig, mongoLookup, parseDecklistSections } from "@edh-seer/data";
import { parseCommanderBox } from "@edh-seer/data/sections";
import type { Precon } from "@edh-seer/data/precons";
import { createTagsLookup } from "@edh-seer/tagger";
import { buildDeckCards } from "@edh-seer/matcher/deck-cards";
import { resolveDeck } from "@edh-seer/matcher/orchestrate";
import { canonicalDeck, noOpponentsOptions, seedOfText, simulateCanonical } from "@edh-seer/matcher/sim-entry";
import { simulateLegacy } from "@edh-seer/matcher/sim-engine-legacy";
import { answerNames } from "@edh-seer/matcher/sim-held-answers";
import { calibrationDecks, preconDecks } from "./frozen-snapshot-decks.js";
const { values } = parseArgs({ options: { trials: { type: "string" }, turns: { type: "string" }, only: { type: "string" }, "memo-check": { type: "boolean", default: false }, "no-cast-trigger": { type: "boolean", default: false }, "no-scaling": { type: "boolean", default: false } }, strict: true });
const only = values.only ?? "ALL";
const trials = Number(values.trials ?? 500), turns = Number(values.turns ?? 10);
const store = await connect(loadConfig());
const lookup = mongoLookup(store); const tagsLookup = createTagsLookup(store.db);
const precons = JSON.parse(readFileSync("packages/data/precons.json", "utf8")) as Precon[];
const all = [...calibrationDecks(), ...preconDecks(precons)].filter((d) => only === "ALL" || d.id.includes(only));
const bad: string[] = [];
for (const d of all) {
  const sections = parseDecklistSections(d.decklist);
  const cn = d.commanders?.trim() ? parseCommanderBox(d.commanders) : sections.commanders;
  const r = await resolveDeck(cn, sections.deck, lookup, []);
  const cmd = new Set(r.commanderResolved); const cards = await buildDeckCards(r.cards, lookup, tagsLookup);
  const commanders = cards.filter((c) => cmd.has(c.card.name)), library = cards.filter((c) => !cmd.has(c.card.name));
  const held = answerNames([...commanders, ...library]);
  try {
    if (values["memo-check"]) { const c = canonicalDeck(commanders, library); simulateLegacy(c.library, { trials, turns, seed: seedOfText(c.text), alsoPrice: c.commanders, holdUp: "held", memoCheck: true, ...noOpponentsOptions({ answers: held.answers, protection: held.protection, ...(values["no-cast-trigger"] ? {} : { castTriggerMana: true }), ...(values["no-scaling"] ? {} : { scalingLiteral: true }) }) } as never); }
    else simulateCanonical(commanders, library, { trials, turns, holdUp: "held", answers: held.answers, protection: held.protection, ...(values["no-cast-trigger"] ? {} : { castTriggerMana: true }), ...(values["no-scaling"] ? {} : { scalingLiteral: true }) } as never); if (only !== "ALL") console.log("ok", d.id); }
  catch (e) { bad.push(d.id); console.log("CRASH", d.id, (e as Error).message.slice(0, 120)); }
}
console.log("decks", all.length, "crashed", bad.length);
await store.close();
process.exit(bad.length === 0 ? 0 : 1);
