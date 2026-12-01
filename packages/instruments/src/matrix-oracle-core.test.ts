import { describe, expect, test } from "vitest";
import { NAMED, buildSample, evenlySpaced, formatTotals, proposedCounts, sampleLines, staleMessage, stratumTotals } from "./matrix-oracle-core.js";
import frozen from "./matrix-oracle.sample.json" with { type: "json" };

describe("evenlySpaced", () => {
  test("takes floor(j * n / 20) of the code-unit-sorted names", () => {
    const names = Array.from({ length: 45 }, (_, i) => `n${String(44 - i).padStart(2, "0")}`);
    expect(evenlySpaced(names)).toEqual(Array.from({ length: 20 }, (_, j) => `n${String(Math.floor((j * 45) / 20)).padStart(2, "0")}`));
  });
  test("takes every name where there are 20 or fewer (four-colour has 18)", () => {
    expect(evenlySpaced(["b", "a", "B"])).toEqual(["B", "a", "b"]);
    expect(evenlySpaced(Array.from({ length: 20 }, (_, i) => String(i)))).toHaveLength(20);
  });
});

describe("buildSample", () => {
  const pool = Array.from({ length: 100 }, (_, i) => ({ name: `c${String(i).padStart(3, "0")}`, colours: i % 6 }));
  test("strata in colour order, then the named additions not already in, each once", () => {
    const s = buildSample(pool, { x: "c001", y: "c002" });
    expect(Object.keys(s.strata)).toEqual(["0", "1", "2", "3", "4", "5"]);
    expect(new Set(s.commanders).size).toBe(s.commanders.length);
    expect(s.commanders).toContain("c001");
    expect(s.commanders).toContain("c002");
    expect(s.commanders.slice(0, Object.values(s.strata).flat().length)).toEqual(Object.values(s.strata).flat());
  });
  test("a named addition that is not a commander is refused", () => {
    expect(() => buildSample(pool, { x: "nobody" })).toThrow(/no commander called nobody/);
  });
});

describe("totals", () => {
  const rows = [
    { c: "a", colours: 1, legal: 10, nonEmpty: 2, ms: 1000 }, { c: "b", colours: 0, legal: 5, nonEmpty: 1, ms: 500 },
    { c: "c", colours: 1, legal: 10, nonEmpty: 3, ms: 2000 },
  ];
  test("per colour count and in total", () => {
    const { byColours, total } = stratumTotals(rows);
    expect([...byColours.keys()]).toEqual([0, 1]);
    expect(byColours.get(1)).toEqual({ commanders: 2, legal: 20, nonEmpty: 5, ms: 3000 });
    expect(total).toEqual({ commanders: 3, legal: 25, nonEmpty: 6, ms: 3500 });
    expect(formatTotals(rows)).toContain("total");
  });
});

describe("proposedCounts", () => {
  test("a cell is proposed by the commander's sets, the card's, both or neither", () => {
    const sets = new Map<number, Set<number>>([[0, new Set([1])], [2, new Set([0])], [3, new Set([0])], [4, new Set()]]);
    const propose = (i: number) => sets.get(i) ?? new Set<number>();
    const r = proposedCounts([{ commander: 0, card: 1 }, { commander: 0, card: 2 }, { commander: 0, card: 3 }, { commander: 0, card: 4 }, { commander: 0, card: 5 }], propose);
    expect(r).toEqual({ nonEmpty: 5, fromCommander: 1, fromCard: 2, either: 3, both: 0, neither: 2 });
  });
});

describe("the frozen sample file", () => {
  test("holds every named addition, once, and no commander twice", () => {
    expect(new Set(frozen.commanders).size).toBe(frozen.commanders.length);
    for (const n of Object.values(NAMED)) expect(frozen.commanders).toContain(n);
  });
  test("every stratum has 20 names, or all of them when it has fewer (four-colour: 18)", () => {
    const sizes = Object.values(frozen.strata).map((s) => s.length);
    expect(sizes).toEqual([20, 20, 20, 20, 18, 20]);
  });
});

describe("staleMessage", () => {
  test("silent on a current corpus, a refusal naming the counts on a stale one", () => {
    expect(staleMessage(0, 100, 611)).toBeUndefined();
    expect(staleMessage(3, 100, 611)).toMatch(/3 of 100 .* below 611/);
  });
});

describe("sampleLines", () => {
  test("a named addition counts on the named line, not in its colour's stratum", () => {
    const rows = [
      { c: "a", colours: 1, legal: 10, nonEmpty: 2, ms: 1000 }, { c: "n", colours: 1, legal: 7, nonEmpty: 5, ms: 500 },
    ];
    const lines = sampleLines(rows, { "0": [], "1": ["a"] }).split("\n");
    const words = (l: string) => l.split(" ").filter((w) => w !== "");
    expect(words(lines[1]!).slice(0, 6)).toEqual(["1", "colours", "1", "commanders", "10", "legal"]);
    expect(words(lines[2]!).slice(0, 5)).toEqual(["named", "1", "commanders", "7", "legal"]);
    expect(words(lines[3]!).slice(0, 5)).toEqual(["total", "2", "commanders", "17", "legal"]);
    expect(words(lines[2]!)[6]).toBe("5");
  });
});
