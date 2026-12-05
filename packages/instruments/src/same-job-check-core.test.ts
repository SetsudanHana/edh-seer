import { expect, test } from "vitest";
import { deckCardCandidates, firstDifference, gateFailures, pinViolations, spread, tally, type GroupView, type RowView } from "./same-job-check-core.js";

const row = (name: string, e = 1, p = 0, note: string | null = null): RowView => ({ name, slug: name.toLowerCase(), text: `${e} ${e === 1 ? "edge" : "edges"}, ${p} on plan`, note, linked: true });
const group = (over: Partial<GroupView> = {}): GroupView => ({
  id: "ramp", anchor: "suggest-ramp", label: "Ramp", deckHeading: "In this deck · 1 card", deck: [row("Sol Ring", 2, 1)],
  othersHeading: "Not in this deck, with an edge", others: [row("Mind Stone", 2, 2), row("Cradle", 1, 0, "Game Changer")], more: "3 more with an edge", ...over,
});

test("identical blocks have no difference; the first difference names the group, the side and the row", () => {
  expect(firstDifference([group()], [group()])).toBeNull();
  expect(firstDifference([], [])).toBeNull();
  expect(firstDifference([group()], [group({ others: [row("Mind Stone", 2, 1), row("Cradle", 1, 0, "Game Changer")] })])).toMatch(/^ramp\.others\[0\]: precon .*2 on plan.*report .*1 on plan/);
  expect(firstDifference([group()], [group({ label: "Mana" })])).toBe('ramp.label: precon "Ramp", report "Mana"');
  expect(firstDifference([group()], [])).toBe("group 0: precon has ramp, report has none");
  expect(firstDifference([group()], [group({ others: [row("Mind Stone", 2, 2)] })])).toMatch(/others\[1\]: precon .*report none/);
  // Order is part of the block: the same rows the other way round differ.
  expect(firstDifference([group()], [group({ others: [row("Cradle", 1, 0, "Game Changer"), row("Mind Stone", 2, 2)] })])).not.toBeNull();
});

test("a deck card or a commander among the candidates is reported, with its job", () => {
  expect(deckCardCandidates([group()], new Set(["Sol Ring"]), ["Cmdr"])).toEqual([]);
  expect(deckCardCandidates([group()], new Set(["Mind Stone"]), ["Cmdr"])).toEqual(["ramp: Mind Stone"]);
  expect(deckCardCandidates([group()], new Set(), ["Cradle"])).toEqual(["ramp: Cradle"]);
});

test("a pin may change an on-plan figure and the order, and nothing else", () => {
  const base = group();
  const moved = group({ deck: [row("Sol Ring", 2, 0)], others: [row("Cradle", 1, 1, "Game Changer"), row("Mind Stone", 2, 0)] });
  expect(pinViolations([base], [moved])).toEqual({ violations: [], swapped: 0 });
  // Two jobs, the other way round: order of groups is the pin's to move.
  const other = group({ id: "bounce", anchor: "suggest-bounce", label: "Bounce" });
  expect(pinViolations([base, other], [other, base]).violations).toEqual([]);
  // The cap lets another candidate in: counted, not a violation.
  expect(pinViolations([base], [group({ others: [row("Mind Stone", 2, 2), row("Other", 1, 1)] })])).toEqual({ violations: [], swapped: 1 });
});

test("a pin that changes an edge count, a deck row, a label, the number of candidates or the jobs is a violation", () => {
  expect(pinViolations([group()], [group({ others: [row("Mind Stone", 3, 2), row("Cradle", 1, 0, "Game Changer")] })]).violations[0]).toMatch(/candidate Mind Stone changed/);
  expect(pinViolations([group()], [group({ deck: [row("Sol Ring", 3, 1)] })]).violations[0]).toMatch(/deck's rows differ/);
  expect(pinViolations([group()], [group({ deck: [row("Sol Ring", 2, 1), row("Extra", 0, 0)] })]).violations[0]).toMatch(/deck's rows differ/);
  expect(pinViolations([group()], [group({ more: "2 more with an edge" })]).violations[0]).toMatch(/more/);
  expect(pinViolations([group()], [group({ others: [row("Mind Stone", 2, 2)] })]).violations[0]).toMatch(/2 candidates, then 1/);
  expect(pinViolations([group()], [group({ id: "draw" })]).violations[0]).toMatch(/the jobs differ/);
  expect(pinViolations([group()], [group({ others: [row("Mind Stone", 2, 2), row("Cradle", 1, 0, "Other note")] })]).violations[0]).toMatch(/candidate Cradle changed/);
});

test("the tally counts compared, identical and different, and keeps the first differences", () => {
  const rows = [{ id: "a", difference: null }, { id: "b", difference: "x" }, { id: "c", difference: "y" }, { id: "d", difference: null }];
  expect(tally(rows)).toEqual({ compared: 4, identical: 2, different: 2, first: ["b: x", "c: y"] });
  expect(tally(rows, 1).first).toEqual(["b: x"]);
  expect(tally([])).toEqual({ compared: 0, identical: 0, different: 0, first: [] });
});

test("spread gives the median, the 90th percentile and the max by nearest rank", () => {
  expect(spread([])).toEqual({ n: 0, median: 0, p90: 0, max: 0 });
  expect(spread([5, 1, 3, 2, 4, 6, 7, 8, 9, 10])).toEqual({ n: 10, median: 5, p90: 9, max: 10 });
  expect(spread([7])).toEqual({ n: 1, median: 7, p90: 7, max: 7 });
});

test("a deck whose two blocks are both empty is not compared, so it cannot count as identical", () => {
  const t = tally([{ id: "a", difference: null }, { id: "b", difference: null, empty: true }, { id: "c", difference: "x" }]);
  expect(t).toEqual({ compared: 2, identical: 1, different: 1, first: ["c: x"] });
  expect(tally([{ id: "b", difference: null, empty: true }])).toEqual({ compared: 0, identical: 0, different: 0, first: [] });
});

test("the gate fails on no block, an unavailable report, errors, nothing compared or any difference, and passes only on none of them", () => {
  const ok = { compared: 206, different: 0, noBlock: 0, unavailable: 0, errors: 0 };
  expect(gateFailures(ok)).toEqual([]);
  expect(gateFailures({ ...ok, noBlock: 2 })[0]).toMatch(/2 precons.*no block/);
  expect(gateFailures({ ...ok, unavailable: 1 })[0]).toMatch(/1 .*unavailable/);
  expect(gateFailures({ ...ok, compared: 0 })[0]).toMatch(/nothing was compared/);
  expect(gateFailures({ ...ok, different: 3 })[0]).toMatch(/3 .*differ/);
  expect(gateFailures({ ...ok, errors: 1 })[0]).toMatch(/1 .*error/);
  // An artifact with no facts file: every deck empty, so nothing compared and every deck without a block.
  expect(gateFailures({ compared: 0, different: 0, noBlock: 206, unavailable: 206, errors: 0 }).length).toBe(3);
});
