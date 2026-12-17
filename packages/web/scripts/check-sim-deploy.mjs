/** NO INERT `sim.json` IS DEPLOYED (unit 4.8b; owner survey 2, 2026-12-07; spec §7 "Sequencing" 4). A precon's `<slug>.sim.json` says in `"opponents"` which seats its games had; `"inert"` (no opponent acts) is an engine check, not a product figure, and
 *  the pages first go live at O1 with seat events. Run by `assemble-deploy.mjs` on `static-out/` before anything is copied, as a plain node module (no TS loader), and as a CLI: `node scripts/check-sim-deploy.mjs [dir [clientDir]]`.
 *
 *  THREE REFUSALS, each naming what it found (the third is unit 4.9):
 *   1. any `*.sim.json` under the directory whose `"opponents"` is `"inert"` (or that is unreadable or names no seats: not known to be live is not live). `.staging` is skipped, as the deploy's copy skips it.
 *   2. a page build with the not-live switch ON (`VITE_PRECON_SIM=1`, `client/src/lib/precon-sim-switch.ts`) while there is no sim.json at all, or any is refused by (1): the switch may only be on once live files exist.
 *   3. UNIT 4.9, a build of the report's sim Worker (spec §7 item 4: "any Worker build, whose opponents is inert"): any built script (`<clientDir>/dist/assets/*.js`, whatever its name) whose `sim.json` writer says `opponents:"inert"` is refused whatever the switch says, and the switch ON
 *      (`VITE_REPORT_SIM=1`, the literal `import.meta.env.VITE_REPORT_SIM === "1"` in `ReportNext.tsx` and `api.ts`) with no Worker chunk to judge is refused too: not known to be live is not live. There is no sim.json to read for a Worker build, so the check reads the built chunk, the one place the writer's `opponents` literal ends up. */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { loadEnv } from "vite";

const CLIENT_DIR = fileURLToPath(new URL("../client", import.meta.url));

/** Every `*.sim.json` under `dir`, as paths relative to it, sorted. */
export function simFilesUnder(dir) {
  const out = [];
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.name === ".staging") continue;
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith(".sim.json")) out.push(relative(dir, p));
    }
  };
  if (existsSync(dir)) walk(dir);
  return out.sort();
}

/** Every built Worker chunk of the report's sim under `<dist>/assets`, as paths relative to `dist`, sorted. */
export function simWorkerChunks(dist) {
  const assets = join(dist, "assets");
  if (!existsSync(assets)) return [];
  return readdirSync(assets).filter((n) => n.startsWith("sim-worker") && n.endsWith(".js")).map((n) => join("assets", n)).sort();
}

/** Every built script under `<dist>/assets`, as paths relative to `dist`, sorted. */
export function jsAssets(dist) {
  const assets = join(dist, "assets");
  if (!existsSync(assets)) return [];
  return readdirSync(assets).filter((n) => n.endsWith(".js")).map((n) => join("assets", n)).sort();
}

/** The writer's literal as the bundler leaves it: `opponents:"inert"`, `opponents: "inert"` or, minified, opponents:`inert` (a template literal). CEILING: at O1 the writer takes the opponents from the model, so the literal goes and this check needs the reference id the chunk carries instead. */
const INERT_LITERAL = /opponents:\s?["'`]inert["'`]/;

/** A refusal message, or null. `env` is the build's environment; `clientDir` is where Vite reads `.env`, `.env.local`, `.env.production` and `.env.production.local` from (gitignored, so a switch set there ships the page build with it on). Vite's own `loadEnv("production", ...)` is merged
 *  under `env`, as Vite does: the process environment wins over a file. */
export function simDeployProblem(dir, env = process.env, clientDir = CLIENT_DIR) {
  env = { ...loadEnv("production", clientDir, "VITE_"), ...env };
  const files = simFilesUnder(dir);
  const distDir = join(clientDir, "dist");
  const workers = simWorkerChunks(distDir);
  // EVERY built script is scanned, whatever its name and whatever the switch says: a renamed Worker chunk (or `entryFileNames` set in the config) must not slip past a name filter.
  const inertWorkers = jsAssets(distDir).filter((w) => INERT_LITERAL.test(readFileSync(join(distDir, w), "utf8")));
  const reportOn = env.VITE_REPORT_SIM === "1";
  if (inertWorkers.length > 0) {
    return `${inertWorkers.length} sim Worker chunk(s) under ${distDir} are inert-seat engine checks, not product figures, and are not deployed before O1${reportOn ? " (and this build has VITE_REPORT_SIM=1)" : ""}:${inertWorkers.slice(0, 5).map((x) => `\n  ${x} (opponents: "inert")`).join("")}\n`
      + "Rebuild the client with the switch off (unset VITE_REPORT_SIM; npm run build:client -w @edh-seer/web).";
  }
  if (reportOn && workers.length === 0) {
    return `VITE_REPORT_SIM=1: the client build asks for the report's sim Worker, but there is no Worker chunk (assets/sim-worker*.js) under ${distDir} to show its opponents are live (no Worker chunk to judge). Build with the switch off (unset VITE_REPORT_SIM).`;
  }
  const inert = [];
  for (const f of files) {
    let opponents;
    try { opponents = JSON.parse(readFileSync(join(dir, f), "utf8")).opponents; } catch { opponents = undefined; }
    if (typeof opponents !== "string" || opponents === "inert") inert.push(`${f} (opponents: ${JSON.stringify(opponents ?? null)})`);
  }
  const shown = (xs) => `${xs.slice(0, 5).map((x) => `\n  ${x}`).join("")}${xs.length > 5 ? `\n  ... and ${xs.length - 5} more` : ""}`;
  if (inert.length > 0) {
    return `${inert.length} sim.json file(s) under ${dir} are inert-seat engine checks, not product figures, and are not deployed before O1${env.VITE_PRECON_SIM === "1" ? " (and this page build has VITE_PRECON_SIM=1)" : ""}:${shown(inert)}\n`
      + "Rebuild the precon pages without --sim (npm run build:precons -w @edh-seer/web -- --force) to shed them.";
  }
  if (env.VITE_PRECON_SIM === "1" && files.length === 0) {
    return "VITE_PRECON_SIM=1: the page build asks for the sim section, but there is no live sim.json under " + dir + ". Build with the switch off (unset VITE_PRECON_SIM).";
  }
  return null;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const dir = process.argv[2] ?? fileURLToPath(new URL("../../../static-out", import.meta.url));
  const problem = simDeployProblem(dir, process.env, process.argv[3] ?? CLIENT_DIR);
  if (problem) { console.error(problem); process.exit(1); }
}
