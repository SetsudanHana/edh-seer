import { afterEach, describe, expect, test } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { ManaPair, MANA_PAIR_RULE } from "./ManaPair.js";
import { manaPairOf, widestDifference } from "./mana-pair.js";
import { MANA_PAIR_FIXTURE } from "./mana-pair-fixture.js";

afterEach(cleanup);

/** F5 (spec D1 3.2): the rendered mana figures that show ONE arm only. A figure shows an arm when it holds a row of that arm with a number in it. */
function figuresShowingOneArm(root: ParentNode): { figures: number; oneArm: number } {
  const figures = [...root.querySelectorAll("[data-mana-figure]")];
  const shows = (f: Element, arm: string): boolean => [...f.querySelectorAll(`[data-arm="${arm}"]`)].some((r) => /\d/.test([...r.querySelectorAll("td")].map((c) => c.textContent).join("")));
  return { figures: figures.length, oneArm: figures.filter((f) => !(shows(f, "greedy") && shows(f, "holdUp2"))).length };
}

const pair = manaPairOf(MANA_PAIR_FIXTURE);

describe("F5: the mana figures show both arms", () => {
  test("the fixture's arms differ by more than the CI at some cell, and both arms render", () => {
    const w = widestDifference(pair);
    expect(w).not.toBeNull();
    expect(w!.gapPp).toBeGreaterThan(w!.halfWidthPp);
    const { container } = render(<ManaPair pair={pair} fixture />);
    const c = figuresShowingOneArm(container);
    expect(c.figures).toBe(2);
    expect(c.oneArm).toBe(0);
    // every turn has its two rows in each figure, greedy first
    for (const f of container.querySelectorAll("[data-mana-figure]")) {
      const arms = [...f.querySelectorAll("tbody tr")].map((r) => r.getAttribute("data-arm"));
      expect(arms).toHaveLength(2 * pair.greedy.turns.length);
      arms.forEach((a, i) => expect(a).toBe(i % 2 === 0 ? "greedy" : "holdUp2"));
    }
  });

  test("the rule is stated under the figures in plain words", () => {
    render(<ManaPair pair={pair} />);
    expect(screen.getByText(MANA_PAIR_RULE).textContent).toMatch(/Greedy spends everything it can pay for, so it is a ceiling\. Hold-up-2 keeps 2 mana back every turn, whether or not an answer is in hand\. The truth is between the two\./);
  });

  test("whole percents only, and a cell beyond the interval is marked", () => {
    const { container } = render(<ManaPair pair={pair} />);
    const pcts = [...container.querySelectorAll("[data-mana-figure='at-least'] td")].map((c) => c.textContent!.replace("*", "").replace(/ \(.*\)$/, ""));
    expect(pcts.every((t) => /^\d{1,3}%$/.test(t))).toBe(true);
    expect(container.querySelectorAll("[data-mana-figure='at-least'] td").length).toBeGreaterThan(0);
    expect(container.textContent).toMatch(/\*/);
  });

  test("NOT VACUOUS: a render that drops the hold-up-2 arm is caught, and so is one that keeps its rows but blanks its numbers", () => {
    const dropped = render(<ManaPair pair={pair} />);
    dropped.container.querySelectorAll('[data-arm="holdUp2"]').forEach((r) => r.remove());
    expect(figuresShowingOneArm(dropped.container)).toEqual({ figures: 2, oneArm: 2 });
    cleanup();
    const blanked = render(<ManaPair pair={pair} />);
    blanked.container.querySelectorAll('[data-arm="greedy"] td').forEach((c) => { c.textContent = ""; });
    expect(figuresShowingOneArm(blanked.container).oneArm).toBe(2);
    cleanup();
    const one = render(<ManaPair pair={pair} />);
    one.container.querySelector("[data-mana-figure='median']")!.querySelectorAll('[data-arm="holdUp2"]').forEach((r) => r.remove());
    expect(figuresShowingOneArm(one.container).oneArm).toBe(1);
  });
});
