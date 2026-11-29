/** WHICH CARDS `derive-corpus` DERIVES (Mongo filter). Commander-legal and commander-BANNED cards
 *  (#1849: a banned card that is legal in another format still gets a card page, which needs a read
 *  state; the grammar-only pass derives it from printed text, and its bought clause record, if any, is
 *  derived by the clause-doc loop), plus unreleased spoiler cards (owner 2026-10-25): Scryfall marks those `not_legal` in every format until release, but they
 *  are previewed -- derived, paged, playable -- so `upcoming` is taken as legal here.
 *
 *  ONLY derive-corpus WIDENS, and a banned card is derived for its CARD PAGE ALONE (#1849). Every corpus
 *  statistic or generator (theme-stats, rate-stats, quality weights, answer pool, the static partner /
 *  similar / event indexes) keeps its pre-#1849 population by calling `notBannedFilter` (over `cards`) or
 *  `withoutBanned` + `bannedOracleIds` (over derived rows, which carry no legality). A reader that reaches a
 *  card by id (a page, a deck list, whose banned cards the legality check reports) needs neither.
 *  `normalize-corpus` spends money and `role-ratchet` / `dropped-clauses` are ratchets: they keep the raw
 *  `legalities.commander: "legal"` filter on purpose. */
export const deriveScopeFilter = (): Record<string, unknown> => ({
  $or: [{ "legalities.commander": { $in: ["legal", "banned"] } }, { upcoming: { $exists: true } }],
});

/** For a Mongo query over `cards`: every card that is not commander-banned. A statistic or generator that walks
 *  `cards` calls this so the banned cards derive-corpus now derives (#1849) stay out of its population. */
export const notBannedFilter = (): Record<string, unknown> => ({ "legalities.commander": { $ne: "banned" } });

/** The oracle ids of the commander-banned cards. A derived row carries no legality, so a statistic that walks
 *  `cardTagsDerived` takes this set to `withoutBanned`. */
export async function bannedOracleIds(cards: { find(filter: never, options?: never): AsyncIterable<{ _id: unknown }> }): Promise<Set<string>> {
  const out = new Set<string>();
  for await (const c of cards.find({ "legalities.commander": "banned" } as never)) out.add(String(c._id));
  return out;
}

/** The rows of a corpus statistic, less the banned cards' rows. */
export const withoutBanned = <T extends { oracleId: string }>(rows: readonly T[], banned: ReadonlySet<string>): T[] =>
  rows.filter((r) => !banned.has(r.oracleId));
