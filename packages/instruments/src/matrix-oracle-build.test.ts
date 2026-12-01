import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { partnerShardOf } from "@edh-seer/matcher/partner-shard";
import { assembleMatrix, type RowGroups } from "@edh-seer/matcher/matrix-store";
import { diffCells, type Cell } from "./matrix-oracle-core.js";
import { readBuildCells } from "./matrix-oracle-build.js";

const dirs: string[] = [];
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

/** A three-card static build: A is a commander with cells with B and C. */
function fakeBuild(swapTranspose = false): string {
  const dir = mkdtempSync(join(tmpdir(), "cmp-build-"));
  dirs.push(dir);
  const names = ["A", "B", "C"];
  const rows: RowGroups[] = [{ c: 0, legal: 2, cells: 2, ownCells: 2, groups: [{ f: ["t1"], r: ["t2"], at: [1], own: 1 }, { f: [], r: ["t1"], at: [2], own: 1 }] }];
  const m = assembleMatrix(rows, ["old"]);
  const root = join(dir, "v-x");
  mkdirSync(join(root, "partners"), { recursive: true });
  writeFileSync(join(dir, "manifest.json"), JSON.stringify({ version: "v-x" }));
  const slugs = names.map((n) => n.toLowerCase());
  writeFileSync(join(root, "name-index.json"), JSON.stringify({ pairTags: m.tags, pairTagCells: m.tagCells, cards: names.map((name, i) => ({ name, slug: slugs[i] })) }));
  const shards: Record<string, Record<string, unknown>> = {};
  names.forEach((name, i) => {
    const mxc = m.mxc.get(i)?.map((g) => (swapTranspose ? [g[1], g[0], ...g.slice(2)] : g));
    (shards[partnerShardOf(slugs[i]!)] ??= {})[slugs[i]!] = { name, ...(m.mx.get(i) ? { mx: m.mx.get(i) } : {}), ...(mxc ? { mxc } : {}) };
  });
  for (const [s, body] of Object.entries(shards)) writeFileSync(join(root, "partners", `${s}.json`), JSON.stringify(body));
  return dir;
}

const ORACLE: Cell[] = [["B", ["t1"], ["t2"]], ["C", [], ["t1"]]];

describe("readBuildCells + diffCells (--compare-build)", () => {
  test("a faithful build has no differing cell on mx or mxc", () => {
    const b = readBuildCells(fakeBuild(), ["A"]);
    expect(diffCells("A", "mx", ORACLE, b.mx.get("A")!).count).toBe(0);
    expect(diffCells("A", "mxc", ORACLE, b.mxc.get("A")!).count).toBe(0);
    expect(b.hasCells).toBe(true);
  });

  test("a transpose with F and R swapped differs on mxc alone, and the line names the cell", () => {
    const b = readBuildCells(fakeBuild(true), ["A"]);
    expect(diffCells("A", "mx", ORACLE, b.mx.get("A")!).count).toBe(0);
    const d = diffCells("A", "mxc", ORACLE, b.mxc.get("A")!);
    expect(d.count).toBe(2);
    expect(d.lines[0]).toContain("A / B [mxc]");
  });

  test("a missing cell, an extra cell and the 20-line cap", () => {
    expect(diffCells("A", "mx", ORACLE, [ORACLE[0]!]).lines).toEqual(['A / C [mx]: oracle [[],["t1"]], build (no cell)']);
    expect(diffCells("A", "mx", [], ORACLE).count).toBe(2);
    const many: Cell[] = Array.from({ length: 30 }, (_, i) => [`c${String(i).padStart(2, "0")}`, ["x"], []]);
    const d = diffCells("A", "mx", many, []);
    expect(d.count).toBe(30);
    expect(d.lines).toHaveLength(20);
  });
});
