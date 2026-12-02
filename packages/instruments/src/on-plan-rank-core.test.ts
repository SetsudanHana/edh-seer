import { describe, expect, test } from "vitest";
import { loadImpactWeights } from "@edh-seer/engine";
import {
  cardRows, checkFa, classifyDeck, deckRow, movers, quantile, ranks, spearman, summarise, checkMatrixCells, type CardRow,
} from "./on-plan-rank-core.js";

const reason = (tag: string, producer: string, consumer: string) => ({ tag, text: "", producer, consumer }) as never;
const report = (edges: { a: string; b: string; reasons: unknown[] }[], cards: { name: string; cardName?: string; score: number; isCommander?: boolean }[]) =>
  ({ cards: cards.map((c) => ({ isCommander: false, authority: 0, feederLift: 0, partnerCount: 0, topPartners: [], ...c })), edges: edges.map((e) => ({ score: 0, ...e })) }) as never;
const plan = new Map([["dies:creature", 1]]);

describe("ranks and spearman", () => {
  test("average ranks over ties", () => { expect(ranks([10, 20, 20, 30])).toEqual([1, 2.5, 2.5, 4]); });
  test("Pearson on the ranks: monotone is 1, reversed -1", () => {
    expect(spearman([1, 2, 3, 4], [10, 20, 25, 90])).toBeCloseTo(1, 12);
    expect(spearman([1, 2, 3, 4], [9, 7, 5, 1])).toBeCloseTo(-1, 12);
  });
  test("undefined for n < 3 and for a constant side", () => {
    expect(spearman([1, 2], [1, 2])).toBeNull();
    expect(spearman([1, 1, 1], [1, 2, 3])).toBeNull();
  });
  test("quantile is linear", () => { expect(quantile([1, 2, 3, 4], 0.5)).toBe(2.5); expect(quantile([0, 10], 0.1)).toBe(1); });
});

describe("E and P per card", () => {
  const rep = report(
    [
      { a: "X", b: "Y", reasons: [reason("dies:creature", "X", "Y"), reason("dies:creature", "Y", "X"), reason("enters:creature", "X", "Y")] },
      { a: "X", b: "Z", reasons: [reason("dies:creature", "X", "Z")] },
    ],
    [{ name: "X", score: 3 }, { name: "Y", score: 2 }, { name: "Z", score: 1 }, { name: "K", score: 9, isCommander: true }],
  );
  test("distinct (partner, tag) pairs over its edges; the same tag both ways counts once; P is the on-plan ones", () => {
    const { rows } = cardRows("d", rep, plan, loadImpactWeights());
    const by = Object.fromEntries(rows.map((r) => [r.card, r]));
    expect(by.X).toMatchObject({ E: 3, P: 2 });
    expect(by.Y).toMatchObject({ E: 2, P: 1 });
    expect(by.Z).toMatchObject({ E: 1, P: 1 });
    expect(by.K).toBeUndefined();
  });
  test("a card with no edge is not in the population", () => {
    expect(cardRows("d", report([], [{ name: "A", score: 1 }]), plan, loadImpactWeights()).rows).toEqual([]);
  });
  test("the pair summaries never exceed their edges", () => {
    expect(cardRows("d", rep, plan, loadImpactWeights()).pairViolations).toEqual([]);
  });
});

describe("a token is not the card", () => {
  const tok = (tag: string, producer: string, consumer: string, side: "producerIsToken" | "consumerIsToken") => ({ tag, text: "", producer, consumer, [side]: true }) as never;
  test("a token named like a real card adds nothing to the card's E or P; token partners do not count either", () => {
    const rep = report(
      [
        { a: "Champion", b: "Y", reasons: [reason("dies:creature", "Champion", "Y")] },
        // the TOKEN named Champion, beside the real one: its edges are not the card's
        { a: "Champion", b: "Z", reasons: [tok("dies:creature", "Champion", "Z", "producerIsToken"), tok("enters:creature", "Champion", "Z", "producerIsToken")] },
        { a: "Y", b: "Champion", reasons: [tok("enters:creature", "Y", "Champion", "consumerIsToken")] },
        // a real card's edge to a token node
        { a: "Y", b: "Tok", reasons: [tok("dies:creature", "Y", "Tok", "consumerIsToken")] },
      ],
      [{ name: "Champion", score: 3 }, { name: "Y", score: 2 }, { name: "Z", score: 1 }],
    );
    const by = Object.fromEntries(cardRows("d", rep, plan, loadImpactWeights()).rows.map((r) => [r.card, r]));
    expect(by.Champion).toMatchObject({ E: 1, P: 1 });
    expect(by.Y).toMatchObject({ E: 1, P: 1 });
    expect(by.Z).toBeUndefined();
  });
});

describe("a double-faced card's strength", () => {
  test("reasons name the physical card; the row is the face, and still gets a strength", () => {
    const rep = report(
      [{ a: "Front", b: "Y", reasons: [{ tag: "dies:creature", text: "", producer: "Front // Back", consumer: "Y" }] }],
      [{ name: "Front", cardName: "Front // Back", score: 2 }, { name: "Y", score: 1 }],
    );
    const by = Object.fromEntries(cardRows("d", rep, plan, loadImpactWeights()).rows.map((r) => [r.card, r]));
    expect(by.Front!.strength).toBeGreaterThan(0);
  });
});

const row = (deck: string, card: string, E: number, P: number, score: number): CardRow => ({ deck, card, E, P, score, strength: score });

describe("F-a", () => {
  test("a card counted on-plan twice (P > E) fails", () => {
    const f = checkFa([row("d", "a", 1, 2, 5), row("d", "b", 2, 1, 4)], []);
    expect(f).toHaveLength(1);
    expect(f[0]).toMatch(/d: a: P 2 > E 1/);
  });
  test("a pair with onPlan > edges fails", () => { expect(checkFa([], ["d: A / B: onPlan 2 > edges 1"])).toHaveLength(1); });
  test("clean rows pass", () => { expect(checkFa([row("d", "a", 2, 2, 5)], [])).toEqual([]); });
  test("a matrix cell under its commander's plan: counted, and never over", () => {
    const groups = [{ f: ["dies:creature", "enters:creature"], r: ["dies:creature", "scales:creature~gy"], n: 4 }, { f: [], r: ["x"], n: 1 }];
    expect(checkMatrixCells("C", ["dies:creature"], groups)).toEqual({ cells: 5, violations: [] });
  });
});

describe("F-b and the classes", () => {
  // P runs against score: ascending score, descending P
  const reversed = [1, 2, 3, 4, 5, 6].map((i) => row("d", `c${i}`, 10, 7 - i, i));
  test("a reverse-order deck with share >= 10% is LISTED (never fails: owner 2026-12-02)", () => {
    const d = deckRow("d", reversed);
    expect(d.rhoP).toBeCloseTo(-1, 12);
    expect(d.share).toBeGreaterThanOrEqual(0.1);
    expect(classifyDeck(d)).toBe("below 0.3, share >= 10%");
    // the exit code follows F-a alone: a listed deck has no F-a violation
    expect(checkFa(reversed, [])).toEqual([]);
  });
  test("the same deck with share < 10% is a narrow plan", () => {
    // 3 of 600 (card, tag) pairs on plan, and they sit on the LOWEST scores
    const d = deckRow("d", [1, 2, 3, 4, 5, 6].map((i) => row("d", `c${i}`, 100, i <= 3 ? 1 : 0, i)));
    expect(d.rhoP!).toBeLessThan(0.3);
    expect(d.share).toBeLessThan(0.1);
    expect(classifyDeck(d)).toBe("narrow plan");
  });
  test("P constant, or n < 3, is undefined and does not fail", () => {
    expect(classifyDeck(deckRow("d", [1, 2, 3].map((i) => row("d", `c${i}`, 5, 0, i))))).toBe("undefined");
    expect(classifyDeck(deckRow("d", [row("d", "a", 1, 1, 1)]))).toBe("undefined");
  });
  test("a deck at rho 0.3 exactly passes", () => {
    expect(classifyDeck({ deck: "d", n: 9, rhoP: 0.3, rhoE: 0, share: 0.5, zeroP: 0, sumE: 1, sumP: 1, rhoStrength: null })).toBe("pass");
  });
});

describe("movers and the summary", () => {
  test("the largest |rank(P) - rank(score)| across decks, ties by deck then card", () => {
    const deck = (d: string) => [row(d, "z", 5, 5, 1), row(d, "y", 5, 1, 2), row(d, "x", 5, 3, 3)];
    const m = movers([...deck("b"), ...deck("a")], 4);
    // per deck: ranks(P) = z3 y1 x2, ranks(score) = z1 y2 x3 -> gaps z2 y1 x1
    expect(m.map((x) => `${x.deck}/${x.card}:${x.gap}`)).toEqual(["a/z:2", "b/z:2", "a/x:1", "a/y:1"]);
  });
  test("median, 10th percentile and min over the decks with a defined rho", () => {
    const ds = [0.9, 0.5, 0.1, null].map((rho, i) => ({ deck: `d${i}`, n: 5, rhoP: rho, rhoE: 0.5, share: 0.2, zeroP: 0, sumE: 10, sumP: 2, rhoStrength: null }));
    const s = summarise(ds);
    expect(s.median).toBe(0.5);
    expect(s.min).toBe(0.1);
    expect(s.p10).toBeCloseTo(0.18, 12);
    expect(s.undefined).toBe(1);
  });
});
