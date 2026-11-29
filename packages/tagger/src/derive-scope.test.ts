import { expect, test } from "vitest";
import { bannedOracleIds, deriveScopeFilter, notBannedFilter, withoutBanned } from "./derive-scope.js";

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

// #1849: banned cards are derived for their page only; a corpus statistic keeps its old population.
test("notBannedFilter leaves out exactly the commander-banned cards", () => {
  expect(notBannedFilter()).toEqual({ "legalities.commander": { $ne: "banned" } });
});

test("withoutBanned drops a banned row and keeps a legal one, bannedOracleIds finds the banned ids", async () => {
  const cards = [{ _id: "b", legalities: { commander: "banned" } }, { _id: "l", legalities: { commander: "legal" } }];
  const fake = { find: (q: { "legalities.commander": string }) => (async function* () { for (const c of cards) if (c.legalities.commander === q["legalities.commander"]) yield c; })() };
  const banned = await bannedOracleIds(fake as never);
  expect([...banned]).toEqual(["b"]);
  expect(withoutBanned([{ oracleId: "b" }, { oracleId: "l" }], banned)).toEqual([{ oracleId: "l" }]);
});
