/** The parts of a long run: a run of parts is one verdict or none (#1993). */
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, test } from "vitest";
import { cannotWrite, cardsOf, dropParts, filesOf, partFile, partText, readParts, type Stamp, whole, writeEach, writePart } from "./sim-cycling-compare-parts.js";

const stamp: Stamp = { commit: "aaa", code: "c0de", derive: 647, trials: 2000, measure: true, rules: "r" };
const want = new Map([["precon/A", "1"], ["precon/B", "2"]]), row = (deck: string) => ({ deck, figures: { "cards seen by T8": 12345.678 } });
let dir = "";
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "parts-")); });
afterEach(() => { rmSync(dir, { recursive: true }); });
const both = (): void => { writePart(dir, stamp, "precon/A", "1", row("precon/A")); writePart(dir, stamp, "precon/B", "2", row("precon/B")); };
const read = (s: Stamp = stamp) => readParts<ReturnType<typeof row>>(filesOf(dir), want, s);

describe("the parts of a run", () => {
  test("all there, they are the rows that were written, and nothing is left beside them", () => {
    both();
    const p = read();
    expect([whole(p), [...p.rows.values()]]).toEqual([undefined, [row("precon/A"), row("precon/B")]]);
    expect(readdirSync(dir).sort()).toEqual([partFile("precon/A"), partFile("precon/B")].sort());
  });
  test("a missing deck is named and is still to play; a file that was not finished is none", () => {
    writePart(dir, stamp, "precon/A", "1", row("precon/A"));
    writeFileSync(join(dir, `${partFile("precon/B")}.77.tmp`), "{");
    const p = read();
    expect([p.missing, p.problems, whole(p)]).toEqual([["precon/B"], [], "1 decks are missing: precon/B"]);
  });
  test("a deck that is there twice is refused", () => {
    both();
    writeFileSync(join(dir, "again.part.json"), partText(stamp, "precon/A", "1", row("precon/A")));
    expect(whole(read())).toMatch(/precon\/A is there twice/);
  });
  test.each([["commit", "bbb"], ["code", "x"], ["derive", 646], ["trials", 100], ["measure", false], ["rules", "s"]] as const)("a part of a run with another %s is refused", (k, v) => {
    both();
    writePart(dir, { ...stamp, [k]: v }, "precon/B", "2", row("precon/B"));
    expect(whole(read())).toContain(`it is of another run (${k} ${v}, here ${stamp[k]})`);
  });
  test("a deck that is not of the run, one played with other cards, a damaged part and a file that is no part are refused", () => {
    const why = (name: string, text: string): string | undefined => { both(); writeFileSync(join(dir, name), text); return whole(read()); };
    expect(why("c.part.json", partText(stamp, "precon/C", "3", row("precon/C")))).toMatch(/precon\/C is no deck of this run/);
    rmSync(join(dir, "c.part.json"));
    expect(why(partFile("precon/B"), partText(stamp, "precon/B", "9", row("precon/B")))).toMatch(/precon\/B was played with other cards/);
    const text = partText(stamp, "precon/B", "2", row("precon/B"));
    expect(why(partFile("precon/B"), text.replace(/"sealed":"(.{20})./, '"sealed":"$1_'))).toMatch(/it is damaged/);
    expect(why(partFile("precon/B"), text.slice(0, 60))).toMatch(/it is no part of a run/);
  });
  test("a part shows no figure, and those of a failed run are deleted", () => {
    both();
    for (const [, text] of filesOf(dir)) { expect(text).not.toMatch(/figures|cards seen|12345/); expect(Object.keys(JSON.parse(text) as object)).toEqual(["stamp", "deck", "cards", "sum", "sealed"]); }
    dropParts(dir);
    expect(filesOf(dir)).toEqual([]);
  });
  test("the cards of a deck are its commanders, its library in order, and what it holds up", () => {
    const d = { commanders: ["C"], library: ["A", "B"], answers: new Set(["x", "y"]), protection: new Set<string>() };
    expect(cardsOf({ ...d, answers: new Set(["y", "x"]) })).toBe(cardsOf(d));
    expect(new Set([d, { ...d, library: ["B", "A"] }, { ...d, answers: new Set(["x"]) }, { ...d, commanders: ["D"] }].map(cardsOf)).size).toBe(4);
  });
});

// --- the files a run writes: asked for before the games, and each written whatever becomes of the other
const out = mkdtempSync(join(tmpdir(), "move-output-"));
afterAll(() => rmSync(out, { recursive: true, force: true }));
const at = (n: string): string => join(out, n);

describe("before the games", () => {
  test("a file that is there keeps what it holds, and one that is not is made empty for the run to fill", () => {
    writeFileSync(at("old.json"), "the last run");
    expect(cannotWrite([at("old.json"), at("new.md"), undefined])).toEqual([]);
    expect([readFileSync(at("old.json"), "utf8"), readFileSync(at("new.md"), "utf8")]).toEqual(["the last run", ""]);
  });
  test("a folder that is not there, a path that is a folder, and one file for both are each named", () => {
    expect(cannotWrite([at("none/a.json"), out])).toEqual([expect.stringContaining(at("none/a.json")), expect.stringContaining(out)]);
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
