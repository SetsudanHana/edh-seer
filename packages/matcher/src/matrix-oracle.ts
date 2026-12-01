import { directedReasons, meldReason } from "./edges.js";
import { commanderPlayable, isCommander, isSubstantive, reachIdentitiesOf } from "./partners-core.js";
import type { DeckCard, Hierarchy } from "./types.js";

/** THE BRUTE-FORCE REFERENCE MATRIX (#1901): for a commander c and every card x its deck could hold, the
 *  verified reasons both ways. No budget and no index decides who is asked: every identity-legal pair
 *  is put to `directedReasons` twice, so a later build can be held to this byte for byte.
 *
 *  A VERIFIED REASON is one `Reason` from `directedReasons(a, b, h, { tokensMediate: false })` -- the
 *  options the partner build calls it with -- or from `meldReason`. A key match, a candidate set or a
 *  static class is not a reason. */

/** One cell: F = what the commander does for the card (plus the meld), R = what the card does for the commander. */
export type MatrixCell = readonly [card: string, forward: string[], reverse: string[]];
export interface MatrixRow {
  c: string;
  cells: MatrixCell[];
  /** Cards asked about (identity-legal columns), empty cells included. */
  legal: number;
  /** Per cell, in `cells` order: is the card inside the commander's OWN identity (#1906)? What the own-identity row of #1901 held. */
  inOwn: boolean[];
}

/** UTF-16 code unit order, which is what `Array.prototype.sort` with no comparator and `<` both give. */
export const byCodeUnit = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** A reason's tag as the matrix writes it: a graveyard-scaling `scales:` reason is told from the board-scaling one. */
export const reasonTag = (r: { tag: string; scaling?: string }): string =>
  r.scaling === "per-graveyard" && r.tag.startsWith("scales:") ? `${r.tag}~gy` : r.tag;

const tagsOf = (rs: readonly { tag: string; scaling?: string }[]): string[] => [...new Set(rs.map(reasonTag))].sort(byCodeUnit);

/** THE COLUMNS: one card per name that a commander deck can play, in code-unit name order whatever order the input came in.
 *  A NAME HELD BY TWO DOCUMENTS THROWS. The partner build keeps the first `isSubstantive` document in input order, which a matrix
 *  that must not depend on that order cannot copy; the build filters such a card out before it gets here (hasPage), and no name is
 *  duplicated in the corpus today. A silent pick would be a wrong answer. */
export function matrixColumns(cards: readonly DeckCard[]): DeckCard[] {
  return uniqueByName(cards.filter(isSubstantive), "card").filter(commanderPlayable).sort((a, b) => byCodeUnit(a.card.name, b.card.name));
}

/** THE ROWS: every commander, once per name, in code-unit name order. A duplicate name throws, as in `matrixColumns`. */
export function matrixCommanders(cards: readonly DeckCard[]): DeckCard[] {
  return uniqueByName(cards.filter((d) => isSubstantive(d) && isCommander(d)), "commander").sort((a, b) => byCodeUnit(a.card.name, b.card.name));
}

function uniqueByName(cards: readonly DeckCard[], what: string): DeckCard[] {
  const seen = new Set<string>();
  for (const d of cards) {
    if (seen.has(d.card.name)) throw new Error(`matrix oracle: two ${what} documents are named "${d.card.name}"; the partner build keeps the first by input order, so the matrix will not pick one`);
    seen.add(d.card.name);
  }
  return [...cards];
}

const inside = (id: readonly string[], within: ReadonlySet<string>): boolean => id.every((x) => within.has(x));

/** One commander's row against prepared `columns` (see `matrixColumns`). `identities` are the identities the row covers (#1906, `reachIdentitiesOf`: the
 *  commander's own and each one a partner or a chosen colour can reach): a column is in the row iff its identity is inside AT LEAST ONE of them. A cell is a pair's cell whatever the identity:
 *  the same (commander, card) gives the same reasons in the own-identity row and in the union row, so a reader may filter the union down. */
export function matrixRow(commander: DeckCard, columns: readonly DeckCard[], h: Hierarchy, identities: readonly (readonly string[])[]): MatrixRow {
  const covered = identities.map((i) => new Set(i));
  const own = new Set(commander.card.colorIdentity ?? []);
  const cells: MatrixCell[] = [];
  const inOwn: boolean[] = [];
  let legal = 0;
  for (const x of columns) {
    if (x.card.name === commander.card.name || !covered.some((c) => inside(x.card.colorIdentity ?? [], c))) continue;
    legal++;
    const f = tagsOf([...directedReasons(commander, x, h, { tokensMediate: false }), ...meldReason(commander, x)]);
    const r = tagsOf(directedReasons(x, commander, h, { tokensMediate: false }));
    if (f.length > 0 || r.length > 0) { cells.push([x.card.name, f, r]); inOwn.push(inside(x.card.colorIdentity ?? [], own)); }
  }
  return { c: commander.card.name, cells, legal, inOwn };
}

/** The matrix of `commanders` (in the order given) over `cards`, one UNION row each (#1906). Independent of the order of `cards`. The partners a
 *  commander may pair with are looked for among EVERY commander of `cards`, not only the ones asked about. */
export function matrixOracle(commanders: readonly DeckCard[], cards: readonly DeckCard[], h: Hierarchy): MatrixRow[] {
  const columns = matrixColumns(cards);
  const pool = matrixCommanders(cards);
  return commanders.map((c) => matrixRow(c, columns, h, reachIdentitiesOf(c, pool)));
}

/** A row's line, with no newline: `{"c":...,"cells":[[card,[F],[R]],...]}`. Cells are already in card-name order. */
export const matrixLine = (row: Pick<MatrixRow, "c" | "cells">): string => JSON.stringify({ c: row.c, cells: row.cells });

/** The file: lines joined by `\n`, no BOM, no trailing newline. */
export const matrixFile = (rows: readonly Pick<MatrixRow, "c" | "cells">[]): string => rows.map(matrixLine).join("\n");
