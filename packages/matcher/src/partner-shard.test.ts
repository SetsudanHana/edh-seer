import { expect, test } from "vitest";
import { ROLE_PARENTS } from "./role-parents.js";
import { MIN_INDEXABLE_PARTNERS, isIndexableCard, isIndexableCommanderPage, isNeverInADeck, jobOf, jobsOf } from "./partner-shard.js";

test("a card with a counted job is indexable without partners; a card with neither is not", () => {
  expect(isIndexableCard({ partners: 0, roles: ["ramp"] })).toBe(true);
  expect(isIndexableCard({ partners: 0, roles: undefined })).toBe(false);
  expect(isIndexableCard({ partners: 0, roles: ["stax"] })).toBe(false);
  expect(isIndexableCard({ partners: MIN_INDEXABLE_PARTNERS, roles: undefined })).toBe(true);
});

/** #1870: ONE RULE, with read state and similar cards in it. */
test("an unread card is never indexable, whatever else it has", () => {
  const unread = { state: "unread" };
  expect(isIndexableCard({ partners: 10, roles: ["ramp"], read: unread, similar: 5 })).toBe(false);
  expect(isIndexableCard({ partners: 10, roles: ["ramp"], read: { state: "grammar-read" }, similar: 5 })).toBe(true);
  expect(isIndexableCommanderPage(10, unread)).toBe(false);
  expect(isIndexableCommanderPage(MIN_INDEXABLE_PARTNERS, { state: "model-read" })).toBe(true);
  expect(isIndexableCommanderPage(MIN_INDEXABLE_PARTNERS - 1)).toBe(false);
});

test("a read card with no partners and no job is indexable on one similar card, and not on none", () => {
  const read = { state: "grammar-read" };
  expect(isIndexableCard({ partners: 0, roles: [], read, similar: 1 })).toBe(true);
  expect(isIndexableCard({ partners: 0, roles: [], read, similar: 0 })).toBe(false);
  expect(isIndexableCard({ partners: 2, roles: undefined, read })).toBe(false);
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

test("a sticker sheet, an Attraction and a token are never in a deck, and never indexable", () => {
  for (const t of ["Stickers", "Artifact — Attraction", "Token Creature — Goblin", "Token Artifact — Treasure"]) {
    expect(isNeverInADeck(t), t).toBe(true);
    expect(isIndexableCard({ typeLine: t, partners: 10, roles: ["ramp"], read: { state: "grammar-read" }, similar: 3 }), t).toBe(false);
    expect(isIndexableCommanderPage(10, { state: "grammar-read" }, t), t).toBe(false);
  }
  for (const t of ["Legendary Creature — Elf", "Artifact", "Instant", undefined]) expect(isNeverInADeck(t), String(t)).toBe(false);
});
