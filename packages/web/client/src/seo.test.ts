import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { isNeverInADeck, partnerShardOf } from "@edh-seer/matcher/partner-shard";
/** The web package, found from this file rather than from the working directory, so the test runs
 *  the same from `packages/web` and from the repository root (the root vitest config). */
const WEB = join(import.meta.dirname, "..", "..");

/** WHAT A CRAWLER AND A CHAT WINDOW SEE, asserted rather than assumed. Every failure mode here is
 *  silent: a missing description means the search result quotes whatever text the page happens to
 *  start with, a broken `og:image` path means a shared link renders as a grey box, and a mismatched
 *  canonical means two URLs compete for the same page. None of it shows up in the app. */
const CLIENT = join(WEB, "client");
const html = readFileSync(join(CLIENT, "index.html"), "utf8");
const robots = readFileSync(join(CLIENT, "public", "robots.txt"), "utf8");
/** THE SITEMAP IS BUILT, NOT CHECKED IN (Task 10). `assemble-deploy.mjs` writes it from
 *  `name-index.json`, so the tests that read it only run where a build exists -- the same
 *  `existsSync` guard the other dist-dependent tests here use. */
const DIST = join(CLIENT, "dist");
const builtSitemap = join(DIST, "sitemap.xml");
const llms = readFileSync(join(CLIENT, "public", "llms.txt"), "utf8");

/** The one absolute origin in the app, written down once. Every assertion below reads it from the
 *  canonical tag rather than repeating it, so the day a custom domain replaces this one, the tests
 *  move with the page instead of failing against it. */
const canonical = /<link rel="canonical" href="([^"]+)"/.exec(html)?.[1] ?? "";

test("the page states one canonical origin, and every absolute URL agrees with it", () => {
  expect(canonical).toMatch(/^https:\/\/[^/]+\/$/);
  const absolutes = [...html.matchAll(/(?:content|href)="(https:\/\/[^"]+)"/g)].map((m) => m[1]);
  const ownOrigin = absolutes.filter((u) => u.startsWith(new URL(canonical).origin));
  // Google Fonts and the Wizards/Scryfall links in the footer are other people's origins; these are
  // the ones that claim to be US, and a stale one of those is what splits a page in two.
  expect(ownOrigin.length).toBeGreaterThanOrEqual(4);
  for (const u of ownOrigin) expect(u.startsWith(canonical) || u === canonical.slice(0, -1)).toBe(true);
});

/** THE SECOND PAGE HAS ITS OWN ABSOLUTE URLS, and until this existed nothing checked them against
 *  the canonical. The test above reads `index.html` only, and `how-it-works` was covered for its
 *  canonical tag alone -- so a domain change applied to one file and not the other would leave
 *  `og:url` and `og:image` pointing at the old origin, and the suite would stay green while every
 *  shared link from that page resolved somewhere else. Written when the pages.dev origin was about
 *  to be replaced, which is exactly the change that would have slipped through. */
test("the how-it-works page's absolute URLs agree with the canonical origin too", () => {
  const page = readFileSync(join(CLIENT, "how-it-works", "index.html"), "utf8");
  const origin = new URL(canonical).origin;
  const ours = [...page.matchAll(/(?:content|href)="(https:\/\/[^"]+)"/g)]
    .map((m) => m[1])
    .filter((u) => u.startsWith(origin));
  // canonical, og:url and og:image at minimum -- an empty list would pass this vacuously, which is
  // the failure mode the floor exists to catch.
  expect(ours.length).toBeGreaterThanOrEqual(3);
  for (const u of ours) expect(new URL(u).origin).toBe(origin);
});

test("the description is present and the length a search result actually shows", () => {
  const description = /<meta name="description" content="([^"]+)"/.exec(html)?.[1] ?? "";
  // Under ~160 characters is what survives a result snippet; over 50 is what makes it worth having.
  expect(description.length).toBeGreaterThan(50);
  expect(description.length).toBeLessThanOrEqual(200);
  // The claim the product can actually stand behind — no account, and oracle text as the source.
  expect(description).toMatch(/oracle/i);
});

test("a shared link carries a card, an image and its real dimensions", () => {
  for (const tag of ["og:type", "og:title", "og:description", "og:url", "og:image", "og:image:alt"]) {
    expect(html, `${tag} is present`).toContain(`property="${tag}"`);
  }
  expect(html).toContain('name="twitter:card" content="summary_large_image"');
  // The dimensions are declared so a scraper can lay the card out before the image arrives; they
  // have to match the file, which `pwa.test.ts` reads for the icons the same way.
  const png = readFileSync(join(CLIENT, "public", "og-image.png"));
  expect({ w: png.readUInt32BE(16), h: png.readUInt32BE(20) }).toEqual({ w: 1200, h: 630 });
  expect(html).toContain('property="og:image:width" content="1200"');
  expect(html).toContain('property="og:image:height" content="630"');
});

/** 16,384 JSON shards are data the app fetches for itself, not pages. Letting a crawler walk them
 *  spends its budget and this site's bandwidth on files no human reads — and the card text inside
 *  them is Wizards' property rather than ours to publish as pages. */
test("robots keeps crawlers out of the card artifacts and points at the sitemap", () => {
  expect(robots).toMatch(/^Disallow: \/static\/$/m);
  expect(robots).toMatch(/^Allow: \/$/m);
  expect(robots).toContain(`Sitemap: ${canonical}sitemap.xml`);
});

/** A HAND-WRITTEN SITEMAP CANNOT STAY CORRECT AT THIS SIZE. Two URLs were maintainable; 17,775 are
 *  not, and a checked-in copy would drift from the artifact the first time the corpus grew --
 *  into promising pages that 404, which is worse than having no sitemap. */
test("no hand-written sitemap survives in public/", () => {
  expect(existsSync(join(CLIENT, "public", "sitemap.xml"))).toBe(false);
});

/** THE GENERATED ONE LISTS EXACTLY WHAT THE ARTIFACT HOLDS AND THE SITE WILL INDEX: the two static
 *  pages, one card URL per substantive card that has partners, and a second URL for every card that
 *  can lead a deck and has partners AS one. A card the engine has never read is not in the index
 *  and so is never promised a page.
 *
 *  THE SECOND HALF OF THAT SENTENCE IS THE 2026-09-08 FIX. The sitemap was built from the index and
 *  the `noindex` decision from the shard, and nothing reconciled them: 1,779 card and 1,044
 *  commander URLs -- 2,823 of 20,161 -- were submitted to Google and then served
 *  `<meta name="robots" content="noindex">`, which Search Console reports as an error per URL. The
 *  rule is the same promise-keeping one this file has always been held to, one step further: a
 *  sitemap may not name a page the site refuses to have indexed, any more than one that 404s.
 *
 *  Skipped without a build, because `dist/` is produced by `npm run build` plus `assemble-deploy`
 *  and a fresh checkout has neither. */
test.skipIf(!existsSync(builtSitemap))("the sitemap lists every indexable card and commander, and nothing else", () => {
  // THE ENTRY POINT IS AN INDEX SINCE AI5, so the URLs live in three children. Read through it
  // rather than from it: a test that parsed `<loc>` out of the index alone would see three sitemap
  // files and call them pages, which is the failure mode this whole file exists to prevent.
  const indexXml = readFileSync(builtSitemap, "utf8");
  expect(indexXml).toContain("<sitemapindex");
  const childUrls = [...indexXml.matchAll(/<sitemap><loc>([^<]+)<\/loc>/g)].map((m) => m[1]!);
  // THE PRECON PAGES, when `build-precons` wrote them (2026-09-27): a fourth child, second in order.
  // Found through the manifest's `precons` pointer, as `assemble-deploy` does.
  const preconManifest = JSON.parse(readFileSync(join(DIST, "static", "manifest.json"), "utf8")) as { version: string; precons?: string };
  const preconIndex = preconManifest.precons ? join(DIST, "static", preconManifest.version, "precons", preconManifest.precons, "index.json") : null;
  const precons = preconIndex && existsSync(preconIndex) ? (JSON.parse(readFileSync(preconIndex, "utf8")) as { slug: string }[]) : [];
  expect(childUrls).toEqual([
    `${canonical}sitemap-core.xml`,
    ...(precons.length ? [`${canonical}sitemap-precons.xml`] : []),
    `${canonical}sitemap-commanders.xml`,
    `${canonical}sitemap-cards.xml`,
  ]);
  // `lastmod` belongs to the FILE in an index, which is a date this build can state truthfully.
  // It is deliberately absent from the `<url>` rows -- see `assemble-deploy.mjs`.
  for (const m of indexXml.matchAll(/<lastmod>([^<]+)<\/lastmod>/g)) {
    expect(m[1]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  }
  expect(indexXml).not.toMatch(/<url>/);
  const version = JSON.parse(readFileSync(join(DIST, "static", "manifest.json"), "utf8")).version as string;
  // THE ROWS OUT OF THE FILE: `name-index.json` is an object since 2026-09-21, not the bare array
  // it was before the type and subtype tables had to ship beside the rows.
  const { cards: index } = JSON.parse(
    readFileSync(join(DIST, "static", version, "name-index.json"), "utf8"),
  ) as { cards: { slug: string; commander: boolean; partners?: number; thin?: true; thinCommander?: true }[] };
  const locs = childUrls.flatMap((u) => [
    ...readFileSync(join(DIST, u.slice(canonical.length)), "utf8").matchAll(/<loc>([^<]+)<\/loc>/g),
  ].map((m) => m[1]!));

  const cards = index.filter((e) => !e.thin);
  const commanders = index.filter((e) => e.commander && !e.thinCommander);

  // THE BROWSE PAGES, WHICH ARE THE ONLY ROUTE FROM THIS SITE INTO THE CARD PAGES (2026-09-08).
  // A letter with nothing on it is withheld for the same reason a partnerless card is: the page
  // renders and stays walkable, but it is served `noindex` and a sitemap may not promise one.
  const browse = readdirSync(join(DIST, "static", version, "browse"))
    .filter((f) => f.endsWith(".json")).sort()
    .map((f) => [f.replace(/\.json$/, ""), JSON.parse(
      readFileSync(join(DIST, "static", version, "browse", f), "utf8"),
    ) as { commander: boolean }[]] as const);
  const browseCards = browse.filter(([, r]) => r.length > 0).map(([l]) => `${canonical}browse/cards/${l}`);
  const browseCommanders = browse.filter(([, r]) => r.some((e) => e.commander))
    .map(([l]) => `${canonical}browse/commanders/${l}`);

  const fixed = [canonical, `${canonical}how-it-works`, `${canonical}cards`, `${canonical}commanders`];
  expect(locs).toHaveLength(fixed.length + browseCards.length + browseCommanders.length
    + cards.length + commanders.length + (precons.length ? precons.length + 1 : 0));
  expect(locs.slice(0, 4)).toEqual(fixed);
  expect(locs.slice(4, 4 + browseCards.length)).toEqual(browseCards);
  // Every URL is on the canonical origin -- a sitemap that names another host is a sitemap for
  // another site.
  for (const loc of locs) expect(loc.startsWith(canonical.slice(0, -1))).toBe(true);
  // THE PROMISE THIS FILE MAKES: a card the engine has not read has no page and is not listed, and
  // neither is one the edge will answer `noindex` on.
  const indexableCards = new Set(cards.map((e) => e.slug));
  const indexableCommanders = new Set(commanders.map((e) => e.slug));
  const browseUrls = new Set([...browseCards, ...browseCommanders]);
  // Every precon page the build wrote is indexable (a whole deck, read card by card), and the list.
  const preconUrls = new Set(precons.length ? [`${canonical}precons`, ...precons.map((p) => `${canonical}precons/${p.slug}`)] : []);
  for (const loc of locs.slice(fixed.length)) {
    if (browseUrls.has(loc) || preconUrls.has(loc)) continue;
    const slug = loc.slice(loc.lastIndexOf("/") + 1);
    const set = loc.includes("/commanders/") ? indexableCommanders : indexableCards;
    expect(set.has(slug), `${loc} is a page the site will let be indexed`).toBe(true);
  }

  // ORDERED BY PARTNER COUNT, WHICH IS THE ONLY THING THIS SPLIT BUYS (AI5). Crawl budget is ~10
  // requests a day against 24,921 URLs; alphabetical order spent them on the letter A. A sitemap
  // that lists the same URLs in a worse order passes every other assertion in this test, so the
  // order needs one of its own.
  const partners = new Map(index.map((e) => [e.slug, e.partners ?? 0]));
  for (const [file, host] of [["sitemap-commanders.xml", "/commanders/"], ["sitemap-cards.xml", "/cards/"]] as const) {
    const urls = [...readFileSync(join(DIST, file), "utf8").matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]!);
    expect(urls.length).toBeGreaterThan(0);
    const counts = urls.map((u) => partners.get(u.slice(u.lastIndexOf("/") + 1)) ?? 0);
    expect(counts, `${file} is ordered by partner count, most first`)
      .toEqual([...counts].sort((a, b) => b - a));
    for (const u of urls) expect(u).toContain(host);
  }
});

/** AND THE BROWSE TREE ACTUALLY REACHES EVERY CARD PAGE, which is the whole point of it. A sitemap
 *  proves a URL is DECLARED; this proves the site has a path to it that a crawler can walk, which
 *  is what "Discovered - currently not indexed" is the absence of. */
test.skipIf(!existsSync(builtSitemap))("every indexable card is reachable by walking the alphabet", () => {
  const version = JSON.parse(readFileSync(join(DIST, "static", "manifest.json"), "utf8")).version as string;
  const { cards: index } = JSON.parse(
    readFileSync(join(DIST, "static", version, "name-index.json"), "utf8"),
  ) as { cards: { slug: string; thin?: true }[] };
  const reachable = new Set(readdirSync(join(DIST, "static", version, "browse"))
    .filter((f) => f.endsWith(".json"))
    .flatMap((f) => JSON.parse(readFileSync(join(DIST, "static", version, "browse", f), "utf8")) as { slug: string }[])
    .map((e) => e.slug));
  const missing = index.filter((e) => !e.thin).filter((e) => !reachable.has(e.slug));
  expect(missing.map((e) => e.slug).slice(0, 5)).toEqual([]);
  // And the slices hold the WHOLE index, not just the indexable part -- a thin page is still a page
  // and a reader browsing to it is the case the search box cannot serve. EXCEPT a card that is never
  // in a deck (#1870: Attractions, stickers, tokens), which keeps its page but leaves the browse tree;
  // each one left out is checked against its own shard record's type line.
  const left = index.filter((e) => !reachable.has(e.slug));
  for (const e of left) {
    const shard = JSON.parse(readFileSync(join(DIST, "static", version, "partners", `${partnerShardOf(e.slug)}.json`), "utf8")) as Record<string, { typeLine?: string }>;
    expect(isNeverInADeck(shard[e.slug]?.typeLine), `${e.slug} is left out of the browse tree`).toBe(true);
  }
  expect(reachable.size).toBe(index.length - left.length);
});

/** THE PRERENDER ROUTES EXIST, AND ARE NAMED WHAT CLOUDFLARE EXPECTS.
 *
 *  A Pages Function is wired by its PATH: `functions/cards/[slug].ts` answers `/cards/:slug` and
 *  nothing announces it. Rename the file, move the directory, or deploy from a working directory
 *  where `functions/` is not beside the output, and every card URL quietly goes back to serving the
 *  empty shell -- with a green suite, a correct sitemap, and 17,775 URLs a crawler reads as blank.
 *  The logic is tested in `inject.test.ts`; this asserts the wiring that carries it. */
/** THE SHELL'S COMMENTS ARE INTERNAL DOCUMENTATION AND THEY WERE SHIPPING. Measured on the live
 *  `/cards/impact-tremors` (2026-09-18): 11.4 KB of HTML comments against 5.6 KB of visible text,
 *  29% of every byte served, on a page whose whole problem is that it reads as thin. The source
 *  keeps them -- `stripHtmlComments` in `vite.config.ts` runs on build only -- so this asserts the
 *  thing that actually ships, which is why it needs a build to run. */
test.skipIf(!existsSync(join(DIST, "index.html")))(
  "the built shell ships no HTML comments, while the source keeps them", () => {
    // BOTH LAYOUTS, because the answer depends on how far the build got: vite emits
    // `how-it-works/index.html` and `assemble-deploy.mjs` renames it to `how-it-works.html`, so
    // hardcoding either one fails depending on whether a deploy has run since the build.
    const built = ["index.html", "how-it-works.html", join("how-it-works", "index.html")]
      .filter((f) => existsSync(join(DIST, f)));
    expect(built.length, "no built HTML found to check").toBeGreaterThanOrEqual(2);
    for (const f of built) {
      expect(readFileSync(join(DIST, f), "utf8"), `${f} still carries comments`).not.toContain("<!--");
    }
    // The source is where they belong, and a strip that reached it would be the real regression.
    expect(html).toContain("<!--");
  });

test("the card and commander prerender functions are where Pages looks for them", () => {
  const functions = join(CLIENT, "..", "functions");
  for (const route of ["cards/[slug].ts", "commanders/[slug].ts"]) {
    expect(existsSync(join(functions, route)), `${route} exists`).toBe(true);
    expect(readFileSync(join(functions, route), "utf8")).toContain("renderCardPage");
  }
});

/** AND THEY ANSWER HEAD, WHICH PAGES DOES NOT DERIVE FROM GET.
 *
 *  A Function exporting only `onRequestGet` never runs for a HEAD: the request falls through to the
 *  asset store, and these routes are Functions rather than files, so it 404s. Measured on the
 *  deployed site 2026-09-08 -- `GET /cards/nissa-worldsoul-speaker` 200, `HEAD` on the same URL 404
 *  -- for all 20,159 card and commander URLs plus every client-side route the SPA fallback serves.
 *  Same failure shape as the missing-Function one above and just as invisible: nothing on screen
 *  changes, because a reader's browser never sends HEAD. */
test("every prerender route answers HEAD as well as GET", () => {
  const functions = join(CLIENT, "..", "functions");
  for (const route of ["cards/[slug].ts", "commanders/[slug].ts", "precons/[slug].ts", "precons/index.ts", "[[path]].ts"]) {
    expect(readFileSync(join(functions, route), "utf8"), `${route} exports onRequestHead`)
      .toContain("export const onRequestHead");
  }
});

/** AND NO FUNCTION HAND-ROLLS ITS OWN CONTENT-TYPE, which is how one of them comes to be the route
 *  without `nosniff` on it. `htmlHeaders` is the single answer; a literal header object at one of
 *  these call sites is the drift this asserts against. */
test("every Function builds its HTML response headers from one place", () => {
  const functions = join(CLIENT, "..", "functions");
  for (const route of ["_shared/render.ts", "_shared/render-precon.ts", "[[path]].ts"]) {
    const src = readFileSync(join(functions, route), "utf8");
    expect(src, `${route} uses htmlHeaders`).toContain("htmlHeaders(");
    expect(src, `${route} sets no content-type of its own`).not.toContain('"content-type":');
  }
});

/** THE WORDMARK GOES HOME, ON BOTH PAGES (owner, 2026-09-03).
 *
 *  `how-it-works` has had `<a class="brand" href="/">` since it was written; the home page's header
 *  was a bare `h1` with no link in it. So from `/cards`, `/graph` or `/combos` the one affordance
 *  every reader on the web already believes in did nothing, and the app has no other way back to
 *  the analyser.
 *
 *  THE `h1` HAS TO SURVIVE THE CHANGE. It is the page's one heading and the one a crawler reads
 *  without running the bundle -- the test below asserts exactly that -- so the anchor wraps the
 *  mark and the word INSIDE the heading rather than replacing it. Parsed, not pattern-matched, for
 *  the same reason the JS-free text test is. */
test("the wordmark links home on every page, and is not a heading on either", () => {
  const page = readFileSync(join(CLIENT, "how-it-works", "index.html"), "utf8");
  for (const [name, markup] of [["index", html], ["how-it-works", page]] as const) {
    const doc = new DOMParser().parseFromString(markup, "text/html");
    const brand = doc.querySelector(".brand")!;
    expect(brand, `${name} has a wordmark`).not.toBeNull();
    const link = brand.matches("a") ? brand : brand.querySelector("a");
    expect(link?.getAttribute("href"), `${name}'s wordmark points home`).toBe("/");
    // The name itself is inside the link, not merely near it: a linked icon with the word outside
    // it is a 24px target for the thing the reader is aiming at.
    expect(link?.textContent?.replace(/\s+/g, ""), `${name}'s wordmark reads edhseer`).toContain("edhseer");
  }
  // THE BRAND IS NOT A HEADING (owner, 2026-09-17: "make the card name the h1"). A wordmark that
  // was the h1 of every route left the card pages with their name as an h2; the h1 is the page's
  // own on every page now, and the brand is the same `.brand` link the prose page always had.
  const home = new DOMParser().parseFromString(html, "text/html");
  expect(home.querySelector("h1")!.classList.contains("brand")).toBe(false);
  expect(home.querySelector(".brand")!.tagName).not.toMatch(/^H[1-6]$/);
});

/** WHAT AN LLM CRAWLER GETS TOLD, in the one file the convention has agreed on (llmstxt.org, and
 *  the file is `llms.txt` — `llm.txt` is not the name anything looks for).
 *
 *  It is not decoration on a site like this one. The whole product is a claim about cards, and the
 *  two things a model quoting it can get wrong are the two things this file states outright: what
 *  the engine REFUSES to say (a role is not a synergy, a self-reference means the card itself,
 *  popularity is nothing), and whose text the cards are. A summariser that misses the first
 *  reports the tool as saying more than it does; one that misses the second republishes Wizards'
 *  property as ours.
 *
 *  Same promise-keeping rule the sitemap is held to: every URL it names has a file behind it. */
test("llms.txt names the pages that exist, on the canonical origin", () => {
  const origin = new URL(canonical).origin;
  const ours = [...llms.matchAll(/\((https:\/\/[^)]+)\)/g)]
    .map((m) => m[1]!)
    .filter((u) => u.startsWith(origin));
  expect(ours).toEqual([canonical, `${canonical}how-it-works`]);
  for (const url of ours) {
    const path = url.slice(canonical.length);
    const file = path === "" ? join(CLIENT, "index.html") : join(CLIENT, path, "index.html");
    expect(existsSync(file), `${url} has a file`).toBe(true);
  }
});

/** THE FORMAT, and the claims that are the reason for writing it at all. A file that parses but
 *  says nothing is the failure mode here -- it would pass a "the file exists" check and still let a
 *  model report roles as synergies. */
test("llms.txt carries the refusals and the attribution, not just a title", () => {
  // llmstxt.org: an H1, then a blockquote summary. Everything after is free-form.
  expect(llms).toMatch(/^# EDH Seer\n/);
  expect(llms).toMatch(/\n> /);
  for (const claim of [/no language model at analysis time/i, /roles are not synergies/i,
    /names itself means itself/i, /popularity is not synergy/i, /missing claim is better/i]) {
    expect(llms, claim.source).toMatch(claim);
  }
  // Whose text the cards are. This site does not own it and must not read as if it does.
  expect(llms).toMatch(/Wizards of the Coast/);
  expect(llms).toMatch(/Scryfall/);
  // The same exclusion robots.txt states, for readers that never fetch robots.txt.
  expect(llms).toContain("/static/");
});

/** THE DEFECT THIS CLOSES: the body was `<div id="root"></div>` and nothing else, so a crawler that
 *  does not run JavaScript — most social scrapers, most LLM crawlers, Bing more often than Google —
 *  had no text to read and a search result had nothing to quote but the meta description. This
 *  counts what such a crawler actually receives. */
test("the page ships real text without running JavaScript", () => {
  // PARSED, NOT PATTERN-MATCHED. This stripped tags with regexes and CodeQL was right twice in a
  // row: the first missed `<SCRIPT>`, and the fix missed `</script >`, which browsers also accept as
  // an end tag. A third patch would have been a third guess about a grammar this file does not own.
  // The client's tests run in jsdom, so a real parser is already here — it costs nothing, it cannot
  // be circumvented by a spelling, and `textContent` skips comment nodes for free.
  const doc = new DOMParser().parseFromString(html, "text/html");
  for (const el of doc.querySelectorAll("script, style")) el.remove();
  const readable = (doc.body.textContent ?? "").replace(/\s+/g, " ").trim();

  expect(readable.length).toBeGreaterThan(800);
  // The claims the product is actually made of, in the words a reader would search for.
  expect(readable).toMatch(/oracle text/i);
  expect(readable).toMatch(/commander/i);
  expect(readable).toMatch(/synerg/i);
  expect(html).toContain('href="/how-it-works"');
  // ONE route to GitHub per region, not three. The header nav and the footer both carry it, so the
  // intro must not: a page that repeats the same destination in three places is a page that has not
  // decided where it lives.
  const intro = html.slice(html.indexOf('class="intro"'), html.indexOf("</section>"));
  expect(intro).not.toContain("github.com");
});

test("the how-it-works page is a page, not an app route", () => {
  const page = readFileSync(join(CLIENT, "how-it-works", "index.html"), "utf8");
  // NO BUNDLE, which is what "not an app route" means and what this test has always been about: the
  // prose is the whole page, so JS-off readers and crawlers get all of it.
  //
  // IT USED TO ASSERT ZERO SCRIPTS, which was the right proxy while there were zero and the wrong
  // property to name. The page gained one on 2026-09-04 -- the ~15 lines that close the header menu
  // on Escape and on a press outside it -- and that script adds nothing to this page and removes
  // nothing from it: every word here is still in the HTML with JavaScript off, and the menu still
  // opens and closes without it, because `<details>` supplies that itself. So the assertion is now
  // the property rather than the proxy: nothing with a `src`, and no inline script but that one.
  // Asked of the parsed document rather than the source text, for the reason above.
  const parsed = new DOMParser().parseFromString(page, "text/html");
  // The one `src` allowed is Cloudflare's analytics beacon (2026-09-26): the zone was meant to inject
  // it into every page and never reached this domain, so the page loads it itself. It is not a bundle.
  const srcs = [...parsed.querySelectorAll("script[src]")].map((el) => el.getAttribute("src"));
  expect(srcs).toEqual(["https://static.cloudflareinsights.com/beacon.min.js"]);
  // A JSON-LD block is data the browser never runs, not a script in the sense this test guards.
  const inline = [...parsed.querySelectorAll("script")]
    .filter((el) => el.getAttribute("type") !== "application/ld+json" && !el.hasAttribute("src"))
    .map((el) => el.textContent ?? "");
  expect(inline.filter((body) => !body.includes(".site-more[open]"))).toEqual([]);
  expect(page).toContain('<link rel="canonical" href="' + canonical + 'how-it-works"');
  expect(page).toMatch(/<h1>How it works<\/h1>/);
  // It explains the thing it promises to explain, in its own words rather than by linking away.
  for (const idea of ["clause", "edge", "pretend to know", "calibrated"]) {
    expect(page.toLowerCase()).toContain(idea);
  }
});

/** Structured data is a claim like any other. This asserts the shape parses and that it does not
 *  carry the fields this product has no evidence for — an invented rating is the schema equivalent
 *  of a synergy claim with no reason behind it. */
test("the structured data parses and claims only what is true", () => {
  // The last regex over this HTML, gone for the same reason as the others: a parser knows where a
  // script tag ends and a pattern only guesses.
  const doc = new DOMParser().parseFromString(html, "text/html");
  const raw = doc.querySelector('script[type="application/ld+json"]')?.textContent ?? "";
  const data = JSON.parse(raw);
  expect(data["@type"]).toBe("WebApplication");
  expect(data.url).toBe(canonical);
  expect(data.isAccessibleForFree).toBe(true);
  expect(data.aggregateRating).toBeUndefined();
  expect(data.review).toBeUndefined();
});

/** THE HEADER IS STATIC ON BOTH PAGES, which is what lets a crawler read the site's name and reach
 *  its other page without running the bundle — and what stops the two pages growing different
 *  headers. The nav also fills a header whose right half was empty at every width. */
const PAGES = { "/": "index.html", "/how-it-works": "how-it-works/index.html" } as const;

test.each(Object.entries(PAGES))("%s carries the site header and the same nav", (_url, file) => {
  const page = readFileSync(join(CLIENT, file), "utf8");
  expect(page).toContain('class="site-header"');
  expect(page).toContain('class="site-nav"');
  // THE TWO BROWSE SURFACES ARE IN THE NAV ON BOTH PAGES (owner, 2026-09-04). They were reachable
  // only from the foot of a card page before this — which is to say, only from a page you had
  // already found some other way.
  for (const href of [
    "/",
    "/cards",
    "/commanders",
    "/how-it-works",
    "https://github.com/SetsudanHana/edh-seer",
    "https://github.com/SetsudanHana/edh-seer/issues/new",
  ]) {
    expect(page, `${file} links ${href}`).toContain(`href="${href}"`);
  }
});

/** THE NAV MAY NOT MOVE WHEN YOU CROSS BETWEEN THE PAGES (owner, 2026-09-04). The two used to differ
 *  by one item — the app page offered "How it works" and the prose page offered "Analyse a deck" —
 *  so every crossing shifted every other item sideways by the width difference of those two labels.
 *  Byte-for-byte is the only assertion that catches it: same items, same order, same labels. A test
 *  that merely counted links, or checked a set of hrefs, passes on a nav that jumps. */
test("both pages carry the byte-identical nav", () => {
  const navOf = (file: string) =>
    /<nav class="site-nav"[\s\S]*?<\/nav>/.exec(readFileSync(join(CLIENT, file), "utf8"))?.[0];
  const [app, prose] = Object.values(PAGES).map(navOf);
  expect(app).toBeDefined();
  expect(prose).toBe(app);
});

/** COMBO, AND THE SPLIT IS THE POINT (research 2026-09-04). NN/g's 179-participant study measured
 *  three conditions: on phones, navigation behind an icon was USED in 57% of tasks against 86% for
 *  some-visible-plus-a-menu, 15% slower, with a >20% drop in content discoverability. Their rule
 *  splits on our exact count -- four or fewer, show them all; more than four, hide SOME.
 *
 *  SO THE TEST IS THE SPLIT, not the presence of six links. `both pages carry the byte-identical
 *  nav` above passes just as happily on a nav with all six behind the menu, which is the condition
 *  that lost every measure in that study, and it would pass on a nav with the wrong three hidden.
 *  The two browse surfaces are named explicitly because they are the reason this nav exists: they
 *  were reachable only from the foot of a card page until 2026-09-04, and hiding them again is the
 *  specific regression worth a test. */
test.each(Object.entries(PAGES))("%s keeps the three product destinations out of the menu", (_url, file) => {
  const page = readFileSync(join(CLIENT, file), "utf8");
  const nav = /<nav class="site-nav"[\s\S]*?<\/nav>/.exec(page)![0];
  const menu = /<details class="site-more">[\s\S]*?<\/details>/.exec(nav)?.[0];
  expect(menu, `${file} has a More menu`).toBeDefined();
  const visible = nav.replace(menu!, "");

  for (const href of ["/", "/cards", "/commanders"]) {
    expect(visible, `${file} shows ${href} without opening the menu`).toContain(`href="${href}"`);
  }
  // And the menu is labelled with a WORD. The same study's companion measured BBC's labelled bar at
  // 89% usage against Bloomberg's unlabelled icon at 44%, which readers took for part of the logo it
  // sat beside -- and ours would sit beside a wordmark too.
  expect(/<summary>[A-Za-z][^<]*<\/summary>/.test(menu!), `${file} labels the menu`).toBe(true);
});

/** ONE `h1` PER PAGE, and it has to be the one that says what the page is about. The landing's is
 *  its thesis sentence, the prose page's is its own title, and a card page's is the card's name
 *  (`inject.test.ts`); the brand is a link on all of them — two `h1`s is two answers to the same
 *  question, and so is a wordmark that outranks the page. */
test.each(Object.entries(PAGES))("%s has exactly one h1", (_url, file) => {
  const page = readFileSync(join(CLIENT, file), "utf8");
  expect([...page.matchAll(/<h1\b/g)]).toHaveLength(1);
});

test("the landing's h1 is its thesis, and the prose page's is its title", () => {
  expect(html).toMatch(/<h1 class="intro-thesis">/);
  expect(html).not.toMatch(/<h1 class="brand">/);
  const prose = readFileSync(join(CLIENT, PAGES["/how-it-works"]), "utf8");
  expect(prose).toMatch(/<h1>How it works<\/h1>/);
  expect(prose).toMatch(/<a class="brand" href="\/">/);
});

/** THE FIGURES ARE THE PAGE. It was a wall of text; these three blocks are what make the method
 *  legible, and they are HTML rather than images so they wrap, scale and are read aloud. A future
 *  edit that drops one should fail rather than quietly return the page to prose. */
test("the prose page carries its three figures", () => {
  const prose = readFileSync(join(CLIENT, PAGES["/how-it-works"]), "utf8");
  for (const block of ["figures", "pipeline", "edge-demo"]) {
    expect(prose, `the ${block} block is present`).toContain(`class="${block}"`);
  }
  // The worked edge shows both outcomes: the ordinary case and a refusal.
  expect(prose).toContain("edge-row-refused");
});

/** THE LANDING SHOWS, THE PROSE PAGE EXPLAINS. The landing used to restate how-it-works in four
 *  headed paragraphs and no devices -- 94% prose, zero figures -- which is the same argument told
 *  worse, first. These two blocks are what replaced them, and a future edit that quietly returns
 *  the page to prose should fail here rather than ship. */
test("the landing carries the devices that replaced its prose", () => {
  for (const block of ["figures", "edge-demo"]) {
    expect(html, `the ${block} block is present`).toContain(`class="${block}"`);
  }
  // The refusal is the half that differentiates this from a popularity list, so it is the half
  // most worth asserting: an edge that forms is unsurprising, one the engine declines is not.
  expect(html).toContain("edge-row-refused");
  // THE WORKED EXAMPLE IS DELIBERATELY DUPLICATED, so a reader who follows the link to how-it-works
  // recognises where they are -- but nothing enforces the two copies stay identical. This is the
  // drift check: the same four values have to appear on both pages.
  const prose = readFileSync(join(CLIENT, PAGES["/how-it-works"]), "utf8");
  for (const shared of ["34,433", "~495", "Krenko, Mob Boss", "Enduring Courage"]) {
    expect(html, `the landing has ${shared}`).toContain(shared);
    expect(prose, `how-it-works has ${shared}`).toContain(shared);
  }
});

/** A DESCRIPTION IS A SEARCH SNIPPET, and the result page cuts it at roughly 160 characters. The
 *  docs page carried 273 (measured 2026-09-08), so the sentence a searcher saw ended mid-clause.
 *  Both static pages are held to the cut, and to a floor so nobody satisfies this with a stub. */
test.each(Object.entries(PAGES))("%s has a description that fits a search snippet", (_url, file) => {
  const page = readFileSync(join(CLIENT, file), "utf8");
  const description = /<meta name="description" content="([^"]*)"/.exec(page)?.[1] ?? "";
  expect(description.length).toBeGreaterThanOrEqual(80);
  expect(description.length).toBeLessThanOrEqual(160);
});

/** THE EDGE REDIRECTS THE OLD HOST TO THIS ONE, and the host it redirects to is written in a file
 *  the Functions can import rather than read out of this tag at request time. The two have to
 *  agree, or the day the domain moves again the redirect sends every old link to the wrong place. */
test("the canonical host the edge redirects to is the one this page states", async () => {
  const { CANONICAL_HOST } = await import("./lib/origin.js");
  expect(new URL(canonical).host).toBe(CANONICAL_HOST);
});

/** `/how-it-works` IS SERVED, NOT REDIRECTED. Built as `how-it-works/index.html`, Pages answered the
 *  canonical URL with a 308 to `/how-it-works/` -- so the sitemap URL, the canonical tag and every
 *  inbound link took a redirect on each crawl (measured 2026-09-08). Pages serves `<name>.html` at
 *  `/<name>` directly, so the deploy step renames the file. Dist-dependent, so it runs where a
 *  build exists, the same guard the sitemap checks use. */
test.skipIf(!existsSync(builtSitemap))("the built docs page is a file Pages serves at the extensionless URL", () => {
  expect(existsSync(join(DIST, "how-it-works.html"))).toBe(true);
  expect(existsSync(join(DIST, "how-it-works", "index.html"))).toBe(false);
});

/** THE DOCS PAGE SAYS WHAT IT IS, in structured data, the way the landing does. A TechArticle whose
 *  `url` is the page's own canonical and which claims nothing it has no evidence for. */
test("the docs page's structured data parses, is a TechArticle, and points at itself", () => {
  const page = readFileSync(join(CLIENT, PAGES["/how-it-works"]), "utf8");
  const doc = new DOMParser().parseFromString(page, "text/html");
  const raw = doc.querySelector('script[type="application/ld+json"]')?.textContent ?? "";
  const data = JSON.parse(raw);
  expect(data["@type"]).toBe("TechArticle");
  expect(data.url).toBe(`${canonical}how-it-works`);
  expect(data.headline).toBeTruthy();
  expect(data.aggregateRating).toBeUndefined();
  expect(data.dateModified).toBeUndefined();
});

/** THE ROUTE IS MARKED BEFORE THE BOOT FLAG. `main.tsx` sets `data-app-booted` synchronously; the
 *  `.prerendered` hiding rule keys on it and exempts `data-route="browse"`, which `RouteMarker` sets
 *  one React effect later. In that frame a browse page went blank (screenshot, cohesion sweep
 *  2026-09-08). Source order is the property: the route line comes first. */
test("main.tsx marks the route before it marks the app booted", () => {
  const main = readFileSync(join(CLIENT, "src", "main.tsx"), "utf8");
  const app = readFileSync(join(CLIENT, "src", "App.tsx"), "utf8");
  // The route is set synchronously in `main.tsx`; the flag is set from a React layout effect in
  // `App.tsx` (`AppBooted`), which cannot run before the module that renders it.
  expect(main.indexOf("dataset.route = ")).toBeGreaterThan(-1);
  // Only the calibration view (no routes, no prerendered block) is flagged from `main.tsx`.
  expect(main.match(/dataset\.appBooted = "1"/g)).toHaveLength(1);
  expect(main).toContain('if (window.location.hash === "#calibrate") document.documentElement.dataset.appBooted = "1"');
  expect(app).toContain('dataset.appBooted = "1"');
  // AND INSIDE AN OPEN SUSPENSE, so a lazy card page keeps its prerendered block until it renders.
  const at = app.indexOf("<AppBooted />");
  expect(at).toBeGreaterThan(-1);
  expect(app.lastIndexOf("<Suspense", at)).toBeGreaterThan(app.lastIndexOf("</Suspense>", at));
});
