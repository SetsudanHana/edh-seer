/** A "CHOOSE ONE" CARD RUNS ITS ONE RUNNABLE MODE ON THE CLAUSE PATH (E5b-F7 T13, #1993). Real rows from Mongo at DERIVE 635 (`__fixtures__/clause-modal-cards.json`), oracle text as stored:
 *    Aether Channeler "When this creature enters, choose one —\n• Create a 1/1 white Bird creature token with flying.\n• Return another target nonland permanent to its owner's hand.\n• Draw a card."
 *    The Mightstone and Weakstone "When The Mightstone and Weakstone enters, choose one —\n• Draw two cards.\n• Target creature gets -5/-5 until end of turn.\n{T}: Add {C}{C}. ..."
 *  CR 700.2, 700.2a, 700.2b: a modal triggered ability has its mode chosen as it is put on the stack, and a mode that cannot be chosen (here: one the engine cannot run whole) is not. The policy takes the mode the flag-off extractor acts on (a draw, then a search), else the first runnable benefit mode, in printed order. */
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import type { DeckCard } from "../../types.js";
import { drawOf } from "../../goldfish.js";
import { answerNames } from "../held-answers.js";
import { simulateLegacy, type LegacyOptions } from "./legacy.js";
import { planCard } from "./clause-plan.js";
import { unrunnable } from "./clause-exec.js";
import type { ClauseDef } from "./clauses.js";

const fx = JSON.parse(readFileSync(new URL("./__fixtures__/clause-modal-cards.json", import.meta.url), "utf8")) as Record<string, { card: Record<string, unknown>; tags: Record<string, any> }>;
const real = (n: string): DeckCard => structuredClone({ card: fx[n]!.card, tags: fx[n]!.tags }) as unknown as DeckCard;
const AC = "Aether Channeler";
const planOf = (dc: DeckCard): ReturnType<typeof planCard> => planCard(dc, false);
/** Aether Channeler with its three modes replaced (each a list of steps). */
const withModes = (modes: Record<string, unknown>[][], extra: Record<string, unknown> = {}): DeckCard => { const dc = real(AC); const u = dc.tags!.units![0] as any; u.modes = { ...u.modes, ...extra, modes }; return dc; };
const create = { op: "create", amount: { fixed: 1 }, abilities: [1] }, bounce = { op: "return", abilities: [2] }, draw = { op: "draw", amount: { fixed: 1 }, abilities: [3] };
const forests = (n: number): DeckCard[] => Array.from({ length: n }, () => real("Forest"));

describe("the real row is read and the one runnable mode is chosen", () => {
  test("Aether Channeler: the card is whole and runs one clause whose steps are the draw; the token and the bounce are not run", () => {
    const p = planOf(real(AC));
    expect(p.refusal).toBeUndefined();
    expect(p.run).toHaveLength(1);
    const d = p.run[0]! as ClauseDef;
    expect(d).toMatchObject({ kind: "triggered", listen: ["enters"], self: true });
    expect(d.steps.map((s) => [s.op, s.amount])).toEqual([["draw", { fixed: 1 }]]);
    expect(d.modes).toMatchObject({ choose: 1 });
    expect(d.modes!.modes[d.modes!.chosen!]).toEqual(d.steps);
    expect(unrunnable(d)).toBeUndefined();
    // no mode that makes a token (create waits for E7) is ever the chosen one
    expect(d.steps.some((s) => s.op === "create" || s.op === "return")).toBe(false);
  });
  test("the flag-off extractor acts on the same mode: drawOf draws one card when it enters, and so does the clause path's chosen mode", () => {
    expect(drawOf(real(AC))).toMatchObject({ once: 1 });
    expect((planOf(real(AC)).run[0]! as ClauseDef).steps.filter((s) => s.op === "draw").reduce((n, s) => n + (s.amount as { fixed: number }).fixed, 0)).toBe(1);
  });
  test.each([[[[create], [bounce], [draw]]], [[[draw], [create], [bounce]]], [[[bounce], [draw], [create]]], [[[create], [draw]]], [[[draw]]]])("whatever place the draw mode holds in the list it is the one chosen: %j", (modes) => {
    const p = planOf(withModes(modes as never));
    expect(p.refusal).toBeUndefined();
    expect((p.run[0]! as ClauseDef).steps.map((s) => s.op)).toEqual(["draw"]);
  });
  test("a mode that would cost us something (a discard) is never chosen, even when it comes first", () => {
    const p = planOf(withModes([[{ op: "discard", amount: { fixed: 1 }, abilities: [1] }], [{ op: "scry", amount: { fixed: 1 }, abilities: [2] }]]));
    expect((p.run[0]! as ClauseDef).steps.map((s) => s.op)).toEqual(["scry"]);
  });
  test("a draw is preferred over any other benefit mode, whatever the order", () => {
    const counter = { op: "scry", amount: { fixed: 1 }, abilities: [1] };
    expect(((planOf(withModes([[counter], [draw]])).run[0]! as ClauseDef).steps.map((s) => s.op))).toEqual(["draw"]);
    expect(((planOf(withModes([[draw], [counter]])).run[0]! as ClauseDef).steps.map((s) => s.op))).toEqual(["draw"]);
  });
  test("with no draw or search among them, the first runnable mode in printed order is chosen", () => {
    const life = { op: "gain-life", amount: { fixed: 3 }, abilities: [1] }, counter = { op: "scry", amount: { fixed: 1 }, abilities: [2] };
    expect(((planOf(withModes([[create], [life], [counter]])).run[0]! as ClauseDef).steps.map((s) => s.op))).toEqual(["gain-life"]);
    expect(((planOf(withModes([[create], [counter], [life]])).run[0]! as ClauseDef).steps.map((s) => s.op))).toEqual(["scry"]);
  });
  test("a mode that compiles but cannot be run whole (gain X life) is never chosen", () => {
    const p = planOf(withModes([[{ op: "gain-life", amount: { x: true }, abilities: [1] }], [{ op: "scry", amount: { fixed: 1 }, abilities: [2] }]]));
    expect((p.run[0]! as ClauseDef).steps.map((s) => s.op)).toEqual(["scry"]);
    expect((p.run[0]! as ClauseDef).modes!.modes).toHaveLength(2);
  });
  test("when no mode can be run the card stays refused, and the reason says no mode runs", () => {
    const p = planOf(withModes([[create], [bounce]]));
    expect(p.run).toEqual([]);
    expect(p.reasons.get(1)).toMatch(/^kind: modal \(no mode can be run/);
  });
  test("choose two, and choose one or more, stay refused", () => {
    expect(planOf(withModes([[create], [draw]], { choose: 2 })).reasons.get(1)).toBe("kind: modal");
    expect(planOf(withModes([[create], [draw]], { upTo: true })).reasons.get(1)).toBe("kind: modal");
  });
  test("a unit that is not read completely stays refused whatever its modes (The Mightstone and Weakstone: an unread -5/-5 mode)", () => {
    const p = planOf(real("The Mightstone and Weakstone"));
    expect(p.run).toEqual([]);
    expect(p.reasons.get(1)).toMatch(/op: modify-pt/);
  });
});

describe("the not-run report", () => {
  test("flag off a modal clause is NOT handled (the old engine has no modal choice); flag on the chosen mode is run", () => {
    const rows = (clauses: boolean): { clause: number; reason: string }[] => {
      const d = [real(AC), ...forests(59)];
      const r = simulateLegacy(d, { ...answerNames(d), trials: 4, turns: 3, seed: 3, holdUp: 0, reportUnhandled: true, ...(clauses ? { clauses: true } : {}) } as LegacyOptions);
      return r.unhandled!.filter((u) => u.card === AC && u.clause >= 0).map((u) => ({ clause: u.clause, reason: u.reason }));
    };
    expect(rows(false).map((r) => r.reason)).toContain("kind: modal");
    expect(rows(true)).toEqual([]);
  });
});

describe("in a simulated game", () => {
  const deck = (): DeckCard[] => { const dc = real(AC); dc.card = { ...dc.card, name: "Free Channeler", manaCost: "{0}", manaValue: 0 } as never; return [dc, ...forests(59)]; };
  interface Row { trial: number; turn: number; ev: string; kind: number; card: string; clause?: string; hand: number }
  const rows: Row[] = [];
  const d0 = deck();
  simulateLegacy(d0, { ...answerNames(d0), trials: 60, turns: 4, seed: 9, holdUp: 0, mulligan: false, forceName: "Free Channeler", forceTurn: 1, cardsAvailable: "perGame", clauses: true,
    clauseTrace: (e: { trial: number; turn: number; kind: string; event: number; card: string; clause?: string; hand: number }) => { rows.push({ trial: e.trial, turn: e.turn, ev: e.kind, kind: e.event, card: e.card, clause: e.clause, hand: e.hand }); } } as unknown as LegacyOptions);
  test("each time it enters it runs ONE step, a draw: no token is made and nothing returns to the hand", () => {
    const steps = rows.filter((r) => r.ev === "step" && r.clause === "Free Channeler#1");
    expect(steps.length, "clause runs").toBeGreaterThan(40);
    expect(new Set(steps.map((r) => r.card))).toEqual(new Set(["draw"]));
    const trials = new Set(rows.map((r) => r.trial));
    for (const t of trials) expect(steps.filter((r) => r.trial === t).length, `trial ${t}`).toBeLessThanOrEqual(1);
    for (const t of trials) {
      const end = rows.find((r) => r.trial === t && r.ev === "resolve-end" && r.clause === "Free Channeler#1");
      const fire = rows.find((r) => r.trial === t && r.ev === "fire" && r.clause === "Free Channeler#1");
      if (end !== undefined && fire !== undefined) expect(end.hand - fire.hand, `trial ${t}: +1 card`).toBe(1);
    }
  });
});
