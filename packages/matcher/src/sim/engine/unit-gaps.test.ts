/** THE ENGINE GAP OF A UNIT (E5c-2): pure, over `steps[].op`, `trigger.events`, `modes` and `kind`. Synthetic units; the card-level behaviour is in `unhandled.test.ts`. */
import { describe, expect, test } from "vitest";
import type { Step, Unit } from "@edh-seer/tagger/schema";
import * as census from "../clause-census.js";
import { classOfUnit, E5B_COVERAGE, E5B_TRIGGER_VERBS, engineReasons, e4aClause, stepVerb, unitVerbs, unpaidUnits } from "./unit-gaps.js";

const unit = (steps: Partial<Step>[], over: Partial<Unit> = {}): Unit => ({ clause: 1, kind: "spell", steps: steps as Step[], read: { complete: true, unread: [] }, ...over });

describe("engineReasons", () => {
  test("a unit of covered ops has none", () => {
    expect(engineReasons(unit([{ op: "draw" }, { op: "add-mana" }, { op: "search" }, { op: "shuffle" }, { op: "create" }]), "Draw a card.")).toEqual([]);
  });
  test("ops the card form has and the engine does not run are `action:`; a step with no Op is `unit:` by its stored verb", () => {
    expect(engineReasons(unit([{ op: "destroy" }, { op: "exile" }, { op: "damage" }, { op: "remove-counter" }, { op: "tap" }, { op: "pay" }]), "x")).toEqual(["action: destroy, exile, deal-damage, remove-counter, tap, pay"]);
    expect(engineReasons(unit([{ op: "other", verb: "grant-ability" }]), "x")).toEqual(["unit: grant-ability"]);
  });
  test("a put or return to a zone other than the hand or battlefield is outside; a shuffle into a library is a put:library", () => {
    expect(engineReasons(unit([{ op: "put", to: "graveyard" }, { op: "return", to: "hand" }]), "x")).toEqual(["action: put:graveyard"]);
    expect(engineReasons(unit([{ op: "shuffle" }]), "Shuffle it into your library.")).toEqual(["action: put:library"]);
    expect(engineReasons(unit([{ op: "shuffle" }]), "Search your library, then shuffle.")).toEqual([]);
  });
  test("cost-modify: a reduction of ours is covered, a tax is not", () => {
    expect(engineReasons(unit([{ op: "other", verb: "cost-modify" }], { kind: "static" }), "Creature spells you cast cost {1} less to cast.")).toEqual([]);
    expect(engineReasons(unit([{ op: "other", verb: "cost-modify" }], { kind: "static" }), "Noncreature spells cost {1} more to cast.")).toEqual(["unit: cost-modify:tax"]);
  });
  test("a MANA ability whose cost uses a resource the engine's mana lines refuse is `action: pay ...` (Phyrexian Tower, Vivid Crag); a plain tap, mana or life cost is not; a non-mana unit's cost is no engine gap here", () => {
    const m = (cost: Unit["cost"]): Unit => unit([{ op: "add-mana" }], { kind: "activated", mana: true, ...(cost ? { cost } : {}) });
    expect(engineReasons(m({ tap: true, sacrifice: [{ amount: "a", subject: { types: ["creature"] } as never }] }), "x")).toEqual(["action: pay sacrifice"]);
    expect(engineReasons(m({ tap: true, removeCounter: [{ amount: "a", subject: { self: true }, counter: "charge" }] }), "x")).toEqual(["action: pay remove-counter"]);
    expect(engineReasons(m({ tap: true, mana: "{1}", life: "1" }), "x")).toEqual([]);
    // a fetch pays its own sacrifice (a fetchland, Sakura-Tribe Elder); another permanent's (Wight of the Reliquary) is never paid
    expect(engineReasons(unit([{ op: "search" }], { kind: "activated", cost: { tap: true, sacrifice: [{ amount: "a", subject: { self: true } }] } }), "x")).toEqual([]);
    expect(engineReasons(unit([{ op: "search" }], { kind: "activated", cost: { tap: true, sacrifice: [{ amount: "another", subject: { types: ["creature"] } as never }] } }), "x")).toEqual(["action: pay sacrifice"]);
    // a mana ability that sacrifices its own card is never tapped (`playableLines`: not a self-sacrifice)
    expect(engineReasons(m({ tap: true, sacrifice: [{ amount: "a", subject: { self: true } }] }), "x")).toEqual(["action: pay sacrifice"]);
  });
  test("any other ACTIVATED unit: a draw that sacrifices (even itself), pays life or discards is `action: pay`; a mana-and-tap draw is not", () => {
    const d = (cost: Unit["cost"]): Unit => unit([{ op: "draw" }], { kind: "activated", ...(cost ? { cost } : {}) });
    expect(engineReasons(d({ tap: true, mana: "{2}", sacrifice: [{ amount: "1", subject: { self: true } }] }), "x")).toEqual(["action: pay sacrifice"]);
    expect(engineReasons(d({ tap: true, life: "2" }), "x")).toEqual(["action: pay life"]);
    expect(engineReasons(d({ mana: "{1}", discard: [{ amount: "1", subject: { types: [] } as never }] }), "x")).toEqual(["action: pay discard"]);
    expect(engineReasons(d({ tap: true, mana: "{2}" }), "x")).toEqual([]);
    expect(engineReasons(unit([{ op: "draw" }], { kind: "spell", cost: { sacrifice: [{ amount: "1", subject: { self: true } }] } }), "x")).toEqual([]);
  });
  test("a modal unit is `kind: modal`, first of the order", () => {
    expect(engineReasons(unit([{ op: "exile" }], { modes: { choose: 1, modes: [[{ op: "draw" } as Step]] } }), "x")).toEqual(["kind: modal", "action: exile"]);
  });
  test("a triggered unit: no event is `trigger: none derived`; an event outside E5b's list is named; one inside is fine", () => {
    expect(engineReasons(unit([{ op: "draw" }], { kind: "triggered" }), "x")).toEqual(["trigger: none derived"]);
    expect(engineReasons(unit([{ op: "draw" }], { kind: "triggered", trigger: { events: ["attacks", "enters"] } }), "x")).toEqual(["trigger: attacks"]);
    expect(engineReasons(unit([{ op: "draw" }], { kind: "triggered", trigger: { events: ["enters", "dies"] } }), "x")).toEqual([]);
  });
  test("the documented order: kind, trigger, action, unit", () => {
    const u = unit([{ op: "destroy" }, { op: "other", verb: "cant" }], { kind: "triggered", trigger: { events: ["attacks"] }, modes: { choose: 1, modes: [] } });
    expect(engineReasons(u, "x").map((r) => r.split(":")[0])).toEqual(["kind", "trigger", "action", "unit"]);
  });
});

describe("the verbs and the class", () => {
  test("stepVerb: op names, alias, damage to you", () => {
    expect(stepVerb({ op: "damage" }, "This land deals 1 damage to you.")).toBe("deal-damage:self");
    expect(stepVerb({ op: "damage" }, "Deal 3 damage to any target.")).toBe("deal-damage");
    expect(stepVerb({ op: "other", verb: "investigate" }, "Investigate.")).toBe("create");
    expect(stepVerb({ op: "other", verb: "none" }, "x")).toBeNull();
    expect(unitVerbs(unit([{ op: "draw" }, { op: "other", verb: "none" }]), "x")).toEqual(["draw"]);
  });
  test("classOfUnit: the census's table (benefit / drawback / unknown), an opponent-aimed drawback a benefit, riders a drawback", () => {
    expect(classOfUnit(unit([{ op: "draw" }, { op: "add-mana" }]), "x", "spell", 0)).toBe("benefit");
    expect(classOfUnit(unit([{ op: "sacrifice" }]), "Sacrifice a creature.", "spell", 0)).toBe("drawback");
    expect(classOfUnit(unit([{ op: "sacrifice" }]), "Each opponent sacrifices a creature.", "spell", 0)).toBe("benefit");
    expect(classOfUnit(unit([{ op: "draw" }, { op: "sacrifice" }]), "Draw a card. Sacrifice a creature.", "spell", 0)).toBe("unknown");
    expect(classOfUnit(unit([{ op: "add-mana" }]), "Add {C}.", "spell", 1)).toBe("unknown");
    expect(classOfUnit(unit([{ op: "destroy" }]), "Destroy target creature.", "spell", 0)).toBe("unknown");
    expect(classOfUnit(unit([]), "x", "static", 0)).toBe("unknown");
  });
});

describe("e4aClause", () => {
  test("a land's static clause that is nothing but the enters-tapped condition", () => {
    expect(e4aClause(true, "static", "This land enters tapped.")).toBe(true);
    expect(e4aClause(true, undefined, "This land enters tapped unless you control two or more basic lands.")).toBe(true);
    expect(e4aClause(false, "static", "This artifact enters tapped.")).toBe(false);
    expect(e4aClause(true, "static", "This land enters tapped with two charge counters on it.")).toBe(false);
    expect(e4aClause(true, "triggered", "When this land enters, it enters tapped.")).toBe(false);
  });
});

describe("the census shares these sets (they moved here, one definition)", () => {
  test("clause-census re-exports the same coverage and trigger sets", () => {
    expect(census.E5B_COVERAGE).toBe(E5B_COVERAGE);
    expect(census.E5B_TRIGGER_VERBS).toBe(E5B_TRIGGER_VERBS);
  });
});

describe("CF3a: a limit the engine does not honour refuses the unit (structural, not by the unread words)", () => {
  test("a trigger's once-a-turn limits and CR 603.2h's 'Do this only once each turn' are `limits: once-per-turn (engine)`", () => {
    const t = (trigger: Unit["trigger"], limits?: Unit["limits"]): Unit => unit([{ op: "draw" }], { kind: "triggered", trigger, ...(limits ? { limits } : {}) });
    expect(engineReasons(t({ events: ["dies"], oncePerTurn: true }), "x")).toEqual(["limits: once-per-turn (engine)"]);
    expect(engineReasons(t({ events: ["gain-life"], firstEachTurn: true }), "x")).toEqual(["limits: once-per-turn (engine)"]);
    expect(engineReasons(t({ events: ["cast"] }, { doOnce: true }), "x")).toEqual(["limits: once-per-turn (engine)"]);
    expect(engineReasons(t({ events: ["dies"] }), "x")).toEqual([]);
  });
  test("an activation's timing, per-turn count and condition are `limits: activation (engine)`; a loyalty limit alone is the legacy path's", () => {
    const a = (limits: Unit["limits"]): Unit => unit([{ op: "draw" }], { kind: "activated", limits });
    expect(engineReasons(a({ timing: "sorcery" }), "x")).toEqual(["limits: activation (engine)"]);
    expect(engineReasons(a({ perTurn: 1 }), "x")).toEqual(["limits: activation (engine)"]);
    expect(engineReasons(a({ if: { kind: "initiative", text: "you have the initiative" } }), "x")).toEqual(["limits: activation (engine)"]);
    expect(engineReasons(a({ loyalty: true }), "x")).toEqual([]);
  });
});

describe("#1993: while no extra cost is paid, a cost the form reads is refused in the words it always was", () => {
  const read = { complete: true, unread: [] as string[] }, one = { amount: "1", subject: { control: "you", token: null } } as never;
  test("a spell's additional cost is its old unread clause, its verbs still steps", () => {
    const [u] = unpaidUnits([{ clause: 1, kind: "spell", additional: { discard: [one] }, costAbilities: [0], steps: [], read }]);
    expect(u).toEqual({ clause: 1, kind: "spell", costAbilities: [0], steps: [{ op: "discard" }], read: { complete: false, unread: ["later: additional-cost"] } });
    expect(unitVerbs(unpaidUnits([{ clause: 1, kind: "static", additional: { life: "3" }, steps: [], read }])[0]!, "x")).toEqual(["lose-life"]);
    expect(unpaidUnits([{ clause: 1, kind: "static", additional: { life: "3" }, steps: [], read }])[0]!.read.unread).toEqual(["kind: static-effect", "op: pay", "later: additional-cost"]);
  });
  test("`cost: words left over` is no reason here, and a list with neither is the same array", () => {
    const left: Unit = { clause: 2, kind: "activated", cost: { sacrifice: [one] }, steps: [{ op: "draw" }], read: { complete: false, unread: ["cost: words left over"] } };
    expect(unpaidUnits([left])[0]!.read).toEqual(read);
    expect(engineReasons(unpaidUnits([left])[0]!, "Draw a card.", true)).toEqual(["action: pay sacrifice"]);
    const plain: Unit[] = [{ clause: 1, kind: "spell", steps: [{ op: "draw" }], read }];
    expect(unpaidUnits(plain)).toBe(plain);
    // A put that repeats its search's words (DERIVE 639): the reason is back, in derive's order, and the mark is gone.
    const found = (unread: string[]): unknown => unpaidUnits([{ clause: 1, kind: "spell", steps: [], read: { complete: unread.length === 0, unread, foundPut: true } }])[0]!.read;
    expect(found([])).toEqual({ complete: false, unread: ["filter: no object"] });
    expect(found(["cond: if", "filter: counter kind"])).toEqual({ complete: false, unread: ["cond: if", "filter: no object", "filter: counter kind"] });
    expect(found(["cost: words left over"])).toEqual({ complete: false, unread: ["filter: no object"] });
  });
  test("War Room's life by colours is a cost nobody pays here: `other`, as its words were", () => {
    expect(engineReasons({ clause: 2, kind: "activated", cost: { mana: "{3}", tap: true, lifeCount: "commander-colors" }, steps: [{ op: "draw" }], read }, "Draw a card.", true)).toEqual(["action: pay other"]);
  });
});
