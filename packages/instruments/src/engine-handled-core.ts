/** THE HANDLED-SHARE RATCHET'S ARITHMETIC (unit E5c, #1993). No Mongo, no I/O: `engine-handled.ts` measures, this file counts and compares.
 *  Per deck, over the distinct tagged cards the sim joins (`joinUnhandled`): `total` printed clauses with rules text plus the card-level derive rows (clause -1, `derive: unknownTriggers` / `derive: unclaimed` naming no clause); `unhandled` by class; `needsOpponents` (a seat fact, neither handled nor unhandled);
 *  `handled` = total - unhandled - needsOpponents. */
export interface Counts { total: number; handled: number; unhandled: { benefit: number; drawback: number; unknown: number }; needsOpponents: number }
export interface HandledSnapshot { format: 1; deriveVersion: number; decks: Record<string, Counts>; overall: Counts }

export const emptyCounts = (): Counts => ({ total: 0, handled: 0, unhandled: { benefit: 0, drawback: 0, unknown: 0 }, needsOpponents: 0 });
export const unhandledTotal = (c: Counts): number => c.unhandled.benefit + c.unhandled.drawback + c.unhandled.unknown;

/** One deck's counts from the rows the sim returned. */
export function countsOf(total: number, unhandled: readonly { class: "benefit" | "drawback" | "unknown" }[], needsOpponents: number): Counts {
  const u = { benefit: 0, drawback: 0, unknown: 0 };
  for (const r of unhandled) u[r.class]++;
  return { total, handled: total - unhandled.length - needsOpponents, unhandled: u, needsOpponents };
}

export function sumCounts(rows: readonly Counts[]): Counts {
  const o = emptyCounts();
  for (const c of rows) {
    o.total += c.total; o.handled += c.handled; o.needsOpponents += c.needsOpponents;
    o.unhandled.benefit += c.unhandled.benefit; o.unhandled.drawback += c.unhandled.drawback; o.unhandled.unknown += c.unhandled.unknown;
  }
  return o;
}

export const handledShare = (c: Counts): number => (c.total === 0 ? 0 : c.handled / c.total);
/** The share of ALL clauses that are drawbacks the engine cannot run (a drawback left unhandled flatters the deck). */
export const drawbackUnhandledShare = (c: Counts): number => (c.total === 0 ? 0 : c.unhandled.drawback / c.total);

/** Per-deck rows add up to the overall, and each row's parts add up to its total. Empty when consistent. */
export function snapshotProblems(s: HandledSnapshot): string[] {
  const out: string[] = [];
  for (const [id, c] of Object.entries(s.decks)) {
    if (c.handled + unhandledTotal(c) + c.needsOpponents !== c.total) out.push(`${id}: handled ${c.handled} + unhandled ${unhandledTotal(c)} + needsOpponents ${c.needsOpponents} != total ${c.total}`);
  }
  const sum = sumCounts(Object.values(s.decks));
  if (JSON.stringify(sum) !== JSON.stringify(s.overall)) out.push(`overall ${JSON.stringify(s.overall)} != sum of decks ${JSON.stringify(sum)}`);
  return out;
}

export type Verdict = { exit: 0 | 1; message: string };
/** Both directions fail: a fall is a regression, a rise (or any other movement of a count) must be banked. The share is compared as a cross-product, so no rounding decides it. */
export function compareToSnapshot(now: HandledSnapshot, banked: HandledSnapshot): Verdict {
  if (now.deriveVersion !== banked.deriveVersion) return { exit: 1, message: `snapshot is at DERIVE_VERSION ${banked.deriveVersion}, this run at ${now.deriveVersion}: re-run with --bank after re-deriving` };
  const a = now.overall, b = banked.overall;
  const lhs = a.handled * b.total, rhs = b.handled * a.total;
  if (lhs < rhs) return { exit: 1, message: "the overall handled share FELL" };
  const moved = JSON.stringify(now) !== JSON.stringify(banked);
  if (lhs > rhs) return { exit: 1, message: "the overall handled share ROSE and is not banked: re-run with --bank and quote the numbers" };
  if (moved) return { exit: 1, message: "counts moved with the handled share unchanged (a deck row or a class moved): re-run with --bank and say why" };
  return { exit: 0, message: "equals the snapshot" };
}
