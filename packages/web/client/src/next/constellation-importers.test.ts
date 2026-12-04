import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { expect, test } from "vitest";
import { specifiersOf } from "./fence.test.js";

/** TWO IMPORTERS (#1937): across the client, the drawing engine is imported by the new report's map (`next/OrbitMap.tsx`), which every live map is drawn with (the report, the precon
 *  page, the card and commander pages), and by the frozen report's `OrbitView`. The precon page's own `MapOf` and the hosted pages' `PageMap` are gone. */
const SRC = join(import.meta.dirname, "..");
const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
  e.isDirectory() ? walk(join(dir, e.name)) : /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [join(dir, e.name)] : []);

test("only OrbitMap and OrbitView import Constellation", () => {
  const importers = walk(SRC)
    .filter((f) => specifiersOf(readFileSync(f, "utf8")).some((s) => /(^|\/)Constellation(\.js)?$/.test(s)))
    .map((f) => relative(SRC, f).split("\\").join("/")).sort();
  // `next/orbit-map-model.ts` imports types only.
  expect(importers.filter((f) => f !== "next/orbit-map-model.ts")).toEqual(["components/OrbitView.tsx", "next/OrbitMap.tsx"]);
});

test("PageMap and its model are gone", () => {
  expect(walk(SRC).map((f) => relative(SRC, f))).not.toContain("components/PageMap.tsx");
  expect(walk(SRC).map((f) => relative(SRC, f))).not.toContain("lib/page-orbit.ts");
});

test("the precon page imports no api.static: its map is in the page file", () => {
  const src = readFileSync(join(SRC, "components/PreconPage.tsx"), "utf8");
  expect(specifiersOf(src).filter((s) => /api\.static/.test(s))).toEqual([]);
});
