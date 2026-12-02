/** BLOCK 2 OF A CARD PAGE (#1910), "Commanders it has an edge with", and the tie-break every rebuilt page lists pairs by.
 *
 *  A LEAF: it imports nothing but types, so the Pages Function and the browser can both import it as a value (a Function's tsconfig has no node types, and
 *  `matrix-store.ts` imports `partners-core.ts`). `MatrixGroup` is `matrix-store.ts`'s, restated here as a shape; `positionsOf` there is the same decode, and a
 *  test holds the two equal.
 *
 *  THE TIE-BREAK, total and stated, wherever a rebuilt page lists pairs:
 *   1. edge count, descending;
 *   2. specificity, descending (a matrix cell: the MAXIMUM over its tags of `1 / ln(n(tag) + 1)`, n the tag's entry in the name index's `pairTagCells`, an unseen
 *      tag counting as 1; a card-to-card row keeps `specificity` of its event key in `partners-core.ts`);
 *   3. name-index position, ascending. The index is sorted by degree, then name, so this IS degree then name, two integers compared and no collation;
 *   4. never iteration order. */

/** `[F codes, R codes, first position, ...gaps]`, as `matrix-store.ts` stores a group. */
export type CellGroup = readonly [readonly number[], readonly number[], number, ...number[]];

/** How many commanders the block shows. */
export const COMMANDER_ROWS = 20;

/** A group's positions, back from gaps. */
export const groupPositions = (g: CellGroup): number[] => {
  const out: number[] = [];
  let at = 0;
  for (let i = 2; i < g.length; i++) { at += g[i] as number; out.push(at); }
  return out;
};

/** ONE TAG'S SPECIFICITY: `1 / ln(n + 1)`, n the tag's own-identity cell count. A tag the table does not hold counts as 1 (the floor `specificity` keeps for an
 *  unseen key); so does a tag with 0 cells, since `1 / ln(1)` is infinite and would put it ahead of everything. */
export const tagSpecificity = (code: number, tagCells: readonly number[]): number => 1 / Math.log(Math.max(tagCells[code] ?? 1, 1) + 1);

/** A CELL'S SPECIFICITY: the most specific of its tags. */
export const cellSpecificity = (codes: Iterable<number>, tagCells: readonly number[]): number => {
  let best = 0;
  for (const c of codes) best = Math.max(best, tagSpecificity(c, tagCells));
  return best;
};

/** What the tie-break reads of a pair. `pos` is the name-index position of the thing listed. */
export interface Tied { edges: number; spec: number; pos: number }

/** THE COMPARATOR. Total over distinct positions: two pairs equal in count and specificity are told apart by position, never by the order they arrived in. */
export const byTieBreak = (a: Tied, b: Tied): number => b.edges - a.edges || b.spec - a.spec || a.pos - b.pos;

/** One commander row: `pos` is the commander's name-index position. */
export type CommanderRow = Tied;
/** BLOCK 2's DATA ON A RECORD (`CardPageRecord.cmd`): the true total, and the first 20 as `[name, slug, edge count]` in the tie-break's order. `{ n: 0, r: [] }` on a card
 *  with no cell; ABSENT on an artifact built before the matrix, where the block is hidden (a "no commander" there would be a claim the build never made). */
export interface CommandersWire { n: number; r: [name: string, slug: string, edges: number][] }

export interface CommanderBlock {
  /** The true total: commanders with a cell inside their own identity. */
  n: number;
  /** The first `limit` of them, in tie-break order. */
  rows: CommanderRow[];
}

/** THE COMMANDERS A CARD HAS AN EDGE WITH, from its own `mxc` (the matrix transpose).
 *
 *  ONLY COMMANDERS WHOSE OWN COLOUR IDENTITY CONTAINS THE CARD. A commander that reaches the card through a partner or a chosen colour belongs to the commander
 *  page's `?with=` / `&color=` view. The card is never its own commander. An edge is a distinct reason tag of the cell, F and R together. */
export function commanderBlock(
  groups: readonly CellGroup[] | undefined, card: { pos: number; identity: readonly string[] },
  identityOf: (pos: number) => readonly string[] | undefined, tagCells: readonly number[], limit: number = COMMANDER_ROWS,
): CommanderBlock {
  const rows: CommanderRow[] = [];
  const cardColours = card.identity;
  for (const g of groups ?? []) {
    const codes = new Set<number>([...g[0], ...g[1]]);
    if (codes.size === 0) continue;
    const spec = cellSpecificity(codes, tagCells);
    for (const pos of groupPositions(g)) {
      if (pos === card.pos) continue;
      const own = identityOf(pos);
      if (!own || !cardColours.every((c) => own.includes(c))) continue;
      rows.push({ pos, edges: codes.size, spec });
    }
  }
  rows.sort(byTieBreak);
  return { n: rows.length, rows: rows.slice(0, limit) };
}

/** THE RECORD'S FIELD: `commanderBlock`'s rows as `[name, slug, edges]`. `at` is the name-index entry of a position (the build's own index). */
export function commandersWire(block: CommanderBlock, at: (pos: number) => { name: string; slug: string }): CommandersWire {
  return { n: block.n, r: block.rows.map((r): [string, string, number] => { const e = at(r.pos); return [e.name, e.slug, r.edges]; }) };
}

/** THE COMMANDERS, AS THE EDGE AND THE BROWSER READ THEM (`commanders.json`, written by `build-static`): every commander's name-index position, name, slug and colour identity (WUBRG
 *  letters, `""` for colourless), and `pairTagCells`. Small (3,791 commanders, ~97 kB gzip-6), so the edge fetches it beside the shard and the shard holds no block-2 bytes. */
export interface CommanderTable { tagCells: readonly number[]; commanders: readonly (readonly [pos: number, name: string, slug: string, identity: string])[] }

/** The table from the name index's own rows (the browser has them; the build writes the same rows out). */
export const tableOf = (index: readonly { name: string; slug: string; identity: readonly string[]; commander: boolean }[], tagCells: readonly number[]): CommanderTable => ({
  tagCells, commanders: index.flatMap((e, pos) => (e.commander ? [[pos, e.name, e.slug, e.identity.join("")] as const] : [])),
});

const prepared = new WeakMap<CommanderTable, { byPos: Map<number, readonly [number, string, string, string]>; posOfSlug: Map<string, number> }>();
const prepare = (t: CommanderTable) => {
  let p = prepared.get(t);
  if (!p) { p = { byPos: new Map(t.commanders.map((c) => [c[0], c] as const)), posOfSlug: new Map(t.commanders.map((c) => [c[2], c[0]] as const)) }; prepared.set(t, p); }
  return p;
};

/** BLOCK 2 FROM A CARD'S `mxc`, the one function the Function and the browser both call. `slug` is the card's own, so a commander is never listed on its own page (its position is
 *  the table's, or `-1` for a card that is no commander and so cannot be in the transpose's commanders). `undefined` `groups` is a card with no cell: `{ n: 0, r: [] }`. */
export function commandersOf(groups: readonly CellGroup[] | undefined, card: { slug: string; identity: readonly string[] }, table: CommanderTable, limit: number = COMMANDER_ROWS): CommandersWire {
  const { byPos, posOfSlug } = prepare(table);
  const block = commanderBlock(groups, { pos: posOfSlug.get(card.slug) ?? -1, identity: card.identity }, (p) => byPos.get(p)?.[3].split("").filter(Boolean), table.tagCells, limit);
  return commandersWire(block, (p) => { const c = byPos.get(p)!; return { name: c[1], slug: c[2] }; });
}
