import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import type { DeckCard } from "@edh-seer/matcher/types";
import { simulateCanonical } from "@edh-seer/matcher/sim-entry";
import { ARMS, forkRun, frozenRun, onRun, portDeck, productRun, provenanceLine, quantile, runEqual, sFix, summarisePort, timeTable, type EqualResult } from "./sim-engine-port-core.js";

const sha = (s: string): string => createHash("sha256").update(s).digest("hex");
const card = (name: string, typeLine: string, manaValue: number, manaCost?: string, oracleText = ""): DeckCard =>
  ({ card: { name, typeLine, oracleText, keywords: [], colors: [], manaValue, ...(manaCost ? { manaCost } : {}), ...(typeLine.startsWith("Basic Land") ? { producedMana: ["G"] } : {}) } as never, tags: null });
const forests = (n: number): DeckCard[] => Array.from({ length: n }, (_, i) => card(`Forest ${i}`, "Basic Land — Forest", 0));
const sorceries = (n: number, mv: number): DeckCard[] => Array.from({ length: n }, (_, i) => card(`Sorcery ${mv} ${i}`, "Sorcery", mv, `{${mv}}`));
const answer = (i: number): DeckCard => card(`Doom ${i}`, "Instant", 2, "{2}", "Destroy target creature.");

/** Three hand-built decks: a vanilla one, one with a commander priced beside the library, one with unread cards of several costs. */
const DECKS = [
  { id: "syn-vanilla", commanders: [], library: [...forests(37), ...sorceries(62, 3)] },
  { id: "syn-commander", commanders: [card("Cmd 4", "Legendary Creature — Elf", 4, "{2}{G}{G}")], library: [...forests(36), ...sorceries(10, 2), ...sorceries(10, 4), ...sorceries(10, 6), ...Array.from({ length: 33 }, (_, i) => answer(i))] },
  { id: "syn-x", commanders: [], library: [...forests(30), card("Xspell", "Sorcery", 1, "{X}{G}"), ...sorceries(68, 5)] },
];

describe("the G-port core: the fork and today's options-on simulate, in one process", () => {
  test.each(DECKS)("$id: both arms, every counter per game, the canonical result hashes the same", (deck) => {
    const r = runEqual(portDeck(deck), 40, 6, sha, () => 0);
    expect(r.arms.map((a) => a.arm)).toEqual(ARMS.map((a) => a.name));
    for (const a of r.arms) { expect(a.on).toMatch(/^[0-9a-f]{64}$/); expect(a.fork).toBe(a.on); }
    expect(r.equal).toBe(true);
  });
  test("the hash covers the per-game counters: a result with one of them dropped hashes differently", () => {
    const deck = portDeck(DECKS[1]!);
    const full = onRun(deck, ARMS[0], 30, 6);
    const light = onRun(deck, ARMS[0], 30, 6, { counters: "histogram" });
    expect(full).toContain("doNothingGames");
    expect(light).not.toContain("doNothingGames");
    expect(sha(full)).not.toBe(sha(light));
    expect(sha(forkRun(deck, ARMS[0], 30, 6))).toBe(sha(full));
  });
  test("the hash tells arms apart: a different hold-up is a different result", () => {
    const deck = portDeck(DECKS[0]!);
    expect(sha(forkRun(deck, ARMS[0], 40, 6))).not.toBe(sha(forkRun(deck, ARMS[1], 40, 6)));
  });
  test("productRun is the entry's own call: the same canonical text as simulateCanonical for the same deck, arm and seed", () => {
    for (const d of DECKS) {
      const deck = portDeck(d);
      const e = simulateCanonical(deck.commanders, deck.library, { trials: 30, turns: 6, holdUp: ARMS[1].holdUp, answers: deck.answers, protection: deck.protection });
      expect(productRun(deck, ARMS[1], 30, 6)).toBe(JSON.stringify(e.result));
    }
  });
  test("productRun is not the fork's old path: per-game streams and the pool differ from `run` streams and the ledger", () => {
    const deck = portDeck(DECKS[1]!);
    expect(productRun(deck, ARMS[0], 200, 10, { counters: "perGame" })).not.toBe(forkRun(deck, ARMS[0], 200, 10));
  });
  test("the frozen run is the options-off simulate on the same canonical deck and seed", () => {
    const deck = portDeck(DECKS[0]!);
    const f = JSON.parse(frozenRun(deck, ARMS[0], 30, 6)) as { plainCast?: unknown; trials: number };
    expect(f.plainCast).toBeUndefined();
    expect(f.trials).toBe(30);
  });
});

describe("the report", () => {
  test("the provenance line names the tree and the fork's hash", () => {
    expect(provenanceLine("ae3ead30-dirty", "ab".repeat(32))).toBe(`code: git ae3ead30-dirty; sim/engine/legacy.ts sha256 ${"ab".repeat(32)}`);
  });
  const eq = (id: string, equal: boolean, ms: [number, number]): EqualResult => ({ id, equal, arms: [{ arm: "greedy", on: "a", fork: equal ? "a" : "b", onMs: ms[0], forkMs: ms[1] }, { arm: "holdUp2", on: "c", fork: "c", onMs: ms[0], forkMs: ms[1] }] });
  test("exit status and the differing decks are named", () => {
    const ok = summarisePort([eq("a", true, [1, 1]), eq("b", true, [1, 1])], ["x"]);
    expect(ok.ok).toBe(true);
    expect(ok.lines.join("\n")).toContain("decks equal: 2; decks differing: 0; skipped: x");
    const bad = summarisePort([eq("a", true, [1, 1]), eq("b", false, [1, 1])], []);
    expect(bad.ok).toBe(false);
    expect(bad.lines.join("\n")).toMatch(/DIFFER +b \[greedy\]/);
  });
  test("nearest-rank quantiles", () => {
    expect(quantile([5, 1, 3, 2, 4], 0.5)).toBe(3);
    expect(quantile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.9)).toBe(9);
    expect(quantile([7], 0.9)).toBe(7);
  });
  test("the time table: ms per game over deck-arms, per set and path, and the set's total", () => {
    const rows = [
      { id: "calibration/a", arm: "greedy", fork: 20, on: 10, frozen: 4, product: 12 }, { id: "calibration/a", arm: "holdUp2", fork: 40, on: 20, frozen: 8, product: 24 },
      { id: "precon/b", arm: "greedy", fork: 2, on: 2, frozen: 2, product: 2 },
    ];
    const t = timeTable(rows, 2000);
    const own = t.find((r) => r.set === "OWN-71" && r.path === "fork")!;
    expect(own).toMatchObject({ n: 2, medianMs: 0.01, maxMs: 0.02, totalMs: 60 });
    expect(t.find((r) => r.set === "PRE-206" && r.path === "frozen")).toMatchObject({ n: 1, totalMs: 2 });
    expect(t.find((r) => r.set === "OWN-71" && r.path === "product")).toMatchObject({ n: 2, totalMs: 36 });
  });
});

describe("S-FIX", () => {
  test("under the old stream scheme the fork is byte for byte the options-on simulate on S-FIX, so every tie-break site E1b moved is identical in `run` mode (300 games, T15, both arms)", () => {
    const cards = JSON.parse(readFileSync(new URL("../../matcher/src/fixtures/goldfish-cards.json", import.meta.url), "utf8")) as DeckCard[];
    const r = runEqual(portDeck(sFix(cards)), 300, 15, sha, () => 0);
    expect(r.arms.map((a) => a.fork === a.on)).toEqual([true, true]);
    expect(r.equal).toBe(true);
  }, 60_000);
  test("is 99 cards: 37 nonland fixture cards, 37 basics (8, 8, 7, 7, 7) and 25 vanilla sorceries (5 each at {2} to {6})", () => {
    const cards = JSON.parse(readFileSync(new URL("../../matcher/src/fixtures/goldfish-cards.json", import.meta.url), "utf8")) as DeckCard[];
    const d = sFix(cards);
    expect(d.library).toHaveLength(99);
    const count = (n: string): number => d.library.filter((c) => c.card.name === n).length;
    expect(["Forest", "Island", "Swamp", "Mountain", "Plains"].map(count)).toEqual([8, 8, 7, 7, 7]);
    expect(d.library.filter((c) => /^Vanilla \d /.test(c.card.name))).toHaveLength(25);
    expect(d.library.slice(0, 37).some((c) => /\bland\b/i.test(c.card.typeLine ?? ""))).toBe(false);
  });
});
