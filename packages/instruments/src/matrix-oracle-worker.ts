/** Worker thread of `matrix-oracle.ts`: loads the partner build's cards once (a broadcast), then answers one commander per job. The
 *  rows come back in input order (`@edh-seer/data/parallel`), so the file is byte-identical to a one-worker run. */
import { serveWorker } from "@edh-seer/data/parallel";
import { loadHierarchy } from "@edh-seer/matcher";
import { matrixColumns, matrixCommanders, matrixRow } from "@edh-seer/matcher/matrix-oracle";
import type { DeckCard } from "@edh-seer/matcher/types";
import { loadPartnerCards } from "./matrix-oracle-load.js";
import type { RowStat } from "./matrix-oracle-core.js";

export interface MatrixJob { name: string }
export interface MatrixResult { stat: RowStat; cells: [string, string[], string[]][] }

let columns: DeckCard[] = [];
let byName = new Map<string, DeckCard>();
const h = loadHierarchy();

serveWorker<MatrixJob, MatrixResult>(
  (job) => {
    const t0 = performance.now();
    const c = byName.get(job.name);
    if (!c) throw new Error(`matrix worker: no commander called ${job.name}`);
    const row = matrixRow(c, columns, h);
    return {
      stat: { c: row.c, colours: (c.card.colorIdentity ?? []).length, legal: row.legal, nonEmpty: row.cells.length, ms: performance.now() - t0 },
      cells: row.cells.map(([n, f, r]) => [n, f, r]),
    };
  },
  async () => {
    const all = await loadPartnerCards();
    columns = matrixColumns(all);
    byName = new Map(matrixCommanders(all).map((d) => [d.card.name, d] as const));
  },
);
