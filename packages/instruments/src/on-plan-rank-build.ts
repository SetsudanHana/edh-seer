/** Every `mx` cell of a real static build, as groups of tag strings with the commander's own `planTags` (#1908). Reads files only. */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { positionsOf, type MatrixGroup } from "@edh-seer/matcher/matrix-store";

export interface BuiltRow { commander: string; planTags: string[] | undefined; groups: { f: string[]; r: string[]; n: number }[] }

/** One row per commander record that holds an `mx`, in shard order. */
export function* readBuiltRows(staticDir: string): Generator<BuiltRow> {
  const version = (JSON.parse(readFileSync(join(staticDir, "manifest.json"), "utf8")) as { version: string }).version;
  const root = join(staticDir, version);
  const index = JSON.parse(readFileSync(join(root, "name-index.json"), "utf8")) as { pairTags: string[] };
  const dir = join(root, "partners");
  if (!existsSync(dir)) throw new Error(`${dir} does not exist`);
  for (const f of readdirSync(dir).sort()) {
    const shard = JSON.parse(readFileSync(join(dir, f), "utf8")) as Record<string, { name: string; mx?: MatrixGroup[]; planTags?: string[] }>;
    for (const rec of Object.values(shard)) {
      if (!rec.mx) continue;
      yield {
        commander: rec.name, planTags: rec.planTags,
        groups: rec.mx.map((g) => ({ f: g[0].map((c) => index.pairTags[c]!), r: g[1].map((c) => index.pairTags[c]!), n: positionsOf(g).length })),
      };
    }
  }
}
