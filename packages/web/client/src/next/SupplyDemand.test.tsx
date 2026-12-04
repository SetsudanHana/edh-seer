import { afterEach, expect, test } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { SupplyDemand, SUPPLY_GLOSSARY, FOLD_ROWS } from "./SupplyDemand.js";
import { SD_DECK, SD_SOURCE } from "./supply-demand-fixture.js";
import { SAMPLE } from "../fixtures.js";

afterEach(cleanup);
const rows = () => within(screen.getByRole("region", { name: "Supply and demand" })).queryAllByRole("listitem").filter((li) => li.hasAttribute("title"));

test("one row per key, as 'label: P producers · C consumers', the busiest first, with the glossary and read share", async () => {
  render(<SupplyDemand data={SD_DECK} source={SD_SOURCE} />);
  await waitFor(() => expect(rows().length).toBeGreaterThan(3));
  expect(screen.getByText(SUPPLY_GLOSSARY)).toBeTruthy();
  const dies = rows().find((li) => /^a creature dying:/.test(li.textContent!))!;
  expect(dies.textContent).toBe("a creature dying: 2 producers · 3 consumers");
  const sizes = rows().map((li) => { const p = /(\d+) producers?/.exec(li.textContent!), c = /(\d+) consumers?/.exec(li.textContent!)!; return Number(p?.[1] ?? 0) + Number(c[1]); });
  expect(sizes).toEqual([...sizes].sort((a, b) => b - a));
  expect(document.body.textContent).toMatch(/Read: \d+ grammar-read · \d+ model-read · \d+ unread/);
});

test("tapping P or C lists the names, a card in two copies once with its count; targets are at least 44 px", async () => {
  render(<SupplyDemand data={SD_DECK} source={SD_SOURCE} />);
  await waitFor(() => expect(rows().length).toBeGreaterThan(3));
  const dies = rows().find((li) => /^a creature dying:/.test(li.textContent!))!;
  const [p, c] = within(dies).getAllByRole("button");
  expect(p!.className).toMatch(/min-h-11/);
  expect(c!.className).toMatch(/min-h-11/);
  fireEvent.click(p!);
  expect(within(dies).getAllByRole("listitem").map((l) => l.textContent).sort()).toEqual(["Pit Altar", "Skull Marshal"]);
  fireEvent.click(c!);
  expect(within(dies).getAllByRole("listitem").map((l) => l.textContent).sort()).toEqual(["Bone Reader", "Grave Pilferer ×2"]);
  expect(p!.getAttribute("aria-expanded")).toBe("false");
});

test("a source that cannot give a card's tags says so and shows no row", async () => {
  render(<SupplyDemand data={SD_DECK} source={{ readStateOf: () => "grammar-read" }} />);
  expect(await screen.findByText(/records for this analysis are not available/)).toBeTruthy();
  expect(rows()).toHaveLength(0);
});

test("a deck with no cards the lookup knows has no rows and says so", async () => {
  render(<SupplyDemand data={SAMPLE} source={{ ...SD_SOURCE, findByName: async () => null } as typeof SD_SOURCE} />);
  expect(await screen.findByText(/no resource/i)).toBeTruthy();
});

test("the section prints no ratio, no percentage and no availability", async () => {
  render(<SupplyDemand data={SD_DECK} source={SD_SOURCE} />);
  await waitFor(() => expect(rows().length).toBeGreaterThan(3));
  const text = screen.getByRole("region", { name: "Supply and demand" }).textContent!;
  expect(text).not.toMatch(/%|\bper\b|\d\s*\/\s*\d|\bavailable\b|\bratio\b/i);
  expect(text).not.toMatch(/starved|overfed|short|enough/i);
});

test("the first twelve rows show, a 44 px button reveals the rest, and fewer rows than that have no button", async () => {
  expect(FOLD_ROWS).toBe(12);
  render(<SupplyDemand data={SD_DECK} source={SD_SOURCE} fold={2} />);
  await waitFor(() => expect(rows().length).toBe(2));
  const all = await import("./supply-demand.js").then((m) => m.supplyDemandOf(SD_DECK.report, SD_SOURCE)).then((r) => r.rows.length);
  expect(all).toBeGreaterThan(2);
  const btn = screen.getByRole("button", { name: `Show all ${all} resources` });
  expect(btn.className).toMatch(/min-h-11/);
  expect(btn.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(btn);
  expect(rows()).toHaveLength(all);
  expect(btn.getAttribute("aria-expanded")).toBe("true");
  cleanup();
  render(<SupplyDemand data={SD_DECK} source={SD_SOURCE} />);
  await waitFor(() => expect(rows().length).toBe(all));
  expect(screen.queryByRole("button", { name: /Show all/ })).toBeNull();
});

test("a line says the rows are resources at least one card in the deck asks for", async () => {
  render(<SupplyDemand data={SD_DECK} source={SD_SOURCE} />);
  expect(await screen.findByText(/at least one card in the deck asks for/)).toBeTruthy();
});

test("a row that needs no particular card shows no producer count and no producer button, and its consumers still open", async () => {
  render(<SupplyDemand data={SD_DECK} source={SD_SOURCE} />);
  await waitFor(() => expect(rows().length).toBeGreaterThan(3));
  const own = screen.getAllByTitle("enters:type:artifact")[0]!;
  expect(own.textContent).toMatch(/: needs no particular card · 2 consumers$/);
  expect(own.textContent).not.toMatch(/producer/);
  const buttons = within(own).getAllByRole("button");
  expect(buttons).toHaveLength(1);
  fireEvent.click(buttons[0]!);
  expect(within(own).getAllByRole("listitem").map((l) => l.textContent).sort()).toEqual(["Own Entry A (only its own)", "Own Entry B (only its own)"]);
});

test("under a game state, a source that holds no token records shows no rows and says why", async () => {
  const stated = { ...SD_DECK, report: { ...SD_DECK.report, state: {} } } as typeof SD_DECK;
  render(<SupplyDemand data={stated} source={SD_SOURCE} />);
  expect(await screen.findByText(/do not include the tokens it read under the game state/)).toBeTruthy();
  expect(rows()).toHaveLength(0);
  cleanup();
  render(<SupplyDemand data={stated} source={{ ...SD_SOURCE, tokenTags: async () => () => null } as typeof SD_SOURCE} />);
  await waitFor(() => expect(rows().length).toBeGreaterThan(3));
});

test("on a key that mixes its own triggers with another card's demand, the count holds every consumer and the names mark the self ones", async () => {
  render(<SupplyDemand data={SD_DECK} source={SD_SOURCE} />);
  await waitFor(() => expect(rows().length).toBeGreaterThan(3));
  const mixed = screen.getAllByTitle("enters:type:enchantment")[0]!;
  expect(mixed.textContent).toMatch(/3 consumers$/);
  expect(mixed.textContent).not.toMatch(/needs no particular card/);
  const [, c] = within(mixed).getAllByRole("button");
  fireEvent.click(c!);
  expect(within(mixed).getAllByRole("listitem").map((l) => l.textContent).sort()).toEqual(["Mixed Own A (only its own)", "Mixed Own B (only its own)", "Mixed Watcher"]);
});
