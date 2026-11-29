import { expect, test } from "vitest";
import { deriveScopeFilter } from "./derive-scope.js";

/** The Mongo filter, evaluated on a plain object (only the three operators the filter uses). */
const matches = (card: { legalities?: { commander?: string }; upcoming?: unknown }): boolean => {
  const f = deriveScopeFilter() as { $or: Record<string, unknown>[] };
  return f.$or.some((clause) => Object.entries(clause).every(([k, v]) => {
    const got = k === "legalities.commander" ? card.legalities?.commander : card.upcoming;
    if (typeof v === "string") return got === v;
    const op = v as { $in?: string[]; $exists?: boolean };
    if (op.$in) return op.$in.includes(got as string);
    return (got !== undefined) === op.$exists;
  }));
};

// OWNER 2026-10-25: an unreleased spoiler card is previewed, so derive-corpus takes it although
// Scryfall marks it not_legal in every format until release.
test("derive scope takes an upcoming spoiler card", () => {
  expect(matches({ legalities: { commander: "not_legal" }, upcoming: {} })).toBe(true);
});

test("derive scope takes a commander-legal card", () => {
  expect(matches({ legalities: { commander: "legal" } })).toBe(true);
});

// #1849: a banned card still has a card page (legal in another format), so it needs a read state.
test("derive scope takes a commander-banned card", () => {
  expect(matches({ legalities: { commander: "banned" } })).toBe(true);
});

// Planes, schemes, vanguards, hosts and augments are not_legal in commander and stay out.
test("derive scope still leaves out not-legal cards (planes, schemes, vanguards)", () => {
  expect(matches({ legalities: { commander: "not_legal" } })).toBe(false);
  expect(matches({ legalities: {} })).toBe(false);
});
