import { useEffect, useMemo, useRef } from "react";
import { useNavigate } from "react-router";
import { usePeek } from "../components/peek.js";
import type { OrbitData } from "@edh-seer/matcher/orbit-data";
import type { CardPageData, PartnerRow } from "../lib/partners.js";
import { hostedOrbitData, type HostedPair } from "./hosted-orbit.js";
import { OrbitMap } from "./OrbitMap.js";

/** THE MAP ON A CARD PAGE OR A COMMANDER PAGE (#1935): `OrbitMap` over `hostedOrbitData`, with the page's own ways of leaving and walking.
 *
 *  A TAP READS, A SECOND TAP GOES. Where the page can load a card's partners itself (`loadPage`), the second tap walks in place: the card walked to becomes the
 *  middle with ITS partners, the route stays on the map and Back returns (a card page and a commander page both do, as they did). Without a loader it leaves for the card's
 *  page. `hrefOf` names where a card's page is when it is not `${base}/<id>`; a card it sends under `${base}/` is left for, not walked to (a commander's picked partner).
 *
 *  A CARD WALKED TO IS A CARD RECORD, never a commander's: its data is built with `commander: false`, so it carries no plan and the map shows no on-plan chip there. */
export function HostedMap({ page, slug, rows, base, commander, pair, hrefOf, loadPage, countNote }: {
  page: CardPageData; slug: string; rows?: readonly PartnerRow[]; base: string; commander: boolean;
  /** A commander's picked partner, drawn in its own group at the head of the map. */
  pair?: HostedPair;
  hrefOf?: (id: string) => string;
  loadPage?: (slug: string) => Promise<CardPageData | null>;
  /** What the total counts, where it differs from the card's own page ("that a deck led by Krenko can play"). */
  countNote?: string;
}): React.JSX.Element | null {
  const navigate = useNavigate();
  const peek = usePeek();
  // The peek's top as of the latest render, and whether this tick has closed it (its `stack` is still the old one until the next render).
  const top = useRef<string | undefined>(undefined);
  top.current = peek?.stack.at(-1);
  const closed = useRef(false);
  useEffect(() => { closed.current = false; });
  const list = rows ?? page.partners;
  // KEYED ON WHAT THE ROWS SAY, not on the array: a commander page merges its list afresh on every render, and a new map each time would restart the picture.
  const rowsKey = list.map((r) => `${r.slug}|${r.event}|${r.producer ? 1 : 0}|${r.read ?? ""}|${r.unread ? 1 : 0}|${r.onPlan ? 1 : 0}`).join("\n");
  const pairKey = pair ? `${pair.slug}|${pair.name}|${pair.artCrop ?? ""}` : "";
  const walk = loadPage ? "in-place" : "navigate";
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const data = useMemo<OrbitData>(() => hostedOrbitData(page, slug, list, { commander, walk, ...(pair ? { pair } : {}) }), [page, slug, rowsKey, pairKey, commander, walk]);
  const href = (id: string): string => hrefOf?.(id) ?? `${base}/${id}`;
  const partners = new Set(list.filter((r) => r.slug !== slug).map((r) => r.slug)).size + (pair && pair.slug !== slug ? 1 : 0);
  // A page with fewer than three partners is a list, not a picture.
  if (partners < 3) return null;
  return (
    <div data-testid="hosted-map" className="max-w-[min(100%,calc((100svh-12rem)*1.2222))] min-w-0">
      <OrbitMap
        data={data} initialFocus={slug} onNavigate={(id) => { void navigate(href(id)); }} hrefOf={href}
        leaves={(id) => href(id).startsWith(`${base}/`) && hrefOf !== undefined}
        {...(loadPage ? { loadData: async (id: string) => {
          const p = await loadPage(id);
          return p ? hostedOrbitData(p, id, p.partners, { commander: false, walk: "in-place" }) : null;
        } } : {})}
        {...(countNote !== undefined ? { countNote } : {})}
        follow
        {...(peek ? { onPeek: (id: string | null) => { if (id === null) { closed.current = true; peek.close(); } else if (closed.current || top.current !== id) peek.push(id); } } : {})}
      />
    </div>
  );
}
