// @vitest-environment node
/** UNIT 4.9 REVIEW FIXES: the switch's two build-time promises, tested on REAL builds (a vite build is about 1 s here).
 *  (1) With `VITE_REPORT_SIM` unset the client has no Worker chunk and no sim writer in any asset: a regression that swaps the inline literal in `ReportNext`/`api.ts` for a function call (which the bundler does not fold) leaves the chunks in and fails here.
 *  (2) With it on, the Worker chunk exists (the control: the first assertion is not vacuous). */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";

const WEB = join(import.meta.dirname, "..", "..");
const VITE = join(WEB, "..", "..", "node_modules", ".bin", "vite");
function build(on: boolean): { files: string[]; withSchema: string[]; dir: string } {
  const dir = mkdtempSync(join(tmpdir(), "report-sim-build-"));
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== "VITE_REPORT_SIM" && k !== "VITE_REPORT_SIM_ENGINE")) as Record<string, string>;
  if (on) env.VITE_REPORT_SIM = "1";
  execFileSync(VITE, ["--config", "client/vite.config.ts", "build", "--outDir", dir], { cwd: WEB, env, stdio: "pipe", maxBuffer: 64 << 20 });
  const files = readdirSync(join(dir, "assets"));
  const withSchema = files.filter((f) => f.endsWith(".js") && readFileSync(join(dir, "assets", f), "utf8").includes("edh-seer.sim/1"));
  return { files, withSchema, dir };
}

test("a switch-off build has no sim-worker chunk, no ReportSim chunk and no sim writer in any asset", () => {
  const b = build(false);
  try {
    expect(b.files.filter((f) => /^(sim-worker|ReportSim|report-sim)/.test(f))).toEqual([]);
    expect(b.withSchema).toEqual([]);
  } finally { rmSync(b.dir, { recursive: true, force: true }); }
}, 120_000);

test("a switch-on build has the Worker chunk, and the writer is in it (the control)", () => {
  const b = build(true);
  try {
    expect(b.files.some((f) => f.startsWith("sim-worker"))).toBe(true);
    expect(b.withSchema.some((f) => f.startsWith("sim-worker"))).toBe(true);
  } finally { rmSync(b.dir, { recursive: true, force: true }); }
}, 180_000);
