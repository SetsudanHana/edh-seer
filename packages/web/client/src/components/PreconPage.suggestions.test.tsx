import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, expect, test, vi } from "vitest";
import type { PreconPage as Page } from "../lib/precon-page.js";
import { preconPageHtml } from "../lib/precon-html.js";
import { SUGGEST_GLOSSARY, SUGGEST_HEADING } from "../lib/precon-suggestions.js";

const PAGE: Page = {
  slug: "deck-set", name: "Deck", setCode: "TST", setName: "Test Set", releaseDate: "2026-01-01", commanders: ["Cmdr"], identity: ["W"], theme: null, commanderLinks: 0,
  decklist: [{ group: "Artifacts and enchantments", cards: [{ name: "Sol Ring", count: 1 }] }], unpaged: ["Plains"],
  suggestions: [
    { job: "ramp", label: "Ramp", total: 8,
      deck: [{ name: "Sol Ring", e: 3, p: 2 }, { name: "Plains", e: 1, p: 0 }],
      candidates: [{ name: "Mind Stone", e: 2, p: 2, sharesKey: true, gameChanger: false }, { name: "Mana Crypt", e: 2, p: 1, sharesKey: false, gameChanger: true }] },
    { job: "bounce", label: "Interaction: bounce", total: 0, deck: [{ name: "Into the Roil", e: 1, p: 0 }], candidates: [] },
  ],
};
vi.mock("../lib/precons.js", async (orig) => ({ ...(await orig<typeof import("../lib/precons.js")>()), loadPrecon: async () => ({ page: PAGE, siblings: [] }) }));
vi.mock("../api.static.js", async (orig) => ({ ...(await orig<typeof import("../api.static.js")>()), analyzeDeckStatic: async () => { throw new Error("no artifact"); } }));
const { PreconPage } = await import("./PreconPage.js");
afterEach(cleanup);

const mount = () => render(<MemoryRouter initialEntries={["/precons/deck-set"]}><Routes><Route path="/precons/:slug" element={<PreconPage />} /></Routes></MemoryRouter>);

/** The rows as text: name, then its count line. */
const rowsOf = (el: HTMLElement): string[] => [...el.querySelectorAll("li")].map((li) => (li.textContent ?? "").replace(/\s+/g, " ").trim());

test("the React block prints the heading, the glossary, per job the deck's rows and the others, and links by page", async () => {
  mount();
  const block = await screen.findByTestId("precon-suggestions");
  expect(within(block).getByRole("heading", { name: SUGGEST_HEADING })).toBeTruthy();
  expect(within(block).getByText(SUGGEST_GLOSSARY)).toBeTruthy();
  const ramp = within(block).getByRole("heading", { name: "Ramp" }).closest("section")!;
  expect(rowsOf(ramp)).toEqual(["Sol Ring3 edges, 2 on plan", "Plains1 edge, 0 on plan", "Mind Stone2 edges, 2 on plan", "Mana Crypt2 edges, 1 on plan · Game Changer"]);
  expect(ramp.textContent).toContain("In this deck · 2 cards");
  expect(ramp.textContent).toContain("Not in this deck");
  expect(ramp.textContent).toContain("Not in this deck, with an edge");
  expect(document.body.textContent).toContain("counts the edges that serve this deck");
  expect(ramp.textContent).toContain("6 more with an edge");
  // A card with a page links; one the page lists as unpaged is text.
  expect(within(ramp).getByRole("link", { name: "Mind Stone" }).getAttribute("href")).toBe("/cards/mind-stone");
  expect(within(ramp).queryByRole("link", { name: "Plains" })).toBeNull();
  // The labels are the commander page's, and a job with no candidate has no "Not in this deck".
  const bounce = within(block).getByRole("heading", { name: "Interaction: bounce" }).closest("section")!;
  expect(bounce.textContent).not.toContain("Not in this deck");
  // A deck row carries its counts and nothing else: no svg, no image, no data-attribute mark.
  expect(ramp.querySelectorAll("svg, img").length).toBe(0);
});

test("the React block and the crawler block show the same rows", async () => {
  mount();
  const block = await screen.findByTestId("precon-suggestions");
  const react = [...block.querySelectorAll("li")].map((li) => (li.textContent ?? "").replace(/\s+/g, "").replace(/—/g, ""));
  const doc = new DOMParser().parseFromString(preconPageHtml(PAGE, []), "text/html");
  const crawler = [...doc.querySelectorAll("li")].filter((li) => /edges?, \d+ on plan/.test(li.textContent ?? "")).map((li) => (li.textContent ?? "").replace(/\s+/g, "").replace(/—/g, ""));
  expect(react.length).toBeGreaterThan(0);
  expect(react).toEqual(crawler);
  await waitFor(() => expect(block.isConnected).toBe(true));
});
