import { expect, test } from "vitest";
import { normalizeName } from "@edh-seer/data/names";
import { analyzeDecklist } from "@edh-seer/matcher/orchestrate";
import { canonicalText, diffSnapshots, digestOf, formatDiff } from "./frozen-snapshot-core.js";
import { fixtureSources, readExpected, readInputs, type FixtureInputs } from "./frozen-snapshot-fixture.js";

/** THE TWO ACCEPTANCE CASES OF THE FROZEN-REPORT SNAPSHOT (#1846), on the cheapest fixture deck (about 3 s of simulation, so each test carries an
 *  explicit 60 s budget):
 *   1. two runs on the same tree are BYTE-IDENTICAL, in the full canonical text and in the digest;
 *   2. flip one card's role in the fixture and the snapshot moves, naming that deck and the report fields it moved. */
const DECK = "precon/NecronDynastiesCollectorSEdition_40K";
const inputs = readInputs();
const deck = inputs.decks.find((d) => d.id === DECK)!;
const analyse = (i: FixtureInputs) => analyzeDecklist(deck.decklist, deck.commanders, fixtureSources(i));

test("two runs over the same inputs are byte-identical, and match the banked digest", async () => {
  const [a, b] = [await analyse(inputs), await analyse(inputs)];
  expect(canonicalText(b)).toBe(canonicalText(a));
  expect(JSON.stringify(digestOf(b))).toBe(JSON.stringify(digestOf(a)));
  expect(digestOf(a)).toEqual(readExpected().decks[DECK]);
}, 60_000);

test("flipping one card's role moves the snapshot and names the deck and the fields", async () => {
  const base = await analyse(inputs);
  // A card the report gives the ramp role, and the same deck with that card's abilities and mana lines taken off its tags: its role flips.
  const card = base.report.cards.find((c) => c.roles?.includes("ramp"))!;
  const doc = inputs.cards[normalizeName(card.cardName ?? card.name)]!;
  const flipped: FixtureInputs = { ...inputs, tags: { ...inputs.tags, [doc._id]: { ...inputs.tags[doc._id]!, abilities: [], manaLines: undefined } } };
  const after = await analyse(flipped);
  expect(after.report.cards.find((c) => c.name === card.name)!.roles ?? []).not.toContain("ramp");
  const d = diffSnapshots({ [DECK]: digestOf(after) }, { [DECK]: readExpected().decks[DECK]! });
  expect(d.movedDecks).toEqual([DECK]);
  expect(d.moved.map((m) => m.field)).toContain("report.cards");
  expect(formatDiff(d)[0]).toBe(`${DECK}: ${d.moved.length} field(s) moved`);
  expect(formatDiff(d).join("\n")).toMatch(/report\.cards {2}[0-9a-f]{10} -> [0-9a-f]{10}/);
}, 60_000);
