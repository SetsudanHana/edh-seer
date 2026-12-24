/** The files a run writes (`sim-engine-move.ts --json, --md`): asked for before the games, and each written whatever becomes of the other. */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { cannotWrite, writeEach } from "./sim-engine-move-output.js";

const dir = mkdtempSync(join(tmpdir(), "move-output-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const at = (n: string): string => join(dir, n);

describe("before the games", () => {
  test("a file that is there keeps what it holds, and one that is not is made empty for the run to fill", () => {
    writeFileSync(at("old.json"), "the last run");
    expect(cannotWrite([at("old.json"), at("new.md"), undefined])).toEqual([]);
    expect([readFileSync(at("old.json"), "utf8"), readFileSync(at("new.md"), "utf8")]).toEqual(["the last run", ""]);
  });
  test("a folder that is not there, a path that is a folder, and one file for both are each named", () => {
    expect(cannotWrite([at("none/a.json"), dir])).toEqual([expect.stringContaining(at("none/a.json")), expect.stringContaining(dir)]);
    expect(cannotWrite([at("a.json"), at("./a.json")])).toEqual([expect.stringMatching(/given twice/)]);
  });
});
describe("after the games", () => {
  test("one that fails is named and the other is still written, in either order", () => {
    for (const [i, bad] of [0, 1].entries()) {
      const files: [string | undefined, () => string][] = [[at(`j${i}`), () => "json"], [at(`m${i}`), () => "md"]];
      files[bad]![0] = at("none/x");
      expect(writeEach(files)).toEqual([expect.stringContaining(at("none/x"))]);
      expect(readFileSync(files[1 - bad]![0]!, "utf8")).toBe(files[1 - bad]![1]());
    }
  });
  test("a text that can not be made is a failure of its own file alone, and no file is asked where none is given", () => {
    expect(writeEach([[at("a"), () => { throw new Error("too long"); }], [at("b"), () => "b"], [undefined, () => "c"]])).toEqual([expect.stringContaining("too long")]);
    expect(readFileSync(at("b"), "utf8")).toBe("b");
  });
});
