/** A DISCARD AT RANDOM RUNS ON THE CLAUSE PATH (E5b-F6 T9, #1993). Real rows from Mongo at DERIVE 632 (`__fixtures__/clause-random-discard-cards.json`), oracle text as stored:
 *    Gamble "Search your library for a card, put that card into your hand, discard a card at random, then shuffle."
 *    Desperate Ravings "Draw two cards, then discard a card at random.\nFlashback {2}{U} (...)"
 *  CR 701.9b: by default the affected player chooses the card to discard; an effect that requires a random discard takes the choice away. The card is drawn by the GAME stream (`gameRand`), never the policy's discard chooser. */
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import type { DeckCard } from "../../types.js";
import { answerNames } from "../held-answers.js";
import { gameStreams, simulateLegacy, type LegacyOptions } from "./legacy.js";
import { planCard } from "./clause-plan.js";
import { runClause, unrunnable, type ExecEnv } from "./clause-exec.js";
import { EV_DRAW } from "./events.js";
import type { ClauseDef } from "./clauses.js";

const fx = JSON.parse(readFileSync(new URL("./__fixtures__/clause-random-discard-cards.json", import.meta.url), "utf8")) as Record<string, { card: Record<string, unknown>; tags: Record<string, any> }>;
const real = (n: string): DeckCard => structuredClone({ card: fx[n]!.card, tags: fx[n]!.tags }) as unknown as DeckCard;
const runOf = (n: string): ClauseDef[] => planCard(real(n), false).run as ClauseDef[];
/** The real row made a {0} spell, so the plain step casts it for nothing. */
const free = (n: string): DeckCard => { const dc = real(n); dc.card = { ...dc.card, manaCost: "{0}", manaValue: 0, name: n } as never; return dc; };
/** Every card has its own name, so which card was discarded can be told apart. */
const wood = (i: number): DeckCard => ({ card: { id: `w${i}`, name: `Wood ${i}`, oracleText: "({T}: Add {G}.)", typeLine: "Basic Land — Forest", keywords: [], layout: "normal", manaValue: 0, manaCost: "", colors: [], power: null, toughness: null, producedMana: ["G"] } as never, tags: null });
const woods = (n: number): DeckCard[] => Array.from({ length: n }, (_, i) => wood(i));

describe("the clause is read and run", () => {
  test.each([["Desperate Ravings", ["draw", "discard"]], ["Gamble", ["search", "put", "discard", "shuffle"]]])("%s: the card is whole and its discard is random", (n, ops) => {
    const p = planCard(real(n), false);
    expect(p.refusal, n).toBeUndefined();
    expect(p.run.flatMap((d) => d.steps.map((s) => s.op))).toEqual(ops);
    expect(p.run.flatMap((d) => d.steps).find((s) => s.op === "discard")).toMatchObject({ op: "discard", random: true, amount: { fixed: 1 } });
    for (const d of p.run as ClauseDef[]) expect(unrunnable(d), d.id).toBeUndefined();
  });
  test("Desperate Ravings: two draws, then the discard is the game's, not the discarder's (printed order, CR 608.2c)", () => {
    const log: string[] = [];
    const e = { draw: () => log.push("draw"), discard: () => log.push("discard"), discardRandom: () => log.push("random"), emit: () => {}, step: () => {} } as unknown as ExecEnv<string>;
    for (const d of runOf("Desperate Ravings")) runClause(d, e, "R");
    expect(log).toEqual(["draw", "draw", "random"]);
  });
  test("a discard that is not random is still the discarder's choice", () => {
    const def = structuredClone(runOf("Desperate Ravings")[0]!);
    delete (def.steps[1] as { random?: true }).random;
    const log: string[] = [];
    const e = { draw: () => {}, discard: () => log.push("discard"), discardRandom: () => log.push("random"), emit: () => {}, step: () => {} } as unknown as ExecEnv<string>;
    runClause(def, e, "R");
    expect(log).toEqual(["discard"]);
  });
});

describe("the not-run report", () => {
  test.each(["Gamble", "Desperate Ravings"])("%s: flag off the engine does not discard at random, so the clause is NOT handled; flag on it is run", (n) => {
    const rows = (clauses: boolean): { clause: number; reason: string }[] => {
      const d = [real(n), ...woods(59)];
      const r = simulateLegacy(d, { ...answerNames(d), trials: 4, turns: 3, seed: 3, holdUp: 0, reportUnhandled: true, ...(clauses ? { clauses: true } : {}) } as LegacyOptions);
      return r.unhandled!.filter((u) => u.card === n && u.clause >= 0).map((u) => ({ clause: u.clause, reason: u.reason }));
    };
    expect(rows(false).length, `${n} flag off`).toBeGreaterThan(0);
    expect(rows(true), `${n} flag on`).toEqual([]);
  });
});

describe("in a simulated game", () => {
  /** A card no mana ever pays for: it stays in the hand, so the hand's order is the draw order and no policy tie (which land to play) can change it. */
  const dud = (i: number): DeckCard => ({ card: { id: `d${i}`, name: `Dud ${i}`, oracleText: "", typeLine: "Sorcery", keywords: [], layout: "normal", manaValue: 9, manaCost: "{9}", colors: [], power: null, toughness: null } as never, tags: null });
  const duds = (n: number): DeckCard[] => Array.from({ length: n }, (_, i) => dud(i));
  interface Out { discards: string[][]; draws: string[][]; open: string[][] }
  /** For each trial: the cards the clause discarded on turn 1, the cards drawn on turns 1 to 3, and the opening hand. `game` / `policy` replace the two streams (a constant makes the pick readable). */
  function run(deck: DeckCard[], force: string, o: { game?: () => number; policy?: () => number; trials?: number } = {}): Out {
    const out: Out = { discards: [], draws: [], open: [] };
    simulateLegacy(deck, { ...answerNames(deck), trials: o.trials ?? 120, turns: 3, seed: 11, holdUp: 0, mulligan: false, forceName: force, forceTurn: 1, cardsAvailable: "perGame", clauses: true,
      ...(o.game !== undefined || o.policy !== undefined ? { streamsFor: (seed: number, g: number) => { const s = gameStreams(seed, g); return { game: o.game ?? s.game, policy: o.policy ?? s.policy, opponent: s.opponent }; } } : {}),
      observeOpen: (g: { trial: number; hand: readonly string[] }) => { out.open[g.trial] = [...g.hand]; },
      clauseTrace: (e: { kind: string; event: number; card: string; trial: number; turn: number }) => {
        if (e.kind === "discard" && e.turn === 1 && e.card !== "") (out.discards[e.trial] ??= []).push(e.card);
        if (e.kind === "emit" && e.event === EV_DRAW) (out.draws[e.trial] ??= []).push(`${e.turn}:${e.card}`);
      } } as LegacyOptions);
    return out;
  }
  const deck = (): DeckCard[] => [free("Desperate Ravings"), ...duds(39)];
  test("the discard is made by the game stream: a stream that always says 0 takes the first card of the hand, one that says almost 1 the last, and the policy stream is not read", () => {
    const lo = run(deck(), "Desperate Ravings", { game: () => 0 }), hi = run(deck(), "Desperate Ravings", { game: () => 0.9999 });
    const a = run(deck(), "Desperate Ravings", { game: () => 0, policy: () => 0.1 }), b = run(deck(), "Desperate Ravings", { game: () => 0, policy: () => 0.9 });
    let n = 0;
    for (let t = 0; t < lo.discards.length; t++) {
      if (lo.discards[t]?.length !== 1 || hi.discards[t]?.length !== 1) continue;
      n++;
      expect(lo.discards[t]![0], `trial ${t}: the first card of the hand`).toBe(lo.open[t]!.filter((c) => c !== "Desperate Ravings")[0]);
      const turn1 = hi.draws[t]!.filter((d) => d.startsWith("1:")).map((d) => d.slice(2));
      expect(hi.discards[t]![0], `trial ${t}: the last card of the hand (the last drawn)`).toBe(turn1.at(-1));
      expect(a.discards[t], `trial ${t}: the policy stream moves nothing`).toEqual(b.discards[t]);
    }
    expect(n, "trials in which Desperate Ravings was cast and drew").toBeGreaterThan(50);
  });
  test("the cards the stream picks are spread over the hand (it is not the cleanup chooser's rank order)", () => {
    const r = run(deck(), "Desperate Ravings", { trials: 300 });
    const names = new Set(r.discards.filter((d) => d?.length === 1).map((d) => d[0]));
    expect(names.size, "distinct cards discarded").toBeGreaterThan(15);
  });
  test("the discard moves no other draw: with the same seed, turns 2 and 3 draw the same cards as when the discard is the discarder's choice", () => {
    const random = run(deck(), "Desperate Ravings");
    const choice = deck();
    delete (choice[0]!.tags!.units![0]!.steps[1] as { random?: true }).random;
    const chosen = run(choice, "Desperate Ravings");
    let n = 0;
    for (let t = 0; t < random.draws.length; t++) {
      if (random.draws[t] === undefined || chosen.draws[t] === undefined) continue;
      n++;
      expect(random.draws[t], `trial ${t}`).toEqual(chosen.draws[t]);
    }
    expect(n).toBeGreaterThan(50);
  });
  test("Gamble: the tutor finds a card and puts it in the hand, then the discard is the random one", () => {
    const d = [free("Gamble"), ...duds(39)];
    const kinds: number[] = [];
    simulateLegacy(d, { ...answerNames(d), trials: 60, turns: 3, seed: 5, holdUp: 0, mulligan: false, forceName: "Gamble", forceTurn: 1, cardsAvailable: "perGame", clauses: true,
      clauseTrace: (e: { kind: string; event: number; card: string }) => { if (e.kind === "discard" && e.card !== "") kinds.push(e.event & 4); } } as LegacyOptions);
    expect(kinds.length, "Gamble discards").toBeGreaterThan(20);
    expect(kinds.every((x) => x === 4), "every discard is the random one").toBe(true);
  });
});
