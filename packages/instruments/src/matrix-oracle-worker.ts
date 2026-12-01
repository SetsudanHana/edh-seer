/** Worker thread of `matrix-oracle.ts`: loads the partner build's cards once (a broadcast), then answers one commander per job. The
 *  rows come back in input order (`@edh-seer/data/parallel`), so the file is byte-identical to a one-worker run. */
import { serveWorker } from "@edh-seer/data/parallel";
import { loadHierarchy } from "@edh-seer/matcher";
import { matrixColumns, matrixCommanders, matrixRow } from "@edh-seer/matcher/matrix-oracle";
import { reachIdentitiesOf } from "@edh-seer/matcher/partners-core";
import type { DeckCard } from "@edh-seer/matcher/types";
import { loadPartnerCards } from "./matrix-oracle-load.js";
import type { RowStat } from "./matrix-oracle-core.js";

/** `own`: keep only the cards inside the commander's OWN identity, which is what #1901's row held (the own-identity check of #1906). */
export interface MatrixJob { name: string; own?: boolean }
export interface MatrixResult { stat: RowStat; cells: [string, string[], string[]][] }

let columns: DeckCard[] = [];
let byName = new Map<string, DeckCard>();
let pool: DeckCard[] = [];
const h = loadHierarchy();

serveWorker<MatrixJob, MatrixResult>(
  (job) => {
    const t0 = performance.now();
    const c = byName.get(job.name);
    if (!c) throw new Error(`matrix worker: no commander called ${job.name}`);
    const row = matrixRow(c, columns, h, reachIdentitiesOf(c, pool));
    // The union row filtered to own identity: the bytes the row had before #1906.
    const keep = row.cells.filter((_, i) => !job.own || row.inOwn[i]);
    const ownLegal = job.own ? columns.filter((x) => x.card.name !== c.card.name && (x.card.colorIdentity ?? []).every((id) => (c.card.colorIdentity ?? []).includes(id))).length : row.legal;
    return {
      stat: { c: row.c, colours: (c.card.colorIdentity ?? []).length, legal: ownLegal, nonEmpty: keep.length, ms: performance.now() - t0 },
      cells: keep.map(([n, f, r]) => [n, f, r]),
    };
  },
  async () => {
    const all = await loadPartnerCards();
    columns = matrixColumns(all);
    pool = matrixCommanders(all);
    byName = new Map(pool.map((d) => [d.card.name, d] as const));
  },
);
