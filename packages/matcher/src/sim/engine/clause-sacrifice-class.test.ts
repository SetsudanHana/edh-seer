/** A SACRIFICE OF A CLASS OF OUR PERMANENTS RUNS ON THE CLAUSE PATH (E5b-F6 T10, #1993). Real rows from Mongo at DERIVE 633 (`__fixtures__/clause-sacrifice-class-cards.json`), oracle text as stored:
 *    Perilous Research  "Draw two cards, then sacrifice a permanent."
 *    Roiling Regrowth   "Sacrifice a land. Search your library for up to two basic land cards, put them onto the battlefield tapped, then shuffle."
 *  CR 701.21a: to sacrifice a permanent, its controller moves it from the battlefield to its owner's graveyard; only a permanent a player controls can be sacrificed. CR 609.3: an instruction that cannot be carried out does nothing. */
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import type { DeckCard } from "../../types.js";
import { answerNames } from "../held-answers.js";
import { simulateLegacy, type LegacyOptions } from "./legacy.js";
import { planCard } from "./clause-plan.js";
import { NOTHING_DIES } from "./half-card.js";
import { runClause, unrunnable, type ExecEnv } from "./clause-exec.js";
import { EV_SACRIFICE } from "./events.js";
import type { ClauseDef } from "./clauses.js";

const fx = JSON.parse(readFileSync(new URL("./__fixtures__/clause-sacrifice-class-cards.json", import.meta.url), "utf8")) as Record<string, { card: Record<string, unknown>; tags: Record<string, any> }>;
const real = (n: string): DeckCard => structuredClone({ card: fx[n]!.card, tags: fx[n]!.tags }) as unknown as DeckCard;
const runOf = (n: string): ClauseDef[] => planCard(real(n), false, undefined, NOTHING_DIES).run as ClauseDef[];
const free = (n: string): DeckCard => { const dc = real(n); dc.card = { ...dc.card, manaCost: "{0}", manaValue: 0, name: n } as never; return dc; };
const wood = (i: number): DeckCard => ({ card: { id: `w${i}`, name: `Wood ${i}`, oracleText: "({T}: Add {G}.)", typeLine: "Basic Land — Forest", keywords: [], layout: "normal", manaValue: 0, manaCost: "", colors: [], power: null, toughness: null, producedMana: ["G"] } as never, tags: null });
const woods = (n: number): DeckCard[] => Array.from({ length: n }, (_, i) => wood(i));
const pet = (i: number): DeckCard => ({ card: { id: `p${i}`, name: `Pet ${i}`, oracleText: "", typeLine: "Creature — Cat", keywords: [], layout: "normal", manaValue: 0, manaCost: "{0}", colors: [], power: 1, toughness: 1 } as never, tags: null });
const dud = (i: number): DeckCard => ({ card: { id: `d${i}`, name: `Dud ${i}`, oracleText: "", typeLine: "Sorcery", keywords: [], layout: "normal", manaValue: 9, manaCost: "{9}", colors: [], power: null, toughness: null } as never, tags: null });
const duds = (n: number): DeckCard[] => Array.from({ length: n }, (_, i) => dud(i));

describe("the clause is read and run", () => {
  test.each([["Perilous Research", ["draw", "sacrifice"], "permanent"], ["Roiling Regrowth", ["sacrifice", "search", "put", "shuffle"], "land"]])("%s: the card is whole and the sacrifice names its class", (n, ops, type) => {
    const p = planCard(real(n), false, undefined, NOTHING_DIES);
    expect(p.refusal, n).toBeUndefined();
    expect(p.run.flatMap((d) => d.steps.map((s) => s.op))).toEqual(ops);
    expect(p.run.flatMap((d) => d.steps).find((s) => s.op === "sacrifice")).toMatchObject({ op: "sacrifice", object: { control: "you", type } });
    for (const d of p.run as ClauseDef[]) expect(unrunnable(d), d.id).toBeUndefined();
  });
  test("Perilous Research: two draws, then the sacrifice (printed order, CR 608.2c)", () => {
    const log: string[] = [];
    const e = { draw: () => log.push("draw"), sacrifice: (_s: unknown, n: number) => log.push(`sacrifice ${n}`), emit: () => {}, step: () => {} } as unknown as ExecEnv<string>;
    for (const d of runOf("Perilous Research")) runClause(d, e, "R");
    expect(log).toEqual(["draw", "draw", "sacrifice 1"]);
  });
});

describe("in a simulated game", () => {
  /** Per trial: the sacrifices emitted (the forced card is cast once a game, so every one is its own). */
  function run(deck: DeckCard[], force: string, turn: number): { sac: number[]; names: string[] } {
    const out = { sac: [] as number[], names: [] as string[] };
    simulateLegacy(deck, { ...answerNames(deck), trials: 60, turns: turn + 1, seed: 9, holdUp: 0, mulligan: false, forceName: force, forceTurn: turn, cardsAvailable: "perGame",
      clauseTrace: (e: { kind: string; event: number; trial: number; card: string }) => {
        if (e.kind !== "emit") return;
        if (e.event === EV_SACRIFICE) out.names.push(e.card);
        if (e.event === EV_SACRIFICE) out.sac[e.trial] = (out.sac[e.trial] ?? 0) + 1;
      } } as LegacyOptions);
    return out;
  }
  test("Roiling Regrowth with lands in play: one land is sacrificed (CR 701.21a)", () => {
    const r = run([free("Roiling Regrowth"), ...woods(59)], "Roiling Regrowth", 4);
    const n = r.sac.filter((x) => x !== undefined);
    expect(n.length, "trials that cast it").toBeGreaterThan(30);
    expect(n.every((x) => x === 1), "exactly one sacrifice").toBe(true);
  });
  test("Roiling Regrowth with creatures in play too: only a land is sacrificed, never a creature (the class is the step's object)", () => {
    const r = run([free("Roiling Regrowth"), ...Array.from({ length: 25 }, (_, i) => pet(i)), ...woods(34)], "Roiling Regrowth", 4);
    expect(r.names.length).toBeGreaterThan(30);
    expect(r.names.filter((n) => !n.startsWith("Wood")), "sacrificed cards that are not lands").toEqual([]);
  });
  test("Roiling Regrowth with no land in play: nothing is sacrificed (CR 609.3)", () => {
    const r = run([free("Roiling Regrowth"), ...duds(59)], "Roiling Regrowth", 1);
    expect(r.sac.filter((x) => x !== undefined).length).toBe(0);
  });
  test("Perilous Research with permanents in play: one is sacrificed", () => {
    const r = run([free("Perilous Research"), ...woods(59)], "Perilous Research", 4);
    const n = r.sac.filter((x) => x !== undefined);
    expect(n.length).toBeGreaterThan(30);
    expect(n.every((x) => x === 1)).toBe(true);
  });
});
