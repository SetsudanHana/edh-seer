import { expect, test } from "vitest";
import { countedAmount } from "./mana-lines.js";

// The regex countedAmount replaced (#1862, CodeQL js/polynomial-redos). Kept here as the reference.
const OLD = /^(?:number of (.+?) (?:you control|on the battlefield)|for each (.+?) (?:you control|on the battlefield))(?: with ([a-z ]+))?$/;
const viaOld = (s: string) => { const m = OLD.exec(s); return m ? [m[0], (m[1] ?? m[2])!, m[3]] : null; };

test("countedAmount answers exactly as the regex did on generated amount phrases", () => {
  const parts = ["number of", "for each", " ", "a", "creature", "you control", "on the battlefield", "with", "power", "x", "\n", "elf", "or", ","];
  let seed = 1862;
  const next = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff);
  let checked = 0;
  for (let i = 0; i < 20000; i++) {
    const n = 2 + (next() % 9);
    const words: string[] = [];
    for (let j = 0; j < n; j++) words.push(parts[next() % parts.length]!);
    const s = words.join(" ").replace(/ +/g, (m) => (next() % 5 === 0 ? m + " " : m));
    expect(countedAmount(s), JSON.stringify(s)).toEqual(viaOld(s));
    if (viaOld(s)) checked++;
  }
  for (const s of ["number of elves you control", "for each creature you control with power 4 or greater", "number of artifacts on the battlefield", "for each land you control on the battlefield with flying", "number of x you control with y you control with z"]) expect(countedAmount(s)).toEqual(viaOld(s));
  expect(checked).toBeGreaterThan(50);
});

test("countedAmount is linear on the input CodeQL names", () => {
  const s = "for each a you control with " + "  on the battlefield with  ".repeat(20000);
  const t = performance.now();
  countedAmount(s);
  expect(performance.now() - t).toBeLessThan(200);
});
