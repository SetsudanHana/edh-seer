/** ACTIVATED CLAUSES IN THE PLAN (the "activations run" unit, T1, #1993), behind `activations`. Real rows from Mongo at DERIVE 637 (`__fixtures__/activation-cards.json`, 2026-12-21), oracle text as stored. A read-complete activated unit is in the plan when the engine can pay every part of its cost
 *  (mana, {T}, the sacrifice of itself), can honour every limit and can run every step; each other unit keeps a reason of its own. Nothing PLAYS an activation yet (T3, T4). */
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import type { Unit } from "@edh-seer/tagger/schema";
import type { DeckCard } from "../../types.js";
import { FETCHLAND_KEPT, planCard, type ClausePlan } from "./clause-plan.js";
import { compileClausesDetailed } from "./clauses.js";
import { compileDefs } from "./compile.js";
import { answerNames } from "../held-answers.js";
import { simulateLegacy, type LegacyOptions } from "./legacy.js";

const fx = JSON.parse(readFileSync(new URL("./__fixtures__/activation-cards.json", import.meta.url), "utf8")) as Record<string, unknown>;
const real = (n: string): DeckCard => structuredClone(fx[n]) as DeckCard;
/** The card with one unit changed: SYNTHETIC, for a shape no card of the fixture prints. */
const edited = (n: string, clause: number, edit: (u: Unit) => Unit): DeckCard => { const d = real(n); return { ...d, tags: { ...d.tags!, units: d.tags!.units!.map((u) => (u.clause === clause ? edit(u) : u)) } }; };
const on = (dc: DeckCard): ClausePlan => planCard(dc, false, undefined, true);
const off = (dc: DeckCard): ClausePlan => planCard(dc, false);
const ids = (p: ClausePlan): number[] => p.run.map((d) => d.clause);

describe("an activation the engine can pay, limit and run is in the plan", () => {
  test("Wayfarer's Bauble: {2}, {T}, sacrifice itself: clause 1 runs, and says what its activation needs", () => {
    const p = on(real("Wayfarer's Bauble"));
    expect(p.refusal).toBeUndefined();
    expect(ids(p)).toEqual([1]);
    expect(p.run[0]!.activation).toEqual({ mana: "{2}", tap: true, sacrificeSelf: true, landsPut: 1 });
  });
  test.each([
    ["Bonders' Enclave", 2, { mana: "{3}", tap: true, sacrificeSelf: false, landsPut: 0, gate: { need: 1, nouns: ["creature"], minPower: 4 } }],
    ["Spectral Sailor", 3, { mana: "{3}{U}", tap: false, sacrificeSelf: false, landsPut: 0 }],
    ["Merfolk Looter", 1, { tap: true, sacrificeSelf: false, landsPut: 0 }],
    ["Intrepid Tenderfoot", 1, { mana: "{3}", tap: false, sacrificeSelf: false, landsPut: 0, timing: "sorcery" }],
  ])("%s: clause %i", (n, clause, activation) => {
    const p = on(real(n));
    expect(ids(p)).toEqual([clause]);
    expect(p.run[0]!.activation).toEqual(activation);
  });
  test("the fact the pilot declines on: Mind Stone gives up a source and puts no land, a Panorama puts one, Burnished Hart two; all three are in the plan (the decline is the pilot's)", () => {
    const facts = (n: string): unknown => { const a = on(real(n)).run[0]!.activation!; return [a.sacrificeSelf, a.landsPut]; };
    expect(facts("Mind Stone")).toEqual([true, 0]);
    expect(facts("Naya Panorama")).toEqual([true, 1]);
    expect(facts("Burnished Hart")).toEqual([true, 2]);
  });
  test("Sakura-Tribe Elder runs its clause, and the old fetch branch is not live beside it", () => {
    const p = on(real("Sakura-Tribe Elder"));
    expect(ids(p)).toEqual([1]);
    expect(p.legacyFetch).toBeUndefined();
  });
  test("SYNTHETIC: a per-turn count and your-turn timing are carried (no card of the corpus that runs prints a count)", () => {
    const p = on(edited("Spectral Sailor", 3, (u) => ({ ...u, limits: { perTurn: 1, timing: "your-turn" } })));
    expect(p.run[0]!.activation).toMatchObject({ perTurn: 1, timing: "your-turn" });
  });
  test("a mana ability stays the mana path's: it is skipped as `mana` and is never in the plan", () => {
    expect(compileClausesDetailed(real("Mind Stone"), true).skipped).toMatchObject([{ clause: 1, class: "mana" }]);
  });
});

describe("everything else is refused, each with its own reason", () => {
  test.each([
    ["War Room", 2, "action: pay other"],
    ["Greed", 1, "action: pay life"],
    ["Endless Atlas", 1, "limits: if same-name (engine)"],
    ["Augur il-Vec", 2, "limits: timing upkeep (engine)"],
    ["Doom Whisperer", 2, "action: pay life"],
  ])("%s clause %i: %s", (n, clause, reason) => {
    const p = on(real(n));
    expect(p.run).toEqual([]);
    expect(p.reasons.get(clause)).toBe(reason);
  });
  const with_ = (edit: (u: Unit) => Unit): string | undefined => { const p = on(edited("Spectral Sailor", 3, edit)); expect(p.run).toEqual([]); return p.reasons.get(3); };
  const self = [{ amount: "1", subject: { self: true as const } }], other = [{ amount: "1", subject: { control: "you" as const, token: null, type: "creature" } }];
  test("SYNTHETIC: a fetchland that pays life too is still the land path's, not `pay life`", () => {
    expect(on(edited("Evolving Wilds", 1, (u) => ({ ...u, cost: { ...u.cost, life: "1" } }))).reasons.get(1)).toBe(FETCHLAND_KEPT);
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
    expect(with_((u) => ({ ...u, cost: { loyalty: "+1" }, limits: { loyalty: true } }))).toBe("action: pay loyalty");
    expect(with_((u) => ({ ...u, cost: { mana: "{1}", sacrifice: other } }))).toBe("action: pay sacrifice");
    expect(with_((u) => ({ ...u, cost: { mana: "{1}", sacrifice: self, discard: other } }))).toBe("action: pay discard");
    expect(with_((u) => ({ ...u, cost: { mana: "{1}", removeCounter: self } }))).toBe("action: pay remove-counter");
  });
  test("a hybrid or Phyrexian symbol is paid as the mana checker reads it for a spell: SYNTHETIC", () => {
    expect(ids(on(edited("Spectral Sailor", 3, (u) => ({ ...u, cost: { mana: "{1}{W/U}{U/P}{2/U}" } }))))).toEqual([3]);
  });
  test.each([["Urza's Blueprints", "keyword: echo"], ["Survivor of the Unseen", "keyword: cumulative upkeep"], ["Rejuvenation Chamber", "keyword: fading"]])("%s: an upkeep the engine does not charge would make its ability free for ever: %s; off, the keyword is not the reason", (n, reason) => {
    const p = on(real(n));
    expect(p.run).toEqual([]);
    expect(p.refusal).toBe(reason);
    expect([...off(real(n)).reasons.values()].some((r) => r.startsWith("keyword:"))).toBe(false);
  });
  test("SYNTHETIC: vanishing is refused like fading; the keyword alone, on a card with no activation in the plan, says nothing", () => {
    const keyed = (n: string): DeckCard => { const d = real(n); return { ...d, card: { ...d.card, keywords: ["Vanishing"] } } as DeckCard; };
    expect(on(keyed("Merfolk Looter")).refusal).toBe("keyword: vanishing");
    expect([...on(keyed("Greed")).reasons.values()].some((r) => r.startsWith("keyword:"))).toBe(false);
  });
  test("Radioactive Spider: 'a Spider Hero card' is one card with both subtypes, and the filter reads its list as either; refused. A Panorama's list is joined with commas and 'or', and runs", () => {
    const p = on(real("Radioactive Spider"));
    expect(p.run).toEqual([]);
    expect([...p.reasons.values()]).toContain("filter: subtypes named together");
    expect(ids(on(real("Naya Panorama")))).toEqual([2]);
  });
  test("Evolving Wilds: a fetchland's crack is the land path's, so it registers no clause activation; the same lands are the ones that compile a fetch activation", () => {
    const p = on(real("Evolving Wilds"));
    expect(p.run).toEqual([]);
    expect(p.reasons.get(1)).toBe(FETCHLAND_KEPT);
    const names = ["Evolving Wilds", "Naya Panorama", "Bonders' Enclave", "War Room", "Wayfarer's Bauble"], deck = names.map(real);
    const defs = compileDefs(deck, names, false, { gateDeck: deck, cheapest: 1, vanillaUnread: true, landColours: undefined }, { cards: [], slots: [] });
    for (const n of names) expect([...on(real(n)).reasons.values()].includes(FETCHLAND_KEPT), n).toBe(defs.of.get(n)!.activated.length > 0);
  });
  test("the trigger limits stay refused with the option on: SYNTHETIC, a once-a-turn trigger", () => {
    const d = edited("Merfolk Looter", 1, ({ cost: _c, ...u }) => ({ ...u, kind: "triggered", trigger: { events: ["enters"], self: true, actor: "you", oncePerTurn: true } }));
    expect(on(d).reasons.get(1)).toBe("limits: once-per-turn (engine)");
  });
});

describe("off, nothing moves", () => {
  test.each([
    ["Wayfarer's Bauble", 1, "kind: activated"], ["Spectral Sailor", 3, "kind: activated"], ["Merfolk Looter", 1, "kind: activated"], ["Burnished Hart", 1, "kind: activated"], ["Evolving Wilds", 1, "kind: activated"],
    ["Mind Stone", 2, "action: pay sacrifice"], ["Bonders' Enclave", 2, "limits: activation (engine)"],
  ])("%s clause %i is refused `%s`, as before", (n, clause, reason) => {
    const p = off(real(n));
    expect(p.run).toEqual([]);
    expect(p.reasons.get(clause)).toBe(reason);
    expect(planCard(real(n), false, undefined, false)).toEqual(p);
  });
  test("the kept plan of a card object is per option: a run with the option on between two runs with it off moves neither", () => {
    const forest = { card: { name: "Forest", typeLine: "Basic Land — Forest", oracleText: "({T}: Add {G}.)", keywords: [], colors: [], colorIdentity: ["G"], manaValue: 0, manaCost: "", layout: "normal" }, tags: null } as unknown as DeckCard;
    const deck = [...Array.from({ length: 24 }, () => ({ ...forest })), ...Array.from({ length: 16 }, () => real("Sakura-Tribe Elder"))];
    const run = (o: Partial<LegacyOptions>): string => JSON.stringify(simulateLegacy(deck, { ...answerNames(deck), trials: 40, turns: 6, seed: 3, ...o } as LegacyOptions));
    const first = run({});
    expect(run({ activations: true }), "the elder's plan moved").not.toBe(first);
    expect(run({})).toBe(first);
  });
});
