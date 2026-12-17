/** UNIT 4.9: THE REPORT'S SIM WORKER, OFF BY DEFAULT (`VITE_REPORT_SIM=1`, read as the literal `import.meta.env.VITE_REPORT_SIM === "1"` in `src/next/ReportNext.tsx` and `src/api.ts`). With it ON the build gets (a) the Worker chunk as an ES module and (b) `VITE_REPORT_SIM_ENGINE`, the sim's engine graph hash
 *  (`scripts/sim-engine-hash.mts`, the build's own `simGraph`), so the Worker's `sim.json` says the same `engine` the precon build's does. THE ENGINE IS ALWAYS COMPUTED: an environment value (a stale shell variable, `.env.local`) may not stand in for it, and one that differs from the computed hash is refused.
 *  With the switch OFF nothing here changes the build: a plain build is byte-identical to the one before 4.9 (`src/report-sim-build.test.ts` builds it and looks). A separate file so a test can call it. */
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { loadEnv } from "vite";

export function reportSimBuild(mode: string, extraEnv: Record<string, string | undefined> = process.env): { define?: Record<string, string>; worker?: { format: "es" } } {
  const root = join(import.meta.dirname, "..", "..", "..");
  const env = { ...loadEnv(mode, join(root, "packages", "web", "client"), "VITE_"), ...extraEnv };
  if (env.VITE_REPORT_SIM !== "1") return {};
  const engine = execFileSync(join(root, "node_modules", ".bin", "tsx"), [join(root, "packages", "web", "scripts", "sim-engine-hash.mts")], { encoding: "utf8" }).trim();
  if (!/^[0-9a-f]{64}$/.test(engine)) throw new Error(`VITE_REPORT_SIM=1: the engine graph hash is not a sha256 hex (${engine.slice(0, 80)})`);
  if (env.VITE_REPORT_SIM_ENGINE && env.VITE_REPORT_SIM_ENGINE !== engine) throw new Error(`VITE_REPORT_SIM_ENGINE (${env.VITE_REPORT_SIM_ENGINE.slice(0, 16)}...) differs from the computed engine graph hash (${engine.slice(0, 16)}...): unset it, the build computes it`);
  return { define: { "import.meta.env.VITE_REPORT_SIM_ENGINE": JSON.stringify(engine) }, worker: { format: "es" } };
}
