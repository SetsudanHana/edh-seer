/** MAY RUNS ON THE CLAUSE PATH (E5b-F1, #1993). Solemn Simulacrum: a real row from Mongo (decks.json of the E4c deck set, 2026-12-18), its first unit's `read` as DERIVE now stores it (one printed "may" over search, put and shuffle is ONE run: complete). Oracle text as stored:
 *  "When this creature enters, you may search your library for a basic land card, put that card onto the battlefield tapped, then shuffle. / When this creature dies, you may draw a card."
 *  A run of consecutive `may` steps is one choice made at resolution (CR 603.5, 608.2d). */
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import type { DeckCard } from "../../types.js";
import { planCard } from "./clause-plan.js";
import { NOTHING_DIES } from "./half-card.js";
import { runClause, unrunnable, type ExecEnv } from "./clause-exec.js";
import type { ClauseDef, ClauseStep } from "./clauses.js";

const fx = JSON.parse(readFileSync(new URL("./__fixtures__/clause-may-cards.json", import.meta.url), "utf8")) as Record<string, { card: Record<string, unknown>; tags: Record<string, any> }>;
const solemn = (): DeckCard => structuredClone(fx["Solemn Simulacrum"]) as unknown as DeckCard;
/** An env that records what ran, in order. */
function env(may?: boolean): { e: ExecEnv<string>; log: string[] } {
  const log: string[] = [];
  const e: ExecEnv<string> = {
    sacrifice: () => log.push("sacrifice"), addCounter: () => log.push("counter"), life: () => log.push("life"), mill: () => log.push("mill"), draw: () => log.push("draw"), discard: () => log.push("discard"),
    search: (s: ClauseStep) => { log.push("search"); return s.op === "search" ? "Forest" : undefined; }, put: (c: string, s: ClauseStep) => log.push(`put ${c}${s.state?.tapped === true ? " tapped" : ""}`), emit: (k: number) => log.push(`emit ${k}`), step: () => {},
    ...(may === undefined ? {} : { may: () => may }),
  } as never;
  return { e, log };
}

describe("a run of may steps is one choice (CR 603.5, 608.2d)", () => {
  test("Solemn Simulacrum: both clauses are run", () => {
    const p = planCard(solemn(), false, undefined, NOTHING_DIES);
    expect(p.run.map((d) => d.id)).toEqual(["Solemn Simulacrum#1", "Solemn Simulacrum#2"]);
  });
  test("enters: search, onto the battlefield tapped, shuffle; dies: draw", () => {
    const [enters, dies] = planCard(solemn(), false, undefined, NOTHING_DIES).run as [ClauseDef, ClauseDef];
    const a = env();
    runClause(enters, a.e, "Solemn");
    expect(a.log.slice(0, 2)).toEqual(["search", "put Forest tapped"]);
    expect(a.log.length).toBe(3);
    const b = env();
    runClause(dies, b.e, "Solemn");
    expect(b.log).toEqual(["draw"]);
  });
  test("a NO skips the whole run; the steps after it still run", () => {
    const [enters] = planCard(solemn(), false, undefined, NOTHING_DIES).run as [ClauseDef];
    const after: ClauseDef = { ...enters, steps: [...enters.steps, { op: "draw", amount: { fixed: 1 } } as ClauseStep] };
    const a = env(false);
    runClause(after, a.e, "Solemn");
    expect(a.log).toEqual(["draw"]);
    const b = env(true);
    runClause(after, b.e, "Solemn");
    expect(b.log.length).toBe(4);
  });
  test("a drawback run is never run: \"you may discard\" is declined, and the card's other clause runs", () => {
    const dc = solemn();
    const u = (dc.tags as any).units[1];
    u.steps = [{ op: "discard", may: true, amount: { fixed: 1 }, abilities: [3] }];
    const p = planCard(dc, false, undefined, NOTHING_DIES);
    expect(p.run.map((d) => d.clause)).toEqual([1]);
    expect(p.skipped!.get(2)).toBe("skipped, optional: we may decline");
    const def = { ...planCard(solemn(), false, undefined, NOTHING_DIES).run[1]!, steps: u.steps } as ClauseDef;
    expect(unrunnable(def)).toBe("step: may");
  });
  test("a run with one drawback verb among benefits is refused whole", () => {
    const [enters] = planCard(solemn(), false, undefined, NOTHING_DIES).run as [ClauseDef];
    expect(unrunnable({ ...enters, steps: [...enters.steps, { op: "sacrifice", may: true, object: "self" } as ClauseStep] })).toBe("step: may");
  });
});
