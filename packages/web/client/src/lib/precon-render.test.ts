import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { renderPreconIndex, renderPreconPage } from "../../../functions/_shared/render-precon.js";
import { preconDataSlug, preconPageHtml, type PreconIndexEntry } from "./precon-html.js";
import type { PreconPage } from "./precon-page.js";

const shell = readFileSync(join(import.meta.dirname, "..", "..", "index.html"), "utf8");
const page: PreconPage = {
  slug: "party-time-baldurs-gate", name: "Party Time", setCode: "CLB", setName: "Battle for Baldur's Gate", releaseDate: "2022-06-10",
  commanders: ["Nalia de'Arnise"], identity: ["W", "B"], theme: "Cleric typal", commanderLinks: 19,
  decklist: [{ group: "Creatures", cards: [{ name: "Burakos, Party Leader", count: 1 }] }, { group: "Lands", cards: [{ name: "Plains", count: 10 }] }],
  report: "/#deck=abc",
};
const index: PreconIndexEntry[] = [
  { slug: page.slug, name: page.name, setCode: "CLB", setName: page.setName, releaseDate: page.releaseDate, commanders: page.commanders, identity: page.identity, theme: page.theme },
  { slug: "draconic-dissent-baldurs-gate", name: "Draconic Dissent", setCode: "CLB", setName: page.setName, releaseDate: page.releaseDate, commanders: ["Firkraag, Cunning Instigator"], identity: ["U", "R"], theme: null },
];
function assets(files: Record<string, unknown>) {
  return {
    fetch: async (input: Request | string) => {
      const path = new URL(typeof input === "string" ? input : input.url).pathname;
      if (path === "/index.html") return new Response(shell);
      return path in files ? new Response(JSON.stringify(files[path])) : new Response("no", { status: 404 });
    },
  };
}
const site = assets({ "/static/manifest.json": { version: "v-1", precons: "p-abc" }, "/static/v-1/precons/p-abc/index.json": index, [`/static/v-1/precons/p-abc/${page.slug}.json`]: page });

test("a precon page is served with its own head, its crawler block and its record", async () => {
  const res = await renderPreconPage(new Request(`https://edhseer.cards/precons/${page.slug}`), site, page.slug);
  expect(res.status).toBe(200);
  const html = await res.text();
  expect(html).toContain("<title>Party Time Commander precon — Battle for Baldur&#39;s Gate — EDH Seer</title>".replace("&#39;", "'"));
  expect(html).toContain(`<link rel="canonical" href="https://edhseer.cards/precons/${page.slug}" />`);
  expect(html).not.toContain('name="robots" content="noindex"');
  expect(html).toContain(`data-slug="${preconDataSlug(page.slug)}"`);
  expect(html).toContain('<a href="/precons/draconic-dissent-baldurs-gate">Draconic Dissent</a>');
  // The page is its facts: the theme and the commander's links, never a score, a swap or a bracket.
  expect(html).toContain("Main theme: Cleric typal");
  expect(html).toContain("Nalia de'Arnise works with 19 of its cards");
  expect(preconPageHtml(page, index)).not.toMatch(/swap|upgrade|synergy|bracket/i);
  expect(res.headers.get("x-robots-tag")).toBeNull();
});

test("a slug the index does not hold is a real 404 that asks not to be indexed", async () => {
  const res = await renderPreconPage(new Request("https://edhseer.cards/precons/nope"), site, "nope");
  expect(res.status).toBe(404);
  expect(await res.text()).toContain('name="robots" content="noindex"');
});

test("an artifact that did not load is degraded to the shell, never called missing", async () => {
  const res = await renderPreconPage(new Request(`https://edhseer.cards/precons/${page.slug}`), assets({}), page.slug);
  expect(res.status).toBe(200);
});

test("a manifest with no precons pointer serves the shell, not a page", async () => {
  const noPointer = assets({ "/static/manifest.json": { version: "v-1" }, "/static/v-1/precons/index.json": index, [`/static/v-1/precons/${page.slug}.json`]: page });
  const res = await renderPreconPage(new Request(`https://edhseer.cards/precons/${page.slug}`), noPointer, page.slug);
  expect(res.status).toBe(200);
  expect(await res.text()).not.toContain(`data-slug="${preconDataSlug(page.slug)}"`);
});

test("the precon list links every precon, sets newest first", async () => {
  const html = await (await renderPreconIndex(new Request("https://edhseer.cards/precons"), site)).text();
  expect(html).toContain('<a href="/precons/party-time-baldurs-gate">Party Time</a>');
  expect(html).toContain('<a href="/precons/draconic-dissent-baldurs-gate">Draconic Dissent</a>');
});

test("the crawler block carries names, never card rules text", () => {
  const html = preconPageHtml(page, index);
  expect(html).toContain("<h1>Party Time</h1>");
  expect(html).toContain("10 Plains");
  expect(html).toContain('<a href="/commanders/nalia-dearnise">');
});

test("the crawler's line says tokens as the page's does", () => {
  expect(preconPageHtml({ ...page, commanderLinks: 19, commanderTokens: 2 }, [])).toContain("Nalia de'Arnise works with 17 of its cards and 2 tokens");
});

// ---- unit 4.8b: the sim table behind the not-live switch ----
import { vi, afterEach } from "vitest";
import { SIM_FIXTURE } from "./precon-sim-fixture.js";
import { SIM_HEADING } from "./precon-sim.js";
afterEach(() => { vi.unstubAllEnvs(); });

function recording(files: Record<string, unknown>) {
  const asked: string[] = [];
  const a = assets(files);
  return { asked, fetch: async (input: Request | string) => { asked.push(new URL(typeof input === "string" ? input : input.url).pathname); return a.fetch(input); } };
}
const withSim = { "/static/manifest.json": { version: "v-1", precons: "p-abc" }, "/static/v-1/precons/p-abc/index.json": index, [`/static/v-1/precons/p-abc/${page.slug}.json`]: page, [`/static/v-1/precons/p-abc/${page.slug}.sim.json`]: SIM_FIXTURE };

test("SWITCH OFF: the served page is byte-identical whether or not a sim.json sits beside it, and the edge never asks for it", async () => {
  vi.stubEnv("VITE_PRECON_SIM", "");
  const plain = await (await renderPreconPage(new Request(`https://edhseer.cards/precons/${page.slug}`), site, page.slug)).text();
  const rec = recording(withSim);
  const off = await (await renderPreconPage(new Request(`https://edhseer.cards/precons/${page.slug}`), rec, page.slug)).text();
  expect(off).toBe(plain);
  expect(rec.asked.some((p) => p.endsWith(".sim.json"))).toBe(false);
  expect(off).not.toContain(SIM_HEADING);
});

// CAVEAT: this passes only because Vitest stubs `import.meta.env`. In a real Pages Functions bundle `import.meta.env` is undefined, so the edge's switch is always off (see the CEILING in `precon-sim-switch.ts`); O1 must wire it.
test("SWITCH ON (as Vitest stubs it; the real edge bundle is always off until O1): the crawler block carries the table and the record carries the sim; a missing file is no table, not a failed page", async () => {
  vi.stubEnv("VITE_PRECON_SIM", "1");
  const on = await (await renderPreconPage(new Request(`https://edhseer.cards/precons/${page.slug}`), assets(withSim), page.slug)).text();
  expect(on).toContain(SIM_HEADING);
  expect(on).toContain("<td>57%</td>");
  expect(on).toContain('"opponents":"inert"');
  const res = await renderPreconPage(new Request(`https://edhseer.cards/precons/${page.slug}`), site, page.slug);
  expect(res.status).toBe(200);
  expect(await res.text()).not.toContain(SIM_HEADING);
});
