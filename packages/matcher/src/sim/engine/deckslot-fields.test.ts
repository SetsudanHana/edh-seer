import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { stripComments } from "../transcendental-scan.js";

/** THE SLOT TYPE'S FIELD COUNT (spec section 3, "Remaining on CardDef"): the fork's `DeckSlot` is retired field by field as the engine takes each behaviour over, so its count may only FALL. It was 31 at E1, 25 after E4a (`land` and the five fetch fields moved to the compiled def, `compile.ts`), 19 after E4b task 1 (`output`, `colors`, `baseColors`, `colourGate`, `everyLandType` and `floats` became the def's `ManaAbility`), 18 after task 2 (`fixer` became the def's `StaticDef`), 17 after task 3 (`tapBonus` became a triggered mana ability), is 16 after task 4 (`landfall` became an `enters` trigger), 12 after E4c (`ritual`, `ritualPerOppCard`, `tutor` and `toHand` became the spell's `onResolve` effects), is 11 after E4d (`draw` became the def's draw effect, phase triggers and activation), 9 after E4e (`perm` became the def's permanent, `isExtra` its start in the command zone) and is 6 after E4f (`attack` became the def's creature characteristics, `accelerant` and `held` the policy's predicates, `policy.ts`):
 *  `name`, `manaValue`, `typeLine`, `isLand`, `cost`, `costKey`. Lower `DECKSLOT_FIELDS` with the unit that retires a field; raising it needs the spec's say-so. */
const DECKSLOT_FIELDS = 6;
const SRC = readFileSync(fileURLToPath(new URL("./legacy.ts", import.meta.url)), "utf8");

/** The names of the properties declared at the top level of `interface DeckSlot { ... }`, comments stripped. */
export function slotFields(src: string): string[] {
  const code = stripComments(src);
  const start = code.indexOf("interface DeckSlot {");
  if (start < 0) throw new Error("legacy.ts declares no `interface DeckSlot`");
  let depth = 0, at = code.indexOf("{", start);
  const body: string[] = [];
  let cur = "";
  for (; at < code.length; at++) {
    const c = code[at]!;
    if (c === "{" || c === "<" || c === "(" || c === "[") { if (depth > 0) cur += c; depth++; continue; }
    if (c === "}" || c === ">" || c === ")" || c === "]") { depth--; if (depth === 0) break; cur += c; continue; }
    if (depth === 1 && (c === ";" || c === "\n") && cur.trim() !== "") { body.push(cur.trim()); cur = ""; continue; }
    if (depth === 1 && cur.trim() === "" && c === "\n") continue;
    cur += c;
  }
  if (cur.trim() !== "") body.push(cur.trim());
  return body.map((l) => /^([A-Za-z_$][\w$]*)\??\s*:/.exec(l)?.[1]).filter((n): n is string => n !== undefined);
}

test("the field counter reads a small interface", () => {
  expect(slotFields("interface DeckSlot {\n  a: number; // c\n  b?: { x: 1; y: 2 };\n  /** d */\n  c: Set<DeckSlot>;\n}\n")).toEqual(["a", "b", "c"]);
});

test("the fork's DeckSlot has no more than the recorded number of fields, and the record is exact", () => {
  const fields = slotFields(SRC);
  expect(new Set(fields).size).toBe(fields.length);
  expect(fields.length).toBe(DECKSLOT_FIELDS);
});
