/** HALF CARDS (#1993, owner ruling 2026-12-22, item 1): a card runs the clauses the engine understands when each other clause is PROVEN to be an activated ability (S1), a trigger that cannot fire yet (S2) or something that only helps us or only hits opponents (S3). "Costs and drawbacks are NEVER skipped, and every skipped part stays named in the report."
 *  Real rows from Mongo at DERIVE 637 (`__fixtures__/half-cards.json`), oracle text as stored; the drawbacks are synthetic lines beside Staff of Nin's real upkeep draw. */
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import type { DeckCard } from "../../types.js";
import { planCard, type ClausePlan } from "./clause-plan.js";
import { deathsOf, type Deaths } from "./half-card.js";
import { rowsOf } from "./unhandled.js";
import { simulateLegacy, type LegacyOptions } from "./legacy.js";
import { noOpponentsOptions } from "../entry.js";

const fx = JSON.parse(readFileSync(new URL("./__fixtures__/half-cards.json", import.meta.url), "utf8")) as Record<string, { card: Record<string, unknown>; tags: Record<string, any> }>;
const real = (n: string): DeckCard => { if (fx[n] === undefined) throw new Error(n); return structuredClone(fx[n]) as unknown as DeckCard; };
const NOTHING_DIES: Deaths = { any: false, creature: false };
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
    expect(planCard(real(n), false).run, "off: whole or not at all").toEqual([]);
    const p = half(real(n));
    expect(p.run.map((d) => d.steps.map((s) => s.op))).toEqual(ops);
    expect(skips(p)).toEqual(why);
    expect(p.refusal).toBeUndefined();
  });
  test.each([
    ["Soul-Guide Lantern", "the exile may take our own graveyard's card"],
    ["Slice in Twain", "a spell's target (CR 601.2c)"],
    ["Leadership Vacuum", "a spell's target"],
    ["Glistening Sphere", "it enters tapped"],
    ["Azorius Herald", "a sacrifice unless a cost was paid"],
    ["Dress Down", "it sacrifices itself"],
    ["Topiary Stomper", "a \"can't\""],
    ["Necroplasm", "it destroys our creatures too"],
    ["Studious First-Year // Rampant Growth", "the clause that would run is another face's"],
    ["Triskaidekaphile", "a trigger the reading does not know (the card-level row)"],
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
    ["our own sacrifice, optional", "When this artifact enters, you may sacrifice a creature. If you do, draw two cards."],
    ["our own discard", "When this artifact enters, draw two cards, then discard a card."],
    ["our own life loss", "When this artifact enters, draw a card and you lose 1 life."],
    ["our own life loss beside theirs", "When this artifact enters, each opponent loses 1 life and you lose 1 life."],
    ["our own life paid", "When this artifact enters, you may pay 2 life. If you do, draw a card."],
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
    ["as it enters, choose", "As this artifact enters, choose a creature type."],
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
    expect(half(trig("Whenever this creature attacks, you lose 2 life.", [])).run, "no event read").toEqual([]);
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

describe("the option", () => {
  const island = (): DeckCard => ({ card: { name: "Island", typeLine: "Basic Land — Island", oracleText: "({T}: Add {U}.)", keywords: [], colors: [], colorIdentity: ["U"], manaValue: 0, manaCost: "", layout: "normal" }, tags: null }) as unknown as DeckCard;
  const deck = [...Array.from({ length: 20 }, (_, i) => { const d = real("Staff of Nin"); d.card = { ...d.card, name: `Staff ${i}`, manaCost: "{1}", manaValue: 1 } as never; return d; }), ...Array.from({ length: 40 }, island)];
  const play = (halfCards?: boolean) => { let drawn = 0; const r = simulateLegacy(deck, { trials: 20, turns: 6, seed: 3, holdUp: 0, answers: new Set(), protection: new Set(), reportUnhandled: true, ...(halfCards === undefined ? {} : { halfCards }), clauseTrace: (e) => { if (e.kind === "step" && e.card === "draw") drawn++; } } as LegacyOptions); return { drawn, r }; };
  test("on, the upkeep draw runs and the skipped clause is named in the report; off, nothing moves", () => {
    const off = play(), no = play(false), on = play(true);
    expect(off.drawn).toBe(0);
    expect(JSON.stringify(no.r)).toBe(JSON.stringify(off.r));
    expect(on.drawn).toBeGreaterThan(0);
    const rows = on.r.unhandled!.filter((u) => u.card === "Staff 0");
    expect(rows.map((u) => [u.clause, u.reason])).toEqual([[2, "skipped, optional: an activated ability"]]);
    expect(rows[0]!.sentence).toContain("1 damage");
  });
  test("a skipped clause is a row with its own reason, and the clauses that run are not", () => {
    const dc = real("The Locust God"), p = half(dc);
    expect(rowsOf(dc, new Set(), undefined, p).unhandled.map((u) => u.reason.replace(/^skipped, /, ""))).toEqual([HELPS, DEATH]);
  });
  test("the entry carries it only when asked", () => {
    const o = { answers: new Set<string>(), protection: new Set<string>() };
    expect(noOpponentsOptions(o as never)).not.toHaveProperty("halfCards");
    expect(noOpponentsOptions({ ...o, halfCards: true } as never)).toHaveProperty("halfCards", true);
  });
});
