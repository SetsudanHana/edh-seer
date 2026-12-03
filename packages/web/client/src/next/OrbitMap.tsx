import { useEffect, useMemo, useState } from "react";
import type { OrbitData, OrbitRead } from "@edh-seer/matcher/orbit-data";
import { defaultFocus, focusView } from "@edh-seer/matcher/orbit-data";
import { Constellation, mapCap } from "../components/Constellation.js";
import { useNarrow } from "../components/engine-parts.js";
import { engineCardsOf, orbitMapModel, OTHER_NAME } from "./orbit-map-model.js";

/** THE NEW REPORT'S DECK MAP (#1931): `Constellation`'s drawing engine fed from `OrbitData` alone. Every line carries one read-state glyph (filled dot:
 *  grammar-read, hollow ring: model-read, hollow square: unread); a line's width is its pair's edge count; the named partners are picked round-robin. Counts only. */
const READS: { read: OrbitRead; name: string }[] = [{ read: "grammar", name: "Grammar-read" }, { read: "model", name: "Model-read" }, { read: "unread", name: "Unread" }];
const TAP = "min-h-11 min-w-11 text-left text-(--accent) hover:underline";

function Glyph({ read }: { read: OrbitRead }): React.JSX.Element {
  return (
    <svg width="14" height="14" viewBox="-7 -7 14 14" aria-hidden="true" focusable="false">
      {read === "unread"
        ? <rect x={-6} y={-6} width={12} height={12} fill="none" stroke="currentColor" strokeWidth={2} />
        : <circle r={6} fill={read === "grammar" ? "currentColor" : "none"} stroke="currentColor" strokeWidth={2} />}
    </svg>
  );
}

/** Whether the reader asked for less motion, following changes. */
function useStill(): boolean {
  const query = "(prefers-reduced-motion: reduce)";
  const [still, setStill] = useState(() => typeof window !== "undefined" && !!window.matchMedia?.(query).matches);
  useEffect(() => {
    const mq = window.matchMedia?.(query);
    if (!mq) return;
    const on = () => setStill(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return still;
}

export function OrbitMap({ data, initialFocus, still: stillProp }: { data: OrbitData; initialFocus?: string; still?: boolean }): React.JSX.Element {
  const narrow = useNarrow();
  const reduced = useStill();
  const [focus, setFocus] = useState<string | undefined>(initialFocus ?? defaultFocus(data));
  const [planOn, setPlanOn] = useState(false);
  const [open, setOpen] = useState<OrbitRead | null>(null);
  const model = useMemo(() => (focus === undefined ? null : orbitMapModel(data, focus)), [data, focus]);
  const fv = useMemo(() => (focus === undefined ? null : focusView(data, focus)), [data, focus]);
  const trail = useMemo<string[]>(() => [], []);
  const engine = useMemo(() => ({ cards: engineCardsOf(data) }), [data]);
  if (!model || !fv) return <p className="text-sm text-(--muted)">There are no cards to map.</p>;

  const cap = mapCap(narrow);
  const { named, total } = model.named(cap);
  const counts: Record<OrbitRead, number> = { grammar: 0, model: 0, unread: 0 };
  const lists: Record<OrbitRead, string[]> = { grammar: [], model: [], unread: [] };
  for (const p of data.pairs) {
    if (p.a !== focus && p.b !== focus) continue;
    for (const e of p.edges) { counts[e.read]++; lists[e.read].push(e.text); }
  }
  const hasPlan = fv.onPlan !== undefined;

  return (
    <div className="flex flex-col gap-3">
      <Constellation
        model={engine} orbit={model.orbit} trail={trail} lit={null} still={stillProp ?? reduced} narrow={narrow} onTap={setFocus} onHover={() => {}}
        pick={model.pick} look={model.look} planOn={planOn}
      />
      <div className="flex flex-col gap-3" role="group" aria-label="Key to the map">
        <ul className="flex flex-wrap gap-x-4 gap-y-1" aria-label="Groups">
          {fv.groups.map((g) => {
            const meta = data.groups.find((x) => x.key === g.key);
            return (
              <li key={g.key} className="flex min-h-11 items-center gap-2 text-sm">
                <span aria-hidden="true" className="inline-block size-3 rounded-full" style={{ background: model.orbit.sectors.find((s) => s.key === g.key)?.hue }} />
                {meta?.name ?? OTHER_NAME} {g.partners.length}
              </li>
            );
          })}
        </ul>
        <ul className="flex flex-wrap gap-x-4 gap-y-1" aria-label="Marks">
          {READS.map(({ read, name }) => (
            <li key={read} className="flex items-center gap-2 text-sm">
              <Glyph read={read} />
              <span>{name}</span>
              <button type="button" className={TAP} aria-expanded={open === read} aria-controls={`orbit-read-${read}`} onClick={() => setOpen(open === read ? null : read)}>
                <span data-testid={`key-count-${read}`}>{counts[read]}</span> {counts[read] === 1 ? "edge" : "edges"}
              </button>
            </li>
          ))}
        </ul>
        {open !== null && (
          <ul id={`orbit-read-${open}`} className="flex flex-col gap-1 text-sm">
            {lists[open].length === 0 ? <li className="text-(--muted)">No edges.</li> : lists[open].map((t, i) => <li key={i}>{t}</li>)}
          </ul>
        )}
        <p className="text-sm text-(--muted)">
          <span data-testid="edge-count">{fv.edges}</span> {fv.edges === 1 ? "edge" : "edges"}
          {hasPlan && <> · <span data-testid="on-plan-count">{fv.onPlan}</span> on plan</>}
        </p>
        {hasPlan && (
          <button type="button" aria-pressed={planOn} className={`${TAP} w-fit rounded-(--radius) border border-(--separator) px-3`} onClick={() => setPlanOn(!planOn)}>
            On plan: <span data-testid="chip-on-plan">{fv.onPlan}</span> of <span data-testid="chip-edges">{fv.edges}</span> edges
          </button>
        )}
        <p className="text-sm text-(--muted)">A thicker line is more edges between the two cards.</p>
        <p className="text-sm text-(--muted)"><span data-testid="named-count">{named.length}</span> named of <span data-testid="partner-total">{total}</span></p>
      </div>
    </div>
  );
}
