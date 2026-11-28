import { expect, test } from "vitest";
import { deriveCardTags, deriveInputOf, grammarClauseRecords } from "@edh-seer/tagger";
import type { CardTags, ClauseRecord } from "@edh-seer/tagger";
import { loadHierarchy, pairReasons } from "./index.js";
import type { DeckCard } from "./types.js";
import fixtures from "./fixtures/tri-type-token-1822.json" with { type: "json" };

/** #1822: Hammer of Purphoros's "Create a 3/3 colorless Golem enchantment artifact creature token" stored allTypes [enchantment, artifact]: the compound-type reader took the first TWO adjacent card types and lost `creature`, so #1813's `makesConjunction` (a made token counts for "artifact creatures" only if its emit's
 *  allTypes holds every member) refused it and the Golem fed no count of artifact creatures. A token of THREE types is all three. Stored documents and clauses of the production corpus, 2026-11-28; the census of the corpus finds this one card. */
type Fx = { source: Record<string, unknown> & { _id: string }; canonical: ClauseRecord[] | null };
const F = fixtures as unknown as Record<string, Fx>;
const dc = (name: string): DeckCard => {
  const src = F[name]!.source;
  const g = F[name]!.canonical === null || F[name]!.canonical!.length === 0 ? grammarClauseRecords(src as never) : undefined;
  return { card: src as unknown as DeckCard["card"], tags: deriveCardTags(deriveInputOf(src as never, name, name, g ? g.records : F[name]!.canonical!, undefined, g?.readings)) as CardTags };
};
const tokens = (name: string) => dc(name).tags!.abilities.flatMap((a) => (a.emits ?? []).filter((e) => e.verb === "create-token").map((e) => e.subject));
const tags = (p: string, c: string, opts = {}) => pairReasons(dc(p), dc(c), loadHierarchy(), opts).filter((r) => r.producer === p && r.consumer === c).map((r) => r.tag);

test("the card prints a three-type token", () => {
  expect(String(F["Hammer of Purphoros"]!.source.oracleText)).toContain("Create a 3/3 colorless Golem enchantment artifact creature token.");
});

test("Hammer of Purphoros's token is an enchantment AND an artifact AND a creature", () => {
  const t = tokens("Hammer of Purphoros");
  expect(t.length).toBeGreaterThan(0);
  for (const s of t) expect([...(s.allTypes ?? [])].sort()).toEqual(["artifact", "creature", "enchantment"]);
});

test.each(["Collective Drone", "Robobrain War Mind", "Battle of Wolf 359", "Collation Trimatrix"])("the Golem feeds %s's count of artifact creatures", (c) => {
  for (const opts of [{}, { tokensMediate: false }]) expect(tags("Hammer of Purphoros", c, opts), `Hammer -> ${c} ${JSON.stringify(opts)}`).toContain("scales:artifact+creature");
});

test("a two-type token is unchanged: Harried Dronesmith's Thopter is [artifact, creature], and still feeds the count; Sol Ring makes none", () => {
  for (const s of tokens("Harried Dronesmith")) expect([...(s.allTypes ?? [])].sort()).toEqual(["artifact", "creature"]);
  expect(tags("Harried Dronesmith", "Collective Drone", { tokensMediate: false })).toContain("scales:artifact+creature");
  expect(tags("Sol Ring", "Collective Drone").filter((t) => t.includes("artifact+creature"))).toEqual([]);
});
