/** WHICH URLS THE SITEMAP NAMES (#1870), apart from the file system, so a test can run the real selection over fixture records.
 *  `assemble-deploy.mjs` writes what this returns; IndexNow reads that sitemap, so one list feeds both.
 *
 *  A card page is listed when its name-index entry is not `thin`, a commander page when it is not `thinCommander`. The build writes both flags
 *  from `isIndexableCard` / `isIndexableCommanderPage` (`partner-shard.ts`), the functions the edge asks of the same record for `noindex`. */

/** The entries the sitemap promises: cards without `thin`, commanders without `thinCommander`. */
export function sitemapEntries(nameIndex) {
  return {
    indexableCards: nameIndex.filter((e) => !e.thin),
    indexableCommanders: nameIndex.filter((e) => e.commander && !e.thinCommander),
  };
}

/** The letters with something to list: an empty letter page renders and is served `noindex`, so it is not promised. `rows` is `[letter, BrowseEntry[]][]`. */
export function browseLetters(rows) {
  return {
    browseCardLetters: rows.filter(([, r]) => r.length > 0).map(([l]) => l),
    browseCommanderLetters: rows.filter(([, r]) => r.some((e) => e.commander)).map(([l]) => l),
  };
}

/** Best connected first (`partners`, the symmetric candidate degree), so the page with the most to say is offered first. */
const byPartners = (a, b) => (b.partners ?? 0) - (a.partners ?? 0) || a.slug.localeCompare(b.slug);

export function sitemapUrlLists({ origin, indexableCards, indexableCommanders, browseCardLetters, browseCommanderLetters, precons }) {
  const coreUrls = [
    `${origin}/`,
    `${origin}/how-it-works`,
    `${origin}/cards`,
    `${origin}/commanders`,
    ...browseCardLetters.map((l) => `${origin}/browse/cards/${l}`),
    ...browseCommanderLetters.map((l) => `${origin}/browse/commanders/${l}`),
    ...(precons.length ? [`${origin}/precons`] : []),
  ];
  // Newest first: a new set's precons are the pages people are looking for.
  const preconUrls = [...precons].sort((a, b) => (b.releaseDate ?? "").localeCompare(a.releaseDate ?? "") || a.slug.localeCompare(b.slug))
    .map((e) => `${origin}/precons/${e.slug}`);
  const commanderUrls = [...indexableCommanders].sort(byPartners).map((e) => `${origin}/commanders/${e.slug}`);
  const cardUrls = [...indexableCards].sort(byPartners).map((e) => `${origin}/cards/${e.slug}`);
  return { coreUrls, preconUrls, commanderUrls, cardUrls };
}
