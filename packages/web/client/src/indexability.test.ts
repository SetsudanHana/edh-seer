import { expect, test } from "vitest";
import { partnerShardOf } from "@edh-seer/matcher/partner-shard";
import { browseSlices, settleThin, type CardPageRecord, type NameIndexEntry } from "@edh-seer/matcher/partners-core";
import { renderCardPage } from "../../functions/_shared/render.js";
import { browseLetters, sitemapEntries, sitemapUrlLists } from "../../scripts/sitemap-urls.mjs";

/** THE SITEMAP MAY NOT NAME A PAGE THE EDGE SERVES `noindex` (#1870). Both halves are the real ones: `settleThin` writes the name index's flags
 *  (the build's call), `sitemapUrlLists` is what `assemble-deploy.mjs` writes, and `renderCardPage` is the Cloudflare Function, fed the same
 *  records through a fake asset store. Nothing here restates the rule. */
const ORIGIN = "https://example.test";
const VERSION = "v-test";
const partner = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `P${i}`, slug: `p${i}`, event: "e", reason: "r", score: 1 }));
const READ = { state: "grammar-read" as const, clausesRead: 1, clausesTotal: 1 };
const UNREAD = { state: "unread" as const, clausesRead: 0, clausesTotal: 1 };

function rec(name: string, o: Partial<CardPageRecord> & { commanderPartners?: unknown[] } = {}): CardPageRecord & { commanderPartners?: unknown[] } {
  return {
    name, typeLine: "Creature — Elf", manaCost: null, artCrop: null, backArtCrop: null, commander: false,
    emits: [], demands: [], partners: [], abilities: [], rarity: {}, pool: {}, read: READ,
    ...o,
  } as never;
}

/** slug -> [record, commander?] */
const FIXTURE: Record<string, [ReturnType<typeof rec>, boolean]> = {
  "unread-ten": [rec("Unread Ten", { partners: partner(10) as never, read: UNREAD }), false],
  "unread-cmdr": [rec("Unread Cmdr", { partners: partner(10) as never, commanderPartners: partner(10), commander: true, read: UNREAD }), true],
  "read-sim": [rec("Read Sim", { sim: [[0, 0]] }), false],
  "read-bare": [rec("Read Bare"), false],
  "staple": [rec("Staple", { partners: partner(3) as never }), false],
  "ramp": [rec("Ramp", { roles: ["ramp"] as never }), false],
  // Never in a deck (owner ruling): a sticker sheet, an Attraction and a token, each otherwise indexable (3 partners, read).
  "sticker": [rec("Some Stickers", { typeLine: "Stickers", partners: partner(3) as never }), false],
  "attraction": [rec("Some Ride", { typeLine: "Artifact — Attraction", partners: partner(3) as never }), false],
  "token": [rec("Some Token", { typeLine: "Token Creature — Goblin", partners: partner(3) as never }), false],
  "cmdr-ok": [rec("Cmdr Ok", { partners: partner(3) as never, commanderPartners: partner(3), commander: true }), true],
  "cmdr-thin": [rec("Cmdr Thin", { partners: partner(5) as never, commanderPartners: partner(1), commander: true }), true],
};

const shards = new Map<string, Record<string, ReturnType<typeof rec>>>();
for (const [slug, [r]] of Object.entries(FIXTURE)) {
  const sh = partnerShardOf(slug);
  shards.set(sh, { ...(shards.get(sh) ?? {}), [slug]: r });
}
const index: (NameIndexEntry & { partners: number })[] = Object.entries(FIXTURE).map(([slug, [r, commander]]) => ({
  slug, name: r.name, identity: [], commander, partners: r.partners.length,
})) as never;
// The build writes the flags once the records are complete; this is that call.
settleThin(index, (slug) => shards.get(partnerShardOf(slug)) as never);

const assets = {
  fetch: async (input: Request | string): Promise<Response> => {
    const url = new URL(typeof input === "string" ? input : input.url);
    if (url.pathname === "/index.html") return new Response("<html><head><title>t</title></head><body><div id=\"root\"></div></body></html>");
    if (url.pathname === "/static/manifest.json") return Response.json({ version: VERSION });
    const m = /^\/static\/v-test\/partners\/([0-9a-f]+)\.json$/.exec(url.pathname);
    if (m) return Response.json(shards.get(m[1]!) ?? {});
    return new Response("", { status: 404 });
  },
};
const edgeNoindex = async (kind: "card" | "commander", slug: string): Promise<boolean> => {
  const res = await renderCardPage(new Request(`${ORIGIN}/${kind === "card" ? "cards" : "commanders"}/${slug}`), assets, slug, kind);
  expect(res.status).toBe(200);
  return (res.headers.get("x-robots-tag") ?? "").includes("noindex");
};

const lists = () => {
  const { indexableCards, indexableCommanders } = sitemapEntries(index);
  const letters = browseLetters([["a", index.map((e) => ({ slug: e.slug, name: e.name, commander: e.commander }))]]);
  return sitemapUrlLists({ origin: ORIGIN, indexableCards, indexableCommanders, ...letters, precons: [] });
};

test("no URL in the sitemap is served noindex by the edge, for card and commander pages", async () => {
  const { cardUrls, commanderUrls } = lists();
  expect(cardUrls.length).toBeGreaterThan(0);
  expect(commanderUrls.length).toBeGreaterThan(0);
  for (const u of cardUrls) expect(await edgeNoindex("card", u.slice(u.lastIndexOf("/") + 1)), u).toBe(false);
  for (const u of commanderUrls) expect(await edgeNoindex("commander", u.slice(u.lastIndexOf("/") + 1)), u).toBe(false);
});

test("and the other way: every page the edge would index is in the sitemap", async () => {
  const { cardUrls, commanderUrls } = lists();
  for (const [slug, [r, commander]] of Object.entries(FIXTURE)) {
    expect(cardUrls.includes(`${ORIGIN}/cards/${slug}`), `card ${r.name}`).toBe(!(await edgeNoindex("card", slug)));
    if (commander) expect(commanderUrls.includes(`${ORIGIN}/commanders/${slug}`), `commander ${r.name}`).toBe(!(await edgeNoindex("commander", slug)));
  }
});

test("an unread card with 10 partners is noindex and not in the sitemap, as a card and as a commander", async () => {
  const { cardUrls, commanderUrls } = lists();
  expect(await edgeNoindex("card", "unread-ten")).toBe(true);
  expect(cardUrls).not.toContain(`${ORIGIN}/cards/unread-ten`);
  expect(await edgeNoindex("commander", "unread-cmdr")).toBe(true);
  expect(commanderUrls).not.toContain(`${ORIGIN}/commanders/unread-cmdr`);
});

test("a read card with 0 partners, no job and 1 similar row is indexable; with none it is not", async () => {
  const { cardUrls } = lists();
  expect(await edgeNoindex("card", "read-sim")).toBe(false);
  expect(cardUrls).toContain(`${ORIGIN}/cards/read-sim`);
  expect(await edgeNoindex("card", "read-bare")).toBe(true);
  expect(cardUrls).not.toContain(`${ORIGIN}/cards/read-bare`);
});

test("a sticker, an Attraction and a token are in neither the sitemap, the browse letters nor the edge's index", async () => {
  const { cardUrls, commanderUrls } = lists();
  const browse = [...browseSlices(index, (slug) => shards.get(partnerShardOf(slug)) as never).values()].flat().map((r) => r.slug);
  for (const slug of ["sticker", "attraction", "token"]) {
    expect(cardUrls, slug).not.toContain(`${ORIGIN}/cards/${slug}`);
    expect(commanderUrls, slug).not.toContain(`${ORIGIN}/commanders/${slug}`);
    expect(browse, slug).not.toContain(slug);
    expect(await edgeNoindex("card", slug), slug).toBe(true);
  }
  // The ordinary cards are still listed, so the filter is not just emptying everything.
  expect(browse).toContain("staple");
  expect(cardUrls).toContain(`${ORIGIN}/cards/staple`);
});

test("the matrix fields of a shard record (#1903) are cut before the edge prints the page or serialises the record into it", async () => {
  const sentinel = [[[987654], [987655], 987656]];
  const withMatrix = rec("Matrix Cmdr", { partners: partner(3) as never, commanderPartners: partner(3), commander: true, mx: sentinel as never, mxc: sentinel as never });
  const res = await renderCardPage(new Request(`${ORIGIN}/commanders/mx-cmdr`), {
    fetch: async (input: Request | string): Promise<Response> => {
      const url = new URL(typeof input === "string" ? input : input.url);
      if (url.pathname === "/index.html") return new Response("<html><head><title>t</title></head><body><div id=\"root\"></div></body></html>");
      if (url.pathname === "/static/manifest.json") return Response.json({ version: VERSION });
      if (url.pathname === `/static/${VERSION}/partners/${partnerShardOf("mx-cmdr")}.json`) return Response.json({ "mx-cmdr": withMatrix });
      return new Response("", { status: 404 });
    },
  }, "mx-cmdr", "commander");
  const html = await res.text();
  expect(res.status).toBe(200);
  expect(html).toContain("Matrix Cmdr");
  expect(html).not.toContain("987654");
  expect(html).not.toContain("\"mx\"");
  expect(html).not.toContain("\"mxc\"");
});

test("the edge prints the bare commander's own similar list and cuts the keyed lists (#1917): they are read from the shard by the app, for a pair", async () => {
  const withKeyed = rec("Keyed Cmdr", { partners: partner(3) as never, commanderPartners: partner(3), commander: true, commanderSim: [[111111, 0]], commanderSimBy: { WU: [[222222, 0]] } } as never);
  const res = await renderCardPage(new Request(`${ORIGIN}/commanders/keyed-cmdr`), {
    fetch: async (input: Request | string): Promise<Response> => {
      const url = new URL(typeof input === "string" ? input : input.url);
      if (url.pathname === "/index.html") return new Response("<html><head><title>t</title></head><body><div id=\"root\"></div></body></html>");
      if (url.pathname === "/static/manifest.json") return Response.json({ version: VERSION });
      if (url.pathname === `/static/${VERSION}/partners/${partnerShardOf("keyed-cmdr")}.json`) return Response.json({ "keyed-cmdr": withKeyed });
      return new Response("", { status: 404 });
    },
  }, "keyed-cmdr", "commander");
  const html = await res.text();
  expect(html).toContain("111111");
  expect(html).not.toContain("222222");
  expect(html).not.toContain("commanderSimBy");
});

/** BLOCK 2 (#1910) IS DERIVED AT THE EDGE FROM THE SHARD'S OWN `mxc`, BEFORE THE STRIP, AND BLOCK 3's `edges` / `more` RIDE THE RECORD. The shard holds no block-2 bytes; the table
 *  (`commanders.json`) is fetched beside it. A card page only; no table means no block. */
const TABLE = { tagCells: [10, 3], commanders: [[1, "Cmdr One", "cmdr-one", "R"], [2, "Cmdr Two", "cmdr-two", "RG"], [3, "Cmdr Blue", "cmdr-blue", "U"]] };
async function blocksPage(version: string, over: Record<string, unknown>, table: unknown = TABLE, kind: "card" | "commander" = "card") {
  const card = rec("Blocks Card", {
    partners: partner(3).map((p, i) => ({ ...p, edges: 3 - i })) as never, commander: false, identity: ["R"], more: 12, ...over,
  } as never);
  const res = await renderCardPage(new Request(`${ORIGIN}/${kind === "card" ? "cards" : "commanders"}/blocks-card`), {
    fetch: async (input: Request | string): Promise<Response> => {
      const url = new URL(typeof input === "string" ? input : input.url);
      if (url.pathname === "/index.html") return new Response("<html><head><title>t</title></head><body><div id=\"root\"></div></body></html>");
      if (url.pathname === "/static/manifest.json") return Response.json({ version });
      if (url.pathname === `/static/${version}/partners/${partnerShardOf("blocks-card")}.json`) return Response.json({ "blocks-card": card });
      if (url.pathname === `/static/${version}/commanders.json`) return table ? Response.json(table) : new Response("", { status: 404 });
      return new Response("", { status: 404 });
    },
  }, "blocks-card", kind);
  return res.text();
}
const MXC = [[[0, 1], [], 1, 1]]; // commanders at positions 1 and 2, tags 0 and 1: two edges each

test("the edge derives block 2 from `mxc` before the strip, and serves block 3's edges and `more`", async () => {
  const html = await blocksPage("v-blocks-a", { mxc: MXC });
  expect(html).toContain("Commanders it has an edge with");
  expect(html).toContain("2 commanders, most edges first");
  expect(html).toContain('href="/commanders/cmdr-one"');
  expect(html).toContain("2 edges");
  expect(html).not.toContain("Cmdr Blue"); // position 3 holds no cell
  expect(html).toContain("3 verified edges");
  expect(html).toContain("12 more verified cards not listed here.");
  expect(html).not.toContain("\"mxc\"");
  // The inline copy the app boots from carries the derived block, not the matrix.
  expect(html).toMatch(/"cmd":\{"n":2/);
});

test("a card with no `mxc` says so in one line; no table means no block at all; a commander page prints neither", async () => {
  expect(await blocksPage("v-blocks-b", {})).toContain("No commander has an edge with this card.");
  const none = await blocksPage("v-blocks-c", { mxc: MXC }, null);
  expect(none).not.toContain("Commanders it has an edge with");
  expect(none).toContain("3 verified edges");
  expect(await blocksPage("v-blocks-d", { mxc: MXC, commander: true }, TABLE, "commander")).not.toContain("Commanders it has an edge with");
  expect(await blocksPage("v-blocks-e", { mxc: MXC, banned: true } as never)).not.toContain("Commanders it has an edge with");
});

test("a commander outside the card's own identity is absent from the served block", async () => {
  const html = await blocksPage("v-blocks-f", { mxc: [[[0], [], 1, 1, 1]] }); // positions 1, 2, 3: the blue commander cannot hold a red card
  expect(html).toContain("2 commanders");
  expect(html).not.toContain("cmdr-blue");
});

/** THE COMMANDER PAGE'S ROLE GROUPS (#1913) ARE THE BUILD'S, PRINTED BY THE EDGE FROM THE RECORD'S `rg`: no table is fetched and nothing is computed. A card page of the same commander
 *  does not carry them (its inline record is cut to what the card page reads); an artifact without `rg` prints no block. */
const RG = { g: [{ id: "ramp", total: 40, n: 1, rows: [["Sol Ring", "sol-ring", 3]] }, { id: "boardWipes", total: 9, n: 0, rows: [] }], s: { n: 1, r: [["Sol Ring", "sol-ring", 3, 2]] }, plan: ["Cost reducers"] };
test("the edge prints a commander's role groups from `rg`, and only on its commander page", async () => {
  const asCommander = await blocksPage("v-roles-a", { rg: RG, commander: true, abilities: [{ kind: "static", effect: "anthem", when: [], emits: [] }] as never, partners: [] as never, commanderPartners: [] as never }, null, "commander");
  expect(asCommander).toContain("Cards with an edge, by role");
  expect(asCommander).toContain('<a href="/cards/sol-ring">Sol Ring</a> — 3 edges');
  expect(asCommander).toContain("Edges on its plan");
  expect(asCommander).toContain("— 3 edges, 2 on plan</li>");
  expect(asCommander).toMatch(/"rg":\{"g":/);
  const asCard = await blocksPage("v-roles-b", { rg: RG, commander: true, abilities: [{ kind: "static", effect: "anthem", when: [], emits: [] }] as never }, TABLE, "card");
  expect(asCard).not.toContain("Cards with an edge, by role");
  expect(asCard).not.toContain("\"rg\"");
  expect(await blocksPage("v-roles-c", { commander: true, abilities: [{ kind: "static", effect: "anthem", when: [], emits: [] }] as never }, null, "commander")).not.toContain("Cards with an edge, by role");
});

test("an unread commander (no abilities) prints no role groups at the edge, even if its record carries `rg`", async () => {
  const html = await blocksPage("v-roles-d", { rg: RG, commander: true, abilities: [], partners: [] as never, commanderPartners: [] as never }, null, "commander");
  expect(html).not.toContain("Cards with an edge, by role");
});
