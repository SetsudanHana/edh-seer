import { afterEach, expect, test } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { normalizeName } from "@edh-seer/data/names";
import type { CardDoc } from "@edh-seer/data/docs";
import type { CardTags } from "@edh-seer/tagger";
import { SAMPLE } from "../fixtures.js";
import type { AnalyzeResponse } from "../types.js";
import type { RecordSource } from "../lib/analysis-lookup.js";
import { rememberLookup } from "../lib/analysis-lookup.js";
import { NEEDS_DECK, ReportNext } from "./ReportNext.js";

afterEach(cleanup);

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
const SOURCES: Record<string, "grammar" | "model" | null> = {
  "Krenko, Mob Boss": "model", "Impact Tremors": "grammar", "Fell the Profane // Fell Mire": "model", Forest: "grammar", "Sol Ring": null,
};
const source: RecordSource = {
  findByName: async (n) => Object.keys(SOURCES).map((name) => ({ _id: name, name } as unknown as CardDoc)).find((d) => normalizeName(d.name) === n) ?? null,
  findOne: async (id) => (SOURCES[id] ? ({ clauseSource: SOURCES[id] } as unknown as CardTags) : null),
};

test("the three counts sum to the resolved deck, faces once, and the lists are disjoint", async () => {
  render(<ReportNext data={DECK} source={source} input={null} />);
  const grammar = await screen.findByRole("button", { name: /grammar-read/ });
  const model = screen.getByRole("button", { name: /model-read/ });
  const unread = screen.getByRole("button", { name: /unread/ });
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
  render(<ReportNext data={DECK} source={source} input={null} />);
  await screen.findByRole("button", { name: /unread/ });
  expect(screen.getByText(/How each card in this deck was read/)).toBeTruthy();
  expect(document.body.textContent).toMatch(/Read:\s*3 grammar-read · 2 model-read · 1 unread/);
});

test("the lookup the analysis kept is read when no source is passed", async () => {
  const kept: AnalyzeResponse = { ...DECK };
  rememberLookup(kept, source);
  render(<ReportNext data={kept} input={null} />);
  await waitFor(() => expect(screen.getByRole("button", { name: /unread/ })).toBeTruthy());
});

test("a response with no kept lookup says so and does not guess a count", async () => {
  render(<ReportNext data={{ ...DECK }} input={null} />);
  expect(screen.queryByRole("button", { name: /unread/ })).toBeNull();
  expect(screen.getByText(/not available/)).toBeTruthy();
});

test("with no deck the page says it needs one and shows the paste box", () => {
  render(<ReportNext data={null} input={<textarea aria-label="Decklist" />} />);
  expect(screen.getByText(NEEDS_DECK)).toBeTruthy();
  expect(screen.getByLabelText("Decklist")).toBeTruthy();
});
