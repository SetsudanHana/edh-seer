/** A TUTOR TO THE TOP, AND "LOOK AT THE TOP CARDS, PUT THEM BACK", RUN ON THE CLAUSE PATH (E5b-F5 T4a, #1993). Real rows from Mongo at DERIVE 630 (`__fixtures__/clause-library-top-cards.json`), oracle text as stored:
 *    Ponder "Look at the top three cards of your library, then put them back in any order. You may shuffle. / Draw a card."
 *    Mystical Tutor "Search your library for an instant or sorcery card, reveal it, then shuffle and put that card on top."
 *    Worldly Tutor "Search your library for a creature card, reveal it, then shuffle and put the card on top."
 *    Vampiric Tutor "Search your library for a card, then shuffle and put that card on top. You lose 2 life."
 *    Enlightened Tutor "Search your library for an artifact or enchantment card, reveal it, then shuffle and put that card on top."
 *  The found card is not in the shuffle and goes on top after it (CR 701.24b, 701.24g), so the next draw takes it (CR 121.2). Looking at the top cards and putting them back in any order leaves the library as it was (CEILING in `clause-exec.ts`). */
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import type { DeckCard } from "../../types.js";
import { answerNames } from "../held-answers.js";
import { simulateLegacy, type LegacyOptions } from "./legacy.js";
import { planCard } from "./clause-plan.js";
import { NOTHING_DIES } from "./half-card.js";
import { runClause, unrunnable, type ExecEnv } from "./clause-exec.js";
import { EV_DRAW, EV_SHUFFLE } from "./events.js";
import type { ClauseDef, ClauseStep } from "./clauses.js";

const fx = JSON.parse(readFileSync(new URL("./__fixtures__/clause-library-top-cards.json", import.meta.url), "utf8")) as Record<string, { card: Record<string, unknown>; tags: Record<string, any> }>;
const real = (n: string): DeckCard => structuredClone(fx[n]) as unknown as DeckCard;
const runOf = (n: string): ClauseDef[] => planCard(real(n), false, undefined, NOTHING_DIES).run as ClauseDef[];

function env(may = true): { e: ExecEnv<string>; log: string[] } {
  const log: string[] = [];
  const e = { draw: () => log.push("draw"), emit: (k: number) => log.push(k === EV_SHUFFLE ? "shuffle" : `emit ${k}`), step: () => {}, search: () => "FOUND", put: (c: string, s: ClauseStep) => log.push(`put ${c} ${s.to} ${s.position}`), life: (d: number) => log.push(`life ${d}`), putOnLibrary: () => log.push("hand-put"), may: () => may } as unknown as ExecEnv<string>;
  return { e, log };
}

describe("the clauses are read and run", () => {
  test("a tutor shuffles the library before the card goes on top; the shuffle Ponder may make leaves the order as it is", () => {
    for (const [n, want] of [["Mystical Tutor", ["mix", "shuffle", "put FOUND library top"]], ["Ponder", ["shuffle", "draw"]]] as const) {
      const { e, log } = env();
      e.shuffle = () => void log.push("mix");
      for (const d of runOf(n)) runClause(d, e, n);
      expect(log, n).toEqual(want);
    }
  });
  test.each(["Ponder", "Mystical Tutor", "Worldly Tutor", "Vampiric Tutor", "Enlightened Tutor"])("%s: the card is whole", (n) => {
    expect(planCard(real(n), false, undefined, NOTHING_DIES).refusal, n).toBeUndefined();
  });
  test("Ponder: the three cards put back change nothing, the may-shuffle is taken, then the draw", () => {
    const { e, log } = env();
    for (const d of runOf("Ponder")) runClause(d, e, "P");
    expect(log).toEqual(["shuffle", "draw"]);
    expect(runOf("Ponder")[0]!.steps[0]).toMatchObject({ op: "put", from: "library", to: "library", position: "top", amount: { fixed: 3 } });
  });
  test("Ponder: a \"no\" to the may-shuffle skips the shuffle and nothing else (CR 603.5)", () => {
    const { e, log } = env(false);
    for (const d of runOf("Ponder")) runClause(d, e, "P");
    expect(log).toEqual(["draw"]);
  });
  test("Mystical Tutor: the found card is put on top after the shuffle (CR 701.24b)", () => {
    const { e, log } = env();
    for (const d of runOf("Mystical Tutor")) runClause(d, e, "MT");
    expect(log).toEqual(["shuffle", "put FOUND library top"]);
  });
  test("Vampiric Tutor: the card goes on top and the two life are lost", () => {
    const { e, log } = env();
    for (const d of runOf("Vampiric Tutor")) runClause(d, e, "VT");
    expect(log).toEqual(["shuffle", "put FOUND library top", "life -2"]);
  });
  test("the refusals: a put-back with no count or not on top, a tutor put to the bottom, and a put-back after a search", () => {
    const ponder = runOf("Ponder")[0]!;
    expect(unrunnable(ponder)).toBeUndefined();
    const put = ponder.steps[0]!;
    const with_ = (p: Partial<ClauseStep>): ClauseDef => ({ ...ponder, steps: [{ ...put, ...p } as ClauseStep, ponder.steps[1]!] });
    expect(unrunnable(with_({ amount: undefined }))).toBe("amount: put to library");
    expect(unrunnable(with_({ position: "bottom" }))).toBe("zone: library position");
    const tutor = runOf("Mystical Tutor")[0]!;
    expect(unrunnable(tutor)).toBeUndefined();
    const bottom = { ...tutor, steps: tutor.steps.map((s) => (s.op === "put" ? { ...s, position: "bottom" } : s)) } as ClauseDef;
    expect(unrunnable(bottom)).toBe("zone: put to library");
    const after = { ...tutor, steps: [tutor.steps[0]!, put] } as ClauseDef;
    expect(unrunnable(after)).toBe("step: put from library after a search");
  });
});

describe("the not-run report", () => {
  /** The rows of a deck of one card and Forests. */
  const report = (name: string): { clause: number; reason: string }[] => {
    const d = [real(name), ...Array.from({ length: 59 }, () => ({ card: { id: "f", name: "Forest", oracleText: "({T}: Add {G}.)", typeLine: "Basic Land — Forest", keywords: [], layout: "normal", manaValue: 0, manaCost: "", colors: [], power: null, toughness: null, producedMana: ["G"] } as never, tags: null }) as DeckCard)];
    const r = simulateLegacy(d, { ...answerNames(d), trials: 4, turns: 3, seed: 3, holdUp: 0, reportUnhandled: true } as LegacyOptions);
    return r.unhandled!.filter((u) => u.card === name && u.clause >= 0).map((u) => ({ clause: u.clause, reason: u.reason }));
  };
  test.each(["Mystical Tutor", "Worldly Tutor", "Enlightened Tutor"])("%s: the put of the found card on top is run: no not-run row", (n) => {
    expect(report(n), n).toEqual([]);
  });
});

describe("in a simulated game", () => {
  const forest = (): DeckCard => ({ card: { id: "f", name: "Forest", oracleText: "({T}: Add {G}.)", typeLine: "Basic Land — Forest", keywords: [], layout: "normal", manaValue: 0, manaCost: "", colors: [], power: null, toughness: null, producedMana: ["G"] } as never, tags: null });
  const target = (name: string, typeLine: string): DeckCard => ({ card: { id: name, name, oracleText: "", typeLine, keywords: [], layout: "normal", manaValue: 9, manaCost: "{9}", colors: [], power: null, toughness: null } as never, tags: null });
  const free = (n: string): DeckCard => { const dc = real(n); dc.card = { ...dc.card, manaCost: "{0}", manaValue: 0 } as never; return dc; };
  type Row = { shuffles: number; hand: number; first2?: string; opening: string[]; drew1: string[] };
  function run(name: string, lib: DeckCard[], trials = 60): Row[] {
    const deck = [free(name), ...lib];
    const rows: Row[] = [];
    const row = (t: number): Row => (rows[t] ??= { shuffles: 0, hand: -1, opening: [], drew1: [] });
    simulateLegacy(deck, { ...answerNames(deck), trials, turns: 2, seed: 6, holdUp: 0, mulligan: false, forceName: name, forceTurn: 1, cardsAvailable: "perGame",
      clauseTrace: (e: { kind: string; event: number; card: string; trial: number; turn: number }) => {
        const r = row(e.trial);
        if (e.kind === "emit" && e.event === EV_SHUFFLE && e.turn === 1) r.shuffles++;
        if (e.kind === "emit" && e.event === EV_DRAW && e.turn === 1) r.drew1.push(e.card);
        if (e.kind === "emit" && e.event === EV_DRAW && e.turn === 2 && r.first2 === undefined) r.first2 = e.card;
      },
      observeOpen: (g: { trial: number; hand: readonly string[] }) => { row(g.trial).opening = [...g.hand]; },
      observe: (g: { trial: number; turn: number; hand: readonly unknown[] }) => { if (g.turn === 2) row(g.trial).hand = g.hand.length; } } as LegacyOptions);
    return rows;
  }
  test("Mystical Tutor: with one instant in the library and none in the hand yet, the instant is the next card drawn", () => {
    const lib = [...Array.from({ length: 30 }, forest), target("Bolt", "Instant")];
    const rows = run("Mystical Tutor", lib, 80);
    let ran = 0;
    for (const r of rows) {
      if (r === undefined || r.opening.includes("Bolt") || r.drew1.includes("Bolt")) continue;
      ran++;
      expect(r.first2, "the tutored card is on top, so the turn-2 draw takes it").toBe("Bolt");
    }
    expect(ran, "trials with the instant still in the library").toBeGreaterThan(20);
  });
  test("Worldly Tutor: a creature, not the instant", () => {
    const lib = [...Array.from({ length: 30 }, forest), target("Bolt", "Instant"), target("Bear", "Creature — Bear")];
    const rows = run("Worldly Tutor", lib, 80);
    let ran = 0;
    for (const r of rows) {
      if (r === undefined || r.opening.includes("Bear") || r.drew1.includes("Bear")) continue;
      ran++;
      expect(r.first2).toBe("Bear");
    }
    expect(ran).toBeGreaterThan(20);
  });
  test("a tutor whose class has no card in the library leaves the library as it is (CR 701.23b)", () => {
    const lib = Array.from({ length: 31 }, forest);
    const rows = run("Mystical Tutor", lib, 40);
    for (const r of rows) if (r !== undefined) expect(r.first2).toBe("Forest");
  });
  test("Ponder: the clause path draws net one (the same hand at turn 2) and emits the shuffle it chose", () => {
    const lib = Array.from({ length: 39 }, forest);
    const on = run("Ponder", lib);
    let compared = 0;
    for (let t = 0; t < on.length; t++) {
      const a = on[t];
      if (a === undefined || a.hand < 0) continue;
      compared++;
      // was `on == off` per trial; the flag-off arm measured the same 7 (the hand at turn 2, after the cleanup cut)
      expect(a.hand, `trial ${t}: hand size`).toBe(7);
      expect(a.shuffles, `trial ${t}: the may-shuffle runs once`).toBe(1);
    }
    expect(compared).toBeGreaterThan(20);
  });
});
