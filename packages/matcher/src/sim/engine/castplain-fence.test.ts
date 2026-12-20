import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { stripComments } from "../transcendental-scan.js";

/** THE FENCE, as a type fact (spec section 4 row D, #1993). The options-on path lives in the fork (`engine/legacy.ts`); after D the frozen `simulate` (`goldfish.ts`) has none of its switches, counters or falsifier hooks, in its options or in its result. With the keys gone from the types, a call that passes one does not typecheck, and
 *  this test fails the day one comes back. It reads the member names of `SimulateOptions` and `SimulateResult` from the source, so it needs no import of the module. */
const GOLDFISH = fileURLToPath(new URL("../../goldfish.ts", import.meta.url));
const LEGACY_TYPES = fileURLToPath(new URL("./legacy-types.ts", import.meta.url));
/** The three options the fork has folded in as true: they are no member of the fork's own options, so the fork's type cannot list them. */
const FOLDED_IN = ["castPlainSpells", "xAsOne", "discardToSeven"];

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
  const legacy = readFileSync(LEGACY_TYPES, "utf8");
  // The lists are read from the fork's own types, so they cannot go stale against them: what the fork declares is what goldfish must not hold.
  const optionsOn = [...membersOf(legacy, "OptionsOnOptions"), ...FOLDED_IN];
  const resultOn = membersOf(legacy, "OptionsOnResult");
  const viewOn = membersOf(legacy, "LegacyTurnView");
  test("the fork's lists are read, and are not empty", () => {
    expect(optionsOn).toEqual(expect.arrayContaining(["answers", "protection", "cardsAvailable", "doNothing", "heldManaUp", "landsInHand", "neverCastable", "stripDraws", "unreadAsPrinted", "castPlainSpells"]));
    expect(resultOn).toEqual(expect.arrayContaining(["plainCast", "unread", "cardsAvailableBottomed", "doNothingPayable", "doNothingHeld", "doNothingOther", "neverCastableGames"]));
    expect(viewOn).toEqual(["commandersCast", "landNames", "drawn", "landSources"]);
  });
  test("SimulateOptions has none of the options-on keys", () => {
    const keys = membersOf(src, "SimulateOptions");
    expect(keys.length).toBeGreaterThan(5);
    expect(keys.filter((k) => optionsOn.includes(k))).toEqual([]);
  });
  test("SimulateResult has none of the options-on fields", () => {
    const keys = membersOf(src, "SimulateResult");
    expect(keys.length).toBeGreaterThan(5);
    expect(keys.filter((k) => resultOn.includes(k))).toEqual([]);
  });
  test("TurnView has none of the fork's extra view fields", () => {
    const keys = membersOf(src, "TurnView");
    expect(keys.length).toBeGreaterThan(5);
    expect(keys.filter((k) => viewOn.includes(k))).toEqual([]);
  });
});
