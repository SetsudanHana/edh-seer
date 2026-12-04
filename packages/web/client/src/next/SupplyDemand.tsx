import { useEffect, useState } from "react";
import type { AnalyzeResponse } from "../types.js";
import type { RecordSource } from "../lib/analysis-lookup.js";
import { deckReadOf, type DeckRead } from "./deck-read.js";
import { NextSection } from "./NextSection.js";
import { ReadShare } from "./ReadShare.js";
import { canGiveTags, supplyDemandOf, type SupplyDemandRow } from "./supply-demand.js";

/** THE SUPPLY AND DEMAND SECTION OF THE NEW REPORT (#1939): for each resource the deck's cards ask for or make, how many cards make it and how many ask for
 *  it, and which. Counts and names only: no ratio, no target, no verdict. The census is `supply-demand.ts`'s. */
export const SUPPLY_GLOSSARY = "A resource is something one card makes and another asks for, like a creature dying; producers make it, consumers ask for it.";
/** A count that opens its list. A tap target of at least 44 px. */
const TAP = "min-h-11 min-w-11 px-1 text-left text-(--accent) hover:underline";
const noun = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** The names on one side of a row, a card in several copies once with its count. */
function namesOf(slots: readonly string[], ownOnly: readonly string[] = []): string[] {
  const copies = new Map<string, number>();
  for (const n of slots) copies.set(n, (copies.get(n) ?? 0) + 1);
  return [...copies].map(([n, c]) => `${n}${c > 1 ? ` ×${c}` : ""}${ownOnly.includes(n) ? " (only its own)" : ""}`).sort();
}

interface Computed { rows: SupplyDemandRow[]; read: DeckRead; missing: string[]; incomplete: boolean }

/** How many rows show before the rest are folded away. */
export const FOLD_ROWS = 12;
const ROWS_LINE = "The rows are resources at least one card in the deck asks for.";

export function SupplyDemand({ data, source, fold = FOLD_ROWS }: { data: AnalyzeResponse; source: RecordSource | null; fold?: number }): React.JSX.Element {
  const [all, setAll] = useState(false);
  const [done, setDone] = useState<Computed | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const usable = canGiveTags(source);
  useEffect(() => {
    setDone(null);
    setOpen(null);
    setAll(false);
    if (!canGiveTags(source)) return;
    let live = true;
    void supplyDemandOf(data.report, source).then(({ rows, names, missing, incomplete }) => {
      if (live) setDone({ rows, missing, incomplete, read: deckReadOf(data.report, source, names) });
    });
    return () => { live = false; };
  }, [data, source]);

  const toggle = (id: string) => setOpen(open === id ? null : id);
  const readShare = !usable
    ? <p className="text-sm text-(--muted)">The records for this analysis are not available, so supply and demand and the read share are not shown.</p>
    : done
      ? <>
        <p className="text-sm text-(--muted)">The read share covers the {done.read.counts["grammar-read"] + done.read.counts["model-read"] + done.read.counts.unread + done.read.missing.reduce((n, e) => n + e.copies, 0)} cards named below.</p>
        <ReadShare read={done.read} idPrefix="supply-read-names" />
      </>
      : <p className="text-sm text-(--muted)">Counting the cards.</p>;

  return (
    <NextSection id="supply-demand" title="Supply and demand" glossary={SUPPLY_GLOSSARY} readShare={readShare}>
      {done?.incomplete && <p className="text-sm text-(--muted)">The records for this analysis do not include the tokens it read under the game state, so supply and demand is not shown.</p>}
      {done && done.missing.length > 0 && <p className="text-sm text-(--muted)">{noun(done.missing.length, "card was", "cards were")} not found in the records and {done.missing.length === 1 ? "is" : "are"} not counted.</p>}
      {done && !done.incomplete && done.rows.length > 0 && <p className="text-sm text-(--muted)">{ROWS_LINE}</p>}
      {done && !done.incomplete && (done.rows.length === 0
        ? <p className="text-sm text-(--muted)">No resource is asked for by the cards here.</p>
        : <ul className="flex flex-col gap-1 text-sm">
          {(all ? done.rows : done.rows.slice(0, fold)).map((r) => {
            const p = `${r.key}\u0000p`, c = `${r.key}\u0000c`;
            const names = open === p && !r.selfSupplied ? namesOf(r.producers) : open === c ? namesOf(r.consumers, r.ownOnly) : null;
            return (
              <li key={r.key} className="flex flex-wrap items-center" title={r.key}>
                <span>{r.label}: </span>
                {r.selfSupplied
                  ? <><span>needs no particular card</span><span>{" · "}</span></>
                  : <>
                    <button type="button" className={`${TAP} font-mono`} aria-expanded={open === p} aria-controls={`supply-${r.key}`} onClick={() => toggle(p)}>{noun(r.producers.length, "producer", "producers")}</button>
                    <span>{" · "}</span>
                  </>}
                <button type="button" className={`${TAP} font-mono`} aria-expanded={open === c} aria-controls={`supply-${r.key}`} onClick={() => toggle(c)}>{noun(r.consumers.length, "consumer", "consumers")}</button>
                {names && (
                  <ul id={`supply-${r.key}`} className="basis-full flex flex-col pl-4">
                    {names.length === 0 ? <li className="text-(--muted)">No cards.</li> : names.map((n) => <li key={n}>{n}</li>)}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>)}
      {done && done.rows.length > fold && (
        <div>
          <button type="button" className={TAP} aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer resources" : `Show all ${done.rows.length} resources`}</button>
        </div>
      )}
    </NextSection>
  );
}
