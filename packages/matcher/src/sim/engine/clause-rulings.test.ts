/** THE OWNER'S RULINGS OF 2026-12-18 ON THE CLAUSE PATH (E5b-F3, #1993). Real rows from Mongo at DERIVE 626 (`__fixtures__/clause-rulings-cards.json`), oracle text as stored.
 *  R1: a sibling unit that is only a continuous modification (a grant of an ability, a +N/+N, a "can't") has no goldfish effect, so it does not refuse the card; a granted MANA ability still does.
 *  R2: a spell that needs an opponent's target (a counterspell, a destroy) stays refused (CR 601.2c, 115.1): the owner said no.
 *  R3: a trigger header whose actor is an opponent never fires in a goldfish: the unit needs opponents, and the card's other units run. */
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import type { DeckCard } from "../../types.js";
import { OPPONENT_ACTOR, inertUnit, opponentHeader, planCard } from "./clause-plan.js";
import { rowsOf } from "./unhandled.js";
import { answerNames } from "../held-answers.js";
import { simulateLegacy, type LegacyOptions } from "./legacy.js";

const fx = JSON.parse(readFileSync(new URL("./__fixtures__/clause-rulings-cards.json", import.meta.url), "utf8")) as Record<string, { card: Record<string, unknown>; tags: Record<string, any> }>;
const real = (n: string): DeckCard => structuredClone(fx[n]) as unknown as DeckCard;
const opsOf = (n: string): string[][] => planCard(real(n), false).run.map((d) => d.steps.map((s) => s.op));

describe("R1: an inert continuous sibling does not refuse the card", () => {
  test.each([
    ["Expedite", [["draw"]]], ["Poison the Blade", [["draw"]]], ["Crash Through", [["draw"]]], ["Warlord's Fury", [["draw"]]],
    ["Ancestral Anger", [["draw"]]], ["Renegade Tactics", [["draw"]]], ["Overmaster", [["draw"]]], ["Slip Through Space", [["draw"]]],
    ["Ground Seal", [["draw"]]], ["Shielding Plax", [["draw"]]], ["Unquestioned Authority", [["draw"]]], ["Angelic Gift", [["draw"]]],
    ["Ulvenwald Hydra", [["search", "put", "shuffle"]]],
  ])("%s runs its other unit", (n, ops) => {
    const p = planCard(real(n as string), false);
    expect(p.refusal, n as string).toBeUndefined();
    expect(opsOf(n as string)).toEqual(ops);
  });
  test("Beanstalk Giant // Fertile Footsteps: the creature's inert P/T unit does not refuse it, and the Adventure's search is not run when the creature is cast (CR 716.4, E5b-F4)", () => {
    const p = planCard(real("Beanstalk Giant // Fertile Footsteps"), false);
    expect(p.refusal).toBeUndefined();
    expect(p.run).toEqual([]);
  });
  test("the inert sibling is skipped, not run, and keeps its reason for the report", () => {
    const p = planCard(real("Expedite"), false);
    expect([...p.ran]).toEqual([2]);
    expect(p.reasons.get(1)).toBe("op: grant-ability");
  });
  test.each([
    ["Abundant Growth", "a granted mana ability (the unit that grants it holds the mana in its text)"],
    ["Karametra's Favor", "a granted mana ability"],
    ["Energybending", "a grant of all basic land types carries their mana abilities (CR 305.6)"],
    ["Nylea's Presence", "the same, \"every basic land type in addition\""],
    ["Shimmering Mirage", "the same, \"the basic land type of your choice\""],
    ["Nerd Rage", "a grant of no maximum hand size changes the cleanup discard (CR 514.1)"],
    ["Aminatou, Veil Piercer", "a granted miracle with a reduced cost is a cost change"],
    ["Rile", "a sibling that deals damage is no continuous modification"],
    ["Annihilate", "a sibling that destroys"],
    ["Kenrith's Transformation", "a sibling that animates"],
    ["Syr Elenora, the Discerning", "a sibling that changes costs"],
    ["Dress Down", "a second sibling the engine cannot run (the end-step sacrifice)"],
  ])("%s still refuses: %s", (n) => {
    const p = planCard(real(n as string), false);
    expect(p.run, n as string).toEqual([]);
    expect(p.refusal, n as string).toBeDefined();
  });
  test("a \"can't\" that stops the sim's own draws, casts or searches, and a granted casting keyword, are not inert (Maralen of the Mornsong, Party Thrasher, Flashback: stored text, Expedite's unit shape)", () => {
    const u = real("Expedite").tags!.units!.find((x) => x.clause === 1)!;
    expect(inertUnit(u, "Target creature gains haste until end of turn.")).toBe(true);
    for (const t of ["Players can't draw cards.", "Noncreature spells you cast from exile have convoke.", "Target instant or sorcery card in your graveyard gains flashback until end of turn. The flashback cost is equal to its mana cost.", "Each land with an everything counter on it is every land type in addition to its other types."]) expect(inertUnit(u, t), t).toBe(false);
  });
  test("Sword of the Animist keeps a second refusal: its attack trigger is unread", () => {
    const p = planCard(real("Sword of the Animist"), false);
    expect(p.run).toEqual([]);
    expect(p.reasons.get(2)).toBe("cond: trigger");
  });
});

describe("R2: a spell that needs an opponent's target stays refused (owner 2026-12-18: no)", () => {
  test.each(["Slice in Twain", "Dismiss", "Exclude", "Deathsprout"])("%s runs nothing", (n) => {
    const p = planCard(real(n), false);
    expect(p.run, n).toEqual([]);
    expect(p.ran.size, n).toBe(0);
  });
  test("the refusals are the targeted effect's, not a modelling gap R1 reads as inert", () => {
    expect(planCard(real("Slice in Twain"), false).refusal).toBe("action: destroy");
    expect(planCard(real("Dismiss"), false).refusal).toBe("op: counter-spell");
    expect(planCard(real("Exclude"), false).refusal).toBe("op: counter-spell");
    expect(planCard(real("Deathsprout"), false).reasons.get(1)).toBe("action: destroy");
  });
});

describe("R3: an opponent-actor trigger header needs opponents, it does not refuse the card", () => {
  test("a trigger whose first event is the card's own and fires is no opponent clause: Shield Mare's \"enters or becomes the target of a spell or ability an opponent controls\" (real stored row: self enters, actor you)", () => {
    const p = planCard(real("Shield Mare"), false);
    expect([...p.opponents]).toEqual([]);
    expect(opponentHeader("When this creature enters or becomes the target of a spell or ability an opponent controls, you gain 3 life.")).toBe(false);
  });
  test("what the combat headers do: Tectonic Giant (attacks or becomes the target of a spell an opponent controls) and Death Tyrant (an attacking creature you control or a blocking creature an opponent controls dies) are not opponent clauses", () => {
    expect(opponentHeader("Whenever this creature attacks or becomes the target of a spell an opponent controls, choose one —")).toBe(false);
    expect(opponentHeader("Negative Energy Cone — Whenever an attacking creature you control or a blocking creature an opponent controls dies, create a 2/2 black Zombie creature token.")).toBe(false);
    expect(opponentHeader("Whenever one or more creatures an opponent controls attack you and aren't blocked, that player draws three cards.")).toBe(true);
  });
  test("Coveted Jewel runs its enters draw, and the attack trigger waits for an opponent", () => {
    const p = planCard(real("Coveted Jewel"), false);
    expect(p.refusal).toBeUndefined();
    expect(opsOf("Coveted Jewel")).toEqual([["draw"]]);
    expect([...p.ran]).toEqual([1]);
    expect([...p.opponents]).toEqual([3]);
  });
  test("the report lists the attack trigger as needs-opponents and no card-level unknownTriggers row; the other clauses are handled", () => {
    const dc = real("Coveted Jewel");
    const r = rowsOf(dc, new Set(["add-mana"]), undefined, planCard(dc, false));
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
    expect(planCard({ ...dc, tags } as DeckCard, false).run).toEqual([]);
  });
  test("the OPPONENT_ACTOR reason still names the clause for the report", () => {
    expect(OPPONENT_ACTOR).toBe("trigger: actor each-opponent");
  });
});

describe("O1 (interim, until CF3): Sakura-Tribe Elder keeps the old self-sacrifice fetch on the flag-on path", () => {
  test("the plan runs no clause for it, and says the old fetch stays", () => {
    const p = planCard(real("Sakura-Tribe Elder"), false);
    expect(p.run).toEqual([]);
    expect(p.refusal).toBe("kind: activated");
    expect(p.legacyFetch).toBe(true);
  });
  test("as narrow as the old branch's own match: an activated draw is no land fetch, a card with a runnable clause is not kept, a land is the land path's", () => {
    for (const n of ["Spectral Sailor", "Azure Mage"]) expect(planCard(real(n), false).legacyFetch, n).toBeUndefined();
    expect(planCard(real("Expedite"), false).legacyFetch).toBeUndefined();
    expect(planCard(real("Coveted Jewel"), false).legacyFetch).toBeUndefined();
  });
  const forests = (n: number): DeckCard[] => Array.from({ length: n }, (_, i) => ({ card: { name: "Forest", typeLine: "Basic Land \u2014 Forest", oracleText: "({T}: Add {G}.)", keywords: [], colors: [], colorIdentity: ["G"], manaValue: 0, manaCost: "", layout: "normal", ...(i < 0 ? {} : {}) }, tags: null }) as unknown as DeckCard);
  test("flag on, a game with it is the flag-off game: the elder is cast, fetches a land, and is the same card the flag-off arm changes nothing about", () => {
    const deck = [real("Sakura-Tribe Elder"), ...forests(59)];
    const o = (clauses: boolean): LegacyOptions => ({ ...answerNames(deck), trials: 30, turns: 5, seed: 7, holdUp: 0, ...(clauses ? { clauses: true, clauseChanged: (cs: unknown[]) => { changed.push(...(cs as { name: string }[]).map((c) => c.name)); } } : {}) } as LegacyOptions);
    const changed: string[] = [];
    const off = simulateLegacy(deck, o(false)), on = simulateLegacy(deck, o(true));
    expect(changed).not.toContain("Sakura-Tribe Elder");
    const strip = (r: unknown): string => JSON.stringify(r, (k, v) => (k === "unhandled" || k === "needsOpponents" ? undefined : v));
    expect(strip(on)).toBe(strip(off));
  });
});
