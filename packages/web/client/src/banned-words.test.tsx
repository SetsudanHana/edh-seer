import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { expect, test, vi } from "vitest";
import { countBannedWords } from "@edh-seer/data/banned-words";
import { partnerShardOf } from "@edh-seer/matcher/partner-shard";
import { renderCardPage } from "../../functions/_shared/render.js";
import { renderBrowseIndex, renderBrowseLetter } from "../../functions/_shared/render-browse.js";
import { renderPreconIndex, renderPreconPage } from "../../functions/_shared/render-precon.js";
import { preconDescription, type PreconIndexEntry } from "./lib/precon-html.js";
import type { PreconPage } from "./lib/precon-page.js";
import type { CardPageData } from "./lib/partners.js";
import { ReportNext } from "./next/ReportNext.js";
import { GROUPS_DECK, GROUPS_SOURCE, MAP_DECK } from "./next/three-groups-fixture.js";
import { SD_DECK, SD_SOURCE } from "./next/supply-demand-fixture.js";
import { CB_DECK, CB_SOURCE } from "./next/combos-fixture.js";
import { SIM_DECK, SIM_SOURCE } from "./next/similar-in-deck-fixture.js";
import { BF_HIGH, BF_SOURCE } from "./next/bracket-facts-fixture.js";
import { CS_DECK, CS_SPECS, CS_SOURCE } from "./next/colour-sources-fixture.js";
import { SAMPLE } from "./fixtures.js";
import { SAME_JOB_UNSUPPORTED } from "./next/SameJob.js";
import { SUGGEST_HEADING, SUGGEST_NOTE, SUGGEST_GLOSSARY } from "./lib/precon-suggestions.js";

/** THE VERDICT-WORD BAN (#1858). The hosted pages show distributions and facts; "dead", "starved",
 *  "upgrades" are judgements. Every hosted surface is RENDERED from a small fixture by the code that
 *  serves it -- the Pages Function for what a crawler gets, the React page for what a reader sees
 *  once the app boots and hides `.prerendered` -- its text is counted against the one list in
 *  `@edh-seer/data/banned-words`, and every surface must count ZERO.
 *
 *  THERE IS NO ALLOWLIST (deleted with #1860, when the precon swaps went and the last entry fell to
 *  nothing): a file of exceptions that is empty is a place for the next exception to go, so a new
 *  verdict word fails outright and the only fix is to take the word out.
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
 *  a template shows up; one in a single real card's data does not. */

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

/** THE WORDS THE SAME-JOB ISSUE BANS (#1958), beyond the shared list (owner ruling 2026-12-02): no comparison of one card with another, and no count of how many it beats. */
const SAME_JOB_EXTRA = ["better", "beats", "beat", "best", "upgrade", "improve", "should", "add", "stronger"];
test("the same-job section carries none of the words the ruling bans for it, prints its heading once, and the check does fire on an injected word", async () => {
  for (const s of ["report-next-ui-same-job", "report-next-ui-same-job-pinned", "report-next-ui-same-job-unavailable", "report-next-ui-same-job-unsupported"]) {
    const r = await SURFACES[s]!();
    const text = withoutNames(r.text, r.names);
    expect(hitsOf(text, SAME_JOB_EXTRA), s).toEqual([]);
    expect(r.text.split(SUGGEST_HEADING).length - 1 >= 1, s).toBe(true);
    expect(hitsOf(`${text} Beats 3 of 9.`, SAME_JOB_EXTRA)).toEqual(["beats"]);
  }
});

/** THE WORDS THE SUPPLY AND DEMAND ISSUE BANS (#1939), beyond the shared list: no verdict on a count, no ratio, no target. */
const SUPPLY_EXTRA = ["starved", "overfed", "short", "enough", "available", "ratio", "unmet", "lacks", "missing"];
test("supply and demand carries none of the words the issue bans for it, and the check does fire on one injected word", async () => {
  const r = await SURFACES["report-next-ui-supply-demand"]!();
  const text = withoutNames(r.text, r.names);
  expect(hitsOf(text, SUPPLY_EXTRA)).toEqual([]);
  expect(hitsOf(`${text} Starved of tokens.`, SUPPLY_EXTRA)).toEqual(["starved"]);
});

/** THE WORDS THE COMBOS ISSUE BANS (#1943), beyond the shared list. */
const COMBOS_EXTRA = ["should", "add", "missing out", "better", "strong", "weak", "power", "win more"];
test("the combos section carries none of the words the issue bans for it, and the check does fire on one injected word", async () => {
  const r = await SURFACES["report-next-ui-combos"]!();
  // The same-job section on the same page carries the owner's verbatim glossary ("how strong a card is"): its words are its surface's, counted there.
  const text = withoutNames(r.text, [...r.names, SUGGEST_GLOSSARY]);
  expect(text).toMatch(/Complete in this deck/);
  expect(text).toMatch(/it completes\s+\d+\s+lines?/);
  expect(hitsOf(text, COMBOS_EXTRA)).toEqual([]);
  expect(hitsOf(`${text} You should add it.`, COMBOS_EXTRA)).toEqual(["should", "add"]);
});

/** THE WORDS THE COLOUR SOURCES ISSUE BANS (#1954), beyond the shared list: no verdict on a count, no target. */
const COLOUR_EXTRA = ["short of", "short on", "weakest", "enough", "works well", "needs", "should", "missing", "behind", "on curve"];
test("the colour sources section carries none of the words the issue bans for it, and the check does fire on an injected word", async () => {
  const r = await SURFACES["report-next-ui-colour-sources"]!();
  const text = withoutNames(r.text, r.names);
  expect(text).toMatch(/Gold costs/);
  expect(text.replace(/\s+/g, " ")).toContain("Holding at least 3");
  expect(hitsOf(text, COLOUR_EXTRA)).toEqual([]);
  expect(Object.keys(countBannedWords(text))).toEqual([]);
  // The injected sentence fires both the shared list and the section's own.
  expect(Object.keys(countBannedWords(`${text} Short of blue.`))).toEqual(["short of"]);
  expect(hitsOf(`${text} Short of blue.`, COLOUR_EXTRA)).toEqual(["short of"]);
  expect(hitsOf(`${text} The deck needs more blue, which should be on curve.`, COLOUR_EXTRA)).toEqual(["needs", "should", "on curve"]);
});

// ---------------------------------------------------------------------------------------------
// Card and commander pages
// ---------------------------------------------------------------------------------------------

const EV = "enters|creature|-|-";
const partner = (n: number, extra = "") => ({
  name: `Partner ${n}`, slug: `partner-${n}`, score: 0.1, event: EV, edges: n,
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
  // THE THEMES LINE (#1896): a rare one, a common one, an unranked tag and the disclosure, so every branch of its wording is counted, so every branch of its wording is counted.
  themeCards: 33079, themes: [{ name: "Goblin tokens", n: 86 }, { name: "Blink", n: null }, ...["Attack triggers", "Card draw", "Mill", "Scry", "Surveil", "Lifegain", "Discard"].map((name, i) => ({ name, n: 1000 + i }))],
  rarity: { [EV]: 2879 }, pool: { [EV]: 1909 }, commanderRarity: { [EV]: 2879 }, commanderPool: { [EV]: 800 },
  // BLOCKS 2 AND 3 (#1910): a commander list cut at 20 of 143 and rows with edge counts, so every sentence of both blocks is counted.
  cmd: { n: 143, r: [["Cmdr One", "cmdr-one", 5], ["Cmdr Two", "cmdr-two", 4]] }, more: 7,
  // THE COMMANDER PAGE'S ROLE GROUPS (#1913): a cut group, a group with no edged card, a kind group and the strategy group, so every sentence of the block is counted.
  rg: { g: [
    { id: "consistency", total: 812, n: 0, rows: [] },
    { id: "ramp", total: 204, n: 143, rows: [["Role Card One", "role-card-one", 5], ["Role Card Two", "role-card-two", 1]] },
    { id: "interaction", total: 1500, n: 1, rows: [["Role Card Three", "role-card-three", 3]] },
    { id: "theft", total: null, n: 1, rows: [["Role Card Four", "role-card-four", 2]] },
    { id: "boardWipes", total: 60, n: 0, rows: [] },
  ], s: { n: 12, r: [["Role Card One", "role-card-one", 5, 3]] }, plan: ["Cost reducers", "Goblin ETBs"] },
} as Partial<CardPageData>, extra);
/** BLOCK 1, "OUR READ OF THE CARD" (#1864): a card read with a model and blocked, a card not read yet, and a commander-banned card's page-only record. */
const MODEL_READ = { state: "model-read", clausesRead: 4, clausesTotal: 5, blocker: { kind: "action", phrase: "put a loyalty counter on ~" } } as const;
const UNREAD_READ = { state: "unread", clausesRead: 1, clausesTotal: 3, blocker: { kind: "trigger", phrase: "whenever ~ attacks, N" } } as const;
const BARE = { partners: [], commanderPartners: [], roles: [] } satisfies Partial<CardPageData>;
const withRead = (): CardPageData => ({ ...RICH(), read: MODEL_READ });
const unreadCard = (): CardPageData => record({ ...BARE, clauses: undefined, emits: [], demands: [], abilities: [], read: UNREAD_READ });
const bannedCard = (): CardPageData => record({ ...BARE, name: "Dockside Extortionist", commander: false, banned: true, read: { state: "grammar-read", clausesRead: 1, clausesTotal: 1 } } as Partial<CardPageData>);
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

/** A precon with a theme, a decklist with a land, and the report link. */
const PAGE: PreconPage = {
  slug: "party-time-baldurs-gate", name: "Party Time", setCode: "CLB", setName: "Battle for Baldur's Gate", releaseDate: "2022-06-10",
  commanders: ["Nalia de'Arnise"], identity: ["W", "B"], theme: "Cleric typal", commanderLinks: 19,
  decklist: [{ group: "Creatures", cards: [{ name: "Burakos, Party Leader", count: 1 }] }, { group: "Lands", cards: [{ name: "Plains", count: 10 }] }],
  report: "/#deck=abc",
  // THE SUGGESTION BLOCK (#1921): a job with candidates, a Game Changer, a deck row with no edge, and a job with none.
  suggestions: [
    { job: "ramp", label: "Ramp", total: 9, deck: [{ name: "Burakos, Party Leader", e: 3, p: 2 }, { name: "Plains", e: 0, p: 0 }],
      candidates: [{ name: "Mind Stone", e: 2, p: 2, sharesKey: true, gameChanger: false }, { name: "Gaea's Cradle", e: 1, p: 0, sharesKey: false, gameChanger: true }] },
    { job: "bounce", label: "Interaction: bounce", total: 0, deck: [{ name: "Into the Roil", e: 1, p: 0 }], candidates: [] },
  ],
};
/** THE BRANCHES THE FIRST FIXTURE DOES NOT REACH: no theme, no commander links, a card with no page
 *  of its own, and a count above one. */
const PAGE_B: PreconPage = {
  ...PAGE, slug: "second-deck-baldurs-gate", name: "Second Deck", commanders: ["Firkraag, Cunning Instigator"], identity: ["U", "R"],
  theme: null, commanderLinks: 0,
  decklist: [{ group: "Creatures", cards: [{ name: "Firkraag, Cunning Instigator", count: 1 }, { name: "Stick Together", count: 2 }] }, { group: "Lands", cards: [{ name: "Command Tower", count: 1 }] }],
  unpaged: ["Command Tower"],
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
  ...(p.suggestions ?? []).flatMap((g) => [...g.deck.map((r) => r.name), ...g.candidates.map((r) => r.name)]),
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
const { HeaderSearch } = await import("./components/HeaderSearch.js");
const { default: App } = await import("./App.js");

const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });
const LOADING = /loading the (card|commander|precon)|Loading the precons?|Reading your list/i;
/** Mount, wait for the loader, read every word, unmount. `drive` runs on the settled page and returns
 *  more text to add (the precon tabs). */
async function mounted(node: React.ReactElement, at = "/", route = "*", drive?: () => string[] | Promise<string[]>, ownRouter = false): Promise<Rendered> {
  const { container } = render(ownRouter ? node
    : <MemoryRouter initialEntries={[at]}><Routes><Route path={route} element={node} /></Routes></MemoryRouter>);
  await waitFor(() => expect(container.textContent ?? "").not.toMatch(LOADING));
  await flush();
  const text = [wordsOf(document.body), ...((await drive?.()) ?? [])].join(" ");
  cleanup();
  // A page that threw renders nothing, and nothing has no banned words: refuse an empty read.
  expect(text.length, `the mounted page at ${at} rendered text`).toBeGreaterThan(50);
  return { text, names: [] };
}
const withNames = (r: Rendered, names: readonly string[]): Rendered => ({ ...r, names });

const cardUi = (card: CardPageData, slug = "krenko-mob-boss", load = async () => card as CardPageData | null) =>
  mounted(<CardPage load={load} />, `/cards/${slug}`, "/cards/:slug", () => { lastMapText = ""; lastRestText = ""; splitMap(); return []; }).then((r) => withNames(r, nameSet(card)));
const commanderUi = (card: CardPageData, load = async () => card as CardPageData | null) =>
  mounted(<CommanderPage load={load} />, "/commanders/krenko-mob-boss", "/commanders/:slug", () => { lastMapText = ""; lastRestText = ""; splitMap(); return []; }).then((r) => withNames(r, nameSet(card)));
/** THE MAP ON A CARD OR COMMANDER PAGE (#1935): its summary, key and a selected card with the pair's edges opened, counted with the page. */
let lastMapText = "";
let lastRestText = "";
/** THE MAP'S WORDS APART FROM THE PAGE'S: the map block is taken out of the document before the rest is read, so a number the map prints (its row counts, by mark) is never allowed to excuse one the page prints. */
const splitMap = (): void => {
  const map = document.querySelector("[data-testid=hosted-map]");
  lastMapText = map ? wordsOf(map as Element) : "";
  // A copy, so the page React owns is left whole.
  const rest = document.body.cloneNode(true) as HTMLElement;
  rest.querySelector("[data-testid=hosted-map]")?.remove();
  lastRestText = wordsOf(rest);
};
const mapDrive = (): string[] => {
  const disc = document.querySelector(".constellation-node:not([data-id='krenko-mob-boss'])");
  expect(disc, "the page drew a map with a partner on it").not.toBeNull();
  fireEvent.click(disc!);
  for (const b of screen.getAllByRole("button")) if (/How it works with/.test(b.textContent ?? "")) fireEvent.click(b);
  for (const b of screen.getAllByRole("button")) if (/ edges?$/.test(b.textContent ?? "") && b.closest("[aria-label='Key to the map']")) fireEvent.click(b);
  const all = wordsOf(document.body);
  splitMap();
  return [all];
};
const cardMapUi = (card: CardPageData) =>
  mounted(<CardPage load={async () => card} />, "/cards/krenko-mob-boss", "/cards/:slug", mapDrive).then((r) => withNames(r, nameSet(card)));
const commanderMapUi = (card: CardPageData) =>
  mounted(<CommanderPage load={async () => card} />, "/commanders/krenko-mob-boss", "/commanders/:slug", mapDrive).then((r) => withNames(r, nameSet(card)));
const NO_VOCABULARY = async () => ({ types: [], subtypes: [], keywords: [] });
const SEARCH_INDEX = [
  { slug: "krenko-mob-boss", name: "Krenko, Mob Boss", identity: ["R"], commander: true },
  { slug: "sol-ring", name: "Sol Ring", identity: [], commander: false },
];
const preconUi = (p: PreconPage) => mounted(<PreconPageView />, `/precons/${p.slug}`, "/precons/:slug").then((r) => withNames(r, preconNames(p)));

// ---------------------------------------------------------------------------------------------
// Every surface
// ---------------------------------------------------------------------------------------------

/** Every surface, as a function so a test can inject into the one it names. */
const SURFACES: Record<string, () => Promise<Rendered>> = {
  // Served by the Pages Functions: what a crawler gets.
  "card-page": () => cardSurface("card"),
  "card-page-rich": () => cardSurface("card", RICH()),
  "card-page-job": () => cardSurface("card", record({ partners: [partner(1)], commanderPartners: [partner(1)] })),
  // THEFT (#1884): the sentence a stealing card's page says, in each of its wordings (lasting, until end of turn, an exchange with what comes back, a trade of two).
  "card-page-theft": () => cardSurface("card", record({ partners: [partner(1)], commanderPartners: [partner(1)], theft: { what: "a creature" } })),
  "card-page-theft-temporary": () => cardSurface("card", record({ theft: { what: "a creature an opponent controls", until: "end of turn" } })),
  "card-page-theft-exchange": () => cardSurface("card", record({ theft: { what: "a creature an opponent controls", swap: true, back: "an artifact or creature you control" } })),
  "card-page-theft-trade": () => cardSurface("card", record({ roles: [], theft: { what: "two creatures", swap: true } })),
  // FOG (#1886): the sentence a fog's page says, in each of its wordings (symmetric, one-sided, repeatable with its cost, a one-shot, lasting, a grant, buyback).
  "card-page-fog": () => cardSurface("card", record({ partners: [partner(1)], commanderPartners: [partner(1)], fog: { says: "prevents all combat damage that would be dealt", when: "this turn", sym: true, who: "all", scale: "combat" } })),
  "card-page-fog-one-sided": () => cardSurface("card", record({ fog: { says: "prevents all combat damage that would be dealt to you and creatures you control", when: "this turn", who: "you+", scale: "combat" } })),
  "card-page-fog-repeatable": () => cardSurface("card", record({ fog: { says: "prevents all combat damage that would be dealt to and by target attacking creature", when: "this turn", how: ", each time you activate it by tapping it", who: "creature", scale: "creature", often: "each" } })),
  "card-page-fog-once": () => cardSurface("card", record({ roles: [], fog: { says: "prevents all combat damage that would be dealt", when: "this turn", sym: true, how: ", once, by sacrificing itself", who: "all", scale: "combat", often: "once" } })),
  "card-page-fog-lasting": () => cardSurface("card", record({ fog: { says: "gives you protection from everything", when: "until your next turn", note: ", so all damage to you is prevented", who: "you", scale: "everything" } })),
  "card-page-fog-buyback": () => cardSurface("card", record({ fog: { says: "prevents all combat damage that would be dealt", when: "this turn", sym: true, buyback: "sacrifice a land", who: "all", scale: "combat" } })),
  "card-page-fog-flashback": () => cardSurface("card", record({ fog: { says: "prevents all combat damage that would be dealt", when: "this turn", sym: true, flashback: "2G", who: "all", scale: "combat" } })),
  "card-page-fog-loyalty": () => cardSurface("card", record({ fog: { says: "prevents all damage that would be dealt to and by target permanent an opponent controls", when: "until your next turn", how: ", each time you activate its +1 loyalty ability", who: "permanent", scale: "permanent", often: "each" } })),
  // BOUNCE (#1888): the sentence a bounce's page says, in each of its wordings (one, overloaded, mass, repeatable with its cost, a trigger with a may, a tax, buyback).
  "card-page-bounce": () => cardSurface("card", record({ partners: [partner(1)], commanderPartners: [partner(1)], bounce: { what: "a nonland permanent", dest: "its owner's hand", who: "anyone", scale: "one" } })),
  "card-page-bounce-overload": () => cardSurface("card", record({ bounce: { what: "a nonland permanent you don't control", dest: "its owner's hand", over: "each nonland permanent you don't control", overCost: "6U", who: "theirs", scale: "one" } })),
  "card-page-bounce-mass": () => cardSurface("card", record({ roles: [], bounce: { what: "all creatures", dest: "their owners' hands", who: "anyone", scale: "all" } })),
  "card-page-bounce-repeatable": () => cardSurface("card", record({ bounce: { what: "a legendary creature", dest: "its owner's hand", how: ", each time you activate it by tapping it", who: "anyone", scale: "one", often: "each" } })),
  "card-page-bounce-trigger": () => cardSurface("card", record({ bounce: { what: "a tapped creature", dest: "its owner's hand", may: true, how: ", when it enters", who: "anyone", scale: "one" } })),
  "card-page-bounce-tax": () => cardSurface("card", record({ bounce: { what: "a creature", dest: "its owner's hand", unless: "its controller pays 1", how: ", each time you activate it (cost: 1, tap)", who: "anyone", scale: "one", often: "each" } })),
  "card-page-bounce-buyback": () => cardSurface("card", record({ bounce: { what: "a permanent", dest: "its owner's hand", buyback: "3", who: "anyone", scale: "one" } })),
  // PHASING (#1891): the sentence a phasing's page says, in each of its wordings (printed reminder duration, a printed "until", a kicked cast, a mode, an activated ability with its cost, an Aura's host).
  "card-page-phasing": () => cardSurface("card", record({ partners: [partner(1)], commanderPartners: [partner(1)], phasing: { what: "an artifact, creature, or land", dur: "until its controller's next untap step", who: "anyone", scale: "one" } })),
  "card-page-phasing-until": () => cardSurface("card", record({ phasing: { what: "a creature you don't control", dur: "until its controller's next turn", how: ", each time you activate its −3 loyalty ability", who: "theirs", scale: "one", often: "each" } })),
  "card-page-phasing-kicked": () => cardSurface("card", record({ phasing: { what: "a creature", dur: "until their controller's next turn", kick: "each creature target player controls", kickCost: "2W", who: "anyone", scale: "one" } })),
  "card-page-phasing-mode": () => cardSurface("card", record({ roles: [], phasing: { what: "a permanent", how: ", as one of its modes", who: "anyone", scale: "one" } })),
  "card-page-phasing-host": () => cardSurface("card", record({ phasing: { what: "the enchanted creature", how: ", each time you activate it (cost: UU)", who: "host", scale: "one", often: "each" } })),
  "card-page-phasing-all": () => cardSurface("card", record({ phasing: { what: "all creatures", dur: "until it leaves the battlefield", how: ", when it enters", who: "anyone", scale: "all" } })),
  // BLOCK 2's empty state (#1910): the one line, with the block present.
  "card-page-no-commander": () => cardSurface("card", record({ cmd: { n: 0, r: [] } })),
  "card-page-unread": () => cardSurface("card", record({ partners: [], commanderPartners: [], clauses: undefined, roles: [], emits: [], demands: [], abilities: [] })),
  "card-page-read": () => cardSurface("card", withRead()),
  "card-page-unread-read": () => cardSurface("card", unreadCard()),
  "card-page-banned": () => cardSurface("card", bannedCard()),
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
  "card-page-ui-map": () => cardMapUi(RICH()),
  "card-page-ui-no-commander": () => cardUi(record({ cmd: { n: 0, r: [] }, rarity: { [EV]: 2879 }, pool: { [EV]: 1909 } })),
  "card-page-ui-job": () => cardUi(record({ partners: [partner(1)], rarity: { [EV]: 2879 }, pool: { [EV]: 1909 } })),
  "card-page-ui-unread": () => cardUi(record({ partners: [], clauses: undefined, roles: [], emits: [], demands: [], abilities: [] })),
  "card-page-ui-read": () => cardUi(withRead()),
  "card-page-ui-unread-read": () => cardUi(unreadCard()),
  "card-page-ui-banned": () => cardUi(bannedCard()),
  "card-page-ui-404": () => mounted(<CardPage load={async () => null} />, "/cards/no-such-card", "/cards/:slug"),
  "commander-page-ui": () => commanderUi(RICH()),
  "commander-page-ui-map": () => commanderMapUi({ ...RICH(), planTags: ["token"] } as CardPageData),
  "commander-page-ui-cannot-lead": () => commanderUi(record({ commander: false, name: "Sol Ring", typeLine: "Artifact", partners: [] })),
  "commander-page-ui-404": () => mounted(<CommanderPage load={async () => null} />, "/commanders/no-such-card", "/commanders/:slug"),
  "header-search-banned": async () => {
    const header = document.createElement("header"); header.className = "site-header"; document.body.appendChild(header);
    render(<MemoryRouter><HeaderSearch load={async () => SEARCH_INDEX} loadBanned={async () => [{ name: "Dockside Extortionist", slug: "dockside-extortionist" }]} /></MemoryRouter>);
    const box = screen.getByRole("combobox", { name: "Find a card" });
    fireEvent.focus(box); fireEvent.change(box, { target: { value: "dockside" } });
    const rows = await screen.findAllByRole("option");
    const text = rows.map((r) => r.textContent ?? "").join(" ") + " " + wordsOf(document.body);
    cleanup(); header.remove();
    expect(text).toContain("Banned in Commander");
    return { text, names: ["Dockside Extortionist"] };
  },
  "card-search": () => mounted(<CardSearch load={async () => SEARCH_INDEX} vocabulary={NO_VOCABULARY} />).then((r) => withNames(r, SEARCH_INDEX.map((e) => e.name))),
  "commander-search": () => mounted(<CardSearch mode="commanders" load={async () => SEARCH_INDEX} vocabulary={NO_VOCABULARY} />).then((r) => withNames(r, SEARCH_INDEX.map((e) => e.name))),
  "precon-page-ui": () => preconUi(PAGE),
  "precon-page-b-ui": () => preconUi(PAGE_B),
  "precon-page-ui-404": () => mounted(<PreconPageView />, "/precons/nope", "/precons/:slug"),
  "precons-index-ui": () => mounted(<PreconIndex />).then((r) => withNames(r, preconNames(PAGE))),
  "home-side": () => mounted(<HomeSide commanders="" decklist="" onPick={() => {}} />).then((r) => withNames(r, preconNames(PAGE))),
  // THE NEW REPORT (#1923), in scope: with a deck (its three read-share lists opened, so their names are counted too) and with none.
  "report-next-ui": async () => {
    const source = { readStateOf: (n: string) => (n.startsWith("krenko") ? "model-read" as const : n.startsWith("impact") ? "grammar-read" as const : "unread" as const) };
    return mounted(<ReportNext data={SAMPLE} source={source} input={null} />, "/report/next", "/report/next", () => {
      for (const b of screen.getAllByRole("button", { name: /read|unread/ })) fireEvent.click(b);
      return [wordsOf(document.body)];
    }).then((r) => withNames(r, SAMPLE.report.cards.map((c) => c.name)));
  },
  // THE PLAN SECTION'S OWN TEXT (#1925), which `SAMPLE` (no axis, no edges) never reaches: a report with an axis and edges, unpinned, then pinned
  // with a tag it does not know beside (the pinned, inferred-labelled and not-recognised lines), then an empty `plan=` (the no-plan lines).
  "report-next-ui-plan": () => planUi("/report/next"),
  "report-next-ui-plan-pinned": () => planUi("/report/next?plan=token,nonsense-tag", /Pinned plan[\s\S]*Not recognised in this deck/),
  "report-next-ui-plan-empty-pin": () => planUi("/report/next?plan=", /No plan is pinned/),
  // THE THREE GROUPS (#1927): a deck with an unread card, a tax card, lands and edged cards, unpinned and with an empty pin, every bin, chip and row opened.
  "report-next-ui-groups": () => groupsUi("/report/next"),
  "report-next-ui-groups-empty-pin": () => groupsUi("/report/next?plan="),
  // THE DECK MAP (#1931): the section with its summary, key, two-steps list, a selected card and its pair panel opened, with a plan and with none.
  "report-next-ui-deck-map": () => deckMapUi("/report/next"),
  "report-next-ui-deck-map-empty-pin": () => deckMapUi("/report/next?plan="),
  // SUPPLY AND DEMAND (#1939): a deck the analysis really ran on, every row's producer and consumer list opened, and the Plan table's lists of the edges only a card gives.
  "report-next-ui-supply-demand": () => supplyUi("/report/next"),
  // COMBOS (#1943): complete and one-short lines, the lines left out counted, every list unfolded.
  "report-next-ui-combos": () => combosUi("/report/next"),
  // SIMILAR IN THIS DECK (#1941): a deck the analysis really ran on, every row opened, so every tier heading and chip a hit can carry is counted.
  "report-next-ui-similar-in-deck": () => similarUi("/report/next"),
  // BRACKET FACTS (#1946): a deck with Game Changers and every kind of combo, every list opened, so each limit sentence and combo line is counted.
  "report-next-ui-bracket-facts": () => bracketUi("/report/next"),
  // COLOUR SOURCES BY TURN (#1954): a three-colour deck with a fixer, an unread source and gold costs, every block stepped through turns, every demand list and the gold table opened.
  "report-next-ui-colour-sources": () => colourUi("/report/next"),
  // SAME-JOB CARDS (#1958): the precon block's rows, in the report -- a job with candidates and a Game Changer, a deck row with no edge, a job with none -- unpinned and pinned.
  "report-next-ui-same-job": () => sameJobUi("/report/next"),
  "report-next-ui-same-job-pinned": () => sameJobUi("/report/next?plan=token"),
  "report-next-ui-same-job-unavailable": () => mounted(<ReportNext data={SD_DECK} source={SD_SOURCE} input={null} />, "/report/next", "/report/next", async () => {
    await screen.findByText(/same-job cards are listed/);
    return [wordsOf(document.body)];
  }).then((r) => withNames(r, SD_DECK.report.cards.map((c) => c.name))),
  "report-next-ui-same-job-unsupported": () => mounted(<ReportNext data={SD_DECK} source={{ ...SD_SOURCE, nameIndex: async () => [{ name: "Other Commander", slug: "other-commander", commander: true }], suggestionsFor: async () => [] } as typeof SD_SOURCE} input={null} />, "/report/next", "/report/next", async () => {
    await screen.findByText(SAME_JOB_UNSUPPORTED);
    return [wordsOf(document.body)];
  }).then((r) => withNames(r, SD_DECK.report.cards.map((c) => c.name))),
  "report-next-ui-no-deck": () => mounted(<ReportNext data={null} input={<p>Paste a deck here, then analyse it.</p>} />, "/report/next", "/report/next"),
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

/** A deck with an axis and edges, so the Plan section prints every line it has. */
const PLAN_DECK = {
  ...SAMPLE,
  report: {
    ...SAMPLE.report,
    axis: [{ tag: "token", weight: 1 }, { tag: "enters:creature", weight: 0.5 }, { tag: "dies:creature", weight: 0.1 }],
    edges: [{ a: "Krenko, Mob Boss", b: "Impact Tremors", score: 2, reasons: [{ tag: "token", text: "", producer: "", consumer: "" }, { tag: "enters:creature", text: "", producer: "", consumer: "" }] }],
  },
} as unknown as typeof SAMPLE;
async function planUi(at: string, expectText?: RegExp): Promise<Rendered> {
  const source = { readStateOf: () => "grammar-read" as const };
  const r = await mounted(<ReportNext data={PLAN_DECK} source={source} input={null} />, at, "/report/next", () => {
    for (const b of screen.getAllByRole("button", { name: /read|unread/ })) fireEvent.click(b);
    return [wordsOf(document.body)];
  });
  if (expectText) expect(r.text).toMatch(expectText);
  expect(r.text).toMatch(/The plan/);
  return withNames(r, SAMPLE.report.cards.map((c) => c.name));
}

/** THE SUGGESTION-ROW NAMES THE SAME-JOB SECTION'S FIXTURE DECLARES (#1958), stripped as the precon page's are: a card is not a verdict ("Dead Weight"). */
const SAME_JOB_GROUPS = [
  { job: "ramp" as const, total: 9, deck: [{ name: "Pit Altar", e: 3, p: 2 }, { name: "Bone Maker", e: 0, p: 0 }],
    candidates: [{ name: "Mind Stone", e: 2, p: 2, sharesKey: true, gameChanger: false }, { name: "Gaea's Cradle", e: 1, p: 0, sharesKey: false, gameChanger: true }] },
  { job: "bounce" as const, total: 0, deck: [{ name: "Raid Singer", e: 1, p: 0 }], candidates: [] },
];
const SAME_JOB_NAMES = SAME_JOB_GROUPS.flatMap((g) => [...g.deck.map((r) => r.name), ...g.candidates.map((r) => r.name)]);
async function sameJobUi(at: string): Promise<Rendered> {
  const source = {
    ...SD_SOURCE,
    nameIndex: async () => [{ name: SD_DECK.report.commanders[0]!, slug: "skull-marshal" }, ...SAME_JOB_NAMES.map((n) => ({ name: n, slug: n.toLowerCase().replace(/[^a-z]+/g, "-") }))],
    suggestionsFor: async () => SAME_JOB_GROUPS,
  };
  const r = await mounted(<ReportNext data={SD_DECK} source={source} input={null} />, at, "/report/next", async () => {
    await screen.findByTestId("same-job-groups");
    return [wordsOf(screen.getByRole("region", { name: SAME_JOB_HEADING }))];
  });
  expect(r.text).toContain(SUGGEST_GLOSSARY);
  expect(r.text).toContain(SUGGEST_NOTE);
  expect(r.text).toContain("Game Changer");
  expect(r.text).toContain("Not in this deck, with an edge");
  return withNames(r, [...SD_DECK.report.cards.map((c) => c.name), ...SAME_JOB_NAMES]);
}
const SAME_JOB_HEADING = /Cards with an edge to your commander/;

async function supplyUi(at: string): Promise<Rendered> {
  const r = await mounted(<ReportNext data={SD_DECK} source={SD_SOURCE} input={null} />, at, "/report/next", () => {
    const region = screen.getByRole("region", { name: "Supply and demand" });
    // One list at a time is open, so each button is clicked and read in turn.
    const words: string[] = [];
    for (const b of region.querySelectorAll("button")) if (/Show all/.test(b.textContent ?? "")) fireEvent.click(b);
    for (const b of region.querySelectorAll("button")) {
      if (/producer|consumer/.test(b.textContent ?? "")) { fireEvent.click(b); words.push(wordsOf(region)); }
    }
    for (const b of screen.getByRole("region", { name: "The plan" }).querySelectorAll("table button")) { fireEvent.click(b); words.push(wordsOf(screen.getByRole("region", { name: "The plan" }))); }
    return words;
  });
  expect(r.text).toMatch(/Supply and demand/);
  const flat = r.text.replace(/\s+/g, " ");
  expect(flat).toContain("a creature dying : 2 producers · 3 consumers");
  expect(r.text).toMatch(/Bone Maker\s+\(/);
  return withNames(r, SD_DECK.report.cards.map((c) => c.name));
}
async function combosUi(at: string): Promise<Rendered> {
  const r = await mounted(<ReportNext data={CB_DECK} source={CB_SOURCE} input={null} />, at, "/report/next", async () => {
    const region = await screen.findByRole("region", { name: "Combos" });
    await waitFor(() => expect(region.textContent).toMatch(/Complete in this deck/));
    fireEvent.click(within(region).getByRole("button", { name: "Show lines one card away" }));
    await waitFor(() => expect(region.textContent).toMatch(/One card away/));
    for (const b of region.querySelectorAll("button")) if (/Show all/.test(b.textContent ?? "")) fireEvent.click(b);
    return [wordsOf(region)];
  });
  expect(r.text).toMatch(/Complete in this deck/);
  return withNames(r, [...CB_DECK.report.cards.map((c) => c.name), "Sol Ring", "Pit Altar"]);
}
async function similarUi(at: string): Promise<Rendered> {
  const r = await mounted(<ReportNext data={SIM_DECK} source={SIM_SOURCE} input={null} />, at, "/report/next", () => {
    const region = screen.getByRole("region", { name: "Similar in this deck" });
    for (const b of region.querySelectorAll("button")) if (/Show all/.test(b.textContent ?? "")) fireEvent.click(b);
    // Each row opened in turn, and read with its list open.
    const words: string[] = [];
    for (const b of region.querySelectorAll("button[aria-controls^='similar-']:not([aria-controls^='similar-read'])")) { fireEvent.click(b); words.push(wordsOf(region)); }
    return words;
  });
  expect(r.text).toMatch(/Similar in this deck/);
  expect(r.text).toMatch(/Same result, different trigger|Close variants|Same result by damage or life loss/);
  return withNames(r, SIM_DECK.report.cards.map((c) => c.name));
}
async function bracketUi(at: string): Promise<Rendered> {
  const r = await mounted(<ReportNext data={BF_HIGH} source={BF_SOURCE} input={null} />, at, "/report/next", () => {
    const region = screen.getByRole("region", { name: "Bracket facts" });
    for (const b of region.querySelectorAll("button[aria-controls^='bracket-']:not([aria-controls^='bracket-read'])")) fireEvent.click(b);
    for (const b of region.querySelectorAll("button")) if (/Show all/.test(b.textContent ?? "")) fireEvent.click(b);
    return [wordsOf(region)];
  });
  expect(r.text).toMatch(/Bracket facts/);
  expect(r.text).toMatch(/Bracket 3 allows for up to three Game Changers/);
  return withNames(r, BF_HIGH.report.cards.map((c) => c.name));
}
async function colourUi(at: string): Promise<Rendered> {
  const r = await mounted(<ReportNext data={CS_DECK} source={CS_SOURCE} input={null} />, at, "/report/next", async () => {
    const region = screen.getByRole("region", { name: "Colour sources by turn" });
    await waitFor(() => expect(region.querySelector("[data-colour]")).toBeTruthy());
    // Every block stepped to a turn (each turn's table is words), every demand mark and read-share list opened, then the gold table.
    const words: string[] = [];
    for (const b of region.querySelectorAll("[data-colour]")) {
      for (const t of [1, 3, 8, 15]) { fireEvent.click(b.querySelector(`rect[data-turn='${t}']`)!); words.push(wordsOf(b as Element)); }
    }
    for (const b of region.querySelectorAll("button[aria-controls^='colour-']:not([aria-controls='colour-gold'])")) fireEvent.click(b);
    fireEvent.click(screen.getByRole("button", { name: /^Show the gold costs/ }));
    await screen.findByText(/Not computed/);
    words.push(wordsOf(region));
    return words;
  });
  expect(r.text).toMatch(/Colour sources by turn/);
  expect(r.text).toMatch(/Sources not read:\s+Odd Land/);
  expect(r.text).toMatch(/four-colour cost/);
  return withNames(r, CS_SPECS.map((c) => c.name));
}
async function groupsUi(at: string): Promise<Rendered> {
  const r = await mounted(<ReportNext data={GROUPS_DECK} source={GROUPS_SOURCE} input={null} />, at, "/report/next", () => {
    const region = screen.getByRole("region", { name: "The three groups" });
    for (const b of region.querySelectorAll("button")) fireEvent.click(b);
    return [wordsOf(region)];
  });
  expect(r.text).toMatch(/Role by design/);
  expect(r.text).toMatch(/Ghostly Prison/);
  return withNames(r, GROUPS_DECK.report.cards.map((c) => c.name));
}
async function deckMapUi(at: string): Promise<Rendered> {
  const r = await mounted(<ReportNext data={MAP_DECK} source={GROUPS_SOURCE} input={null} />, at, "/report/next", () => {
    const region = screen.getByRole("region", { name: "Deck map" });
    for (const b of region.querySelectorAll("button")) if (!b.closest("svg")) fireEvent.click(b);
    const disc = region.querySelector(".constellation-node:not([data-id='Altar']):not([data-id='Ayara'])") ?? region.querySelector(".constellation-node[data-id='Bloodghast']");
    if (disc) fireEvent.click(disc);
    for (const b of region.querySelectorAll("button")) if (/How it works with/.test(b.textContent ?? "")) fireEvent.click(b);
    return [wordsOf(region)];
  });
  expect(r.text).toMatch(/Deck map/);
  expect(r.text).toMatch(/named of/);
  return withNames(r, MAP_DECK.report.cards.map((c) => c.name));
}
/** THE WORDS THE DECK MAP ADDS TO THE SHARED LIST (#1931): no verdict about a card or a pair. */
export const MAP_EXTRA = ["short of", "short on", "weakest", "orphan", "enough", "works well", "dead", "starved", "stranded"];
export const hitsOf = (text: string, words: readonly string[]): string[] =>
  words.filter((w) => new RegExp(`(?<![\\p{L}\\p{N}])${w.replace(/ /g, "\\s+")}(?![\\p{L}\\p{N}])`, "u").test(text.toLowerCase()));

/** THE WORDS THE SHARED LIST DOES NOT HAVE, for the strip's surfaces only (the list is one list for every hosted page, and the deck report still uses
 *  several of these). The issue bans them for this strip: no verdict, no comparison, no "connected". */
const STRIP_EXTRA = ["short of", "short on", "short", "weakest", "weak", "better", "orphan", "enough", "should", "works well", "score", "connected", "dead", "cut"];

type Counts = Record<string, Record<string, number>>;

/** THE COMPARISON: a surface with any banned word fails, naming the word and how often. */
function problems(surface: string, actual: Record<string, number>): string[] {
  return Object.entries(actual).filter(([, n]) => n > 0).map(([w, n]) => `${surface}: "${w}" appears ${n} times. Remove the word.`);
}

test("every hosted surface carries no banned word", async () => {
  const found: Counts = {};
  for (const [name, text] of Object.entries(SURFACES)) {
    const r = await text();
    if (process.env.BANNED_WORDS_PRINT) console.log(name, r.text.length);
    found[name] = countOf(r);
  }
  if (process.env.BANNED_WORDS_PRINT) console.log(JSON.stringify(Object.fromEntries(Object.entries(found).filter(([, c]) => Object.keys(c).length)), null, 1));
  expect(Object.keys(found).flatMap((s) => problems(s, found[s]!))).toEqual([]);
}, 120_000);

test("the three-groups strip carries none of the words the issue bans for it, beyond the shared list", async () => {
  for (const surface of ["report-next-ui-groups", "report-next-ui-groups-empty-pin"]) {
    const r = await SURFACES[surface]!();
    const text = withoutNames(r.text, r.names).toLowerCase();
    const hits = STRIP_EXTRA.filter((w) => new RegExp(`(?<![\\p{L}\\p{N}])${w.replace(/ /g, "\\s+")}(?![\\p{L}\\p{N}])`, "u").test(text));
    expect(hits, surface).toEqual([]);
  }
});

test("the card and commander pages' maps carry none of the words the issue bans for them, and show the map", async () => {
  for (const surface of ["card-page-ui-map", "commander-page-ui-map"]) {
    const r = await SURFACES[surface]!();
    // The words of the map's own block: the page around it has its own headings ("Works well with") the issue does not ban there.
    const text = withoutNames(lastMapText, r.names);
    expect(text, surface).toMatch(/named of/);
    expect(hitsOf(text, MAP_EXTRA), surface).toEqual([]);
    expect(hitsOf(`${text} The weakest card.`, MAP_EXTRA), `${surface} with an injected word`).toEqual(["weakest"]);
  }
});

test("the deck map carries none of the words the issue bans for it, and the check does fire on one injected word", async () => {
  for (const surface of ["report-next-ui-deck-map", "report-next-ui-deck-map-empty-pin"]) {
    const r = await SURFACES[surface]!();
    const text = withoutNames(r.text, r.names);
    expect(hitsOf(text, MAP_EXTRA), surface).toEqual([]);
    expect(hitsOf(`${text} The weakest card.`, MAP_EXTRA), `${surface} with an injected word`).toEqual(["weakest"]);
    expect(Object.keys(countBannedWords(`${text} A dead card.`)), `${surface} with an injected word`).toEqual(["dead"]);
  }
});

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
  "cards/[slug].ts": ["card-page", "card-page-rich", "card-page-no-commander", "card-page-job", "card-page-unread", "card-page-read", "card-page-unread-read", "card-page-banned", "card-page-404"],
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
  "/cards": ["card-search"], "/cards/:slug": ["card-page-ui", "card-page-ui-map", "card-page-ui-no-commander", "card-page-ui-job", "card-page-ui-unread", "card-page-ui-read", "card-page-ui-unread-read", "card-page-ui-banned", "card-page-ui-404"],
  "/commanders": ["commander-search"], "/commanders/:slug": ["commander-page-ui", "commander-page-ui-map", "commander-page-ui-cannot-lead", "commander-page-ui-404"],
  "/precons": ["precons-index-ui"], "/precons/:slug": ["precon-page-ui", "precon-page-b-ui", "precon-page-ui-404"],
  "/browse/:kind/:letter": ["browse-letter", "browse-letter-commanders"],
  "/report/next": ["report-next-ui", "report-next-ui-groups", "report-next-ui-groups-empty-pin", "report-next-ui-deck-map", "report-next-ui-deck-map-empty-pin", "report-next-ui-supply-demand", "report-next-ui-combos", "report-next-ui-bracket-facts", "report-next-ui-colour-sources", "report-next-ui-plan", "report-next-ui-plan-pinned", "report-next-ui-plan-empty-pin", "report-next-ui-same-job", "report-next-ui-same-job-pinned", "report-next-ui-same-job-unavailable", "report-next-ui-same-job-unsupported", "report-next-ui-no-deck", "report-next-ui-similar-in-deck"],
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
  expect(problems("card-page", card)).toEqual([expect.stringContaining('"stalled" appears 6 times')]);
  const cmd = countOf(await cardSurface("commander", record({}, ", then the game stalled")));
  expect(problems("commander-page", cmd).join()).toContain('"stalled"');
});

test("block 1 is in the surfaces it names, so a verdict word in its copy would be counted", async () => {
  for (const s of ["card-page-read", "card-page-unread-read", "card-page-banned", "card-page-ui-read", "card-page-ui-unread-read", "card-page-ui-banned"]) {
    const t = (await SURFACES[s]!()).text;
    expect(t, s).toContain("Our read of the card");
  }
  expect((await SURFACES["card-page-banned"]!()).text).toContain("Banned in Commander");
});

test("a verdict word in the mounted React page is caught too", async () => {
  expect(countOf(await cardUi(RICH(", then the game stalled"))).stalled).toBeGreaterThan(0);
});

test("a word that appears fails, and a clean surface does not", () => {
  expect(problems("s", { swaps: 2 })).toEqual([expect.stringContaining('"swaps" appears 2 times')]);
  expect(problems("s", {})).toEqual([]);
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

test("the precon surfaces carry the suggestion block, so its words are counted (#1921)", async () => {
  for (const s of ["precon-page", "precon-page-ui"]) {
    const { text } = await SURFACES[s]!();
    expect(text, s).toContain("Cards with an edge to your commander");
    expect(text, s).toContain("Not in this deck");
    expect(text, s).toContain("Game Changer");
  }
  // The six words added with the block are on the list: a template that said them would fail.
  expect(countBannedWords("Cut it, replace it instead of that, weaker, worse, drop")).toEqual({ cut: 1, replace: 1, "instead of": 1, weaker: 1, worse: 1, drop: 1 });
});

test("a precon description promises a commander map only when the commander has links", () => {
  expect(preconDescription(PAGE)).toContain("a map of the cards that work with its commander");
  expect(preconDescription(PAGE_B)).not.toMatch(/map/);
});

// ---------------------------------------------------------------------------------------------
// The wording rule for "edges" (#1910)
// ---------------------------------------------------------------------------------------------

/** "edges" MAY FOLLOW A NUMBER ONLY WHEN THE NUMBER COMES FROM A MATRIX CELL, A `pi` TAG LIST OR THE DECK GRAPH. A candidate count -- `pool`, `rarity`, `freq`, the name index's `partners` --
 *  is worded "N candidates" or "N cards can cause this", never "N edges". The check reads tokens, not a pattern: "1,974 edges" is a number token, then optionally "verified" or
 *  "on-plan", then "edge" or "edges". */
const NUMBER = /^\d{1,3}(?:,\d{3})*$/;
export function edgeClaims(text: string): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const out: string[] = [];
  words.forEach((w, i) => {
    if (!NUMBER.test(w)) return;
    let j = i + 1;
    while (words[j] === "verified" || words[j] === "on-plan") j++;
    if (/^edges?\b/.test(words[j] ?? "")) out.push(w);
  });
  return out;
}
/** The numbers a page's own data holds as edges: a matrix cell's count and a `pi` tag list's. Anything else before "edges" is a candidate count. */
const edgeNumbers = (c: CardPageData): Set<string> => new Set([
  ...(c.cmd?.r ?? []).map((r) => String(r[2])), ...(c.rg?.g ?? []).flatMap((g) => g.rows.map((r) => String(r[2]))), ...(c.rg?.s.r ?? []).map((r) => String(r[2])), ...c.partners.flatMap((p) => (p.edges === undefined ? [] : [String(p.edges)])),
]);
const CANDIDATE_COUNTS = (c: CardPageData): string[] => [
  ...Object.values(c.pool ?? {}), ...Object.values(c.rarity ?? {}), ...Object.values(c.commanderPool ?? {}), ...Object.values(c.commanderRarity ?? {}),
].map((n) => n.toLocaleString("en-US"));
/** What a surface breaks: an "N edges" whose N is not one of the card's own edge counts, or is a candidate count. */
/** THE MAP'S "N edges" (#1935) counts the pairs' verified edges it draws (a row's own `edges`, else one), in all and by read mark: the numbers 0 to that sum. Allowed in the map's own text only. */
const mapRowCounts = (c: CardPageData): string[] => {
  const top = Math.max(c.partners.reduce((n, p) => n + (p.edges ?? 1), 0), (c.commanderPartners ?? []).length);
  return Array.from({ length: top + 1 }, (_, i) => String(i));
};
const MAP_ROW_COUNTS = mapRowCounts(RICH());
export function edgeProblems(text: string, card: CardPageData, alsoAllowed: readonly string[] = []): string[] {
  const own = new Set([...edgeNumbers(card), ...alsoAllowed]);
  const candidates = new Set(CANDIDATE_COUNTS(card));
  return edgeClaims(text).filter((n) => !own.has(n) || candidates.has(n)).map((n) => `"${n} edges": not a matrix cell, a pi tag list or the deck graph`);
}

test("every card surface prints 'edges' only after a number the page's own cells or tag lists hold", async () => {
  for (const s of ["card-page-rich", "card-page-ui", "commander-page-rich", "commander-page-ui"]) {
    const r = await SURFACES[s]!();
    expect(edgeClaims(r.text).length, `${s} prints counts`).toBeGreaterThan(0);
    if (s.startsWith("commander")) expect(r.text, `${s} prints the role groups (#1913)`).toContain("Role Card One");
    // The page is read with the map taken out, against the page's own numbers alone; the map's own text may also say a row count, by read mark (0 to the rows it draws).
    const rest = s.endsWith("-ui") ? lastRestText : r.text;
    expect(edgeProblems(rest, RICH()), s).toEqual([]);
    if (s.endsWith("-ui")) expect(edgeProblems(lastMapText, RICH(), MAP_ROW_COUNTS), `${s} map`).toEqual([]);
  }
});

test("the map's allowance is for the map alone: the same number in the page's own text is still wrong, and so is a wrong CommandersBlock count", () => {
  const card = RICH();
  expect(edgeProblems("0 edges", card)).toEqual([expect.stringContaining('"0 edges"')]);
  expect(edgeProblems("0 edges", card, MAP_ROW_COUNTS)).toEqual([]);
  // block 2 prints "N edges" for each commander from the card's own `cmd`; a count that is not in it fails, map allowance or not
  const wrongBlock = `${(card.cmd?.r ?? []).map((r) => `${r[2]} edges`).join(" ")} 999 edges`;
  expect(edgeProblems(wrongBlock, card)).toEqual([expect.stringContaining('"999 edges"')]);
});

test("a page that prints `pool` as '1,974 edges' fails", () => {
  const bad = RICH();
  const text = `Cmdr One 5 edges. 1,974 edges can cause this. ${bad.partners[0]!.name} 1 verified edge`;
  bad.pool = { [EV]: 1974 };
  expect(edgeProblems(text, bad)).toEqual([expect.stringContaining('"1,974 edges"')]);
  // The same number worded as a candidate count is fine.
  expect(edgeProblems("1,974 candidates, and 1,974 cards can cause this", bad)).toEqual([]);
  // A coincidence is still caught: a candidate count that equals an edge count is not an edge count.
  bad.pool = { [EV]: 5 };
  expect(edgeProblems("5 edges", bad)).toEqual([expect.stringContaining('"5 edges"')]);
});

test("'verified' and 'on-plan' between the number and the word do not hide it", () => {
  expect(edgeClaims("12 verified edges, 3 on-plan edge and 4 edges. 5 more verified cards")).toEqual(["12", "3", "4"]);
});
