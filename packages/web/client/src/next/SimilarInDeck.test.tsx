import { afterEach, expect, test } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { SimilarInDeck, SIMILAR_GLOSSARY, FOLD_ROWS } from "./SimilarInDeck.js";
import { SIM_DECK, SIM_SOURCE } from "./similar-in-deck-fixture.js";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { countBannedWords } from "@edh-seer/data/banned-words";
import { similarInDeckOf, similarRowsOf, TIER_LABEL } from "./similar-in-deck.js";
import { SAMPLE } from "../fixtures.js";

afterEach(cleanup);
const region = () => screen.getByRole("region", { name: "Similar in this deck" });
const rows = () => within(region()).queryAllByRole("listitem").filter((li) => li.querySelector(":scope > button[aria-controls]"));

test("pure rows: hit count, then edges, then name; a card with no hit is counted, an unread one is said apart", () => {
  const hit = (name: string) => ({ name }) as never;
  const out = similarRowsOf(
    new Map([["B", [hit("x")]], ["A", [hit("x")]], ["C", [hit("x"), hit("y")]], ["D", []]]),
    new Map([["A", 1], ["B", 5], ["C", 0], ["D", 9]]),
    ["A", "B", "C", "D", "E"],
  );
  expect(out.rows.map((r) => r.name)).toEqual(["C", "B", "A"]);
  expect(out.none).toBe(1);
  expect(out.noReading).toEqual(["E"]);
  expect(out.notFound).toEqual([]);
  const tie = similarRowsOf(new Map([["B", [hit("x")]], ["A", [hit("x")]]]), new Map(), ["B", "A"]);
  expect(tie.rows.map((r) => r.name)).toEqual(["A", "B"]);
});

test("a row per card with a hit: 'N similar in this deck' and the Plan table's edge count; the glossary and read share are there", async () => {
  render(<SimilarInDeck data={SIM_DECK} source={SIM_SOURCE} />);
  await waitFor(() => expect(rows().length).toBeGreaterThan(0));
  expect(screen.getByText(SIMILAR_GLOSSARY)).toBeTruthy();
  expect(document.body.textContent).toMatch(/Read: \d+ grammar-read · \d+ model-read · \d+ unread/);
  const computed = (await similarInDeckOf(SIM_DECK, SIM_SOURCE))!;
  expect(rows().map((li) => li.textContent)).toEqual(computed.rows.map((r) => `${r.name}: ${r.hits.length} similar in this deck · ${r.edges} ${r.edges === 1 ? "edge" : "edges"}`));
  expect(computed.rows.length).toBeGreaterThan(1);
  const line = within(region()).getByText(/no similar card in this deck\.$/);
  expect(line.textContent).toBe(`${computed.none} ${computed.none === 1 ? "card has" : "cards have"} no similar card in this deck.`);
});

test("tapping a row lists its hits with the drawer's tier heading, and the targets are at least 44 px", async () => {
  render(<SimilarInDeck data={SIM_DECK} source={SIM_SOURCE} />);
  await waitFor(() => expect(rows().length).toBeGreaterThan(0));
  const computed = (await similarInDeckOf(SIM_DECK, SIM_SOURCE))!;
  const first = computed.rows[0]!;
  const btn = within(rows()[0]!).getByRole("button");
  expect(btn.className).toMatch(/min-h-11/);
  expect(btn.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(btn);
  expect(btn.getAttribute("aria-expanded")).toBe("true");
  const items = within(rows()[0]!).getAllByRole("listitem");
  expect(items.map((li) => li.querySelector("span")!.textContent)).toEqual(first.hits.map((h) => h.name));
  for (const [i, h] of first.hits.entries()) {
    expect(items[i]!.textContent).toContain(TIER_LABEL[h.tier]);
    for (const c of h.chips) expect(items[i]!.textContent).toContain(c.label);
    for (const c of h.deckChips.filter((x) => x.dim !== "deck")) expect(items[i]!.textContent).toContain(c.label);
  }
});

test("a source that cannot give tags says so and shows no row", async () => {
  render(<SimilarInDeck data={SIM_DECK} source={{ readStateOf: () => "grammar-read" }} />);
  expect(await screen.findByText(/records for this analysis are not available/)).toBeTruthy();
  expect(rows()).toHaveLength(0);
});

test("a deck whose cards the lookup does not know lists no row and names the cards it could not read", async () => {
  render(<SimilarInDeck data={SAMPLE} source={{ ...SIM_SOURCE, findByName: async () => null } as typeof SIM_SOURCE} />);
  expect(await screen.findByText(/not found in the records/)).toBeTruthy();
  expect(rows()).toHaveLength(0);
});

test("the first twelve rows show, a 44 px button reveals the rest", async () => {
  expect(FOLD_ROWS).toBe(12);
  render(<SimilarInDeck data={SIM_DECK} source={SIM_SOURCE} fold={1} />);
  await waitFor(() => expect(rows().length).toBe(1));
  const total = (await similarInDeckOf(SIM_DECK, SIM_SOURCE))!.rows.length;
  expect(total).toBeGreaterThan(1);
  const btn = screen.getByRole("button", { name: `Show all ${total} cards` });
  expect(btn.className).toMatch(/min-h-11/);
  fireEvent.click(btn);
  expect(rows()).toHaveLength(total);
  expect(btn.getAttribute("aria-expanded")).toBe("true");
});

test("computed once per deck: a re-render with the same analysis and source reads the lookup no more, a new analysis does", async () => {
  let reads = 0;
  const source = { ...SIM_SOURCE, findByName: async (n: string) => { reads++; return SIM_SOURCE.findByName(n); } };
  const { rerender } = render(<SimilarInDeck data={SIM_DECK} source={source} />);
  await waitFor(() => expect(rows().length).toBeGreaterThan(0));
  const once = reads;
  expect(once).toBeGreaterThan(0);
  rerender(<SimilarInDeck data={SIM_DECK} source={source} />);
  fireEvent.click(within(rows()[0]!).getByRole("button"));
  expect(reads).toBe(once);
  rerender(<SimilarInDeck data={{ ...SIM_DECK }} source={source} />);
  await waitFor(() => expect(reads).toBeGreaterThan(once));
});

test("the tier labels: same, close and output are the drawer's own words, and the outcome label passes the ban list", () => {
  const drawer = readFileSync(join(import.meta.dirname, "../components/SimilarCards.tsx"), "utf8");
  for (const tier of ["same", "close", "output"] as const) expect(drawer).toContain(`{ tier: "${tier}", heading: "${TIER_LABEL[tier]}" }`);
  for (const label of Object.values(TIER_LABEL)) expect(countBannedWords(label), label).toEqual({});
  expect(Object.keys(countBannedWords("Damage instead of life loss, or the reverse"))).toEqual(["instead of"]);
});

test("a card with null tags is 'no reading to compare', not 'not found in the records'; a card the lookup lacks is the reverse", async () => {
  const unreadId = SIM_SOURCE.findByName("sol ring").then((d) => d!._id);
  const id = await unreadId;
  const source = {
    ...SIM_SOURCE,
    findOne: async (i: string) => (i === id ? null : SIM_SOURCE.findOne(i)),
    findByName: async (n: string) => (n === "swords to plowshares" ? null : SIM_SOURCE.findByName(n)),
  } as typeof SIM_SOURCE;
  render(<SimilarInDeck data={SIM_DECK} source={source} />);
  expect(await screen.findByText("1 card has no reading to compare.")).toBeTruthy();
  expect(screen.getByText("1 card was not found in the records and is not compared.")).toBeTruthy();
  const out = (await similarInDeckOf(SIM_DECK, source))!;
  expect(out.noReading).toEqual(["Sol Ring"]);
  expect(out.notFound).toEqual(["Swords to Plowshares"]);
});
