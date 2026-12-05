import { afterEach, expect, test } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import type { ReadState } from "@edh-seer/tagger/read-state";
import { SAMPLE } from "../fixtures.js";
import type { AnalyzeResponse } from "../types.js";
import type { RecordSource } from "../lib/analysis-lookup.js";
import { rememberLookup } from "../lib/analysis-lookup.js";
import { NEEDS_DECK, ReportNext } from "./ReportNext.js";
import { BF_HIGH, BF_SOURCE } from "./bracket-facts-fixture.js";
import { SD_DECK, SD_SOURCE } from "./supply-demand-fixture.js";
import { CS_DECK, CS_SOURCE } from "./colour-sources-fixture.js";

afterEach(cleanup);

/** The page reads and writes `?plan=`, so it needs a router, as App gives it. */
const mount = (node: React.ReactElement, at = "/report/next") => render(<MemoryRouter initialEntries={[at]}>{node}</MemoryRouter>);
/** The read-share section only: the Plan section has its own read share of the same shape. */
const share = () => within(screen.getByRole("region", { name: "How the deck was read" }));

const row = (name: string, extra: object = {}) => ({ ...SAMPLE.report.cards[0]!, name, isCommander: false, ...extra });
const DECK: AnalyzeResponse = {
  ...SAMPLE, resolvedCount: 6,
  report: {
    ...SAMPLE.report,
    cards: [
      row("Krenko, Mob Boss", { isCommander: true }),
      row("Impact Tremors"),
      row("Fell the Profane", { cardName: "Fell the Profane // Fell Mire" }),
      row("Fell Mire", { cardName: "Fell the Profane // Fell Mire", face: 1 }),
      row("Forest"),
      row("Sol Ring"),
    ],
    quantities: { Forest: 2 },
  },
};
const STATES: Record<string, ReadState> = {
  "krenko mob boss": "model-read", "impact tremors": "grammar-read", "fell the profane fell mire": "model-read", forest: "grammar-read", "sol ring": "unread",
};
const source: RecordSource = { readStateOf: (n) => STATES[n] };

test("the three counts sum to the resolved deck, faces once, and the lists are disjoint", async () => {
  mount(<ReportNext data={DECK} source={source} input={null} />);
  const grammar = await share().findByRole("button", { name: /grammar-read/ });
  const model = share().getByRole("button", { name: /model-read/ });
  const unread = share().getByRole("button", { name: /unread/ });
  const n = (b: HTMLElement) => Number(b.textContent!.split(" ")[0]);
  // Forest x2 (grammar) + Impact Tremors; Krenko + the two-faced card (model); Sol Ring (unread).
  expect([n(grammar), n(model), n(unread)]).toEqual([3, 2, 1]);
  expect(n(grammar) + n(model) + n(unread)).toBe(DECK.resolvedCount);
  const listed: string[] = [];
  for (const b of [grammar, model, unread]) {
    fireEvent.click(b);
    const list = document.getElementById(b.getAttribute("aria-controls")!)!;
    listed.push(...[...list.querySelectorAll("li")].map((li) => li.textContent!));
    fireEvent.click(b);
  }
  expect(new Set(listed).size).toBe(listed.length);
  expect(listed.sort()).toEqual(["Fell the Profane // Fell Mire", "Forest ×2", "Impact Tremors", "Krenko, Mob Boss", "Sol Ring"]);
});

test("the section carries its glossary line and the read share line", async () => {
  mount(<ReportNext data={DECK} source={source} input={null} />);
  await share().findByRole("button", { name: /unread/ });
  expect(share().getByText(/How each card in this deck was read/)).toBeTruthy();
  expect(document.body.textContent).toMatch(/Read:\s*3 grammar-read · 2 model-read · 1 unread/);
});

test("the lookup the analysis kept is read when no source is passed", async () => {
  const kept: AnalyzeResponse = { ...DECK };
  rememberLookup(kept, source);
  mount(<ReportNext data={kept} input={null} />);
  await waitFor(() => expect(share().getByRole("button", { name: /unread/ })).toBeTruthy());
});

test("a response with no kept lookup says so and does not guess a count", async () => {
  mount(<ReportNext data={{ ...DECK }} input={null} />);
  expect(share().queryByRole("button", { name: /unread/ })).toBeNull();
  expect(share().getByText(/not available/)).toBeTruthy();
});

test("with no deck the page says it needs one and shows the paste box", () => {
  mount(<ReportNext data={null} input={<textarea aria-label="Decklist" />} />);
  expect(screen.getByText(NEEDS_DECK)).toBeTruthy();
  expect(screen.getByLabelText("Decklist")).toBeTruthy();
});

test("a card whose entry has no read state is counted as missing, never guessed", async () => {
  const partial: RecordSource = { readStateOf: (n) => (n === "sol ring" ? undefined : STATES[n]) };
  mount(<ReportNext data={DECK} source={partial} input={null} />);
  await share().findByText(/1 card has no read state in this version of the data/);
  expect(document.body.textContent).toMatch(/Read:\s*3 grammar-read · 2 model-read · 0 unread/);
});

test("with every state missing no counts are shown", async () => {
  mount(<ReportNext data={DECK} source={{ readStateOf: () => undefined }} input={null} />);
  await share().findByText(/6 cards have no read state in this version of the data/);
  expect(share().queryByRole("button", { name: /unread/ })).toBeNull();
});

test("the supply and demand section sits after the plan and before the map grid", async () => {
  mount(<ReportNext data={SD_DECK} source={SD_SOURCE} input={null} />);
  const section = await screen.findByRole("region", { name: "Supply and demand" });
  await waitFor(() => expect(within(section).queryAllByRole("listitem").length).toBeGreaterThan(0));
  const plan = screen.getByRole("region", { name: "The plan" });
  const grid = document.querySelector("[data-map-columns]")!;
  expect(plan.compareDocumentPosition(section) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(section.compareDocumentPosition(grid) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

test("the bracket facts section sits after combos (itself after similar in this deck) and before the map grid", async () => {
  mount(<ReportNext data={BF_HIGH} source={BF_SOURCE} input={null} />);
  const facts = await screen.findByRole("region", { name: "Bracket facts" });
  const similar = screen.getByRole("region", { name: "Similar in this deck" });
  const combos = screen.getByRole("region", { name: "Combos" });
  const grid = document.querySelector("[data-map-columns]")!;
  expect(similar.compareDocumentPosition(combos) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(combos.compareDocumentPosition(facts) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(facts.compareDocumentPosition(grid) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

test("the colour sources section sits after bracket facts and before the map grid", async () => {
  mount(<ReportNext data={CS_DECK} source={CS_SOURCE} input={null} />);
  const colour = await screen.findByRole("region", { name: "Colour sources by turn" });
  await waitFor(() => expect(colour.querySelector("[data-colour]")).toBeTruthy());
  const facts = screen.getByRole("region", { name: "Bracket facts" });
  const grid = document.querySelector("[data-map-columns]")!;
  expect(facts.compareDocumentPosition(colour) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(colour.compareDocumentPosition(grid) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

test("the new route emits no finding of any kind, colour included", async () => {
  mount(<ReportNext data={CS_DECK} source={CS_SOURCE} input={null} />);
  await screen.findByRole("region", { name: "Colour sources by turn" });
  expect(document.querySelectorAll("[data-finding], [data-kind='colour']")).toHaveLength(0);
  expect(document.body.innerHTML).not.toMatch(/data-finding|kind="colour"/);
});
