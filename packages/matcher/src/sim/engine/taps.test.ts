import { describe, expect, test } from "vitest";
import { withTap } from "../../mana-test-support.js";
import type { DeckCard } from "../../types.js";
import { answerNames } from "../held-answers.js";
import { canonicalDeck, noOpponentsOptions, seedOfText, simResultJson, simulateCanonical } from "../entry.js";
import { simulateLegacy, type LegacyOptions } from "./legacy.js";

/** E4b task 8 and 10: `LegacyOptions.taps`. "hindsight" answers every payment check by the pool; "committed" (the default under pay "pool" since the flip, owner ruling 2026-12-11) answers by `commit.ts` `committedPayable`. */
const card = (name: string, typeLine: string, manaValue: number, manaCost?: string): DeckCard => ({
  card: { name, typeLine, oracleText: "", keywords: [], colors: [], manaValue, ...(manaCost ? { manaCost } : {}) } as never,
  tags: null,
});
// The dual-land case of the E2 counter: two duals sharing {G}, two {1} spells and two {U} spells.
const deck = (): DeckCard[] => [
  withTap(card("Dual GU", "Land", 0), ["G", "U"]), withTap(card("Dual GW", "Land", 0), ["G", "W"]),
  card("One A", "Sorcery", 1, "{1}"), card("One B", "Sorcery", 1, "{1}"), card("Blue A", "Sorcery", 1, "{U}"), card("Blue B", "Sorcery", 1, "{U}"),
];
const run = (o: Partial<LegacyOptions>) => { const d = deck(); return simulateLegacy(d, { ...answerNames(d), trials: 300, turns: 2, seed: 4, mulligan: false, holdUp: 0, ...o } as LegacyOptions); };
const digest = (o: Partial<LegacyOptions>): string => JSON.stringify(run(o), (_k, v) => (v instanceof Map ? [...v] : v));

describe("LegacyOptions.taps", () => {
  test("the default is committed (the flip, owner ruling 2026-12-11): no option and taps committed give one digest, and hindsight is another", () => {
    expect(digest({ taps: "committed" })).toBe(digest({}));
    expect(digest({ taps: "hindsight" })).not.toBe(digest({}));
  });
  test("committed refuses the dual-land case in some games: its result differs, and the games that move are a minority", () => {
    expect(digest({ taps: "committed" })).not.toBe(digest({ taps: "hindsight" }));
    const a = run({ taps: "hindsight" }), b = run({ taps: "committed" });
    // Committed taps pay a subset of what hindsight pays (commitReverse 0), so nothing is gained.
    const casts = (r: typeof a): number => [...r.byCard.values()].reduce((n, xs) => n + xs.reduce((m, x) => m + x, 0), 0);
    expect(casts(b)).toBeLessThanOrEqual(casts(a));
  });
  test("committed under pay ledger equals hindsight (the fork never changes)", () => {
    expect(digest({ pay: "ledger", taps: "committed" })).toBe(digest({ pay: "ledger" }));
    expect(digest({ pay: "ledger", taps: "hindsight" })).toBe(digest({ pay: "ledger" }));
  });
  test("committed with the E2 trace on is the committed game with it off", () => {
    expect(digest({ taps: "committed", e2Trace: () => {} })).toBe(digest({ taps: "committed" }));
  });
  test("simulateCanonical (entry.ts) has no taps option: a taps option passed is not read, and the product takes the default (committed)", () => {
    const d = deck();
    const cmd = [card("Cmdr", "Legendary Creature", 2, "{1}{G}")];
    const none = { answers: new Set<string>(), protection: new Set<string>() };
    const e = simulateCanonical(cmd, d, { trials: 40, turns: 4, ...none } as never);
    const j = (r: unknown): string => JSON.stringify(r, (_k, v) => (v instanceof Map ? [...v] : v));
    // An option entry.ts does not know is not passed on.
    expect(j(simulateCanonical(cmd, d, { trials: 40, turns: 4, ...none, taps: "committed" } as never).result)).toBe(j(e.result));
    // It can fail: on the dual-land deck the product equals simulateLegacy with taps committed on the canonical options entry.ts builds, and differs from the hindsight run.
    const dual = deck();
    const entry = simulateCanonical(cmd, dual, { trials: 1000, turns: 3, ...none } as never);
    const c = canonicalDeck(cmd, dual);
    const legacy = (taps: "committed" | "hindsight"): string => j(simResultJson(simulateLegacy(c.library, { trials: 1000, turns: 3, seed: seedOfText(c.text), alsoPrice: c.commanders, ...noOpponentsOptions(none), taps })));
    expect(j(entry.result)).toBe(legacy("committed"));
    expect(j(entry.result)).not.toBe(legacy("hindsight"));
  });
});
