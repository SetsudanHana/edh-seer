/** WHAT IS READ OFF A CARD ALONE, KEPT PER CARD OBJECT (SPEED, #1993): the pair plays the same deck twice and a caller may play it again, and the readers of printed words are slow. `read` may look at nothing but the card.
 *  The rule is `planKept`'s and `trustedCard`'s: what is kept is good while the card's `tags` and `card` are the same two objects; a card whose either was replaced is read anew, and neither is ever written to in place. Weak: it goes with the deck. What is given out is shared, so nobody writes to it.
 *  Pure and browser-safe. */
import type { DeckCard } from "../../types.js";

export function perCard<T>(read: (dc: DeckCard) => T): (dc: DeckCard) => T {
  const memo = new WeakMap<DeckCard, { tags: DeckCard["tags"]; card: DeckCard["card"]; out: T }>();
  return (dc) => {
    let m = memo.get(dc);
    if (m === undefined || m.tags !== dc.tags || m.card !== dc.card) { m = { tags: dc.tags, card: dc.card, out: read(dc) }; memo.set(dc, m); }
    return m.out;
  };
}
