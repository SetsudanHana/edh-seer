import { describe, expect, test } from "vitest";
import { COMMANDER_ROWS, byTieBreak, cellSpecificity, commanderBlock, groupPositions, tagSpecificity, type Tied } from "./card-commanders.js";
import { encodeGroups, positionsOf, type MatrixGroup } from "./matrix-store.js";

/** A group of cells for the given commander positions, in the stored encoding. */
const group = (f: number[], r: number[], at: number[]): MatrixGroup => encodeGroups([{ f, r, at }])[0]!;
const ident: Record<number, string[]> = { 0: [], 1: ["R"], 2: ["R", "G"], 3: ["U"], 4: ["R"], 5: ["W", "U", "B", "R", "G"] };
const identityOf = (p: number) => ident[p];

describe("tie-break (#1910)", () => {
  test("positionsOf and groupPositions are one decode", () => {
    const g = group([1], [2], [3, 9, 40]);
    expect(groupPositions(g)).toEqual(positionsOf(g));
  });

  test("a tag's specificity is 1 / ln(n + 1); an unseen or empty tag counts as 1 member", () => {
    expect(tagSpecificity(0, [10])).toBeCloseTo(1 / Math.log(11), 12);
    expect(tagSpecificity(5, [10])).toBeCloseTo(1 / Math.log(2), 12);
    expect(tagSpecificity(0, [0])).toBeCloseTo(1 / Math.log(2), 12);
    expect(Number.isFinite(tagSpecificity(0, [0]))).toBe(true);
  });

  test("a cell takes the MAXIMUM over its tags", () => {
    expect(cellSpecificity([0, 1], [1000, 3])).toBeCloseTo(1 / Math.log(4), 12);
  });

  test("count first, specificity second, position last", () => {
    const rows: Tied[] = [
      { edges: 1, spec: 0.9, pos: 1 }, { edges: 2, spec: 0.1, pos: 7 }, { edges: 2, spec: 0.5, pos: 9 }, { edges: 2, spec: 0.5, pos: 3 },
    ];
    expect([...rows].sort(byTieBreak).map((r) => r.pos)).toEqual([3, 9, 7, 1]);
  });

  test("two rows equal in count and specificity are ordered by position, whichever way they arrive", () => {
    const a: Tied = { edges: 3, spec: 0.4, pos: 12 };
    const b: Tied = { edges: 3, spec: 0.4, pos: 5 };
    expect([a, b].sort(byTieBreak)).toEqual([b, a]);
    expect([b, a].sort(byTieBreak)).toEqual([b, a]);
    // A comparator without the position step is a tie, and a tie leaves the arrival order standing: it fails here.
    const without = (x: Tied, y: Tied) => y.edges - x.edges || y.spec - x.spec;
    expect([a, b].sort(without)).not.toEqual([b, a]);
    expect(byTieBreak(a, b)).not.toBe(0);
  });
});

describe("commanderBlock", () => {
  // A card of identity R. Commander 0 (colourless) and 3 (U) cannot hold it; 1 (R), 2 (RG), 4 (R) and 5 (five colours) can.
  const tagCells = [100, 100, 3];
  const groups = [group([0, 1], [], [1, 4]), group([2], [0], [2]), group([0], [], [0, 3, 5])];

  test("keeps only commanders whose OWN identity contains the card, and counts distinct tags, F and R together", () => {
    const b = commanderBlock(groups, { pos: 9, identity: ["R"] }, identityOf, tagCells);
    expect(b.n).toBe(4);
    expect(b.rows.map((r) => [r.pos, r.edges])).toEqual([[2, 2], [1, 2], [4, 2], [5, 1]]);
  });

  test("the cell with the rarer tag leads at an equal count; position settles the rest", () => {
    const b = commanderBlock(groups, { pos: 9, identity: ["R"] }, identityOf, tagCells);
    expect(b.rows[0]!.pos).toBe(2); // tag 2 has 3 cells
    expect(b.rows.slice(1, 3).map((r) => r.pos)).toEqual([1, 4]);
  });

  test("the card is never its own commander", () => {
    expect(commanderBlock(groups, { pos: 1, identity: ["R"] }, identityOf, tagCells).rows.map((r) => r.pos)).not.toContain(1);
  });

  test("a card with no cell has n 0 and no rows", () => {
    expect(commanderBlock(undefined, { pos: 9, identity: ["R"] }, identityOf, tagCells)).toEqual({ n: 0, rows: [] });
  });

  test("shows the first 20 of the true total", () => {
    const many: Record<number, string[]> = {};
    for (let i = 0; i < 45; i++) many[i] = ["R"];
    const g = group([0], [], Array.from({ length: 45 }, (_, i) => i));
    const b = commanderBlock([g], { pos: 99, identity: ["R"] }, (p) => many[p], [5]);
    expect(b.n).toBe(45);
    expect(b.rows).toHaveLength(COMMANDER_ROWS);
    expect(b.rows.map((r) => r.pos)).toEqual(Array.from({ length: 20 }, (_, i) => i));
  });

  test("the answer does not depend on the order the groups arrive in", () => {
    const fwd = commanderBlock(groups, { pos: 9, identity: ["R"] }, identityOf, tagCells);
    expect(commanderBlock([...groups].reverse(), { pos: 9, identity: ["R"] }, identityOf, tagCells)).toEqual(fwd);
  });
});

describe("commandersWire", () => {
  test("names the rows in order and keeps the true total", async () => {
    const { commandersWire } = await import("./card-commanders.js");
    const names = ["A", "B", "C", "D", "E", "F"].map((n) => ({ name: `Cmdr ${n}`, slug: `cmdr-${n.toLowerCase()}` }));
    const b = commanderBlock([group([0, 1], [], [1, 4]), group([2], [0], [2])], { pos: 9, identity: ["R"] }, identityOf, [100, 100, 3]);
    expect(commandersWire(b, (p) => names[p]!)).toEqual({ n: 3, r: [["Cmdr C", "cmdr-c", 2], ["Cmdr B", "cmdr-b", 2], ["Cmdr E", "cmdr-e", 2]] });
  });
});
