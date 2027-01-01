/** HALF CARDS (#1993, owner ruling 2026-12-22, item 1): a card runs the clauses the engine understands when each other clause is PROVEN to be an activated ability (S1), a trigger that cannot fire yet (S2) or something that only helps us or only hits opponents (S3). "Costs and drawbacks are NEVER skipped, and every skipped part stays named in the report."
 *  Real rows from Mongo at DERIVE 637 (`__fixtures__/half-cards.json`), oracle text as stored; the drawbacks are synthetic lines beside Staff of Nin's real upkeep draw. */
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { deriveGrammarOnly } from "@edh-seer/tagger/derive-worker";
import { grammarClauseRecords } from "@edh-seer/tagger/clause-record";
import type { DeckCard } from "../../types.js";
import { planCard, type ClausePlan } from "./clause-plan.js";
import { deathsOf, NOTHING_DIES } from "./half-card.js";
import { rowsOf } from "./unhandled.js";
import { simulateLegacy, type LegacyOptions } from "./legacy.js";

const fx = JSON.parse(readFileSync(new URL("./__fixtures__/half-cards.json", import.meta.url), "utf8")) as Record<string, { card: Record<string, unknown>; tags: Record<string, any> }>;
const real = (n: string): DeckCard => { if (fx[n] === undefined) throw new Error(n); return structuredClone(fx[n]) as unknown as DeckCard; };
const half = (dc: DeckCard, deaths = NOTHING_DIES): ClausePlan => planCard(dc, false, undefined, deaths);
const skips = (p: ClausePlan): string[] => [...(p.skipped ?? new Map<number, string>()).values()].map((r) => r.replace(/^skipped, /, ""));
const ACTIVATED = "optional: an activated ability", HELPS = "only helps us or hits opponents", COMBAT = "cannot fire yet: combat", DEATH = "cannot fire yet: nothing of ours it watches can die";

describe("the parts that may be left out, on real cards", () => {
  test.each<[string, string[][], string[]]>([
    ["Staff of Nin", [["draw"]], [ACTIVATED]],
    ["Lifecrafter's Bestiary", [["scry"]], [HELPS]],
    ["Black Widow, Daring Operative", [["mill"]], [COMBAT]],
    ["Thragtusk", [["gain-life"]], [HELPS]],
    ["Yavimaya Elder", [["draw"]], [HELPS]],
    ["The Locust God", [["draw", "discard"]], [HELPS, DEATH]],
    ["Crystalline Crawler", [["add-counter"]], [HELPS]],
  ])("%s runs what it understands", (n, ops, why) => {
    const p = half(real(n));
    expect(p.run.map((d) => d.steps.map((s) => s.op))).toEqual(ops);
    expect(skips(p)).toEqual(why);
    expect(p.refusal).toBeUndefined();
  });
  test.each([
    ["Slice in Twain", "a spell's target (CR 601.2c)"],
    ["Glistening Sphere", "it enters tapped"],
    ["Azorius Herald", "a sacrifice unless a cost was paid"],
    ["Dress Down", "it sacrifices itself"],
    ["Necroplasm", "it destroys our creatures too"],
    ["Studious First-Year // Rampant Growth", "the clause that would run is another face's"],
  ])("%s stays refused: %s", (n) => {
    const p = half(real(n));
    expect(p.run).toEqual([]);
    expect(p.refusal).toBeDefined();
    expect(p.skipped).toBeUndefined();
  });
});

/** Staff of Nin with its second line replaced. `unit` is made to look as harmless as a unit can (a draw of ours), so only the printed words can refuse it. */
const beside = (line: string, unit: Record<string, unknown> = {}, typeLine = "Artifact", extra: Record<string, unknown> = {}): DeckCard => {
  const dc = real("Staff of Nin"), t = dc.tags as any;
  dc.card = { ...dc.card, typeLine, oracleText: `At the beginning of your upkeep, draw a card.\n${line}`, ...extra } as never;
  t.units = [t.units.find((u: { clause: number }) => u.clause === 1), { clause: 2, kind: /^(?:When|At )/.test(line) ? "triggered" : "static", ...(/^(?:When|At )/.test(line) ? { trigger: { events: ["enters"], actor: "you" } } : {}), steps: [{ op: "draw", who: "you", amount: { fixed: 1 } }], read: { complete: false, unread: ["cond: if"] }, ...unit }];
  return dc;
};

describe("a cost or a drawback is never skipped, whatever the unit says", () => {
  test("the harness: the same card with a harmless second line runs", () => {
    expect(half(beside("When this artifact enters, you gain 2 life.")).run).toHaveLength(1);
    expect(half(beside("Creature spells you cast cost {1} less to cast.", { steps: [{ op: "other", verb: "cost-modify" }] })).run).toHaveLength(1);
    expect(half(beside("Whenever another creature you control enters, each opponent loses 1 life.", { steps: [{ op: "lose-life", who: "each-opponent" }] })).run).toHaveLength(1);
  });
  test.each([
    ["an additional cost", "As an additional cost to cast this spell, sacrifice a creature."],
    ["an additional life cost", "As an additional cost to cast this spell, pay 3 life."],
    ["enters tapped", "This artifact enters tapped."],
    ["our own sacrifice", "At the beginning of your upkeep, sacrifice this artifact."],
    ["our own discard", "When this artifact enters, draw two cards, then discard a card."],
    ["our own life loss", "When this artifact enters, draw a card and you lose 1 life."],
    ["our own life loss beside theirs", "When this artifact enters, each opponent loses 1 life and you lose 1 life."],
    ["damage to us", "When this artifact enters, it deals 2 damage to you."],
    ["our own exile", "At the beginning of your end step, exile the top card of your library."],
    ["skip your", "Skip your draw step."],
    ["can't", "You can't cast creature spells."],
    ["can't, a limit on casting", "Players can't cast more than one spell each turn."],
    ["doesn't untap", "This artifact doesn't untap during your untap step."],
    ["each player", "At the beginning of your end step, each player draws a card."],
    ["an opponent's gain", "When this artifact enters, target opponent draws a card."],
    ["a token for an opponent", "When this artifact enters, create a 3/3 green Beast creature token under target opponent's control."],
    ["instead", "If you would draw a card, draw two cards instead."],
    ["unless", "At the beginning of your upkeep, you gain 1 life unless you pay {2}."],
    ["a tax on us", "Creature spells you cast cost {1} more to cast."],
    ["a return to hand", "When another creature you control enters, return this artifact to its owner's hand."],
    ["a mass destroy", "At the beginning of your end step, destroy all creatures."],
    ["a drawback in a quoted ability", "Creatures you control have \"At the beginning of your upkeep, sacrifice this creature.\""],
  ])("%s", (_n, line) => {
    const p = half(beside(line));
    expect(p.run).toEqual([]);
    expect(p.refusal).toBeDefined();
  });
  test("a spell's line that needs a target, and one that does not", () => {
    const spell = (line: string): DeckCard => {
      const dc = beside(line, { kind: "spell" }, "Sorcery"), t = dc.tags as any;
      dc.card = { ...dc.card, oracleText: `Draw a card.\n${line}` } as never;
      t.units[0] = { clause: 1, kind: "spell", steps: [{ op: "draw", amount: { fixed: 1 } }], read: { complete: true, unread: [] } };
      return dc;
    };
    expect(half(spell("Target creature you control gains flying until end of turn. You gain 1 life.")).run).toEqual([]);
    expect(half(spell("You gain 1 life for each creature you control.")).run).toHaveLength(1);
  });
  test("a reading too poor to prove the class refuses, whatever the words", () => {
    const line = "When this artifact enters, you gain 2 life.";
    for (const u of [{ read: { complete: false, unread: ["derive: unclaimed"] } }, { read: { complete: false, unread: ["op: other"] } }, { steps: [] }, { steps: [{ op: "draw", who: "each-player" }] }, { steps: [{ op: "other", verb: "exchange" }] }]) expect(half(beside(line, u)).run, JSON.stringify(u)).toEqual([]);
    const none = beside(line); (none.tags as any).units.pop();
    expect(half(none).run, "no unit").toEqual([]);
  });
  test("the parts `harmless.ts` proves by their words: a type chosen that nothing asks for, a gift that is ours too, a combat header derive did not know", () => {
    expect(skips(half(beside("As this artifact enters, choose a creature type.")))).toEqual(["harmless: a type more, which nothing else on the card asks for"]);
    for (const l of ["draw a card", "create a Treasure token"]) expect(half(beside(`When this artifact enters, you and target opponent each ${l}.`, { steps: [{ op: l.startsWith("draw") ? "draw" : "create", amount: { fixed: 1 } }, { op: l.startsWith("draw") ? "draw" : "create", amount: { fixed: 1 } }], read: { complete: false, unread: ["who: another player performs"] } })).run, l).toHaveLength(1);
    expect(half(beside("When this artifact enters, you and target opponent each lose 1 life.", { steps: [{ op: "lose-life", amount: { fixed: 1 } }, { op: "lose-life", amount: { fixed: 1 } }], read: { complete: false, unread: ["who: another player performs"] } })).run).toEqual([]);
    expect(skips(half(beside("Whenever this artifact attacks, you lose 2 life.", { trigger: { events: [], actor: "you" }, read: { complete: false, unread: ["cond: trigger"] } })))).toEqual([COMBAT]);
  });
  test("a creature of toughness 0 whose life hangs on the skipped part", () => {
    const c = (line: string, toughness: string): DeckCard => beside(line, { steps: [{ op: "add-counter", object: "self" }] }, "Creature", { power: "0", toughness });
    expect(half(c("This creature enters with four +1/+1 counters on it.", "0")).run).toHaveLength(1);
    expect(half(c("This creature enters with a +1/+1 counter on it for each creature that died this turn.", "0")).run).toEqual([]);
    expect(half(c("This creature enters with a +1/+1 counter on it for each creature that died this turn.", "1")).run).toHaveLength(1);
  });
  test("an ability behind a level is not run while the level is left out", () => {
    expect(half(beside("{2}{U}: Level 2", { kind: "activated" })).run).toEqual([]);
  });
});

describe("a trigger that cannot fire", () => {
  const trig = (line: string, events: string[]): DeckCard => beside(line, { trigger: { events, actor: "you" }, read: { complete: false, unread: ["cond: trigger"] } }, "Creature", { power: "2", toughness: "2" });
  test("combat, whatever it would do; not a header with another event in it", () => {
    expect(skips(half(trig("Whenever this creature attacks, you lose 2 life.", ["attacks"])))).toEqual([COMBAT]);
    expect(skips(half(trig("Whenever this creature attacks or blocks, sacrifice it.", ["attacks", "blocks"])))).toEqual([COMBAT]);
    expect(half(trig("Whenever this creature enters or attacks, you lose 2 life.", ["enters", "attacks"])).run).toEqual([]);
    expect(half(trig("Whenever this creature attacks or dies, you lose 2 life.", ["attacks"])).run, "the words, when the reading lost an event").toEqual([]);
  });
  const own = (): DeckCard => trig("When this creature dies, you lose 2 life.", ["dies"]);
  const other = (): DeckCard => trig("Whenever another creature you control dies, you lose 1 life.", ["dies"]);
  test("a death, only while nothing it watches can die", () => {
    expect(skips(half(own()))).toEqual([DEATH]);
    expect(skips(half(other()))).toEqual([DEATH]);
    expect(half(own(), { any: true, creature: false }).run, "a class sacrifice reaches it").toEqual([]);
    expect(half(other(), { any: false, creature: true }).run, "a creature that sacrifices itself is watched").toEqual([]);
    expect(half(own(), { any: false, creature: true }).run, "another creature's own sacrifice does not kill this one").toHaveLength(1);
  });
  test("a card that can sacrifice itself has no such proof", () => {
    const dc = own(), t = dc.tags as any;
    dc.card = { ...dc.card, oracleText: `${dc.card.oracleText}\nSacrifice this creature: You gain 1 life.` } as never;
    t.units.push({ clause: 3, kind: "activated", cost: { sacrifice: [{ amount: "1", subject: { self: true } }] }, steps: [{ op: "gain-life", amount: { fixed: 1 } }], read: { complete: true, unread: [] } });
    expect(half(dc).run).toEqual([]);
  });
  test("what can die in a deck is read off the clauses, a cost as well as an effect", () => {
    expect(deathsOf([real("Staff of Nin"), real("Thragtusk")])).toEqual(NOTHING_DIES);
    expect(deathsOf([real("Sakura-Tribe Elder")])).toEqual({ any: false, creature: true });
    const edict = beside("At the beginning of your upkeep, sacrifice a creature.", { trigger: { events: ["upkeep"], actor: "you" }, steps: [{ op: "sacrifice", object: { type: "creature", control: "you", token: null } }], read: { complete: true, unread: [] } });
    expect(deathsOf([edict])).toEqual({ any: true, creature: false });
  });
});

describe("in a game", () => {
  const island = (): DeckCard => ({ card: { name: "Island", typeLine: "Basic Land — Island", oracleText: "({T}: Add {U}.)", keywords: [], colors: [], colorIdentity: ["U"], manaValue: 0, manaCost: "", layout: "normal" }, tags: null }) as unknown as DeckCard;
  const play = (make: () => DeckCard) => {
    let drawn = 0;
    const deck = [...Array.from({ length: 20 }, (_, i) => { const d = make(); d.card = { ...d.card, name: `Staff ${i}`, manaCost: "{1}", manaValue: 1 } as never; return d; }), ...Array.from({ length: 40 }, island)];
    const r = simulateLegacy(deck, { trials: 20, turns: 6, seed: 3, holdUp: 0, answers: new Set(), protection: new Set(), reportUnhandled: true, clauseTrace: (e) => { if (e.kind === "step" && e.card === "draw") drawn++; } } as LegacyOptions);
    return { drawn, r };
  };
  test("the upkeep draw runs and the skipped clause is named in the report; beside a drawback it does not run", () => {
    const on = play(() => real("Staff of Nin"));
    expect(on.drawn).toBeGreaterThan(0);
    expect(play(() => beside("At the beginning of your upkeep, you lose 1 life.")).drawn).toBe(0);
    const rows = on.r.unhandled!.filter((u) => u.card === "Staff 0");
    expect(rows.map((u) => [u.clause, u.reason])).toEqual([[2, "skipped, optional: an activated ability"]]);
    expect(rows[0]!.sentence).toContain("1 damage");
  });
  test("a skipped clause is a row with its own reason, and the clauses that run are not", () => {
    const dc = real("The Locust God"), p = half(dc);
    expect(rowsOf(dc, new Set(), undefined, p).unhandled.map((u) => u.reason.replace(/^skipped, /, ""))).toEqual([HELPS, DEATH]);
  });
});

/** A card whose first line is the upkeep draw, read by the REAL grammar and derive, so the gaps of the second line are derive's own. */
const read = (line: string, typeLine = "Artifact"): DeckCard => {
  const card: any = { name: "Zyx Test", typeLine, oracleText: `At the beginning of your upkeep, draw a card.\n${line}`, keywords: [], colors: [], colorIdentity: [], manaValue: 3, manaCost: "{3}", layout: "normal", ...(typeLine.startsWith("Creature") ? { power: "2", toughness: "2" } : {}) };
  return { card, tags: deriveGrammarOnly(card, "x", card.name, grammarClauseRecords(card)) } as unknown as DeckCard;
};
const DECLINE = "optional: we may decline";

describe("read by the real grammar", () => {
  test("the harness: a harmless line runs", () => { expect(skips(half(read("Whenever you draw a card, target opponent mills two cards.")))).toEqual([HELPS]); });
  test.each([
    "When this artifact enters, the player to your left draws two cards.",
    "When this artifact enters, defending player draws a card.",
    "When this artifact enters, target opponent searches their library for a card.",
  ])("somebody else acts, so a step with no player is not ours: %s", (l) => { expect(half(read(l)).run).toEqual([]); });
  test.each([
    "{T}: Draw a card. Any player may activate this ability.",
    "{2}: This artifact deals 1 damage to any target. Only your opponents may activate this ability.",
    "{1}: Each player draws a card. Any opponent may activate this ability.",
  ])("an ability somebody else may activate is not ours to leave alone: %s", (l) => { expect(half(read(l)).run).toEqual([]); });
  test("an opponent's turn comes round: a drawback on it refuses, a hit on them does not", () => {
    expect(half(read("At the beginning of each opponent's upkeep, you lose 1 life.")).run).toEqual([]);
    expect(half(read("At the beginning of each opponent's upkeep, sacrifice a creature.")).run).toEqual([]);
    expect(skips(half(read("At the beginning of each opponent's upkeep, you gain 1 life.")))).toEqual(["cannot fire yet: an opponent's turn"]);
  });
});

describe("a clause we may always decline", () => {
  test.each([
    "When this artifact enters, you may sacrifice a creature. If you do, draw two cards.",
    "When this artifact enters, you may pay 2 life. If you do, draw a card.",
    "Whenever you draw a card, you may discard a card. If you do, you lose 1 life.",
    "At the beginning of your upkeep, you may exile a card from your hand. If you do, draw a card.",
    "At the beginning of your end step, if you control a creature, you may pay {2}. If you do, sacrifice it.",
    "Whenever you draw a card, you may exile that card. This ability triggers only once each turn.",
    "At the beginning of your upkeep, you may sacrifice a creature.",
  ])("%s", (l) => { expect(skips(half(beside(l)))).toEqual([DECLINE]); });
  test.each([
    ["something happens when we decline", "When this artifact enters, you may sacrifice a creature. If you don't, you lose 2 life."],
    ["the same, one sentence on", "When this artifact enters, you may pay {2}. If you do, draw a card. If you don't, sacrifice this artifact."],
    ["otherwise", "When this artifact enters, you may discard a card. If you do, draw a card. Otherwise, you lose 1 life."],
    ["unless", "At the beginning of your upkeep, sacrifice this artifact unless you pay {2}."],
    ["a sentence outside the choice", "When this artifact enters, you may sacrifice a creature. You lose 1 life."],
    ["a sentence before it", "When this artifact enters, you lose 1 life. You may sacrifice a creature."],
    ["a second subject in the sentence", "When this artifact enters, you may sacrifice a creature and you lose 1 life."],
    ["a sequel with its own subject", "When this artifact enters, you may draw a card, then each player discards a card."],
    ["another player's choice", "When this artifact enters, each player may discard a card. If you do, you lose 1 life."],
    ["an opponent's choice", "When this artifact enters, target opponent may sacrifice a creature. If they do, you lose 1 life."],
    ["as it enters", "As this artifact enters, you may pay 2 life. If you don't, it enters tapped."],
    ["as it enters, nothing else said", "You may have this artifact enter as a copy of any artifact."],
    ["a limit on the permission", "You may cast this card from your graveyard, but not from anywhere else."],
    ["a limit worded as a permission", "You may cast only one spell each turn."],
    ["the same, on when", "You may cast spells only during your turn."],
    ["the same, no more than", "You may play no more than one land each turn."],
    ["an opponent's gain after the choice", "At the beginning of your upkeep, you may sacrifice a creature and an opponent gains 5 life."],
    ["the same, a draw", "At the beginning of your upkeep, you may draw a card and an opponent draws two cards."],
    ["a tax after the choice", "You may draw an additional card during your draw step and spells you cast cost {2} more to cast."],
  ])("not when %s", (_n, l) => { expect(half(beside(l)).run).toEqual([]); });
  test("never a spell's line", () => {
    const dc = beside("You may sacrifice a creature. If you do, you gain 4 life.", { kind: "spell" }, "Sorcery"), t = dc.tags as any;
    dc.card = { ...dc.card, oracleText: "Draw a card.\nYou may sacrifice a creature. If you do, you gain 4 life." } as never;
    t.units[0] = { clause: 1, kind: "spell", steps: [{ op: "draw", amount: { fixed: 1 } }], read: { complete: true, unread: [] } };
    expect(half(dc).run).toEqual([]);
  });
});
