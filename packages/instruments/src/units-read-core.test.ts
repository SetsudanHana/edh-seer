import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { DERIVE_VERSION } from "@edh-seer/tagger";
import { addReasons, addRow, compareToSnapshot, countRow, emptyPopulation, reasonKey, share, snapshotProblems, type ReadSnapshot, type RowLike } from "./units-read-core.js";

const snap = JSON.parse(readFileSync(new URL("../units-read.json", import.meta.url), "utf8")) as ReadSnapshot;
const u = (...unread: string[]) => ({ read: { complete: unread.length === 0, unread } });
const mk = (rows: RowLike[], dv = 1): ReadSnapshot => {
  const corpus = emptyPopulation(), decks = emptyPopulation(), reasons = {};
  for (const r of rows) { addRow(corpus, r); addRow(decks, r); addReasons(reasons, r); }
  return { format: 1, deriveVersion: dv, corpus, decks, perDeck: { a: decks.all }, reasons: { corpus: reasons, decks: reasons } };
};

describe("units-read arithmetic", () => {
  test("the banked snapshot: format, stamp, parts add up, 277 decks, shares in (0, 1)", () => {
    expect(snap.format).toBe(1);
    expect(Number.isInteger(snap.deriveVersion)).toBe(true);
    expect(snap.deriveVersion).toBeGreaterThan(0);
    expect(snap.deriveVersion).toBeLessThanOrEqual(DERIVE_VERSION);
    expect(snapshotProblems(snap)).toEqual([]);
    expect(Object.keys(snap.perDeck)).toHaveLength(277);
    for (const p of [snap.corpus, snap.decks]) { expect(share(p.all)).toBeGreaterThan(0); expect(share(p.all)).toBeLessThan(1); expect(p.grammar.units).toBeGreaterThan(0); expect(p.model.units).toBeGreaterThan(0); }
    expect(Object.keys(snap.reasons.corpus).length).toBeGreaterThan(5);
  });
  test("countRow: a card is complete when it has units and each is", () => {
    expect(countRow({ units: [u(), u()] })).toEqual({ cards: 1, cardsComplete: 1, units: 2, complete: 2 });
    expect(countRow({ units: [u(), u("link: may")] })).toEqual({ cards: 1, cardsComplete: 0, units: 2, complete: 1 });
    expect(countRow({})).toEqual({ cards: 1, cardsComplete: 0, units: 0, complete: 0 });
  });
  test("rows split by clauseSource; a reason counts once per unit and op / filter / keyword / zone group by family", () => {
    const pop = emptyPopulation();
    addRow(pop, { clauseSource: "grammar", units: [u()] }); addRow(pop, { clauseSource: "model", units: [u("op: a")] }); addRow(pop, { units: [u("op: a", "op: b")] });
    expect(pop.grammar.units).toBe(1); expect(pop.model.units).toBe(2); expect(pop.all.units).toBe(3);
    const h: Record<string, number> = {};
    addReasons(h, { units: [u("op: a", "op: b", "link: may"), u("op: c")] });
    expect(h).toEqual({ "op: *": 2, "link: may": 1 });
    expect(reasonKey("zone: graveyard")).toBe("zone: *");
    expect(reasonKey("who: another player performs")).toBe("who: another player performs");
  });
  test("a broken snapshot is reported", () => {
    const bad = mk([{ clauseSource: "grammar", units: [u()] }]);
    bad.corpus.all.units = 5;
    expect(snapshotProblems(bad).length).toBeGreaterThan(0);
  });
  test("the verdict: equal 0; a fall 1; an unbanked rise 1; a moved count with equal shares 1; a stamp drift 1", () => {
    const base = mk([{ clauseSource: "grammar", units: [u(), u("link: may")] }]);
    expect(compareToSnapshot(base, base).exit).toBe(0);
    expect(compareToSnapshot(mk([{ clauseSource: "grammar", units: [u("link: may"), u("link: may")] }]), base)).toMatchObject({ exit: 1, message: expect.stringContaining("FELL") });
    expect(compareToSnapshot(mk([{ clauseSource: "grammar", units: [u(), u()] }]), base)).toMatchObject({ exit: 1, message: expect.stringContaining("ROSE") });
    expect(compareToSnapshot(mk([{ clauseSource: "model", units: [u(), u("link: may")] }]), base)).toMatchObject({ exit: 1, message: expect.stringContaining("moved") });
    expect(compareToSnapshot(mk([{ clauseSource: "grammar", units: [u(), u("link: may")] }], 2), base).exit).toBe(1);
  });
});
