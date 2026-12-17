/** PRINTS THE SIM'S ENGINE GRAPH HASH (unit 4.9, #1993): `simGraph(repo).hash`, the value the precon build writes (cut to 12 hex) as `sim.json`'s `engine`. `client/vite.config.ts` runs it when `VITE_REPORT_SIM=1` and defines the result into the build as `VITE_REPORT_SIM_ENGINE`,
 *  so the report's Worker, which cannot read the sim's modules' bytes, carries the same hash the build computes. A separate script because the config is bundled by Vite and cannot import the sim's raw TypeScript. */
import { resolve } from "node:path";
import { simGraph } from "./precon-sim-cache.mts";

const repo = resolve(import.meta.dirname, "..", "..", "..");
const graph = await simGraph(repo);
if (graph.externals.length > 0) throw new Error(`the sim's import graph reaches ${graph.externals.join(", ")}: a runtime read the engine hash does not cover`);
process.stdout.write(graph.hash);
