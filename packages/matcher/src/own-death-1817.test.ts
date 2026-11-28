import { expect, test } from "vitest";
import { deriveCardTags, deriveInputOf } from "@edh-seer/tagger";
import type { CardTags, ClauseRecord } from "@edh-seer/tagger";
import { loadHierarchy, pairReasons } from "./index.js";
import type { DeckCard } from "./types.js";
import fixtures from "./fixtures/own-death-1817.json" with { type: "json" };

/** #1817 (owner ruling 2026-11-28): a creature of yours that fights or damages itself may die, conditional like #1734's opponent side (weighed 0.5). Self-Destruct ("X damage to itself") now feeds Not Dead After All's "When this creature dies, return it": it paired to nothing. Stored documents and clauses of the production corpus, 2026-11-28. */
type Fx = { source: Record<string, unknown> & { _id: string }; canonical: ClauseRecord[] };
const F = fixtures as unknown as Record<string, Fx>;
const dc = (name: string): DeckCard => ({ card: F[name]!.source as unknown as DeckCard["card"], tags: deriveCardTags(deriveInputOf(F[name]!.source as never, name, name, F[name]!.canonical, undefined, undefined)) as CardTags });
const reasons = (p: string, c: string, opts = {}) => pairReasons(dc(p), dc(c), loadHierarchy(), opts).filter((r) => r.producer === p && r.consumer === c);

test.each(["Self-Destruct", "Prey Upon", "Prizefight", "Pounce", "Grim Contest"])("%s feeds Not Dead After All's 'when this creature dies' with a conditional reason (0.5)", (p) => {
  const r = reasons(p, "Not Dead After All").filter((x) => x.tag.startsWith("dies"));
  expect(r.length, p).toBeGreaterThan(0);
  for (const x of r) { expect(x.conditional, p).toBe(true); expect(x.strength, p).toBe(0.5); }
});

test("a one-sided bite (Rabid Bite) damages nothing of yours: no pair with the death of your creature", () => {
  expect(reasons("Rabid Bite", "Not Dead After All").filter((x) => x.tag.startsWith("dies"))).toEqual([]);
});

// REVIEW (owner 2026-11-28): a damage redirection kills nothing by itself.
test("Empyrial Archangel's 'all damage that would be dealt to you is dealt to this creature instead' feeds no death payoff (Blood Artist)", () => {
  expect(reasons("Empyrial Archangel", "Blood Artist").filter((x) => x.tag.startsWith("dies"))).toEqual([]);
});
