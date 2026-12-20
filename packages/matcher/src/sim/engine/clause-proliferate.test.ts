/** PROLIFERATE RUNS ON THE CLAUSE PATH (E5b-F6 T8, #1993). Real rows from Mongo at DERIVE 631 (`__fixtures__/clause-proliferate-cards.json`), oracle text as stored:
 *    Tezzeret's Gambit "Draw two cards, then proliferate. (Choose any number of permanents and/or players, then give each another counter of each kind already there.)"
 *    Contentious Plan  "Proliferate. (...)\nDraw a card."
 *    Kiora's Dambreaker "When this creature enters, proliferate. (...)"
 *  CR 701.34a: choose any number of permanents and/or players that have a counter, then give each one an additional counter of each kind it already has. Opponents and players are not modelled (CEILING in clause-exec.ts), so a proliferate gives
 *  our permanents with a counter that helps them one more of each kind. The permanents with counters are SYNTHETIC cards shaped like the real rows of Wall of Limbs / Phyrexian Arena (spec 6.4). */
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import type { DeckCard } from "../../types.js";
import { answerNames } from "../held-answers.js";
import { simulateLegacy, zoneCheck, type LegacyOptions } from "./legacy.js";
import { planCard } from "./clause-plan.js";
import { PROLIFERATE_KINDS, runClause, unrunnable, type ExecEnv } from "./clause-exec.js";
import type { ClauseDef } from "./clauses.js";

const fx = JSON.parse(readFileSync(new URL("./__fixtures__/clause-proliferate-cards.json", import.meta.url), "utf8")) as Record<string, { card: Record<string, unknown>; tags: Record<string, any> }>;
const zx = JSON.parse(readFileSync(new URL("./__fixtures__/clause-zones-cards.json", import.meta.url), "utf8")) as Record<string, { card: Record<string, unknown>; tags: Record<string, any> }>;
const real = (n: string): DeckCard => structuredClone({ card: fx[n]!.card, tags: fx[n]!.tags }) as unknown as DeckCard;
const zone = (n: string): DeckCard => structuredClone({ card: zx[n]!.card, tags: zx[n]!.tags }) as unknown as DeckCard;
const forests = (n: number): DeckCard[] => Array.from({ length: n }, () => zone("Forest"));
const runOf = (n: string): ClauseDef[] => planCard(real(n), false).run as ClauseDef[];
const subj = { control: "you", token: null };
/** The real row renamed and made a {0} spell (a Forest deck pays nothing else). */
const free = (n: string): DeckCard => { const dc = real(n); dc.card = { ...dc.card, manaCost: "{0}", manaValue: 0 } as never; return dc; };
/** A synthetic {0} creature "When this creature enters, put a <kind> counter on it." on Phyrexian Arena's tags. */
function pet(name: string, kind: string): DeckCard {
  const dc = zone("Phyrexian Arena");
  dc.card = { ...dc.card, name, typeLine: "Creature — Test", manaCost: "{0}", manaValue: 0, oracleText: `When this creature enters, put a ${kind} counter on it.`, keywords: [], power: "1", toughness: "1" } as never;
  (dc.tags as any).units = [{ clause: 1, read: { complete: true, unread: [] }, kind: "triggered", trigger: { events: ["enters"], self: true, actor: "you" }, steps: [{ op: "add-counter", object: "self", amount: { fixed: 1 }, abilities: [0] }] }];
  (dc.tags as any).abilities = [{ clause: 1, repeats: "per-cycle", count: { floor: 1, ceiling: 1 }, amount: "1", kind: "triggered", trigger: { verbs: ["enters"], subject: subj }, effect: { kind: "" }, emits: [{ verb: "counter-added", subject: { ...subj, self: true, counter: kind } }] }];
  return dc;
}

describe("the clause is read and run", () => {
  test.each([["Tezzeret's Gambit", ["draw", "proliferate"]], ["Contentious Plan", ["proliferate", "draw"]], ["Kiora's Dambreaker", ["proliferate"]]])("%s: the card is whole and its proliferate compiles", (n, ops) => {
    const p = planCard(real(n), false);
    expect(p.refusal, n).toBeUndefined();
    expect(p.run.flatMap((d) => d.steps.map((s) => s.op))).toEqual(ops);
    for (const d of p.run as ClauseDef[]) expect(unrunnable(d), d.id).toBeUndefined();
  });
  test("Tezzeret's Gambit: two draws, then the proliferate (printed order, CR 608.2c)", () => {
    const log: string[] = [];
    const e = { draw: () => log.push("draw"), proliferate: () => log.push("proliferate"), emit: () => {}, step: () => {} } as unknown as ExecEnv<string>;
    for (const d of runOf("Tezzeret's Gambit")) runClause(d, e, "G");
    expect(log).toEqual(["draw", "draw", "proliferate"]);
  });
  test("a proliferate with an object, a target or a count is not run", () => {
    const def = runOf("Contentious Plan")[0]!;
    expect(unrunnable(def)).toBeUndefined();
    const with_ = (p: object): ClauseDef => ({ ...def, steps: [{ ...def.steps[0]!, ...p } as never] });
    expect(unrunnable(with_({ object: { type: "creature" } }))).toBe("step: proliferate object");
    expect(unrunnable(with_({ target: true }))).toBe("step: proliferate object");
    expect(unrunnable(with_({ amount: { fixed: 2 } }))).toBe("step: proliferate object");
  });
  test("the kinds a proliferate doubles are the ones that help the holder", () => {
    for (const k of ["+1/+1", "loyalty", "charge"]) expect(PROLIFERATE_KINDS.has(k), k).toBe(true);
    for (const k of ["-1/-1", "stun", "time", "poison"]) expect(PROLIFERATE_KINDS.has(k), k).toBe(false);
  });
});

describe("the not-run report", () => {
  test.each(["Tezzeret's Gambit", "Contentious Plan"])("%s: flag off the engine does not proliferate, so the clause is NOT handled; flag on it is run", (n) => {
    const rows = (clauses: boolean): { clause: number; reason: string }[] => {
      const d = [real(n), ...forests(59)];
      const r = simulateLegacy(d, { ...answerNames(d), trials: 4, turns: 3, seed: 3, holdUp: 0, reportUnhandled: true, ...(clauses ? { clauses: true } : {}) } as LegacyOptions);
      return r.unhandled!.filter((u) => u.card === n && u.clause >= 0).map((u) => ({ clause: u.clause, reason: u.reason }));
    };
    expect(rows(false).length, `${n} flag off`).toBe(1);
    expect(rows(true), `${n} flag on`).toEqual([]);
  });
});

describe("in a simulated game", () => {
  interface Row { ev: string; event: number; card: string; trial: number; counters: Record<string, number> }
  /** Pull each proliferate's rows: the `step` row whose op is proliferate, then the `proliferate` rows until the next `step`. */
  function proliferates(deck: DeckCard[], force: string, trials = 80): { before: Record<string, number>; after: Record<string, number>; chosen: string[]; skipped: string[]; none: boolean }[] {
    const rows: Row[] = [];
    const was = zoneCheck.on;
    zoneCheck.on = true;
    try {
      simulateLegacy(deck, { ...answerNames(deck), trials, turns: 6, seed: 6, holdUp: 0, mulligan: false, forceName: force, forceTurn: 4, cardsAvailable: "perGame", clauses: true,
        clauseTrace: (e: { kind: string; event: number; card: string; trial: number }) => {
          const bf = zoneCheck.board;
          rows.push({ ev: e.kind, event: e.event, card: e.card, trial: e.trial, counters: Object.fromEntries(bf.flatMap((p) => Object.entries(p.counters ?? {}).map(([k, v]) => [`${p.card?.name}:${k}`, v]))) });
        } } as LegacyOptions);
    } finally { zoneCheck.on = was; }
    const out: { before: Record<string, number>; after: Record<string, number>; chosen: string[]; skipped: string[]; none: boolean }[] = [];
    for (let i = 0; i < rows.length; i++) {
      if (rows[i]!.ev !== "step" || rows[i]!.card !== "proliferate") continue;
      const before = rows[i]!.counters;
      let j = i + 1, after = before;
      const chosen: string[] = [], skipped: string[] = [];
      let none = false;
      for (; j < rows.length && rows[j]!.trial === rows[i]!.trial && rows[j]!.ev !== "step"; j++) {
        const r = rows[j]!;
        if (r.ev !== "proliferate") continue;
        if (r.event === 0) { chosen.push(r.card); after = r.counters; } else if (r.event === 1) none = true; else skipped.push(r.card);
      }
      out.push({ before, after, chosen, skipped, none });
    }
    return out;
  }
  test("Tezzeret's Gambit: a permanent with a +1/+1 counter gets one more, and a permanent with none is left alone", () => {
    const deck = [free("Tezzeret's Gambit"), ...Array.from({ length: 10 }, (_, i) => pet(`Counter Pet ${i}`, "+1/+1")), ...forests(40)];
    const runs = proliferates(deck, "Tezzeret's Gambit");
    const withCounters = runs.filter((r) => r.chosen.length > 0);
    expect(withCounters.length, "trials in which the proliferate found a counter").toBeGreaterThan(10);
    for (const r of withCounters) {
      for (const [k, v] of Object.entries(r.before)) expect(r.after[k], k).toBe(v + 1);
      expect(r.chosen.length).toBe(Object.keys(r.before).length);
    }
    expect(runs.some((r) => r.none), "a proliferate with no counter on the board changes nothing").toBe(true);
  });
  test("a -1/-1 counter is never given another; a +1/+1 counter beside it still is", () => {
    const deck = [free("Tezzeret's Gambit"), ...Array.from({ length: 6 }, (_, i) => pet(`Plus Pet ${i}`, "+1/+1")), ...Array.from({ length: 6 }, (_, i) => pet(`Minus Pet ${i}`, "-1/-1")), ...forests(40)];
    const runs = proliferates(deck, "Tezzeret's Gambit", 120);
    let mixed = 0;
    for (const r of runs) {
      for (const [k, v] of Object.entries(r.before)) expect(r.after[k], k).toBe(k.endsWith(":-1/-1") ? v : v + 1);
      if (Object.keys(r.before).some((k) => k.endsWith(":-1/-1")) && Object.keys(r.before).some((k) => k.endsWith(":+1/+1"))) mixed++;
    }
    expect(mixed, "trials with both kinds on the board").toBeGreaterThan(5);
    expect(runs.some((r) => r.skipped.length > 0), "a permanent with a -1/-1 counter was passed over").toBe(true);
  });
  test("a counter kind the policy does not know to be a benefit is not given another", () => {
    const deck = [free("Tezzeret's Gambit"), ...Array.from({ length: 10 }, (_, i) => pet(`Stun Pet ${i}`, "stun")), ...forests(40)];
    const runs = proliferates(deck, "Tezzeret's Gambit", 120);
    expect(runs.some((r) => Object.keys(r.before).length > 0), "a stun counter was on the board").toBe(true);
    for (const r of runs) expect(r.after).toEqual(r.before);
  });
  test("Contentious Plan: a proliferate in a card of two clauses runs, then the draw clause runs", () => {
    const deck = [free("Contentious Plan"), ...Array.from({ length: 8 }, (_, i) => pet(`Counter Pet ${i}`, "+1/+1")), ...forests(40)];
    const runs = proliferates(deck, "Contentious Plan");
    expect(runs.filter((r) => r.chosen.length > 0).length, "trials in which the proliferate found a counter").toBeGreaterThan(10);
  });
});
