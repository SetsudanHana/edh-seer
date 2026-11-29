import { expect, test } from "vitest";
import { diffSnapshots, formatDiff } from "./frozen-snapshot-core.js";
import { digestDeck } from "./frozen-snapshot-decks.js";
import { fixtureSources, readExpected, readInputs } from "./frozen-snapshot-fixture.js";

/** THE MONGO-FREE TIER OF THE FROZEN-REPORT SNAPSHOT (#1846), calibration half. Each fixture deck goes through `analyzeDecklist` over its
 *  checked-in cards and tags and must match its banked digest; a failure lists the deck and every report field that moved.
 *  To re-bank after an intended report change: `npx tsx packages/instruments/src/frozen-snapshot.ts --bank-fixture` (no Mongo).
 *  One test per deck, and the two kinds in two files so vitest runs them in parallel: a deck is 3-6 s of mana simulation, so each carries an explicit
 *  60 s budget (like the census tests), not the 5 s default it would sit on.  */
const inputs = readInputs();
const expected = readExpected();
const sources = fixtureSources(inputs);

test.each(inputs.decks.filter((d) => d.id.startsWith("calibration/")).map((d) => [d.id, d] as const))("%s matches its banked digest", async (id, deck) => {
  const now = { [id]: await digestDeck(deck, sources) };
  const d = diffSnapshots(now, { [id]: expected.decks[id]! });
  expect(formatDiff(d), "the frozen report moved; re-bank with --bank-fixture if intended").toEqual([]);
}, 60_000);

test("the fixture covers the banked decks, no more and no fewer", () => {
  expect(inputs.decks.map((d) => d.id).sort()).toEqual(Object.keys(expected.decks).sort());
});
