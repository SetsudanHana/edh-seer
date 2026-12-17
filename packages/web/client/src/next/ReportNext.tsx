import { lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import type { AnalyzeResponse } from "../types.js";
import { lookupOf, type RecordSource } from "../lib/analysis-lookup.js";
import { ReportLoading } from "../components/ReportLoading.js";
import { deckReadOf, type DeckRead } from "./deck-read.js";
import { NextSection } from "./NextSection.js";
import { ReadShare } from "./ReadShare.js";
import { BracketFacts } from "./BracketFacts.js";
import { ColourSources } from "./ColourSources.js";
import { DeckMap } from "./DeckMap.js";
import { PlanSection } from "./PlanSection.js";
import { SimilarInDeck } from "./SimilarInDeck.js";
import { SupplyDemand } from "./SupplyDemand.js";
import { Combos } from "./Combos.js";
import { SameJob } from "./SameJob.js";
import { ThreeGroups } from "./ThreeGroups.js";
import { useMapFocus } from "./use-map-focus.js";

/** UNIT 4.9: THE SIM SECTION AND ITS WORKER, BEHIND `VITE_REPORT_SIM=1` (OFF BY DEFAULT). With the switch off the condition is a constant false, so the lazy import, the Worker chunk and the sim engine are not in the build. */
const ReportSim = import.meta.env.VITE_REPORT_SIM === "1" ? lazy(() => import("./ReportSim.js").then((m) => ({ default: m.ReportSim }))) : null;

/** THE NEW DECK REPORT, beside the current one (#1923). It reads the deck App already holds and never analyses again. */
export const READ_GLOSSARY = "How each card in this deck was read: by our grammar, by the model once, or not at all.";
export const NEEDS_DECK = "This page needs a deck. Paste one below.";

export function ReportNext({ data, loading = false, error = null, input, source }: {
  data: AnalyzeResponse | null;
  loading?: boolean;
  /** App's message for a failed analysis, in the style the current report shows it. */
  error?: string | null;
  /** The paste box, shown when there is no deck. App hands in the existing `DeckInput`. */
  input: ReactNode;
  /** Where the records come from; absent means the lookup the analysis kept (`lib/analysis-lookup`). */
  source?: RecordSource | null;
}): React.JSX.Element {
  const focus = useMapFocus();
  const [read, setRead] = useState<DeckRead | null>(null);
  const lookup = data ? (source ?? lookupOf(data)) : null;
  useEffect(() => {
    setRead(null);
    if (!data || !lookup) return;
    setRead(deckReadOf(data.report, lookup));
  }, [data, lookup]);

  if (!data) {
    return (
      <div className="flex flex-col gap-4">
        {error && <div className="text-danger border border-danger rounded-(--radius) p-3 text-sm font-mono">{error}</div>}
        {loading ? <ReportLoading /> : <p className="max-w-[68ch]">{NEEDS_DECK}</p>}
        {input}
      </div>
    );
  }
  const page = (
    <div className="flex flex-col gap-8">
      <NextSection
        id="read-share"
        title="How the deck was read"
        glossary={READ_GLOSSARY}
        readShare={read
          ? <ReadShare read={read} />
          : <p className="text-sm text-(--muted)">{lookup ? "Counting the cards." : "The records for this analysis are not available, so the read share is not shown."}</p>}
      />
      <PlanSection data={data} source={lookup} />
      <SupplyDemand data={data} source={lookup} />
      <SimilarInDeck data={data} source={lookup} />
      <Combos data={data} source={lookup} />
      <BracketFacts data={data} source={lookup} />
      <ColourSources data={data} source={lookup} />
      {/* Phone: the map, then the groups. From xl the groups sit in a column beside the map; the map keeps its own two columns inside its cell. */}
      <div data-map-columns className="flex flex-col gap-8 xl:grid xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] xl:items-start xl:gap-x-8">
        <DeckMap data={data} source={lookup} focus={focus} />
        <ThreeGroups data={data} source={lookup} focus={focus} />
      </div>
      {/* LAST, after every section the plan pin moves (the plan table, the map, the groups): its on-plan figures and its order follow the pin, and it is the longest list, so it ends the page. */}
      <SameJob data={data} source={lookup} />
    </div>
  );
  // UNIT 4.9: with the switch off this is `page` alone, so the report's markup is what it was. On, the sim section sits above it.
  return ReportSim ? <div className="flex flex-col gap-8"><Suspense fallback={null}><ReportSim data={data} /></Suspense>{page}</div> : page;
}
