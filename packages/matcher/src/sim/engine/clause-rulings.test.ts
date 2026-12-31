/** THE OWNER'S RULINGS OF 2026-12-18 ON THE CLAUSE PATH (E5b-F3, #1993). Real rows from Mongo at DERIVE 626 (`__fixtures__/clause-rulings-cards.json`), oracle text as stored.
 *  R1: a sibling unit that is only a continuous modification (a grant of an ability, a +N/+N, a "can't") has no goldfish effect, so it does not refuse the card; a granted MANA ability still does.
 *  R2: a spell that needs an opponent's target (a counterspell, a destroy) stays refused (CR 601.2c, 115.1): the owner said no.
 *  R3: a trigger header whose actor is an opponent never fires in a goldfish: the unit needs opponents, and the card's other units run. */
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import type { DeckCard } from "../../types.js";
import { OPPONENT_ACTOR, inertUnit, opponentHeader, planCard } from "./clause-plan.js";
import { NOTHING_DIES } from "./half-card.js";
import { rowsOf } from "./unhandled.js";
import { answerNames } from "../held-answers.js";
import { simulateLegacy, type LegacyOptions } from "./legacy.js";

const fx = JSON.parse(readFileSync(new URL("./__fixtures__/clause-rulings-cards.json", import.meta.url), "utf8")) as Record<string, { card: Record<string, unknown>; tags: Record<string, any> }>;
const real = (n: string): DeckCard => structuredClone(fx[n]) as unknown as DeckCard;
const opsOf = (n: string): string[][] => planCard(real(n), false, undefined, NOTHING_DIES).run.map((d) => d.steps.map((s) => s.op));

describe("R1: an inert continuous sibling does not refuse the card", () => {
  test.each([
    ["Expedite", [["draw"]]], ["Poison the Blade", [["draw"]]], ["Crash Through", [["draw"]]], ["Warlord's Fury", [["draw"]]],
    ["Ancestral Anger", [["draw"]]], ["Renegade Tactics", [["draw"]]], ["Overmaster", [["draw"]]], ["Slip Through Space", [["draw"]]],
    ["Ground Seal", [["draw"]]], ["Shielding Plax", [["draw"]]], ["Unquestioned Authority", [["draw"]]], ["Angelic Gift", [["draw"]]],
    ["Ulvenwald Hydra", [["search", "put", "shuffle"]]],
  ])("%s runs its other unit", (n, ops) => {
    const p = planCard(real(n as string), false, undefined, NOTHING_DIES);
    expect(p.refusal, n as string).toBeUndefined();
    expect(opsOf(n as string)).toEqual(ops);
  });
  test("Beanstalk Giant // Fertile Footsteps: the creature's inert P/T unit does not refuse it, and the Adventure's search is not run when the creature is cast (CR 716.4, E5b-F4)", () => {
    const p = planCard(real("Beanstalk Giant // Fertile Footsteps"), false, undefined, NOTHING_DIES);
    expect(p.refusal).toBeUndefined();
    expect(p.run).toEqual([]);
  });
  test("the inert sibling is skipped, not run, and keeps its reason for the report", () => {
    const p = planCard(real("Expedite"), false, undefined, NOTHING_DIES);
    expect([...p.ran]).toEqual([2]);
    expect(p.reasons.get(1)).toBe("op: grant-ability");
  });
  test.each([
    ["Shimmering Mirage", "the same, \"the basic land type of your choice\""],
    ["Aminatou, Veil Piercer", "a granted miracle with a reduced cost is a cost change"],
    ["Rile", "a sibling that deals damage is no continuous modification"],
    ["Annihilate", "a sibling that destroys"],
    ["Kenrith's Transformation", "a sibling that animates"],
    ["Syr Elenora, the Discerning", "a sibling that changes costs"],
    ["Dress Down", "a second sibling the engine cannot run (the end-step sacrifice)"],
  ])("%s still refuses: %s", (n) => {
    const p = planCard(real(n as string), false, undefined, NOTHING_DIES);
    expect(p.run, n as string).toEqual([]);
    expect(p.refusal, n as string).toBeDefined();
  });
  test.each([
    ["Abundant Growth", "{T}: Add one mana of any color."], ["Karametra's Favor", "{T}: Add one mana of any color."],
  ])("%s is not inert, for a granted ability is a gain; it is left out as one we do not use, and the draw runs", (n) => {
    const p = planCard(real(n as string), false, undefined, NOTHING_DIES);
    expect(p.run.map((d) => d.steps.map((s) => s.op))).toEqual([["draw"]]);
    expect([...p.skipped!.values()]).toContain("skipped, harmless: an ability we do not use");
  });
  test.each([
    ["Energybending", "a grant of all basic land types carries their mana abilities (CR 305.6)"],
    ["Nylea's Presence", "the same, \"every basic land type in addition\""],
    ["Nerd Rage", "a grant of no maximum hand size changes the cleanup discard (CR 514.1)"],
  ])("%s is not inert: %s; it only helps us, so it is left out as such, by name, and the draw runs", (n) => {
    const dc = real(n as string), p = planCard(dc, false, undefined, NOTHING_DIES);
    expect(p.run.map((d) => d.steps.map((s) => s.op))).toEqual([["draw"]]);
    const [clause, why] = [...p.skipped!][0]!;
    expect(why).toBe("skipped, only helps us or hits opponents");
    expect(rowsOf(dc, new Set(), undefined, p).unhandled.map((x) => [x.clause, x.reason])).toContainEqual([clause, why]);
  });
  test("a \"can't\" that stops the sim's own draws, casts or searches, and a granted casting keyword, are not inert (Maralen of the Mornsong, Party Thrasher, Flashback: stored text, Expedite's unit shape)", () => {
    const u = real("Expedite").tags!.units!.find((x) => x.clause === 1)!;
    expect(inertUnit(u, "Target creature gains haste until end of turn.")).toBe(true);
    for (const t of ["Players can't draw cards.", "Noncreature spells you cast from exile have convoke.", "Target instant or sorcery card in your graveyard gains flashback until end of turn. The flashback cost is equal to its mana cost.", "Each land with an everything counter on it is every land type in addition to its other types."]) expect(inertUnit(u, t), t).toBe(false);
  });
  test("Sword of the Animist keeps a second refusal: its attack trigger is unread", () => {
    const p = planCard(real("Sword of the Animist"), false, undefined, NOTHING_DIES);
    expect(p.run).toEqual([]);
    expect(p.reasons.get(2)).toBe("cond: trigger");
  });
});

describe("R2: a spell that needs an opponent's target stays refused (owner 2026-12-18: no)", () => {
  test.each(["Slice in Twain", "Dismiss", "Exclude", "Deathsprout"])("%s runs nothing", (n) => {
    const p = planCard(real(n), false, undefined, NOTHING_DIES);
    expect(p.run, n).toEqual([]);
    expect(p.ran.size, n).toBe(0);
  });
  test("the refusals are the targeted effect's, not a modelling gap R1 reads as inert", () => {
    expect(planCard(real("Slice in Twain"), false, undefined, NOTHING_DIES).refusal).toBe("action: destroy");
    expect(planCard(real("Dismiss"), false, undefined, NOTHING_DIES).refusal).toBe("op: counter-spell");
    expect(planCard(real("Exclude"), false, undefined, NOTHING_DIES).refusal).toBe("op: counter-spell");
    expect(planCard(real("Deathsprout"), false, undefined, NOTHING_DIES).reasons.get(1)).toBe("action: destroy");
  });
});

describe("R3: an opponent-actor trigger header needs opponents, it does not refuse the card", () => {
  test("a trigger whose first event is the card's own and fires is no opponent clause: Shield Mare's \"enters or becomes the target of a spell or ability an opponent controls\" (real stored row: self enters, actor you)", () => {
    const p = planCard(real("Shield Mare"), false, undefined, NOTHING_DIES);
    expect([...p.opponents]).toEqual([]);
    expect(opponentHeader("When this creature enters or becomes the target of a spell or ability an opponent controls, you gain 3 life.")).toBe(false);
  });
  test("what the combat headers do: Tectonic Giant (attacks or becomes the target of a spell an opponent controls) and Death Tyrant (an attacking creature you control or a blocking creature an opponent controls dies) are not opponent clauses", () => {
    expect(opponentHeader("Whenever this creature attacks or becomes the target of a spell an opponent controls, choose one —")).toBe(false);
    expect(opponentHeader("Negative Energy Cone — Whenever an attacking creature you control or a blocking creature an opponent controls dies, create a 2/2 black Zombie creature token.")).toBe(false);
    expect(opponentHeader("Whenever one or more creatures an opponent controls attack you and aren't blocked, that player draws three cards.")).toBe(true);
  });
  test("Coveted Jewel runs its enters draw, and the attack trigger waits for an opponent", () => {
    const p = planCard(real("Coveted Jewel"), false, undefined, NOTHING_DIES);
    expect(p.refusal).toBeUndefined();
    expect(opsOf("Coveted Jewel")).toEqual([["draw"]]);
    expect([...p.ran]).toEqual([1]);
    expect([...p.opponents]).toEqual([3]);
  });
  test("the report lists the attack trigger as needs-opponents and no card-level unknownTriggers row; the other clauses are handled", () => {
    const dc = real("Coveted Jewel");
    const r = rowsOf(dc, new Set(["add-mana"]), undefined, planCard(dc, false, undefined, NOTHING_DIES));
    expect(r.needsOpponents.map((x) => x.clause)).toEqual([3]);
    expect(r.unhandled).toEqual([]);
  });
  test("which headers wait for an opponent: its subject is an opponent or a permanent an opponent controls; a trigger on YOUR action to an opponent is not one", () => {
    expect(opponentHeader("Whenever one or more creatures an opponent controls attack you and aren't blocked, that player draws three cards.")).toBe(true);
    expect(opponentHeader("Whenever an opponent draws their second card each turn, you may return this card from your graveyard to your hand.")).toBe(true);
    expect(opponentHeader("Whenever a land an opponent controls enters, if that player controls more lands than you, you may put a land card from your hand onto the battlefield.")).toBe(true);
    expect(opponentHeader("Whenever a creature deals combat damage to an opponent, draw a card.")).toBe(false);
    expect(opponentHeader("Whenever you cast a spell, each opponent loses 1 life.")).toBe(false);
    expect(opponentHeader("When this creature enters, target opponent draws a card.")).toBe(false);
  });
  test("an opponent's trigger beside a clause the engine cannot run still refuses the card", () => {
    const dc = real("Coveted Jewel");
    const tags = structuredClone(dc.tags) as any;
    tags.units.find((u: any) => u.clause === 1).read = { complete: false, unread: ["op: pay"] };
    expect(planCard({ ...dc, tags } as DeckCard, false, undefined, NOTHING_DIES).run).toEqual([]);
  });
  test("the OPPONENT_ACTOR reason still names the clause for the report", () => {
    expect(OPPONENT_ACTOR).toBe("trigger: actor each-opponent");
  });
});

describe("O1, settled: Sakura-Tribe Elder's search is its own activated clause", () => {
  test("the plan runs it, and nothing refuses the card", () => {
    const p = planCard(real("Sakura-Tribe Elder"), false, undefined, NOTHING_DIES);
    expect(p.run.map((d) => [d.kind, d.steps.map((x) => x.op)])).toEqual([["activated", ["search", "put", "shuffle"]]]);
    expect(p.refusal).toBeUndefined();
  });
  const forests = (n: number): DeckCard[] => Array.from({ length: n }, (_, i) => ({ card: { name: "Forest", typeLine: "Basic Land \u2014 Forest", oracleText: "({T}: Add {G}.)", keywords: [], colors: [], colorIdentity: ["G"], manaValue: 0, manaCost: "", layout: "normal", ...(i < 0 ? {} : {}) }, tags: null }) as unknown as DeckCard);
  test("the default path: the elder is cast and a land enters from the library (more lands on the battlefield than land drops); the same deck with a Forest in its place never has more", () => {
    const overDrops = (deck: DeckCard[]): number => {
      let over = 0;
      simulateLegacy(deck, { ...answerNames(deck), trials: 30, turns: 5, seed: 7, holdUp: 0, observe: (g: { turn: number; landsOnBoard: number }) => { if (g.landsOnBoard > g.turn) over++; } } as LegacyOptions);
      return over;
    };
    expect(overDrops([real("Sakura-Tribe Elder"), ...forests(59)])).toBeGreaterThan(0);
    expect(overDrops(forests(60))).toBe(0);
  });
});
