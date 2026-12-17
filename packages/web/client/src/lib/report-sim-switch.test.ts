import { afterEach, expect, test, vi } from "vitest";
import { reportSimOn } from "./report-sim-switch.js";

afterEach(() => { vi.unstubAllEnvs(); });

test("the report's sim Worker switch is OFF unless VITE_REPORT_SIM is exactly 1", () => {
  expect(reportSimOn()).toBe(false);
  vi.stubEnv("VITE_REPORT_SIM", "0");
  expect(reportSimOn()).toBe(false);
  vi.stubEnv("VITE_REPORT_SIM", "1");
  expect(reportSimOn()).toBe(true);
});

test("it is a different switch from the precon page's", () => {
  vi.stubEnv("VITE_PRECON_SIM", "1");
  expect(reportSimOn()).toBe(false);
});
