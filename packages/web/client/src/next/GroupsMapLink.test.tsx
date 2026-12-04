import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { MAP_DECK, GROUPS_SOURCE as source } from "./three-groups-fixture.js";
import { orbitDataOf } from "./orbit-map-model.js";
import { threeGroups } from "@edh-seer/matcher/three-groups";
import { ReportNext } from "./ReportNext.js";
import type { AnalyzeResponse } from "../types.js";

/** The three groups link to the deck map (#1933): a name is a button that puts the card in the middle, one focus is shared, and the middle card's group is marked. */
afterEach(cleanup);
const mount = (data: AnalyzeResponse = MAP_DECK) => render(<MemoryRouter initialEntries={["/report/next"]}><ReportNext data={data} source={source} input={null} /></MemoryRouter>);
const groups = () => within(screen.getByRole("region", { name: "The three groups" }));
const map = () => within(screen.getByRole("region", { name: "Deck map" }));
const open = (name: RegExp | string) => fireEvent.click(groups().getByRole("button", { name }));
const put = (name: string) => fireEvent.click(groups().getAllByRole("button", { name: `Put ${name} in the middle` })[0]!);
const marks = () => [...screen.getByRole("region", { name: "The three groups" }).querySelectorAll("[data-middle-mark]")];
const MARK = /in the middle of the map, is here\./;

test("a name in a bin's list puts that card in the middle, and the map's summary names it", () => {
  mount();
  expect(map().getByTestId("summary").textContent).toMatch(/^Ayara: /);
  open(/^1 edge/);
  put("Bloodghast");
  expect(map().getByTestId("summary").textContent).toMatch(/^Bloodghast: /);
});

test("the card ids of the map are the names the three groups list", () => {
  const orbit = orbitDataOf(MAP_DECK, source, null);
  const g = threeGroups(MAP_DECK.report, MAP_DECK.graph, (n) => source.readStateOf(n.toLowerCase()), (n) => source.effectKindsOf!(n.toLowerCase()), null);
  const names = [...g.unread.cards, ...g.role.cards, ...g.read.bins.flatMap((b) => b.cards)].map((c) => c.name);
  expect(names.length).toBe(7);
  for (const n of names) expect(orbit.cards[n], n).toBeDefined();
});

test("every list offers its names as buttons, with copies kept: unread, role, role total, bins and on-plan", () => {
  mount();
  fireEvent.click(within(groups().getByRole("group", { name: "Unread cards" })).getByRole("button", { name: "1 card" }));
  expect(groups().getByRole("button", { name: "Put Sol Ring in the middle" })).toBeTruthy();
  open(/^land 4/);
  expect(groups().getByRole("button", { name: "Put Forest in the middle" }).textContent).toBe("Forest ×3");
  put("Wastes");
  expect(map().getByTestId("summary").textContent).toMatch(/^Wastes: /);
  open(/^3–5 edges/);
  // Ayara is in the bin's names and in its on-plan list.
  expect(groups().getAllByRole("button", { name: "Put Ayara in the middle" }).length).toBeGreaterThanOrEqual(2);
});

test("exactly one mark: in the middle card's bin, and it moves with the middle", () => {
  mount();
  expect(marks()).toHaveLength(1);
  expect(marks()[0]!.textContent).toMatch(/^Ayara, in the middle of the map, is here\.$/);
  expect(marks()[0]!.closest("li")!.textContent).toMatch(/^3–5 edges/);
  open(/^1 edge/);
  put("Bloodghast");
  expect(marks()).toHaveLength(1);
  expect(marks()[0]!.closest("li")!.textContent).toMatch(/^1 edge/);
  expect(marks()[0]!.textContent).toMatch(/^Bloodghast, /);
});

test("a 0-edge tax card is marked in Role by design, a card nobody read in Unread, and never in a bin", () => {
  mount();
  open(/^tax 1/);
  put("Ghostly Prison");
  expect(marks()).toHaveLength(1);
  expect(within(groups().getByRole("group", { name: "Role by design" })).getByText(MARK)).toBeTruthy();
  expect(within(groups().getByRole("group", { name: "Read cards" })).queryByText(MARK)).toBeNull();
  fireEvent.click(within(groups().getByRole("group", { name: "Unread cards" })).getByRole("button", { name: "1 card" }));
  put("Sol Ring");
  expect(marks()).toHaveLength(1);
  expect(within(groups().getByRole("group", { name: "Unread cards" })).getByText(MARK)).toBeTruthy();
});

test("the counts and the bar widths are the same before and after the middle changes", () => {
  mount();
  const snap = () => [...groups().getByRole("group", { name: "Read cards" }).querySelectorAll("li > button")].map((b) => b.textContent + "|" + [...b.querySelectorAll<HTMLElement>("[style]")].map((s) => s.style.width).join(","));
  const counts = () => ["Unread cards", "Role by design"].map((n) => groups().getByRole("group", { name: n }).querySelector("button")!.textContent);
  const before = [snap(), counts()];
  expect(before[0]!.length).toBeGreaterThan(0);
  open(/^1 edge/);
  put("Bloodghast");
  open(/^1 edge/);
  expect([snap(), counts()]).toEqual(before);
});

test("a companion in the middle is marked nowhere, and nothing says it is missing", () => {
  const comp = { name: "Companion Card", isCompanion: true };
  const withComp = {
    ...MAP_DECK,
    report: {
      ...MAP_DECK.report,
      commanders: ["Companion Card"],
      cards: [...MAP_DECK.report.cards, { ...MAP_DECK.report.cards[0]!, ...comp }],
      edges: [...MAP_DECK.report.edges, { a: "Companion Card", b: "Ayara", score: 1, reasons: ["token", "dies:creature", "fodder:creature", "x", "y", "z"].map((tag) => ({ tag, text: "", producer: "Companion Card", consumer: "Ayara" })) }],
    },
    graph: { ...MAP_DECK.graph, nodes: [...MAP_DECK.graph.nodes, { ...MAP_DECK.graph.nodes[0]!, id: "Companion Card", label: "Companion Card" }] },
  } as unknown as AnalyzeResponse;
  mount(withComp);
  expect(map().getByTestId("summary").textContent).toMatch(/^Companion Card: /);
  expect(marks()).toHaveLength(0);
  expect(document.body.textContent).not.toMatch(/missing|not in the groups/i);
});

test("touch: name buttons are 44 px tall by class and carry no title attribute", () => {
  mount();
  open(/^3–5 edges/);
  const names = groups().getAllByRole("button", { name: /^Put .* in the middle$/ });
  expect(names.length).toBeGreaterThan(0);
  for (const b of names) { expect(b.className).toMatch(/min-h-11/); expect(b.className).toMatch(/min-w-11/); }
  expect(screen.getByRole("region", { name: "The three groups" }).querySelectorAll("[title]")).toHaveLength(0);
  expect(readFileSync(join(import.meta.dirname, "ThreeGroups.tsx"), "utf8")).not.toMatch(/<(button|li|ul|p|span|div|h3)\b[^>]*\stitle=/);
});

test("from xl the groups sit beside the map in one grid, and the phone order is the map first", () => {
  const { container } = mount();
  const wrap = container.querySelector("[data-map-columns]")!;
  expect(wrap.className).toMatch(/xl:grid/);
  expect([...wrap.querySelectorAll("h2")].map((h) => h.textContent)).toEqual(["Deck map", "The three groups"]);
});
