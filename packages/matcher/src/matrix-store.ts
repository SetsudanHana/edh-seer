import { byCodeUnit, matrixColumns, matrixCommanders, matrixRow } from "./matrix-oracle.js";
import { reachIdentitiesOf } from "./partners-core.js";
import type { MatrixCell } from "./matrix-oracle.js";
import type { DeckCard, Hierarchy } from "./types.js";

/** THE MATRIX AS THE STATIC BUILD STORES IT (#1903). The cells are `matrixRow`'s (#1901), unchanged: this file only encodes them.
 *  Pure: no Mongo, no fs, no worker, so a test reads it. Positions are NAME-INDEX positions (what `sim`, `pi` and the event lists use). */

/** `[F codes, R codes, first position, ...gaps]`; positions ascending, stored as gaps. Codes index `pairTags` in `name-index.json`. */
export type MatrixGroup = [number[], number[], number, ...number[]];

/** One (F, R) of a row with the positions that carry it, still in tag strings. What a worker sends back: a row has few distinct
 *  groups and thousands of cells, so the strings cross the thread once per group. `at` ascending. */
export interface StrGroup {
  f: string[]; r: string[]; at: number[];
  /** How many of `at` are cards inside the commander's OWN identity (#1906): the cells #1905 stored. `pairTagCells` counts those. */
  own: number;
}
export interface RowGroups {
  /** The commander's name-index position. */
  c: number;
  groups: StrGroup[];
  /** Identity-legal columns asked, empty cells included. */
  legal: number;
  /** Non-empty cells, the union row's. */
  cells: number;
  /** Of those, the cells inside the commander's own identity. */
  ownCells: number;
}

/** A row, grouped: cells with the same (F, R) share a group. `posOf` throws on a name the index does not hold (a silent skip would be a wrong answer).
 *  The row is the commander's UNION row (#1906): `commanders` is every commander once (`matrixScope`), the pool its partners are found in. */
export function rowGroups(commander: DeckCard, columns: readonly DeckCard[], h: Hierarchy, posOf: (name: string) => number, commanders: readonly DeckCard[]): RowGroups {
  const row = matrixRow(commander, columns, h, reachIdentitiesOf(commander, commanders));
  const by = new Map<string, StrGroup>();
  row.cells.forEach(([card, f, r], i) => {
    const key = JSON.stringify([f, r]);
    let g = by.get(key);
    if (!g) { g = { f, r, at: [], own: 0 }; by.set(key, g); }
    g.at.push(posOf(card));
    if (row.inOwn[i]) g.own++;
  });
  for (const g of by.values()) g.at.sort((a, b) => a - b);
  return { c: posOf(row.c), groups: [...by.values()], legal: row.legal, cells: row.cells.length, ownCells: row.inOwn.filter(Boolean).length };
}

/** THE IN-THREAD ROWS (`--workers 1`, and the tests): every commander in `commanders` against `columns`. */
export const rowsInThread = (commanders: readonly DeckCard[], columns: readonly DeckCard[], h: Hierarchy, posOf: (name: string) => number): RowGroups[] =>
  commanders.map((c) => rowGroups(c, columns, h, posOf, commanders));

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
  /** Per code: own-identity matrix cells carrying the tag (a cell counts once whether the tag is in F, in R or in both). Own identity, not the union: the figure #1905 shipped. */
  tagCells: number[];
  /** Commander position -> its row. A commander with no non-empty cell has no entry. */
  mx: Map<number, MatrixGroup[]>;
  /** Card position -> the transpose. F and R keep the commander's point of view. A card in no non-empty cell has no entry. */
  mxc: Map<number, MatrixGroup[]>;
  /** Non-empty cells, the union rows'. */
  cells: number;
  /** Of those, the cells inside the commander's own identity. */
  ownCells: number;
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
  let cells = 0, ownCells = 0;
  for (const row of rows) {
    if (mx.has(row.c)) throw new Error(`matrix: commander position ${row.c} has two rows`);
    const own = row.groups.map((g) => ({ f: codes(g.f), r: codes(g.r), at: g.at, own: g.own }));
    if (own.length > 0) mx.set(row.c, encodeGroups(own));
    for (const g of own) {
      cells += g.at.length;
      ownCells += g.own;
      for (const t of new Set([...g.f, ...g.r])) tagCells[t]! += g.own;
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
  return { tags, tagCells, mx, mxc, cells, ownCells };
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

/** THE READERS (#1906). A row stores the UNION of every identity its commander can reach; nothing is stored per pair. A reader is given the
 *  ACTUAL identity -- the commander's own, own plus a partner's, plus the `&color=` choice -- and keeps the cells whose card sits inside it.
 *  Pure, like the decoders: the caller supplies the name index (`NameIndexEntry` fits) and the tag table. */
export interface IndexedCard { name: string; identity: readonly string[] }
/** One cell's reasons as a part of a card's answer. */
export interface CellParts { f: string[]; r: string[] }
/** One card and one part per asked commander, in the order asked; `null` where that commander has no cell for it. The parts are NOT merged:
 *  for a `?with=` pair (A, B) the edge count is count(A, x) + count(B, x), each read from its own part. */
export interface RowCell { card: string; parts: (CellParts | null)[] }

const within = (id: readonly string[], identity: ReadonlySet<string>): boolean => id.every((c) => identity.has(c));
const tagList = (codes: readonly number[], tags: readonly string[]): string[] => codes.map((c) => tags[c]!).sort(byCodeUnit);

/** The cells of one commander (`sides.length` 1) or of a pair, restricted to cards inside `identity`, in card-name order. A commander of `sides` is never a
 *  card of its own deck, so it is dropped from the other's row. `sides[i].mx` is that commander's stored `mx`. */
export function readRows(sides: readonly { pos: number; mx: readonly MatrixGroup[] | undefined }[], tags: readonly string[], index: readonly IndexedCard[], identity: readonly string[]): RowCell[] {
  const inside = new Set(identity);
  const commanders = new Set(sides.map((s) => s.pos));
  const by = new Map<number, (CellParts | null)[]>();
  sides.forEach((side, i) => {
    for (const g of side.mx ?? []) {
      const f = tagList(g[0], tags);
      const r = tagList(g[1], tags);
      for (const p of positionsOf(g)) {
        if (commanders.has(p) || !within(index[p]!.identity, inside)) continue;
        let parts = by.get(p);
        if (!parts) { parts = sides.map(() => null); by.set(p, parts); }
        parts[i] = { f: [...f], r: [...r] };
      }
    }
  });
  return [...by].map(([p, parts]) => ({ card: index[p]!.name, parts })).sort((a, b) => byCodeUnit(a.card, b.card));
}

/** ONE CARD'S VIEW, from its own `mxc`: per commander asked (in the order given) the cell, or `null`. A card outside `identity` has no cell for anyone, the
 *  same filter `readRows` applies from the other side, and so has a card that IS one of the asked commanders (`card` is its position): a commander is never a
 *  card of its own deck, and `readRows` drops it the same way. `cardIdentity` is the card's own identity (its name-index entry's). */
export function readCardCells(groups: readonly MatrixGroup[] | undefined, card: number, cardIdentity: readonly string[], identity: readonly string[], commanders: readonly number[], tags: readonly string[]): (CellParts | null)[] {
  const out: (CellParts | null)[] = commanders.map(() => null);
  if (commanders.includes(card) || !within(cardIdentity, new Set(identity))) return out;
  for (const g of groups ?? []) {
    const at = positionsOf(g);
    commanders.forEach((c, i) => { if (at.includes(c)) out[i] = { f: tagList(g[0], tags), r: tagList(g[1], tags) }; });
  }
  return out;
}

/** `decodeMxcFor`, kept to the actual identity: every card whose own identity is inside it, with that commander's cell. */
export function readMxcFor(commander: number, mxc: ReadonlyMap<number, readonly MatrixGroup[]>, tags: readonly string[], index: readonly IndexedCard[], identity: readonly string[]): MatrixCell[] {
  const cells: MatrixCell[] = [];
  for (const [card, groups] of mxc) {
    const [part] = readCardCells(groups, card, index[card]!.identity, identity, [commander], tags);
    if (part) cells.push([index[card]!.name, part.f, part.r]);
  }
  return cells.sort((a, b) => byCodeUnit(a[0], b[0]));
}

/** What `actualIdentity` needs to know of one commander: the name-index entry's `identity` and `commander`, and the record's `choosesColour` and `pairsWith`. */
export interface CommanderSide {
  slug: string;
  identity: readonly string[];
  commander: boolean;
  choosesColour?: boolean;
  pairsWith?: readonly { slug: string; choosesColour?: boolean }[];
}

const WUBRG = ["W", "U", "B", "R", "G"];

/** THE IDENTITY A DECK PLAYS IN: the commanders' own, plus the colour `&color=` chose. Sorted WUBRG. REJECTS WITH `null` RATHER THAN WIDENS: a slug that is no commander,
 *  a pair the first commander's `pairsWith` does not license (the check `CommanderPage` makes), more than two commanders, a colour that is not one of WUBRG, and a
 *  colour when neither commander (nor the pairing entry) chooses one. */
export function actualIdentity(sides: readonly CommanderSide[], chosen?: string): string[] | null {
  if (sides.length < 1 || sides.length > 2 || sides.some((s) => !s.commander)) return null;
  const [a, b] = sides as [CommanderSide, CommanderSide | undefined];
  const entry = b ? a.pairsWith?.find((p) => p.slug === b.slug) : undefined;
  if (b && !entry) return null;
  if (chosen !== undefined) {
    if (!WUBRG.includes(chosen)) return null;
    if (!(a.choosesColour === true || entry?.choosesColour === true || b?.choosesColour === true)) return null;
  }
  const all = new Set([...sides.flatMap((s) => s.identity), ...(chosen ? [chosen] : [])]);
  return WUBRG.filter((c) => all.has(c));
}

/** The columns and rows the build asks about, from the build's own cards. */
export const matrixScope = (cards: readonly DeckCard[]): { columns: DeckCard[]; commanders: DeckCard[] } =>
  ({ columns: matrixColumns(cards), commanders: matrixCommanders(cards) });
