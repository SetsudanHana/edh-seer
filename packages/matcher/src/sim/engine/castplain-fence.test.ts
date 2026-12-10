import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { stripComments } from "../transcendental-scan.js";

/** THE FENCE, as a type fact (spec section 4 row D, #1993). The options-on path lives in the fork (`engine/legacy.ts`); after D the frozen `simulate` (`goldfish.ts`) has none of its switches, counters or falsifier hooks, in its options or in its result. With the keys gone from the types, a call that passes one does not typecheck, and
 *  this test fails the day one comes back. It reads the member names of `SimulateOptions` and `SimulateResult` from the source, so it needs no import of the module. */
const GOLDFISH = fileURLToPath(new URL("../../goldfish.ts", import.meta.url));
const OPTIONS_ON_OPTIONS = ["castPlainSpells", "xAsOne", "discardToSeven", "answers", "protection", "cardsAvailable", "doNothing", "heldManaUp", "landsInHand", "neverCastable", "stripDraws", "unreadAsPrinted"];
/** The result fields the counters add: read from the fork's own result type, so the list cannot go stale against it. */
const OPTIONS_ON_RESULT = ["cardsAvailable", "cardsAvailableGames", "doNothing", "doNothingGames", "heldManaUp", "heldManaUpGames", "landsInHand", "landsInHandGames", "neverCastable", "neverCastableGames", "plainCast", "plainCastGames"];

/** The top-level member names of `interface <name> { ... }`: the identifier that opens a line at brace depth 1 (comments stripped first, so a word in a doc comment is not a member). */
export function membersOf(source: string, name: string): string[] {
  const text = stripComments(source);
  const at = text.search(new RegExp(`\\binterface ${name}\\b[^{]*\\{`));
  if (at < 0) return [];
  const out: string[] = [];
  let depth = 0;
  for (const line of text.slice(text.indexOf("{", at)).split("\n")) {
    if (depth === 1) { const m = /^(?:readonly )?([A-Za-z_]\w*)\??[ \t]{0,3}:/.exec(line.trimStart()); if (m) out.push(m[1]!); }
    for (const ch of line) { if (ch === "{") depth++; else if (ch === "}") depth--; }
    if (depth === 0) break;
  }
  return out;
}

describe("the options-on fence", () => {
  test("the reader finds an interface's members", () => {
    expect(membersOf("interface A {\n a?: number;\n b: { x: 1;\n y: 2 };\n // c: 1\n d: string;\n}\ninterface B {\n z: 1 }", "A")).toEqual(["a", "b", "d"]);
  });
  const src = readFileSync(GOLDFISH, "utf8");
  test("SimulateOptions has none of the options-on keys", () => {
    const keys = membersOf(src, "SimulateOptions");
    expect(keys.length).toBeGreaterThan(5);
    expect(keys.filter((k) => OPTIONS_ON_OPTIONS.includes(k))).toEqual([]);
  });
  test("SimulateResult has none of the options-on fields", () => {
    const keys = membersOf(src, "SimulateResult");
    expect(keys.length).toBeGreaterThan(5);
    expect(keys.filter((k) => OPTIONS_ON_RESULT.includes(k))).toEqual([]);
  });
});
