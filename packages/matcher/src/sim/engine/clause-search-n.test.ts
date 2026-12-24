/** AN UP-TO-N SEARCH RUNS ON THE CLAUSE PATH (E5b-F2 T2, #1993). Real rows from Mongo at DERIVE 624 (`__fixtures__/clause-search-cards.json`), oracle text as stored:
 *    Explosive Vegetation / Migration Path "Search your library for up to two basic land cards, put them onto the battlefield tapped, then shuffle."
 *    Nissa's Renewal "Search your library for up to three basic land cards, put them onto the battlefield tapped, then shuffle. You gain 7 life."
 *    Nissa's Expedition "Convoke ... / Search your library for up to two basic land cards, put them onto the battlefield tapped, then shuffle."
 *  A search for "up to N" finds up to N cards (CR 701.23a) and may find fewer (CR 701.23b); the found cards are the ones the single put that follows moves (CR 608.2c, 609.3). */
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import type { DeckCard } from "../../types.js";
import { answerNames } from "../held-answers.js";
import { simulateLegacy, zoneCheck, type LegacyOptions } from "./legacy.js";
import { planCard } from "./clause-plan.js";
import { NOTHING_DIES } from "./half-card.js";
import { runClause, unrunnable, type ExecEnv } from "./clause-exec.js";
import type { ClauseDef, ClauseStep } from "./clauses.js";

const fx = JSON.parse(readFileSync(new URL("./__fixtures__/clause-search-cards.json", import.meta.url), "utf8")) as Record<string, { card: Record<string, unknown>; tags: Record<string, any> }>;
const real = (n: string): DeckCard => structuredClone(fx[n]) as unknown as DeckCard;
const runOf = (n: string): ClauseDef[] => planCard(real(n), false, undefined, NOTHING_DIES).run as ClauseDef[];

/** An env whose library holds `lib`: a search of up to N finds the first N (the policy's choice is a fixed order here), a put records where each went. */
function env(lib: string[]): { e: ExecEnv<string>; log: string[]; asked: number[] } {
  const log: string[] = [], asked: number[] = [];
  const e = {
    draw: () => log.push("draw"), life: (d: number) => log.push(`life ${d}`), emit: (k: number) => log.push(`emit ${k}`), step: () => {},
    search: (s: ClauseStep) => { log.push("search"); return s.op === "search" ? lib[0] : undefined; },
    searchN: (_s: ClauseStep, n: number) => { asked.push(n); log.push(`searchN ${n}`); return lib.slice(0, n); },
    put: (c: string, s: ClauseStep) => log.push(`put ${c} ${s.to}${s.state?.tapped === true ? " tapped" : ""}`),
  } as unknown as ExecEnv<string>;
  return { e, log, asked };
}

describe("up-to-N land searches are run", () => {
  test.each(["Explosive Vegetation", "Migration Path", "Nissa's Renewal", "Nissa's Expedition"])("%s: the clause is run, not refused", (n) => {
    expect(planCard(real(n), false, undefined, NOTHING_DIES).run.length).toBe(1);
    expect(planCard(real(n), false, undefined, NOTHING_DIES).run[0]!.steps[0]).toMatchObject({ op: "search", upTo: true });
  });
  test("Explosive Vegetation: up to 2 are found and BOTH go onto the battlefield tapped", () => {
    const { e, log, asked } = env(["Forest", "Island", "Swamp"]);
    runClause(runOf("Explosive Vegetation")[0]!, e, "EV");
    expect(asked).toEqual([2]);
    expect(log.filter((l) => l.startsWith("put"))).toEqual(["put Forest battlefield tapped", "put Island battlefield tapped"]);
  });
  test("Nissa's Renewal: up to 3 found and put, then 7 life", () => {
    const { e, log } = env(["Forest", "Island", "Swamp", "Plains"]);
    runClause(runOf("Nissa's Renewal")[0]!, e, "NR");
    expect(log.filter((l) => l.startsWith("put")).length).toBe(3);
    expect(log).toContain("life 7");
  });
  test("a library with one basic finds one (CR 701.23b); with none finds none", () => {
    const one = env(["Forest"]);
    runClause(runOf("Explosive Vegetation")[0]!, one.e, "EV");
    expect(one.log.filter((l) => l.startsWith("put"))).toEqual(["put Forest battlefield tapped"]);
    const none = env([]);
    runClause(runOf("Explosive Vegetation")[0]!, none.e, "EV");
    expect(none.log.filter((l) => l.startsWith("put"))).toEqual([]);
  });
  test("a single-card search still asks `search`, not `searchN`", () => {
    const def = { ...runOf("Explosive Vegetation")[0]!, steps: [{ op: "search", object: { type: "land" }, to: "battlefield", amount: { fixed: 1 } }, { op: "put", to: "battlefield", state: { tapped: true } }] } as unknown as ClauseDef;
    const { e, log, asked } = env(["Forest"]);
    runClause(def, e, "x");
    expect(asked).toEqual([]);
    expect(log[0]).toBe("search");
  });
  test("a search for several cards that are not all lands is refused (the land policy is the only choice the engine has)", () => {
    const def = runOf("Explosive Vegetation")[0]!;
    const search = def.steps[0]!;
    expect(unrunnable(def)).toBeUndefined();
    expect(unrunnable({ ...def, steps: [{ ...search, object: { type: "creature" } } as ClauseStep, ...def.steps.slice(1)] })).toBe("amount: search");
    expect(unrunnable({ ...def, steps: [{ ...search, to: "hand" } as ClauseStep, ...def.steps.slice(1)] })).toBeUndefined();
  });
});

describe("in a simulated game", () => {
  const forest = (): DeckCard => ({ card: { id: "f", name: "Forest", oracleText: "({T}: Add {G}.)", typeLine: "Basic Land — Forest", keywords: [], layout: "normal", manaValue: 0, manaCost: "", colors: [], power: null, toughness: null, producedMana: ["G"] } as never, tags: JSON.parse(readFileSync(new URL("./__fixtures__/clause-zones-cards.json", import.meta.url), "utf8")).Forest.tags });
  const free = (n: string): DeckCard => { const dc = real(n); dc.card = { ...dc.card, manaCost: "{0}", manaValue: 0 } as never; return dc; };
  /** Per trial, the lands the clause put on the battlefield: the board's lands at its last step less those at its first. */
  function put(name: string): number[] {
    const deck = [free(name), ...Array.from({ length: 39 }, forest)];
    const at: { trial: number; step: string; lands: number }[] = [];
    const was = zoneCheck.on;
    zoneCheck.on = true;
    try {
      simulateLegacy(deck, { ...answerNames(deck), trials: 30, turns: 4, seed: 5, holdUp: 0, mulligan: false, forceName: name, forceTurn: 1, cardsAvailable: "perGame",
        clauseTrace: (e: { kind: string; card: string; trial: number; clause?: string }) => { if (e.kind === "step" && e.clause?.startsWith(name)) at.push({ trial: e.trial, step: e.card, lands: zoneCheck.board.filter((p) => p.land !== undefined).length }); } } as LegacyOptions);
    } finally { zoneCheck.on = was; }
    return [...new Set(at.map((r) => r.trial))].map((t) => { const rs = at.filter((r) => r.trial === t); return rs[rs.length - 1]!.lands - rs[0]!.lands; });
  }
  test("Explosive Vegetation puts two lands onto the battlefield; Nissa's Renewal three", () => {
    const ev = put("Explosive Vegetation");
    expect(ev.length).toBeGreaterThan(0);
    expect(new Set(ev)).toEqual(new Set([2]));
    expect(new Set(put("Nissa's Renewal"))).toEqual(new Set([3]));
  });
});
