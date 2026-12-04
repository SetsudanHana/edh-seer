import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { expect, test } from "vitest";
import { specifiersOf } from "./fence.test.js";

/** ONE IMPORTER (#1935): across the client, the drawing engine is imported by the new report's map (`next/OrbitMap.tsx`) and by the two maps that are still the frozen
 *  report's: `OrbitView` and the precon page's `MapOf` (in `PreconPage.tsx`, a later unit). The hosted pages' `PageMap` is gone. */
const SRC = join(import.meta.dirname, "..");
const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
  e.isDirectory() ? walk(join(dir, e.name)) : /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [join(dir, e.name)] : []);

test("only OrbitMap, OrbitView and the precon page's MapOf import Constellation", () => {
  const importers = walk(SRC)
    .filter((f) => specifiersOf(readFileSync(f, "utf8")).some((s) => /(^|\/)Constellation(\.js)?$/.test(s)))
    .map((f) => relative(SRC, f).split("\\").join("/")).sort();
  // `next/orbit-map-model.ts` imports types only.
  expect(importers.filter((f) => f !== "next/orbit-map-model.ts")).toEqual(["components/OrbitView.tsx", "components/PreconPage.tsx", "next/OrbitMap.tsx"]);
});

test("PageMap and its model are gone", () => {
  expect(walk(SRC).map((f) => relative(SRC, f))).not.toContain("components/PageMap.tsx");
  expect(walk(SRC).map((f) => relative(SRC, f))).not.toContain("lib/page-orbit.ts");
});
