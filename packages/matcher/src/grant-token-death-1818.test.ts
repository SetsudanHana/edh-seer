import { expect, test } from "vitest";
import { deriveCardTags, deriveInputOf } from "@edh-seer/tagger";
import type { CardTags, ClauseRecord } from "@edh-seer/tagger";
import { loadHierarchy, pairReasons } from "./index.js";
import type { DeckCard } from "./types.js";
import fixtures from "./fixtures/grant-token-death-1818.json" with { type: "json" };

/** #1818: "When this creature dies, return it to the battlefield" granted to a creature (Not Dead After All, Malakir Rebirth, Infuse with Vitality ...) does nothing for a TOKEN: CR 704.5d, "If a token is in a zone other than the battlefield, it ceases to exist." The self-return
 *  family paired through ~69 token makers (the Eldrazi Spawn and Scion makers sacrifice their tokens). A grant that also pays something else on death (Fake Your Own Death's Treasure, Kaya the Inexorable's Spirit) keeps its token pair through that part. Stored documents and clauses of the production corpus, 2026-11-28. */
type Fx = { source: Record<string, unknown> & { _id: string }; canonical: ClauseRecord[] };
const F = fixtures as unknown as Record<string, Fx>;
const tokens = (F as unknown as Record<string, Record<string, { ref: unknown; tags: CardTags }>>)["__tokens"]!;
const dc = (name: string): DeckCard => ({ card: F[name]!.source as unknown as DeckCard["card"], tags: deriveCardTags(deriveInputOf(F[name]!.source as never, name, name, F[name]!.canonical, undefined, undefined)) as CardTags });
const spawn = (): DeckCard => ({ card: { name: "Eldrazi Spawn", typeLine: "Token Creature — Eldrazi Spawn", oracleText: "", keywords: [], colors: [], manaValue: 0 }, tags: Object.values(tokens)[0]!.tags, isToken: true });
const dies = (p: DeckCard, c: string, opts = {}) => pairReasons(p, dc(c), loadHierarchy(), opts).filter((r) => r.consumer === c && r.tag.startsWith("dies"));

const PURE = ["Not Dead After All", "Malakir Rebirth // Malakir Mire", "Infuse with Vitality"];
test("the cards print the grant", () => {
  expect(String(F["Not Dead After All"]!.source.oracleText)).toContain("When this creature dies, return it to the battlefield tapped under its owner's control, then create a Wicked Role token attached to it.");
  expect(String(F["Fake Your Own Death"]!.source.oracleText)).toContain("return it to the battlefield tapped under its owner's control and you create a Treasure token.");
});

test.each(PURE)("%s: a token's death (the Eldrazi Spawn node, and its maker with the maker standing in) is no trigger of a grant that only returns the dying creature", (c) => {
  expect(dies(spawn(), c), `Spawn token -> ${c}`).toEqual([]);
  expect(dies(dc("Awakening Zone"), c, { tokensMediate: false }), `Awakening Zone -> ${c}`).toEqual([]);
});

test.each(PURE)("%s: a nontoken creature's death still pairs (Prey Upon: your fighter may die)", (c) => {
  expect(dies(dc("Prey Upon"), c).length, c).toBeGreaterThan(0);
});

test("a mixed grant keeps its token pair through the other payoff (Fake Your Own Death's Treasure)", () => {
  expect(dies(spawn(), "Fake Your Own Death").length, "Spawn token -> Fake Your Own Death").toBeGreaterThan(0);
});

// CEILING case, not a correct-by-design one: Kaya the Inexorable's grant is aimed at a NONTOKEN creature ("up to one target nontoken creature ... gains"), so no token ever carries it and its token pairs are false. They are kept here only because the gate reads the printed grant (it pays
// a Spirit too); a reader who reads the recipient would drop them, and this expectation would then change.
test("CEILING (expected to change): Kaya the Inexorable keeps its token pair although its grant never reaches a token", () => {
  expect(dies(spawn(), "Kaya the Inexorable").length).toBeGreaterThan(0);
});

// REVIEW: only a token's OWN leave (and a plain "sacrifice a token") is gated. A token or card that makes a player sacrifice ANOTHER creature (the Demon token of Rite of Belzenlok, Old Man Willow's "another creature or a token", Anje's "another creature or a Blood token") can kill a nontoken
// creature, so it keeps its pair with a pure grant.
const demon = (): DeckCard => ({ card: { name: "Demon", typeLine: "Token Creature — Demon", oracleText: "", keywords: [], colors: [], manaValue: 0 }, tags: tokens["demon-b3dc62be"]!.tags, isToken: true });
test.each(PURE)("%s still hears the Demon token that sacrifices another creature", (c) => {
  expect(dies(demon(), c).length, `Demon token -> ${c}`).toBeGreaterThan(0);
});
test.each(PURE)("%s still hears Old Man Willow ('sacrifice another creature or a token')", (c) => {
  expect(dies(dc("Old Man Willow"), c, { tokensMediate: false }).length, `Old Man Willow -> ${c}`).toBeGreaterThan(0);
});
test.each(PURE)("%s still hears Anje, Maid of Dishonor ('sacrifice another creature or a Blood token')", (c) => {
  expect(dies(dc("Anje, Maid of Dishonor"), c, { tokensMediate: false }).length, `Anje -> ${c}`).toBeGreaterThan(0);
});
