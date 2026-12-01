import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { expect, test } from "vitest";

/** THE COMMANDER-BANNED NAMES FILE HAS ONE READER (#1849). Banned cards have page records and no index facts, so a role, fact, sort or filter result must
 *  never list one: the only code that may read `banned-names.json` is the header's name match. A new reader fails here and has to be argued for. */
const SRC = join(import.meta.dirname);
const ALLOWED = ["components/HeaderSearch.tsx", "lib/partners.ts"];
function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return sources(p);
    return /\.(?:ts|tsx)$/.test(e.name) && !/\.test\.(?:ts|tsx)$/.test(e.name) ? [p] : [];
  });
}
test("only the header's name match reads the banned names", () => {
  const readers = sources(SRC).filter((f) => /bannedNames|sharedBannedNames|banned-names/.test(readFileSync(f, "utf8"))).map((f) => relative(SRC, f)).sort();
  expect(readers).toEqual(ALLOWED);
});
test("the Cards page, which answers role, fact, sort and filter questions, does not read them", () => {
  expect(readFileSync(join(SRC, "components/CardSearch.tsx"), "utf8")).not.toMatch(/banned/i);
});
