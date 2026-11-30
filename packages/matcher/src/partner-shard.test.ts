import { expect, test } from "vitest";
import { ROLE_PARENTS } from "./role-parents.js";
import { MIN_INDEXABLE_PARTNERS, isIndexableCard, jobOf, jobsOf } from "./partner-shard.js";

test("a card with a counted job is indexable without partners; a card with neither is not", () => {
  expect(isIndexableCard(0, ["ramp"])).toBe(true);
  expect(isIndexableCard(0, undefined)).toBe(false);
  expect(isIndexableCard(0, ["stax"])).toBe(false);
  expect(isIndexableCard(MIN_INDEXABLE_PARTNERS, undefined)).toBe(true);
});

test("a card with several roles is named by the first job in the report's order", () => {
  expect(jobOf(["draw", "ramp"])).toEqual({ role: "ramp", noun: "ramp", tally: "Ramp" });
  expect(jobOf(["tutor"])).toEqual({ role: "tutor", noun: "a tutor", tally: "Card advantage" });
  expect(jobOf([])).toBeNull();
});

/** #1168: a job's tally is the NAME of the build parent whose leaves hold the role -- read off
 *  BUILD_PARENTS, so a rename there cannot leave the sentence pointing at a row that is gone. */
test("every job's tally is the name of the parent that owns its role", async () => {
  const { BUILD_PARENTS } = await import("./build.js");
  expect(BUILD_PARENTS.map((p) => [p.name, p.key, p.leaves])).toEqual(ROLE_PARENTS.map((p) => [p.name, p.key, [...p.leaves]]));
  for (const role of ["ramp", "boardWipe", "targetedRemoval", "stackInteraction", "protection", "graveyardHate", "tutor", "draw", "cardSelection", "impulseDraw", "handFill"] as const) {
    const parent = BUILD_PARENTS.find((p) => p.leaves.includes(role))!;
    expect(jobOf([role])?.tally, role).toBe(parent.name);
  }
});

/** EVERY JOB A CARD HAS (#1868 phone review: Mind Stone is ramp AND draw, and the page said only ramp), in the same order, one per noun. */
test("jobsOf names every job, ordered, one per noun", () => {
  expect(jobsOf(["draw", "ramp"]).map((j) => j.role)).toEqual(["ramp", "draw"]);
  expect(jobsOf(["impulseDraw", "draw"]).map((j) => j.noun)).toEqual(["card draw"]);
  expect(jobsOf(["lands", "burn"])).toEqual([]);
  expect(jobsOf(undefined)).toEqual([]);
  expect(jobsOf(["draw", "ramp"])[0]).toEqual(jobOf(["draw", "ramp"]));
});
