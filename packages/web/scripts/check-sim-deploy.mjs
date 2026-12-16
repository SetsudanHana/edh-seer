/** NO INERT `sim.json` IS DEPLOYED (unit 4.8b; owner survey 2, 2026-12-07; spec §7 "Sequencing" 4). A precon's `<slug>.sim.json` says in `"opponents"` which seats its games had; `"inert"` (no opponent acts) is an engine check, not a product figure, and
 *  the pages first go live at O1 with seat events. Run by `assemble-deploy.mjs` on `static-out/` before anything is copied, as a plain node module (no TS loader), and as a CLI: `node scripts/check-sim-deploy.mjs [dir [clientDir]]`.
 *
 *  TWO REFUSALS, each naming what it found:
 *   1. any `*.sim.json` under the directory whose `"opponents"` is `"inert"` (or that is unreadable or names no seats: not known to be live is not live). `.staging` is skipped, as the deploy's copy skips it.
 *   2. a page build with the not-live switch ON (`VITE_PRECON_SIM=1`, `client/src/lib/precon-sim-switch.ts`) while there is no sim.json at all, or any is refused by (1): the switch may only be on once live files exist. */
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

/** A refusal message, or null. `env` is the build's environment; `clientDir` is where Vite reads `.env`, `.env.local`, `.env.production` and `.env.production.local` from (gitignored, so a switch set there ships the page build with it on). Vite's own `loadEnv("production", ...)` is merged
 *  under `env`, as Vite does: the process environment wins over a file. */
export function simDeployProblem(dir, env = process.env, clientDir = CLIENT_DIR) {
  env = { ...loadEnv("production", clientDir, "VITE_"), ...env };
  const files = simFilesUnder(dir);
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
