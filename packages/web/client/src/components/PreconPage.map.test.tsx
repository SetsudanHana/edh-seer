import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { PreconPage as Page } from "../lib/precon-page.js";
import { PRECON_GLOSSARY } from "../lib/precon-glossary.js";
import { mapFixture } from "../next/orbit-map-fixture.js";

/** THE MAP ON A PRECON PAGE (#1937): drawn by `OrbitMap` from the page file alone. */
const orbit = mapFixture();
// Three partners, every one drawn: Mixed and Unr have a page; Solo is named on the page but has none.
orbit.pairs = orbit.pairs.filter((p) => p.a === "Cmdr" && ["Solo", "Mixed", "Unr"].includes(p.b));
orbit.cards = Object.fromEntries(Object.entries(orbit.cards).filter(([id]) => ["Cmdr", "Solo", "Mixed", "Unr"].includes(id)));
const PAGE: Page = {
  slug: "deck-set", name: "Deck", setCode: "TST", setName: "Test Set", releaseDate: "2026-01-01", commanders: ["Cmdr"], identity: ["W"], theme: null, commanderLinks: 3,
  decklist: [{ group: "Creatures", cards: [{ name: "Mixed", count: 1 }, { name: "Solo", count: 1 }] }], unpaged: ["Solo"], orbit,
};
let page: Page = PAGE;
const analyze = vi.fn(async () => { throw new Error("no artifact"); });
vi.mock("../lib/precons.js", async (orig) => ({ ...(await orig<typeof import("../lib/precons.js")>()), loadPrecon: async () => ({ page, siblings: [] }) }));
vi.mock("../api.static.js", async (orig) => ({ ...(await orig<typeof import("../api.static.js")>()), analyzeDeckStatic: (...a: unknown[]) => (analyze as (...x: unknown[]) => unknown)(...a) }));
const { PreconPage } = await import("./PreconPage.js");
beforeEach(() => { analyze.mockClear(); page = PAGE; localStorage.clear(); window.matchMedia = ((q: string) => ({ matches: q.includes("reduced-motion"), media: q, addEventListener() {}, removeEventListener() {} })) as never; });
afterEach(cleanup);
const mount = () => render(<MemoryRouter initialEntries={["/precons/deck-set"]}><Routes><Route path="/precons/:slug" element={<PreconPage />} /></Routes></MemoryRouter>);
const disc = (c: HTMLElement, id: string) => c.querySelector<SVGElement>(`.constellation-node[data-id="${id}"]`);

test("the map is drawn from the page file, with the analysis mocked to throw, and no analysis is run", async () => {
  const { container } = mount();
  await waitFor(() => expect(disc(container, "Mixed")).not.toBeNull());
  expect(disc(container, "Cmdr")).not.toBeNull();
  expect(analyze).not.toHaveBeenCalled();
  expect(screen.getByText(PRECON_GLOSSARY.map)).toBeTruthy();
});

test("a card with a page has a link to it in its menu; an unpaged card has none", async () => {
  const { container } = mount();
  await waitFor(() => expect(disc(container, "Mixed")).not.toBeNull());
  fireEvent.contextMenu(disc(container, "Mixed")!);
  expect(screen.getByRole("menuitem", { name: "Open its card page" }).getAttribute("href")).toBe("/cards/mixed");
  fireEvent.keyDown(document.body, { key: "Escape" });
  cleanup();
  const again = mount();
  await waitFor(() => expect(disc(again.container, "Solo")).not.toBeNull());
  fireEvent.contextMenu(disc(again.container, "Solo")!);
  expect(screen.getByRole("menuitem", { name: "Put Solo in the middle" })).toBeTruthy();
  expect(screen.queryByRole("menuitem", { name: "Open its card page" })).toBeNull();
});

test("a page file with no map says so, draws no map and runs no analysis", async () => {
  page = { ...PAGE, orbit: undefined as never };
  delete (page as { orbit?: unknown }).orbit;
  const { container } = mount();
  expect(await screen.findByText("The map is not available for this precon.")).toBeTruthy();
  expect(container.querySelector(".constellation-node")).toBeNull();
  expect(screen.queryByText(PRECON_GLOSSARY.map)).toBeNull();
  expect(analyze).not.toHaveBeenCalled();
});
