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
import { NOTHING_DIES } from "./half-card.js";
import { runClause, unrunnable, type ExecEnv } from "./clause-exec.js";
import { EV_ENTERS, EV_LAND_PLAY } from "./events.js";
import type { ClauseDef, ClauseStep } from "./clauses.js";

const fx = JSON.parse(readFileSync(new URL("./__fixtures__/clause-hand-put-cards.json", import.meta.url), "utf8")) as Record<string, { card: Record<string, unknown>; tags: Record<string, any> }>;
const real = (n: string): DeckCard => structuredClone(fx[n]) as unknown as DeckCard;
const runOf = (n: string): ClauseDef[] => planCard(real(n), false, undefined, NOTHING_DIES).run as ClauseDef[];

function env(may = true): { e: ExecEnv<string>; log: string[] } {
  const log: string[] = [];
  const e = { draw: () => log.push("draw"), emit: (k: number) => log.push(`emit ${k}`), step: () => {}, putFromHand: (s: ClauseStep) => log.push(`putFromHand${s.state?.tapped === true ? " tapped" : ""}`), may: () => may } as unknown as ExecEnv<string>;
  return { e, log };
}

describe("the clause is read and run", () => {
  test.each(["Growth Spiral", "Eureka Moment", "Lessons from Life"])("%s: the card is whole and its put compiles as a land from the hand", (n) => {
    const p = planCard(real(n), false, undefined, NOTHING_DIES);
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
      simulateLegacy(deck, { ...answerNames(deck), trials: 20, turns: 2, seed: 5, holdUp: 0, mulligan: false, forceName: name, forceTurn: 1, cardsAvailable: "perGame",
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
  test("a card with a land on its back is no land card in the hand (CR 712.6a): it is played as the land drop and never put", () => {
    const SPLIT = "Silundi Vision // Silundi Isle", split = (): DeckCard => ({ ...structuredClone((JSON.parse(readFileSync(new URL("./__fixtures__/library-take-cards.json", import.meta.url), "utf8")) as Record<string, DeckCard>)[SPLIT]!), tags: null });
    const count = (lib: DeckCard[]): { plays: Record<string, number>; enters: Record<string, number> } => {
      const deck = [free("Growth Spiral"), ...lib], n = { plays: {} as Record<string, number>, enters: {} as Record<string, number> };
      simulateLegacy(deck, { ...answerNames(deck), trials: 20, turns: 1, seed: 5, holdUp: 0, mulligan: false, forceName: "Growth Spiral", forceTurn: 1, clauseTrace: (e) => { if (e.kind === "emit" && (e.event === EV_LAND_PLAY || e.event === EV_ENTERS)) { const m = e.event === EV_LAND_PLAY ? n.plays : n.enters; m[e.card] = (m[e.card] ?? 0) + 1; } } } as LegacyOptions);
      return n;
    };
    const alone = count(Array.from({ length: 39 }, split));
    expect(alone.plays[SPLIT]).toBe(20);
    expect(alone.enters).toEqual(alone.plays);
    // Beside Forests only those are put: what enters of the other is what was played of it.
    const both = count([...Array.from({ length: 20 }, split), ...Array.from({ length: 19 }, forest)]);
    expect(both.enters[SPLIT]).toBe(both.plays[SPLIT]);
    expect(both.enters["Forest"]!).toBeGreaterThan((both.plays["Forest"] ?? 0) + 10);
  });
  test("Lessons from Life: the land it puts enters tapped", () => {
    const r = turn1("Lessons from Life", Array.from({ length: 39 }, forest));
    for (let i = 0; i < r.enters.length; i++) { expect(r.plays[i]).toBe(1); expect(r.enters[i]).toBe(2); expect(r.tapped[i], "the put land is the one tapped land").toBe(1); }
  });
  test("with no land card in the hand at resolution nothing is put (CR 609.3), though the library holds lands; with a spare one it is", () => {
    // A put-only spell (the draw of Growth Spiral removed, so no card reaches the hand first). The opening drop uses one land, so a hand with exactly one leaves none at resolution.
    const land = (n: string, t: string): DeckCard => ({ card: { id: n, name: n, oracleText: `({T}: Add {${t}}.)`, typeLine: `Basic Land — ${n}`, keywords: [], layout: "normal", manaValue: 0, manaCost: "", colors: [], power: null, toughness: null, producedMana: [t] } as never, tags: JSON.parse(readFileSync(new URL("./__fixtures__/clause-zones-cards.json", import.meta.url), "utf8")).Forest.tags });
    const boulder = (): DeckCard => ({ card: { id: "b", name: "Boulder", oracleText: "", typeLine: "Artifact", keywords: [], layout: "normal", manaValue: 9, manaCost: "{9}", colors: [], power: null, toughness: null } as never, tags: null });
    const put = free("Growth Spiral");
    put.card = { ...put.card, name: "Put Only", oracleText: "You may put a land card from your hand onto the battlefield." } as never;
    put.tags = { ...put.tags!, units: [{ ...put.tags!.units![0]!, steps: [put.tags!.units![0]!.steps[1]!] }] } as never;
    expect(planCard(put, false, undefined, NOTHING_DIES).run.length).toBe(1);
    const deck = [put, ...Array.from({ length: 6 }, () => land("Forest", "G")), ...Array.from({ length: 6 }, () => land("Island", "U")), ...Array.from({ length: 27 }, boulder)];
    const plays: number[] = [], enters: number[] = [], inHand: number[] = [];
    simulateLegacy(deck, { ...answerNames(deck), trials: 80, turns: 2, seed: 11, holdUp: 0, mulligan: false, forceName: "Put Only", forceTurn: 1, cardsAvailable: "perGame",
      clauseTrace: (e: { kind: string; event: number; card: string; trial: number; turn: number; clause?: string; hand: number }) => {
        if (e.turn !== 1) return;
        if (e.kind === "emit" && e.event === EV_LAND_PLAY) plays[e.trial] = (plays[e.trial] ?? 0) + 1;
        if (e.kind === "emit" && e.event === EV_ENTERS && (e.card === "Forest" || e.card === "Island")) enters[e.trial] = (enters[e.trial] ?? 0) + 1;
      },
      observe: (g: { trial: number; turn: number; hand: readonly { name: string }[] }) => { if (g.turn === 1) inHand[g.trial] = g.hand.filter((x) => x.name === "Forest" || x.name === "Island").length; } } as LegacyOptions);
    let none = 0, took = 0;
    for (let t = 0; t < 80; t++) {
      const p = plays[t] ?? 0, e = enters[t] ?? 0;
      // enters beyond the plays are the put's; the land still in the hand at the end of the turn says whether one was spare (a put leaves the hand one fewer).
      if (e > p) took++;
      else if (p === 1 && inHand[t] === 0) none++;
      expect(e - p, `trial ${t}: at most one land put`).toBeLessThanOrEqual(1);
    }
    expect(none, "trials that dropped their only land: nothing to put").toBeGreaterThan(0);
    expect(took, "trials with a spare land: the put took it").toBeGreaterThan(0);
  });
  test("in the plain step the land is chosen as the spell resolves: a LATER loot's discard does not take the land the put has already chosen", () => {
    const land = (): DeckCard => ({ card: { id: "f", name: "Forest", oracleText: "({T}: Add {G}.)", typeLine: "Basic Land — Forest", keywords: [], layout: "normal", manaValue: 0, manaCost: "", colors: [], power: null, toughness: null, producedMana: ["G"] } as never, tags: JSON.parse(readFileSync(new URL("./__fixtures__/clause-zones-cards.json", import.meta.url), "utf8")).Forest.tags });
    const boulder = (): DeckCard => ({ card: { id: "b", name: "Boulder", oracleText: "", typeLine: "Artifact", keywords: [], layout: "normal", manaValue: 9, manaCost: "{9}", colors: [], power: null, toughness: null } as never, tags: null });
    const put = free("Growth Spiral");
    put.card = { ...put.card, name: "Put Only", oracleText: "You may put a land card from your hand onto the battlefield." } as never;
    put.tags = { ...put.tags!, units: [{ ...put.tags!.units![0]!, steps: [put.tags!.units![0]!.steps[1]!] }] } as never;
    const loot = free("Growth Spiral");
    loot.card = { ...loot.card, name: "Loot Only", oracleText: "Draw a card, then discard a card." } as never;
    loot.tags = { ...loot.tags!, units: [{ ...loot.tags!.units![0]!, steps: [loot.tags!.units![0]!.steps[0]!, { op: "discard", amount: { fixed: 1 } }] }] } as never;
    expect(planCard(put, false, undefined, NOTHING_DIES).run.length).toBe(1);
    expect(planCard(loot, false, undefined, NOTHING_DIES).run.length).toBe(1);
    // A seven-card deck is the whole opening hand: the put spell, the loot, two Forests, three Boulders. The opening drop plays one Forest, so the other is in the hand when the put resolves, whichever of the two spells the plain step casts first.
    const deck = [put, loot, land(), land(), ...Array.from({ length: 3 }, boulder)];
    const plays: number[] = [], enters: number[] = [], order: Record<number, string> = {}, discarded = new Set<number>();
    simulateLegacy(deck, { ...answerNames(deck), trials: 200, turns: 1, seed: 3, holdUp: 0, mulligan: false, forceName: "Put Only", forceTurn: 1, cardsAvailable: "perGame",
      clauseTrace: (e: { kind: string; event: number; card: string; trial: number; turn: number; clause?: string }) => {
        if (e.turn !== 1) return;
        if (e.kind === "step" && (e.card === "put" || e.card === "discard")) order[e.trial] = (order[e.trial] ?? "") + e.card[0];
        if (e.kind === "discard" && e.card === "Forest") discarded.add(e.trial);
        if (e.kind === "emit" && e.event === EV_LAND_PLAY) plays[e.trial] = (plays[e.trial] ?? 0) + 1;
        if (e.kind === "emit" && e.event === EV_ENTERS && e.card === "Forest") enters[e.trial] = (enters[e.trial] ?? 0) + 1;
      } } as LegacyOptions);
    let putFirst = 0, bad = 0;
    for (let t = 0; t < 200; t++) {
      if (!(order[t] ?? "").startsWith("p")) continue;
      putFirst++;
      if ((plays[t] ?? 0) !== 1 || (enters[t] ?? 0) !== 2) bad++;
    }
    expect(putFirst, "trials where the put resolved before the loot's discard").toBeGreaterThan(20);
    expect(bad, "the put took the spare Forest although the loot discards later").toBe(0);
  });
});
