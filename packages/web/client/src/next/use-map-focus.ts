import { useCallback, useState } from "react";

/** THE ONE MIDDLE CARD of the new report (#1933): the deck map shows it, the three groups move it and mark it. `asked` is what was last asked for;
 *  a card the map does not have falls back to where the map starts, so readers resolve it against the map's data. */
export interface MapFocus { asked: string | undefined; put: (id: string) => void }

export function useMapFocus(): MapFocus {
  const [asked, setAsked] = useState<string | undefined>(undefined);
  const put = useCallback((id: string) => setAsked(id), []);
  return { asked, put };
}
