/** CLAUSES COMPILED FROM THE CARD FORM (E5b T1): golden cards, tags from Mongo at DERIVE 621 (`__fixtures__/clauses-golden.json`: `card`, and `tags.units` + `tags.abilities`, both FULL). Nothing runs these yet. */
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import type { DeckCard } from "../../types.js";
import { compileClauses, compileClausesDetailed } from "./clauses.js";
import { drawOf } from "../../goldfish.js";
import { objectSatisfies, type ObjectFacts } from "./object.js";
import { FETCHLAND_KEPT, planCard } from "./clause-plan.js";
import { NOTHING_DIES } from "./half-card.js";
import { rowsOf } from "./unhandled.js";

const fx = JSON.parse(readFileSync(new URL("./__fixtures__/clauses-golden.json", import.meta.url), "utf8")) as Record<string, { card: Record<string, unknown>; tags: Record<string, unknown> }>;
const dc = (name: string): DeckCard => { const f = fx[name]; if (!f) throw new Error(`no fixture ${name}`); return { card: f.card, tags: f.tags } as unknown as DeckCard; };
const reasons = (name: string): string[] => compileClausesDetailed(dc(name)).skipped.map((s) => `${s.clause}: ${s.reason}`);

describe("compiled clauses: golden cards", () => {
  test("Faithless Looting: one spell clause, draw 2 then discard 2, in printed order; the flashback keyword is no clause", () => {
    const c = compileClausesDetailed(dc("Faithless Looting"));
    expect(c.skipped).toEqual([]);
    expect(c.defs).toHaveLength(1);
    expect(c.defs[0]).toMatchObject({ id: "Faithless Looting#1", kind: "spell", listen: [], self: false, may: false });
    expect(c.defs[0]!.steps).toEqual([{ op: "draw", amount: { fixed: 2 } }, { op: "discard", amount: { fixed: 2 } }]);
  });
  test("Evolving Wilds: an activated search to the battlefield, tapped; the cost is its own sacrifice (and the tap)", () => {
    const [d, ...rest] = compileClauses(dc("Evolving Wilds"));
    expect(rest).toEqual([]);
    expect(d).toMatchObject({ kind: "activated", cost: { tap: true, sacrifice: [{ amount: "1", subject: { self: true } }] } });
    expect(d!.steps.map((s) => s.op)).toEqual(["search", "put", "shuffle"]);
    expect(d!.steps[1]).toMatchObject({ op: "put", to: "battlefield", state: { tapped: true } });
    expect(d!.steps[0]!.object).toMatchObject({ basic: true, type: "land" });
  });
  test("Sol Ring is a mana unit: skipped, class mana (the mana line owns it)", () => {
    const c = compileClausesDetailed(dc("Sol Ring"));
    expect(c.defs).toEqual([]);
    expect(c.skipped).toMatchObject([{ clause: 1, class: "mana", reason: "mana: mana line" }]);
  });
  test("Austere Command: unhandled by kind (the modal header), whatever its reading says", () => {
    const c = compileClausesDetailed(dc("Austere Command"));
    expect(c.defs).toEqual([]);
    expect(c.skipped[0]).toMatchObject({ clause: 1, reason: "kind: modal", class: "unhandled" });
  });
  test("Rhystic Study: an opponent's trigger is not compiled, and is in needsOpponents", () => {
    expect(compileClauses(dc("Rhystic Study"))).toEqual([]);
    expect(reasons("Rhystic Study")).toEqual(["1: trigger: actor each-opponent"]);
    expect(rowsOf(dc("Rhystic Study"), new Set(), undefined, planCard(dc("Rhystic Study"), false, undefined, NOTHING_DIES)).needsOpponents.map((r) => r.clause)).toEqual([1]);
  });
  test("Tireless Tracker: neither clause compiles (the trigger header says more than the unit holds: `cond: trigger`); the Clue is `create`, E7a's", () => {
    expect(compileClauses(dc("Tireless Tracker"))).toEqual([]);
    expect(reasons("Tireless Tracker")).toEqual(["1: cond: trigger", "2: cond: trigger"]);
  });
  test("Phyrexian Arena: an upkeep trigger, draw 1 then lose 1 life", () => {
    const [d] = compileClauses(dc("Phyrexian Arena"));
    expect(d).toMatchObject({ kind: "triggered", listen: ["upkeep"], self: false, actor: "you" });
    expect(d!.steps).toEqual([{ op: "draw", amount: { fixed: 1 } }, { op: "lose-life", amount: { fixed: 1 } }]);
  });
  test("Elvish Visionary: a self enters trigger, draw 1", () => {
    const [d] = compileClauses(dc("Elvish Visionary"));
    expect(d).toMatchObject({ kind: "triggered", listen: ["enters"], self: true });
    expect(d!.filter).toBeUndefined();
    expect(d!.steps).toEqual([{ op: "draw", amount: { fixed: 1 } }]);
  });
  test("Brainstorm: the put-back goes INTO THE LIBRARY, whose position (on top, any order) the card form does not carry (`zone: library`), so the whole clause is skipped (CF1b: the hand it comes from is carried)", () => {
    expect(compileClauses(dc("Brainstorm"))).toEqual([]);
    expect(reasons("Brainstorm")[0]).toBe("1: zone: library");
  });
  test("a card with no tags or no units compiles nothing", () => {
    expect(compileClausesDetailed({ card: fx["Sol Ring"]!.card, tags: null } as unknown as DeckCard)).toEqual({ defs: [], skipped: [] });
  });

  // LOST: what today's extractor runs and the card form does not read completely. `compile.ts:236` has no `read.complete` check; clauses do. Each pins the old reading AND the reason, so a figure that goes down under E5b has a name.
  test("LOST, link: may. Braids: `drawOf` runs the end-step draw of a clause that says \"you may sacrifice ... If you do, each opponent may sacrifice ...\"; the unit carries no `may` for it", () => {
    expect(drawOf(dc("Braids, Arisen Nightmare"))).toMatchObject({ upkeep: 1, endStep: 1 });
    expect(compileClauses(dc("Braids, Arisen Nightmare"))).toEqual([]);
    expect(reasons("Braids, Arisen Nightmare")[0]).toBe("1: link: may");
  });
  test("LOST, filter: no object. Growth Spiral: `drawOf` runs its draw; the put of a land card FROM THE HAND is carried since CF1b (`from: hand`), and the land card's type is the object the card form still does not hold", () => {
    expect(drawOf(dc("Growth Spiral"))?.once).toBe(1);
    expect(compileClauses(dc("Growth Spiral"))).toEqual([]);
    expect(reasons("Growth Spiral")[0]).toBe("1: filter: no object");
  });
  test("Preordain COMPILES: scry 2 then draw 1 (scry emits its event and no-ops the library: the CEILING in clauses.ts); `drawOf` reads the draw too", () => {
    expect(drawOf(dc("Preordain"))?.once).toBe(1);
    const [d, ...rest] = compileClauses(dc("Preordain"));
    expect(rest).toEqual([]);
    expect(d).toMatchObject({ kind: "spell" });
    expect(d!.steps).toEqual([{ op: "scry", amount: { fixed: 2 } }, { op: "draw", amount: { fixed: 1 } }]);
  });
  test("Sakura-Tribe Elder HAS a complete unit and compiles: an activated search to the battlefield, tapped, for its own sacrifice (the census's 'no unit' was the shadow's mapping, not the unit)", () => {
    const [d, ...rest] = compileClauses(dc("Sakura-Tribe Elder"));
    expect(rest).toEqual([]);
    expect(d).toMatchObject({ kind: "activated", cost: { sacrifice: [{ amount: "1", subject: { self: true } }] } });
    expect(d!.steps.map((x) => x.op)).toEqual(["search", "put", "shuffle"]);
  });
  // THE ANOMALY PINS (E5b T1 follow-up): the same printed shape, different reasons. Quoted from Mongo at DERIVE 621; see the worklist in shadow.md.
  test("CF1b: Terramorphic Expanse (MODEL-sourced row, the grammar's unit adopted), Scalding Tarn (the order check without the cost's verbs) and Polluted Delta (the life payment settled) read complete, like Evolving Wilds", () => {
    for (const n of ["Terramorphic Expanse", "Scalding Tarn", "Polluted Delta", "Evolving Wilds"]) {
      expect((fx[n]!.tags.units as { read: unknown }[])[0]!.read, n).toEqual({ complete: true, unread: [] });
      // The life is a cost the engine pays, so all four compile; the plan leaves each to the land path (`FETCHLAND_KEPT`), which cracks the land and charges none.
      expect(reasons(n), n).toEqual([]);
      expect([...planCard(dc(n), false, undefined, NOTHING_DIES).reasons], n).toEqual([[1, FETCHLAND_KEPT]]);
    }
  });
  test("CF1b: a fetchland compiles: a search of the basic land, the put to the battlefield, the shuffle", () => {
    const [d, ...rest] = compileClauses(dc("Terramorphic Expanse"));
    expect(rest).toEqual([]);
    expect(d!.steps.map((x) => x.op)).toEqual(["search", "put", "shuffle"]);
    expect(d!.steps[0]).toMatchObject({ op: "search", to: "battlefield" });
    expect(compileClauses(dc("Terramorphic Expanse"))[0]!.steps[1]).toMatchObject({ op: "put", to: "battlefield", state: { tapped: true } });
  });
  test("CF1b: a tutor to the hand compiles with `to: hand` on the search and on the put (Demonic Tutor)", () => {
    const [d, ...rest] = compileClauses(dc("Demonic Tutor"));
    expect(rest).toEqual([]);
    expect(d).toMatchObject({ kind: "spell" });
    expect(d!.steps).toMatchObject([{ op: "search", to: "hand" }, { op: "put", to: "hand" }, { op: "shuffle" }]);
  });

  // REVIEW FIXES (E5b T1, Opus review): a ClauseDef states the printed effect faithfully, or the unit does not compile and says why.
  test("CF1b round 4: a sibling clause that reads `link: instead` refuses the whole card (the base clause alone would play the non-instead branch)", () => {
    const base = dc("Faithless Looting");
    const card = { ...base.card, oracleText: "Draw two cards, then discard two cards.\nIf you control a Mountain, draw three cards instead." };
    const units = [...(base.tags!.units as unknown[]), { clause: 2, kind: "spell", steps: [{ op: "draw", amount: { fixed: 3 } }], read: { complete: false, unread: ["link: instead"] } }];
    const withInstead = { card, tags: { ...base.tags, units } } as unknown as DeckCard;
    const c = compileClausesDetailed(withInstead);
    expect(c.defs).toEqual([]);
    expect(c.skipped.map((x) => `${x.clause}: ${x.reason}`)).toContain("1: link: instead (sibling clause)");
    // the same card without the instead sibling compiles its clause
    expect(compileClausesDetailed({ card, tags: base.tags } as unknown as DeckCard).defs).toHaveLength(1);
  });
  test("CF1b round 4, real cards: the tutors with an `instead` sibling (Traverse the Ulvenwald, Caravan Vigil, Demonic Counsel) compile nothing", () => {
    for (const n of ["Traverse the Ulvenwald", "Caravan Vigil", "Demonic Counsel"]) {
      expect(compileClauses(dc(n)), n).toEqual([]);
      expect(reasons(n), n).toContain("1: link: instead (sibling clause)");
    }
  });
  test("1. an additional cost is never dropped: Thrill of Possibility (discard a card) and Crop Rotation (sacrifice a land) do not compile their effect clause", () => {
    for (const n of ["Thrill of Possibility", "Crop Rotation"]) {
      expect(compileClauses(dc(n))).toEqual([]);
      expect(reasons(n)).toContain("2: later: additional-cost (sibling clause)");
    }
    // the sibling is the clause that PRINTS the cost; it keeps its own first reason
    expect(reasons("Thrill of Possibility")[0]).toBe("1: later: additional-cost");
  });
  const facts = (o: Partial<ObjectFacts>): ObjectFacts => ({ isSelf: false, controller: "you", types: [], subtypes: [], supertypes: [], token: false, manaValue: 0, colors: [], tapped: false, ...o });
  test("2. `permanent` is read as what it means: Vizier of Tumbling Sands untaps ANY permanent; Moggcatcher and Dragonstorm search for a Goblin / Dragon PERMANENT card", () => {
    const viz = compileClauses(dc("Vizier of Tumbling Sands"))[0]!.steps[0]!.object as never;
    for (const t of ["land", "creature", "artifact", "enchantment", "planeswalker"]) expect(objectSatisfies(viz, facts({ types: [t], controller: "opp" }))).toBe(true);
    expect(objectSatisfies(viz, facts({ types: ["instant"] }))).toBe(false);
    expect(objectSatisfies(viz, facts({ types: ["land"], isSelf: true }))).toBe(false); // "another"
    for (const [n, sub] of [["Moggcatcher", "goblin"], ["Dragonstorm", "dragon"]] as const) {
      const f = compileClauses(dc(n))[0]!.steps[0]!.object as never;
      expect(objectSatisfies(f, facts({ types: ["creature"], subtypes: [sub] }))).toBe(true);
      expect(objectSatisfies(f, facts({ types: ["instant"], subtypes: [sub] }))).toBe(false);
      expect(objectSatisfies(f, facts({ types: ["creature"], subtypes: ["elf"] }))).toBe(false);
    }
  });
  test("2b. Pristine Angel's cast trigger (`a spell`) is either carried whole or refused: never a filter that matches nothing", () => {
    const c = compileClausesDetailed(dc("Pristine Angel"));
    const d = c.defs.find((x) => x.clause === 3);
    if (d === undefined) expect(c.skipped.find((x) => x.clause === 3)!.reason).toMatch(/^filter: type/);
    else expect(d.filter === undefined || objectSatisfies(d.filter, facts({ types: ["instant"] }))).toBe(true);
  });
  test("3. scope is carried: Wilderness Reclamation untaps ALL lands (amount all); Steel Overseer puts one +1/+1 counter on EACH artifact creature", () => {
    const [w] = compileClauses(dc("Wilderness Reclamation"));
    expect(w!.steps[0]).toMatchObject({ op: "untap", scope: "all", amount: { all: true } });
    const [o] = compileClauses(dc("Steel Overseer"));
    expect(o!.steps[0]).toMatchObject({ op: "add-counter", scope: "each", amount: { fixed: 1 }, counter: "+1/+1" });
  });
  test("3b. a targeted step says so: Vizier's untap is `scope: target` and `target: true`", () => {
    expect(compileClauses(dc("Vizier of Tumbling Sands"))[0]!.steps[0]).toMatchObject({ scope: "target", target: true });
  });
  test("4. add-mana in a non-mana unit is refused until its output is carried: Rapturous Moment", () => {
    expect(compileClauses(dc("Rapturous Moment"))).toEqual([]);
    expect(reasons("Rapturous Moment")).toEqual(["1: step: mana unread"]);
  });
  test("5. add-counter carries its counter kind: Wall of Limbs' +1/+1; Blast Zone's X charge counters are refused for the {X} of their cost, which no activation pays", () => {
    expect(compileClauses(dc("Blast Zone")).find((x) => x.clause === 3)).toBeUndefined();
    expect(reasons("Blast Zone")).toContain("3: action: pay mana {X}");
    expect(compileClauses(dc("Wall of Limbs"))[0]!.steps[0]).toMatchObject({ op: "add-counter", counter: "+1/+1", object: "self" });
  });
});
