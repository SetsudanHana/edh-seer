// @vitest-environment node
/** UNIT 4.9 REVIEW FIX: the Worker's `engine` is ALWAYS the computed graph hash (`sim-engine-hash.mts`); an env value (a stale shell variable, `.env.local`) may not stand in for it. One that differs is refused; one that equals it is harmless. */
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { expect, test } from "vitest";
import { reportSimBuild } from "../report-sim-build.js";

const ROOT = join(import.meta.dirname, "..", "..", "..", "..");
const computed = (): string => execFileSync(join(ROOT, "node_modules", ".bin", "tsx"), [join(ROOT, "packages", "web", "scripts", "sim-engine-hash.mts")], { encoding: "utf8" }).trim();

test("with the switch off nothing is defined", () => {
  expect(reportSimBuild("production", { VITE_REPORT_SIM_ENGINE: "0".repeat(64) })).toEqual({});
});

test("a VITE_REPORT_SIM_ENGINE that differs from the computed hash is refused", () => {
  expect(() => reportSimBuild("production", { VITE_REPORT_SIM: "1", VITE_REPORT_SIM_ENGINE: "0".repeat(64) })).toThrow(/differs from the computed/);
}, 120_000);

test("with the switch on the engine is the computed hash, whether or not an equal override is given", () => {
  const want = computed();
  expect(want).toMatch(/^[0-9a-f]{64}$/);
  const a = reportSimBuild("production", { VITE_REPORT_SIM: "1" });
  expect(a.define?.["import.meta.env.VITE_REPORT_SIM_ENGINE"]).toBe(JSON.stringify(want));
  expect(reportSimBuild("production", { VITE_REPORT_SIM: "1", VITE_REPORT_SIM_ENGINE: want })).toEqual(a);
}, 120_000);
