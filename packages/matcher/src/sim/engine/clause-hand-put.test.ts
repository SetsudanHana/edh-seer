/** A LAND CARD PUT ONTO THE BATTLEFIELD FROM THE HAND RUNS ON THE CLAUSE PATH (E5b-F4 T5, #1993). Real rows from Mongo at DERIVE 628 (`__fixtures__/clause-hand-put-cards.json`), oracle text as stored:
 *    Growth Spiral "Draw a card. You may put a land card from your hand onto the battlefield."
 *    Eureka Moment "Draw two cards. You may put a land card from your hand onto the battlefield."
 *    Lessons from Life "Draw three cards. You may put a land card from your hand onto the battlefield tapped."
 *  Putting a land onto the battlefield is not playing it (CR 305.4): it does not count against the turn's land plays (CR 305.2). With no land card in the hand nothing happens (CR 609.3). */
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import type { DeckCard } from "../../types.js";
import { answerNames } from "../held-answers.js";
import { simulateLegacy, zoneCheck, type LegacyOptions } from "./legacy.js";
import { planCard } from "./clause-plan.js";
import { runClause, unrunnable, type ExecEnv } from "./clause-exec.js";
import { EV_ENTERS, EV_LAND_PLAY } from "./events.js";
import type { ClauseDef, ClauseStep } from "./clauses.js";

const fx = JSON.parse(readFileSync(new URL("./__fixtures__/clause-hand-put-cards.json", import.meta.url), "utf8")) as Record<string, { card: Record<string, unknown>; tags: Record<string, any> }>;
const real = (n: string): DeckCard => structuredClone(fx[n]) as unknown as DeckCard;
const runOf = (n: string): ClauseDef[] => planCard(real(n), false).run as ClauseDef[];

function env(may = true): { e: ExecEnv<string>; log: string[] } {
  const log: string[] = [];
  const e = { draw: () => log.push("draw"), emit: (k: number) => log.push(`emit ${k}`), step: () => {}, putFromHand: (s: ClauseStep) => log.push(`putFromHand${s.state?.tapped === true ? " tapped" : ""}`), may: () => may } as unknown as ExecEnv<string>;
  return { e, log };
}

describe("the clause is read and run", () => {
  test.each(["Growth Spiral", "Eureka Moment", "Lessons from Life"])("%s: the card is whole and its put compiles as a land from the hand", (n) => {
    const p = planCard(real(n), false);
    expect(p.refusal, n).toBeUndefined();
    const put = p.run.flatMap((d) => d.steps).find((s) => s.op === "put")!;
    expect(put).toMatchObject({ op: "put", from: "hand", to: "battlefield", may: true, object: { type: "land" } });
  });
  test("Growth Spiral: draw, then the land is put (printed order, CR 608.2c)", () => {
    const { e, log } = env();
    for (const d of runOf("Growth Spiral")) runClause(d, e, "GS");
    expect(log.filter((l) => !l.startsWith("emit"))).toEqual(["draw", "putFromHand"]);
  });
  test("Lessons from Life: three draws, then the land is put tapped", () => {
    const { e, log } = env();
    for (const d of runOf("Lessons from Life")) runClause(d, e, "LfL");
    expect(log).toEqual(["draw", "draw", "draw", "putFromHand tapped"]);
  });
  test("a \"no\" to the may puts nothing (CR 603.5)", () => {
    const { e, log } = env(false);
    for (const d of runOf("Eureka Moment")) runClause(d, e, "EM");
    expect(log).toEqual(["draw", "draw"]);
  });
  test("only a land from a spell is run: another class, a trigger, a put after a search are refused", () => {
    const def = runOf("Growth Spiral")[0]!;
    expect(unrunnable(def)).toBeUndefined();
    const put = def.steps[1]!;
    expect(unrunnable({ ...def, steps: [def.steps[0]!, { ...put, object: { type: "creature" } } as ClauseStep] })).toBe("step: put from hand, not a land");
    expect(unrunnable({ ...def, kind: "triggered", listen: ["enters"], self: true, actor: "you" })).toBe("step: put from hand in a trigger");
    expect(unrunnable({ ...def, steps: [def.steps[0]!, { ...put, to: "hand" } as ClauseStep] })).toBe("zone: put to hand");
  });
});

describe("in a simulated game", () => {
  const forest = (): DeckCard => ({ card: { id: "f", name: "Forest", oracleText: "({T}: Add {G}.)", typeLine: "Basic Land — Forest", keywords: [], layout: "normal", manaValue: 0, manaCost: "", colors: [], power: null, toughness: null, producedMana: ["G"] } as never, tags: JSON.parse(readFileSync(new URL("./__fixtures__/clause-zones-cards.json", import.meta.url), "utf8")).Forest.tags });
  const free = (n: string): DeckCard => { const dc = real(n); dc.card = { ...dc.card, manaCost: "{0}", manaValue: 0 } as never; return dc; };
  /** Per trial, turn 1: the land plays, the Forests that entered, and the tapped state of the lands on the board when the clause's last step has run. */
  function turn1(name: string, lib: DeckCard[]): { plays: number[]; enters: number[]; tapped: number[] } {
    const deck = [free(name), ...lib];
    const plays: number[] = [], enters: number[] = [], tapped: number[] = [];
    const was = zoneCheck.on;
    zoneCheck.on = true;
    try {
      simulateLegacy(deck, { ...answerNames(deck), trials: 20, turns: 2, seed: 5, holdUp: 0, mulligan: false, forceName: name, forceTurn: 1, cardsAvailable: "perGame", clauses: true,
        clauseTrace: (e: { kind: string; event: number; card: string; trial: number; turn: number; clause?: string }) => {
          if (e.turn !== 1) return;
          if (e.kind === "emit") {
            if (e.event === EV_LAND_PLAY) plays[e.trial] = (plays[e.trial] ?? 0) + 1;
            if (e.event === EV_ENTERS && e.card === "Forest") { enters[e.trial] = (enters[e.trial] ?? 0) + 1; tapped[e.trial] = zoneCheck.board.filter((p) => p.land !== undefined && p.tapped === true && p.enteredTurn === 1).length; }
          }
        } } as LegacyOptions);
    } finally { zoneCheck.on = was; }
    return { plays: plays.filter((x) => x !== undefined), enters: enters.filter((x) => x !== undefined), tapped: tapped.filter((x) => x !== undefined) };
  }
  test.each(["Growth Spiral", "Eureka Moment"])("%s: turn 1 has one land PLAY and two lands enter (the put is no play, CR 305.4)", (n) => {
    const r = turn1(n, Array.from({ length: 39 }, forest));
    expect(r.enters.length).toBeGreaterThan(0);
    for (let i = 0; i < r.enters.length; i++) { expect(r.plays[i], `${n} plays`).toBe(1); expect(r.enters[i], `${n} enters`).toBe(2); }
  });
  test("Lessons from Life: the land it puts enters tapped", () => {
    const r = turn1("Lessons from Life", Array.from({ length: 39 }, forest));
    for (let i = 0; i < r.enters.length; i++) { expect(r.plays[i]).toBe(1); expect(r.enters[i]).toBe(2); expect(r.tapped[i], "the put land is the one tapped land").toBe(1); }
  });
  test("with no land card in the hand nothing is put: the spell's only land is none, and no land enters but the draws' play", () => {
    // A deck of 39 one-card spells that cost more than turn 1 can pay: the hand holds no land.
    const spell = (): DeckCard => ({ card: { id: "s", name: "Boulder", oracleText: "", typeLine: "Artifact", keywords: [], layout: "normal", manaValue: 9, manaCost: "{9}", colors: [], power: null, toughness: null } as never, tags: null });
    const r = turn1("Growth Spiral", Array.from({ length: 39 }, spell));
    expect(r.enters.length).toBe(0);
    expect(r.plays.length).toBe(0);
  });
});
