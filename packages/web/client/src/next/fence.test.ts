import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";

/** THE NEW REPORT DOES NOT IMPORT THE CURRENT REPORT'S JUDGING LAYER (#1923). The new report must not show the current report's
 *  verdicts or scores; the cheapest place to guarantee it is that nothing under `next/` can reach the code that makes them. */
const BANNED_MODULES = ["lib/findings", "lib/verdict", "lib/cut-choice", "lib/score-band", "lib/bracket-why", "@edh-seer/matcher/suggest-static"];
const BANNED_COMPONENTS = ["PanelVerdict", "StrongestPairs", "DeckGauges", "CutList", "Findings", "StrengthenLists"];

/** Every module specifier a source imports, re-exports or dynamically imports. */
export function specifiersOf(source: string): string[] {
  const out: string[] = [];
  for (const m of source.matchAll(/\b(?:import|export)\b[^"'`;]*?\bfrom\s*["']([^"']+)["']|\bimport\s*["']([^"']+)["']|\bimport\s*\(\s*["']([^"']+)["']\s*\)/g)) {
    out.push((m[1] ?? m[2] ?? m[3])!);
  }
  return out;
}

/** What a specifier names that is banned, or null. Extensions are ignored; a module matches by its path tail. */
export function bannedIn(specifier: string): string | null {
  const bare = specifier.replace(/\.(?:js|ts|tsx)$/, "");
  for (const m of BANNED_MODULES) if (bare === m || bare.endsWith(`/${m}`)) return m;
  const last = bare.split("/").pop()!;
  return BANNED_COMPONENTS.includes(last) ? last : null;
}

const violations = (file: string, source: string): string[] =>
  specifiersOf(source).flatMap((s) => (bannedIn(s) ? [`${file} imports ${s}`] : []));

const DIR = import.meta.dirname;
const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
  e.isDirectory() ? walk(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : []);

test("a fixture importing the verdict layer is rejected", () => {
  for (const spec of ["../lib/verdict.js", "../lib/findings.js", "../lib/cut-choice.js", "../lib/score-band.js", "../lib/bracket-why.js",
    "@edh-seer/matcher/suggest-static", "../components/PanelVerdict.js", "../components/CutList.js", "../components/StrengthenLists.js"]) {
    expect(violations("fixture.ts", `import { x } from "${spec}";`), spec).toHaveLength(1);
  }
  expect(violations("fixture.ts", `export * from "../lib/verdict.js";`)).toHaveLength(1);
  expect(violations("fixture.ts", `const m = await import("../lib/verdict.js");`)).toHaveLength(1);
  expect(violations("fixture.ts", `import "../lib/verdict.js";`)).toHaveLength(1);
});

test("an ordinary import is not rejected", () => {
  expect(violations("fixture.ts", `import { x } from "../lib/analysis-lookup.js";\nimport { y } from "./deck-read.js";`)).toEqual([]);
});

test("nothing under next/ imports the judging layer", () => {
  const files = walk(DIR).filter((f) => !f.endsWith("fence.test.ts"));
  expect(files.length).toBeGreaterThan(3);
  expect(files.flatMap((f) => violations(f, readFileSync(f, "utf8")))).toEqual([]);
});
