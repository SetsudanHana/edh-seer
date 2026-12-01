/** THE CARDS THE PARTNER BUILD HOLDS, as `build-static` builds them (Mongo read-only): every card with a page, the card as the
 *  engine reads it (`docToCard` over the document), a commander-banned card tagless (#1849), and `unclaimed` (a derive
 *  diagnostic nothing reads) dropped from each row. In `find({})` order, so the partner builder's one-page-per-name rule
 *  keeps the same card; the matrix itself does not depend on this order. */
import { connect, docToCard, loadConfig } from "@edh-seer/data";
import { DERIVED_COLLECTION, bannedOracleIds, type CardTags } from "@edh-seer/tagger";
import { hasPage } from "@edh-seer/matcher/partners-core";
import type { DeckCard } from "@edh-seer/matcher/types";

export async function loadPartnerCards(): Promise<DeckCard[]> {
  const store = await connect(loadConfig());
  try {
    const cards = (await store.cards.find({}).toArray()).filter(hasPage);
    const tags = new Map((await store.db.collection<CardTags>(DERIVED_COLLECTION).find({}).toArray()).map((r) => {
      const { unclaimed: _unclaimed, ...rest } = r as CardTags & { unclaimed?: unknown };
      return [r.oracleId, rest as CardTags] as const;
    }));
    const banned = await bannedOracleIds(store.cards as never);
    return cards.map((card) => ({
      card: { ...card, ...docToCard(card) },
      tags: banned.has(card._id) ? null : tags.get(card._id) ?? null,
    })) as unknown as DeckCard[];
  } finally {
    await store.close();
  }
}
