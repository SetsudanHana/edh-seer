import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { scanGraph, scanSource, stripComments } from "./transcendental-scan.js";

const ROOT = fileURLToPath(new URL("../../../../", import.meta.url)).replace(/\/$/, "");

describe("scanner", () => {
  test.each([
    "Math.sin(x)", "Math.cos(x)", "Math.tan(x)", "Math.asin(x)", "Math.acos(x)", "Math.atan(x)", "Math.atan2(y, x)", "Math.sinh(x)", "Math.cosh(x)",
    "Math.tanh(x)", "Math.asinh(x)", "Math.acosh(x)", "Math.atanh(x)", "Math.exp(x)", "Math.expm1(x)", "Math.log(x)", "Math.log1p(x)", "Math.log2(x)",
    "Math.log10(x)", "Math.pow(x, 2)", "Math.cbrt(x)", "Math.hypot(x, y)", "Math.random()", "Math [ 'log' ](x)", "x ** 2", "x **= 2",
    "(() => { const { exp } = Math; return exp(x); })()", "(() => { const M = Math; return M.log(x); })()", 'Math["exp"](x)', "Math.trunc(x)", "Math.LN2",
    "a.localeCompare(b)", "new Intl.Collator()", "new Date()", "Date.now()",
  ])("flags %s", (src) => expect(scanSource(`const y = ${src};`)).not.toEqual([]));
  test.each([
    "Math.imul(a, b)", "Math.floor(x)", "Math.ceil(x)", "Math.round(x)", "Math.min(a, b)", "Math.max(a, b)", "Math.abs(x)", "Math.sqrt(x)",
    "a + b - c * d / e", "Math . floor(x)", "a < b ? -1 : 1",
  ])("allows %s", (src) => expect(scanSource(`const y = ${src};`)).toEqual([]));
  test("comments are not scanned; a banned call after a comment is", () => {
    expect(scanSource("// Math.log(x)\n/* Math.exp(x)\n ** 2 */ const a = 1;")).toEqual([]);
    expect(scanSource("/* c */\nconst a = Math.log(2);")).toEqual([{ line: 2, what: "Math.log", text: "const a = Math.log(2);" }]);
    expect(stripComments("a // b\nc")).toBe("a \nc");
  });
  test("an injected Math.log in a module of the graph fails the graph scan", async () => {
    const dir = mkdtempSync(join(tmpdir(), "tscan-"));
    try {
      mkdirSync(join(dir, "src"));
      writeFileSync(join(dir, "src/leaf.ts"), "export const f = (x: number): number => Math.log(x);\n");
      writeFileSync(join(dir, "src/typeonly.ts"), "export type T = number;\nexport const g = (x: number): number => Math.exp(x);\n");
      writeFileSync(join(dir, "src/entry.ts"), 'import { f } from "./leaf.js";\nimport type { T } from "./typeonly.js";\nexport const e = (x: T): number => f(x);\n');
      const r = await scanGraph("src/entry.ts", dir);
      expect(r.modules).toEqual(["src/entry.ts", "src/leaf.ts"]);
      expect(r.hits.map((h) => `${h.file}:${h.line} ${h.what}`)).toEqual(["src/leaf.ts:1 Math.log"]);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

describe("the sim entry's import graph", () => {
  test("holds no banned call (type-only imports are not followed: esbuild erases them)", async () => {
    const { modules, hits } = await scanGraph("packages/matcher/src/sim/entry.ts", ROOT);
    // A graph that resolved to almost nothing would pass an empty hit list.
    expect(modules).toContain("packages/matcher/src/goldfish.ts");
    expect(modules.length).toBeGreaterThan(30);
    expect(hits.map((h) => `${h.file}:${h.line} ${h.what} | ${h.text}`)).toEqual([]);
  });
});

describe("sim/engine/** (spec section 5: the ban extends to the engine, whether or not the entry reaches a file)", () => {
  const dir = join(ROOT, "packages/matcher/src/sim/engine");
  const files = readdirSync(dir).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));
  test("the engine directory holds the fork, so the scan has something to read", () => {
    expect(files).toContain("legacy.ts");
  });
  test.each(files)("%s holds no banned call", (f) => {
    expect(scanSource(readFileSync(join(dir, f), "utf8")).map((h) => `${f}:${h.line} ${h.what} | ${h.text}`)).toEqual([]);
  });
});
