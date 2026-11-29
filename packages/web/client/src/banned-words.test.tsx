import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { expect, test, vi } from "vitest";
import { countBannedWords } from "@edh-seer/data/banned-words";
import { partnerShardOf } from "@edh-seer/matcher/partner-shard";
import { renderCardPage } from "../../functions/_shared/render.js";
import { renderBrowseIndex, renderBrowseLetter } from "../../functions/_shared/render-browse.js";
import { renderPreconIndex, renderPreconPage } from "../../functions/_shared/render-precon.js";
import type { PreconIndexEntry } from "./lib/precon-html.js";
import type { PreconPage } from "./lib/precon-page.js";
import type { CardPageData } from "./lib/partners.js";
import allowlist from "./banned-words-allowlist.json" with { type: "json" };

/** THE VERDICT-WORD BAN (#1858). The hosted pages show distributions and facts; "dead", "starved",
 *  "upgrades" are judgements. Every hosted surface is RENDERED from a small fixture by the code that
 *  serves it -- the Pages Function for what a crawler gets, the React page for what a reader sees
 *  once the app boots and hides `.prerendered` -- its text is counted against the one list in
 *  `@edh-seer/data/banned-words`, and the counts must equal `banned-words-allowlist.json` EXACTLY.
 *
 *  A SHRINKING ALLOWLIST: a count above its entry fails (a new verdict word); a count below its
 *  entry fails too (the page improved and the file was not lowered). So the file can only go down,
 *  and the unit that removes the precon swaps takes its entries to nothing. A surface with no entry
 *  must have none.
 *
 *  WHAT IS COUNTED: every text node, joined by a space (so `<h2>Swaps</h2><p>Take` is two words),
 *  plus `alt`, `aria-label`, `title`, `placeholder` and every `<meta content>`. `<script>` and
 *  `<style>` are not text. A card name the page's own data declares is removed first: "Dead Weight"
 *  is a card, not a verdict.
 *
 *  OUT OF SCOPE, by path: the deck REPORT -- `ReportView.tsx` and everything only it renders (the
 *  report tabs, chapters and rail), reached by analysing a deck, never by a route. It is kept as it
 *  is until the new report replaces it. The completeness test below lists every route, Function and
 *  static file and refuses one that is neither a surface nor named out of scope with a reason.
 *
 *  COUNTS ARE OVER THE FIXTURES, not over the real precons. A fixture holds one of each block a page
 *  can print (the second precon fixture holds the branches the first does not), so a banned word in
 *  a template shows up; one in a single real card's data does not. Text that appears only after an
 *  interaction is covered where the test drives it: the precon page's bracket tabs and "show more". */

const CLIENT = join(import.meta.dirname, "..");
const read = (...p: string[]) => readFileSync(join(CLIENT, ...p), "utf8");
const SHELL = read("index.html");
const ORIGIN = "https://edhseer.cards";

/** Every text node, in document order, joined by a space; script and style are not text. */
function textNodes(root: Node): string[] {
  const doc = root.ownerDocument ?? (root as Document);
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => {
      const tag = n.parentElement?.tagName;
      return tag === "SCRIPT" || tag === "STYLE" ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
    },
  });
  const out: string[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) out.push(n.nodeValue ?? "");
  return out;
}
/** The attributes a reader or a screen reader gets as words, and every meta's content. */
function attributeText(root: Element): string[] {
  const out: string[] = [];
  for (const el of root.querySelectorAll("[alt], [aria-label], [title], [placeholder], meta[content]")) {
    for (const a of ["alt", "aria-label", "title", "placeholder"]) if (el.hasAttribute(a)) out.push(el.getAttribute(a)!);
    if (el.tagName === "META") out.push(el.getAttribute("content")!);
  }
  return out;
}
function wordsOf(root: Element): string {
  return [...textNodes(root), ...attributeText(root)].join(" ");
}
/** A served page, or a static file's HTML: parsed, so entities are decoded and markup is not text. */
const htmlText = (html: string): string => wordsOf(new DOMParser().parseFromString(html, "text/html").documentElement);

/** A SERVED PAGE IS THE SHELL WITH A NEW HEAD AND ONE BLOCK AFTER `#root`. The shell's own text (its
 *  footer, its noscript) is the LANDING SHELL surface's, counted once there, so a served page is its
 *  head plus what follows `#root`. */
const servedText = (html: string): string => {
  const at = html.indexOf('<div id="root"></div>');
  const end = html.indexOf("</head>");
  expect(at, "the shell still has an empty #root to inject after").toBeGreaterThan(-1);
  expect(end, "the shell still has a </head>").toBeGreaterThan(-1);
  return htmlText(html.slice(0, end) + "</head>") + " " + htmlText(html.slice(at));
};

/** What a surface hands back: its text and every card name its own data declares. */
interface Rendered { text: string; names: readonly string[] }

/** EXACT CARD NAMES ARE NOT VERDICTS ("Dead Weight", "Flood Plain"). Every name the page's own data
 *  declares is removed from the text before counting; "Deadly Rollick" needs no help, the word
 *  boundary already leaves it alone. Longest first, so a name inside a longer one goes whole. Plain
 *  split/join, never a pattern built from card text. */
export function withoutNames(text: string, names: readonly string[]): string {
  let out = text;
  for (const n of [...new Set(names)].filter(Boolean).sort((a, b) => b.length - a.length)) out = out.split(n).join(" ");
  return out;
}
const countOf = (r: Rendered) => countBannedWords(withoutNames(r.text, r.names));

function assets(files: Record<string, unknown>) {
  return {
    fetch: async (input: Request | string) => {
      const path = new URL(typeof input === "string" ? input : input.url).pathname;
      if (path === "/index.html") return new Response(SHELL);
      return path in files ? new Response(JSON.stringify(files[path])) : new Response("no", { status: 404 });
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Card and commander pages
// ---------------------------------------------------------------------------------------------

const EV = "enters|creature|-|-";
const partner = (n: number, extra = "") => ({
  name: `Partner ${n}`, slug: `partner-${n}`, score: 0.1, event: EV,
  reason: `When a goblin enters thanks to this card, Partner ${n} deals 1 damage${extra}`,
});
const six = (extra = "") => [1, 2, 3, 4, 5, 6].map((n) => partner(n, extra));
/** The shard record a card or commander page is built from, and what the React page loads. */
const record = (over: Partial<CardPageData> = {}, extra = ""): CardPageData => ({
  name: "Krenko, Mob Boss", typeLine: "Legendary Creature — Goblin Warrior", commander: true,
  emits: ["create-token|creature|goblin|t"], demands: ["dies|creature|-|-"],
  clauses: [{ id: 0, text: "{T}: Create X 1/1 red Goblin creature tokens, where X is Krenko's power." }],
  partners: six(extra), commanderPartners: six(extra), roles: ["ramp"], identity: ["R"], abilities: [],
  ...over,
} as CardPageData);
/** Everything optional set: counts, pool, abilities, a spoiler date and art (causeCountTail,
 *  withheldVerb, abilityLines, the upcoming line, og:image:alt). */
const RICH = (extra = ""): CardPageData => record({
  manaCost: "{2}{R}{R}", artCrop: "https://cards.scryfall.io/art_crop/front/8/2/824b2d73.jpg", backArtCrop: null,
  upcoming: "2099-01-01",
  abilities: [{ kind: "activated", cost: "{T}", when: [], effect: "token-generation", scaling: "per-permanent", counts: "goblin", emits: ["create-token|creature|goblin|t"], clause: 0 }],
  rarity: { [EV]: 2879 }, pool: { [EV]: 1909 }, commanderRarity: { [EV]: 2879 }, commanderPool: { [EV]: 800 },
} as Partial<CardPageData>, extra);
const nameSet = (c: CardPageData): string[] => [c.name, ...c.partners.map((p) => p.name), ...(c.commanderPartners ?? []).map((p) => p.name)];

async function served(kind: "card" | "commander", slug: string, shard: Record<string, CardPageData>): Promise<Response> {
  const site = assets({ "/static/manifest.json": { version: "v-1" }, [`/static/v-1/partners/${partnerShardOf(slug)}.json`]: shard });
  return renderCardPage(new Request(`${ORIGIN}/${kind === "card" ? "cards" : "commanders"}/${slug}`), site, slug, kind);
}
async function cardSurface(kind: "card" | "commander", card: CardPageData = record(), status = 200, slug = "krenko-mob-boss"): Promise<Rendered> {
  const res = await served(kind, slug, slug === "krenko-mob-boss" ? { [slug]: card } : {});
  expect(res.status).toBe(status);
  return { text: servedText(await res.text()), names: nameSet(card) };
}

// ---------------------------------------------------------------------------------------------
// Precon pages
// ---------------------------------------------------------------------------------------------

/** One swap, one package, one gap, one bracket it cannot reach. */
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
const sw = (out: string, into: string, kind: "synergy" | "land" | "bring-down" = "synergy") => ({
  kind, out: { name: out, reason: `${out} works with 2 cards in this deck.` }, in: { name: into, reason: `${into} works with 9 cards in this deck.` },
}) as never;
/** THE BRANCHES THE FIRST FIXTURE DOES NOT REACH: two packages with identical swaps (sameAsBelow),
 *  cuts first (startsAbove, "First, to reach bracket"), a short list holding a NEW gap and a WORSENED
 *  one, a route, and put-ins with no card page. */
const PAGE_B: PreconPage = {
  ...PAGE, slug: "second-deck-baldurs-gate", name: "Second Deck", commanders: ["Firkraag, Cunning Instigator"], identity: ["U", "R"],
  theme: null, synergy: { score: 3.1, band: "Connected" }, bracket: { band: "3", gameChangers: 1, combos: 0 },
  swaps: [], build: { score: 3.0, band: "Close" }, gaps: [{ group: "Ramp", have: 9, target: 11 }, { group: "Interaction", have: 7, target: 7 }],
  route: { name: "Opal Palace", slug: "opal-palace", art: "https://cards.scryfall.io/art_crop/front/0/0/00.jpg", reach: 4, to: "Firkraag" },
  decklist: [{ group: "Creatures", cards: [{ name: "Firkraag, Cunning Instigator", count: 1 }, { name: "Stick Together", count: 2 }] }, { group: "Lands", cards: [{ name: "Command Tower", count: 1 }] }],
  unpaged: ["Command Tower"],
  packages: [
    {
      target: 2, from: "3", after: { band: "1-2", synergy: 3.5, mana: 0.2, build: 2.4, short: [{ group: "Ramp", have: 8, target: 11 }, { group: "Card advantage", have: 3, target: 5 }] },
      bringDown: [sw("Smothering Tithe", "Mind Stone", "bring-down")],
      sections: [{ id: "synergy", swaps: [sw("Stick Together", "Command Tower", "land")] }],
    },
    {
      target: 3, from: "3", after: { band: "3", synergy: 3.5, mana: 0.2, build: 2.4, short: [] }, bringDown: [],
      sections: [{ id: "synergy", swaps: [sw("Stick Together", "Command Tower", "land"), sw("Smothering Tithe", "Mind Stone", "synergy")] }],
    },
  ],
  unreachable: [4],
  packageCards: { "Mind Stone": { name: "Mind Stone", slug: "mind-stone" }, "Command Tower": { name: "Command Tower", slug: "command-tower" } },
};
const INDEX: PreconIndexEntry[] = [PAGE, PAGE_B].map((p) => ({ slug: p.slug, name: p.name, setCode: p.setCode, setName: p.setName, releaseDate: p.releaseDate, commanders: p.commanders, identity: p.identity, theme: p.theme }));
const PRECONS = assets({
  "/static/manifest.json": { version: "v-1", precons: "p-abc" },
  "/static/v-1/precons/p-abc/index.json": INDEX,
  [`/static/v-1/precons/p-abc/${PAGE.slug}.json`]: PAGE,
  [`/static/v-1/precons/p-abc/${PAGE_B.slug}.json`]: PAGE_B,
});
/** Every card name a precon page's own data declares. */
const preconNames = (p: PreconPage): string[] => [
  ...p.commanders, ...INDEX.flatMap((e) => e.commanders), ...p.decklist.flatMap((g) => g.cards.map((c) => c.name)),
  ...p.swaps.flatMap((s) => [s.out.name, s.in.name]), ...(p.route ? [p.route.name] : []),
  ...(p.packages ?? []).flatMap((k) => [...k.bringDown, ...k.sections.flatMap((s) => s.swaps)].flatMap((s) => [s.out.name, s.in.name])),
  ...Object.values(p.packageCards ?? {}).map((c) => c.name),
];
const preconSurface = async (p: PreconPage): Promise<Rendered> => ({
  text: servedText(await (await renderPreconPage(new Request(`${ORIGIN}/precons/${p.slug}`), PRECONS, p.slug)).text()), names: preconNames(p),
});

// ---------------------------------------------------------------------------------------------
// Browse pages
// ---------------------------------------------------------------------------------------------

const BROWSE_ROWS = [{ slug: "dead-weight", name: "Dead Weight", commander: false }, { slug: "krenko-mob-boss", name: "Krenko, Mob Boss", commander: true }];
const BROWSE = assets({
  "/static/manifest.json": { version: "v-1" },
  ...Object.fromEntries([..."abcdefghijklmnopqrstuvwxyz", "0"].map((s) => [`/static/v-1/browse/${s}.json`, s === "k" ? BROWSE_ROWS : []])),
});
const browse = async (res: Response): Promise<Rendered> => ({ text: servedText(await res.text()), names: BROWSE_ROWS.map((r) => r.name) });

// ---------------------------------------------------------------------------------------------
// Mounted React pages (what a reader sees once the app has booted)
// ---------------------------------------------------------------------------------------------

vi.mock("./lib/precons.js", async (orig) => ({
  ...(await orig<typeof import("./lib/precons.js")>()),
  loadPreconIndex: async () => INDEX,
  loadPrecon: async (slug: string) => {
    const page = [PAGE, PAGE_B].find((p) => p.slug === slug);
    return page ? { page, siblings: INDEX.filter((e) => e.slug !== slug) } : null;
  },
}));
// The map needs an analysis the fixture has no artifact for; the page already handles that failing.
vi.mock("./api.static.js", async (orig) => ({
  ...(await orig<typeof import("./api.static.js")>()),
  analyzeDeckStatic: async () => { throw new Error("no artifact in the fixture"); },
}));
const { PreconIndex } = await import("./components/PreconIndex.js");
const { HomeSide } = await import("./components/HomeSide.js");
const { CardPage } = await import("./components/CardPage.js");
const { CommanderPage } = await import("./components/CommanderPage.js");
const { PreconPage: PreconPageView } = await import("./components/PreconPage.js");
const { CardSearch } = await import("./components/CardSearch.js");
const { default: App } = await import("./App.js");

const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });
const LOADING = /loading the (card|commander|precon)|Loading the precons?|Reading your list/i;
/** Mount, wait for the loader, read every word, unmount. `drive` runs on the settled page and returns
 *  more text to add (the precon tabs). */
async function mounted(node: React.ReactElement, at = "/", route = "*", drive?: () => string[], ownRouter = false): Promise<Rendered> {
  const { container } = render(ownRouter ? node
    : <MemoryRouter initialEntries={[at]}><Routes><Route path={route} element={node} /></Routes></MemoryRouter>);
  await waitFor(() => expect(container.textContent ?? "").not.toMatch(LOADING));
  await flush();
  const text = [wordsOf(document.body), ...(drive?.() ?? [])].join(" ");
  cleanup();
  // A page that threw renders nothing, and nothing has no banned words: refuse an empty read.
  expect(text.length, `the mounted page at ${at} rendered text`).toBeGreaterThan(50);
  return { text, names: [] };
}
const withNames = (r: Rendered, names: readonly string[]): Rendered => ({ ...r, names });

/** THE PRECON PAGE SHOWS ONE BRACKET AT A TIME: click through each and add what only it shows, and
 *  open every folded section. The first state is read whole by `mounted`; later states add just the
 *  package, so the heading above the tabs is not counted once per tab. */
function preconTabs(): string[] {
  const more = () => document.querySelectorAll<HTMLButtonElement>("#upgrades button").forEach((b) => { if (/^Show \d+ more$/.test(b.textContent ?? "")) fireEvent.click(b); });
  more();
  const out = [wordsOf(document.body)];
  for (const b of [...document.querySelectorAll<HTMLButtonElement>('[role="group"] button')].filter((x) => /^Bracket/.test(x.textContent ?? "") && x.getAttribute("aria-pressed") === "false")) {
    fireEvent.click(b);
    more();
    for (const el of document.querySelectorAll('[data-testid="precon-package"], [data-testid="precon-unreachable"]')) out.push(wordsOf(el));
  }
  // The first state was already taken whole by `mounted`; drop the copy taken here so it is read once.
  return out.slice(1);
}

const cardUi = (card: CardPageData, slug = "krenko-mob-boss", load = async () => card as CardPageData | null) =>
  mounted(<CardPage load={load} />, `/cards/${slug}`, "/cards/:slug").then((r) => withNames(r, nameSet(card)));
const commanderUi = (card: CardPageData, load = async () => card as CardPageData | null) =>
  mounted(<CommanderPage load={load} />, "/commanders/krenko-mob-boss", "/commanders/:slug").then((r) => withNames(r, nameSet(card)));
const NO_VOCABULARY = async () => ({ types: [], subtypes: [], keywords: [] });
const SEARCH_INDEX = [
  { slug: "krenko-mob-boss", name: "Krenko, Mob Boss", identity: ["R"], commander: true },
  { slug: "sol-ring", name: "Sol Ring", identity: [], commander: false },
];
const preconUi = (p: PreconPage) => mounted(<PreconPageView />, `/precons/${p.slug}`, "/precons/:slug", preconTabs).then((r) => withNames(r, preconNames(p)));

// ---------------------------------------------------------------------------------------------
// Every surface
// ---------------------------------------------------------------------------------------------

/** Every surface, as a function so a test can inject into the one it names. */
const SURFACES: Record<string, () => Promise<Rendered>> = {
  // Served by the Pages Functions: what a crawler gets.
  "card-page": () => cardSurface("card"),
  "card-page-rich": () => cardSurface("card", RICH()),
  "card-page-job": () => cardSurface("card", record({ partners: [partner(1)], commanderPartners: [partner(1)] })),
  "card-page-unread": () => cardSurface("card", record({ partners: [], commanderPartners: [], clauses: undefined, roles: [], emits: [], demands: [], abilities: [] })),
  "card-page-404": () => cardSurface("card", record(), 404, "no-such-card"),
  "commander-page": () => cardSurface("commander"),
  "commander-page-rich": () => cardSurface("commander", RICH()),
  "commander-page-cannot-lead": () => cardSurface("commander", record({ commander: false, name: "Sol Ring", typeLine: "Artifact", partners: [] }), 200, "krenko-mob-boss"),
  "browse-index": async () => browse(await renderBrowseIndex(new Request(`${ORIGIN}/cards`), BROWSE, "cards")),
  "browse-index-commanders": async () => browse(await renderBrowseIndex(new Request(`${ORIGIN}/commanders`), BROWSE, "commanders")),
  "browse-letter": async () => browse(await renderBrowseLetter(new Request(`${ORIGIN}/browse/cards/k`), BROWSE, "cards", "k")),
  "browse-letter-commanders": async () => browse(await renderBrowseLetter(new Request(`${ORIGIN}/browse/commanders/k`), BROWSE, "commanders", "k")),
  "browse-letter-404": async () => browse(await renderBrowseLetter(new Request(`${ORIGIN}/browse/cards/zz`), BROWSE, "cards", "zz")),
  "precon-page": () => preconSurface(PAGE),
  "precon-page-b": () => preconSurface(PAGE_B),
  "precons-index": async () => ({ text: servedText(await (await renderPreconIndex(new Request(`${ORIGIN}/precons`), PRECONS)).text()), names: preconNames(PAGE) }),
  // Mounted React: what a reader sees after boot.
  "card-page-ui": () => cardUi(RICH()),
  "card-page-ui-job": () => cardUi(record({ partners: [partner(1)], rarity: { [EV]: 2879 }, pool: { [EV]: 1909 } })),
  "card-page-ui-unread": () => cardUi(record({ partners: [], clauses: undefined, roles: [], emits: [], demands: [], abilities: [] })),
  "card-page-ui-404": () => mounted(<CardPage load={async () => null} />, "/cards/no-such-card", "/cards/:slug"),
  "commander-page-ui": () => commanderUi(RICH()),
  "commander-page-ui-cannot-lead": () => commanderUi(record({ commander: false, name: "Sol Ring", typeLine: "Artifact", partners: [] })),
  "commander-page-ui-404": () => mounted(<CommanderPage load={async () => null} />, "/commanders/no-such-card", "/commanders/:slug"),
  "card-search": () => mounted(<CardSearch load={async () => SEARCH_INDEX} vocabulary={NO_VOCABULARY} />).then((r) => withNames(r, SEARCH_INDEX.map((e) => e.name))),
  "commander-search": () => mounted(<CardSearch mode="commanders" load={async () => SEARCH_INDEX} vocabulary={NO_VOCABULARY} />).then((r) => withNames(r, SEARCH_INDEX.map((e) => e.name))),
  "precon-page-ui": () => preconUi(PAGE),
  "precon-page-b-ui": () => preconUi(PAGE_B),
  "precon-page-ui-404": () => mounted(<PreconPageView />, "/precons/nope", "/precons/:slug"),
  "precons-index-ui": () => mounted(<PreconIndex />).then((r) => withNames(r, preconNames(PAGE))),
  "home-side": () => mounted(<HomeSide commanders="" decklist="" onPick={() => {}} />).then((r) => withNames(r, preconNames(PAGE))),
  "landing-ui": async () => { window.history.pushState({}, "", "/"); const r = await mounted(<App />, "/", "*", undefined, true); return withNames(r, preconNames(PAGE)); },
  // Static files, read from disk.
  "landing-shell": async () => ({ text: htmlText(SHELL), names: [] }),
  "how-it-works": async () => ({ text: htmlText(read("how-it-works", "index.html")), names: [] }),
  "404-html": async () => ({ text: htmlText(read("public", "404.html")), names: [] }),
  "llms-txt": async () => ({ text: read("public", "llms.txt"), names: [] }),
  "manifest": async () => ({ text: JSON.parse(read("public", "manifest.webmanifest")) && stringsOf(JSON.parse(read("public", "manifest.webmanifest"))).join(" "), names: [] }),
};
function stringsOf(v: unknown): string[] {
  return typeof v === "string" ? [v] : Array.isArray(v) ? v.flatMap(stringsOf) : v && typeof v === "object" ? Object.values(v).flatMap(stringsOf) : [];
}

type Counts = Record<string, Record<string, number>>;
const ALLOWED = allowlist as Counts;

/** THE COMPARISON, so the two failure directions are themselves tested. Every word on either side is
 *  checked: a rise, a fall, a new word and a stale entry are all problems. */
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
  for (const [name, text] of Object.entries(SURFACES)) {
    const r = await text();
    if (process.env.BANNED_WORDS_PRINT) console.log(name, r.text.length);
    found[name] = countOf(r);
  }
  if (process.env.BANNED_WORDS_PRINT) console.log(JSON.stringify(Object.fromEntries(Object.entries(found).filter(([, c]) => Object.keys(c).length)), null, 1));
  const all = Object.keys(found).flatMap((s) => problems(s, found[s], ALLOWED[s]));
  const unknown = Object.keys(ALLOWED).filter((s) => !(s in SURFACES)).map((s) => `allowlist names a surface that is not rendered: ${s}`);
  expect([...all, ...unknown]).toEqual([]);
}, 120_000);

// ---------------------------------------------------------------------------------------------
// Completeness: nothing hosted escapes the list
// ---------------------------------------------------------------------------------------------

/** `{ surface keys }` for a file or route that is counted, `{ out: reason }` for one that is not. */
type Cover = string[] | { out: string };
const REPORT = { out: "the deck report, kept as it is until the new report replaces it" };
const FUNCTIONS: Record<string, Cover> = {
  "[[path]].ts": { out: "hands the unchanged shell to an app route; no copy of its own (the shell is landing-shell)" },
  "browse/cards/[letter].ts": ["browse-letter", "browse-letter-404"],
  "browse/commanders/[letter].ts": ["browse-letter-commanders"],
  "cards/[slug].ts": ["card-page", "card-page-rich", "card-page-job", "card-page-unread", "card-page-404"],
  "cards/index.ts": ["browse-index"],
  "commanders/[slug].ts": ["commander-page", "commander-page-rich", "commander-page-cannot-lead"],
  "commanders/index.ts": ["browse-index-commanders"],
  "precons/[slug].ts": ["precon-page", "precon-page-b"],
  "precons/index.ts": ["precons-index"],
};
const HTML_FILES: Record<string, Cover> = { "index.html": ["landing-shell"], "how-it-works/index.html": ["how-it-works"] };
const PUBLIC_FILES: Record<string, Cover> = {
  "404.html": ["404-html"], "llms.txt": ["llms-txt"], "manifest.webmanifest": ["manifest"],
  "robots.txt": { out: "crawler directives, no prose" },
  "1c5d74be24ce43a474e3c6a0a0f3d346.txt": { out: "the IndexNow key file: one token, no prose" },
};
const ROUTES: Record<string, Cover> = {
  "/graph": REPORT, "/combos": REPORT,
  "/cards": ["card-search"], "/cards/:slug": ["card-page-ui", "card-page-ui-job", "card-page-ui-unread", "card-page-ui-404"],
  "/commanders": ["commander-search"], "/commanders/:slug": ["commander-page-ui", "commander-page-ui-cannot-lead", "commander-page-ui-404"],
  "/precons": ["precons-index-ui"], "/precons/:slug": ["precon-page-ui", "precon-page-b-ui", "precon-page-ui-404"],
  "/browse/:kind/:letter": ["browse-letter", "browse-letter-commanders"],
  "*": ["landing-ui", "home-side"],
};

const walk = (dir: string): string[] => readdirSync(dir, { recursive: true, encoding: "utf8" })
  .filter((p) => !/(^|\/)(node_modules|dist)(\/|$)/.test(p)).map((p) => p.split("\\").join("/"));

function uncovered(kind: string, found: string[], map: Record<string, Cover>): string[] {
  const out: string[] = [];
  for (const f of found) {
    const c = map[f];
    if (!c) out.push(`${kind} ${f} is neither a surface nor listed out of scope`);
    else if (Array.isArray(c)) for (const s of c) if (!(s in SURFACES)) out.push(`${kind} ${f} maps to ${s}, which is not a surface`);
  }
  for (const f of Object.keys(map)) if (!found.includes(f)) out.push(`${kind} ${f} is mapped but does not exist`);
  return out;
}

test("every Function, static page and route is a surface or named out of scope", () => {
  const functions = walk(join(CLIENT, "..", "functions")).filter((p) => p.endsWith(".ts") && !p.startsWith("_shared/") && p !== "_middleware.ts" && p !== "globals.d.ts");
  const htmls = walk(CLIENT).filter((p) => /(^|\/)index\.html$/.test(p) && !p.startsWith("src/") && !p.startsWith("public/"));
  const pub = readdirSync(join(CLIENT, "public")).filter((p) => /\.(html|txt|webmanifest)$/.test(p));
  const routes = [...read("src", "App.tsx").matchAll(/<Route path="([^"]+)"/g)].map((m) => m[1]!);
  expect([
    ...uncovered("function", functions, FUNCTIONS), ...uncovered("html", htmls, HTML_FILES),
    ...uncovered("public file", pub, PUBLIC_FILES), ...uncovered("route", [...new Set(routes)], ROUTES),
  ]).toEqual([]);
});

test("the completeness check refuses a file nobody mapped, and a mapping to nothing", () => {
  expect(uncovered("function", ["new/[x].ts"], {})).toHaveLength(1);
  expect(uncovered("function", ["a.ts"], { "a.ts": ["no-such-surface"] })).toHaveLength(1);
  expect(uncovered("function", [], { "gone.ts": ["card-page"] })).toHaveLength(1);
});

// ---------------------------------------------------------------------------------------------
// The test's own machinery
// ---------------------------------------------------------------------------------------------

test("a card page with a verdict word injected fails, on the card page and on the commander page", async () => {
  const card = countOf(await cardSurface("card", record({}, ", then the game stalled")));
  expect(card.stalled).toBe(6);
  expect(problems("card-page", card, ALLOWED["card-page"])).toEqual([expect.stringContaining('"stalled" appears 6 times, allowlist says 0')]);
  const cmd = countOf(await cardSurface("commander", record({}, ", then the game stalled")));
  expect(problems("commander-page", cmd, ALLOWED["commander-page"]).join()).toContain('"stalled"');
});

test("a verdict word in the mounted React page is caught too", async () => {
  expect(countOf(await cardUi(RICH(", then the game stalled"))).stalled).toBeGreaterThan(0);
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

test("text in sibling elements is not glued into one word", () => {
  const html = "<html><body><h2>Swaps</h2><p>Take out a card</p><ul><li>Short</li><li>on ramp</li></ul></body></html>";
  expect(countBannedWords(htmlText(html))).toEqual({ swaps: 1, "short on": 1 });
});

test("attributes a reader or a screen reader gets are counted, and so is a meta content", () => {
  const html = '<html><head><meta name="description" content="the weakest deck"></head><body><img alt="orphan art"><button aria-label="flood"></button><a title="stalled"></a><input placeholder="screwed"></body></html>';
  expect(countBannedWords(htmlText(html))).toEqual({ weakest: 1, orphan: 1, flood: 1, stalled: 1, screwed: 1 });
});

test("a declared card name is not a verdict, and a verdict word beside it still is", async () => {
  const dead = (p: ReturnType<typeof partner>) => ({ ...p, name: "Dead Weight", slug: "dead-weight", reason: `Dead Weight deals damage when a goblin enters` });
  const clean = countOf(await cardSurface("card", record({ partners: [dead(partner(1))] })));
  expect(clean.dead).toBeUndefined();
  const prose = countOf(await cardSurface("card", record({ partners: [{ ...dead(partner(1)), reason: "Dead Weight kills a creature that is already dead" }] })));
  expect(prose.dead).toBeGreaterThan(0);
  expect(countBannedWords(withoutNames("Flood Plain and Deadly Rollick, but a flood", ["Flood Plain"]))).toEqual({ flood: 1 });
  // Undeclared, the same name is a hit: the stripping is what makes it not one.
  expect(countBannedWords("Dead Weight")).toEqual({ dead: 1 });
});
