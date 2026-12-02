import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, expect, test, vi } from "vitest";
import type { CommanderRolesWire } from "@edh-seer/matcher/commander-roles";
import { CommanderPage } from "./CommanderPage.js";
import { CommanderRoles } from "./CommanderRoles.js";
import { cardPageHtml, type InjectableCard } from "../lib/inject.js";
import type { CardPageData } from "../lib/partners.js";

afterEach(cleanup);

/** THE COMMANDER PAGE'S ROLE GROUPS IN THE APP (#1913), against the served HTML for the same wire. */
const rows = (k: number): [string, string, number][] => Array.from({ length: k }, (_, i) => [`Card ${i}`, `card-${i}`, 5 - (i % 3)]);
const RG: CommanderRolesWire = {
  g: [
    { id: "consistency", total: 812, n: 0, rows: [] },
    { id: "ramp", total: 204, n: 143, rows: rows(10) },
    { id: "interaction", total: 1500, n: 2, rows: [["Swords", "swords", 3], ["Path", "path", 1]] },
    { id: "theft", total: null, n: 1, rows: [["Control Magic", "control-magic", 2]] },
    { id: "boardWipes", total: 60, n: 0, rows: [] },
  ],
  s: { n: 12, r: [["Sol Ring", "sol-ring", 4, 3], ["Arcane Signet", "arcane-signet", 1, 1]] },
  plan: ["Cost reducers", "Elf ETBs"],
};
const mount = (rg: CommanderRolesWire, identity = ["R", "G"], commanders = 1) => render(<MemoryRouter><CommanderRoles rg={rg} identity={identity} commanders={commanders} /></MemoryRouter>);

test("one group per wire group, in the wire's order, the strategy last", () => {
  mount(RG);
  const headings = screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent);
  expect(headings).toEqual(["Card advantage", "Ramp", "Interaction", "Interaction: theft", "Board wipes", "Edges on its plan"]);
});

test("a group lists its rows and says 10 of M", () => {
  mount(RG);
  const ramp = screen.getByRole("heading", { name: "Ramp" }).closest("section")!;
  expect(within(ramp).getByText("10 of 143 cards with an edge, most edges first")).toBeInTheDocument();
  expect(within(ramp).getAllByRole("listitem")).toHaveLength(10);
  expect(within(ramp).getByRole("link", { name: "Card 0" })).toHaveAttribute("href", "/cards/card-0");
  expect(within(ramp).getByRole("link", { name: "Search 204 ramp cards in these colours" })).toHaveAttribute("href", "/cards?f=r%3Aramp&colors=RG");
});

test("EMPTY GROUP: a role with no edged card renders its count and its link, never an empty list or a 'none' sentence", () => {
  mount(RG);
  for (const name of ["Card advantage", "Board wipes"]) {
    const g = screen.getByRole("heading", { name }).closest("section")!;
    expect(within(g).queryByRole("list")).toBeNull();
    expect(within(g).queryAllByRole("listitem")).toHaveLength(0);
    expect(within(g).getByText(/cards fill this role in these colours/)).toBeInTheDocument();
    expect(within(g).getByRole("link", { name: /^Search \d+ .* cards in these colours$/ })).toBeInTheDocument();
    expect(g.textContent).not.toMatch(/\bno\b|\bnone\b|\bnothing\b|\bnot\b|\bzero\b|\bempty\b|with an edge/i);
  }
});

test("a kind group has no total and no link", () => {
  mount(RG);
  const g = screen.getByRole("heading", { name: "Interaction: theft" }).closest("section")!;
  expect(within(g).getByRole("link", { name: "Control Magic" })).toBeInTheDocument();
  expect(g.textContent).not.toContain("fill this role");
  expect(within(g).getAllByRole("link")).toHaveLength(1);
});

test("the strategy rows say their edges and their on-plan count together, and on-plan never exceeds the edges", () => {
  mount(RG);
  const g = screen.getByRole("heading", { name: "Edges on its plan" }).closest("section")!;
  expect(within(g).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Sol Ring4 edges, 3 on plan", "Arcane Signet1 edge, 1 on plan"]);
});

test("a strategy group with no on-plan card is absent", () => {
  mount({ ...RG, s: { n: 0, r: [] } });
  expect(screen.queryByRole("heading", { name: "Edges on its plan" })).toBeNull();
  expect(screen.queryByRole("link", { name: "Edges on its plan" })).toBeNull();
});

test("PHONE: a row of chips jumps to each group, every one a 44px target, wrapping rather than scrolling", () => {
  mount(RG);
  const nav = screen.getByRole("navigation", { name: "Jump to a group" });
  const chips = within(nav).getAllByRole("link");
  expect(chips.map((c) => c.textContent)).toEqual(["Card advantage", "Ramp", "Interaction", "Interaction: theft", "Board wipes", "Edges on its plan"]);
  expect(chips.map((c) => c.getAttribute("href"))).toEqual(["#roles-consistency", "#roles-ramp", "#roles-interaction", "#roles-theft", "#roles-boardWipes", "#roles-plan"]);
  for (const c of chips) expect(c.className).toMatch(/min-h-11/);
  expect(nav.querySelector("ul")!.className).toMatch(/flex-wrap/);
  for (const c of chips) expect(document.getElementById(c.getAttribute("href")!.slice(1))).not.toBeNull();
});

/** THE TWO READERS PRINT ONE THING: the served HTML and the app, for the same wire, hold the same words in the same order. */
test("the app and the served HTML agree, group by group, on every word", () => {
  const words = (s: string) => s.replace(/\s+/g, " ").trim();
  const card = { name: "Krenko", typeLine: "Legendary Creature", commander: true, emits: [], demands: [], partners: [], identity: ["R", "G"], rg: RG } as InjectableCard;
  const KINDS = "Interaction cards of this kind, not repeated in Interaction above.";
  expect(mount(RG).container.textContent).toContain(KINDS);
  cleanup();
  const served = new DOMParser().parseFromString(cardPageHtml(card, "krenko", "commander"), "text/html");
  const all = [...served.body.querySelectorAll("h2, h3, p, li")];
  const start = all.findIndex((e) => e.tagName === "H2" && e.textContent === "Cards with an edge, by role");
  expect(start).toBeGreaterThan(-1);
  const servedText = all.slice(start).map((e) => words(e.textContent!).replace(" — ", ""));
  const { container } = mount(RG);
  const appText = [...container.querySelectorAll("h2, h3, p, li")].map((e) => words(e.textContent!));
  expect(appText.length).toBeGreaterThan(30);
  expect(appText).toEqual(servedText);
});

/** THE PAGE: the bare commander prints the build's `rg` as it is; a pair or a chosen colour is asked of the lookup, and an answer of null is no block. */
const row = (name: string, slug: string) => ({ name, slug, score: 0.1, event: "enters|creature|-|-", reason: `When a goblin enters thanks to Wilson, ${name} triggers` });
const WILSON: CardPageData = {
  name: "Wilson", typeLine: "Legendary Creature", manaCost: "{G}", artCrop: null, backArtCrop: null, abilities: [{ kind: "activated", cost: "{T}", when: [], effect: "token-generation", emits: [] }], identity: ["G"], commander: true,
  emits: ["create-token|creature|goblin|t"], demands: ["dies|creature|-|-"], partners: [], pool: {}, rarity: {}, commanderPartners: [row("Green Payoff", "green-payoff")], commanderPool: {},
  pairsWith: [{ slug: "haunted-one", name: "Haunted One", identity: ["B"], licence: "choose a background" }], rg: RG,
} as unknown as CardPageData;
const HAUNTED: CardPageData = { ...WILSON, name: "Haunted One", identity: ["B"], pairingOnly: true, pairsWith: [], rg: undefined } as unknown as CardPageData;
const BY: Record<string, CardPageData> = { wilson: WILSON, "haunted-one": HAUNTED };
const at = (url: string, loadRoles: (slugs: string[], colour?: string) => Promise<CommanderRolesWire | null>) =>
  render(<MemoryRouter initialEntries={[url]}><Routes><Route path="/commanders/:slug" element={<CommanderPage load={async (s) => BY[s] ?? null} loadRoles={loadRoles} />} /></Routes></MemoryRouter>);

test("the bare commander prints its record's `rg` and asks nothing", async () => {
  const ask = vi.fn(async () => null);
  at("/commanders/wilson", ask);
  expect(await screen.findByRole("heading", { name: "Cards with an edge, by role" })).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Search 204 ramp cards in these colours" })).toHaveAttribute("href", "/cards?f=r%3Aramp&colors=G");
  expect(ask).not.toHaveBeenCalled();
});

test("a pair asks the lookup for the pair's groups at the union identity, and prints them", async () => {
  const pair: CommanderRolesWire = { g: [{ id: "ramp", total: 77, n: 1, rows: [["Pair Rock", "pair-rock", 2]] }], s: { n: 0, r: [] }, plan: [] };
  const ask = vi.fn(async () => pair);
  at("/commanders/wilson?with=haunted-one", ask);
  expect(await screen.findByRole("link", { name: "Pair Rock" })).toBeInTheDocument();
  expect(ask).toHaveBeenCalledWith(["wilson", "haunted-one"], undefined);
  expect(screen.getByRole("link", { name: "Search 77 ramp cards in these colours" })).toHaveAttribute("href", "/cards?f=r%3Aramp&colors=BG");
  expect(screen.queryByRole("link", { name: "Card 0" })).toBeNull(); // not the bare commander's rows
  expect(screen.getByText(/with these commanders/)).toBeInTheDocument();
});

test("an answer of null prints no block, never an empty one", async () => {
  at("/commanders/wilson?with=haunted-one", async () => null);
  await screen.findByText(/, with Haunted One/);
  await waitFor(() => expect(screen.queryByRole("heading", { name: "Cards with an edge, by role" })).toBeNull());
});

test("a commander record without `rg` prints no block", async () => {
  BY["old"] = { ...WILSON, rg: undefined } as CardPageData;
  at("/commanders/old", async () => null);
  await screen.findByRole("link", { name: /Green Payoff/ });
  expect(screen.queryByRole("heading", { name: "Cards with an edge, by role" })).toBeNull();
});

test("an unread commander (no abilities) shows no roles block, even with an `rg` on its record, and asks nothing", async () => {
  BY["unread"] = { ...WILSON, abilities: [] } as CardPageData;
  const ask = vi.fn(async () => RG);
  at("/commanders/unread", ask);
  await screen.findAllByText(/could not read anything on this card/);
  expect(screen.queryByRole("heading", { name: "Cards with an edge, by role" })).toBeNull();
  expect(ask).not.toHaveBeenCalled();
});

/** THE "AS A COMMANDER" TAB: a client navigation from /cards/<slug> reuses the card-kind inline record, which has no `rg`. A read commander then asks the lookup for its own groups. */
test("a read commander whose record has no `rg` asks the lookup for it, and prints the answer; null is no block", async () => {
  BY["navigated"] = { ...WILSON, abilities: [{ kind: "activated", cost: "{T}", when: [], effect: "token-generation", emits: [] }], rg: undefined } as unknown as CardPageData;
  const ask = vi.fn(async () => RG);
  at("/commanders/navigated", ask);
  expect(await screen.findByRole("heading", { name: "Cards with an edge, by role" })).toBeInTheDocument();
  expect(ask).toHaveBeenCalledWith(["navigated"], undefined);
});
