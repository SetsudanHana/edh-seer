import { afterEach, describe, expect, test } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ManaPair, MANA_PAIR_RULE, SCROLL_HINT, shareText } from "./ManaPair.js";
import { manaPairOf, widestDifference, SIM_PLAY_NOTE } from "./mana-pair.js";
import { MANA_PAIR_FIXTURE } from "./mana-pair-fixture.js";
import { MANA_PAIR_FIXTURE_READ as READ } from "./mana-pair-fixture-read.js";

afterEach(cleanup);

/** F5 (spec D1 3.2): the rendered mana figures that show ONE arm only. A figure shows an arm when it holds a row of that arm with a number in it. */
function figuresShowingOneArm(root: ParentNode): { figures: number; oneArm: number } {
  const figures = [...root.querySelectorAll("[data-mana-figure]")];
  const shows = (f: Element, arm: string): boolean => [...f.querySelectorAll(`[data-arm="${arm}"]`)].some((r) => /\d/.test([...r.querySelectorAll("td")].map((c) => c.textContent).join("")));
  return { figures: figures.length, oneArm: figures.filter((f) => !(shows(f, "greedy") && shows(f, "holdUp"))).length };
}

/** D1 section 5 "Unread share": a sim figure that does not carry the deck's unread and model-read share and the card names fails. */
function readShareShown(root: ParentNode): boolean {
  const text = root.textContent ?? "";
  const buttons = [...root.querySelectorAll("button")].map((b) => b.textContent);
  return /Read:/.test(text) && ["grammar-read", "model-read", "unread"].every((s) => buttons.some((b) => b?.includes(s)));
}

const pair = manaPairOf(MANA_PAIR_FIXTURE);

/** E5c (#1993): beside the unread share, the figures carry the count of abilities they could not run and the count that wait for opponents. */
function unhandledShown(root: ParentNode): string | null { return root.querySelector("[data-unhandled-share]")?.textContent ?? null; }

describe("F5: the mana figures show both arms", () => {
  test("the fixture's arms differ by more than the CI at some cell, and both arms render", () => {
    const w = widestDifference(pair);
    expect(w).not.toBeNull();
    const { container } = render(<ManaPair pair={pair} read={READ} fixture />);
    const c = figuresShowingOneArm(container);
    expect(c.figures).toBe(2);
    expect(c.oneArm).toBe(0);
    // every turn has its two rows in each figure, greedy first
    for (const f of container.querySelectorAll("[data-mana-figure]")) {
      const arms = [...f.querySelectorAll("tbody tr")].map((r) => r.getAttribute("data-arm"));
      expect(arms).toHaveLength(2 * pair.greedy.turns.length);
      arms.forEach((a, i) => expect(a).toBe(i % 2 === 0 ? "greedy" : "holdUp"));
    }
  });

  test("the rule is stated under the figures in plain words", () => {
    render(<ManaPair pair={pair} read={READ} />);
    expect(screen.getByText(SIM_PLAY_NOTE)).toBeTruthy();
    expect(screen.getByText(MANA_PAIR_RULE).textContent).toMatch(/Greedy spends everything it can pay for on your own turn, so it usually makes more mana\. Hold-up keeps back the mana for the cheapest answer or protection instant in your hand, if it can pay for one\. While it holds one, payable or not, it also saves mana for ramp abilities it can use at instant speed, such as an artifact you sacrifice to find a land\. Once it has held one, it spends its untapped mana at the end of the turn just before yours: on those abilities, on other abilities, and on instants and cards with flash that it is not holding\. A real game usually falls between the two\./);
  });

  test("whole percents only, and a cell beyond the interval is marked", () => {
    const { container } = render(<ManaPair pair={pair} read={READ} />);
    const pcts = [...container.querySelectorAll("[data-mana-figure='at-least'] td")].map((c) => c.textContent!.replace(/\*/g, "").replace(/ \(.*\)$/, ""));
    expect(pcts.every((t) => /^(\d{1,3}%|<1%|>99%)$/.test(t))).toBe(true);
    expect(container.querySelectorAll("[data-mana-figure='at-least'] td").length).toBeGreaterThan(0);
    expect(container.textContent).toMatch(/\*/);
  });

  test("NOT VACUOUS: a render that drops the hold-up arm is caught, and so is one that keeps its rows but blanks its numbers", () => {
    const dropped = render(<ManaPair pair={pair} read={READ} />);
    dropped.container.querySelectorAll('[data-arm="holdUp"]').forEach((r) => r.remove());
    expect(figuresShowingOneArm(dropped.container)).toEqual({ figures: 2, oneArm: 2 });
    cleanup();
    const blanked = render(<ManaPair pair={pair} read={READ} />);
    blanked.container.querySelectorAll('[data-arm="greedy"] td').forEach((c) => { c.textContent = ""; });
    expect(figuresShowingOneArm(blanked.container).oneArm).toBe(2);
    cleanup();
    const one = render(<ManaPair pair={pair} read={READ} />);
    one.container.querySelector("[data-mana-figure='median']")!.querySelectorAll('[data-arm="holdUp"]').forEach((r) => r.remove());
    expect(figuresShowingOneArm(one.container).oneArm).toBe(1);
  });

  test("a game count that rounds to zero reads <1%, and 0% means none", () => {
    expect(shareText({ count: 1, pct: 0, p: 0.0025 }, 400)).toBe("<1%");
    expect(shareText({ count: 0, pct: 0, p: 0 }, 400)).toBe("0%");
    expect(shareText({ count: 12, pct: 3, p: 0.03 }, 400)).toBe("3%");
    expect(shareText({ count: 399, pct: 100, p: 0.9975 }, 400)).toBe(">99%");
    expect(shareText({ count: 400, pct: 100, p: 1 }, 400)).toBe("100%");
    const { container } = render(<ManaPair pair={pair} read={READ} />);
    const cells = [...container.querySelectorAll("[data-mana-figure='at-least'] td")].map((c) => c.textContent!.replace(/\*/g, "").replace(/ \(.*\)$/, ""));
    // every shown cell that says 0% is a cell where no game reached it
    const flat = pair.greedy.turns.flatMap((t) => t.atLeast).concat(pair.holdUp.turns.flatMap((t) => t.atLeast));
    expect(flat.filter((c) => c.pct === 0 && c.count > 0).length).toBeGreaterThan(0);
    expect(cells.filter((t) => t === "0%").length).toBe(flat.filter((c) => c.count === 0).length);
    expect(cells.filter((t) => t === "<1%").length).toBe(flat.filter((c) => c.pct === 0 && c.count > 0).length);
    const n = pair.greedy.trials;
    expect(flat.filter((c) => c.pct === 100 && c.count < n).length).toBeGreaterThan(0);
    expect(cells.filter((t) => t === ">99%").length).toBe(flat.filter((c) => c.pct === 100 && c.count < n).length);
    expect(cells.filter((t) => t === "100%").length).toBe(flat.filter((c) => c.count === n).length);
    expect(container.textContent).toMatch(/">99%" is all but a few games/);
  });

  test("the last column is a game some arm made, and 10+ is stated as 10 or more", () => {
    const { container } = render(<ManaPair pair={pair} read={READ} />);
    const lastM = pair.maxMana;
    expect(pair.greedy.turns.concat(pair.holdUp.turns).some((t) => t.atLeast[lastM - 1]!.count > 0)).toBe(true);
    const heads = [...container.querySelectorAll("[data-mana-figure='at-least'] thead th")].map((h) => h.textContent);
    expect(heads.at(-1)).toBe(`${lastM}+`);
    expect(container.textContent).toMatch(/10\+ means 10 or more/);
    expect(container.textContent).toMatch(/ends at the most mana any game made, or at 10\+/);
  });

  test("the 10+ clause is printed only when the last column is the cap", () => {
    expect(pair.maxMana).toBe(10);
    const small = manaPairOf({ seed: 1, greedy: { manaAt: [[1, 2, 3, 4]] }, holdUp: { manaAt: [[1, 1, 2, 3]] } });
    expect(small.maxMana).toBe(4);
    const { container } = render(<ManaPair pair={small} read={READ} />);
    expect(container.textContent).not.toMatch(/means 10 or more/);
    expect(container.textContent).toMatch(/or at 10\+/);
    expect([...container.querySelectorAll("[data-mana-figure='at-least'] thead th")].at(-1)!.textContent).toBe("4+");
  });

  describe("phone: the sideways-scroll hint follows the measured overflow", () => {
    const stub = (scrollWidth: number, clientWidth: number): void => {
      Object.defineProperty(HTMLElement.prototype, "scrollWidth", { configurable: true, get: () => scrollWidth });
      Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => clientWidth });
    };
    afterEach(() => { delete (HTMLElement.prototype as unknown as Record<string, unknown>).scrollWidth; delete (HTMLElement.prototype as unknown as Record<string, unknown>).clientWidth; });
    test("overflow: the hint shows, and the scroll region is focusable", () => {
      stub(900, 390);
      const { container } = render(<ManaPair pair={pair} read={READ} />);
      expect(container.querySelector("[data-scroll-hint]")!.textContent).toBe(SCROLL_HINT);
      const region = container.querySelector("[data-mana-figure='at-least'] [role=region]")!;
      expect(region.getAttribute("tabindex")).toBe("0");
      expect(region.className).toMatch(/overflow-x-auto/);
    });
    test("no overflow: no hint", () => {
      stub(390, 390);
      const { container } = render(<ManaPair pair={pair} read={READ} />);
      expect(container.querySelector("[data-scroll-hint]")).toBeNull();
    });
    test("the hint is absent until measured (default)", () => {
      const { container } = render(<ManaPair pair={pair} read={READ} />);
      expect(container.querySelector("[data-scroll-hint]")).toBeNull();
    });
  });

  test("Unread share: the figures carry the deck's read share and card names; a render without it is caught", () => {
    const { container } = render(<ManaPair pair={pair} read={READ} />);
    expect(readShareShown(container)).toBe(true);
    expect(container.textContent).toMatch(/46 grammar-read · 0 model-read · 53 unread/);
    fireEvent.click([...container.querySelectorAll("button")].find((b) => /unread/.test(b.textContent!))!);
    expect(container.textContent).toMatch(/Ogre 0/);
    // the type refuses a missing read; at run time the component throws
    // @ts-expect-error read is required
    expect(() => render(<ManaPair pair={pair} />)).toThrow(/read share/);
    cleanup();
    // MUTANT: the same render with the read line and names taken out
    const m = render(<ManaPair pair={pair} read={READ} />);
    m.container.querySelectorAll("button").forEach((b) => b.parentElement?.remove());
    expect(readShareShown(m.container)).toBe(false);
    cleanup();
    // MUTANT: a read share with the unread state missing
    const m2 = render(<ManaPair pair={pair} read={READ} />);
    [...m2.container.querySelectorAll("button")].filter((b) => /unread/.test(b.textContent!) && !/model|grammar/.test(b.textContent!)).forEach((b) => b.remove());
    expect(readShareShown(m2.container)).toBe(false);
  });

  test("Unhandled share: the counts are carried beside the unread share, and a render that drops them is caught", () => {
    const withCounts = manaPairOf({ ...MANA_PAIR_FIXTURE, greedy: { ...MANA_PAIR_FIXTURE.greedy, unhandled: [...Array(7).fill({ clause: 2, card: "A" }), { clause: -1, card: "B" }, { clause: -1, card: "B" }, { clause: -1, card: "C" }], needsOpponents: [{}] } });
    expect(withCounts.unhandledShare).toEqual({ unhandled: 7, cardLevel: 2, needsOpponents: 1 });
    const { container } = render(<ManaPair pair={withCounts} read={READ} />);
    expect(readShareShown(container)).toBe(true);
    expect(unhandledShown(container)).toMatch(/7 abilities .*does not use in these games, and 1 that waits for an opponent.*2 cards have triggers or text the tagger could not read/);
    cleanup();
    // ONE card with both card-level reasons is one card, not two
    const one = manaPairOf({ ...MANA_PAIR_FIXTURE, greedy: { ...MANA_PAIR_FIXTURE.greedy, unhandled: [{ clause: -1, card: "Dungeon Crawler" }, { clause: -1, card: "Dungeon Crawler" }], needsOpponents: [] } });
    expect(one.unhandledShare).toEqual({ unhandled: 0, cardLevel: 1, needsOpponents: 0 });
    render(<ManaPair pair={one} read={READ} />);
    expect(unhandledShown(document.body)).toMatch(/1 card has triggers or text/);
    cleanup();
    // no verdicts passed: no invented zero
    const none = render(<ManaPair pair={pair} read={READ} />);
    expect(unhandledShown(none.container)).toBeNull();
    cleanup();
    // MUTANT: the same render with the line taken out
    const m = render(<ManaPair pair={withCounts} read={READ} />);
    m.container.querySelector("[data-unhandled-share]")?.remove();
    expect(unhandledShown(m.container)).toBeNull();
  });
});
