import { byCodeUnit, matrixColumns, matrixCommanders, matrixRow } from "./matrix-oracle.js";
import type { MatrixCell } from "./matrix-oracle.js";
import type { DeckCard, Hierarchy } from "./types.js";

/** THE MATRIX AS THE STATIC BUILD STORES IT (#1903). The cells are `matrixRow`'s (#1901), unchanged: this file only encodes them.
 *  Pure: no Mongo, no fs, no worker, so a test reads it. Positions are NAME-INDEX positions (what `sim`, `pi` and the event lists use). */

/** `[F codes, R codes, first position, ...gaps]`; positions ascending, stored as gaps. Codes index `pairTags` in `name-index.json`. */
export type MatrixGroup = [number[], number[], number, ...number[]];

/** One (F, R) of a row with the positions that carry it, still in tag strings. What a worker sends back: a row has few distinct
 *  groups and thousands of cells, so the strings cross the thread once per group. `at` ascending. */
export interface StrGroup { f: string[]; r: string[]; at: number[] }
export interface RowGroups {
  /** The commander's name-index position. */
  c: number;
  groups: StrGroup[];
  /** Identity-legal columns asked, empty cells included. */
  legal: number;
  /** Non-empty cells. */
  cells: number;
}

/** A row, grouped: cells with the same (F, R) share a group. `posOf` throws on a name the index does not hold (a silent skip would be a wrong answer). */
export function rowGroups(commander: DeckCard, columns: readonly DeckCard[], h: Hierarchy, posOf: (name: string) => number): RowGroups {
  const row = matrixRow(commander, columns, h);
  const by = new Map<string, StrGroup>();
  for (const [card, f, r] of row.cells) {
    const key = JSON.stringify([f, r]);
    let g = by.get(key);
    if (!g) { g = { f, r, at: [] }; by.set(key, g); }
    g.at.push(posOf(card));
  }
  for (const g of by.values()) g.at.sort((a, b) => a - b);
  return { c: posOf(row.c), groups: [...by.values()], legal: row.legal, cells: row.cells.length };
}

/** THE IN-THREAD ROWS (`--workers 1`, and the tests): every commander in `commanders` against `columns`. */
export const rowsInThread = (commanders: readonly DeckCard[], columns: readonly DeckCard[], h: Hierarchy, posOf: (name: string) => number): RowGroups[] =>
  commanders.map((c) => rowGroups(c, columns, h, posOf));

/** Lexicographic by element, then by length. */
const cmpList = (a: readonly number[], b: readonly number[]): number => {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return a[i]! - b[i]!;
  return a.length - b.length;
};

/** THE CANONICAL ENCODING of a set of groups: merged by (F, R), codes ascending, groups by F then R, positions ascending as gaps. */
export function encodeGroups(groups: readonly { f: readonly number[]; r: readonly number[]; at: readonly number[] }[]): MatrixGroup[] {
  const merged = new Map<string, { f: number[]; r: number[]; at: number[] }>();
  for (const g of groups) {
    const f = [...g.f].sort((a, b) => a - b);
    const r = [...g.r].sort((a, b) => a - b);
    const key = `${f.join(",")}|${r.join(",")}`;
    const m = merged.get(key);
    if (m) m.at.push(...g.at); else merged.set(key, { f, r, at: [...g.at] });
  }
  return [...merged.values()].sort((a, b) => cmpList(a.f, b.f) || cmpList(a.r, b.r)).map((g) => {
    g.at.sort((a, b) => a - b);
    const gaps = g.at.map((p, i) => (i === 0 ? p : p - g.at[i - 1]!));
    return [g.f, g.r, gaps[0]!, ...gaps.slice(1)] as MatrixGroup;
  });
}

/** A group's positions, back from gaps. */
export const positionsOf = (g: MatrixGroup): number[] => {
  const out: number[] = [];
  let at = 0;
  for (let i = 2; i < g.length; i++) { at += g[i] as number; out.push(at); }
  return out;
};

export interface MatrixStore {
  /** `pairTags` with the matrix's tags appended: every code a `pi` entry already holds keeps its number. */
  tags: string[];
  /** Per code: own-identity matrix cells carrying the tag (a cell counts once whether the tag is in F, in R or in both). */
  tagCells: number[];
  /** Commander position -> its row. A commander with no non-empty cell has no entry. */
  mx: Map<number, MatrixGroup[]>;
  /** Card position -> the transpose. F and R keep the commander's point of view. A card in no non-empty cell has no entry. */
  mxc: Map<number, MatrixGroup[]>;
  /** Non-empty cells. */
  cells: number;
}

/** THE ENCODING OF EVERY ROW. Independent of the order of `rows`: the tags the matrix adds are appended in code-unit order, and every
 *  list is sorted. `existing` is the table `pi` interned; it is never reordered.
 *
 *  CEILING: independent of worker count and of row order, but NOT of corpus order. `existing` is `pi`'s table, interned first-seen in the
 *  build's card order (`store.cards.find({})`, unsorted), so a corpus restored in another natural order can give the same content under
 *  different codes and a new version hash. Decoded content is order-independent (tested); the code numbers are not. Pre-existing in `pi`;
 *  sorting the `pi` table would renumber every shipped code, so it is left for its own change. */
export function assembleMatrix(rows: readonly RowGroups[], existing: readonly string[]): MatrixStore {
  const tags = [...existing];
  const code = new Map(tags.map((t, i) => [t, i] as const));
  const fresh = new Set<string>();
  for (const row of rows) for (const g of row.groups) for (const t of [...g.f, ...g.r]) if (!code.has(t)) fresh.add(t);
  for (const t of [...fresh].sort(byCodeUnit)) { code.set(t, tags.length); tags.push(t); }
  const codes = (ts: readonly string[]): number[] => ts.map((t) => code.get(t)!).sort((a, b) => a - b);

  const tagCells = new Array<number>(tags.length).fill(0);
  const mx = new Map<number, MatrixGroup[]>();
  const byCard = new Map<number, Map<string, { f: number[]; r: number[]; at: number[] }>>();
  let cells = 0;
  for (const row of rows) {
    if (mx.has(row.c)) throw new Error(`matrix: commander position ${row.c} has two rows`);
    const own = row.groups.map((g) => ({ f: codes(g.f), r: codes(g.r), at: g.at }));
    if (own.length > 0) mx.set(row.c, encodeGroups(own));
    for (const g of own) {
      cells += g.at.length;
      for (const t of new Set([...g.f, ...g.r])) tagCells[t]! += g.at.length;
      const key = `${g.f.join(",")}|${g.r.join(",")}`;
      for (const p of g.at) {
        let m = byCard.get(p);
        if (!m) { m = new Map(); byCard.set(p, m); }
        let e = m.get(key);
        if (!e) { e = { f: g.f, r: g.r, at: [] }; m.set(key, e); }
        e.at.push(row.c);
      }
    }
  }
  const mxc = new Map<number, MatrixGroup[]>();
  for (const [p, m] of byCard) mxc.set(p, encodeGroups([...m.values()]));
  return { tags, tagCells, mx, mxc, cells };
}

/** THE RECORD FIELDS. `mx` and `mxc` are absent on a record with no non-empty cell, and a commander-banned page-only record is never
 *  in `index`, so it gets neither. `get` finds a record from the name-index entry. */
export function attachMatrix<E extends { slug: string }, R extends { mx?: MatrixGroup[]; mxc?: MatrixGroup[] }>(
  store: MatrixStore, index: readonly E[], get: (e: E) => R | undefined,
): { mx: number; mxc: number } {
  let mx = 0, mxc = 0;
  index.forEach((e, pos) => {
    const rec = get(e);
    if (!rec) return;
    const a = store.mx.get(pos);
    const b = store.mxc.get(pos);
    if (a) { rec.mx = a; mx++; }
    if (b) { rec.mxc = b; mxc++; }
  });
  for (const p of [...store.mx.keys(), ...store.mxc.keys()]) if (p >= index.length) throw new Error(`matrix: position ${p} is not in the name index`);
  return { mx, mxc };
}

/** DECODE `mx` BACK TO #1901's CELLS (name order, tag lists in code-unit order). */
export function decodeMx(groups: readonly MatrixGroup[] | undefined, tags: readonly string[], nameAt: (pos: number) => string): MatrixCell[] {
  const cells: MatrixCell[] = [];
  for (const g of groups ?? []) {
    const f = g[0].map((c) => tags[c]!).sort(byCodeUnit);
    const r = g[1].map((c) => tags[c]!).sort(byCodeUnit);
    for (const p of positionsOf(g)) cells.push([nameAt(p), [...f], [...r]]);
  }
  return cells.sort((a, b) => byCodeUnit(a[0], b[0]));
}

/** DECODE `mxc`, RE-ASSEMBLED PER COMMANDER: every card's transpose, the groups that name `commander`, as that commander's cells. */
export function decodeMxcFor(commander: number, mxc: ReadonlyMap<number, readonly MatrixGroup[]>, tags: readonly string[], nameAt: (pos: number) => string): MatrixCell[] {
  const cells: MatrixCell[] = [];
  for (const [card, groups] of mxc) {
    for (const g of groups) {
      if (!positionsOf(g).includes(commander)) continue;
      cells.push([nameAt(card), g[0].map((c) => tags[c]!).sort(byCodeUnit), g[1].map((c) => tags[c]!).sort(byCodeUnit)]);
    }
  }
  return cells.sort((a, b) => byCodeUnit(a[0], b[0]));
}

/** The columns and rows the build asks about, from the build's own cards. */
export const matrixScope = (cards: readonly DeckCard[]): { columns: DeckCard[]; commanders: DeckCard[] } =>
  ({ columns: matrixColumns(cards), commanders: matrixCommanders(cards) });
