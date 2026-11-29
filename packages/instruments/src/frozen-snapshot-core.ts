/** PURE CORE of the frozen-report snapshot ratchet (#1846). `analyzeDecklist()` returns the whole deck
 *  report; this reduces one to a CANONICAL form and a compact DIGEST, and diffs two digests so a failing run
 *  names the deck and the field that moved.
 *
 *  CANONICAL FORM (what makes two runs byte-identical, and what a change is measured against):
 *   - object keys sorted (code-unit order); array order kept, because the engine's order IS the report;
 *   - a key whose value is `undefined` is dropped (JSON drops it too), an `undefined` array slot is `null`;
 *   - every non-integer float is rounded to FLOAT_DECIMALS (6) decimal places through `toFixed`, `-0` is `0`.
 *     Six places is far finer than anything the report shows (scores print at 0-3) and far coarser than a double,
 *     so a last-bit difference between two CPUs or V8 builds does not move a hash while a real change does;
 *   - NaN / Infinity / -Infinity become the strings "NaN" / "Infinity" / "-Infinity" (JSON would say null, which
 *     hides which one it was);
 *   - a Map becomes `{ "$map": [[k, v], ...] }` and a Set `{ "$set": [...] }`, both sorted by canonical text, so
 *     insertion order never reaches a hash;
 *   - a Date, a function, a bigint or a symbol THROWS: each is either non-deterministic or not serialisable, and
 *     the right answer is a named exclusion in the caller, never a silent `null`.
 *
 *  DIGEST: sha256 of the canonical text of the whole analysis (`hash`) plus one short hash per FIELD. A field is a
 *  top-level key, and for the two big containers (`report`, `graph`) one level down (`report.edges`,
 *  `graph.nodes`), so a failing run says "abzan-defenders: report.cards moved" and not just "moved". */
import { createHash } from "node:crypto";

export const FLOAT_DECIMALS = 6;
export const FORMAT = 1;
/** Containers whose keys are digested one level down. */
const SPLIT = new Set(["report", "graph"]);

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export function canonicalize(value: unknown, path = "$"): unknown {
  if (value === null) return null;
  switch (typeof value) {
    case "string": case "boolean": return value;
    case "number":
      if (Number.isNaN(value)) return "NaN";
      if (!Number.isFinite(value)) return value > 0 ? "Infinity" : "-Infinity";
      if (Number.isInteger(value)) return value === 0 ? 0 : value;
      { const r = Number(value.toFixed(FLOAT_DECIMALS)); return r === 0 ? 0 : r; }
    case "undefined": return null;
    case "object": break;
    default: throw new Error(`frozen-snapshot: ${typeof value} at ${path} cannot be canonicalised; exclude it by name`);
  }
  if (value instanceof Date) throw new Error(`frozen-snapshot: a Date at ${path} is non-deterministic; exclude it by name`);
  if (Array.isArray(value)) return value.map((v, i) => canonicalize(v, `${path}[${i}]`));
  if (value instanceof Map) {
    const entries = [...value.entries()].map(([k, v]) => [canonicalize(k, `${path}.<key>`), canonicalize(v, `${path}.<value>`)] as const);
    return { $map: entries.sort((a, b) => cmp(JSON.stringify(a[0]), JSON.stringify(b[0]))) };
  }
  if (value instanceof Set) return { $set: [...value].map((v) => canonicalize(v, `${path}.<member>`)).sort((a, b) => cmp(JSON.stringify(a), JSON.stringify(b))) };
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(value as object).sort(cmp)) {
    const v = (value as Record<string, unknown>)[k];
    if (v !== undefined) out[k] = canonicalize(v, `${path}.${k}`);
  }
  return out;
}

export const canonicalText = (value: unknown): string => JSON.stringify(canonicalize(value));
const sha = (s: string, n: number): string => createHash("sha256").update(s).digest("hex").slice(0, n);

export interface DeckDigest {
  /** First 16 hex of sha256 over the canonical text of the whole analysis. */
  hash: string;
  /** Field path -> first 10 hex of sha256 over that field's canonical text. */
  fields: Record<string, string>;
}

export function digestOf(analysis: unknown): DeckDigest {
  const whole = canonicalize(analysis) as Record<string, unknown>;
  const fields: Record<string, string> = {};
  for (const k of Object.keys(whole).sort(cmp)) {
    const v = whole[k];
    if (SPLIT.has(k) && v !== null && typeof v === "object" && !Array.isArray(v)) {
      for (const sub of Object.keys(v as object).sort(cmp)) fields[`${k}.${sub}`] = sha(JSON.stringify((v as Record<string, unknown>)[sub]), 10);
    } else fields[k] = sha(JSON.stringify(v), 10);
  }
  return { hash: sha(JSON.stringify(whole), 16), fields };
}

export interface Snapshot {
  format: number;
  floatDecimals: number;
  /** What the run was fixed to, so a reader knows what the hashes mean. Informational: not diffed. */
  fixed: Record<string, string | number>;
  /** Deck id -> digest. */
  decks: Record<string, DeckDigest>;
}

export interface FieldMove { deck: string; field: string; was: string | null; now: string | null }
export interface SnapshotDiff {
  moved: FieldMove[];
  /** Decks with a changed hash. */
  movedDecks: string[];
  added: string[];
  removed: string[];
}

/** `banked` is the truth, `now` is today. Every change in either direction counts. */
export function diffSnapshots(now: Record<string, DeckDigest>, banked: Record<string, DeckDigest>): SnapshotDiff {
  const moved: FieldMove[] = [], movedDecks: string[] = [];
  const added = Object.keys(now).filter((d) => !(d in banked)).sort(cmp);
  const removed = Object.keys(banked).filter((d) => !(d in now)).sort(cmp);
  for (const deck of Object.keys(now).filter((d) => d in banked).sort(cmp)) {
    const a = now[deck]!, b = banked[deck]!;
    if (a.hash === b.hash) continue;
    movedDecks.push(deck);
    for (const field of [...new Set([...Object.keys(a.fields), ...Object.keys(b.fields)])].sort(cmp)) {
      if (a.fields[field] !== b.fields[field]) moved.push({ deck, field, was: b.fields[field] ?? null, now: a.fields[field] ?? null });
    }
  }
  return { moved, movedDecks, added, removed };
}

export const changed = (d: SnapshotDiff): boolean => d.moved.length + d.movedDecks.length + d.added.length + d.removed.length > 0;

/** One deck per line, so a move is a one-line git diff, with the header first. */
export function serialiseSnapshot(s: Snapshot): string {
  const decks = Object.keys(s.decks).sort(cmp).map((d) => `${JSON.stringify(d)}: ${JSON.stringify({ hash: s.decks[d]!.hash, fields: Object.fromEntries(Object.keys(s.decks[d]!.fields).sort(cmp).map((k) => [k, s.decks[d]!.fields[k]])) })}`);
  return `{\n"format": ${s.format},\n"floatDecimals": ${s.floatDecimals},\n"fixed": ${JSON.stringify(s.fixed)},\n"decks": {\n${decks.join(",\n")}\n}\n}\n`;
}

/** The lines a failing run prints: each deck, then each field of it that moved. */
export function formatDiff(d: SnapshotDiff, max = Number(process.env.FROZEN_DIFF_MAX ?? 40)): string[] {
  const lines: string[] = [];
  for (const deck of d.movedDecks) {
    const fs = d.moved.filter((m) => m.deck === deck);
    lines.push(`${deck}: ${fs.length} field(s) moved`);
    for (const m of fs) lines.push(`    ${m.field}  ${m.was ?? "(absent)"} -> ${m.now ?? "(absent)"}`);
  }
  for (const a of d.added) lines.push(`${a}: NEW deck, not in the snapshot`);
  for (const r of d.removed) lines.push(`${r}: in the snapshot, not run now`);
  return lines.length > max ? [...lines.slice(0, max), `... (+${lines.length - max} more lines)`] : lines;
}
