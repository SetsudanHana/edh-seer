import { useEffect, useState } from "react";
import type { AnalyzeResponse } from "../types.js";
import type { RecordSource } from "../lib/analysis-lookup.js";
import { deckReadOf, type DeckRead } from "./deck-read.js";
import { NextSection } from "./NextSection.js";
import { ReadShare } from "./ReadShare.js";
import { similarInDeckOf, TIER_LABEL, type SimilarInDeck as Computed } from "./similar-in-deck.js";
import { canGiveTags } from "./supply-demand.js";

/** THE SIMILAR-IN-THIS-DECK SECTION OF THE NEW REPORT (#1941): for each deck card, the other deck cards the card drawer's redundancy search lists as in-deck hits
 *  (`similar.ts` through `findRedundancy`, never `same-job.ts`), with the tier and chips the drawer shows. Counts and names only. */
export const SIMILAR_GLOSSARY = "Cards that do similar work: a card is listed with the other cards in this deck whose effect reads like its own, and how each one differs.";
const TAP = "min-h-11 min-w-11 px-1 text-left text-(--accent) hover:underline";
/** How many rows show before the rest are folded away. */
export const FOLD_ROWS = 12;
const noun = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

interface Done { data: Computed; read: DeckRead }

export function SimilarInDeck({ data, source, fold = FOLD_ROWS }: { data: AnalyzeResponse; source: RecordSource | null; fold?: number }): React.JSX.Element {
  const [all, setAll] = useState(false);
  const [done, setDone] = useState<Done | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const usable = canGiveTags(source);
  // ONCE PER DECK: the effect is keyed on the analysis and its source, as supply and demand's is.
  useEffect(() => {
    setDone(null); setFailed(false); setOpen(null); setAll(false);
    if (!canGiveTags(source)) return;
    let live = true;
    void similarInDeckOf(data, source).then((computed) => {
      if (!live || !computed) return;
      const listed = new Set(computed.rows.flatMap((r) => [r.name, ...r.hits.map((h) => h.name)]));
      setDone({ data: computed, read: deckReadOf(data.report, source, listed) });
    }).catch((err: unknown) => { console.warn("[similar-in-deck] failed", err); if (live) setFailed(true); });
    return () => { live = false; };
  }, [data, source]);

  const readShare = !usable
    ? <p className="text-sm text-(--muted)">The records for this analysis are not available, so similar cards and the read share are not shown.</p>
    : failed
      ? <p className="text-sm text-(--muted)">The similar cards could not be worked out for this deck.</p>
      : done
        ? <>
          <p className="text-sm text-(--muted)">The read share covers the {done.read.counts["grammar-read"] + done.read.counts["model-read"] + done.read.counts.unread + done.read.missing.reduce((n, e) => n + e.copies, 0)} cards named below.</p>
          <ReadShare read={done.read} idPrefix="similar-read-names" />
        </>
        : <p className="text-sm text-(--muted)">Counting the cards.</p>;

  const rows = done?.data.rows ?? [];
  return (
    <NextSection id="similar-in-deck" title="Similar in this deck" glossary={SIMILAR_GLOSSARY} readShare={readShare}>
      {done && done.data.notFound.length > 0 && <p className="text-sm text-(--muted)">{noun(done.data.notFound.length, "card was", "cards were")} not found in the records and {done.data.notFound.length === 1 ? "is" : "are"} not compared.</p>}
      {done && done.data.noReading.length > 0 && <p className="text-sm text-(--muted)">{noun(done.data.noReading.length, "card has", "cards have")} no reading to compare.</p>}
      {done && (rows.length === 0
        ? <p className="text-sm text-(--muted)">No card in this deck has a similar card in it.</p>
        : <ul className="flex flex-col gap-1 text-sm">
          {(all ? rows : rows.slice(0, fold)).map((r) => {
            const id = `similar-${r.name}`;
            return (
              <li key={r.name} className="flex flex-col">
                <button type="button" className={TAP} aria-expanded={open === r.name} aria-controls={id} onClick={() => setOpen(open === r.name ? null : r.name)}>
                  {r.name}: {r.hits.length} similar in this deck · <span className="font-mono">{noun(r.edges, "edge", "edges")}</span>
                </button>
                {open === r.name && (
                  <ul id={id} className="flex flex-col pl-4">
                    {r.hits.map((h) => (
                      <li key={h.name} className="flex flex-wrap items-center gap-x-3 gap-y-1 min-h-11 border-b border-(--separator)">
                        <span>{h.name}</span>
                        <span className="text-(--muted)">{TIER_LABEL[h.tier]}</span>
                        {h.deckChips.filter((c) => c.dim !== "deck").map((c, i) => <span key={`d${i}`} className="text-(--muted)">{c.label}</span>)}
                        {h.chips.length > 0 && (
                          <span className="flex flex-wrap items-center gap-1.5 text-(--muted)">
                            <span>differs by</span>
                            {h.chips.map((c, i) => <span key={i} className="border border-(--separator) rounded-(--radius) px-2 py-0.5 leading-tight">{c.label}</span>)}
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>)}
      {done && rows.length > fold && (
        <div>
          <button type="button" className={TAP} aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer cards" : `Show all ${rows.length} cards`}</button>
        </div>
      )}
      {done && <p className="text-sm text-(--muted)">{noun(done.data.none, "card has", "cards have")} no similar card in this deck.</p>}
    </NextSection>
  );
}
