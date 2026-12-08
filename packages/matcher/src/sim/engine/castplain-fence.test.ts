import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { stripComments } from "../transcendental-scan.js";

/** THE FENCE (spec section 4 row E1, A12): `simulate`'s options-on path lives in the fork (`engine/legacy.ts`), which folds `castPlainSpells` in. No file may pass the flag to `simulate` except the frozen-equality harness (which passes it OFF, to prove the
 *  frozen path is untouched), the G-port instrument (which runs today's options-on `simulate` against the fork), `streams.test.ts` (the same comparison on small synthetic decks, in `run` mode) and `goldfish.ts` itself, which declares it. */
const ROOT = fileURLToPath(new URL("../../../../../", import.meta.url)).replace(/\/$/, "");
const ALLOWED = new Set([
  "packages/matcher/src/goldfish.ts",
  "packages/instruments/src/sim-frozen-equality-core.ts",
  "packages/instruments/src/sim-frozen-equality-core.test.ts",
  "packages/instruments/src/sim-engine-port-core.ts",
  "packages/instruments/src/sim-engine-port-core.test.ts",
  "packages/instruments/src/sim-engine-port.ts",
  "packages/matcher/src/sim/engine/streams.test.ts",
  "packages/matcher/src/sim/engine/castplain-fence.test.ts",
]);
/** The identifier used as an option: a key (`castPlainSpells:`, `castPlainSpells?:`), a shorthand (`castPlainSpells,` / `}`), or a read (`.castPlainSpells`). A regex literal naming it (`/castPlainSpells/`) is not one. */
export const OPTION_USE = /(?<![/\w])castPlainSpells\??[ \t]{0,4}[:,}]|\.castPlainSpells\b/;

function* sources(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === "dist" || name === ".git" || name.startsWith(".")) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* sources(p);
    else if (/\.(ts|tsx|mts)$/.test(name)) yield p;
  }
}

describe("castPlainSpells fence", () => {
  test("the matcher is sound: it flags a key, a shorthand and a read, and not a regex literal or a comment", () => {
    for (const bad of ["simulate(d, { castPlainSpells: true })", "const o = { castPlainSpells, xAsOne }", "o.castPlainSpells = true", "{ castPlainSpells?: boolean }"]) expect(OPTION_USE.test(stripComments(bad)), bad).toBe(true);
    for (const ok of ["expect(f).toThrow(/castPlainSpells/)", "// castPlainSpells: true", "/* { castPlainSpells: true } */ const a = 1;"]) expect(OPTION_USE.test(stripComments(ok)), ok).toBe(false);
  });
  test("no file outside the frozen-equality harness and the G-port instrument passes castPlainSpells", () => {
    const seen: string[] = [];
    const offenders: string[] = [];
    for (const dir of ["packages", "research", "scripts"]) {
      let files: string[];
      try { files = [...sources(join(ROOT, dir))]; } catch { continue; }
      for (const f of files) {
        const rel = relative(ROOT, f).split("\\").join("/");
        seen.push(rel);
        if (ALLOWED.has(rel)) continue;
        if (OPTION_USE.test(stripComments(readFileSync(f, "utf8")))) offenders.push(rel);
      }
    }
    expect(seen.length).toBeGreaterThan(500);
    expect(offenders).toEqual([]);
  });
});
