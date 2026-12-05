import { expect, test } from "vitest";
import { expFdlibm } from "./exp-fdlibm.js";
import { rng } from "./goldfish.js";

/** The port must return the bits V8's own `Math.exp` returns. Seeded draws, so the test is the same every run. */
test("expFdlibm is bit-identical to Math.exp over a million seeded draws in every branch of the routine", () => {
  const next = rng(20261205);
  const ranges: [number, number][] = [[-60, 0], [-1, 1], [-745.2, -700], [-720, -1000 / 3], [0, 709.8], [-1e-9, 1e-9], [-0.35, 0.35], [-1.04, 1.04]];
  const bad: string[] = [];
  for (let i = 0; i < 1_000_000; i++) {
    const [lo, hi] = ranges[i % ranges.length]!;
    const x = lo + (hi - lo) * next();
    if (!Object.is(expFdlibm(x), Math.exp(x))) bad.push(`${x}: ${expFdlibm(x)} vs ${Math.exp(x)}`);
  }
  expect(bad.slice(0, 5)).toEqual([]);
});

test("expFdlibm edge cases agree with Math.exp", () => {
  for (const x of [0, -0, 1, -1, 0.5, -0.5, 709.78, 709.79, -745.13, -745.14, -746, 800, -800, Infinity, -Infinity, NaN, 1e-300, 5e-324, Math.LN2, -Math.LN2]) {
    expect(Object.is(expFdlibm(x), Math.exp(x)), `exp(${x})`).toBe(true);
  }
});

test("expFdlibm over every half-integer mean a Poisson gate reads (0.5 .. 200)", () => {
  for (let m = 0.5; m <= 200; m += 0.5) expect(Object.is(expFdlibm(-m), Math.exp(-m)), `exp(-${m})`).toBe(true);
});
