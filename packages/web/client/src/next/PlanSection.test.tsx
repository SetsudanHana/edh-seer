import { afterEach, expect, test } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router";
import type { AnalyzeResponse } from "../types.js";
import { SAMPLE } from "../fixtures.js";
import { tagName } from "@edh-seer/engine";
import { PlanSection, PLAN_GLOSSARY, searchWithPin } from "./PlanSection.js";
import { ReportNext } from "./ReportNext.js";

afterEach(cleanup);

/** The same hand-built deck as `matcher/src/deck-plan.test.ts`, as the page gets it. */
const FELL = "Fell the Profane // Fell Mire";
const r = (...tags: string[]) => tags.map((tag) => ({ tag, text: "", producer: "", consumer: "" }));
const card = (name: string, extra: object = {}) => ({ ...SAMPLE.report.cards[0]!, name, isCommander: false, ...extra });
const node = (id: string, types: string[], cmc: number, extra: object = {}) => ({ id, label: id, copies: 1, types, subtypes: [], supertypes: [], colors: [], cmc, ...extra });
const DECK = {
  ...SAMPLE,
  report: {
    ...SAMPLE.report,
    cards: [card("Ayara"), card("Altar"), card("Fell the Profane", { cardName: FELL }), card("Fell Mire", { cardName: FELL, face: 1 }),
      card("Bloodghast"), card("Viscera Seer"), card("Lonely Sliver"), card("Forest"), card("Lurrus", { isCompanion: true })],
    quantities: { Forest: 3 },
    axis: [{ tag: "dies:creature", weight: 0.5 }, { tag: "sacrifice:creature", weight: 1 }, { tag: "token", weight: 0.2 }, { tag: "graveyard-recursion:any", weight: 0.05 }],
    edges: [
      { a: "Ayara", b: "Altar", score: 1, reasons: r("fodder:creature", "sacrifice:creature") },
      { a: "Ayara", b: "Fell the Profane", score: 1, reasons: r("dies:creature") },
      { a: "Ayara", b: "Fell Mire", score: 1, reasons: r("enters:land") },
      { a: "Fell the Profane", b: "Fell Mire", score: 1, reasons: r("enters:land") },
      { a: "Fell Mire", b: "Bloodghast", score: 1, reasons: r("enters:land") },
      { a: "Ayara", b: "Lurrus", score: 1, reasons: r("sacrifice:creature") },
      { a: "Ayara", b: "Forest", score: 1, reasons: r("token") },
      { a: "Bloodghast", b: "Viscera Seer", score: 1, reasons: r("dies:creature", "token") },
    ],
  },
  graph: {
    ...SAMPLE.graph,
    nodes: [node("Ayara", ["creature"], 3), node("Altar", ["artifact"], 1), node(FELL, ["instant"], 4, { cardName: FELL }),
      node(`face:1:${FELL}`, ["land"], 4, { cardName: FELL, face: 1 }), node("Bloodghast", ["creature"], 2), node("Viscera Seer", ["creature"], 1),
      node("Lonely Sliver", ["creature"], 5), node("Forest", ["land"], 0), node("Lurrus", ["creature"], 3)],
  },
} as unknown as AnalyzeResponse;
const SOURCE = { readStateOf: (n: string) => (n.startsWith("ayara") ? "model-read" as const : "grammar-read" as const) };

function Where(): React.JSX.Element {
  const l = useLocation();
  return <output data-testid="where">{l.pathname}{l.search}{l.hash}</output>;
}
/** The address bar is what the pin keeps the hash from (`App.analyse` writes it behind the router's back), so a test that starts with a hash puts it there too. */
const mount = (at: string) => { window.history.replaceState(null, "", at); return mountAt(at); };
const mountAt = (at: string) => render(<MemoryRouter initialEntries={[at]}><PlanSection data={DECK} source={SOURCE} /><Where /></MemoryRouter>);
const where = () => screen.getByTestId("where").textContent;
const table = () => within(screen.getByRole("table"));
/** The table as rows of cell text, header first. */
const cells = () => table().getAllByRole("row").map((row) => [...row.querySelectorAll("th, td")].slice(0, 5).map((c) => c.textContent));
/** The last column: the edges only this card gives, by card. */
const onlyColumn = () => Object.fromEntries(table().getAllByRole("row").slice(1).map((row) => { const td = row.querySelectorAll("th, td"); return [td[0]!.textContent, td[5]!]; }));
const TOKEN = tagName("token");
const HASH = "#deck=abc123";

test("the section renders the plan rows and the card rows with the hand-counted numbers", () => {
  mount("/report/next");
  expect(screen.getByRole("region", { name: "The plan" }).getAttribute("aria-labelledby")).toBe("plan-heading");
  expect(screen.getByText(PLAN_GLOSSARY)).toBeTruthy();
  const text = document.body.textContent!;
  expect(text).toMatch(/Inferred plan/);
  // The words come from `tagName`; the numbers are the tag's own, each beside its name.
  expect(screen.getAllByRole("listitem").map((li) => li.textContent).filter((t) => /of the strongest tag/.test(t!))).toHaveLength(2);
  expect(text).toMatch(/100% of the strongest tag, 2 edges/);
  expect(text).toMatch(/50% of the strongest tag, 3 edges/);
  expect(text).toContain("The deck: 8 edges between 5 pairs of cards, 4 on-plan.");
  expect(cells()).toEqual([
    ["Card", "Edges", "On-plan edges", "Partners", "Mana value"],
    ["Ayara", "5", "3", "3", "3"],
    ["Altar", "2", "2", "1", "1"],
    ["Bloodghast", "3", "1", "2", "2"],
    [FELL, "3", "1", "2", "4"],
    ["Viscera Seer", "2", "1", "1", "1"],
    ["Lonely Sliver", "0", "0", "0", "5"],
  ].sort((x, y) => (x[0] === "Card" ? -1 : y[0] === "Card" ? 1 : Number(y[1]) - Number(x[1]) || Number(y[2]) - Number(x[2]) || Number(y[3]) - Number(x[3]) || (x[0]! < y[0]! ? -1 : 1))));
});

test("the read share covers the table's cards, and only those", () => {
  mount("/report/next");
  const region = within(screen.getByRole("region", { name: "The plan" }));
  expect(region.getByText(/The read share covers the 6 non-land cards in the table below/)).toBeTruthy();
  // Ayara is model-read; the other five are grammar-read. Forest and the companion are not in the table.
  expect(region.getByRole("button", { name: /1 model-read/ })).toBeTruthy();
  expect(region.getByRole("button", { name: /5 grammar-read/ })).toBeTruthy();
});

test("pinning a tag writes ?plan= and keeps the deck hash; the on-plan column follows the pin", () => {
  mount(`/report/next${HASH}`);
  fireEvent.click(screen.getByRole("checkbox", { name: TOKEN }));
  const search = where()!.slice("/report/next".length);
  expect(search).toBe(`?plan=token${HASH}`);
  expect(cells().find((c) => c[0] === "Ayara")).toEqual(["Ayara", "5", "1", "3", "3"]);
  expect(screen.getByText("Pinned plan")).toBeTruthy();
  expect(screen.getByText(/Inferred plan|Plan the deck leans on, as inferred/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Clear the pin" }));
  expect(where()).toBe(`/report/next${HASH}`);
});

test("unchecking the last pinned tag is an empty pin: no plan, said in words, not zeros", () => {
  mount(`/report/next?plan=token${HASH}`);
  fireEvent.click(screen.getByRole("checkbox", { name: TOKEN }));
  expect(where()).toBe(`/report/next?plan=${HASH}`);
  expect(screen.getAllByText(/No plan is pinned, so on-plan edges are not counted/).length).toBeGreaterThan(0);
  expect(cells().slice(1).map((c) => c[2])).toEqual(Array(6).fill("no plan"));
});

test("a pin in the URL is read on load; a tag with no edge shows 0; an unknown tag is listed as not recognised", () => {
  mount(`/report/next?plan=graveyard-recursion%3Aany,not-a-tag${HASH}`);
  expect(screen.getByText(/Not recognised in this deck, and ignored: not-a-tag/)).toBeTruthy();
  expect(cells().slice(1).map((c) => c[2])).toEqual(Array(6).fill("0"));
  expect((screen.getByRole("checkbox", { name: tagName("graveyard-recursion:any") }) as HTMLInputElement).checked).toBe(true);
  expect(document.body.textContent).toContain("The deck: 8 edges between 5 pairs of cards, 0 on-plan.");
});

test("pin, reload, same pin: the URL a pin writes gives the same numbers when mounted again", () => {
  const first = mount(`/report/next${HASH}`);
  fireEvent.click(screen.getByRole("checkbox", { name: TOKEN }));
  const url = where()!;
  const before = cells();
  first.unmount();
  mount(url);
  expect(cells()).toEqual(before);
  expect((screen.getByRole("checkbox", { name: TOKEN }) as HTMLInputElement).checked).toBe(true);
});

test("each sort key reorders the table; the default is edges", () => {
  mount("/report/next");
  const names = () => cells().slice(1).map((c) => c[0]);
  const sort = screen.getByLabelText("Sort by") as HTMLSelectElement;
  expect(sort.value).toBe("edges");
  expect(names()[0]).toBe("Ayara");
  fireEvent.change(sort, { target: { value: "name" } });
  expect(names()).toEqual(["Altar", "Ayara", "Bloodghast", FELL, "Lonely Sliver", "Viscera Seer"]);
  fireEvent.change(sort, { target: { value: "mana-value" } });
  expect(names()).toEqual(["Altar", "Viscera Seer", "Bloodghast", "Ayara", FELL, "Lonely Sliver"]);
  fireEvent.change(sort, { target: { value: "on-plan" } });
  expect(names()).toEqual(["Ayara", "Altar", "Bloodghast", FELL, "Viscera Seer", "Lonely Sliver"]);
});

test("ReportNext puts the Plan section right after the read share, then supply and demand, similar in this deck, combos, the deck map, the three groups, then the same-job cards, each with glossary and read share", () => {
  render(<MemoryRouter initialEntries={["/report/next"]}><ReportNext data={DECK} source={SOURCE} input={null} /></MemoryRouter>);
  const regions = screen.getAllByRole("region").map((e) => e.getAttribute("aria-labelledby"));
  expect(regions).toEqual(["read-share-heading", "plan-heading", "supply-demand-heading", "similar-in-deck-heading", "combos-heading", "bracket-facts-heading", "colour-sources-heading", "deck-map-heading", "groups-heading", "same-job-heading"]);
  expect(screen.getByText(/How each card in this deck was read/)).toBeTruthy();
  expect(screen.getByText(PLAN_GLOSSARY)).toBeTruthy();
});

test("searchWithPin replaces plan= and keeps every other parameter", () => {
  expect(searchWithPin("?a=1&plan=x,y&b=2", ["z"])).toBe("?a=1&b=2&plan=z");
  expect(searchWithPin("?plan=x", null)).toBe("");
  expect(searchWithPin("", [])).toBe("?plan=");
  expect(searchWithPin("?plan=", ["a,b"])).toBe("?plan=a%2Cb");
});

test("the table has a last column of the edges only this card gives, hand-counted, each count tapping open its partners", () => {
  mount("/report/next");
  expect(cells()[0]).toEqual(["Card", "Edges", "On-plan edges", "Partners", "Mana value"]);
  expect(table().getAllByRole("row")[0]!.querySelectorAll("th")[5]!.textContent).toBe("Edges only this card gives");
  const col = onlyColumn();
  expect(Object.fromEntries(Object.entries(col).map(([k, v]) => [k, v.textContent]))).toEqual({
    Ayara: "4", Altar: "2", [FELL]: "3", Bloodghast: "2", "Viscera Seer": "2", "Lonely Sliver": "0",
  });
  const tap = col.Ayara!.querySelector("button")!;
  expect(tap.className).toMatch(/min-h-11/);
  expect(tap.className).toMatch(/min-w-11/);
  expect(col["Lonely Sliver"]!.querySelector("button")).toBeNull();
  fireEvent.click(tap);
  expect([...col.Ayara!.querySelectorAll("li")].map((l) => l.textContent).sort()).toEqual([
    `Altar (${tagName("fodder:creature")})`, `Altar (${tagName("sacrifice:creature")})`, `Forest (${TOKEN})`, `${FELL} (${tagName("dies:creature")})`,
  ].sort());
  fireEvent.click(tap);
  expect(col.Ayara!.querySelectorAll("li")).toHaveLength(0);
});

test("sorting by the edges only this card gives puts the most first, ties by the edges order", () => {
  mount("/report/next");
  fireEvent.change(screen.getByRole("combobox", { name: /Sort by/ }), { target: { value: "only" } });
  expect(cells().slice(1).map((c) => c[0])).toEqual(["Ayara", FELL, "Bloodghast", "Altar", "Viscera Seer", "Lonely Sliver"]);
});
