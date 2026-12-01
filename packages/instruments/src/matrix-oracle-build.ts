/** READ A REAL STATIC BUILD'S MATRIX (`matrix-oracle.ts --compare-build`, #1903): the `mx` rows of named commanders and, for the same commanders, their cells
 *  re-assembled from every shard's `mxc`. Reads files only; the decoding is `@edh-seer/matcher/matrix-store`'s. */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { partnerShardOf } from "@edh-seer/matcher/partner-shard";
import { decodeMx, positionsOf, type MatrixGroup } from "@edh-seer/matcher/matrix-store";
import { byCodeUnit } from "@edh-seer/matcher/matrix-oracle";
import type { Cell } from "./matrix-oracle-core.js";

export interface BuiltCells { mx: Map<string, Cell[]>; mxc: Map<string, Cell[]>; files: number; pairTags: number; hasCells: boolean }

export function readBuildCells(staticDir: string, commanders: readonly string[]): BuiltCells {
  const version = (JSON.parse(readFileSync(join(staticDir, "manifest.json"), "utf8")) as { version: string }).version;
  const root = join(staticDir, version);
  const index = JSON.parse(readFileSync(join(root, "name-index.json"), "utf8")) as { pairTags: string[]; pairTagCells?: number[]; cards: { name: string; slug: string }[] };
  const nameAt = (p: number): string => index.cards[p]!.name;
  const posOf = new Map(index.cards.map((e, i) => [e.name, i] as const));
  const wanted = new Map<number, string>();
  for (const n of commanders) {
    const p = posOf.get(n);
    if (p === undefined) throw new Error(`compare-build: no commander called ${n} in the build's name index`);
    wanted.set(p, n);
  }
  const mx = new Map<string, Cell[]>();
  const mxc = new Map<string, Cell[]>(commanders.map((n) => [n, []] as const));
  type Rec = { mx?: MatrixGroup[]; mxc?: MatrixGroup[] };
  const dir = join(root, "partners");
  if (!existsSync(dir)) throw new Error(`compare-build: ${dir} does not exist`);
  const files = readdirSync(dir).sort();
  for (const f of files) {
    const shard = JSON.parse(readFileSync(join(dir, f), "utf8")) as Record<string, Rec & { name: string }>;
    for (const [slug, rec] of Object.entries(shard)) {
      const own = wanted.has(posOf.get(rec.name) ?? -1) ? posOf.get(rec.name)! : undefined;
      if (own !== undefined) {
        const entry = index.cards[own]!;
        if (entry.slug !== slug || partnerShardOf(slug) !== f.replace(/\.json$/, "")) throw new Error(`compare-build: ${rec.name} is not where the index says`);
        mx.set(wanted.get(own)!, decodeMx(rec.mx, index.pairTags, nameAt) as Cell[]);
      }
      for (const g of rec.mxc ?? []) {
        const f2 = g[0].map((c) => index.pairTags[c]!).sort(byCodeUnit);
        const r2 = g[1].map((c) => index.pairTags[c]!).sort(byCodeUnit);
        for (const p of positionsOf(g)) {
          const who = wanted.get(p);
          if (who !== undefined) mxc.get(who)!.push([rec.name, [...f2], [...r2]]);
        }
      }
    }
  }
  for (const cells of mxc.values()) cells.sort((a, b) => byCodeUnit(a[0], b[0]));
  for (const n of commanders) if (!mx.has(n)) mx.set(n, []);
  return { mx, mxc, files: files.length, pairTags: index.pairTags.length, hasCells: Array.isArray(index.pairTagCells) };
}
