/** FREE (Mongo read-only; the fixture modes need no Mongo). THE FROZEN-REPORT SNAPSHOT RATCHET (#1846).
 *
 *  Every calibration decklist (71) and every precon (206) goes through `analyzeDecklist()` as the browser runs it, is
 *  reduced to a canonical form (see frozen-snapshot-core.ts: sorted keys, floats at 6 decimals, no clock) and is
 *  stored as one hash per deck plus one short hash per report field. Fails in BOTH directions, and names each deck and
 *  field that moved, so a change to the report is never silent. `--bank` records the new state; the PR says why.
 *
 *  Same population note as the other ratchets: it reads the live corpus, so it REFUSES a Mongo whose
 *  `cardTagsDerived` is not at DERIVE_VERSION (a stale corpus would print a move that is not the change under test).
 *
 *  Usage: npx tsx packages/instruments/src/frozen-snapshot.ts [--bank] [--only <deck id substring>]
 *         npx tsx packages/instruments/src/frozen-snapshot.ts --fixture | --bank-fixture | --capture-fixture
 *    default            run all 277 decks, diff against packages/instruments/frozen-snapshot.json, exit 1 on any move
 *    --bank             rewrite that snapshot (refused with --only)
 *    --only <s>         run and diff only the decks whose id contains <s> (a quick look; never banks)
 *    --fixture          Mongo-free: the 10 checked-in fixture decks against packages/instruments/frozen-snapshot-fixture.json
 *    --bank-fixture     Mongo-free: re-bank the fixture's expected digest after an intended report change (BOTH tiers move together: `--bank` too)
 *    --capture-fixture  Mongo: re-record the fixture INPUTS (cards, tags, tokens, combos) and re-bank its digest; only when
 *                       the card data or the choice of decks moved, not for a report change
 *    (exit 1 on any move; the lines say `deck: N field(s) moved` then `field  was -> now`) */
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { performance } from "node:perf_hooks";
import {
  calibrationDecks, digestDeck, digestFixture, emptySnapshot, fixtureSubset, preconDecks, type DeckInput,
} from "./frozen-snapshot-decks.js";
import { changed, diffSnapshots, formatDiff, serialiseSnapshot, type DeckDigest, type Snapshot } from "./frozen-snapshot-core.js";
import { EXPECTED, readInputs, recorder, writeInputs } from "./frozen-snapshot-fixture.js";

const SNAPSHOT = "packages/instruments/frozen-snapshot.json";
const { values } = parseArgs({
  options: {
    bank: { type: "boolean", default: false }, only: { type: "string" },
    fixture: { type: "boolean", default: false }, "bank-fixture": { type: "boolean", default: false }, "capture-fixture": { type: "boolean", default: false },
  },
  strict: true,
});

function compare(label: string, now: Record<string, DeckDigest>, banked: Snapshot, onlyDecks?: Set<string>): number {
  const bankedDecks = onlyDecks ? Object.fromEntries(Object.entries(banked.decks).filter(([d]) => onlyDecks.has(d))) : banked.decks;
  const d = diffSnapshots(now, bankedDecks);
  for (const line of formatDiff(d)) console.log(line);
  console.log(`${label}: ${Object.keys(now).length} decks, ${d.movedDecks.length} moved (${d.moved.length} fields), ${d.added.length} new, ${d.removed.length} gone`);
  if (!changed(d)) return 0;
  console.error(`the frozen report moved. If intended, re-bank BOTH tiers (--bank for the full snapshot, --bank-fixture for the fixture) and say in the PR why each deck moved.`);
  return 1;
}

const readSnapshot = (path: string | URL): Snapshot => JSON.parse(readFileSync(path, "utf8")) as Snapshot;

if (values.fixture || values["bank-fixture"]) {
  const t0 = performance.now();
  const now = await digestFixture(readInputs());
  console.log(`fixture: ${Object.keys(now).length} decks in ${((performance.now() - t0) / 1000).toFixed(1)} s`);
  if (values["bank-fixture"]) { writeFileSync(EXPECTED, serialiseSnapshot(emptySnapshot(now))); console.log("banked the fixture digest"); }
  else process.exit(compare("fixture", now, readSnapshot(EXPECTED)));
} else {
  const { connect, loadConfig, mongoLookup } = await import("@edh-seer/data");
  const { createTagsLookup, DERIVE_VERSION } = await import("@edh-seer/tagger");
  const { loadTokenTags } = await import("@edh-seer/matcher");
  const { versionDrift } = await import("./role-ratchet-core.js");
  const precons = JSON.parse(readFileSync("packages/data/precons.json", "utf8"));
  const store = await connect(loadConfig());
  const groups = await store.db.collection("cardTagsDerived").aggregate<{ _id: number | null; n: number }>([{ $group: { _id: "$deriveVersion", n: { $sum: 1 } } }]).toArray();
  const drift = versionDrift(groups, DERIVE_VERSION);
  if (drift.length > 0) {
    console.error(`cardTagsDerived is not at DERIVE_VERSION ${DERIVE_VERSION}: ${drift.map((g) => `v${g._id ?? "none"} x${g.n}`).join(", ")}. Re-run derive-corpus.`);
    await store.close();
    process.exit(1);
  }
  const lookup = mongoLookup(store), tagsLookup = createTagsLookup(store.db), tokenTags = await loadTokenTags(store.db);
  // The browser's `tokenText` (api.static.ts), read from `tokens.oracleText` the way build-static writes token-text.json, so the join that sets a token node's oracleText runs here too.
  const textById = new Map((await store.db.collection<{ _id: string; oracleText?: string }>("tokens").find({}, { projection: { oracleText: 1 } }).toArray()).flatMap((t) => (t.oracleText ? [[t._id, t.oracleText] as const] : [])));
  const live = async () => ({
    lookup, tagsLookup, tokenTags, tokenArt: async () => new Map<string, string>(),
    tokenText: async (ids: string[]) => new Map(ids.flatMap((id) => (textById.has(id) ? [[id, textById.get(id)!] as const] : []))),
  });
  const calibration = calibrationDecks(), preconInputs = preconDecks(precons);
  const all: DeckInput[] = [...calibration, ...preconInputs];

  if (values["capture-fixture"]) {
    const decks = fixtureSubset(calibration, preconInputs);
    const rec = recorder(live, decks);
    for (const deck of decks) await digestDeck(deck, rec.makeSources);
    const bytes = writeInputs(rec.inputs());
    const now = await digestFixture(readInputs());
    writeFileSync(EXPECTED, serialiseSnapshot(emptySnapshot(now)));
    console.log(`captured ${decks.length} fixture decks (${Object.keys(rec.inputs().cards).length} card names, ${rec.inputs().combos.length} combos), inputs ${bytes} bytes gzipped, digest banked`);
    await store.close();
  } else {
    if (values.bank && values.only) { console.error("--bank records the whole population; drop --only."); await store.close(); process.exit(1); }
    const decks = values.only ? all.filter((d) => d.id.includes(values.only!)) : all;
    if (decks.length === 0) { console.error(`no deck id contains ${JSON.stringify(values.only)}`); await store.close(); process.exit(1); }
    const t0 = performance.now();
    const now: Record<string, DeckDigest> = {};
    for (const [i, deck] of decks.entries()) {
      now[deck.id] = await digestDeck(deck, live);
      if ((i + 1) % 20 === 0) console.error(`${i + 1}/${decks.length} decks, ${((performance.now() - t0) / 1000).toFixed(0)} s`);
    }
    await store.close();
    const secs = ((performance.now() - t0) / 1000).toFixed(0);
    console.log(`ran ${decks.length} decks in ${secs} s (DERIVE_VERSION ${DERIVE_VERSION})`);
    if (values.bank) {
      writeFileSync(SNAPSHOT, serialiseSnapshot(emptySnapshot(now)));
      console.log(`banked ${decks.length} decks`);
    } else {
      process.exit(compare("frozen report", now, readSnapshot(SNAPSHOT), values.only ? new Set(decks.map((d) => d.id)) : undefined));
    }
  }
}
