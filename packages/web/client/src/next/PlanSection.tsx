import { useMemo, useState } from "react";
import { useNavigate } from "react-router";
import { tagName } from "@edh-seer/engine";
import { deckPlan, pickerTags, sortCards, SORT_KEYS, type SortKey } from "@edh-seer/matcher/deck-plan";
import { soleEdges } from "@edh-seer/matcher/sole-edges";
import { encodePlanPin } from "@edh-seer/matcher/on-plan";
import type { AnalyzeResponse } from "../types.js";
import type { RecordSource } from "../lib/analysis-lookup.js";
import { deckReadOf } from "./deck-read.js";
import { NextSection } from "./NextSection.js";
import { ReadShare } from "./ReadShare.js";
import { usePlanPin } from "./use-plan-pin.js";

/** THE PLAN SECTION OF THE NEW REPORT (#1925): what the deck is about, and how each card's edges line up with it. Counts only. The
 *  pure numbers are `@edh-seer/matcher/deck-plan`; this is the page. The pin lives in the URL (`?plan=`), beside the `#deck=` hash. */
export const PLAN_GLOSSARY = "An edge is one kind of link between two cards; on-plan edges are the ones that match the plan.";
/** The table's sort keys: the matcher's four, and the count of the last column. */
type TableSort = SortKey | "only";
const SORT_LABEL: Record<TableSort, string> = { edges: "Edges", "on-plan": "On-plan edges", name: "Name", "mana-value": "Mana value", only: "Edges only this card gives" };
/** A count that opens its list. A tap target of at least 44 px. */
const TAP = "min-h-11 min-w-11 text-left text-(--accent) hover:underline font-mono";
/** A tag as a reader says it; a `~gy` suffix is the matrix's spelling of the graveyard-scaling variant. */
const tagWords = (tag: string): string => tagName(tag.replace(/~gy$/, ""));
const edgesOf = (n: number): string => `${n} ${n === 1 ? "edge" : "edges"}`;

/** `search` with its `plan=` replaced by `pin` (`null`: removed, so the inferred plan applies), every other parameter kept. */
export function searchWithPin(search: string, pin: readonly string[] | null): string {
  const rest = search.replace(/^\?/, "").split("&").filter((p) => p !== "" && p !== "plan" && !p.startsWith("plan="));
  if (pin !== null) rest.push(encodePlanPin(pin));
  return rest.length > 0 ? `?${rest.join("&")}` : "";
}

export function PlanSection({ data, source }: { data: AnalyzeResponse; source: RecordSource | null }): React.JSX.Element {
  const navigate = useNavigate();
  const [sort, setSort] = useState<TableSort>("edges");
  const [openOnly, setOpenOnly] = useState<string | null>(null);
  const { report, graph } = data;

  const { search, pin, unknown, plan } = usePlanPin(report);
  const inferred = useMemo(() => deckPlan(report, graph, null), [report, graph]);
  const table = useMemo(() => deckPlan(report, graph, plan), [report, graph, plan]);
  const only = useMemo(() => soleEdges(report), [report]);
  const rows = useMemo(() => {
    if (sort !== "only") return sortCards(table.cards, sort);
    // Ties keep the edges order: a stable sort over it.
    return sortCards(table.cards, "edges").sort((x, y) => (only.get(y.name)?.length ?? 0) - (only.get(x.name)?.length ?? 0));
  }, [table, sort, only]);
  const picker = useMemo(() => pickerTags(report), [report]);
  const read = useMemo(
    () => (source ? deckReadOf(report, source, new Set(table.cards.map((c) => c.name))) : null),
    [report, source, table],
  );

  // THE HASH IS READ FROM THE ADDRESS BAR, not the router: `App.analyse` writes `#deck=` with raw `history.pushState/replaceState`, which the router never sees,
  // so its `hash` can be the deck the page was opened with and not the one it shows. (`search` is only ever written through the router, so it is current.)
  const write = (next: readonly string[] | null) => navigate({ search: searchWithPin(search, next), hash: window.location.hash }, { replace: true });
  const toggle = (tag: string) => {
    const now = pin ?? [];
    write(now.includes(tag) ? now.filter((t) => t !== tag) : [...now, tag]);
  };

  const noState = read ? read.missing.reduce((n, e) => n + e.copies, 0) : 0;
  return (
    <NextSection
      id="plan"
      title="The plan"
      glossary={PLAN_GLOSSARY}
      readShare={read
        ? <>
          <p className="text-sm text-(--muted)">
            The read share covers the {table.cards.length} non-land {table.cards.length === 1 ? "card" : "cards"} in the table below.
            {noState > 0 && ` ${noState} of them ${noState === 1 ? "has" : "have"} no read state in this version of the data.`}
          </p>
          <ReadShare read={read} idPrefix="plan-read-names" />
        </>
        : <p className="text-sm text-(--muted)">The records for this analysis are not available, so the read share is not shown.</p>}
    >
      <div className="flex flex-col gap-2">
        <h3 className="t-subsection">{pin === null ? "Inferred plan" : "Plan the deck leans on, as inferred"}</h3>
        {inferred.planTags.length === 0
          ? <p className="text-sm text-(--muted)">The deck's plan names no tag.</p>
          : <ul className="flex flex-col gap-1 font-mono text-sm">
            {inferred.planTags.map((t) => (
              <li key={t.tag}>{tagName(t.tag)}: {t.percent}% of the strongest tag, {edgesOf(t.edges)}</li>
            ))}
          </ul>}
      </div>

      {pin !== null && (
        <div className="flex flex-col gap-1">
          <h3 className="t-subsection">Pinned plan</h3>
          {pin.length === 0
            ? <p className="text-sm">No plan is pinned, so on-plan edges are not counted.</p>
            : <p className="text-sm">{pin.map(tagName).join(", ")}</p>}
        </div>
      )}
      {unknown.length > 0 && <p className="text-sm text-(--muted)">Not recognised in this deck, and ignored: {unknown.join(", ")}.</p>}

      <fieldset className="flex flex-col gap-1">
        <legend className="text-sm">Pin a plan</legend>
        {picker.length === 0 ? <p className="text-sm text-(--muted)">The deck has no tags to pin.</p> : picker.map((t) => (
          <label key={t.tag} className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={pin?.includes(t.tag) ?? false} onChange={() => toggle(t.tag)} />
            {tagName(t.tag)}
          </label>
        ))}
        <div>
          <button type="button" className="text-(--accent) hover:underline text-sm" disabled={pin === null} onClick={() => write(null)}>Clear the pin</button>
        </div>
      </fieldset>

      <p className="font-mono text-sm">
        The deck: {edgesOf(table.totals.edges)} between {table.totals.pairs} {table.totals.pairs === 1 ? "pair" : "pairs"} of cards
        {table.totals.onPlan === null ? "." : `, ${table.totals.onPlan} on-plan.`}
      </p>
      {plan === null && <p className="text-sm text-(--muted)">No plan is pinned, so on-plan edges are not counted.</p>}
      {table.unplaced.length > 0 && <p className="text-sm text-(--muted)">{table.unplaced.length} {table.unplaced.length === 1 ? "card has" : "cards have"} no type or mana value here and {table.unplaced.length === 1 ? "is" : "are"} not in the table.</p>}

      <label className="flex items-center gap-2 text-sm">
        Sort by
        <select value={sort} onChange={(e) => setSort(e.target.value as TableSort)}>
          {[...SORT_KEYS, "only" as const].map((k) => <option key={k} value={k}>{SORT_LABEL[k]}</option>)}
        </select>
      </label>
      <table className="text-sm w-full">
        <thead>
          <tr className="text-left">
            <th>Card</th><th>Edges</th><th>On-plan edges</th><th>Partners</th><th>Mana value</th><th>Edges only this card gives</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((c) => (
            <tr key={c.name}>
              <td>{c.name}</td>
              <td className="font-mono">{c.edges}</td>
              <td className="font-mono">{c.onPlan === null ? "no plan" : c.onPlan}</td>
              <td className="font-mono">{c.partners}</td>
              <td className="font-mono">{c.manaValue}</td>
              <td>
                {(() => {
                  const mine = only.get(c.name) ?? [];
                  if (mine.length === 0) return <span className="font-mono">0</span>;
                  const id = `plan-only-${c.name}`;
                  return (
                    <>
                      <button type="button" className={TAP} aria-label={`${mine.length} ${mine.length === 1 ? "edge" : "edges"} only ${c.name} gives`} aria-expanded={openOnly === c.name} aria-controls={id} onClick={() => setOpenOnly(openOnly === c.name ? null : c.name)}>{mine.length}</button>
                      {openOnly === c.name && (
                        <ul id={id} className="text-sm">
                          {mine.map((e) => <li key={`${e.partner}\u0000${e.tag}`}>{e.partner} ({tagWords(e.tag)})</li>)}
                        </ul>
                      )}
                    </>
                  );
                })()}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </NextSection>
  );
}
