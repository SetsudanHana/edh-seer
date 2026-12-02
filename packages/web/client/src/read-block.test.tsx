import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, expect, test } from "vitest";
import { partnerShardOf } from "@edh-seer/matcher/partner-shard";
import { renderCardPage } from "../../functions/_shared/render.js";
import { CardPage } from "./components/CardPage.js";
import type { CardPageData } from "./lib/partners.js";

/** BLOCK 1, "OUR READ OF THE CARD" (#1864), on the served page and on the mounted one, for every state a card can be in. */
afterEach(cleanup);
const SHELL = readFileSync(join(import.meta.dirname, "..", "index.html"), "utf8");
const ORIGIN = "https://edhseer.cards";
const EV = "enters|creature|-|-";
const partners = [1, 2, 3, 4, 5, 6].map((n) => ({ name: `Partner ${n}`, slug: `partner-${n}`, score: 0.1, event: EV, reason: `When a goblin enters thanks to this card, Partner ${n} deals 1 damage` }));
const card = (over: Partial<CardPageData> = {}): CardPageData => ({
  name: "Test Card", typeLine: "Creature — Goblin", manaCost: "{1}{R}", artCrop: null, backArtCrop: null, identity: ["R"], commander: false,
  emits: ["create-token|creature|goblin|t"], demands: [EV], roles: ["ramp"], partners, pool: {}, rarity: {},
  clauses: [{ id: 1, text: "Whenever a creature enters, draw a card." }],
  abilities: [{ kind: "triggered", when: [EV], effect: "draw-card", emits: [], clause: 1 }],
  ...over,
} as CardPageData);

const GRAMMAR = card({ read: { state: "grammar-read", clausesRead: 1, clausesTotal: 1 } });
const MODEL = card({ read: { state: "model-read", clausesRead: 4, clausesTotal: 5, blocker: { kind: "action", phrase: "put a loyalty counter on ~" } } });
const UNREAD = card({ partners: [], clauses: undefined, abilities: [], emits: [], demands: [], roles: [], read: { state: "unread", clausesRead: 1, clausesTotal: 3, blocker: { kind: "trigger", phrase: "whenever ~ attacks, N" } } });
const BLOCKED_NO_PHRASE = card({ read: { state: "model-read", clausesRead: 2, clausesTotal: 3, blocker: { kind: "trigger" } } });
const BANNED = card({ name: "Dockside Extortionist", partners: [], roles: undefined, banned: true, read: { state: "grammar-read", clausesRead: 1, clausesTotal: 1 } } as Partial<CardPageData>);
const OLD = card();

async function served(c: CardPageData, slug = "test-card", kind: "card" | "commander" = "card") {
  const site = { fetch: async (input: Request | string) => {
    const path = new URL(typeof input === "string" ? input : input.url).pathname;
    if (path === "/index.html") return new Response(SHELL);
    if (path === "/static/manifest.json") return new Response(JSON.stringify({ version: "v-1" }));
    if (path === `/static/v-1/partners/${partnerShardOf(slug)}.json`) return new Response(JSON.stringify({ [slug]: c }));
    return new Response("no", { status: 404 });
  } };
  const res = await renderCardPage(new Request(`${ORIGIN}/${kind === "card" ? "cards" : "commanders"}/${slug}`), site, slug, kind);
  const html = await res.text();
  const body = new DOMParser().parseFromString(html.slice(html.indexOf('<div id="root"></div>')), "text/html").body.textContent!.replace(/\s+/g, " ");
  return { html, body, noindex: html.includes('<meta name="robots" content="noindex"') && res.headers.get("x-robots-tag") === "noindex", status: res.status };
}
async function mounted(c: CardPageData) {
  render(<MemoryRouter initialEntries={["/cards/test-card"]}><Routes><Route path="/cards/:slug" element={<CardPage load={async () => c} />} /></Routes></MemoryRouter>);
  await screen.findByRole("heading", { level: 1, name: new RegExp(c.name) });
  return document.body.textContent!.replace(/\s+/g, " ");
}

const HEADING = "Our read of the card";
const GLOSSARY = /Read from the card's text: .* Read with help from an AI summary: .* Not fully read yet: /;

test.each([["served", async (c: CardPageData) => (await served(c)).body], ["mounted", mounted]] as const)("%s: a grammar-read card says it was read from its printed text, 1 of 1 clauses read, no blocker", async (_, text) => {
  const t = await text(GRAMMAR);
  expect(t).toContain(HEADING);
  expect(t).toContain("Read from the card's text");
  expect(t).toContain("Our rules read 1 of its 1 line of rules text");
  expect(t).not.toContain("could not read yet");
  expect(t).toMatch(GLOSSARY);
});

test.each([["served", async (c: CardPageData) => (await served(c)).body], ["mounted", mounted]] as const)("%s: a model-read, blocked card is marked as model-read, never reads 5 of 5, and names the blocker and its phrase", async (_, text) => {
  const t = await text(MODEL);
  expect(t).toContain("Read with help from an AI summary (done once, offline)");
  expect(t).toContain("Our rules read 4 of its 5 lines of rules text");
  expect(t).not.toContain("5 of 5");
  expect(t).toContain("The line our rules could not read yet: “put a loyalty counter on ~”");
});

test.each([["served", async (c: CardPageData) => (await served(c)).body], ["mounted", mounted]] as const)("%s: a blocker with no phrase prints its kind alone", async (_, text) => {
  const t = await text(BLOCKED_NO_PHRASE);
  expect(t).toContain("What our rules could not read yet: a trigger condition");
  expect(t).not.toContain("“");
});

test("served: an unread card is block 1 alone, and noindex in the tag and the header", async () => {
  const r = await served(UNREAD);
  expect(r.status).toBe(200);
  expect(r.noindex).toBe(true);
  expect(r.body).toContain("Not fully read yet");
  expect(r.body).toContain("Our rules read 1 of its 3 lines of rules text");
  expect(r.body).toContain("The line our rules could not read yet: “whenever ~ attacks, N”");
  expect(r.body).not.toMatch(/Cards it shares an edge with|How we read this card|Causes:|Cares about/);
  expect(r.html).not.toContain("Partner 1");
});

test("mounted: an unread card is block 1 alone: no partner list, no reading", async () => {
  const t = await mounted(UNREAD);
  expect(t).toContain("Not fully read yet");
  expect(t).toContain("Our rules read 1 of its 3 lines of rules text");
  expect(t).not.toMatch(/Cards it shares an edge with|how we read this card|How we read this card/i);
  expect(screen.queryByRole("link", { name: /Partner 1/ })).toBeNull();
});

test("served and mounted: a read card is indexable and keeps its partners under block 1", async () => {
  const r = await served(GRAMMAR);
  expect(r.noindex).toBe(false);
  expect(r.body.indexOf(HEADING)).toBeLessThan(r.body.indexOf("Cards it shares an edge with"));
  const t = await mounted(GRAMMAR);
  expect(t.indexOf(HEADING)).toBeLessThan(t.indexOf("Cards it shares an edge with"));
});

test("a record with no `read` (an old artifact) renders as it did: no block, still indexable", async () => {
  const r = await served(OLD);
  expect(r.body).not.toContain(HEADING);
  expect(r.noindex).toBe(false);
  expect(await mounted(OLD)).not.toContain(HEADING);
});

test.each([["served", async (c: CardPageData) => (await served(c, "dockside-extortionist")).body], ["mounted", mounted]] as const)("%s: a banned card says it is banned in Commander, shows its read, lists no partners", async (_, text) => {
  const t = await text(BANNED);
  expect(t).toContain("Banned in Commander.");
  expect(t).toContain(HEADING);
  expect(t).toContain("Read from the card's text");
  expect(t).not.toContain("Cards it shares an edge with");
  expect(t).not.toContain("Partner 1");
});

test("served: a banned card's title and description say so, and the page is noindex", async () => {
  const r = await served(BANNED, "dockside-extortionist");
  expect(r.html).toContain("<title>Dockside Extortionist is banned in Commander — EDH Seer</title>");
  expect(r.noindex).toBe(true);
});

/** THE COMMANDER PAGE DOES NOT RENDER BLOCK 1 (`CommanderPage.tsx`), so the served one must not print it: served and React say the same. It keeps `noindex` for an unread or banned card. */
test("served: a read commander's commander page has no block 1, and no unread cut", async () => {
  const cmd = card({ commander: true, commanderPartners: partners, read: { state: "model-read", clausesRead: 4, clausesTotal: 5, blocker: { kind: "action", phrase: "x" } } } as Partial<CardPageData>);
  const r = await served(cmd, "test-card", "commander");
  expect(r.body).not.toContain(HEADING);
  expect(r.body).not.toContain("Our rules read");
  expect(r.body).toContain("Partner 1");
  const un = await served({ ...cmd, read: UNREAD.read } as CardPageData, "test-card", "commander");
  expect(un.body).not.toContain(HEADING);
  expect(un.body).toContain("Partner 1");
  expect(un.noindex).toBe(true);
});

test("the copy: the three labels, the glossary agreeing with them, and no engine words", async () => {
  const block = async (c: CardPageData) => { const b = (await served(c)).body; const at = b.indexOf(HEADING); return b.slice(at, b.indexOf('{"name"', at)); };
  for (const c of [GRAMMAR, MODEL, UNREAD]) {
    const t = await block(c);
    expect(t).toMatch(GLOSSARY);
    expect(t).not.toMatch(/parsed|rewrote|clause|neither has happened/i);
  }
});
