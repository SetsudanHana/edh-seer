/** THE PURE HALF OF `supply-demand-agreement.ts` (#1939): do the producer and consumer names the new report lists agree with the counts in `report.deckMath.demand`? */
export interface DemandRow { key: string; suppliers: number; consumers: number; available: number | null }
export interface ListedRow { key: string; producers: readonly string[]; consumers: readonly string[]; selfSupplied: boolean }

/** One line per key `deckMath.demand` lists whose row is missing or whose producer or consumer count differs. Keys only the new report lists are not compared. `selfSupplied` counts the listed keys flagged self-supplied. */
export function checkSupplyDemand(deckId: string, demand: readonly DemandRow[], rows: readonly ListedRow[]): { keys: number; selfSupplied: number; disagreements: string[] } {
  const byKey = new Map(rows.map((r) => [r.key, r]));
  const disagreements: string[] = [];
  let selfSupplied = 0;
  for (const d of demand) {
    const r = byKey.get(d.key);
    if (!r) { disagreements.push(`${deckId}: ${d.key}: no row for a key deckMath.demand lists`); continue; }
    if (r.producers.length !== d.suppliers) disagreements.push(`${deckId}: ${d.key}: producers ${r.producers.length} vs deckMath suppliers ${d.suppliers}`);
    // `available: null` is `deckAvailability`'s refusal for a key that needs no particular card to supply it; the row's flag must be that same fact.
    if (r.selfSupplied !== (d.available === null)) disagreements.push(`${deckId}: ${d.key}: selfSupplied ${r.selfSupplied} vs deckMath available ${d.available}`);
    if (r.selfSupplied) selfSupplied++;
    if (r.consumers.length !== d.consumers) disagreements.push(`${deckId}: ${d.key}: consumers ${r.consumers.length} vs deckMath consumers ${d.consumers}`);
  }
  return { keys: demand.length, selfSupplied, disagreements };
}

/** Exit 1 on any disagreement, and on a run that checked no deck or no key (a run that checked nothing proves nothing). */
export function supplyAgreementVerdict(r: { decks: number; keys: number; disagreements: readonly string[] }): { code: 0 | 1; reasons: string[] } {
  const reasons: string[] = [];
  if (r.disagreements.length > 0) reasons.push(`${r.disagreements.length} disagreements`);
  if (r.decks === 0) reasons.push("no deck was checked");
  else if (r.keys === 0) reasons.push("no deckMath.demand key was checked");
  return { code: reasons.length > 0 ? 1 : 0, reasons };
}
