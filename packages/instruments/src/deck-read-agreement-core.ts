/** THE EXIT RULE OF `deck-read-agreement.ts --static`, apart from the script (which runs on import) so it can be tested. */
export interface StaticRun {
  /** Cards compared (entry state and page state both present). */
  compared: number;
  disagree: number;
  /** Deck cards whose entry had no `read` under the name tried. */
  noRead: number;
  /** Deck cards whose entry DID carry a `read` (compared or not): proof the artifact has the field. */
  withRead: number;
}

/** Exit 1 on a disagreement, on nothing compared, and on a missing `read` once the artifact is shown to carry the field: with this build every entry that has a card doc has one,
 *  so a miss there is a name-normalisation defect (`readStateOf(normalizeName(name))` missed the key), the one that would print "N cards have no read state" for a reader.
 *  Where NO entry carries `read` the artifact simply predates the field, and that is reported, not failed on a per-card basis. */
export function staticVerdict(r: StaticRun): { code: 0 | 1; reasons: string[] } {
  const reasons: string[] = [];
  if (r.disagree > 0) reasons.push(`${r.disagree} disagreements`);
  if (r.compared === 0) reasons.push("nothing was compared: is that directory a built static-out?");
  if (r.noRead > 0 && r.withRead > 0) reasons.push(`${r.noRead} cards whose entry has no read although others do (the name tried missed the key)`);
  return { code: reasons.length > 0 ? 1 : 0, reasons };
}
