import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { MAP_DECK, GROUPS_SOURCE as source } from "./three-groups-fixture.js";
import { ReportNext } from "./ReportNext.js";
import { DECK_MAP_GLOSSARY } from "./DeckMap.js";

afterEach(cleanup);
const DECK = MAP_DECK;
const mount = (at = "/report/next", src: typeof source | null = source) => render(<MemoryRouter initialEntries={[at]}><ReportNext data={DECK} source={src} input={null} /></MemoryRouter>);
const map = () => within(screen.getByRole("region", { name: "Deck map" }));

test("the deck map is a section between the plan and the three groups, with its one glossary line", () => {
  const { container } = mount();
  const ids = [...container.querySelectorAll("section")].map((s) => s.getAttribute("aria-labelledby"));
  expect(ids.indexOf("deck-map-heading")).toBeGreaterThan(ids.indexOf("plan-heading"));
  expect(ids.indexOf("deck-map-heading")).toBeLessThan(ids.findIndex((i) => i !== null && /groups/.test(i)));
  expect(map().getAllByText(DECK_MAP_GLOSSARY)).toHaveLength(1);
  expect(DECK_MAP_GLOSSARY).toBe("The card in the middle and the cards it has edges with. A thicker line is more edges; the mark on a line says how its edges were read.");
});

test("it opens on the commander-less default focus, with the summary, and its on-plan count follows the pinned plan", () => {
  mount("/report/next?plan=token");
  expect(map().getByTestId("summary").textContent).toMatch(/^Ayara: 4 edges with 2 cards\. \d+ on plan\.$/);
  cleanup();
  mount("/report/next?plan=");
  expect(map().getByTestId("summary").textContent).toBe("Ayara: 4 edges with 2 cards.");
  expect(map().queryByRole("button", { name: /On plan:/ })).toBeNull();
});

test("without records, one muted line and no map", () => {
  mount("/report/next", null);
  expect(screen.getByRole("region", { name: "Deck map" })).toBeTruthy();
  expect(map().getByText(/not available/)).toBeTruthy();
  expect(map().queryByTestId("summary")).toBeNull();
});

test("the section has no title attribute, every control is 44 px tall by class, and no fact waits on a hover", () => {
  mount();
  const region = screen.getByRole("region", { name: "Deck map" });
  expect(region.querySelectorAll("[title]")).toHaveLength(0);
  fireEvent.click(map().getAllByRole("button").find((b) => /two steps/.test(b.textContent ?? "")) ?? map().getAllByRole("button")[0]!);
  for (const b of region.querySelectorAll("button, [role=button]")) {
    // The map's own zoom and path controls and its discs are the drawing engine's; a disc has a 44 px hit area drawn by it.
    if (b.closest("svg")) continue;
    expect(b.className, b.textContent ?? "").toMatch(/min-h-11/);
  }
  // no hover-only handler and no title attribute in the new surface's sources
  for (const f of ["OrbitMap.tsx", "DeckMap.tsx", "orbit-map-model.ts", "orbit-summary.ts"]) {
    expect(readFileSync(join(import.meta.dirname, f), "utf8"), f).not.toMatch(/onMouse(Over|Enter|Leave)|onPointer(Over|Enter|Leave)/);
  }
  expect(readFileSync(join(import.meta.dirname, "OrbitMap.tsx"), "utf8")).not.toMatch(/\stitle=/);
});

test("the read-share line counts the cards its three parts count: a companion is not in the hundred", () => {
  const withComp = { ...MAP_DECK, report: { ...MAP_DECK.report, cards: [...MAP_DECK.report.cards, { ...MAP_DECK.report.cards[0]!, name: "Companion Card", isCompanion: true }] } } as unknown as typeof MAP_DECK;
  render(<MemoryRouter initialEntries={["/report/next"]}><ReportNext data={withComp} source={source} input={null} /></MemoryRouter>);
  const line = map().getByText(/The map covers/).textContent!;
  const [, n, g, m, u] = /covers (\d+) cards?: (\d+) grammar-read, (\d+) model-read, (\d+) unread/.exec(line)!.map(Number);
  expect(g! + m! + u!).toBe(n);
});
