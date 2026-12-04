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
// A token partner: it has no card page and no card to read.
orbit.cards["Tok"] = { name: "Tok", typeLine: "Token", isToken: true, isLand: false, isCommander: false, read: "grammar" };
orbit.pairs.push({ a: "Cmdr", b: "Tok", group: "token", edges: [{ from: "Cmdr", to: "Tok", tag: "token", text: "Cmdr makes Tok", read: "grammar" }] });
const PAGE: Page = {
  slug: "deck-set", name: "Deck", setCode: "TST", setName: "Test Set", releaseDate: "2026-01-01", commanders: ["Cmdr"], identity: ["W"], theme: null, commanderLinks: 4, commanderTokens: 1,
  decklist: [{ group: "Creatures", cards: [{ name: "Mixed", count: 1 }, { name: "Solo", count: 1 }] }], unpaged: ["Solo"], orbit,
};
let page: Page = PAGE;
const analyze = vi.fn(async () => { throw new Error("no artifact"); });
vi.mock("../lib/precons.js", async (orig) => ({ ...(await orig<typeof import("../lib/precons.js")>()), loadPrecon: async () => ({ page, siblings: [] }) }));
// THE PEEK LOADS A CARD ON A READ: nothing here may reach the network (a relative fetch URL is an unhandled rejection in node).
vi.mock("../lib/partners.js", async (orig) => ({ ...(await orig<typeof import("../lib/partners.js")>()), loadCardPage: async () => null }));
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

test("a second tap on a partner walks there with a route, and Back returns the commander to the middle", async () => {
  const { container } = mount();
  await waitFor(() => expect(disc(container, "Mixed")).not.toBeNull());
  fireEvent.click(disc(container, "Mixed")!);
  fireEvent.click(disc(container, "Mixed")!);
  const back = await screen.findByRole("button", { name: /Back to Cmdr/ });
  // The route is drawn on the map's next frame, not with the button: wait for it, as the card page's test does.
  await waitFor(() => expect(container.querySelector("[data-testid=constellation-route]")).not.toBeNull(), { timeout: 3000 });
  fireEvent.click(back);
  await waitFor(() => expect(screen.queryByRole("button", { name: /Back to/ })).toBeNull());
  expect(screen.getByTestId("summary").textContent).toMatch(/^Cmdr/);
});

test("a token's menu offers no 'Read the card'; a card's does", async () => {
  const { container } = mount();
  await waitFor(() => expect(disc(container, "Tok")).not.toBeNull());
  fireEvent.contextMenu(disc(container, "Tok")!);
  expect(screen.queryByRole("menuitem", { name: "Read the card" })).toBeNull();
  fireEvent.keyDown(document.body, { key: "Escape" });
  cleanup();
  const again = mount();
  await waitFor(() => expect(disc(again.container, "Mixed")).not.toBeNull());
  fireEvent.contextMenu(disc(again.container, "Mixed")!);
  expect(screen.getByRole("menuitem", { name: "Read the card" })).toBeTruthy();
});

test("the page line counts cards and tokens separately and says so", async () => {
  mount();
  expect(await screen.findByText("Cmdr works with 3 of its cards and 1 token.")).toBeTruthy();
});
