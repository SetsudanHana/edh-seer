import { expect, test } from "vitest";
import { deriveCardTags, deriveInputOf } from "@edh-seer/tagger";
import type { CardTags, ClauseRecord } from "@edh-seer/tagger";
import { loadHierarchy, pairReasons } from "./index.js";
import type { DeckCard } from "./types.js";
import fixtures from "./fixtures/tiered-orphans-1835.json" with { type: "json" };

/** #1835 (found in the #1818 review): Vincent's Limit Break stores its three Tiered mode lines ("Galian Beast — {0} — 3/2", "Death Gigas", "Hellmasker") as `triggered` clauses with no trigger. Derive handed each the nearest earlier triggered clause's trigger as if it were a mode header (#846),
 *  and the nearest earlier one is the QUOTED grant "When this creature dies, return it ..." (clause 3), so the three modes derived as `dies` abilities of the card itself, with no grantedBy and no effect, and paired with every death, token deaths included. Stored documents and clauses of the
 *  production corpus, 2026-11-29. */
type Fx = { source: Record<string, unknown> & { _id: string }; canonical: ClauseRecord[] };
const F = fixtures as unknown as Record<string, Fx>;
const tokens = (F as unknown as Record<string, Record<string, { ref: { typeLine: string }; tags: CardTags }>>)["__tokens"]!;
const dc = (name: string): DeckCard => ({ card: F[name]!.source as unknown as DeckCard["card"], tags: deriveCardTags(deriveInputOf(F[name]!.source as never, name, name, F[name]!.canonical, undefined, undefined)) as CardTags });
const node = (k: string): DeckCard => ({ card: { name: `Token ${k}`, typeLine: tokens[k]!.ref.typeLine, oracleText: "", keywords: [], colors: [], manaValue: 0 }, tags: tokens[k]!.tags, isToken: true });
const dies = (p: DeckCard, c: string, opts = {}) => pairReasons(p, dc(c), loadHierarchy(), opts).filter((r) => r.consumer === c && r.tag.startsWith("dies"));

test("the card prints the tier lines and the grant", () => {
  expect(String(F["Vincent's Limit Break"]!.source.oracleText)).toContain("• Galian Beast — {0} — 3/2.");
  expect(String(F["Vincent's Limit Break"]!.source.oracleText)).toContain('gains "When this creature dies, return it to the battlefield tapped under its owner\'s control"');
});

test("Vincent's Limit Break derives no orphan dies: every dies trigger it has is the grant's own", () => {
  const dieAbilities = dc("Vincent's Limit Break").tags!.abilities.filter((a) => a.trigger?.verbs.includes("dies"));
  expect(dieAbilities.length, "the real grant").toBeGreaterThan(0);
  for (const a of dieAbilities) expect(a.grantedBy, `a dies ability of clause ${a.clause}`).toBeDefined();
});

test("Vincent's real grant still derives (the return of the dying creature) and keeps its effect", () => {
  const grant = dc("Vincent's Limit Break").tags!.abilities.filter((a) => a.grantedBy !== undefined && a.trigger?.verbs.includes("dies"));
  expect(grant.map((a) => a.effect.kind)).toContain("graveyard-recursion");
});

test.each(["spawn", "dragonspirit"])("the %s token gives Vincent's Limit Break no dies:creature pair (the grant is the bare return, gated like the #1818 family; the orphans are gone)", (k) => {
  expect(dies(node(k), "Vincent's Limit Break").filter((r) => r.tag === "dies:creature"), k).toEqual([]);
});

// The Demon token makes you sacrifice ANOTHER creature (#1818 review: it can be a nontoken one), so it keeps its pair, and now only through the real grant, never through an orphan.
test("the demon token keeps its pair with Vincent's Limit Break only through the real grant", () => {
  const vincent = dc("Vincent's Limit Break");
  const rs = pairReasons(node("demon"), vincent, loadHierarchy(), {}).filter((r) => r.consumer === "Vincent's Limit Break" && r.tag === "dies:creature");
  expect(rs.length).toBeGreaterThan(0);
  for (const r of rs) expect(vincent.tags!.abilities[r.consumerAbility as number]!.grantedBy, `ability ${r.consumerAbility}`).toBeDefined();
});

// Pins the NON-skip of spell-shaped mode clauses: Cloud's Limit Break's modes are filed as `spell` clauses (not trigger-less `triggered`), so the Tiered skip never touches them; this passes at base too and guards against the skip widening.
test("Cloud's Limit Break: spell-shaped Tiered modes stay spell abilities and derive no triggered ability", () => {
  expect(String(F["Cloud's Limit Break"]!.source.oracleText)).toContain("• Cross-Slash — {0} — Destroy target tapped creature.");
  expect(dc("Cloud's Limit Break").tags!.abilities.filter((a) => a.kind === "triggered" && a.trigger !== undefined)).toEqual([]);
});
