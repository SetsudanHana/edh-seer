/** THE PER-GAME IDENTITY OF THE HOLD-UP ARM (H1; spec 2.7 "The D1 DPs that assumed a fixed 2", D1 3.4 F1 re-derived, owner r4 F11). Pure; no Node import. Shared by `goldfish-do-nothing.test.ts` and `packages/instruments/src/sim-do-nothing-core.ts`.
 *
 *  THE CLAIM. Under `holdUp: "held"` the reserve is the cheapest held instant in hand that the untapped board can pay, and 0 when none is in hand. So before the first turn whose main phase had a held instant in hand (as it opened, at a decision, or as it ended: one that a spell of the same phase discards counts), every decision of the hold-up arm
 *  has an empty reserve and is greedy's decision: the two arms' per-game records are EQUAL on every such turn, zero tolerance. On a deck with no held instant that is the whole record. The first held turn is `firstHeldSeen[trial]` of the "held" result (`doNothing: "perGame"`; 0 = none through the horizon).
 *
 *  THE RECORD is every per-game, per-turn array both results carry: `manaAt`, the do-nothing codes, payable flags and held bits, `cardsAvailableGames`, and every field of `heldManaUpGames` and `landsInHandGames`. A field one result has and the other lacks is a violation (the two were asked for the same counters). */
import type { LegacyResult } from "./engine/legacy.js";

export interface IdentityReport { violations: number; first?: string; /** game-turns compared (per field, summed) */ compared: number; /** games whose first held turn is 0: the whole record was compared */ wholeRecordGames: number; /** fields compared */ fields: string[] }

type Grid = readonly (readonly number[])[];
const isGrid = (v: unknown): v is Grid => Array.isArray(v) && v.every((r) => Array.isArray(r) && r.every((x) => typeof x === "number"));

/** The per-turn per-game arrays of one result, by name. Nested objects (`heldManaUpGames`, `landsInHandGames`) are named `parent.field`. */
export function recordGrids(r: Partial<LegacyResult>): Map<string, Grid> {
  const out = new Map<string, Grid>();
  const put = (k: string, v: unknown): void => { if (v !== undefined && isGrid(v)) out.set(k, v); };
  for (const k of ["manaAt", "doNothingGames", "doNothingPayable", "doNothingHeld", "cardsAvailableGames"] as const) put(k, (r as Record<string, unknown>)[k]);
  for (const parent of ["heldManaUpGames", "landsInHandGames"] as const) {
    const o = (r as Record<string, unknown>)[parent];
    if (o && typeof o === "object") for (const [f, v] of Object.entries(o)) put(`${parent}.${f}`, v);
  }
  return out;
}

/** Compare the greedy result with the held result game by game. Both must have been run with `doNothing: "perGame"` and the same other counters. */
export function holdIdentityViolations(greedy: Partial<LegacyResult>, held: Partial<LegacyResult>, trials: number, turns: number): IdentityReport {
  const first = held.firstHeldSeen;
  if (!first || first.length !== trials) throw new Error("holdIdentityViolations: the held result carries no per-game firstHeldSeen (holdUp \"held\" with doNothing \"perGame\")");
  const under = held.underReservedGames;
  const g = recordGrids(greedy), h = recordGrids(held);
  let violations = 0, compared = 0;
  let firstMsg: string | undefined;
  const bad = (msg: string): void => { violations++; firstMsg ??= msg; };
  for (const k of new Set([...g.keys(), ...h.keys()])) if (!g.has(k) || !h.has(k)) bad(`field ${k} is in only one result`);
  const fields = [...g.keys()].filter((k) => h.has(k));
  for (const k of fields) {
    const a = g.get(k)!, b = h.get(k)!;
    if (a.length < turns || b.length < turns) { bad(`${k}: ${a.length} / ${b.length} turns, expected ${turns}`); continue; }
    for (let T = 1; T <= turns; T++) {
      const ra = a[T - 1]!, rb = b[T - 1]!;
      if (ra.length !== trials || rb.length !== trials) { bad(`${k} T${T}: ${ra.length} / ${rb.length} games, expected ${trials}`); continue; }
      for (let t = 0; t < trials; t++) {
        const f = first[t]!;
        if (f !== 0 && T >= f) continue;
        compared++;
        if (ra[t] !== rb[t]) bad(`${k} game ${t} T${T}: greedy ${ra[t]}, hold-up ${rb[t]} (first held turn ${f || "none"})`);
      }
    }
  }
  // Before the first held turn nothing is held, so no turn is under-reserved.
  if (under) for (let T = 1; T <= turns; T++) for (let t = 0; t < trials; t++) {
    const f = first[t]!;
    if ((f === 0 || T < f) && under[T - 1]![t] !== 0) bad(`underReservedGames game ${t} T${T}: under-reserved before the first held turn ${f || "none"}`);
  }
  return { violations, ...(firstMsg ? { first: firstMsg } : {}), compared, wholeRecordGames: first.filter((f) => f === 0).length, fields };
}
