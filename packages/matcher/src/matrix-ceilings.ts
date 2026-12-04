import { gzipSync } from "node:zlib";
import { performance } from "node:perf_hooks";

/** THE THREE CEILINGS THE STATIC BUILD PRINTS AND CHECKS FOR THE MATRIX (#1903). Pure and Node-only (zlib): never imported by the web client. */

/** Gzip level 6 bytes the matrix may add over every partner shard (and the name index's new table). */
export const MAX_ADDED_GZIP_BYTES = 60_000_000;
/** The parse of the largest partner shard: the edge renderer parses a whole shard per request, so 3 x the median must stay at or under this. */
export const MAX_PARSE_MS = 50;
export const PARSE_FACTOR = 3;
/** (T + B) / T, enforced only under `--enforce-build-time`: the ceiling is defined on the owner's machine. */
export const MAX_BUILD_RATIO = 2.5;
export const PARSE_RUNS = 30;

export const gzip6 = (text: string): number => gzipSync(text, { level: 6 }).length;

type Shard = Record<string, Record<string, unknown>>;
/** `planTags` (#1908) is counted with the matrix: the ceiling holds over everything the matrix work adds to a shard. So are `more`, the per-row `edges` (#1910) and the commanders' `rg` (#1913): the card page's
 *  blocks 2 and 3 add them over pre-matrix main. (Block 2 itself adds nothing to a shard: it is read from `mxc`, and its small table is counted by the build beside the name index.) */
const FIELDS = ["mx", "mxc", "planTags", "more", "edges", "rg"] as const;
/** THE ROWS' `read` AND `onPlan` (#1935), on every row of `partners`, `commanderPartners` and `commanderPartnersBy[..].partners`: counted with the rest, so the 60 MB ceiling holds over them too. */
const ROW_FACTS = "rowFacts";
type Keep = typeof FIELDS[number] | typeof ROW_FACTS;
const dropFacts = (rows: unknown): unknown => (Array.isArray(rows) ? rows.map(({ read: _r, onPlan: _o, ...row }: Record<string, unknown>) => row) : rows);

/** A shard with only the listed matrix fields on its records. `edges` (and the row's `pos`, #1910) live on each row of a record's `partners`, the others on the record. */
export function withFields(shard: Shard, keep: readonly Keep[]): Shard {
  const out: Shard = {};
  const keepEdges = (keep as readonly string[]).includes("edges");
  for (const [slug, rec] of Object.entries(shard)) {
    const copy: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(rec)) if (!(FIELDS as readonly string[]).includes(k) || (keep as readonly string[]).includes(k)) copy[k] = v;
    if (!keepEdges && Array.isArray(copy.partners)) copy.partners = (copy.partners as Record<string, unknown>[]).map(({ edges: _edges, pos: _pos, ...row }) => row);
    if (!(keep as readonly string[]).includes(ROW_FACTS)) {
      copy.partners = dropFacts(copy.partners);
      if (copy.commanderPartners !== undefined) copy.commanderPartners = dropFacts(copy.commanderPartners);
      if (copy.commanderPartnersBy !== undefined) {
        copy.commanderPartnersBy = Object.fromEntries(Object.entries(copy.commanderPartnersBy as Record<string, { partners: unknown }>).map(([k, v]) => [k, { ...v, partners: dropFacts(v.partners) }]));
      }
    }
    out[slug] = copy;
  }
  return out;
}

export interface Bytes { raw: number; gzip: number }
export interface ShardBytes {
  /** Every partner shard as written. */
  all: Bytes;
  /** The same shards with no `mx`, no `mxc`, no `planTags`, no `more`, no row `edges` and no `rg`. */
  without: Bytes;
  /** `without` plus `mx` alone, and plus `mxc` alone. */
  withMx: Bytes;
  withMxc: Bytes;
  /** `without` plus `planTags` alone. */
  withPlanTags: Bytes;
  /** `without` plus `more` and the rows' `edges` (#1910). */
  withBlocks: Bytes;
  /** `without` plus the commanders' role groups `rg` (#1913). */
  withRoles: Bytes;
  /** `without` plus the rows' `read` and `onPlan` (#1935). */
  withRowFacts: Bytes;
  /** The largest shard as written, by raw bytes. */
  largest: { name: string; bytes: number; text: string };
}

/** Sum over shards of raw and gzip-6 size, with and without the matrix fields. `onText` sees each shard's bytes as written. */
export function measureShards(shards: Iterable<readonly [string, object]>, onText?: (name: string, text: string) => void): ShardBytes {
  const z = (): Bytes => ({ raw: 0, gzip: 0 });
  const out: ShardBytes = { all: z(), without: z(), withMx: z(), withMxc: z(), withPlanTags: z(), withBlocks: z(), withRoles: z(), withRowFacts: z(), largest: { name: "", bytes: -1, text: "" } };
  const add = (b: Bytes, text: string): void => { b.raw += Buffer.byteLength(text); b.gzip += gzip6(text); };
  for (const [name, body] of shards) {
    const shard = body as Shard;
    const text = JSON.stringify(shard);
    onText?.(name, text);
    add(out.all, text);
    add(out.without, JSON.stringify(withFields(shard, [])));
    add(out.withMx, JSON.stringify(withFields(shard, ["mx"])));
    add(out.withMxc, JSON.stringify(withFields(shard, ["mxc"])));
    add(out.withPlanTags, JSON.stringify(withFields(shard, ["planTags"])));
    add(out.withBlocks, JSON.stringify(withFields(shard, ["more", "edges"])));
    add(out.withRoles, JSON.stringify(withFields(shard, ["rg"])));
    add(out.withRowFacts, JSON.stringify(withFields(shard, ["rowFacts"])));
    const bytes = Buffer.byteLength(text);
    if (bytes > out.largest.bytes) out.largest = { name, bytes, text };
  }
  return out;
}

/** Median of `runs` `JSON.parse` of `text`, in ms. */
export function parseMedianMs(text: string, runs = PARSE_RUNS): number {
  const ms: number[] = [];
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    JSON.parse(text);
    ms.push(performance.now() - t0);
  }
  ms.sort((a, b) => a - b);
  return ms.length % 2 === 1 ? ms[(ms.length - 1) / 2]! : (ms[ms.length / 2 - 1]! + ms[ms.length / 2]!) / 2;
}

/** Each returns the failure message, or undefined when the ceiling holds. */
export const checkAddedBytes = (added: number, cap = MAX_ADDED_GZIP_BYTES): string | undefined =>
  added > cap ? `the matrix adds ${added} gzip-6 bytes, over the ${cap} ceiling` : undefined;
export const checkParse = (medianMs: number, cap = MAX_PARSE_MS): string | undefined =>
  PARSE_FACTOR * medianMs > cap ? `3 x the median parse of the largest partner shard is ${(PARSE_FACTOR * medianMs).toFixed(1)} ms, over the ${cap} ms ceiling` : undefined;
export const buildRatio = (T: number, B: number): number => (T + B) / T;
export const checkBuildTime = (T: number, B: number, enforce: boolean, cap = MAX_BUILD_RATIO): string | undefined =>
  enforce && buildRatio(T, B) > cap ? `(T + B) / T is ${buildRatio(T, B).toFixed(2)}, over ${cap}` : undefined;
