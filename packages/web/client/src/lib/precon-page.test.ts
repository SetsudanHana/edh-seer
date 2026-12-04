import { expect, test } from "vitest";
import { engineDeck } from "./engine-model.fixture.js";
import { preconPage } from "./precon-page.js";

const meta = { slug: "test-deck-test-set", name: "Test Deck", setCode: "TST", setName: "Test Set", releaseDate: "2026-01-01", commanders: ["Commander"] };

test("a precon page: the commander's links, the theme and the list without the commander", () => {
  const { report, graph } = engineDeck();
  const page = preconPage(meta, { report, graph, missing: [], resolvedCount: 0, totalCount: 0, commanderColorIdentity: ["B"] } as never, { readStateOf: () => "grammar-read" });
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
  const page = preconPage(meta, { report, graph, missing: [], resolvedCount: 0, totalCount: 0, commanderColorIdentity: [] } as never, { readStateOf: () => "grammar-read" });
  expect(Object.keys(page).sort()).toEqual(["commanderLinks", "commanderTokens", "commanders", "decklist", "identity", "name", "orbit", "releaseDate", "setCode", "setName", "slug", "theme"]);
});

// THE MAP'S DATA (#1937): built here, once, by the adapter the report uses, with the plan the report infers when nothing is pinned.
import { orbitData, focusView } from "@edh-seer/matcher/orbit-data";
import { pinOf } from "@edh-seer/matcher/deck-plan";
import { orbitMapModel } from "../next/orbit-map-model.js";
import { commanderIdOf } from "./precon-page.js";

import { normalizeName } from "@edh-seer/data/names";
const source = { readStateOf: (n: string) => (n === normalizeName("Payoff A") ? ("model-read" as const) : n === normalizeName("Payoff B") ? ("unread" as const) : ("grammar-read" as const)), effectKindsOf: () => [] as string[] };
const fixtureData = () => { const { report, graph } = engineDeck(); return { report, graph, missing: [], resolvedCount: 0, totalCount: 0, commanderColorIdentity: ["B"] } as never as import("../types.js").AnalyzeResponse; };

test("the page carries the map's data: orbitData over the analysis, with the plan the report infers", () => {
  const data = fixtureData();
  const page = preconPage(meta, data, source);
  const expected = orbitData({ report: data.report, graph: data.graph, plan: pinOf(data.report, "").plan, readStateOf: (n) => source.readStateOf(normalizeName(n)), effectKindsOf: () => [] });
  expect(page.orbit).toBeDefined();
  // The same data, unwrapped from JSON as a page file is.
  expect(JSON.parse(JSON.stringify(page.orbit))).toEqual(JSON.parse(JSON.stringify(expected)));
  expect(page.orbit!.capabilities.deck).toBe(true);
});

test("the page line's count is the map's partner total for the commander", () => {
  const page = preconPage(meta, fixtureData(), source);
  const id = commanderIdOf(page.orbit!, meta.commanders)!;
  expect(id).toBe("Commander");
  expect(page.commanderLinks).toBe(orbitMapModel(page.orbit!, id)!.total);
  expect(page.commanderLinks).toBeGreaterThan(0);
});

test("a commander that is not a card of the map's data throws, not a page that says 0", () => {
  expect(() => preconPage({ ...meta, commanders: ["Nobody"] }, fixtureData(), source)).toThrow(/Nobody is not a card of the map's data|Nobody/);
});

test("a token partner counts in the map's total, and the page keeps the split so its line is true", () => {
  const data = fixtureData();
  data.report.edges.push({ a: "Treasure", b: "Commander", score: 1, reasons: [{ producer: "Treasure", consumer: "Commander", tag: "creates:treasure", text: "Treasure feeds Commander", producerIsToken: true }] } as never);
  const base = preconPage(meta, fixtureData(), source);
  const page = preconPage(meta, data, source);
  const fv = focusView(page.orbit!, "Commander");
  expect(page.commanderLinks).toBe(orbitMapModel(page.orbit!, "Commander")!.total);
  expect(page.commanderTokens).toBe(fv.partners.tokens);
  expect(page.commanderTokens).toBe(1);
  expect(page.commanderLinks - page.commanderTokens!).toBe(base.commanderLinks);
});
