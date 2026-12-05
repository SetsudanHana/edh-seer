import { useEffect, useRef, useState } from "react";
import type { AnalyzeResponse } from "../types.js";
import type { RecordSource } from "../lib/analysis-lookup.js";
import { CardLink } from "../components/CardLink.js";
import { SUGGEST_GLOSSARY, SUGGEST_NOTE, type SuggestGroupView, type SuggestRowView } from "../lib/precon-suggestions.js";
import { deckReadOf } from "./deck-read.js";
import { NextSection } from "./NextSection.js";
import { ReadShare } from "./ReadShare.js";
import { canGiveSameJob, sameJobOf, type SameJob } from "./same-job.js";
import { usePlanPin } from "./use-plan-pin.js";

/** THE SAME-JOB SECTION OF THE NEW REPORT (#1958), the live twin of the precon page's block (#1921): per job the deck holds, the deck's own cards with their edge counts, beside the cards
 *  with an edge to the commander that are not in the deck. Written from `suggestionViews`, the view model the precon page uses; the plan is the report's (the `?plan=` pin when set). */
export const SAME_JOB_TITLE = "Cards with an edge to your commander, by job";
export const SAME_JOB_GLOSSARY = `${SUGGEST_GLOSSARY} ${SUGGEST_NOTE}`;
export const SAME_JOB_UNAVAILABLE = "The site's suggestion data could not be read for this deck, so no same-job cards are listed.";
export const SAME_JOB_UNSUPPORTED = "The site has no same-job cards for this commander or pairing, so none are listed.";
export const SAME_JOB_EMPTY = "No job the deck holds a card for has a card with an edge to the commander outside it.";

type State = { status: "loading" } | SameJob;

function Row({ r }: { r: SuggestRowView }): React.JSX.Element {
  return (
    <li className="flex items-baseline justify-between gap-3 border-b border-(--separator) py-2 min-w-0">
      {r.linked
        ? <CardLink name={r.name} slug={r.slug} className="text-(--accent) hover:underline min-w-0 [overflow-wrap:anywhere]">{r.name}</CardLink>
        : <span className="min-w-0 [overflow-wrap:anywhere]">{r.name}</span>}
      <span className="text-sm text-(--muted) tabular-nums text-right">{r.text}{r.note ? ` · ${r.note}` : ""}</span>
    </li>
  );
}

function Group({ g }: { g: SuggestGroupView }): React.JSX.Element {
  return (
    <section aria-labelledby={`same-job-${g.anchor}`} className="flex flex-col gap-2 min-w-0" data-job={g.id}>
      <h3 id={`same-job-${g.anchor}`} className="text-sm font-semibold">{g.label}</h3>
      <div className="grid grid-cols-1 gap-x-8 gap-y-4 sm:grid-cols-2 items-start">
        <div className="flex flex-col gap-1 min-w-0">
          <p className="text-sm text-(--muted) tabular-nums">{g.deckHeading}</p>
          <ul className="list-none p-0 m-0">{g.deck.map((r) => <Row key={r.name} r={r} />)}</ul>
        </div>
        {g.othersHeading ? (
          <div className="flex flex-col gap-1 min-w-0">
            <p className="text-sm text-(--muted)">{g.othersHeading}</p>
            <ul className="list-none p-0 m-0">{g.others.map((r) => <Row key={r.name} r={r} />)}</ul>
            {g.more ? <p className="text-sm text-(--muted) tabular-nums py-1">{g.more}</p> : null}
          </div>
        ) : null}
      </div>
    </section>
  );
}

export function SameJob({ data, source }: { data: AnalyzeResponse; source: RecordSource | null }): React.JSX.Element {
  const { plan } = usePlanPin(data.report);
  const [state, setState] = useState<State>({ status: "loading" });
  // Which deck, source and plan a result belongs to: one that finishes after they changed is dropped.
  const generation = useRef(0);
  useEffect(() => {
    const mine = ++generation.current;
    setState({ status: "loading" });
    if (!canGiveSameJob(source)) { setState({ status: "unavailable" }); return () => { generation.current++; }; }
    sameJobOf(source, data, plan).then(
      (r) => { if (mine === generation.current) setState(r); },
      () => { if (mine === generation.current) setState({ status: "unavailable" }); },
    );
    return () => { generation.current++; };
  }, [data, source, plan]);

  let readShare: React.ReactNode;
  if (state.status === "ready" && source) {
    const rows = new Set(state.groups.flatMap((g) => g.deck.map((r) => r.name)));
    const only = new Set(data.report.cards.filter((c) => rows.has(c.cardName ?? c.name)).map((c) => c.name));
    const read = deckReadOf(data.report, source, only);
    readShare = (
      <>
        <p className="text-sm text-(--muted)">The read share covers the {rows.size} deck {rows.size === 1 ? "card" : "cards"} listed below. Candidates are listed from the site's card data, whatever its read state.</p>
        <ReadShare read={read} idPrefix="same-job-read-names" />
      </>
    );
  } else {
    readShare = <p className="text-sm text-(--muted)">{state.status === "loading" ? "Counting the cards." : "No cards are listed, so there is no read share."}</p>;
  }

  return (
    <NextSection id="same-job" title={SAME_JOB_TITLE} glossary={SAME_JOB_GLOSSARY} readShare={readShare} wide>
      {state.status === "loading" && <p className="text-sm text-(--muted)" role="status">Reading the cards that share a job.</p>}
      {state.status === "unavailable" && <p className="text-sm" role="alert">{SAME_JOB_UNAVAILABLE}</p>}
      {state.status === "unsupported" && <p className="text-sm" role="alert">{SAME_JOB_UNSUPPORTED}</p>}
      {state.status === "ready" && (state.groups.length === 0
        ? <p className="text-sm text-(--muted)">{SAME_JOB_EMPTY}</p>
        : <div className="flex flex-col gap-4 min-w-0" data-testid="same-job-groups">{state.groups.map((g) => <Group key={g.id} g={g} />)}</div>)}
    </NextSection>
  );
}
