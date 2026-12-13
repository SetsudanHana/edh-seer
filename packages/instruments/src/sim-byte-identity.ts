/** FREE (Mongo read-only; Chromium via Playwright). THE BYTE-IDENTITY GATE for the rebuilt simulation (rebuild unit 4.1, #1955; spec D1 §5).
 *
 *  Twenty decks fixed by name (10 owner decks, 10 precons; `sim-byte-identity-core.ts`), each at 2,000 trials, 15 turns, three arms
 *  (greedy, hold-up-2 the numeric reference, hold-up the product's H1 arm), through `simulateCanonical`: run TWICE in Node and ONCE in Chromium. The serialised JSON of each run is compared
 *  byte for byte. Exit 1 on any difference.
 *
 *  Usage: npx tsx packages/instruments/src/sim-byte-identity.ts [--trials N] [--turns N] [--no-chromium]
 *  Chromium: `require("playwright")` from this repo; `PLAYWRIGHT_MODULE=/path/to/playwright` names another install (the one whose browser build
 *  is on this machine). `--trials`/`--turns` shrink a smoke run and are printed; the gate is the defaults. */
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { performance } from "node:perf_hooks";
import { build } from "esbuild";
import { CALIBRATION_DECKS, connect, loadConfig, mongoLookup, parseDecklistSections } from "@edh-seer/data";
import { parseCommanderBox } from "@edh-seer/data/sections";
import { preconDecklist, type Precon } from "@edh-seer/data/precons";
import { createTagsLookup } from "@edh-seer/tagger";
import { buildDeckCards } from "@edh-seer/matcher/deck-cards";
import { resolveDeck } from "@edh-seer/matcher/orchestrate";
import { simulateCanonical } from "@edh-seer/matcher/sim-entry";
import { answerNames } from "@edh-seer/matcher/sim-held-answers";
import {
  OWNER_DECKS, PRECON_DECKS, runArms, summarise, TRIALS, TURNS, type DeckInputs, type DeckRun,
} from "./sim-byte-identity-core.js";

const { values } = parseArgs({
  options: { trials: { type: "string" }, turns: { type: "string" }, "no-chromium": { type: "boolean", default: false } },
  strict: true,
});
const trials = values.trials ? Number(values.trials) : TRIALS;
const turns = values.turns ? Number(values.turns) : TURNS;

const store = await connect(loadConfig());
const lookup = mongoLookup(store);
const tagsLookup = createTagsLookup(store.db);

/** One deck as the entry takes it: resolved by the report's own `resolveDeck`, commanders split from the library the way `analyze.ts` splits them. */
async function load(id: string, decklist: string, commanderBox?: string): Promise<DeckInputs> {
  const sections = parseDecklistSections(decklist);
  const commanderNames = commanderBox?.trim() ? parseCommanderBox(commanderBox) : sections.commanders;
  const r = await resolveDeck(commanderNames, sections.deck, lookup, []);
  if (r.missing.length > 0) throw new Error(`${id}: ${r.missing.length} card(s) did not resolve: ${r.missing.slice(0, 5).join(", ")}`);
  const cmd = new Set(r.commanderResolved);
  const cards = await buildDeckCards(r.cards, lookup, tagsLookup);
  const library = cards.filter((dc) => !cmd.has(dc.card.name));
  const held = answerNames(cards);
  return { id, commanders: cards.filter((dc) => cmd.has(dc.card.name)), library, answers: [...held.answers].sort(), protection: [...held.protection].sort() };
}

const precons = JSON.parse(readFileSync("packages/data/precons.json", "utf8")) as Precon[];
const decks: DeckInputs[] = [];
for (const name of OWNER_DECKS) decks.push(await load(`owner/${name}`, readFileSync(join(CALIBRATION_DECKS, `${name}.txt`), "utf8")));
for (const name of PRECON_DECKS) {
  const p = precons.find((x) => x.fileName === name);
  if (!p) throw new Error(`no precon named ${name}`);
  decks.push(await load(`precon/${name}`, preconDecklist(p), p.commanders.join("\n")));
}
await store.close();
console.log(`${decks.length} decks resolved (${decks.filter((d) => d.commanders.length === 0).length} without a commander); trials ${trials}, turns ${turns}${trials !== TRIALS || turns !== TURNS ? "  (NOT the gate's 2000/15)" : ""}`);

const nodeRun = (label: string): { label: string; runs: DeckRun[] } => {
  const runs = decks.map((d) => runArms(simulateCanonical, d, () => performance.now(), trials, turns));
  console.log(`${label}: ${runs.length} decks, ${Math.round(runs.reduce((s, r) => s + r.ms, 0))} ms`);
  return { label, runs };
};
const all = [nodeRun("node-1"), nodeRun("node-2")];

if (!values["no-chromium"]) {
  const bundle = await build({
    entryPoints: [new URL("./sim-byte-identity-browser.ts", import.meta.url).pathname], bundle: true, write: false, format: "iife",
    platform: "browser", logLevel: "silent",
  });
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE ?? "playwright") as typeof import("playwright");
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(0);
    await page.addScriptTag({ content: bundle.outputFiles[0]!.text });
    console.log(`chromium: ${browser.version()}`);
    const t0 = performance.now();
    // The decks go in as JSON; the page computes and hands back the serialised arms, so Chromium needs no Mongo.
    const job = { decks, trials, turns };
    const runs = await page.evaluate(
      (j) => (globalThis as unknown as { simByteIdentity: (x: typeof j) => unknown }).simByteIdentity(j),
      job,
    ) as DeckRun[];
    console.log(`chromium: ${runs.length} decks, ${Math.round(performance.now() - t0)} ms wall`);
    all.push({ label: "chromium", runs });
  } finally { await browser.close(); }
}

const s = summarise(all);
for (const line of s.lines) console.log(line);
console.log(s.ok ? "byte identity: PASS" : "byte identity: FAIL");
process.exit(s.ok ? 0 : 1);
