import { expect, it } from "vitest";
import { staticVerdict } from "./deck-read-agreement-core.js";

const ok = { compared: 10, disagree: 0, noRead: 0, withRead: 10 };

it("passes only when something was compared and nothing disagreed or went missing", () => {
  expect(staticVerdict(ok).code).toBe(0);
  expect(staticVerdict({ ...ok, disagree: 1 }).code).toBe(1);
  expect(staticVerdict({ ...ok, compared: 0, withRead: 0 }).code).toBe(1);
});

it("a missing read fails when the artifact carries the field elsewhere, and is only reported when no entry has it", () => {
  const v = staticVerdict({ ...ok, noRead: 2 });
  expect(v.code).toBe(1);
  expect(v.reasons.join(" ")).toMatch(/no read although others do/);
  // An older artifact: nothing compared either, so it still fails, but not for the per-card reason.
  const old = staticVerdict({ compared: 0, disagree: 0, noRead: 5, withRead: 0 });
  expect(old.reasons.join(" ")).not.toMatch(/although others do/);
});
