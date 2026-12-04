import { useMemo } from "react";
import { defaultFocus } from "@edh-seer/matcher/orbit-data";
import type { AnalyzeResponse } from "../types.js";
import type { RecordSource } from "../lib/analysis-lookup.js";
import type { MapFocus } from "./use-map-focus.js";
import { NextSection } from "./NextSection.js";
import { OrbitMap } from "./OrbitMap.js";
import { orbitDataOf } from "./orbit-map-model.js";
import { usePlanPin } from "./use-plan-pin.js";

/** THE DECK MAP SECTION OF THE NEW REPORT (#1931): the map, its middle card's summary, its key and its panels, built from `OrbitData` for the plan in force. */
export const DECK_MAP_GLOSSARY = "The card in the middle and the cards it has edges with. A thicker line is more edges; the mark on a line says how its edges were read.";

export function DeckMap({ data, source, focus }: { data: AnalyzeResponse; source: RecordSource | null; focus?: MapFocus }): React.JSX.Element {
  const { plan } = usePlanPin(data.report);
  const orbit = useMemo(() => (source ? orbitDataOf(data, source, plan) : null), [data, source, plan]);
  // The three parts are the hundred: the companion is a node on the map but not one of them.
  const n = orbit ? orbit.readShare.grammar.length + orbit.readShare.model.length + orbit.readShare.unread.length : 0;
  return (
    <NextSection
      id="deck-map"
      title="Deck map"
      glossary={DECK_MAP_GLOSSARY}
      wide
      readShare={orbit
        ? <p className="text-sm text-(--muted)">
          The map covers {n} {n === 1 ? "card" : "cards"}: {orbit.readShare.grammar.length} grammar-read, {orbit.readShare.model.length} model-read, {orbit.readShare.unread.length} unread.
        </p>
        : <p className="text-sm text-(--muted)">The records for this analysis are not available, so the deck map is not shown.</p>}
    >
      {orbit && <OrbitMap data={orbit} initialFocus={defaultFocus(orbit)} {...(focus ? { focus: focus.asked, onFocus: focus.put } : {})} />}
    </NextSection>
  );
}
