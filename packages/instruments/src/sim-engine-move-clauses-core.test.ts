import { describe, expect, test } from "vitest";
import { pairedStats } from "./sim-engine-move-core.js";
import { cellVerdict, clauseAttribution, evaluateClauses, medianOfHist, pairedFromSums, pairedSumsOf, parsePrereg, CLAUSE_CELLS, clausesMarkdown, isUnexposed, type ClausesRow, type PairedSums } from "./sim-engine-move-clauses-core.js";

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

const allCells = (d: string, over: Record<string, string> = {}): Record<string, string> => ({ ...Object.fromEntries(CLAUSE_CELLS.map((id) => [id, d])), ...over });
describe("prereg", () => {
  const ok = JSON.stringify({ cells: allCells("either", { "mana>=6@T6": "up", "doNothing(a)@T4": "down" }), capDeckArm: 0.2, capTotal: 0.1, classes: { x: 1 } });
  test("parses directions and caps", () => {
    const p = parsePrereg(ok);
    expect(p.cells["mana>=6@T6"]).toBe("up"); expect(p.cells["mean-cards@T8"]).toBe("either"); expect(p.capDeckArm).toBe(0.2); expect(p.capTotal).toBe(0.1);
  });
  test("refuses a bad direction, a missing cap and a cell the instrument does not compute", () => {
    expect(() => parsePrereg(JSON.stringify({ cells: allCells("sideways"), capDeckArm: 1, capTotal: 1 }))).toThrow(/direction/);
    expect(() => parsePrereg(JSON.stringify({ cells: allCells("up"), capDeckArm: 1 }))).toThrow(/capTotal/);
    expect(() => parsePrereg(JSON.stringify({ cells: allCells("up"), capTotal: 1 }))).toThrow(/capDeckArm/);
    expect(() => parsePrereg(JSON.stringify({ cells: allCells("up", { nope: "up" }), capDeckArm: 1, capTotal: 1 }))).toThrow(/unknown cell/);
  });
  test("refuses a file that leaves out a headline cell: `cells: {}`, or one id short; `either` is the explicit opt-out", () => {
    expect(() => parsePrereg(JSON.stringify({ cells: {}, capDeckArm: 1, capTotal: 1 }))).toThrow(/does not name/);
    const short = allCells("up"); delete short["held-mana-up@T8"];
    expect(() => parsePrereg(JSON.stringify({ cells: short, capDeckArm: 1, capTotal: 1 }))).toThrow(/held-mana-up@T8/);
    expect(parsePrereg(JSON.stringify({ cells: allCells("either"), capDeckArm: 1, capTotal: 1 })).cells["mana>=6@T6"]).toBe("either");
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
});

describe("paired statistics", () => {
  test("the sums give exactly `pairedStats` (the instrument of --mode scaling / held / cast-trigger)", () => {
    const old = [1, 0, 3, 2, 2, 5, 1, 0], now = [2, 0, 1, 2, 4, 5, 0, 1];
    const a = pairedStats(old, now), b = pairedFromSums(pairedSumsOf(old, now));
    expect(b.n).toBe(a.n); expect(b.mean).toBeCloseTo(a.mean, 12); expect(b.se).toBeCloseTo(a.se, 12);
  });
  test("the median of a histogram (lower median)", () => { expect(medianOfHist([0, 2, 3, 5])).toBe(2); expect(medianOfHist([4, 0, 0])).toBe(0); expect(medianOfHist([])).toBe(0); });
});

const isMean = (id: string): boolean => id.startsWith("casts") || id.startsWith("mean");
const cells = (k: number) => CLAUSE_CELLS.map((id) => (isMean(id) ? { id, n: 100, sum: k, sumSq: k * 2 } : { id, n: 100, k }));
const noMove = (): Record<string, PairedSums> => Object.fromEntries(CLAUSE_CELLS.map((id) => [id, { n: 100, sumD: 0, sumD2: 0 }]));
const row = (o: Partial<ClausesRow> = {}): ClausesRow => ({ deck: "calibration/x", arm: "greedy", games: 100, moved: 4, strict: 3, loose: 1, unattributed: 0, firstUnattributed: [], unexposed: 0, firstUnexposed: [], fired: 3, strictChangedOnly: 2, unmoved: 96, baseStrict: 10, baseLoose: 5, baseStrictChangedOnly: 4, changedCount: 2, cellsOld: cells(50), cellsNew: cells(50), paired: noMove(), cardsHistOld: [0, 0, 100], cardsHistNew: [0, 0, 100], oldMs: 1, newMs: 1, ...o });
const pre = parsePrereg(JSON.stringify({ cells: allCells("either", { "mana>=6@T6": "up" }), capDeckArm: 0.1, capTotal: 0.05 }));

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
  // 1,000 games, mana>=6@T6: 500 -> 460, every one of the 40 the same way (1 -> 0). Unpaired se 0.0223 (2 se = 0.0447 > 0.04: ok); paired se 0.0062 (MISS).
  const pairedMove = (): ClausesRow => row({ games: 1000, moved: 40, strict: 40, loose: 0,
    cellsOld: CLAUSE_CELLS.map((id) => (isMean(id) ? { id, n: 1000, sum: 500, sumSq: 1000 } : { id, n: 1000, k: 500 })),
    cellsNew: CLAUSE_CELLS.map((id) => (id === "mana>=6@T6" ? { id, n: 1000, k: 460 } : isMean(id) ? { id, n: 1000, sum: 500, sumSq: 1000 } : { id, n: 1000, k: 500 })),
    paired: { ...noMove(), "mana>=6@T6": { n: 1000, sumD: -40, sumD2: 40 } } });
  test("the direction check is PAIRED: a move the unpaired se would pass is a MISS, and the same move under `either` passes", () => {
    const r = pairedMove();
    const unpairedSe = Math.sqrt(0.25 / 1000 + 0.46 * 0.54 / 1000);
    expect(0.04).toBeLessThan(2 * unpairedSe);
    const v = evaluateClauses([r], parsePrereg(JSON.stringify({ cells: allCells("either", { "mana>=6@T6": "up" }), capDeckArm: 1, capTotal: 1 })));
    const c = v.pooled.find((x) => x.id === "mana>=6@T6")!;
    expect(c.delta).toBeCloseTo(-0.04, 12); expect(c.se).toBeLessThan(0.0065); expect(c.verdict).toBe("MISS"); expect(v.pass).toBe(false);
    expect(evaluateClauses([r], parsePrereg(JSON.stringify({ cells: allCells("either"), capDeckArm: 1, capTotal: 1 }))).pooled.find((x) => x.id === "mana>=6@T6")!.verdict).toBe("ok");
  });
  test("the pooled paired stat equals `pairedStats` over the concatenated games of two deck-arms", () => {
    const o1 = [1, 0, 1, 1], n1 = [0, 0, 1, 0], o2 = [0, 1, 1, 0, 1, 1], n2 = [1, 1, 1, 0, 0, 1];
    const mk = (o: number[], n: number[], deck: string): ClausesRow => row({ deck, games: o.length, paired: { ...noMove(), "mana>=6@T6": pairedSumsOf(o, n) } });
    const c = evaluateClauses([mk(o1, n1, "a"), mk(o2, n2, "b")], undefined).pooled.find((x) => x.id === "mana>=6@T6")!;
    const ref = pairedStats([...o1, ...o2], [...n1, ...n2]);
    expect(c.delta).toBeCloseTo(ref.mean, 12); expect(c.se).toBeCloseTo(ref.se, 12);
  });
  test("a deck-arm with an empty changed set that moved games is listed", () => {
    const v = evaluateClauses([row({ changedCount: 0, fired: 0, strict: 0, loose: 0, unattributed: 4 })], undefined);
    expect(v.emptyMoved).toEqual(["calibration/x [greedy]"]);
  });
  test("the median cards at T8 is a reported cell from the pooled histograms, never gated", () => {
    const r = row({ cardsHistOld: [0, 0, 10, 0], cardsHistNew: [0, 0, 0, 10] });
    const v = evaluateClauses([r], pre);
    const m = v.pooled.find((x) => x.id === "median-cards@T8")!;
    expect([m.old, m.now, m.verdict]).toEqual([2, 3, "reported"]);
  });
  test("the base rate: unmoved games that would be marked strict or loose are totalled next to the moved ones, with the changed-card-only strict", () => {
    const v = evaluateClauses([row(), row({ deck: "y" })], undefined);
    expect(v.totals).toMatchObject({ unmoved: 192, baseStrict: 20, baseLoose: 10, strictChangedOnly: 4, baseStrictChangedOnly: 8 });
    expect(v.lines.join("\n")).toContain("base rate");
  });
  test("the markdown holds the move table, the attribution counts, the base rate and the failures", () => {
    const md = clausesMarkdown(evaluateClauses([row({ unattributed: 1 })], pre), "abc", [row({ unattributed: 1 })]).join("\n");
    expect(md).toContain("| calibration/x | greedy |");
    expect(md).toContain("strict"); expect(md).toContain("UNATTRIBUTED"); expect(md).toContain("base rate");
  });
});

describe("per deck-arm caps (E5b T6b)", () => {
  const cb = (m: Record<string, number>, extra: object = {}): string => JSON.stringify({ cells: allCells("either"), capTotal: 1, capByDeckArm: m, ...extra });
  test("parsePrereg: capByDeckArm replaces the scalar, which is then not required; absent, the scalar still works", () => {
    const p = parsePrereg(cb({ "d|greedy": 0.25, "d|held": 1 }));
    expect(p.capByDeckArm).toEqual({ "d|greedy": 0.25, "d|held": 1 });
    expect(parsePrereg(JSON.stringify({ cells: allCells("either"), capDeckArm: 0.3, capTotal: 1 })).capDeckArm).toBe(0.3);
    expect(() => parsePrereg(JSON.stringify({ cells: allCells("either"), capTotal: 1 }))).toThrow(/capDeckArm/);
  });
  test("parsePrereg: a value outside [0, 1] or not a number, and a key that is not <deck>|<arm>, throws", () => {
    expect(() => parsePrereg(cb({ "d|greedy": 1.01 }))).toThrow(/capByDeckArm/);
    expect(() => parsePrereg(cb({ "d|greedy": -0.1 }))).toThrow(/capByDeckArm/);
    expect(() => parsePrereg(cb({ "d|greedy": "0.1" as unknown as number }))).toThrow(/capByDeckArm/);
    expect(() => parsePrereg(cb({ "d|sideways": 0.1 }))).toThrow(/capByDeckArm/);
  });
  test("evaluateClauses: a row over its own cap fails, under passes, and a deck-arm missing from the map fails", () => {
    const p = parsePrereg(cb({ "calibration/x|greedy": 0.05, "calibration/x|held": 0.5 }));
    const gate = (v: ReturnType<typeof evaluateClauses>) => v.gates.find((g) => g.name.startsWith("deck-arm moved share"))!;
    expect(gate(evaluateClauses([row({ moved: 4 })], p)).pass).toBe(true);
    const over = gate(evaluateClauses([row({ moved: 6, strict: 6, loose: 0 })], p));
    expect(over.pass).toBe(false); expect(over.detail).toContain("calibration/x [greedy]");
    expect(gate(evaluateClauses([row({ arm: "held", moved: 40, strict: 40, loose: 0 })], p)).pass).toBe(true);
    const missing = gate(evaluateClauses([row({ deck: "typo", moved: 0, strict: 0, loose: 0 })], p));
    expect(missing.pass).toBe(false); expect(missing.detail).toContain("typo [greedy]");
  });
});

describe("the exposed gate (E5b T6b)", () => {
  const ev = (o: Partial<{ fired: number; cast: number; touched: number }> = {}) => ({ fired: 0, cast: 0, touched: 0, ...o });
  test("a moved game with only a touched card held by the turn after its first differing turn is exposed (the observe lag), and by 1..10 when only a column differs", () => {
    expect(isUnexposed(ev({ touched: 4 }), 3)).toBe(false);
    expect(isUnexposed(ev({ touched: 2 }), 3)).toBe(false);
    expect(isUnexposed(ev({ touched: 9 }), 0)).toBe(false);
    expect(isUnexposed(ev({ touched: 11 }), 0)).toBe(true);
  });
  test("a touched card first seen after the divergence cannot have caused it", () => {
    expect(isUnexposed({ fired: 0, cast: 0, touched: 8 }, 3)).toBe(true);
    expect(isUnexposed({ fired: 0, cast: 0, touched: 5 }, 3)).toBe(true);
  });
  test("a moved game with nothing is UNEXPOSED, and a touched card first seen after turn 10 does not count", () => {
    expect(isUnexposed(ev(), 3)).toBe(true);
    expect(isUnexposed(ev({ touched: 11 }), 3)).toBe(true);
  });
  test("a STRICT event at or before the first differing turn exposes it without a touched card; one after does not", () => {
    expect(isUnexposed(ev({ fired: 2 }), 3)).toBe(false);
    expect(isUnexposed(ev({ cast: 3 }), 3)).toBe(false);
    expect(isUnexposed(ev({ fired: 5 }), 3)).toBe(true);
    expect(isUnexposed(ev({ fired: 5 }), 0)).toBe(false);
  });
  test("the gate counts UNEXPOSED and the lines list the first ones", () => {
    const v = evaluateClauses([row({ unexposed: 1, firstUnexposed: [{ trial: 4, turn: 2, check: "hand" }] })], undefined);
    expect(v.pass).toBe(false);
    expect(v.gates.find((g) => g.name.startsWith("UNEXPOSED"))!.pass).toBe(false);
    expect(v.totals.unexposed).toBe(1);
    expect(v.lines.join("\n")).toContain("UNEXPOSED calibration/x [greedy] trial 4 first turn 2");
    expect(evaluateClauses([row()], undefined).totals.unexposed).toBe(0);
  });
});
