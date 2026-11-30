import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { expect, test } from "vitest";

/** THE FENCE AROUND THE NAME INDEX's HIDDEN SCORE (#1866, owner ruling).
 *
 *  `NameIndexEntry.q` (and `IndexCard.quality`, which decodes it) is a hidden quality percentile that
 *  carries an EDHTop16 staples override. The pages order on SHOWN facts only (`f`, `role-facts.ts`), so no
 *  page, search, browse or rebuilt-report path may read it. It ships only for the current report's
 *  suggestions, until the frozen report retires. This scan is the ratchet: a new reader fails here, and
 *  the allowlist below is the whole list of the ones that may exist.
 *
 *  A lexical scan, not a type-aware one: TypeScript 7 has no JS program API to resolve receivers with. It
 *  flags any property read `.q` / `?.q` / `.quality` / `["q"]`, and destructuring of `q` / `quality`, in
 *  non-test source. A local variable named `q` is not flagged, only a property of one; a comment and a
 *  string literal are blanked first. CEILING: a read through a differently named alias of the whole row
 *  (`Object.values(row)`) and a constant key (`const K = "q"; row[K]`) are not seen; upgrade path: a type-aware check when a JS compiler API returns. */
const ROOT = join(import.meta.dirname, "../../../..");
const SCANNED = ["packages/web/client/src", "packages/web/functions", "packages/matcher/src", "packages/cli/src", "packages/instruments/src", "packages/engine/src", "packages/web/scripts"];
/** The only files that may read it: the current report's suggestions, and the two instruments that print the owner's sheet. */
export const ALLOWED_READERS: readonly string[] = [
  "packages/matcher/src/suggest-static.ts",
  "packages/matcher/src/upgrade-sections.ts",
  "packages/instruments/src/quality-score.ts",
  "packages/instruments/src/quality-sheet.ts",
];

/** Files with an UNRELATED `.quality` (an image encoder's quality setting): not name-index readers, and not part of the allowlist above, so the "still reads" check does not apply to them. */
const UNRELATED_QUALITY: readonly string[] = ["packages/web/scripts/docs-screenshots.mts"];

function sources(dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name === "dist") continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...sources(p));
    else if (/\.(?:m?ts|tsx|mjs)$/.test(e.name) && !/\.test\.(?:m?ts|tsx)$/.test(e.name)) out.push(p);
  }
  return out;
}

const NO_COMMENTS = (s: string): string => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
const NO_STRINGS = (s: string): string => s.replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g, '""');

/** The reads this fence forbids, as the lines that make them. */
export function readsOfHiddenScore(source: string): string[] {
  const code = NO_COMMENTS(source);
  const bare = NO_STRINGS(code);
  const hits: string[] = [];
  const patterns: [RegExp, string][] = [
    [/(?<!\.)\??\.\s*(?:q|quality)\b/g, bare],
    [/\[\s*["'`](?:q|quality)["'`]\s*\]/g, code],
    // DESTRUCTURING: `q` as a bare or renamed key (after `{` or `,`, before `,` `}` `=` `:`), in an assignment, a `for..of` or a parameter list (a typed one may nest braces).
    [/\{[^{}]*?(?<=[{,]\s*)(?:q|quality)\s*(?=[,}=:])[^{}]*\}\s*(?:=[^=>]|of\b)/g, bare],
    [/\{[^{}]*?(?<=[{,]\s*)(?:q|quality)\s*(?=[,}=:])[^{}]*\}[^{}()]*\)\s*(?:=>|:|\{)/g, bare],
    [/\{[^{}]*?(?<=[{,]\s*)(?:q|quality)\s*(?=[,}=:])[^{}]*\}\s*:\s*\{[^{}]*\}\s*\)\s*=>/g, bare],
  ];
  for (const [re, text] of patterns) for (const m of text.matchAll(re)) hits.push(m[0].trim().slice(0, 80));
  return hits;
}

test("no file outside the allowlist reads the name index's hidden q / quality", () => {
  const offenders: string[] = [];
  for (const dir of SCANNED) {
    for (const file of sources(join(ROOT, dir))) {
      const rel = relative(ROOT, file);
      if (ALLOWED_READERS.includes(rel) || UNRELATED_QUALITY.includes(rel)) continue;
      for (const hit of readsOfHiddenScore(readFileSync(file, "utf8"))) offenders.push(`${rel}: ${hit}`);
    }
  }
  expect(offenders, "a new reader of the hidden score: order on shown facts (f) instead").toEqual([]);
});

test("the allowlist is real: each allowed file still reads it, so a retired reader is struck from the list", () => {
  for (const rel of ALLOWED_READERS) expect(readsOfHiddenScore(readFileSync(join(ROOT, rel), "utf8")).length, rel).toBeGreaterThan(0);
});

test("the scan itself sees the reads it must", () => {
  expect(readsOfHiddenScore("const x = row.q![0];").length).toBe(1);
  expect(readsOfHiddenScore("const x = c?.quality ?? {};").length).toBe(1);
  expect(readsOfHiddenScore('const x = row["q"];').length).toBe(1);
  expect(readsOfHiddenScore("const { q } = row;").length).toBe(1);
  expect(readsOfHiddenScore("const f = ({ q, r }) => q;").length).toBe(1);
  expect(readsOfHiddenScore("const a = { ...q, b: 1 }; // row.q\nconst s = \"card.q\"; q.op; setParams({ q: next });").length).toBe(0);
});

test.each([
  ["renamed destructure", "const { q: score } = row;"],
  ["template-literal key", "const x = row[`q`];"],
  ["typed inline param with nested braces", "const f = ({ q, r }: { q?: number[] }) => q;"],
  ["renamed destructure in a parameter", "const f = ({ q: s }) => s;"],
  ["for..of destructure", "for (const { quality } of rows) use(quality);"],
])("the scan catches the evasion: %s", (_, source) => {
  expect(readsOfHiddenScore(source).length).toBeGreaterThan(0);
});
