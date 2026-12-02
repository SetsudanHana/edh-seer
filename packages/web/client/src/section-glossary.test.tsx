import { cleanup, render, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, expect, test, vi } from "vitest";
import { cardPageHtml, type InjectableCard } from "./lib/inject.js";
import { preconPageHtml, type PreconIndexEntry } from "./lib/precon-html.js";
import type { PreconPage } from "./lib/precon-page.js";
import type { CardPageData } from "./lib/partners.js";

/** ONE PLAIN LINE PER SECTION (#1868). A section is an `h2` in the page body, on the card, commander and precon pages, in the served HTML and in the React page.
 *  The structural half asks only that a line FOLLOWS every heading; the wording half asks that it is the shared module's line, so the two readers say one thing.
 *  A heading this file does not know fails, so a new section cannot ship without its line. */
afterEach(cleanup);

const EV = "enters|creature|-|-";
const partner = (n: number) => ({ name: `Partner ${n}`, slug: `partner-${n}`, score: 0.1, event: EV, reason: `When a goblin enters thanks to this card, Partner ${n} deals 1 damage` });
const six = [1, 2, 3, 4, 5, 6].map(partner);
const READ = { state: "grammar-read", clausesRead: 1, clausesTotal: 1 } as const;
const base = {
  name: "Krenko, Mob Boss", typeLine: "Legendary Creature — Goblin Warrior", commander: true, emits: ["create-token|creature|goblin|t"], demands: ["dies|creature|-|-"],
  clauses: [{ id: 0, text: "{T}: Create X 1/1 red Goblin creature tokens, where X is Krenko's power." }],
  roles: ["ramp"], f: [[2, 2, 2, [[2, 1, 2, 1, 0]]]], identity: ["R"], abilities: [], read: READ,
  rarity: { [EV]: 2879 }, pool: { [EV]: 1909 }, commanderRarity: { [EV]: 2879 }, commanderPool: { [EV]: 800 },
  similar: [{ name: "Goblin Chieftain", slug: "goblin-chieftain", tier: "same", chips: [] }],
  commanderSimilar: [{ name: "Goblin Chieftain", slug: "goblin-chieftain", tier: "same", chips: [] }],
};
/** Many partners and one partner: both show the job section (every role card, owner 2026-11-30) and the list. */
const MANY = { ...base, partners: six, commanderPartners: six } as unknown as CardPageData;
const JOB = { ...base, partners: [partner(1)], commanderPartners: [partner(1)] } as unknown as CardPageData;
const PAGE: PreconPage = {
  slug: "party-time-baldurs-gate", name: "Party Time", setCode: "CLB", setName: "Battle for Baldur's Gate", releaseDate: "2022-06-10",
  commanders: ["Nalia de'Arnise"], identity: ["W", "B"], theme: "Cleric typal", commanderLinks: 19,
  decklist: [{ group: "Creatures", cards: [{ name: "Burakos, Party Leader", count: 1 }] }], report: "/#deck=abc",
};
const MATE: PreconIndexEntry = { slug: "second", name: "Second Deck", setCode: "CLB", setName: PAGE.setName, releaseDate: PAGE.releaseDate, commanders: ["Firkraag"], identity: ["U"], theme: null };

vi.mock("./lib/precons.js", async (orig) => ({
  ...(await orig<typeof import("./lib/precons.js")>()),
  loadPrecon: async (slug: string) => (slug === "party-time-baldurs-gate" ? { page: PAGE, siblings: [MATE] } : null),
}));
vi.mock("./api.static.js", async (orig) => ({ ...(await orig<typeof import("./api.static.js")>()), analyzeDeckStatic: async () => { throw new Error("no artifact"); } }));
const { CardPage } = await import("./components/CardPage.js");
const { CommanderPage } = await import("./components/CommanderPage.js");
const { PreconPage: PreconPageView } = await import("./components/PreconPage.js");

/** Sections that carry a glossary of their own and keep it (#1864, SimilarCards' intro). */
const OWN = new Set(["Our read of the card", "Similar cards"]);

/** Every h2 in the body with the first paragraph after it in document order, unless another heading comes first. */
function sections(root: ParentNode): { heading: string; line: string | null }[] {
  const nodes = [...root.querySelectorAll("h2, h3, p")];
  return nodes.flatMap((h, i) => {
    if (h.tagName !== "H2") return [];
    const next = nodes.slice(i + 1).find((n) => !h.contains(n));
    return [{ heading: h.textContent!.trim(), line: next && next.tagName === "P" ? next.textContent!.trim() : null }];
  });
}
const served = (html: string) => sections(new DOMParser().parseFromString(html, "text/html").body);
async function mounted(node: React.ReactElement, at: string, route: string) {
  const { container } = render(<MemoryRouter initialEntries={[at]}><Routes><Route path={route} element={node} /></Routes></MemoryRouter>);
  await waitFor(() => expect(container.querySelector("h1")).not.toBeNull());
  return sections(container);
}

const SURFACES: Record<string, () => Promise<{ heading: string; line: string | null }[]>> = {
  "card page, served": async () => served(cardPageHtml(MANY as unknown as InjectableCard, "krenko-mob-boss", "card")),
  "card page job, served": async () => served(cardPageHtml(JOB as unknown as InjectableCard, "krenko-mob-boss", "card")),
  "commander page, served": async () => served(cardPageHtml(MANY as unknown as InjectableCard, "krenko-mob-boss", "commander")),
  "precon page, served": async () => served(preconPageHtml(PAGE, [MATE as unknown as PreconIndexEntry & PreconPage])),
  "card page, React": () => mounted(<CardPage load={async () => MANY} />, "/cards/krenko-mob-boss", "/cards/:slug"),
  "card page job, React": () => mounted(<CardPage load={async () => JOB} />, "/cards/krenko-mob-boss", "/cards/:slug"),
  "commander page, React": () => mounted(<CommanderPage load={async () => MANY} />, "/commanders/krenko-mob-boss", "/commanders/:slug"),
  "precon page, React": () => mounted(<PreconPageView />, `/precons/${PAGE.slug}`, "/precons/:slug"),
};

test.each(Object.keys(SURFACES))("%s: every section has a line under its heading", async (name) => {
  const found = await SURFACES[name]!();
  expect(found.length, `${name} has sections`).toBeGreaterThan(0);
  expect(found.filter((s) => s.line === null || s.line.length === 0).map((s) => s.heading), "sections with no line").toEqual([]);
});

test.each(Object.keys(SURFACES))("%s: the line is the shared module's", async (name) => {
  const { CARD_GLOSSARY } = await import("./lib/card-glossary.js");
  const { COMMANDER_GLOSSARY } = await import("./lib/commander-glossary.js");
  const { PRECON_GLOSSARY } = await import("./lib/precon-glossary.js");
  const g: { howWeRead: string; worksWith: string; pairWith?: string } = name.startsWith("commander") ? COMMANDER_GLOSSARY : CARD_GLOSSARY;
  const want: Record<string, string> = name.startsWith("precon")
    ? { "The decklist": PRECON_GLOSSARY.decklist, "What’s in the box": PRECON_GLOSSARY.decklist, [`Other ${PAGE.setName} precons`]: PRECON_GLOSSARY.siblings }
    : { "What it does in a deck": CARD_GLOSSARY.whatItDoes, "How we read this card": g.howWeRead, "Works well with": g.worksWith, "Cards it shares an edge with": g.worksWith, "Commanders it has an edge with": CARD_GLOSSARY.commanders, ...(g.pairWith ? { "Pair with": g.pairWith } : {}) };
  for (const s of await SURFACES[name]!()) {
    if (OWN.has(s.heading)) continue;
    expect(want[s.heading], `${name}: "${s.heading}" has a registered line`).toBeDefined();
    expect(s.line, `${name}: "${s.heading}"`).toBe(want[s.heading]);
  }
});

/** EVERY ROLE CARD SHOWS "What it does in a deck" (owner, 2026-11-30, #1868), with many partners too, before "Cards it shares an edge with"; a commander page does not. */
test.each(["card page, served", "card page, React", "commander page, served", "commander page, React"])("%s: the job section with six partners", async (name) => {
  const heads = (await SURFACES[name]!()).map((s) => s.heading);
  if (name.startsWith("commander")) { expect(heads).not.toContain("What it does in a deck"); return; }
  expect(heads.indexOf("What it does in a deck"), name).toBeGreaterThanOrEqual(0);
  expect(heads.indexOf("What it does in a deck")).toBeLessThan(heads.indexOf("Cards it shares an edge with"));
});
