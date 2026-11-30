/** Plain `.mjs` for the same reason as `sw-template.mjs`: `assemble-deploy.mjs` runs it with bare `node`. This declaration lets a test import the very functions the deploy uses. */
export interface SitemapIndexEntry { slug: string; name?: string; commander?: boolean; partners?: number; thin?: true; thinCommander?: true }
export function sitemapEntries<E extends SitemapIndexEntry>(nameIndex: readonly E[]): { indexableCards: E[]; indexableCommanders: E[] };
export function browseLetters(rows: readonly (readonly [string, readonly { commander?: boolean }[]])[]): { browseCardLetters: string[]; browseCommanderLetters: string[] };
export function sitemapUrlLists<E extends SitemapIndexEntry>(input: {
  origin: string; indexableCards: readonly E[]; indexableCommanders: readonly E[];
  browseCardLetters: readonly string[]; browseCommanderLetters: readonly string[];
  precons: readonly { slug: string; releaseDate?: string }[];
}): { coreUrls: string[]; preconUrls: string[]; commanderUrls: string[]; cardUrls: string[] };
