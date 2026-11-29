import { expect, test } from "vitest";
import { BANNED_WORDS, countBannedWords } from "./banned-words.js";

test("whole words match, case-insensitively", () => {
  expect(countBannedWords("Dead. A STALLED game; flood and Flooded")).toEqual({ dead: 1, stalled: 1, flood: 1, flooded: 1 });
});

test("phrases match across line wraps and are counted as the phrase, not their parts", () => {
  expect(countBannedWords("the best\n  cards, short on ramp, short of lands, a missed answer")).toEqual(
    { "best cards": 1, "short on": 1, "short of": 1, "missed answer": 1 });
  expect(countBannedWords("synergy upgrades")).toEqual({ "synergy upgrades": 1 });
});

test("a word inside a longer word is not a hit", () => {
  expect(countBannedWords("deadline deadly floodgate screwdriver swapped upgraded swapping stallion strandline")).toEqual({});
});

test("upgrade(s) and swap(s) count; upgraded and swapped do not (chosen: they are not on the list)", () => {
  expect(countBannedWords("an upgrade, two upgrades, a swap, the swaps")).toEqual({ upgrade: 1, upgrades: 1, swap: 1, swaps: 1 });
  expect(countBannedWords("upgraded and swapped")).toEqual({});
});

test("every listed word is matched by its own spelling", () => {
  for (const w of BANNED_WORDS) expect(countBannedWords(`x ${w} y`), w).toEqual({ [w]: 1 });
});

test("the verdict nouns count in their -s forms", () => {
  expect(countBannedWords("orphans, floods, screws, stalls, strands")).toEqual({ orphans: 1, floods: 1, screws: 1, stalls: 1, strands: 1 });
});

test("a phrase's space also matches hyphens and dashes, and is keyed by the list's spelling", () => {
  expect(countBannedWords("short-on ramp, short\u2011of lands, best\u2013cards, missed \u2014answer")).toEqual(
    { "short on": 1, "short of": 1, "best cards": 1, "missed answer": 1 });
});
