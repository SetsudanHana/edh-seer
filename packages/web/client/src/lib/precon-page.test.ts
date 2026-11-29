import { expect, test } from "vitest";
import { engineDeck } from "./engine-model.fixture.js";
import { preconPage } from "./precon-page.js";

const meta = { slug: "test-deck-test-set", name: "Test Deck", setCode: "TST", setName: "Test Set", releaseDate: "2026-01-01", commanders: ["Commander"] };

test("a precon page: the commander's links, the theme and the list without the commander", () => {
  const { report, graph } = engineDeck();
  const page = preconPage(meta, { report, graph, missing: [], resolvedCount: 0, totalCount: 0, commanderColorIdentity: ["B"] } as never);
  expect(page.commanderLinks).toBeGreaterThan(0);
  expect(page.identity).toEqual(["B"]);
  const listed = page.decklist.flatMap((g) => g.cards.map((c) => c.name));
  expect(listed).not.toContain("Commander");
  expect(listed.length).toBeGreaterThan(0);
  // Names only: nothing on a page carries a card's rules text.
  expect(JSON.stringify(page)).not.toMatch(/oracle/i);
});

test("the page carries no verdict fields: no swaps, scores, bracket, gaps or packages", () => {
  const { report, graph } = engineDeck();
  const page = preconPage(meta, { report, graph, missing: [], resolvedCount: 0, totalCount: 0, commanderColorIdentity: [] } as never);
  expect(Object.keys(page).sort()).toEqual(["commanderLinks", "commanders", "decklist", "identity", "name", "releaseDate", "setCode", "setName", "slug", "theme"]);
});
