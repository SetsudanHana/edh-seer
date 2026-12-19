/** AN ADDITIONAL LAND PLAY RUNS ON THE CLAUSE PATH (E5b-F4 T7, #1993). Real rows from Mongo at DERIVE 627 (`__fixtures__/clause-lands-cards.json`), oracle text as stored:
 *    Explore "You may play an additional land this turn. / Draw a card."
 *    Urban Evolution "Draw three cards. You may play an additional land this turn."
 *  A player can normally play one land a turn, and a continuous effect may raise that number (CR 305.2); the count of lands that may be played is compared with the count played (CR 305.2a). The effect lasts as long as the spell says, "this turn" (CR 611.2a), and ends at the cleanup (CR 514.2). */
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import type { DeckCard } from "../../types.js";
import { answerNames } from "../held-answers.js";
import { simulateLegacy, type LegacyOptions } from "./legacy.js";
import { planCard } from "./clause-plan.js";
import { runClause, unrunnable, type ExecEnv } from "./clause-exec.js";
import { EV_ENTERS, EV_LAND_PLAY } from "./events.js";
import type { ClauseDef, ClauseStep } from "./clauses.js";

const fx = JSON.parse(readFileSync(new URL("./__fixtures__/clause-lands-cards.json", import.meta.url), "utf8")) as Record<string, { card: Record<string, unknown>; tags: Record<string, any> }>;
const real = (n: string): DeckCard => structuredClone(fx[n]) as unknown as DeckCard;
const runOf = (n: string): ClauseDef[] => planCard(real(n), false).run as ClauseDef[];

function env(): { e: ExecEnv<string>; log: string[] } {
  const log: string[] = [];
  const e = { draw: () => log.push("draw"), emit: (k: number) => log.push(`emit ${k}`), step: () => {}, extraLand: (n: number) => log.push(`extraLand ${n}`), may: () => true } as unknown as ExecEnv<string>;
  return { e, log };
}

describe("the clause is read and run", () => {
  test.each(["Explore", "Urban Evolution"])("%s: the card is whole and its land-play step compiles", (n) => {
    const p = planCard(real(n), false);
    expect(p.refusal, n).toBeUndefined();
    expect(p.run.length).toBeGreaterThan(0);
    const step = p.run.flatMap((d) => d.steps).find((s) => s.op === "land-play")!;
    expect(step).toMatchObject({ op: "land-play", may: true, amount: { fixed: 1 }, duration: "end-of-turn" });
  });
  test("Explore: the extra land is asked for, then the card is drawn, in printed order (CR 608.2c)", () => {
    const { e, log } = env();
    for (const d of runOf("Explore")) runClause(d, e, "Explore");
    expect(log.filter((l) => l !== "emit 0")).toEqual(["extraLand 1", "draw"]);
  });
  test("Urban Evolution: three draws, then the extra land", () => {
    const { e, log } = env();
    for (const d of runOf("Urban Evolution")) runClause(d, e, "UE");
    expect(log).toEqual(["draw", "draw", "draw", "extraLand 1"]);
  });
  test("a \"no\" to the may skips the extra land (CR 603.5)", () => {
    const { e, log } = env();
    (e as { may?: () => boolean }).may = () => false;
    for (const d of runOf("Urban Evolution")) runClause(d, e, "UE");
    expect(log).toEqual(["draw", "draw", "draw"]);
  });
  test("the step is run in a spell only; a trigger that grants it is not run", () => {
    const def = runOf("Explore")[0]!;
    expect(unrunnable(def)).toBeUndefined();
    expect(unrunnable({ ...def, kind: "triggered", listen: ["enters"], self: true, actor: "you" })).toBe("step: land-play in a trigger");
    expect(unrunnable({ ...def, steps: [{ ...def.steps[0]!, amount: { x: true } } as ClauseStep] })).toBe("amount: land-play");
  });
});

describe("in a simulated game", () => {
  const forest = (): DeckCard => ({ card: { id: "f", name: "Forest", oracleText: "({T}: Add {G}.)", typeLine: "Basic Land — Forest", keywords: [], layout: "normal", manaValue: 0, manaCost: "", colors: [], power: null, toughness: null, producedMana: ["G"] } as never, tags: JSON.parse(readFileSync(new URL("./__fixtures__/clause-zones-cards.json", import.meta.url), "utf8")).Forest.tags });
  const free = (n: string): DeckCard => { const dc = real(n); dc.card = { ...dc.card, manaCost: "{0}", manaValue: 0 } as never; return dc; };
  /** Per trial, per turn: the land plays (`land-play` events) and the lands that entered (`enters` events of a Forest). */
  function lands(name: string | undefined, turns: number): { plays: number[][]; enters: number[][] } {
    const deck = [...(name === undefined ? [forest()] : [free(name)]), ...Array.from({ length: 39 }, forest)];
    const plays: number[][] = [], enters: number[][] = [];
    simulateLegacy(deck, { ...answerNames(deck), trials: 20, turns, seed: 5, holdUp: 0, mulligan: false, ...(name === undefined ? {} : { forceName: name, forceTurn: 1 }), cardsAvailable: "perGame", clauses: true,
      clauseTrace: (e: { kind: string; event: number; card: string; trial: number; turn: number }) => {
        if (e.kind !== "emit") return;
        const p = (plays[e.trial] ??= Array(turns + 1).fill(0)), n = (enters[e.trial] ??= Array(turns + 1).fill(0));
        if (e.event === EV_LAND_PLAY) p[e.turn]!++;
        if (e.event === EV_ENTERS && e.card === "Forest") n[e.turn]!++;
      } } as LegacyOptions);
    return { plays: plays.filter(Boolean), enters: enters.filter(Boolean) };
  }
  test.each(["Explore", "Urban Evolution"])("%s: turn 1 plays two lands, every other turn one (the effect ends with the turn, CR 514.2)", (n) => {
    const { plays } = lands(n, 3);
    expect(plays.length).toBeGreaterThan(0);
    for (const p of plays) { expect(p[1], `${n} turn 1`).toBe(2); expect(p[2], `${n} turn 2`).toBe(1); expect(p[3], `${n} turn 3`).toBe(1); }
  });
  test("with no such card a turn is one land (CR 305.2)", () => {
    const { plays } = lands(undefined, 3);
    for (const p of plays) expect([p[1], p[2], p[3]]).toEqual([1, 1, 1]);
  });
});
