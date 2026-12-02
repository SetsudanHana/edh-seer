import { MIN_INDEXABLE_PARTNERS, isIndexableCard, isIndexableCommanderPage, jobOf, partnerShardOf } from "@edh-seer/matcher/partner-shard";
import { commandersOf, type CellGroup, type CommanderTable } from "@edh-seer/matcher/card-commanders";
import { cardImageUrl } from "../../client/src/components/card-node.js";
import { cardPageHtml, htmlHeaders, injectPage, type InjectableCard } from "../../client/src/lib/inject.js";

/** WHAT A CRAWLER GETS FOR A CARD URL, AND WHAT A BROWSER GETS TOO.
 *
 *  The shell is served unchanged except for its head and one block appended after `#root`, so the
 *  app boots exactly as it does on every other route and the reader never sees two versions of the
 *  page. The block is what a crawler reads and what a reader sees for the moment before the bundle
 *  runs, so it has to be true rather than a placeholder.
 *
 *  FAILURE IS DEGRADATION, NEVER AN ERROR. Every path here ends in the untouched shell: a missing
 *  manifest, a shard caught mid-deploy, a slug nobody minted, a JSON parse that throws. The React
 *  page then renders the same "not in the corpus" answer it renders on a direct visit. A bug in
 *  this layer costs indexing; it must never cost the page. */
interface Assets { fetch: (input: Request | string) => Promise<Response> }

/** BLOCK 2's TABLE (#1910), once per version per isolate: 3,791 commanders and `pairTagCells`, ~97 kB gzip-6 and ~1 ms to parse. A miss is not remembered, so a deploy caught mid-upload
 *  costs one page its block 2 and not the isolate's life. `null` is "no table", which is an artifact without the matrix: the block is then absent, never an empty claim. */
const commanderTables = new Map<string, Promise<CommanderTable | null>>();
function commanderTable(assets: Assets, origin: string, version: string): Promise<CommanderTable | null> {
  const hit = commanderTables.get(version);
  if (hit) return hit;
  const p = (async () => {
    const res = await assets.fetch(`${origin}/static/${version}/commanders.json`);
    return res.ok ? await res.json() as CommanderTable : null;
  })().catch(() => null);
  commanderTables.set(version, p);
  void p.then((t) => { if (t === null && commanderTables.get(version) === p) commanderTables.delete(version); });
  return p;
}

export async function renderCardPage(
  request: Request, assets: Assets, slug: string, kind: "card" | "commander",
): Promise<Response> {
  const origin = new URL(request.url).origin;
  const shell = await (await assets.fetch(`${origin}/index.html`)).text();

  // DEGRADED IS NOT MISSING, and the two must not share an answer.
  //
  // A manifest that did not load, a shard caught mid-deploy, a body that would not parse: none of
  // those are evidence about the CARD. They serve the shell at 200 and let the app try again from
  // the browser -- answering "gone" while the artifact is briefly unreadable would be the same
  // class of lie as the 200-with-HTML that cost two pull requests this week.
  const degraded = () => new Response(shell, { headers: htmlHeaders() });

  // A SLUG THE ARTIFACT DOES NOT HOLD IS A 404, and the shard loading is what makes that a fact
  // rather than a guess. `/cards/<any string>` used to answer 200 with the site's generic title:
  // an infinite space of soft 404s beside 17,814 real sitemap URLs, indexable, and carrying the
  // home page's metadata. The BODY is unchanged -- the React route still explains that the engine
  // has not read this card, which is the ordinary case for 38% of the corpus -- because a 404
  // renders exactly like a 200 and only says something different to a crawler.
  const notFound = () => new Response(injectPage(shell, {
    // THE SAME SENTENCE THE PAGE ITSELF RENDERS. Two possibilities and neither asserted: this layer
    // cannot tell a real card that produced no events from a name that is simply wrong, and a title
    // claiming "the engine has not read this card" about a typo is the assertion the page copy was
    // corrected for.
    title: `No page for “${slug}” — EDH Seer`,
    description: "Either that name is wrong, or the engine found nothing to say about the card.",
    canonical: `${origin}/${kind === "commander" ? "commanders" : "cards"}/${slug}`,
    indexable: false,
    bodyHtml: "",
  }), { status: 404, headers: htmlHeaders(false) });

  try {
    const manifest = await assets.fetch(`${origin}/static/manifest.json`);
    if (!manifest.ok) return degraded();
    const { version } = await manifest.json() as { version?: string };
    if (!version) return degraded();

    const shard = await assets.fetch(`${origin}/static/${version}/partners/${partnerShardOf(slug)}.json`);
    // A 404 ON THE SHARD IS STILL DEGRADED, not missing: shards are content-addressed under the
    // version directory, so a miss here means the artifact is mid-upload, never that the slug is
    // unknown. Only the shard's own CONTENTS can say that.
    if (!shard.ok) return degraded();
    const found = (await shard.json() as Record<string, InjectableCard & {
      commanderPartners?: InjectableCard["partners"];
      commanderRarity?: InjectableCard["rarity"];
      commanderPool?: InjectableCard["pool"];
      mx?: unknown;
      mxc?: unknown;
      rg?: InjectableCard["rg"];
      commanderSimBy?: unknown;
    }>)[slug];
    if (!found) return notFound();
    // THE MATRIX (#1903) IS NEVER PRINTED: `mx` / `mxc` are the bulk of a commander's shard, the page prints neither, and the whole record is serialised
    // into the HTML below (`data`), so they are cut here, before either the prose block or the data block sees the record. `mxc` is READ first, for block 2 (just below), and only its result survives.
    // A COMMANDER'S ROLE GROUPS (`rg`, #1913) ARE PRINTED BY ITS COMMANDER PAGE ONLY: the card page of the same card does not read them, so its inline copy is cut of them too.
    // THE KEYED SIMILAR LISTS (`commanderSimBy`, #1917) ARE CUT TOO: the page prints the bare commander's own `commanderSim`; a pair or a chosen colour reads its list from the shard in the browser.
    const { mx: _mx, mxc, rg: _rg, commanderSimBy: _csb, ...bare } = found;
    const rest = kind === "commander" && found.rg !== undefined ? { ...bare, rg: found.rg } : bare;
    // BLOCK 2 (#1910), DERIVED HERE FROM `mxc` BEFORE IT IS CUT, so the shard holds no block-2 bytes and the strip stays where it was. A card page only, never a banned or unread card's.
    // The record then carries `cmd` into the HTML and into the inline copy the app boots from. No table (an artifact without the matrix) is no block.
    const table = kind === "card" && rest.banned !== true && rest.read?.state !== "unread" ? await commanderTable(assets, origin, version) : null;
    const record = table ? { ...rest, cmd: commandersOf(mxc as readonly CellGroup[] | undefined, { slug, identity: rest.identity ?? [] }, table) } : rest;

    // A COMMANDER URL FOR A CARD THAT CANNOT LEAD A DECK IS NOT A PAGE. It still renders -- the
    // React route explains why the question is wrong -- but it makes no promise a crawler should
    // index.
    const isCommanderPage = kind === "commander";
    const usable = !isCommanderPage || record.commander;
    const partners = isCommanderPage ? record.commanderPartners ?? [] : record.partners;
    // The commander list is ranked over a different pool, so its counts are a different map.
    const rarity = isCommanderPage ? record.commanderRarity : record.rarity;
    const pool = isCommanderPage ? record.commanderPool : record.pool;

    // THE TITLE MUST NOT CLAIM WHAT THE PAGE REFUSES. A `noindex` page is still shared, still read
    // aloud, and still shows its title in a tab: "what a deck led by Impact Tremors wants" is a
    // false sentence about an enchantment, and hiding it from a crawler does not make it true.
    // A BANNED CARD'S PAGE-ONLY RECORD (#1864) and a card the engine has not read have no partner list to promise; their titles say what the page is.
    const banned = record.banned === true;
    const unread = record.read?.state === "unread";
    const title = banned
      ? `${record.name} is banned in Commander — EDH Seer`
      : unread
      ? `${record.name} in Commander: our read of the card — EDH Seer`
      : !usable
      ? `${record.name} cannot lead a deck — EDH Seer`
      : isCommanderPage
      // THE CARD'S NAME, THEN THE WORDS A PLAYER SEARCHES WITH IT ("krenko commander", "impact
      // tremors synergy"). The old titles spent the space after the name on the engine's own
      // vocabulary -- "what the engine reads" -- which nobody types (review 2026-09-25).
      ? `${record.name} Commander: synergies and cards that work with it — EDH Seer`
      : `${record.name} in Commander: synergies and combos — EDH Seer`;
    // A CARD PAGE WITH A JOB AND NOTHING TO LIST explains the job, so its snippet should too.
    const job = isCommanderPage ? null : jobOf(record.roles);
    const description = banned
      ? `${record.name} is banned in Commander. How we read its printed text.`
      : unread
      ? `Our read of ${record.name}: not read yet.`
      : !usable
      ? `${record.name} cannot be a commander. The card itself has a page.`
      : job && partners.length < MIN_INDEXABLE_PARTNERS
      ? `${record.name} is ${job.noun} in Commander. How often it repeats and what it costs, as our rules read it.`
      : partners.length > 0
      ? `${partners.length} cards that work with ${record.name} in Commander, each with the reason written out.`
      : `What we read on ${record.name}: what it makes happen and what it cares about.`;

    // TOO LITTLE TO SAY, NOTHING TO INDEX. A page below the partner floor is real and reachable
    // and has no content a search result could honestly summarise, so it stays out of the index
    // rather than adding to the near-identical thin pages. The floor and its reasons live beside
    // the shard rule; `partners-core.ts` writes the same decision into the index the sitemap reads.
    //
    // ONE BINDING, READ TWICE: the `<meta name="robots">` tag and the `X-Robots-Tag` header say the
    // same thing about the same page, and writing the expression out at both call sites is how they
    // would come to disagree.
    //
    // A JOB COUNTS AS CONTENT ON A CARD PAGE (review 2026-09-25): Sol Ring has no partners by
    // design, and its page now says why. `isIndexableCard` is the same rule the build writes into
    // the sitemap, so the two stay in step. A commander page is about its partners and keeps the
    // partner floor alone.
    // A BANNED CARD IS NOT IN THE SITEMAP (it is not in the name index the sitemap reads), and a card not read yet has no content: both `noindex` (#1864).
    const indexable = !banned && !unread && usable && (isCommanderPage
      ? isIndexableCommanderPage(partners.length, record.read, record.typeLine)
      : isIndexableCard({ typeLine: record.typeLine, partners: partners.length, roles: record.roles, read: record.read, similar: record.sim?.length }));

    return new Response(injectPage(shell, {
      title,
      description,
      canonical: `${origin}/${isCommanderPage ? "commanders" : "cards"}/${slug}`,
      indexable,
      bodyHtml: cardPageHtml({ ...record, partners, rarity, pool }, slug, kind, new Date().toISOString().slice(0, 10)),
      // The same function `CardArt` renders with, so the preloaded URL is the one the app asks for.
      image: record.artCrop ? cardImageUrl(record.artCrop) ?? undefined : undefined,
      breadcrumbs: [
        { name: "EDH Seer", url: `${origin}/` },
        isCommanderPage
          ? { name: "Commanders", url: `${origin}/commanders` }
          : { name: "Cards", url: `${origin}/cards` },
        { name: record.name, url: `${origin}/${isCommanderPage ? "commanders" : "cards"}/${slug}` },
      ],
      // THE RAW SHARD RECORD, NOT THE MERGED ONE THE PROSE BLOCK GETS. `{...record, partners}`
      // above swaps in whichever list this ROUTE prints; the app wants what `loadCardPage` would
      // have returned, so that both pages read the same shape they already read and neither needs
      // to know it came from the document instead of the network.
      // THE VERSION THE RECORD CAME FROM: its `sim`/`commanderSim` are name-index positions of THAT build, so the app decodes them only against the same version.
      data: { slug, record, version },
    }), { headers: htmlHeaders(indexable) });
  } catch {
    return degraded();
  }
}
