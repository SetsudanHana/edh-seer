/** THE UNITS-READ SHARE RATCHET'S ARITHMETIC (CF1 task 4, #1993). No Mongo, no I/O: `units-read.ts` measures, this file counts and compares. A unit is READ when its residue check (`Unit.read`, tagger `derive/residue.ts`)
 *  found nothing printed that the unit does not carry as structure. The share moves with the CF steps (CF2 links, CF3 limits and keywords, ...), as `engine-handled.json` moves with the engine units: the two snapshots are separate files. */
export interface ReadCounts { cards: number; cardsComplete: number; units: number; complete: number }
export type Source = "grammar" | "model";
export interface Population { all: ReadCounts; grammar: ReadCounts; model: ReadCounts }
export interface ReadSnapshot {
  format: 1; deriveVersion: number;
  /** Every derived row, once. */
  corpus: Population;
  /** The 277 decks (OWN-71 + PRE-206): per deck the distinct tagged cards, summed over decks (a card in 60 decks counts 60 times, as `engine-handled.json` counts its clauses). */
  decks: Population;
  /** Per deck, all sources. */
  perDeck: Record<string, ReadCounts>;
  /** Reason histograms over the two populations: a reason's count is the units that carry it. `op:`, `filter:`, `keyword:` and `zone:` reasons are grouped by family. */
  reasons: { corpus: Record<string, number>; decks: Record<string, number> };
}

export interface RowLike { clauseSource?: string; units?: readonly { read: { complete: boolean; unread: readonly string[] } }[] }

export const emptyCounts = (): ReadCounts => ({ cards: 0, cardsComplete: 0, units: 0, complete: 0 });
export const emptyPopulation = (): Population => ({ all: emptyCounts(), grammar: emptyCounts(), model: emptyCounts() });
export const share = (c: ReadCounts): number => (c.units === 0 ? 0 : c.complete / c.units);

const GROUPED = new Set(["op", "filter", "keyword", "zone"]);
/** A reason as the histogram keys it. */
export const reasonKey = (r: string): string => { const fam = r.split(":")[0]!; return GROUPED.has(fam) ? `${fam}: *` : r; };

/** One row's counts: its units, the complete ones, and whether the card is complete (it has units and each is). A row with no units counts as a card with none. */
export function countRow(row: RowLike): ReadCounts {
  const us = row.units ?? [];
  const complete = us.filter((u) => u.read.complete).length;
  return { cards: 1, cardsComplete: us.length > 0 && complete === us.length ? 1 : 0, units: us.length, complete };
}
const add = (a: ReadCounts, b: ReadCounts): void => { a.cards += b.cards; a.cardsComplete += b.cardsComplete; a.units += b.units; a.complete += b.complete; };
export function addRow(pop: Population, row: RowLike): void {
  const c = countRow(row);
  add(pop.all, c);
  if (row.clauseSource === "grammar") add(pop.grammar, c); else add(pop.model, c);
}
export function addReasons(into: Record<string, number>, row: RowLike): void {
  for (const u of row.units ?? []) for (const r of new Set(u.read.unread.map(reasonKey))) into[r] = (into[r] ?? 0) + 1;
}
export const sortedKeys = <T>(o: Record<string, T>): Record<string, T> => Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]!]));

/** Parts add up: the sources split `all`, complete never exceeds units, perDeck adds to `decks.all`. Empty when consistent. */
export function snapshotProblems(s: ReadSnapshot): string[] {
  const out: string[] = [];
  for (const [name, p] of [["corpus", s.corpus], ["decks", s.decks]] as const) {
    for (const k of ["cards", "cardsComplete", "units", "complete"] as const) if (p.grammar[k] + p.model[k] !== p.all[k]) out.push(`${name}: grammar + model ${k} != all`);
    if (p.all.complete > p.all.units) out.push(`${name}: complete exceeds units`);
  }
  const sum = emptyCounts();
  for (const c of Object.values(s.perDeck)) add(sum, c);
  if (JSON.stringify(sum) !== JSON.stringify(s.decks.all)) out.push(`decks.all ${JSON.stringify(s.decks.all)} != sum of perDeck ${JSON.stringify(sum)}`);
  return out;
}

export type Verdict = { exit: 0 | 1; message: string };
/** Both directions fail, on the deck population's share and on the corpus's: a fall is a regression, a rise (or any other movement) must be banked. Cross-products, so no rounding decides it. */
export function compareToSnapshot(now: ReadSnapshot, banked: ReadSnapshot): Verdict {
  if (now.deriveVersion !== banked.deriveVersion) return { exit: 1, message: `snapshot is at DERIVE_VERSION ${banked.deriveVersion}, this run at ${now.deriveVersion}: re-run with --bank after re-deriving` };
  for (const [name, a, b] of [["decks", now.decks.all, banked.decks.all], ["corpus", now.corpus.all, banked.corpus.all]] as const) {
    const lhs = a.complete * b.units, rhs = b.complete * a.units;
    if (lhs < rhs) return { exit: 1, message: `the ${name} read share FELL` };
    if (lhs > rhs) return { exit: 1, message: `the ${name} read share ROSE and is not banked: re-run with --bank and quote the numbers` };
  }
  if (JSON.stringify(now) !== JSON.stringify(banked)) return { exit: 1, message: "counts moved with the shares unchanged (a source split, a deck row or a reason): re-run with --bank and say why" };
  return { exit: 0, message: "equals the snapshot" };
}
