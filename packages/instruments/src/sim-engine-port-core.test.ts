import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import type { DeckCard } from "@edh-seer/matcher/types";
import { simulateCanonical } from "@edh-seer/matcher/sim-entry";
import { ARMS, compareBank, digestRun, forkRun, frozenRun, makeBank, portDeck, productRun, provenanceLine, quantile, sFix, timeTable, type DigestRow } from "./sim-engine-port-core.js";
import { PORT_TURNS as HORIZON } from "./sim-engine-port-core.js";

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

describe("the G-port core: the digest of the product's full result", () => {
  test.each(DECKS)("$id: both arms: the product digest is the hash of the entry's own canonical text, the fork digest that of the old arm, each stable", (deck) => {
    const d = portDeck(deck);
    for (const arm of ARMS) {
      const e = simulateCanonical(d.commanders, d.library, { trials: 40, turns: 6, holdUp: arm.holdUp, answers: d.answers, protection: d.protection, cardsAvailable: "perGame", doNothing: "perGame", heldManaUp: "perGame", landsInHand: "perGame", neverCastable: "perGame" });
      const h = digestRun(d, arm, 40, 6, sha);
      expect(h.product).toMatch(/^[0-9a-f]{64}$/);
      expect(h.fork).toMatch(/^[0-9a-f]{64}$/);
      expect(h.product).toBe(sha(JSON.stringify(e.result)));
      expect(h.fork).toBe(sha(forkRun(d, arm, 40, 6, { counters: "perGame" })));
      expect(h.fork).not.toBe(h.product);
      expect(digestRun(d, arm, 40, 6, sha)).toEqual(h);
    }
  });
  test("the hash covers the per-game counters: a result with them at histograms hashes differently", () => {
    const deck = portDeck(DECKS[1]!);
    const full = productRun(deck, ARMS[0], 30, 6, { counters: "perGame" });
    const light = productRun(deck, ARMS[0], 30, 6, { counters: "histogram" });
    expect(full).toContain("doNothingGames");
    expect(light).not.toContain("doNothingGames");
    expect(sha(full)).not.toBe(sha(light));
  });
  test("the hash tells arms apart: a different hold-up is a different result", () => {
    const deck = portDeck(DECKS[0]!);
    expect(digestRun(deck, ARMS[0], 40, 6, sha).product).not.toBe(digestRun(deck, ARMS[1], 40, 6, sha).product);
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
  const row = (id: string, arm: DigestRow["arm"], sha256: string, forkSha256 = `f${sha256}`): DigestRow => ({ id, arm, sha256, forkSha256, ms: 1 });
  const rows = [row("a", "greedy", "x1"), row("a", "holdUp2", "x2"), row("b", "greedy", "y1"), row("b", "holdUp2", "y2")];
  const meta = { commit: "abc", describe: "abc", legacySha256: "00", trials: 2000, turns: 10 };
  test("a bank keys both digests by deck id and arm and records the commit", () => {
    const bank = makeBank(rows, meta);
    expect(bank.digests).toEqual({ a: { greedy: { product: "x1", fork: "fx1" }, holdUp2: { product: "x2", fork: "fx2" } }, b: { greedy: { product: "y1", fork: "fy1" }, holdUp2: { product: "y2", fork: "fy2" } } });
    expect(bank.commit).toBe("abc");
    expect(JSON.parse(JSON.stringify(bank))).toEqual(bank);
  });
  test("against: the same digests pass; a changed product or fork digest fails and names its deck-arm and which; a deck-arm absent from the bank fails", () => {
    const bank = makeBank(rows, meta);
    const ok = compareBank(rows, bank, 2000, 10);
    expect(ok.ok).toBe(true);
    expect(ok.lines.join("\n")).toContain("deck-arms same (product and fork): 4; differing: 0");
    const bad = compareBank([rows[0]!, row("a", "holdUp2", "zz"), row("b", "greedy", "y1", "FORK"), rows[3]!, row("c", "greedy", "q")], bank, 2000, 10);
    expect(bad.ok).toBe(false);
    const t = bad.lines.join("\n");
    expect(t).toMatch(/DIFFER +a \[holdUp2\] product: bank x2 run zz/);
    expect(t).toMatch(/DIFFER +b \[greedy\] fork .*: bank fy1 run FORK/);
    expect(t).not.toMatch(/b \[greedy\] product/);
    expect(t).toMatch(/DIFFER +c \[greedy\] not in the bank/);
  });
  test("against: a full run that leaves a banked deck-arm unrun fails; a subset run passes and counts them; other settings cannot be compared", () => {
    const bank = makeBank(rows, meta);
    const part = [rows[2]!, rows[3]!];
    const full = compareBank(part, bank, 2000, 10);
    expect(full.ok).toBe(false);
    expect(full.lines.join("\n")).toContain("2 deck-arm(s) of the bank were not run");
    const sub = compareBank(part, bank, 2000, 10, true);
    expect(sub.ok).toBe(true);
    expect(sub.lines.join("\n")).toContain("in the bank but not run: 2");
    expect(compareBank(rows, bank, 300, 10).ok).toBe(false);
  });
  test("nearest-rank quantiles", () => {
    expect(quantile([5, 1, 3, 2, 4], 0.5)).toBe(3);
    expect(quantile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.9)).toBe(9);
    expect(quantile([7], 0.9)).toBe(7);
  });
  test("the time table: ms per game over deck-arms, per set and path, and the set's total", () => {
    const rows = [
      { id: "calibration/a", arm: "greedy", fork: 20, frozen: 4, product: 12 }, { id: "calibration/a", arm: "holdUp2", fork: 40, frozen: 8, product: 24 },
      { id: "precon/b", arm: "greedy", fork: 2, frozen: 2, product: 2 },
    ];
    const t = timeTable(rows, 2000);
    const own = t.find((r) => r.set === "OWN-71" && r.path === "fork")!;
    expect(own).toMatchObject({ n: 2, medianMs: 0.01, maxMs: 0.02, totalMs: 60 });
    expect(t.find((r) => r.set === "PRE-206" && r.path === "frozen")).toMatchObject({ n: 1, totalMs: 2 });
    expect(t.find((r) => r.set === "OWN-71" && r.path === "product")).toMatchObject({ n: 2, totalMs: 36 });
  });
});

describe("S-FIX", () => {
  test("the digest of S-FIX is stable and tells the arms apart (300 games, T10)", () => {
    const cards = JSON.parse(readFileSync(new URL("../../matcher/src/fixtures/goldfish-cards.json", import.meta.url), "utf8")) as DeckCard[];
    const deck = portDeck(sFix(cards));
    const g = digestRun(deck, ARMS[0], 300, 10, sha);
    expect(digestRun(deck, ARMS[0], 300, 10, sha)).toEqual(g);
    expect(digestRun(deck, ARMS[1], 300, 10, sha).product).not.toBe(g.product);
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

/** #2034, owner ruling 2026-12-15 "Everything to T10": this check runs the product horizon. */
test("sim-engine-port runs T1-T10", () => { expect(HORIZON).toBe(10); });
