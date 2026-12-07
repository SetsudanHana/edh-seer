import type { DeckRead } from "./deck-read.js";

/** The deck read of SYN-PAIR (`mana-pair-fixture.ts`, made by `packages/instruments/src/mana-pair-fixture-gen.ts`), built from the synthetic deck's own cards: the 34 Forests and 12 two-mana rocks carry hand-built mana tags (read),
 *  the 53 three-mana creatures carry none (unread, vanilla under the preset). No model-read card: the deck has none. Names are the generator's (`Forest 0`, `Stone 0`, `Ogre 0`, ...), one copy each. */
const names = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => ({ name: `${prefix} ${i}`, copies: 1 }));
export const MANA_PAIR_FIXTURE_READ: DeckRead = {
  counts: { "grammar-read": 46, "model-read": 0, unread: 53 },
  names: { "grammar-read": [...names("Forest", 34), ...names("Stone", 12)], "model-read": [], unread: names("Ogre", 53) },
  missing: [],
};
