import { afterEach, expect, test } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { SupplyDemand, SUPPLY_GLOSSARY } from "./SupplyDemand.js";
import { SD_DECK, SD_SOURCE } from "./supply-demand-fixture.js";
import { SAMPLE } from "../fixtures.js";

afterEach(cleanup);
const rows = () => within(screen.getByRole("region", { name: "Supply and demand" })).queryAllByRole("listitem").filter((li) => /producer/.test(li.textContent ?? ""));

test("one row per key, as 'label: P producers · C consumers', the busiest first, with the glossary and read share", async () => {
  render(<SupplyDemand data={SD_DECK} source={SD_SOURCE} />);
  await waitFor(() => expect(rows().length).toBeGreaterThan(3));
  expect(screen.getByText(SUPPLY_GLOSSARY)).toBeTruthy();
  const dies = rows().find((li) => /^a creature dying:/.test(li.textContent!))!;
  expect(dies.textContent).toBe("a creature dying: 2 producers · 3 consumers");
  const sizes = rows().map((li) => { const m = /(\d+) producers? · (\d+) consumers?/.exec(li.textContent!)!; return Number(m[1]) + Number(m[2]); });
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
