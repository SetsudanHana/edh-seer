/** CLAUSES COMPILED FROM THE CARD FORM (E5b T1): golden cards, tags from Mongo at DERIVE 621 (`__fixtures__/clauses-golden.json`: `card`, and `tags.units` + `tags.abilities`, both FULL). Nothing runs these yet. */
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import type { DeckCard } from "../../types.js";
import { compileClauses, compileClausesDetailed } from "./clauses.js";
import { drawOf } from "../../goldfish.js";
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
    expect(rowsOf(dc("Rhystic Study"), new Set(["draw"])).needsOpponents.map((r) => r.clause)).toEqual([1]);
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
  test("Brainstorm: the put-back goes to a zone the card form does not carry (`zone: hand`), so the whole clause is skipped", () => {
    expect(compileClauses(dc("Brainstorm"))).toEqual([]);
    expect(reasons("Brainstorm")[0]).toBe("1: zone: hand");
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
  test("LOST, zone: hand. Growth Spiral: `drawOf` runs its draw; the put of a land from the hand to the battlefield names a zone no step carries", () => {
    expect(drawOf(dc("Growth Spiral"))?.once).toBe(1);
    expect(compileClauses(dc("Growth Spiral"))).toEqual([]);
    expect(reasons("Growth Spiral")[0]).toBe("1: zone: hand");
  });
  test("LOST, action: scry. Preordain: `drawOf` runs the draw; the unit is complete and the engine has no scry in T1's list (spec 2.4 has it: owner-approved no-op)", () => {
    expect(drawOf(dc("Preordain"))?.once).toBe(1);
    expect(compileClauses(dc("Preordain"))).toEqual([]);
    expect(reasons("Preordain")[0]).toBe("1: action: scry (not in T1)");
  });
  test("LOST, order: unverified. Terramorphic Expanse: the old fetch activation runs (`fetchesLand`); the unit is model-sourced and its step order unconfirmed, while Evolving Wilds (the same text, grammar-read) compiles", () => {
    expect(compileClauses(dc("Terramorphic Expanse"))).toEqual([]);
    expect(reasons("Terramorphic Expanse")[0]).toBe("1: order: unverified");
  });
});
