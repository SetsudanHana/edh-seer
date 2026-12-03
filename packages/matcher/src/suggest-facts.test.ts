import { describe, expect, test } from "vitest";
import { ROLE_CODES } from "./role-facts.js";
import { jobsOfCard, type KindKey } from "./commander-roles.js";
import { suggestAll, type SuggestCard, type SuggestInputs } from "./suggestions.js";
import { readSuggestFacts, suggestFactsFile } from "./suggest-facts.js";

const code = (role: string): number => ROLE_CODES.indexOf(role);
const c = (name: string, roles: string[], extra: Partial<SuggestCard> = {}): SuggestCard => ({ name, slug: name.toLowerCase(), identity: [], r: roles.map(code), read: true, legal: true, ...extra });

/** Fixture cards with every flag combination and two same-job keys. */
const cards: SuggestCard[] = [
  c("Cmdr", []), c("Deck Rock", ["ramp"]), c("Cand A", ["ramp"], { gameChanger: true }), c("Cand B", ["ramp"]),
  c("Unread", ["ramp"], { read: false }), c("Banned", ["ramp"], { legal: false }), c("Wipe", ["boardWipes"]),
];
const kinds = new Map<number, KindKey[]>([[6, ["bounce"]]]);
const keyTable: Record<string, string> = { "Deck Rock": "ramp:k1", "Cand A": "ramp:k1", "Cand B": "ramp:k2" };
const sameKey = (pos: number): string[] => (keyTable[cards[pos]!.name] ? [keyTable[cards[pos]!.name]!] : []);
const cells: Record<string, string[]> = { "Cand A": ["x"], "Cand B": ["x", "y"], Unread: ["x"], Banned: ["x"], "Deck Rock": ["x"] };
const rows = new Map(Object.entries(cells).map(([n, t]) => [cards.findIndex((x) => x.name === n), [{ f: t.slice(0, 1), r: t.slice(1) }]] as const));
const base = { rows, deck: [1], commanders: [0], identity: [], kinds, onPlan: (t: string) => t === "x", specificity: () => 1 };

describe("the facts file and the falsifier's inputs are one computation", () => {
  test("suggestAll over the file (through JSON) equals suggestAll over the cards and keys it was built from", () => {
    const file = suggestFactsFile(cards, (pos) => jobsOfCard(cards[pos]!, kinds.get(pos)), sameKey);
    const read = readSuggestFacts(JSON.parse(JSON.stringify(file)), cards)!;
    const direct: SuggestInputs = { ...base, index: cards, sameKey };
    const viaFile: SuggestInputs = { ...base, index: read.cards, sameKey: read.sameKey };
    expect(suggestAll(viaFile)).toEqual(suggestAll(direct));
    // The fixture is not vacuous: a Game Changer is flagged, an unread and an illegal card are not candidates, a shared key is seen.
    const ramp = suggestAll(direct).find((g) => g.job === "ramp")!;
    expect(ramp.candidates.map((x) => [cards[x[0]]!.name, x[3], x[4]])).toEqual([["Cand B", false, false], ["Cand A", true, true]]);
  });

  test("cards with no key have no entry, and a key string is stored once", () => {
    const file = suggestFactsFile(cards, (pos) => jobsOfCard(cards[pos]!, kinds.get(pos)), sameKey);
    expect(file.k.map((e) => e[0])).toEqual([1, 2, 3]);
    expect(file.keys).toEqual(["ramp:k1", "ramp:k2"]);
    expect(file.f).toEqual([3, 3, 7, 3, 2, 1, 3]);
  });

  test("a file for another index is refused, not misread", () => {
    const file = suggestFactsFile(cards, () => [], () => []);
    expect(readSuggestFacts(file, cards.slice(1))).toBeNull();
  });
});
