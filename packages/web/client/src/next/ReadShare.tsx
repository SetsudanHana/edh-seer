import { useState } from "react";
import type { RecordRead } from "@edh-seer/matcher/record-read";
import { READ_STATES, type DeckRead } from "./deck-read.js";

const LABEL: Record<RecordRead, string> = { "grammar-read": "grammar-read", "model-read": "model-read", unread: "unread" };

/** THE READ SHARE LINE: counts per state, each opening its list of cards. Shared by every section of the new report (#1923, #1925). */
export function ReadShare({ read, idPrefix = "read-names" }: { read: DeckRead; idPrefix?: string }): React.JSX.Element {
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
              aria-controls={`${idPrefix}-${state}`}
              className="text-(--accent) hover:underline"
              onClick={() => setOpen(open === state ? null : state)}
            >
              {read.counts[state]} {LABEL[state]}
            </button>
          </span>
        ))}
      </p>}
      {READ_STATES.map((state) => open === state && (
        <ul key={state} id={`${idPrefix}-${state}`} className="flex flex-col gap-1 text-sm">
          {read.names[state].length === 0 ? <li className="text-(--muted)">No cards.</li> : read.names[state].map((e) => (
            <li key={e.name}>{e.name}{e.copies > 1 ? ` ×${e.copies}` : ""}</li>
          ))}
        </ul>
      ))}
    </>
  );
}
