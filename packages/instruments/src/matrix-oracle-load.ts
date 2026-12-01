/** THE CARDS THE PARTNER BUILD HOLDS, as `build-static` builds them (Mongo read-only): every card with a page, the card as the
 *  engine reads it (`docToCard` over the document), a commander-banned card tagless (#1849), and `unclaimed` (a derive
 *  diagnostic nothing reads) dropped from each row. REFUSES a corpus derived under an older DERIVE_VERSION, as build-static does.
 *  In `find({})` order. The matrix does not depend on it: a name held by two cards throws in `matrixColumns` (the partner build
 *  keeps the first by input order, and the matrix will not copy an order-dependent rule). */
import { connect, docToCard, loadConfig } from "@edh-seer/data";
import { DERIVED_COLLECTION, DERIVE_VERSION, bannedOracleIds, type CardTags } from "@edh-seer/tagger";
import { hasPage } from "@edh-seer/matcher/partners-core";
import { staleRows } from "@edh-seer/matcher/build-static-core";
import type { DeckCard } from "@edh-seer/matcher/types";
import { staleMessage } from "./matrix-oracle-core.js";

export async function loadPartnerCards(): Promise<DeckCard[]> {
  const store = await connect(loadConfig());
  try {
    const cards = (await store.cards.find({}).toArray()).filter(hasPage);
    const derived = await store.db.collection<CardTags>(DERIVED_COLLECTION).find({}).toArray();
    const stale = staleMessage(staleRows(derived as { deriveVersion?: number }[], DERIVE_VERSION).length, derived.length, DERIVE_VERSION);
    if (stale) throw new Error(stale);
    const tags = new Map(derived.map((r) => {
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
