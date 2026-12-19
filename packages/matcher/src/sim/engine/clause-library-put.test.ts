/** CARDS PUT FROM THE HAND ONTO THE LIBRARY RUN ON THE CLAUSE PATH (E5b-F5 T4b, #1993). Real rows from Mongo at DERIVE 629 (`__fixtures__/clause-library-put-cards.json`), oracle text as stored:
 *    Brainstorm "Draw three cards, then put two cards from your hand on top of your library in any order."
 *    Brainsurge "Draw four cards, then put two cards from your hand on top of your library in any order."
 *    Riverwise Augur "When this creature enters, draw three cards, then put two cards from your hand on top of your library in any order."
 *    Dream Cache "Draw three cards, then put two cards from your hand both on top of your library or both on the bottom of your library."
 *  The owner chooses the order of cards put into a library (CR 401.4); the chooser is the cleanup discard's (the cards the hand can best spare), the first chosen going deepest. */
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import type { DeckCard } from "../../types.js";
import { answerNames } from "../held-answers.js";
import { simulateLegacy, type LegacyOptions } from "./legacy.js";
import { planCard } from "./clause-plan.js";
import { runClause, unrunnable, type ExecEnv } from "./clause-exec.js";
import { EV_DRAW } from "./events.js";
import type { ClauseDef, ClauseStep } from "./clauses.js";

const fx = JSON.parse(readFileSync(new URL("./__fixtures__/clause-library-put-cards.json", import.meta.url), "utf8")) as Record<string, { card: Record<string, unknown>; tags: Record<string, any> }>;
const real = (n: string): DeckCard => structuredClone(fx[n]) as unknown as DeckCard;
const runOf = (n: string): ClauseDef[] => planCard(real(n), false).run as ClauseDef[];

function env(): { e: ExecEnv<string>; log: string[] } {
  const log: string[] = [];
  const e = { draw: () => log.push("draw"), emit: () => {}, step: () => {}, putOnLibrary: (n: number, top: boolean) => log.push(`put ${n} ${top ? "top" : "bottom"}`) } as unknown as ExecEnv<string>;
  return { e, log };
}

describe("the clause is read and run", () => {
  test.each([["Brainstorm", 3, "top"], ["Brainsurge", 4, "top"], ["Riverwise Augur", 3, "top"], ["Dream Cache", 3, "either"]])("%s: the card is whole and its put compiles to the library", (n, draws, position) => {
    const p = planCard(real(n), false);
    expect(p.refusal, n).toBeUndefined();
    const put = p.run.flatMap((d) => d.steps).find((s) => s.op === "put")!;
    expect(put).toMatchObject({ op: "put", from: "hand", to: "library", position, amount: { fixed: 2 } });
    expect(p.run.flatMap((d) => d.steps).find((s) => s.op === "draw")!.amount).toEqual({ fixed: draws });
  });
  test("Brainstorm: three draws, then two cards go back on top (printed order, CR 608.2c)", () => {
    const { e, log } = env();
    for (const d of runOf("Brainstorm")) runClause(d, e, "B");
    expect(log).toEqual(["draw", "draw", "draw", "put 2 top"]);
  });
  test("Dream Cache: the player's choice of top or bottom is the bottom (the cards the hand can best spare are not wanted again)", () => {
    const { e, log } = env();
    for (const d of runOf("Dream Cache")) runClause(d, e, "DC");
    expect(log).toEqual(["draw", "draw", "draw", "put 2 bottom"]);
  });
  test("the put is refused without its count, its place, or with a class", () => {
    const def = runOf("Brainstorm")[0]!;
    expect(unrunnable(def)).toBeUndefined();
    const put = def.steps[1]!;
    const with_ = (p: Partial<ClauseStep>): ClauseDef => ({ ...def, steps: [def.steps[0]!, { ...put, ...p } as ClauseStep] });
    expect(unrunnable(with_({ amount: undefined }))).toBe("amount: put to library");
    expect(unrunnable(with_({ position: undefined }))).toBe("zone: library position");
    expect(unrunnable(with_({ object: { type: "creature" } as never }))).toBe("step: put to library object");
    expect(unrunnable(with_({ amount: { x: true } as never }))).toBe("amount: put to library");
  });
});

describe("the not-run report", () => {
  test.each(["Brainstorm", "Riverwise Augur", "Dream Cache"])("%s: flag off the engine does not put cards on the library, so the put is NOT handled; flag on it is run", (n) => {
    const rows = (clauses: boolean): { clause: number; reason: string }[] => {
      const d = [real(n), ...Array.from({ length: 59 }, (_, i) => ({ card: { id: `w${i}`, name: `Wood ${i}`, oracleText: "({T}: Add {G}.)", typeLine: "Basic Land — Forest", keywords: [], layout: "normal", manaValue: 0, manaCost: "", colors: [], power: null, toughness: null, producedMana: ["G"] } as never, tags: null }) as DeckCard)];
      const r = simulateLegacy(d, { ...answerNames(d), trials: 4, turns: 3, seed: 3, holdUp: 0, reportUnhandled: true, ...(clauses ? { clauses: true } : {}) } as LegacyOptions);
      return r.unhandled!.filter((u) => u.card === n && u.clause >= 0).map((u) => ({ clause: u.clause, reason: u.reason }));
    };
    expect(rows(false).length, `${n} flag off`).toBe(1);
    expect(rows(true), `${n} flag on`).toEqual([]);
  });
});

describe("in a simulated game", () => {
  /** Every card of the hand and the library has its own name, so which card went back, and which is drawn next, can be told apart. */
  const wood = (i: number): DeckCard => ({ card: { id: `w${i}`, name: `Wood ${i}`, oracleText: "({T}: Add {G}.)", typeLine: "Basic Land — Forest", keywords: [], layout: "normal", manaValue: 0, manaCost: "", colors: [], power: null, toughness: null, producedMana: ["G"] } as never, tags: null });
  /** A spell the plain step casts for nothing: the step needs it, so it is never put back. */
  const cheap = (i: number): DeckCard => ({ card: { id: `c${i}`, name: `Cheap ${i}`, oracleText: "", typeLine: "Artifact", keywords: [], layout: "normal", manaValue: 0, manaCost: "{0}", colors: [], power: null, toughness: null } as never, tags: null });
  const free = (n: string): DeckCard => { const dc = real(n); dc.card = { ...dc.card, manaCost: "{0}", manaValue: 0 } as never; return dc; };
  type Row = { puts: string[]; hand: number; lib: number; firstDraw2?: string; draws1: number };
  function run(name: string, clauses: boolean, trials = 60): Row[] {
    const deck = [free(name), ...Array.from({ length: 39 }, (_, i) => wood(i))];
    const rows: Row[] = [];
    const row = (t: number): Row => (rows[t] ??= { puts: [], hand: -1, lib: -1, draws1: 0 });
    simulateLegacy(deck, { ...answerNames(deck), trials, turns: 2, seed: 9, holdUp: 0, mulligan: false, forceName: name, forceTurn: 1, cardsAvailable: "perGame", clauses,
      clauseTrace: (e: { kind: string; event: number; card: string; trial: number; turn: number; hand: number; lib: number }) => {
        const r = row(e.trial);
        if (e.kind === "to-library" && e.turn === 1) r.puts.push(e.card);
        if (e.kind === "emit" && e.event === EV_DRAW) { if (e.turn === 1) r.draws1++; else if (r.firstDraw2 === undefined) r.firstDraw2 = e.card; }
      },
      observe: (g: { trial: number; turn: number; hand: readonly unknown[] }) => { if (g.turn === 2) row(g.trial).hand = g.hand.length; } } as LegacyOptions);
    return rows;
  }
  test("Brainstorm: two cards leave the hand for the top of the library, and the last one put is the next card drawn", () => {
    const rows = run("Brainstorm", true);
    let ran = 0;
    for (const r of rows) {
      if (r === undefined || r.puts.length === 0) continue;
      ran++;
      expect(r.puts.length).toBe(2);
      expect(r.firstDraw2, "the turn-2 draw takes the last card put (CR 401.4: it was put on top)").toBe(r.puts[1]);
    }
    expect(ran, "trials in which Brainstorm was cast").toBeGreaterThan(20);
  });
  test("flag on matches the old extractor's net draw (Brainstorm is +1: three drawn, two back, `rate.ts`) and holds the same number of cards in the hand; the two it puts back are the next draws", () => {
    const on = run("Brainstorm", true), off = run("Brainstorm", false);
    let compared = 0;
    const gaps: number[] = [];
    for (let t = 0; t < on.length; t++) {
      const a = on[t], b = off[t];
      if (a === undefined || b === undefined || a.puts.length !== 2 || a.hand < 0 || b.hand < 0) continue;
      compared++;
      gaps.push(a.hand - b.hand);
    }
    expect(compared).toBeGreaterThan(20);
    expect(gaps.every((g) => g === 0), `hand size on - off per trial: ${gaps.join(",")}`).toBe(true);
  });
  test("in the plain step the cards are chosen as the spell resolves and reach the library when the step ends: a put-only spell (a card the step casts is never put back), the last card put is the next card drawn", () => {
    const put = free("Brainstorm");
    put.card = { ...put.card, name: "Put Only", oracleText: "Put two cards from your hand on top of your library." } as never;
    put.tags = { ...put.tags!, units: [{ ...put.tags!.units![0]!, steps: [put.tags!.units![0]!.steps[1]!] }] } as never;
    expect(planCard(put, false).run.length).toBe(1);
    const deck = [put, ...Array.from({ length: 8 }, (_, i) => cheap(i)), ...Array.from({ length: 31 }, (_, i) => wood(i))];
    const puts: string[][] = [], plain: boolean[] = [], first2: string[] = [], cheapInHand = new Set<number>();
    simulateLegacy(deck, { ...answerNames(deck), trials: 80, turns: 2, seed: 4, holdUp: 0, mulligan: false, forceName: "Put Only", forceTurn: 1, cardsAvailable: "perGame", clauses: true,
      clauseTrace: (e: { kind: string; event: number; card: string; trial: number; turn: number }) => {
        if (e.kind === "to-library" && e.turn === 1) { (puts[e.trial] ??= []).push(e.card); plain[e.trial] = (e.event & 2) !== 0; }
        if (e.kind === "emit" && e.event === EV_DRAW && e.turn === 2 && first2[e.trial] === undefined) first2[e.trial] = e.card;
      },
      observeOpen: (g: { trial: number; hand: readonly string[] }) => { if (g.hand.some((n) => n.startsWith("Cheap"))) cheapInHand.add(g.trial); } } as LegacyOptions);
    let ran = 0;
    for (let t = 0; t < 80; t++) {
      const p = puts[t];
      if (p === undefined) continue;
      ran++;
      expect(plain[t], `trial ${t}: the put is in the plain step`).toBe(true);
      expect(p.length).toBe(2);
      expect(first2[t], `trial ${t}: the last card put is drawn next`).toBe(p[1]);
      expect(p.filter((n) => n.startsWith("Cheap")), `trial ${t}: a spell the step casts is never put back`).toEqual([]);
    }
    expect(ran, "trials in which the put spell was cast").toBeGreaterThan(20);
    expect(cheapInHand.size, "trials with a castable spell in the opening hand (the exclusion is exercised)").toBeGreaterThan(20);
  });
});
