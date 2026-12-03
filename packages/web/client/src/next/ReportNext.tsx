import { useEffect, useState, type ReactNode } from "react";
import type { AnalyzeResponse } from "../types.js";
import { lookupOf, type RecordSource } from "../lib/analysis-lookup.js";
import { ReportLoading } from "../components/ReportLoading.js";
import { deckReadOf, READ_STATES, type DeckRead } from "./deck-read.js";
import { NextSection } from "./NextSection.js";
import type { RecordRead } from "@edh-seer/matcher/record-read";

/** THE NEW DECK REPORT, beside the current one (#1923). It reads the deck App already holds and never analyses again. */
export const READ_GLOSSARY = "How each card in this deck was read: by our grammar, by the model once, or not at all.";
export const NEEDS_DECK = "This page needs a deck. Paste one below.";

const LABEL: Record<RecordRead, string> = { "grammar-read": "grammar-read", "model-read": "model-read", unread: "unread" };

function ReadShare({ read }: { read: DeckRead }): React.JSX.Element {
  const [open, setOpen] = useState<RecordRead | null>(null);
  const total = read.counts["grammar-read"] + read.counts["model-read"] + read.counts.unread;
  const noState = read.missing.reduce((n, e) => n + e.copies, 0);
  return (
    <>
      {noState > 0 && <p className="text-sm text-(--muted)">{noState} {noState === 1 ? "card has" : "cards have"} no read state in this version of the data.</p>}
      {total > 0 && <p className="font-mono">
        Read:{" "}
        {READ_STATES.map((state, i) => (
          <span key={state}>
            {i > 0 ? " · " : ""}
            <button
              type="button"
              aria-expanded={open === state}
              aria-controls={`read-names-${state}`}
              className="text-(--accent) hover:underline"
              onClick={() => setOpen(open === state ? null : state)}
            >
              {read.counts[state]} {LABEL[state]}
            </button>
          </span>
        ))}
      </p>}
      {READ_STATES.map((state) => open === state && (
        <ul key={state} id={`read-names-${state}`} className="flex flex-col gap-1 text-sm">
          {read.names[state].length === 0 ? <li className="text-(--muted)">No cards.</li> : read.names[state].map((e) => (
            <li key={e.name}>{e.name}{e.copies > 1 ? ` ×${e.copies}` : ""}</li>
          ))}
        </ul>
      ))}
    </>
  );
}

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
  return (
    <div className="flex flex-col gap-8">
      <NextSection
        id="read-share"
        title="How the deck was read"
        glossary={READ_GLOSSARY}
        readShare={read
          ? <ReadShare read={read} />
          : <p className="text-sm text-(--muted)">{lookup ? "Counting the cards." : "The records for this analysis are not available, so the read share is not shown."}</p>}
      />
    </div>
  );
}
