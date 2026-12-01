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
