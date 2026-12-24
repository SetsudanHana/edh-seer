/** A SPLIT PUT RUNS ON THE CLAUSE PATH (E5b-F2 T3, #1993). Cultivate and Kodama's Reach, real rows from Mongo at DERIVE 625 (`__fixtures__/clause-search-cards.json`), oracle text as stored:
 *  "Search your library for up to two basic land cards, reveal those cards, put one onto the battlefield tapped and the other into your hand, then shuffle."
 *  The found cards go in the order written (CR 608.2c): the first put takes one, the second the other; which land goes where is the land policy's (`chooseFetched(names, 1)`), the split the old fetch-spell branch makes. */
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import type { DeckCard } from "../../types.js";
import { answerNames } from "../held-answers.js";
import { planCard } from "./clause-plan.js";
import { NOTHING_DIES } from "./half-card.js";
import { runClause, unrunnable, type ExecEnv } from "./clause-exec.js";
import type { ClauseDef, ClauseStep } from "./clauses.js";
import { simulateLegacy, zoneCheck, type LegacyOptions } from "./legacy.js";
import { fetchedCards } from "./policy.js";

const fx = JSON.parse(readFileSync(new URL("./__fixtures__/clause-search-cards.json", import.meta.url), "utf8")) as Record<string, { card: Record<string, unknown>; tags: Record<string, any> }>;
const zfx = JSON.parse(readFileSync(new URL("./__fixtures__/clause-zones-cards.json", import.meta.url), "utf8")) as Record<string, { card: Record<string, unknown>; tags: Record<string, any> }>;
const real = (n: string): DeckCard => structuredClone(fx[n]) as unknown as DeckCard;
const NAMES = ["Cultivate", "Kodama's Reach"];

function env(found: string[]): { e: ExecEnv<string>; log: string[] } {
  const log: string[] = [];
  const e = {
    emit: (k: number) => log.push(`emit ${k}`), step: () => {}, search: () => undefined,
    searchN: (_s: ClauseStep, n: number) => { log.push(`searchN ${n}`); return found; },
    put: (c: string, s: ClauseStep) => log.push(`put ${c} ${s.to}${s.state?.tapped === true ? " tapped" : ""}`),
  } as unknown as ExecEnv<string>;
  return { e, log };
}

describe.each(NAMES)("%s", (name) => {
  const def = (): ClauseDef => planCard(real(name), false, undefined, NOTHING_DIES).run[0] as ClauseDef;
  test("the clause is run: search 2, reveal, put tapped, put to hand, shuffle", () => {
    expect(planCard(real(name), false, undefined, NOTHING_DIES).run.length).toBe(1);
    expect(def().steps.map((s) => [s.op, s.to ?? null, s.state?.tapped ?? null])).toEqual([["search", "battlefield", null], ["reveal", null, null], ["put", "battlefield", true], ["put", "hand", null], ["shuffle", null, null]]);
  });
  test("two found: the policy's first card goes to the hand, its last to the battlefield tapped, each by the put that asks for it", () => {
    const { e, log } = env(["Island", "Forest"]);
    runClause(def(), e, name);
    expect(log.filter((l) => !l.startsWith("emit"))).toEqual(["searchN 2", "put Forest battlefield tapped", "put Island hand"]);
  });
  test("one found goes to the battlefield and nothing to the hand; none found, nothing moves (CR 701.23b)", () => {
    const one = env(["Forest"]);
    runClause(def(), one.e, name);
    expect(one.log.filter((l) => l.startsWith("put"))).toEqual(["put Forest battlefield tapped"]);
    const none = env([]);
    runClause(def(), none.e, name);
    expect(none.log.filter((l) => l.startsWith("put"))).toEqual([]);
  });
});

describe("what is still refused", () => {
  const base = (): ClauseDef => planCard(real("Cultivate"), false, undefined, NOTHING_DIES).run[0] as ClauseDef;
  test("two puts to the same place, three puts, and a split that is not a search for two", () => {
    const d = base();
    const putAt = d.steps.findIndex((s) => s.op === "put");
    const to = (i: number, z: "battlefield" | "hand"): ClauseStep[] => d.steps.map((s, k) => (k === i ? ({ ...s, to: z } as ClauseStep) : s));
    expect(unrunnable(d)).toBeUndefined();
    expect(unrunnable({ ...d, steps: to(putAt + 1, "battlefield") })).toBe("step: search without one put");
    expect(unrunnable({ ...d, steps: [...d.steps.slice(0, putAt + 2), d.steps[putAt + 1]!, ...d.steps.slice(putAt + 2)] })).toBe("step: search without one put");
    expect(unrunnable({ ...d, steps: d.steps.map((s) => (s.op === "search" ? ({ ...s, amount: { fixed: 3 } } as ClauseStep) : s)) })).toBe("step: search without one put");
  });
});

/** THE OLD FETCH-SPELL BRANCH IS THE REFERENCE: `policy.chooseFetched(searchNames, 1)` (the removed flag-off engine passed the def's land-to-hand count, 1 for a split fetch) gives {bf, hand: [h]}; the old branch puts `bf` onto the battlefield (tapped) and `h` into the hand. The clause path chooses through the same call (`fetchedCards`) and puts by the clause's own puts, so with the same policy it moves the same lands. */
describe("equals the old extractor", () => {
  /** The old branch's use of the policy's answer, as legacy.ts does it: bf to the battlefield, hand[] to the hand. */
  const oldBranch = (policy: { chooseFetched(n: ReadonlySet<string>, k: number): { bf: string | undefined; hand: string[] } }, names: ReadonlySet<string>): { bf?: string; hand: string[] } => { const r = policy.chooseFetched(names, 1); return { ...(r.bf !== undefined ? { bf: r.bf } : {}), hand: r.hand }; };
  /** A policy that answers like the real one over a library: the hand land first, the battlefield land last, from a pool in a fixed order. */
  const policyOver = (pool: string[]): { calls: number[]; chooseFetched(n: ReadonlySet<string>, k: number): { bf: string | undefined; hand: string[] } } => {
    const calls: number[] = [];
    return { calls, chooseFetched: (_n, k) => { calls.push(k); const c = [...pool]; const hand = c.splice(0, Math.min(k, Math.max(0, c.length - 1))); return { bf: c[0], hand }; } };
  };
  test.each(NAMES)("%s: the same land to the battlefield and the same to the hand as the old branch, for every pool size", (name) => {
    for (const pool of [["Island", "Forest", "Swamp"], ["Island", "Forest"], ["Forest"], []]) {
      const old = oldBranch(policyOver(pool), new Set(pool));
      const p = policyOver(pool);
      const log: { to: string; card: string }[] = [];
      const e = { emit: () => {}, step: () => {}, search: () => undefined, searchN: (_s: ClauseStep, n: number) => fetchedCards(p, new Set(pool), n), put: (c: string, s: ClauseStep) => log.push({ to: s.to!, card: c }) } as unknown as ExecEnv<string>;
      runClause(planCard(real(name), false, undefined, NOTHING_DIES).run[0] as ClauseDef, e, name);
      expect(p.calls, "one call, one card for the hand: the old branch's own").toEqual([1]);
      expect(log.filter((l) => l.to === "battlefield").map((l) => l.card)).toEqual(old.bf === undefined ? [] : [old.bf]);
      expect(log.filter((l) => l.to === "hand").map((l) => l.card)).toEqual(old.hand);
    }
  });
});

describe("in a simulated game", () => {
  const land = (n: string, type: string, c: string): DeckCard => ({ card: { id: n, name: n, oracleText: `({T}: Add {${c}}.)`, typeLine: `Basic Land — ${type}`, keywords: [], layout: "normal", manaValue: 0, manaCost: "", colors: [], power: null, toughness: null, producedMana: [c] } as never, tags: structuredClone(zfx["Forest"]!.tags) as never });
  const lands = (): DeckCard[] => [...Array.from({ length: 12 }, () => land("Forest", "Forest", "G")), ...Array.from({ length: 12 }, () => land("Island", "Island", "U")), ...Array.from({ length: 12 }, () => land("Swamp", "Swamp", "B"))];
  test.each(NAMES)("%s: one basic enters the battlefield tapped, one goes to the hand, and the hand grows by exactly that land", (name) => {
    const dc = real(name); dc.card = { ...dc.card, manaCost: "{0}", manaValue: 0 } as never;
    const deck = [dc, ...lands()];
    const at: { trial: number; step: string; lands: number; hand: number }[] = [];
    const was = zoneCheck.on;
    zoneCheck.on = true;
    try {
      simulateLegacy(deck, { ...answerNames(deck), trials: 30, turns: 3, seed: 7, holdUp: 0, mulligan: false, forceName: name, forceTurn: 1, cardsAvailable: "perGame",
        clauseTrace: (e: { kind: string; card: string; trial: number; clause?: string; hand: number }) => { if (e.kind === "step" && e.clause?.startsWith(name)) at.push({ trial: e.trial, step: e.card, lands: zoneCheck.board.filter((p) => p.land !== undefined).length, hand: e.hand }); } } as unknown as LegacyOptions);
    } finally { zoneCheck.on = was; }
    const trials = [...new Set(at.map((r) => r.trial))];
    expect(trials.length).toBeGreaterThan(0);
    for (const t of trials) {
      const rs = at.filter((r) => r.trial === t);
      expect(rs.map((r) => r.step), "search, reveal, put, put, shuffle").toEqual(["search", "reveal", "put", "put", "shuffle"]);
      const first = rs[0]!, last = rs[rs.length - 1]!;
      expect(last.lands - first.lands, "one land onto the battlefield").toBe(1);
      expect(last.hand - first.hand, "one land into the hand").toBe(1);
    }
  });
});
