import { expect, test } from "vitest";
import { deriveCardTags, deriveInputOf } from "@edh-seer/tagger";
import type { CardTags, ClauseRecord } from "@edh-seer/tagger";
import { loadHierarchy, pairReasons } from "./index.js";
import { fodderDemandsOf } from "./partners-core.js";
import type { DeckCard } from "./types.js";
import fixtures from "./fixtures/own-token-sacrifice-1821.json" with { type: "json" };

/** #1821 (sibling of #1805): a card that sacrifices only the token copies it MADE ITSELF is no sacrifice outlet for outside fodder. "Create a token that's a copy of another target creature or artifact you control ... Sacrifice it at the beginning of the next end step" (Saheeli, the Sun's Brilliance; Kiki-Jiki,
 *  Molten Duplication) names no thing to feed it: "it" is the token the card just made. #1805 ruled that for a disjunction of types; the single-type path still read the derived `sacrifice {control: you, type: creature}` as an outlet and paired every token maker with it (`fodder:creature`). Stored documents and
 *  clauses of the production corpus, 2026-11-28. */
type Fx = { source: Record<string, unknown> & { _id: string }; canonical: ClauseRecord[] };
const F = fixtures as unknown as Record<string, Fx>;
const dc = (name: string): DeckCard => ({ card: F[name]!.source as unknown as DeckCard["card"], tags: deriveCardTags(deriveInputOf(F[name]!.source as never, name, name, F[name]!.canonical, undefined, undefined)) as CardTags });
const fodder = (p: string, c: string, opts = {}) => pairReasons(dc(p), dc(c), loadHierarchy(), opts).filter((r) => r.producer === p && r.consumer === c && r.tag.startsWith("fodder:")).map((r) => r.tag);

test("the cards print the sacrifice", () => {
  expect(String(F["Saheeli, the Sun's Brilliance"]!.source.oracleText)).toContain("Sacrifice it at the beginning of the next end step.");
  expect(String(F["Ashnod's Altar"]!.source.oracleText)).toBe("Sacrifice a creature: Add {C}{C}.");
});

test.each(["Saheeli, the Sun's Brilliance", "Kiki-Jiki, Mirror Breaker", "Molten Duplication"])("%s: its own token copy is no outlet, so Harried Dronesmith and Cut In are no fodder for it", (c) => {
  for (const p of ["Harried Dronesmith", "Cut In"]) for (const opts of [{}, { tokensMediate: false }]) expect(fodder(p, c, opts), `${p} -> ${c} ${JSON.stringify(opts)}`).toEqual([]);
});

test.each(["Ashnod's Altar", "Viscera Seer"])("a real sacrifice outlet (%s) still takes Harried Dronesmith's Thopter as fodder", (c) => {
  expect(fodder("Harried Dronesmith", c, { tokensMediate: false })).toContain("fodder:creature");
});

// THE CARD PAGE ASKS FOR NOTHING EITHER (`fodderDemandsOf`, the page's demand keys): a card that sacrifices only its own copies demands no fodder, a real outlet still does.
test.each(["Kiki-Jiki, Mirror Breaker", "Molten Duplication", "Saheeli, the Sun's Brilliance"])("%s demands no fodder key (its sacrifice is its own token copy)", (c) => {
  expect(fodderDemandsOf(dc(c)).map((k) => k.key), c).toEqual([]);
});
test("Viscera Seer still demands fodder|-|creature|-", () => {
  expect(fodderDemandsOf(dc("Viscera Seer")).map((k) => k.key)).toEqual(["fodder|-|creature|-"]);
  expect(fodderDemandsOf(dc("Ashnod's Altar")).map((k) => k.key)).toEqual(["fodder|-|creature|-"]);
});
