import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { type Snapshot } from "./frozen-snapshot-core.js";
import { readExpected } from "./frozen-snapshot-fixture.js";

/** THE TWO BANKS MUST AGREE (#1846 review). The fixture digest is banked by `--bank-fixture` and the full one by `--bank`; a PR that
 *  re-banks only one leaves the other tier green and the two quietly disagreeing about the same deck. Every fixture deck's whole hash and
 *  every one of its field hashes must equal that deck's entry in the full snapshot. Reads two checked-in files; no analysis, no Mongo.
 *  The full snapshot's path can be overridden for the red demonstration (a copy with one field hash edited). */
const FULL = process.env.FROZEN_FULL_SNAPSHOT ?? new URL("../frozen-snapshot.json", import.meta.url);

test("every fixture deck's digest equals its entry in the full snapshot, hash and fields", () => {
  const fixture = readExpected();
  const full = JSON.parse(readFileSync(FULL, "utf8")) as Snapshot;
  const ids = Object.keys(fixture.decks);
  expect(ids.length).toBeGreaterThan(0);
  const missing = ids.filter((id) => !(id in full.decks));
  expect(missing, "fixture decks absent from the full snapshot").toEqual([]);
  // NOT `diffSnapshots`: it skips a deck whose whole hash is equal, and an entry whose field hashes were edited by hand (or banked by a different run) keeps its hash.
  const lines = ids.flatMap((id) => {
    const a = fixture.decks[id]!, b = full.decks[id]!;
    const bad = [...new Set([...Object.keys(a.fields), ...Object.keys(b.fields)])].sort().filter((f) => a.fields[f] !== b.fields[f]).map((f) => `    ${f}  fixture ${a.fields[f] ?? "(absent)"}, full ${b.fields[f] ?? "(absent)"}`);
    return a.hash !== b.hash || bad.length > 0 ? [`${id}: hash fixture ${a.hash}, full ${b.hash}`, ...bad] : [];
  });
  expect(lines, "the two banks disagree: re-bank BOTH, --bank (Mongo, full) and --bank-fixture").toEqual([]);
  expect(fixture.fixed).toEqual(full.fixed);
  expect(fixture.floatDecimals).toBe(full.floatDecimals);
});
