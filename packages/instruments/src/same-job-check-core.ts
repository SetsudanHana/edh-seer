/** THE PURE HALF OF THE SAME-JOB CHECK (#1958): the report's same-job block against the precon page's, and what a pin may and may not change.
 *  Both blocks are `suggestionViews` output (`SuggestGroupView[]`), compared as plain data; this file imports no web code, so the runner (`same-job-check.ts`) wires it. */

export interface RowView { name: string; slug: string; text: string; note: string | null; linked: boolean }
export interface GroupView {
  id: string; anchor: string; label: string; deckHeading: string; deck: RowView[];
  othersHeading: string | null; others: RowView[]; more: string | null;
}

/** The first place two blocks differ, said in words, or `null` when they are identical (every field, every row, in order). */
export function firstDifference(precon: readonly GroupView[], report: readonly GroupView[]): string | null {
  const n = Math.max(precon.length, report.length);
  for (let i = 0; i < n; i++) {
    const a = precon[i], b = report[i];
    if (!a || !b) return `group ${i}: ${a ? `precon has ${a.id}, report has none` : `report has ${b!.id}, precon has none`}`;
    if (a.id !== b.id) return `group ${i}: precon ${a.id}, report ${b.id}`;
    for (const k of ["anchor", "label", "deckHeading", "othersHeading", "more"] as const) if (a[k] !== b[k]) return `${a.id}.${k}: precon ${JSON.stringify(a[k])}, report ${JSON.stringify(b[k])}`;
    for (const side of ["deck", "others"] as const) {
      const x = a[side], y = b[side];
      for (let j = 0; j < Math.max(x.length, y.length); j++) {
        if (JSON.stringify(x[j]) !== JSON.stringify(y[j])) return `${a.id}.${side}[${j}]: precon ${x[j] ? JSON.stringify(x[j]) : "none"}, report ${y[j] ? JSON.stringify(y[j]) : "none"}`;
      }
    }
  }
  return null;
}

/** Every candidate that is a card of the deck or one of its commanders. A deck card is never a candidate. */
export function deckCardCandidates(groups: readonly GroupView[], deck: ReadonlySet<string>, commanders: readonly string[]): string[] {
  const out = new Set([...deck, ...commanders]);
  return groups.flatMap((g) => g.others.filter((r) => out.has(r.name)).map((r) => `${g.id}: ${r.name}`));
}

/** A row's text with its on-plan figure taken off: what a pin may not change. */
const withoutPlan = (r: RowView): string => `${r.name}|${r.slug}|${r.linked}|${r.note ?? ""}|${r.text.replace(/, [\d,]+ on plan$/, "")}`;

/** WHAT A PIN MAY CHANGE: each row's on-plan figure, the order of the groups and of the rows, and so which candidates the cap keeps. Everything else is a violation: the jobs held, each
 *  group's labels and `more`, the deck's rows and their edge counts, the number of candidates shown, a shared candidate's edge count. `swapped` counts the candidates the cap let in or out. */
export function pinViolations(base: readonly GroupView[], pinned: readonly GroupView[]): { violations: string[]; swapped: number } {
  const violations: string[] = [];
  let swapped = 0;
  const ids = (g: readonly GroupView[]) => g.map((x) => x.id).sort().join(",");
  if (ids(base) !== ids(pinned)) return { violations: [`the jobs differ: [${ids(base)}] then [${ids(pinned)}]`], swapped };
  for (const a of base) {
    const b = pinned.find((x) => x.id === a.id)!;
    for (const k of ["anchor", "label", "deckHeading", "othersHeading", "more"] as const) if (a[k] !== b[k]) violations.push(`${a.id}.${k}: ${JSON.stringify(a[k])} then ${JSON.stringify(b[k])}`);
    const keyed = (rows: readonly RowView[]) => rows.map(withoutPlan).sort().join("\n");
    if (keyed(a.deck) !== keyed(b.deck)) violations.push(`${a.id}: the deck's rows differ beyond their on-plan figure`);
    if (a.others.length !== b.others.length) violations.push(`${a.id}: ${a.others.length} candidates, then ${b.others.length}`);
    const mine = new Map(a.others.map((r) => [r.name, withoutPlan(r)] as const));
    for (const r of b.others) {
      const was = mine.get(r.name);
      if (was === undefined) swapped++;
      else if (was !== withoutPlan(r)) violations.push(`${a.id}: candidate ${r.name} changed beyond its on-plan figure`);
    }
  }
  return { violations, swapped };
}

/** `empty`: both blocks are empty, which compares nothing (an artifact with no facts file gives exactly that for every deck). */
export interface DeckResult { id: string; difference: string | null; empty?: boolean }
export interface Tally { compared: number; identical: number; different: number; first: string[] }

/** Decks compared, identical and different, with the first `show` differences. */
export function tally(rows: readonly DeckResult[], show = 5): Tally {
  const counted = rows.filter((r) => r.empty !== true);
  const diff = counted.filter((r) => r.difference !== null);
  return { compared: counted.length, identical: counted.length - diff.length, different: diff.length, first: diff.slice(0, show).map((r) => `${r.id}: ${r.difference}`) };
}

/** Median, p90 and max of a list of milliseconds (nearest rank). */
export function spread(ms: readonly number[]): { n: number; median: number; p90: number; max: number } {
  if (ms.length === 0) return { n: 0, median: 0, p90: 0, max: 0 };
  const s = [...ms].sort((a, b) => a - b);
  const at = (q: number) => s[Math.min(s.length - 1, Math.max(0, Math.ceil(q * s.length) - 1))]!;
  return { n: s.length, median: at(0.5), p90: at(0.9), max: s[s.length - 1]! };
}

/** WHY THE CHECK FAILS, in words: no run passes on empty input. Nothing compared, a precon with no block on the page, a report that could not give one, an error, or any difference. */
export function gateFailures(r: { compared: number; different: number; noBlock: number; unavailable: number; errors: number }): string[] {
  const out: string[] = [];
  if (r.compared === 0) out.push("nothing was compared");
  if (r.noBlock > 0) out.push(`${r.noBlock} precons have no block on the page`);
  if (r.unavailable > 0) out.push(`${r.unavailable} reports were unavailable`);
  if (r.errors > 0) out.push(`${r.errors} errors`);
  if (r.different > 0) out.push(`${r.different} decks differ`);
  return out;
}
