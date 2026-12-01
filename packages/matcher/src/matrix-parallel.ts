import { createPool, defaultWorkers } from "@edh-seer/data/parallel";
import type { RowGroups } from "./matrix-store.js";
import type { MatrixBroadcast, MatrixJob } from "./matrix-worker.js";

/** THE MATRIX STEP ON EVERY CORE (#1903): commander ranges over a worker pool, the same pattern as the partner build. Results come back in
 *  range order (and `assembleMatrix` does not depend on it), so the output is the same for any worker count.
 *
 *  `ids` are the `_id`s of the build's page cards, in the build's order; `positions` is the final name index. Node-only. */
export async function matrixRowsInWorkers(
  count: number, ids: string[], positions: [string, number][], opts: { workers?: number; batch?: number; heapMb?: number } = {},
): Promise<RowGroups[]> {
  const pool = createPool<MatrixJob, RowGroups[]>(
    new URL("./matrix-worker.ts", import.meta.url), { workers: opts.workers ?? defaultWorkers(), heapMb: opts.heapMb ?? 6144 });
  try {
    await pool.broadcast({ type: "init", ids, positions } satisfies MatrixBroadcast);
    // SMALL RANGES: a five-colour commander asks about every column and a colourless one about few.
    const size = opts.batch ?? 4;
    const ranges = Array.from({ length: Math.ceil(count / size) }, (_, k) => ({ from: k * size, to: Math.min(count, (k + 1) * size) }));
    return (await pool.map(ranges)).flat();
  } finally {
    await pool.close();
  }
}
