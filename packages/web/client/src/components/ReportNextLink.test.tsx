import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, expect, test, vi } from "vitest";
import { countBannedWords } from "@edh-seer/data/banned-words";
import App from "../App.js";
import * as api from "../api.js";
import { SAMPLE } from "../fixtures.js";
import { rememberLookup } from "../lib/analysis-lookup.js";
import { encodeShare } from "../lib/share-link.js";
import type { AnalyzeResponse } from "../types.js";
import { ReportHeader } from "./ReportHeader.js";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const NAME = "Read this deck in the new report";

test("the report header links to /report/next with the current deck hash, at 44px, in words the ban list accepts", () => {
  window.history.replaceState(null, "", "/#deck=Pabc");
  const data = { report: { cards: [], synergyOverall: 3, buildScore: 4 } } as unknown as AnalyzeResponse;
  render(<MemoryRouter><ReportHeader data={data} /></MemoryRouter>);
  const a = screen.getByRole("link", { name: NAME });
  expect(a.getAttribute("href")).toBe("/report/next#deck=Pabc");
  expect(a.className).toContain("min-h-11");
  expect(countBannedWords(a.textContent ?? "")).toEqual({});
});

test("a plain click opens the new report on the same deck without a second analysis", async () => {
  const spy = vi.spyOn(api, "analyzeDeck").mockImplementation(async () => {
    const response = { ...SAMPLE };
    rememberLookup(response, { readStateOf: (n) => (n.startsWith("krenko") ? "model-read" : "unread") });
    return response;
  });
  const payload = (await encodeShare({ commanders: "1 Krenko, Mob Boss", decklist: "1 Impact Tremors" }))!;
  window.history.replaceState(null, "", `/#deck=${payload}`);
  render(<App />);
  const link = await screen.findByRole("link", { name: NAME }, { timeout: 5000 });
  expect(link.getAttribute("href")).toBe(`/report/next#deck=${payload}`);
  await userEvent.click(link);
  await screen.findByText(/How each card in this deck was read/, undefined, { timeout: 5000 });
  expect(window.location.pathname).toBe("/report/next");
  expect(window.location.hash).toBe(`#deck=${payload}`);
  expect(spy).toHaveBeenCalledTimes(1);
});
