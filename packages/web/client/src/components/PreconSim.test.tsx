import { cleanup, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, expect, test, vi } from "vitest";
import { countBannedWords } from "@edh-seer/data/banned-words";
import type { PreconPage as Page } from "../lib/precon-page.js";
import { preconPageHtml } from "../lib/precon-html.js";
import { SIM_FIXTURE } from "../lib/precon-sim-fixture.js";
import { SIM_HEADING, SIM_PLAY_NOTE } from "../lib/precon-sim.js";

const PAGE: Page = {
  slug: "deck-set", name: "Deck", setCode: "TST", setName: "Test Set", releaseDate: "2026-01-01", commanders: ["Cmdr"], identity: ["W"], theme: null, commanderLinks: 0,
  decklist: [{ group: "Artifacts and enchantments", cards: [{ name: "Sol Ring", count: 1 }] }],
};
vi.mock("../lib/precons.js", async (orig) => ({ ...(await orig<typeof import("../lib/precons.js")>()), loadPrecon: async () => ({ page: PAGE, siblings: [], sim: (await import("../lib/precon-sim-fixture.js")).SIM_FIXTURE }) }));
const { PreconPage } = await import("./PreconPage.js");
afterEach(() => { cleanup(); vi.unstubAllEnvs(); });

const mount = () => render(<MemoryRouter initialEntries={["/precons/deck-set"]}><Routes><Route path="/precons/:slug" element={<PreconPage />} /></Routes></MemoryRouter>);

test("the sim section is NOT rendered with the switch off (the default), though the record holds a sim", async () => {
  vi.stubEnv("VITE_PRECON_SIM", "");
  mount();
  await screen.findByTestId("precon-page");
  expect(screen.queryByTestId("precon-sim")).toBeNull();
  expect(document.body.textContent).not.toContain(SIM_HEADING);
});

test("with the switch on, the section shows both arms' headline cells, the unhandled classes and the unread line", async () => {
  vi.stubEnv("VITE_PRECON_SIM", "1");
  mount();
  const sec = await screen.findByTestId("precon-sim");
  expect(within(sec).getByRole("heading", { name: SIM_HEADING })).toBeTruthy();
  const rows = [...sec.querySelectorAll("tbody tr")].map((r) => [...r.children].map((c) => c.textContent));
  expect(rows[0]).toEqual(["Chance the board makes at least 6 mana, counting every source after the land and any mana rocks or ramp are played, before other spells", "6", "57%", "50%"]);
  expect(rows).toHaveLength(8);
  expect(sec.querySelector("[data-unhandled-share]")!.textContent).toContain("Not run: 3 abilities");
  expect(sec.querySelector("[data-unhandled-share]")!.textContent).toContain("1 benefit, 1 drawback, 1 unknown");
  expect(sec.querySelector("[data-unread-share]")!.textContent).toContain("Odd Card");
});

test("the section's text says payable, never castable, and holds no verdict word (C10; the hosted-page ban)", async () => {
  vi.stubEnv("VITE_PRECON_SIM", "1");
  mount();
  const sec = await screen.findByTestId("precon-sim");
  expect(sec.textContent).toMatch(/Payable share/);
  expect(sec.textContent!.toLowerCase()).not.toContain("castable");
  expect(countBannedWords(sec.textContent!)).toEqual({});
  const crawler = preconPageHtml(PAGE, [], SIM_FIXTURE);
  expect(crawler.toLowerCase()).not.toContain("castable");
  expect(countBannedWords(new DOMParser().parseFromString(crawler, "text/html").body.textContent ?? "")).toEqual({});
});

test("the crawler's table has the same cells as the React one", async () => {
  vi.stubEnv("VITE_PRECON_SIM", "1");
  mount();
  const sec = await screen.findByTestId("precon-sim");
  const react = [...sec.querySelectorAll("tbody tr")].map((r) => [...r.children].map((c) => c.textContent).join("|"));
  const doc = new DOMParser().parseFromString(preconPageHtml(PAGE, [], SIM_FIXTURE), "text/html");
  const crawler = [...doc.querySelectorAll("tbody tr")].map((r) => [...r.children].map((c) => c.textContent).join("|"));
  expect(react).toEqual(crawler);
  // What the simulated player does with extra costs and half-read cards is said by both.
  expect(sec.textContent).toContain(SIM_PLAY_NOTE);
  expect(doc.body.textContent).toContain(SIM_PLAY_NOTE);
});

test("the crawler block without a sim is what it was: no table, no heading", () => {
  expect(preconPageHtml(PAGE, [])).toBe(preconPageHtml(PAGE, [], undefined));
  expect(preconPageHtml(PAGE, [])).not.toContain("<table");
  expect(preconPageHtml(PAGE, [])).not.toContain(SIM_HEADING);
});
