import { Link } from "react-router";
import type { CommandersWire } from "@edh-seer/matcher/card-commanders";
import { COMMANDERS_EMPTY, COMMANDERS_GLOSSARY, COMMANDERS_HEADING, commanderEdges, commandersCountLine } from "../lib/card-edges.js";

/** BLOCK 2 OF A CARD PAGE (#1910): the commanders this card has an edge with, in the tie-break's order, the first 20 of the true total.
 *
 *  THE SAME WORDS THE SERVED HTML PRINTS (`lib/card-edges.ts`; `commandersHtml` in `inject.ts` is the twin, which `.prerendered` hides once React boots). It is an
 *  oracle-text fact, not play data, so the heading is neutral and one glossary line says what an edge is. A card with no cell says so in one line; the block is not hidden.
 *  Absent `cmd` (an artifact built before the matrix) renders nothing: "no commander" would be a claim the build never made. */
export function CommandersBlock({ cmd }: { cmd?: CommandersWire }): React.JSX.Element | null {
  if (!cmd) return null;
  return (
    <section aria-labelledby="commanders-block-heading" className="flex flex-col gap-3">
      <div className="flex flex-col gap-2 max-w-[68ch]">
        <h2 id="commanders-block-heading" className="t-section">{COMMANDERS_HEADING}</h2>
        <p className="text-(--muted)">{COMMANDERS_GLOSSARY}</p>
      </div>
      {cmd.n === 0 ? (
        <p className="max-w-[68ch]">{COMMANDERS_EMPTY}</p>
      ) : (
        <>
          <p className="text-sm text-(--muted) tabular-nums">{commandersCountLine(cmd.n, cmd.r.length)}</p>
          {/* A WIDE VIEWPORT BUYS COLUMNS (DESIGN.md): one column on a phone, then as many as fit. Each row is the commander, then its count. */}
          <ul className="list-none p-0 m-0 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4 gap-x-8">
            {cmd.r.map(([name, slug, edges]) => (
              <li key={slug} className="flex items-baseline justify-between gap-3 border-b border-(--separator) py-2 min-w-0">
                <Link to={`/commanders/${slug}`} className="text-(--accent) hover:underline min-w-0 [overflow-wrap:anywhere]">{name}</Link>
                <span className="text-sm text-(--muted) tabular-nums whitespace-nowrap">{commanderEdges(edges)}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
