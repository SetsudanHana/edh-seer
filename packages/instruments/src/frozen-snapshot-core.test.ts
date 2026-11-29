import { expect, test } from "vitest";
import { canonicalText, changed, diffSnapshots, digestOf, formatDiff, serialiseSnapshot, type Snapshot } from "./frozen-snapshot-core.js";

test("canonical text sorts keys, keeps array order, drops undefined keys and nulls undefined slots", () => {
  expect(canonicalText({ b: 1, a: { d: [3, 1, 2], c: undefined } })).toBe('{"a":{"d":[3,1,2]},"b":1}');
  expect(canonicalText([1, undefined, 2])).toBe("[1,null,2]");
  expect(canonicalText({ a: 1, b: 2 })).toBe(canonicalText({ b: 2, a: 1 }));
});

test("floats are rounded to 6 decimals and -0 is 0: a last-bit difference does not move a hash, a real one does", () => {
  expect(canonicalText({ x: 0.1 + 0.2 })).toBe('{"x":0.3}');
  expect(canonicalText({ x: 0.1234564 })).toBe(canonicalText({ x: 0.1234561 }));
  expect(canonicalText({ x: 0.123457 })).not.toBe(canonicalText({ x: 0.123456 }));
  expect(canonicalText({ x: -0, y: -1e-9 })).toBe('{"x":0,"y":0}');
  expect(canonicalText({ x: 12345678 })).toBe('{"x":12345678}');
});

test("NaN and the infinities are named, not null", () => {
  expect(canonicalText([NaN, Infinity, -Infinity])).toBe('["NaN","Infinity","-Infinity"]');
});

test("a Map and a Set are sorted, so insertion order never reaches a hash", () => {
  expect(canonicalText(new Map([["b", 1], ["a", 2]]))).toBe(canonicalText(new Map([["a", 2], ["b", 1]])));
  expect(canonicalText(new Set(["y", "x"]))).toBe(canonicalText(new Set(["x", "y"])));
});

test("a Date, a function and a bigint throw, naming the path: each needs an explicit exclusion, never a silent null", () => {
  expect(() => canonicalText({ at: { when: new Date(0) } })).toThrow(/Date at \$\.at\.when/);
  expect(() => canonicalText({ f: () => 1 })).toThrow(/function at \$\.f/);
  expect(() => canonicalText([1n])).toThrow(/bigint at \$\[0\]/);
});

const analysis = (edge: number) => ({ report: { cards: [{ name: "A", roles: ["ramp"] }], edges: [{ w: edge }], score: 1.5 }, graph: { nodes: [1, 2] }, missing: [], resolvedCount: 99 });

test("a digest hashes the whole analysis and each field: top-level keys, and report.* / graph.* one level down", () => {
  const d = digestOf(analysis(1));
  expect(Object.keys(d.fields)).toEqual(["graph.nodes", "missing", "report.cards", "report.edges", "report.score", "resolvedCount"]);
  expect(d.hash).toMatch(/^[0-9a-f]{16}$/);
  expect(digestOf(analysis(1))).toEqual(d);
});

test("a move names the deck and the field, in both directions", () => {
  const banked = { "calibration/x": digestOf(analysis(1)), "calibration/y": digestOf(analysis(1)), "precon/gone": digestOf(analysis(1)) };
  const now = { "calibration/x": digestOf(analysis(2)), "calibration/y": digestOf(analysis(1)), "precon/new": digestOf(analysis(1)) };
  const d = diffSnapshots(now, banked);
  expect(d.movedDecks).toEqual(["calibration/x"]);
  expect(d.moved.map((m) => `${m.deck} ${m.field}`)).toEqual(["calibration/x report.edges"]);
  expect(d.added).toEqual(["precon/new"]);
  expect(d.removed).toEqual(["precon/gone"]);
  expect(changed(d)).toBe(true);
  expect(formatDiff(d)).toEqual([
    "calibration/x: 1 field(s) moved",
    expect.stringMatching(/^ {4}report\.edges {2}[0-9a-f]{10} -> [0-9a-f]{10}$/),
    "precon/new: NEW deck, not in the snapshot",
    "precon/gone: in the snapshot, not run now",
  ]);
  expect(changed(diffSnapshots(banked, banked))).toBe(false);
});

test("the snapshot file is one deck per line, sorted, and serialising twice is byte-identical", () => {
  const s: Snapshot = { format: 1, floatDecimals: 6, fixed: { a: 1 }, decks: { "z/b": digestOf(analysis(1)), "a/a": digestOf(analysis(2)) } };
  const text = serialiseSnapshot(s);
  expect(serialiseSnapshot(s)).toBe(text);
  const lines = text.split("\n");
  expect(lines[5]!.startsWith('"a/a": ')).toBe(true);
  expect(lines[6]!.startsWith('"z/b": ')).toBe(true);
  expect(JSON.parse(text)).toMatchObject({ format: 1, floatDecimals: 6 });
});
