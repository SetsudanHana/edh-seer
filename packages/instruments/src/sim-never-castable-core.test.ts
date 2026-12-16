import { describe, expect, test } from "vitest";
import { closedNever, neverPoint, synLWithForced } from "./sim-never-castable-core.js";

describe("closedNever", () => {
  test("is a probability that rises with the cost, small at {3} (1.9% at T10) and not near zero at {8}", () => {
    const p = [1, 3, 8, 10].map(closedNever);
    expect(p.every((x, i) => x >= 0 && x <= 1 && (i === 0 || x >= p[i - 1]!))).toBe(true);
    expect(closedNever(3)).toBeLessThan(0.02);
    expect(closedNever(8)).toBeGreaterThan(0.3);
  });
  test("refuses a cost the one-drop-a-turn argument does not cover", () => {
    expect(() => closedNever(11)).toThrow(/outside/);
    expect(() => closedNever(0)).toThrow(/outside/);
  });
  test("the deck is 99 cards, 37 lands and the forced card once", () => {
    const d = synLWithForced(8);
    expect(d).toHaveLength(99);
    expect(d.filter((c) => c.card.typeLine.startsWith("Basic Land"))).toHaveLength(37);
    expect(d.filter((c) => c.card.name === "Forced 8")).toHaveLength(1);
  });
});

describe("neverPoint", () => {
  test("the forced card is seen in every game, and some but not all games never pay for a {8}", () => {
    const p = neverPoint(8, 300);
    expect(p.seen).toBe(300);
    expect(p.never).toBeGreaterThan(0);
    expect(p.never).toBeLessThan(300);
    expect(p.line).toContain("Forced {8}");
  }, 60_000);
});
