/** WHICH CARDS `derive-corpus` DERIVES (Mongo filter). Commander-legal and commander-BANNED cards
 *  (#1849: a banned card that is legal in another format still gets a card page, which needs a read
 *  state; the grammar-only pass derives it from printed text, and its bought clause record, if any, is
 *  derived by the clause-doc loop), plus unreleased spoiler cards (owner 2026-10-25): Scryfall marks those `not_legal` in every format until release, but they
 *  are previewed -- derived, paged, playable -- so `upcoming` is taken as legal here.
 *
 *  ONLY derive-corpus WIDENS. `normalize-corpus` spends money and `role-ratchet`, `dropped-clauses`
 *  and `gen-rate-stats` are ratchets whose populations must stay stable; they keep the raw
 *  `legalities.commander: "legal"` filter on purpose (a banned card is in none of them, and buys nothing). */
export const deriveScopeFilter = (): Record<string, unknown> => ({
  $or: [{ "legalities.commander": { $in: ["legal", "banned"] } }, { upcoming: { $exists: true } }],
});
