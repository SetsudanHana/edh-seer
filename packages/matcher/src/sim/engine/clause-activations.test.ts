/** ACTIVATED CLAUSES IN THE PLAN (the "activations run" unit, T1, #1993). Real rows from Mongo at DERIVE 637 (`__fixtures__/activation-cards.json`, 2026-12-21), oracle text as stored. A read-complete activated unit is in the plan when the engine can pay every part of its cost
 *  (mana, {T}, the sacrifice of itself; what it pays beside them is `extra-cost.test.ts`'s), can honour every limit and can run every step; each other unit keeps a reason of its own. */
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import type { Unit } from "@edh-seer/tagger/schema";
import type { DeckCard } from "../../types.js";
import { FETCHLAND_KEPT, planCard, type ClausePlan } from "./clause-plan.js";
import { NOTHING_DIES } from "./half-card.js";
import { compileClausesDetailed } from "./clauses.js";
import { compileDefs } from "./compile.js";

const fx = JSON.parse(readFileSync(new URL("./__fixtures__/activation-cards.json", import.meta.url), "utf8")) as Record<string, unknown>;
const real = (n: string): DeckCard => structuredClone(fx[n]) as DeckCard;
/** The card with one unit changed: SYNTHETIC, for a shape no card of the fixture prints. */
const edited = (n: string, clause: number, edit: (u: Unit) => Unit): DeckCard => { const d = real(n); return { ...d, tags: { ...d.tags!, units: d.tags!.units!.map((u) => (u.clause === clause ? edit(u) : u)) } }; };
const plan = (dc: DeckCard): ClausePlan => planCard(dc, false, undefined, NOTHING_DIES);
const ids = (p: ClausePlan): number[] => p.run.map((d) => d.clause);

describe("an activation the engine can pay, limit and run is in the plan", () => {
  test("Wayfarer's Bauble: {2}, {T}, sacrifice itself: clause 1 runs, and says what its activation needs", () => {
    const p = plan(real("Wayfarer's Bauble"));
    expect(p.refusal).toBeUndefined();
    expect(ids(p)).toEqual([1]);
    expect(p.run[0]!.activation).toEqual({ mana: "{2}", tap: true, sacrificeSelf: true, landsPut: 1 });
  });
  test.each([
    ["Bonders' Enclave", 2, { mana: "{3}", tap: true, sacrificeSelf: false, landsPut: 0, gate: { need: 1, nouns: ["creature"], minPower: 4 } }],
    ["Spectral Sailor", 3, { mana: "{3}{U}", tap: false, sacrificeSelf: false, landsPut: 0 }],
    ["Merfolk Looter", 1, { tap: true, sacrificeSelf: false, landsPut: 0 }],
    ["Intrepid Tenderfoot", 1, { mana: "{3}", tap: false, sacrificeSelf: false, landsPut: 0, timing: "sorcery" }],
    ["Greed", 1, { mana: "{B}", tap: false, sacrificeSelf: false, landsPut: 0, extra: { life: 2 } }],
    ["Doom Whisperer", 2, { tap: false, sacrificeSelf: false, landsPut: 0, extra: { life: 2 } }],
  ])("%s: clause %i", (n, clause, activation) => {
    const p = plan(real(n));
    expect(ids(p)).toEqual([clause]);
    expect(p.run[0]!.activation).toEqual(activation);
  });
  test("the fact the pilot declines on: Mind Stone gives up a source and puts no land, a Panorama puts one, Burnished Hart two; all three are in the plan (the decline is the pilot's)", () => {
    const facts = (n: string): unknown => { const a = plan(real(n)).run[0]!.activation!; return [a.sacrificeSelf, a.landsPut]; };
    expect(facts("Mind Stone")).toEqual([true, 0]);
    expect(facts("Naya Panorama")).toEqual([true, 1]);
    expect(facts("Burnished Hart")).toEqual([true, 2]);
  });
  test("Sakura-Tribe Elder runs its clause", () => {
    const p = plan(real("Sakura-Tribe Elder"));
    expect(ids(p)).toEqual([1]);
  });
  test("SYNTHETIC: a per-turn count and your-turn timing are carried (no card of the corpus that runs prints a count)", () => {
    const p = plan(edited("Spectral Sailor", 3, (u) => ({ ...u, limits: { perTurn: 1, timing: "your-turn" } })));
    expect(p.run[0]!.activation).toMatchObject({ perTurn: 1, timing: "your-turn" });
  });
  test("a mana ability stays the mana path's: it is skipped as `mana` and is never in the plan", () => {
    expect(compileClausesDetailed(real("Mind Stone")).skipped).toMatchObject([{ clause: 1, class: "mana" }]);
  });
});

describe("everything else is refused, each with its own reason", () => {
  test.each([
    ["War Room", 2, "action: pay other"],
    ["Endless Atlas", 1, "limits: if same-name (engine)"],
    ["Augur il-Vec", 2, "limits: timing upkeep (engine)"],
  ])("%s clause %i: %s", (n, clause, reason) => {
    const p = plan(real(n));
    expect(p.run).toEqual([]);
    expect(p.reasons.get(clause)).toBe(reason);
  });
  const with_ = (edit: (u: Unit) => Unit): string | undefined => { const p = plan(edited("Spectral Sailor", 3, edit)); expect(p.run).toEqual([]); return p.reasons.get(3); };
  const self = [{ amount: "1", subject: { self: true as const } }], other = [{ amount: "1", subject: { control: "you" as const, token: null, type: "creature" } }];
  test("SYNTHETIC: a fetchland that pays life too is still the land path's, not `pay life`", () => {
    expect(plan(edited("Evolving Wilds", 1, (u) => ({ ...u, cost: { ...u.cost, life: "1" } }))).reasons.get(1)).toBe(FETCHLAND_KEPT);
  });
  test("SYNTHETIC costs: no mana, no tap and no self-sacrifice is a free loop, {0} and an absent cost too", () => {
    expect(with_((u) => ({ ...u, cost: {} }))).toBe("cost: free (no mana, no tap, no self-sacrifice)");
    expect(with_((u) => ({ ...u, cost: { mana: "{0}" } }))).toBe("cost: free (no mana, no tap, no self-sacrifice)");
    expect(with_(({ cost: _c, ...u }) => u)).toBe("cost: free (no mana, no tap, no self-sacrifice)");
  });
  test("SYNTHETIC costs: a part the engine does not pay is named, whatever else the cost holds", () => {
    expect(with_((u) => ({ ...u, cost: { mana: "{X}{U}", tap: true } }))).toBe("action: pay mana {X}");
    expect(with_((u) => ({ ...u, cost: { mana: "{S}" } }))).toBe("action: pay mana {S}");
    expect(with_((u) => ({ ...u, cost: { mana: "{1}", untap: true } }))).toBe("action: pay untap");
    expect(with_((u) => ({ ...u, cost: { loyalty: "-X" }, limits: { loyalty: true } }))).toBe("action: pay loyalty");
    expect(with_((u) => ({ ...u, cost: { loyalty: "+1" }, limits: { loyalty: true } }))).toBe("loyalty: it never has that much");
    expect(with_((u) => ({ ...u, cost: { mana: "{1}", sacrifice: [{ ...other[0]!, amount: "X" }] } }))).toBe("action: pay sacrifice");
    expect(with_((u) => ({ ...u, cost: { mana: "{1}", sacrifice: self, discard: other } }))).toBe("action: pay discard");
    expect(with_((u) => ({ ...u, cost: { mana: "{1}", removeCounter: self } }))).toBe("action: pay remove-counter");
  });
  test("a hybrid or Phyrexian symbol is paid as the mana checker reads it for a spell: SYNTHETIC", () => {
    expect(ids(plan(edited("Spectral Sailor", 3, (u) => ({ ...u, cost: { mana: "{1}{W/U}{U/P}{2/U}" } }))))).toEqual([3]);
  });
  test.each([["Urza's Blueprints", "keyword: echo"], ["Survivor of the Unseen", "keyword: cumulative upkeep"], ["Rejuvenation Chamber", "keyword: fading"]])("%s: an upkeep the engine does not charge would make its ability free for ever: %s", (n, reason) => {
    const p = plan(real(n));
    expect(p.run).toEqual([]);
    expect(p.refusal).toBe(reason);
  });
  test("SYNTHETIC: vanishing is refused like fading; the keyword alone, on a card with no activation in the plan, says nothing", () => {
    const keyed = (n: string): DeckCard => { const d = real(n); return { ...d, card: { ...d.card, keywords: ["Vanishing"] } } as DeckCard; };
    expect(plan(keyed("Merfolk Looter")).refusal).toBe("keyword: vanishing");
    expect([...plan(keyed("Endless Atlas")).reasons.values()].some((r) => r.startsWith("keyword:"))).toBe(false);
  });
  test("Radioactive Spider: 'a Spider Hero card' is one card with both subtypes, and the filter reads its list as either; refused. A Panorama's list is joined with commas and 'or', and runs", () => {
    const p = plan(real("Radioactive Spider"));
    expect(p.run).toEqual([]);
    expect([...p.reasons.values()]).toContain("filter: subtypes named together");
    expect(ids(plan(real("Naya Panorama")))).toEqual([2]);
  });
  test("Evolving Wilds: a fetchland's crack is the land path's, so it registers no clause activation; the same lands are the ones that compile a fetch activation", () => {
    const p = plan(real("Evolving Wilds"));
    expect(p.run).toEqual([]);
    expect(p.reasons.get(1)).toBe(FETCHLAND_KEPT);
    const names = ["Evolving Wilds", "Naya Panorama", "Bonders' Enclave", "War Room", "Wayfarer's Bauble"], deck = names.map(real);
    const defs = compileDefs(deck, names, false, { gateDeck: deck, cheapest: 1, vanillaUnread: true, landColours: undefined }, { cards: [], slots: [] });
    for (const n of names) expect([...plan(real(n)).reasons.values()].includes(FETCHLAND_KEPT), n).toBe(defs.of.get(n)!.activated.length > 0);
  });
  test("the trigger limits stay refused: SYNTHETIC, a once-a-turn trigger", () => {
    const d = edited("Merfolk Looter", 1, ({ cost: _c, ...u }) => ({ ...u, kind: "triggered", trigger: { events: ["enters"], self: true, actor: "you", oncePerTurn: true } }));
    expect(plan(d).reasons.get(1)).toBe("limits: once-per-turn (engine)");
  });
});
