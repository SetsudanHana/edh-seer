import { describe, expect, test } from "vitest";
import { cellStat, cellVerdict, clauseAttribution, evaluateClauses, parsePrereg, CLAUSE_CELLS, clausesMarkdown, type ClausesRow } from "./sim-engine-move-clauses-core.js";

const ev = (o: Partial<{ fired: number; cast: number; seen: number }> = {}) => ({ fired: 0, cast: 0, seen: 0, ...o });

describe("clauseAttribution", () => {
  test("a clause that fired at or before the first differing turn is STRICT", () => {
    expect(clauseAttribution(ev({ fired: 3 }), 3)).toBe("strict");
    expect(clauseAttribution(ev({ fired: 1 }), 3)).toBe("strict");
  });
  test("a changed card cast at or before it is STRICT", () => { expect(clauseAttribution(ev({ cast: 2 }), 2)).toBe("strict"); });
  test("a changed card only in hand, on the battlefield or in the command zone is LOOSE", () => { expect(clauseAttribution(ev({ seen: 1 }), 4)).toBe("loose"); });
  test("nothing is UNATTRIBUTED", () => { expect(clauseAttribution(ev(), 4)).toBe("unattributed"); });
  test("an event after the first differing turn does not attribute", () => {
    expect(clauseAttribution(ev({ fired: 5, cast: 6, seen: 7 }), 4)).toBe("unattributed");
  });
  test("turn 0 (only a per-game column differs): any event in the game attributes, strict first", () => {
    expect(clauseAttribution(ev({ fired: 9 }), 0)).toBe("strict");
    expect(clauseAttribution(ev({ seen: 9 }), 0)).toBe("loose");
    expect(clauseAttribution(ev(), 0)).toBe("unattributed");
  });
  test("strict wins over loose", () => { expect(clauseAttribution(ev({ fired: 2, seen: 1 }), 3)).toBe("strict"); });
});

describe("prereg", () => {
  const ok = JSON.stringify({ cells: { "mana>=6@T6": "up", "mean-cards@T8": "either", "doNothing(a)@T4": "down" }, capDeckArm: 0.2, capTotal: 0.1, classes: { x: 1 } });
  test("parses directions and caps", () => {
    const p = parsePrereg(ok);
    expect(p.cells["mana>=6@T6"]).toBe("up"); expect(p.capDeckArm).toBe(0.2); expect(p.capTotal).toBe(0.1);
  });
  test("refuses a bad direction, a missing cap and a cell the instrument does not compute", () => {
    expect(() => parsePrereg(JSON.stringify({ cells: { "mana>=6@T6": "sideways" }, capDeckArm: 1, capTotal: 1 }))).toThrow(/direction/);
    expect(() => parsePrereg(JSON.stringify({ cells: {}, capDeckArm: 1 }))).toThrow(/capTotal/);
    expect(() => parsePrereg(JSON.stringify({ cells: { nope: "up" }, capDeckArm: 1, capTotal: 1 }))).toThrow(/unknown cell/);
  });
  test("direction verdict: against the direction by more than 2 se is a MISS; with it, inside 2 se or either is ok; no file reports", () => {
    expect(cellVerdict("up", -0.05, 0.02)).toBe("MISS");
    expect(cellVerdict("up", -0.03, 0.02)).toBe("ok");
    expect(cellVerdict("up", 0.5, 0.01)).toBe("ok");
    expect(cellVerdict("down", 0.05, 0.02)).toBe("MISS");
    expect(cellVerdict("down", -0.5, 0.01)).toBe("ok");
    expect(cellVerdict("either", -9, 0.01)).toBe("ok");
    expect(cellVerdict(undefined, -9, 0.01)).toBe("reported");
  });
  test("a proportion cell's delta and se", () => {
    const s = cellStat({ id: "mana>=6@T6", n: 1000, k: 500 }, { id: "mana>=6@T6", n: 1000, k: 600 });
    expect(s.delta).toBeCloseTo(0.1, 12); expect(s.se).toBeCloseTo(Math.sqrt(0.25 / 1000 + 0.24 / 1000), 12);
  });
  test("a mean cell's delta and se", () => {
    const s = cellStat({ id: "mean-cards@T8", n: 4, sum: 8, sumSq: 18 }, { id: "mean-cards@T8", n: 4, sum: 12, sumSq: 38 });
    expect(s.delta).toBe(1); expect(s.se).toBeCloseTo(Math.sqrt((2 / 3) / 4 + (2 / 3) / 4), 12);
  });
});

const cells = (k: number) => CLAUSE_CELLS.map((id) => (id.startsWith("casts") || id.startsWith("mean") ? { id, n: 100, sum: k, sumSq: k * 2 } : { id, n: 100, k }));
const row = (o: Partial<ClausesRow> = {}): ClausesRow => ({ deck: "calibration/x", arm: "greedy", games: 100, moved: 4, strict: 3, loose: 1, unattributed: 0, firstUnattributed: [], fired: 3, changedCount: 2, cellsOld: cells(50), cellsNew: cells(50), oldMs: 1, newMs: 1, ...o });
const pre = parsePrereg(JSON.stringify({ cells: { "mana>=6@T6": "up" }, capDeckArm: 0.1, capTotal: 0.05 }));

describe("evaluateClauses", () => {
  test("no pre-registration: every cell reported, none gated, and the run says so", () => {
    const v = evaluateClauses([row()], undefined);
    expect(v.lines.join("\n")).toContain("NOT THE GATE (no pre-registration)");
    expect(v.pooled.every((c) => c.verdict === "reported")).toBe(true);
    expect(v.pass).toBe(true);
  });
  test("an unattributed game fails the gate, with or without pre-registration", () => {
    expect(evaluateClauses([row({ unattributed: 1, firstUnattributed: [{ trial: 2, turn: 3, check: "hand" }] })], undefined).pass).toBe(false);
    expect(evaluateClauses([row({ unattributed: 1 })], pre).gates.find((g) => g.name.startsWith("UNATTRIBUTED"))!.pass).toBe(false);
  });
  test("caps: a deck-arm over capDeckArm and a total over capTotal each fail", () => {
    expect(evaluateClauses([row({ moved: 11, strict: 11, loose: 0 })], pre).pass).toBe(false);
    expect(evaluateClauses([row({ moved: 4 }), row({ deck: "y", moved: 0, strict: 0, loose: 0 }), row({ deck: "z", moved: 0, strict: 0, loose: 0 })], pre).pass).toBe(true);
    expect(evaluateClauses([row({ moved: 6 }), row({ deck: "y", moved: 6 })], pre).gates.find((g) => g.name.startsWith("total"))!.pass).toBe(false);
  });
  test("a pooled move against a registered direction is a MISS and fails; the same move under either passes", () => {
    const down = row({ cellsNew: CLAUSE_CELLS.map((id) => (id.startsWith("casts") || id.startsWith("mean") ? { id, n: 100, sum: 50, sumSq: 100 } : { id, n: 100, k: id === "mana>=6@T6" ? 10 : 50 })), cellsOld: CLAUSE_CELLS.map((id) => (id.startsWith("casts") || id.startsWith("mean") ? { id, n: 100, sum: 50, sumSq: 100 } : { id, n: 100, k: id === "mana>=6@T6" ? 50 : 50 })) });
    const v = evaluateClauses([down], pre);
    expect(v.pooled.find((c) => c.id === "mana>=6@T6")!.verdict).toBe("MISS");
    expect(v.pass).toBe(false);
    const either = parsePrereg(JSON.stringify({ cells: { "mana>=6@T6": "either" }, capDeckArm: 0.1, capTotal: 0.05 }));
    expect(evaluateClauses([down], either).pooled.find((c) => c.id === "mana>=6@T6")!.verdict).toBe("ok");
  });
  test("a deck-arm with an empty changed set that moved games is listed", () => {
    const v = evaluateClauses([row({ changedCount: 0, fired: 0, strict: 0, loose: 0, unattributed: 4 })], undefined);
    expect(v.emptyMoved).toEqual(["calibration/x [greedy]"]);
  });
  test("the markdown holds the move table, the attribution counts and the failures", () => {
    const md = clausesMarkdown(evaluateClauses([row({ unattributed: 1 })], pre), "abc", [row({ unattributed: 1 })]).join("\n");
    expect(md).toContain("| calibration/x | greedy |");
    expect(md).toContain("strict"); expect(md).toContain("UNATTRIBUTED");
  });
});
