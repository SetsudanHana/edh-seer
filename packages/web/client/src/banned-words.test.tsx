import { readFileSync } from "node:fs";
import { join } from "node:path";
import { render } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { expect, test, vi } from "vitest";
import { countBannedWords } from "@edh-seer/data/banned-words";
import { partnerShardOf } from "@edh-seer/matcher/partner-shard";
import { renderCardPage } from "../../functions/_shared/render.js";
import { renderPreconIndex, renderPreconPage } from "../../functions/_shared/render-precon.js";
import type { PreconIndexEntry } from "./lib/precon-html.js";
import type { PreconPage } from "./lib/precon-page.js";
import allowlist from "./banned-words-allowlist.json" with { type: "json" };

/** THE VERDICT-WORD BAN (#1858). The hosted pages show distributions and facts; "dead", "starved",
 *  "upgrades" are judgements. Each hosted surface is RENDERED from a small fixture by the function
 *  that serves it, its visible text is counted against the one list in `@edh-seer/data/banned-words`,
 *  and the counts must equal `banned-words-allowlist.json` EXACTLY.
 *
 *  A SHRINKING ALLOWLIST: a count above its entry fails (a new verdict word); a count below its
 *  entry fails too (the page improved and the file was not lowered). So the file can only go down,
 *  and the unit that removes the precon swaps takes its entries to nothing. A surface with no
 *  entry must have none.
 *
 *  SCOPE. Counts are over the fixtures below, not over the 50-odd real precons; a fixture holds one
 *  of each block a page can print, so a banned word in a template shows up, a banned word in one
 *  card's own data does not. NOT COVERED: the current deck report (kept as it is until the new report
 *  replaces it) -- that is everything under `client/src/components/` other than `HomeSide.tsx` and
 *  `PreconIndex.tsx`, and `App.tsx`'s `document.title`. The browse pages (`render-browse.ts`) are
 *  not in the issue's list and are not rendered here. */

const CLIENT = join(import.meta.dirname, "..");
const read = (...p: string[]) => readFileSync(join(CLIENT, ...p), "utf8");
const SHELL = read("index.html");

/** THE TEXT A READER OR A CRAWLER TAKES FROM A PAGE: markup and `<script>`/`<style>` blocks go (the
 *  inline JSON record repeats the visible text and is not itself read), but the `content` of every
 *  `<meta>` stays -- the description and the og/twitter copies are the SEO surface. Parsed with the
 *  DOM, so entities are decoded and an escaped apostrophe cannot split a phrase. */
function visibleText(html: string): string {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const metas = [...doc.querySelectorAll("meta[content]")].map((m) => m.getAttribute("content") ?? "");
  doc.querySelectorAll("script, style").forEach((n) => n.remove());
  return [doc.documentElement.textContent ?? "", ...metas].join("\n");
}

/** A SERVED PAGE IS THE SHELL WITH A NEW HEAD AND ONE BLOCK AFTER `#root`. The shell's own text (its
 *  footer, its noscript) is the LANDING SHELL surface's, counted once there, so a served page is
 *  its head plus what follows `#root`. */
const servedText = (html: string): string => {
  const at = html.indexOf('<div id="root"></div>');
  return visibleText(html.slice(0, html.indexOf("</head>"))) + "\n" + visibleText(html.slice(at));
};

function assets(files: Record<string, unknown>) {
  return {
    fetch: async (input: Request | string) => {
      const path = new URL(typeof input === "string" ? input : input.url).pathname;
      if (path === "/index.html") return new Response(SHELL);
      return path in files ? new Response(JSON.stringify(files[path])) : new Response("no", { status: 404 });
    },
  };
}
const ORIGIN = "https://edhseer.cards";

const partner = (n: number, extra = "") => ({
  name: `Partner ${n}`, slug: `partner-${n}`, event: "enters|creature|-|t",
  reason: `When a goblin enters thanks to this card, Partner ${n} deals 1 damage${extra}`,
});
/** The shard record a card or commander page is built from; `extra` is injected into a reason. */
const record = (extra = "") => ({
  name: "Krenko, Mob Boss", typeLine: "Legendary Creature — Goblin Warrior", commander: true,
  emits: ["create-token|creature|goblin|t"], demands: ["enters|creature|-|t"],
  clauses: [{ id: 0, text: "{T}: Create X 1/1 red Goblin creature tokens, where X is Krenko's power." }],
  partners: [1, 2, 3, 4, 5, 6].map((n) => partner(n, extra)),
  commanderPartners: [1, 2, 3, 4, 5, 6].map((n) => partner(n, extra)),
  roles: ["ramp"], identity: ["R"],
});
async function cardSurface(kind: "card" | "commander", extra = ""): Promise<string> {
  const slug = "krenko-mob-boss";
  const site = assets({
    "/static/manifest.json": { version: "v-1" },
    [`/static/v-1/partners/${partnerShardOf(slug)}.json`]: { [slug]: record(extra) },
  });
  const res = await renderCardPage(new Request(`${ORIGIN}/${kind === "card" ? "cards" : "commanders"}/${slug}`), site, slug, kind);
  expect(res.status).toBe(200);
  return servedText(await res.text());
}

/** The precon fixture the page's own render test uses: one swap, one package, one gap, one bracket
 *  it cannot reach -- every block the page can print. */
const PAGE: PreconPage = {
  slug: "party-time-baldurs-gate", name: "Party Time", setCode: "CLB", setName: "Battle for Baldur's Gate", releaseDate: "2022-06-10",
  commanders: ["Nalia de'Arnise"], identity: ["W", "B"], theme: "Cleric typal", synergy: { score: 2.9, band: "Developing" },
  bracket: { band: "1-2", gameChangers: 0, combos: 0 }, commanderLinks: 19,
  swaps: [{ out: { name: "Stick Together", connections: 13 }, in: { name: "Pious Evangel", slug: "pious-evangel", connections: 42, reason: "Pious Evangel gains life" } }],
  route: null, gaps: [{ group: "Ramp", have: 9, target: 11 }], build: { score: 3.6, band: "Close" },
  decklist: [{ group: "Creatures", cards: [{ name: "Burakos, Party Leader", count: 1 }] }, { group: "Lands", cards: [{ name: "Plains", count: 10 }] }],
  report: "/#deck=abc",
  packages: [{
    target: 2, from: "1-2", bringDown: [], after: { band: "1-2", synergy: 3.3, mana: 0.1, build: 4.2, short: [] },
    sections: [{ id: "synergy", swaps: [{ kind: "synergy", out: { name: "Stick Together", reason: "Stick Together works with 13 cards in this deck." }, in: { name: "Pious Evangel", reason: "Pious Evangel gains life" } }] }],
  }],
  unreachable: [3],
  packageCards: { "Pious Evangel": { name: "Pious Evangel", slug: "pious-evangel" } },
};
const INDEX: PreconIndexEntry[] = [
  { slug: PAGE.slug, name: PAGE.name, setCode: "CLB", setName: PAGE.setName, releaseDate: PAGE.releaseDate, commanders: PAGE.commanders, identity: PAGE.identity, theme: PAGE.theme },
  { slug: "draconic-dissent-baldurs-gate", name: "Draconic Dissent", setCode: "CLB", setName: PAGE.setName, releaseDate: PAGE.releaseDate, commanders: ["Firkraag, Cunning Instigator"], identity: ["U", "R"], theme: null },
];
const PRECONS = assets({
  "/static/manifest.json": { version: "v-1", precons: "p-abc" },
  "/static/v-1/precons/p-abc/index.json": INDEX,
  [`/static/v-1/precons/p-abc/${PAGE.slug}.json`]: PAGE,
});

vi.mock("./lib/precons.js", () => ({ loadPreconIndex: async () => INDEX, loadPrecon: async () => null, preconDecklist: () => "" }));
const { PreconIndex } = await import("./components/PreconIndex.js");
const { HomeSide } = await import("./components/HomeSide.js");

/** A REACT SURFACE, rendered and given a tick for its effect to load the (mocked) precon list. */
async function mounted(node: React.ReactElement): Promise<string> {
  const { container, findAllByText } = render(<MemoryRouter>{node}</MemoryRouter>);
  await findAllByText(/Party Time/);
  return container.textContent ?? "";
}

/** Every surface, as a function so a test can inject into the one it names. */
const SURFACES: Record<string, () => Promise<string>> = {
  "card-page": () => cardSurface("card"),
  "commander-page": () => cardSurface("commander"),
  "precon-page": async () => servedText(await (await renderPreconPage(new Request(`${ORIGIN}/precons/${PAGE.slug}`), PRECONS, PAGE.slug)).text()),
  "precons-index": async () => servedText(await (await renderPreconIndex(new Request(`${ORIGIN}/precons`), PRECONS)).text()),
  "precons-index-ui": () => mounted(<PreconIndex />),
  "home-side": () => mounted(<HomeSide commanders="" decklist="" onPick={() => {}} />),
  "landing-shell": async () => visibleText(SHELL),
  "how-it-works": async () => visibleText(read("how-it-works", "index.html")),
  "llms-txt": async () => read("public", "llms.txt"),
};

type Counts = Record<string, Record<string, number>>;
const ALLOWED = allowlist as Counts;

/** THE COMPARISON, exported-in-spirit so the two failure directions are themselves tested. Every
 *  word in either side is checked: a rise, a fall, a new word and a stale entry are all problems. */
function problems(surface: string, actual: Record<string, number>, allowed: Record<string, number> = {}): string[] {
  const out: string[] = [];
  for (const w of new Set([...Object.keys(actual), ...Object.keys(allowed)])) {
    const a = actual[w] ?? 0, e = allowed[w] ?? 0;
    if (a > e) out.push(`${surface}: "${w}" appears ${a} times, allowlist says ${e}. Remove the word; do not raise the allowlist.`);
    if (a < e) out.push(`${surface}: "${w}" appears ${a} times, allowlist says ${e}. Lower the allowlist to ${a}.`);
  }
  return out;
}

test("every hosted surface carries exactly the banned words its allowlist entry says", async () => {
  const found: Counts = {};
  for (const [name, text] of Object.entries(SURFACES)) found[name] = countBannedWords(await text());
  const all = Object.keys(found).flatMap((s) => problems(s, found[s], ALLOWED[s]));
  const unknown = Object.keys(ALLOWED).filter((s) => !(s in SURFACES)).map((s) => `allowlist names a surface that is not rendered: ${s}`);
  expect([...all, ...unknown]).toEqual([]);
});

test("a card page with a verdict word injected fails, on the card page and on the commander page", async () => {
  const card = countBannedWords(await cardSurface("card", ", then the game stalled"));
  expect(card.stalled).toBe(6);
  expect(problems("card-page", card, ALLOWED["card-page"])).toEqual([expect.stringContaining('"stalled" appears 6 times, allowlist says 0')]);
  const cmd = countBannedWords(await cardSurface("commander", ", then the game stalled"));
  expect(problems("commander-page", cmd, ALLOWED["commander-page"]).join()).toContain('"stalled"');
});

test("a count that falls without the allowlist being lowered fails, and so does one that rises", () => {
  expect(problems("s", { swaps: 2 }, { swaps: 3 })).toEqual([expect.stringContaining("Lower the allowlist to 2")]);
  expect(problems("s", { swaps: 4 }, { swaps: 3 })).toEqual([expect.stringContaining("do not raise the allowlist")]);
  expect(problems("s", {}, { swaps: 1 })).toHaveLength(1);
  expect(problems("s", { swaps: 3 }, { swaps: 3 })).toEqual([]);
});

test("a surface the allowlist has no entry for must be clean", () => {
  expect(problems("new-page", { dead: 1 }, undefined)).toHaveLength(1);
});
