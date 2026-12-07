/** FREE (no Mongo). THE NEVER-CASTABLE FALSIFIER (rebuild unit 4.5c, #1979; spec D1 3.8 F2): SYN-L with one card forced into the first 22, mulligan off, 20,000 forced games to T15, for a {3} card and for a {8} card, against the closed form in `sim-never-castable-core.ts`.
 *  Fails (exit 1) at more than 1 pp. Usage: npx tsx packages/instruments/src/sim-never-castable.ts [--trials N]   (`--trials` shrinks a smoke run and is printed). */
import { parseArgs } from "node:util";
import { performance } from "node:perf_hooks";
import { COSTS, TRIALS, neverPoint } from "./sim-never-castable-core.js";

const { values } = parseArgs({ options: { trials: { type: "string" } }, strict: true });
const trials = values.trials ? Number(values.trials) : TRIALS;
console.log(`never-castable F2: SYN-L, mulligan off, forceTurn 15, T15, ${trials} forced games per point${trials !== TRIALS ? "  (NOT the gate's full run)" : ""}`);
const t0 = performance.now();
const points = COSTS.map((c) => neverPoint(c, trials));
for (const p of points) console.log(p.line);
console.log(`time ${Math.round(performance.now() - t0)} ms`);
const ok = points.every((p) => p.ok);
console.log(ok ? "F2: PASS" : "F2: FAIL");
process.exit(ok ? 0 : 1);
