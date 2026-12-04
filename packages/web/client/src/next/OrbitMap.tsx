import { useEffect, useMemo, useRef, useState } from "react";
import type { OrbitData, OrbitRead } from "@edh-seer/matcher/orbit-data";
import { defaultFocus, focusView } from "@edh-seer/matcher/orbit-data";
import { Arrow } from "../components/icons.js";
import { Constellation, mapCap } from "../components/Constellation.js";
import { useNarrow } from "../components/engine-parts.js";
import { usePaused } from "../components/OrbitView.js";
import { engineCardsOf, orbitMapModel, OTHER_NAME } from "./orbit-map-model.js";
import { farText, summaryOf, twoStepsText } from "./orbit-summary.js";

/** THE NEW REPORT'S DECK MAP (#1931): `Constellation`'s drawing engine fed from `OrbitData` alone. Every line carries one read-state glyph (filled dot:
 *  grammar-read, hollow ring: model-read, hollow square: unread); a line's width is its pair's edge count; the named partners are picked round-robin. Counts only. */
const READS: { read: OrbitRead; name: string }[] = [{ read: "grammar", name: "Grammar-read" }, { read: "model", name: "Model-read" }, { read: "unread", name: "Unread" }];
type Entry = { id: string; data: OrbitData };
type Walk = { route: Entry[]; mid: Entry | null };
const MAX_ROUTE = 6;
/** ONE RULE FOR EVERY MOVE to card `id` (a walk in place, or following a link to its page): a card the route already holds is gone back to (the route is cut there; the data it was shown with is kept on a walk, the new data taken when it is the page's own); any other card is a step on, and the card pushed is the one actually in the middle (`cur`). */
const stepTo = (w: Walk, cur: Entry, page: Entry, id: string, fresh?: OrbitData): Walk => {
  if (cur.id === id) return { route: w.route, mid: id === page.id ? null : cur };
  const i = w.route.findIndex((e) => e.id === id);
  const next: Entry = id === page.id ? page : i >= 0 ? w.route[i]! : { id, data: fresh! };
  return { route: i >= 0 ? w.route.slice(0, i) : [...w.route, cur].slice(-MAX_ROUTE), mid: id === page.id ? null : next };
};
const TAP = "min-h-11 min-w-11 text-left text-(--accent) hover:underline";

export function Glyph({ read }: { read: OrbitRead }): React.JSX.Element {
  return (
    <svg width="14" height="14" viewBox="-7 -7 14 14" aria-hidden="true" focusable="false" data-read={read}>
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

/** Uncontrolled by default (`initialFocus`); with `focus` and `onFocus` the middle card lives with the caller, so other sections can move it too (#1933). */
export function OrbitMap({ data: dataIn, initialFocus, focus: controlled, onFocus, still: stillProp, onNavigate, hrefOf, loadData, leaves, countNote, onPeek, follow = false, minPartners }: {
  data: OrbitData; initialFocus?: string; focus?: string; onFocus?: (id: string) => void; still?: boolean;
  /** Where a card's own page is, for a map whose second tap leaves (`capabilities.walk` "navigate"): the menu offers it as a link. */
  hrefOf?: (id: string) => string | undefined;
  /** What a second tap does on a "navigate" map (and on an in-place one that has no `loadData`, or whose load finds no card). */
  onNavigate?: (id: string) => void;
  /** An in-place walk on a page whose data is per card: the card's own `OrbitData`, or null where it has none. The card walked to becomes the middle with ITS partners; Back returns. */
  loadData?: (id: string) => Promise<OrbitData | null>;
  /** Cards whose second tap leaves for their own page even on a map that walks in place (a commander page's picked partner, whose page is a commander page). */
  leaves?: (id: string) => boolean;
  /** What the count counts, where it is not the page's own card's ("that a deck led by Krenko can play"); printed under the named line while the map is on the page's own card. */
  countNote?: string;
  /** Show a card beside the page's list (`id`), or put the page's own back (`null`): the page's peek. Present, the panel and the menu offer "Read the card". */
  onPeek?: (id: string | null) => void;
  /** THE MAP COMES ALONG: when `data` is another page's (its own card, `initialFocus`, changed), treat it as a walk on this map: the card left stays on it with the route, and Back returns to it. */
  follow?: boolean;
  /** Draw nothing for a page with fewer partners than this, unless the map holds a route (a thin page is a list, not a picture; a walk keeps its map). */
  minPartners?: number;
}): React.JSX.Element | null {
  const narrow = useNarrow();
  // THE WALK, in one value: the route (the cards walked through, oldest first, each with the data it was shown with) and the card in the middle when it is not the page's own (`mid` null: the page's card, on the page's data).
  const [walk, setWalk] = useState<Walk>({ route: [], mid: null });
  const baseFocus = initialFocus !== undefined && dataIn.cards[initialFocus] !== undefined ? initialFocus : defaultFocus(dataIn);
  const [own, setOwn] = useState<string | undefined>(initialFocus ?? defaultFocus(dataIn));
  const [paused, setPaused] = usePaused();
  const pending = useRef<string | null>(null);
  const [seen, setSeen] = useState({ data: dataIn, focus: baseFocus });
  if (seen.data !== dataIn) {
    // Other data for the same card (a refreshed list, a changed plan) starts the walk over; another card's page is a step on the walk. A load asked of the old page is not answered.
    pending.current = null;
    setSeen({ data: dataIn, focus: baseFocus });
    if (follow && seen.focus !== undefined && baseFocus !== undefined && seen.focus !== baseFocus) {
      // The card actually in the middle is the one the route keeps, not the page card the map was last given.
      setWalk(stepTo(walk, walk.mid ?? { id: seen.focus, data: seen.data }, { id: baseFocus, data: dataIn }, baseFocus));
    } else if (!follow || seen.focus !== baseFocus) setWalk({ route: [], mid: null });
    else {
      // The page's own card is back in the middle, so the route ends before it: a route through the middle card would draw a line to itself.
      const at = walk.route.findIndex((e) => e.id === baseFocus);
      setWalk({ route: at >= 0 ? walk.route.slice(0, at) : walk.route, mid: null });
    }
    if (follow && baseFocus !== undefined) setOwn(baseFocus);
  }
  // A load that comes back after the map is gone shows nothing.
  useEffect(() => () => { pending.current = null; }, []);
  const away = walk.mid ?? undefined;
  const route = walk.route;
  const data = away?.data ?? dataIn;
  const navigate = data.capabilities.walk === "navigate";
  const reduced = useStill();
  const asked = away ? away.id : onFocus !== undefined ? controlled : own;
  const setFocus = (id: string) => { setOwn(id); onFocus?.(id); };
  // A focus the data no longer has (another deck, a changed plan) falls back to where the map starts.
  const focus = asked !== undefined && data.cards[asked] !== undefined ? asked : defaultFocus(data);
  const [planOn, setPlanOn] = useState(false);
  const [open, setOpen] = useState<OrbitRead | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [pairOpen, setPairOpen] = useState(false);
  const [steps, setSteps] = useState(false);
  // A middle card moved from outside (the three groups) drops what was open about the old one.
  useEffect(() => { setSel(null); setPairOpen(false); setSteps(false); }, [controlled]);
  const [drawn, setDrawn] = useState<{ focus: string; narrow: boolean; ids: string[] } | null>(null);
  // The highlight belongs to a plan: with none (a pin cleared, a new deck) it is off, and starts off when a plan comes back.
  const hasPlan = data.totals.onPlan !== undefined;
  const withheld = data.totals.withheld ?? 0;
  useEffect(() => { if (!hasPlan) setPlanOn(false); }, [hasPlan]);
  // THE ROUTE: the cards walked through; the middle card is not on it (it is the end of the line the map draws).
  const trailKey = route.map((e) => e.id).join("\u0000");
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const trail = useMemo<string[]>(() => (trailKey === "" ? [] : trailKey.split("\u0000")), [trailKey]);
  const model = useMemo(() => (focus === undefined ? null : orbitMapModel(data, focus)), [data, focus]);
  const fv = useMemo(() => (focus === undefined ? null : focusView(data, focus)), [data, focus]);
  const sum = useMemo(() => (focus === undefined ? null : summaryOf(data, focus)), [data, focus]);
  // One card set for the whole walk, so the map is not rebuilt as it moves: the cards of every page walked through are added to it.
  // A following map keeps its card set across pages too (a drawn node is never relabelled: a card already on it keeps its place, and the middle takes its own card).
  const engine = useMemo(() => ({ cards: engineCardsOf(dataIn) }), [follow ? 0 : dataIn]); // eslint-disable-line react-hooks/exhaustive-deps
  if (away || follow) for (const [id, c] of engineCardsOf(data)) if (!engine.cards.has(id) || id === (away?.id ?? baseFocus)) engine.cards.set(id, c);
  if (!model || !fv || !sum || focus === undefined) return <p className="text-sm text-(--muted)">There are no cards to map.</p>;

  const reset = () => { setSel(null); setPairOpen(false); setSteps(false); };
  const goes = (id: string): boolean => navigate || (leaves?.(id) ?? false);
  const put = (id: string) => {
    reset();
    // The preview was of the card now being gone to: its page, or the new middle, replaces it.
    onPeek?.(null);
    if (goes(id)) { onNavigate?.(id); return; }
    if (!loadData) { setFocus(id); return; }
    const page: Entry = { id: baseFocus!, data: dataIn };
    const cur: Entry = walk.mid ?? page;
    // Arriving at a card the route already passed through is going back to it, on the data it was shown with; the page's own card is on the page's data.
    if (id === baseFocus || route.some((e) => e.id === id)) { pending.current = null; setWalk(stepTo(walk, cur, page, id)); if (id !== baseFocus) onPeek?.(id); return; }
    pending.current = id;
    void loadData(id).then((d) => {
      if (pending.current !== id) return;
      if (d && d.cards[id] !== undefined) { setWalk((now) => stepTo(now, now.mid ?? page, page, id, d)); onPeek?.(id); } else onNavigate?.(id);
    });
  };
  const back = () => {
    pending.current = null; reset(); onPeek?.(null);
    const last = route.at(-1);
    if (!last) return;
    setWalk({ route: route.slice(0, -1), mid: last.id === baseFocus ? null : last });
    if (last.id !== baseFocus) onPeek?.(last.id);
  };
  // A tap on empty space clears the pick, and the page's card beside the list goes back to the card in the middle (the page's own, or the one walked to).
  const blank = () => { setSel(null); setPairOpen(false); if (onPeek) { onPeek(null); if (away) onPeek(away.id); } };
  // The first tap on a partner reads it; the second, on the same card, moves the middle there (or leaves for its page).
  const tap = (id: string) => {
    if (id === focus) { setSel(null); setPairOpen(false); if (away) onPeek?.(id); return; }
    if (id === sel) { put(id); return; }
    setSel(id); setPairOpen(false); onPeek?.(id);
  };
  if (minPartners !== undefined && fv.groups.reduce((n, g) => n + g.partners.length, 0) < minPartners && route.length === 0 && walk.mid === null) return null;
  const cap = mapCap(narrow);
  const picked = model.named(cap);
  const leadN = (ids: readonly string[]) => ids.filter((id) => model.lead.has(id)).length;
  // The count printed is the names shown once the map has settled (a phone leaves off a card no name fits beside); until then, the ones picked.
  const named = drawn && drawn.focus === focus && drawn.narrow === narrow ? drawn.ids.length - leadN(drawn.ids) : picked.named.length - leadN(picked.named);
  const total = picked.total;
  let unseen = 0;
  const counts: Record<OrbitRead, number> = { grammar: 0, model: 0, unread: 0 };
  const lists: Record<OrbitRead, string[]> = { grammar: [], model: [], unread: [] };
  for (const p of data.pairs) {
    if (p.a !== focus && p.b !== focus) continue;
    // The pairing edge is not a verified edge. An edge with no sentence here has no read mark: it is `unseen`, counted apart.
    unseen += p.unseen ?? 0;
    for (const e of p.edges) if (e.lead !== true) { counts[e.read]++; lists[e.read].push(e.text); }
  }
  const nameOf = (id: string) => data.cards[id]?.name ?? id;
  const middle = nameOf(focus);
  const selInfo = sel !== null ? model.partners.get(sel) : undefined;
  const silent = selInfo?.unseen ?? 0;
  const farN = sum.far.role.length + sum.far.unread.length + sum.far.read.length;
  const FAR: { label: string; ids: string[] }[] = [{ label: "Unread", ids: sum.far.unread }, { label: "Role by design", ids: sum.far.role }, { label: "Read cards", ids: sum.far.read }];

  const summaryBlock = (
    <div className="flex flex-col gap-2 lg:col-start-2">
      <p data-testid="summary" className="text-base">{sum.sentence}{sum.group !== null && ` ${sum.group}`}</p>
      {sum.twoSteps.length > 0 && (
        <div className="flex flex-col gap-1">
          <button type="button" className={TAP} aria-expanded={steps} aria-controls="orbit-two-steps" onClick={() => setSteps(!steps)}>{twoStepsText(sum.twoSteps.length)}</button>
          {steps && (
            <ul id="orbit-two-steps" className="flex flex-wrap gap-2">
              {sum.twoSteps.map((id) => <li key={id}><button type="button" className={`${TAP} rounded-(--radius) border border-(--separator) px-3`} onClick={() => put(id)}>{nameOf(id)}</button></li>)}
            </ul>
          )}
        </div>
      )}
      {farN > 0 && (
        <div className="flex flex-col gap-1">
          <p className="text-sm">{farText(farN)}</p>
          <div role="group" aria-label="Cards more than two steps away" className="flex flex-col gap-2">
            {FAR.filter((g) => g.ids.length > 0).map((g) => (
              <div key={g.label} role="group" aria-label={g.label} className="flex flex-col gap-1">
                <h4 className="text-sm font-medium">{g.label} {g.ids.length}</h4>
                <ul className="flex flex-wrap gap-x-3 gap-y-1 text-sm">{g.ids.map((id) => <li key={id}>{nameOf(id)}</li>)}</ul>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );

  const keyBlock = (
    <div className="flex flex-col gap-3 lg:col-start-2" role="group" aria-label="Key to the map">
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
      {unseen > 0 && <p data-testid="key-unseen" className="text-sm text-(--muted)">{unseen} more verified {unseen === 1 ? "edge carries" : "edges carry"} no sentence on this page, so how {unseen === 1 ? "it was" : "they were"} read is not shown here.</p>}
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
      <p className="text-sm text-(--muted)">A thicker line is more edges between the two cards. A line whose edges were read in different ways carries the least-read mark.</p>
      <p className="text-sm text-(--muted)">
        <span data-testid="named-count">{named}</span> named of <span data-testid="partner-total">{total}</span>
        {withheld > 0 && <> verified, {withheld} more verified</>}
      </p>
      {countNote !== undefined && walk.mid === null && <p className="text-sm text-(--muted)">The count is of the cards {countNote}.</p>}
    </div>
  );

  const panelBlock = sel !== null && selInfo !== undefined && (
    <div className="flex flex-col gap-3 lg:col-start-2">
      <section aria-label="Selected card" className="flex flex-col gap-2 rounded-(--radius) border border-(--separator) p-3">
        <h3 className="t-subsection">{nameOf(sel)}</h3>
        {selInfo.verified > 0 && <p className="text-sm">{selInfo.verified} {selInfo.verified === 1 ? "edge" : "edges"} with {middle}.</p>}
        <div className="flex flex-wrap gap-2">
          <button type="button" className={`${TAP} rounded-(--radius) border border-(--separator) px-3`} aria-expanded={pairOpen} onClick={() => setPairOpen(!pairOpen)}>How it works with {middle}</button>
          {onPeek && <button type="button" className={`${TAP} rounded-(--radius) border border-(--separator) px-3`} onClick={() => onPeek(sel)}>Read the card</button>}
          <button type="button" className={`${TAP} rounded-(--radius) border border-(--separator) px-3`} onClick={() => put(sel)}>{goes(sel) ? `Open ${nameOf(sel)}'s page` : `Put ${nameOf(sel)} in the middle`}</button>
        </div>
      </section>
      {pairOpen && (
        <section aria-label={`Edges between ${middle} and ${nameOf(sel)}`}>
          <ul className="flex flex-col gap-2 text-sm">
            {selInfo.edges.map((e, i) => (
              <li key={i} className="flex items-start gap-2">
                {e.lead !== true && <span className="mt-1 shrink-0"><Glyph read={e.read} /></span>}
                <span>{e.text}{e.onPlan === true && <> <span className="text-(--muted)">on plan</span></>}</span>
              </li>
            ))}
          </ul>
          {silent > 0 && <p className="mt-2 text-sm text-(--muted)">{silent} more verified {silent === 1 ? "edge" : "edges"} between these two cards; this page carries the sentence for one.</p>}
        </section>
      )}
    </div>
  );

  const prev = route.at(-1)?.data.cards[route.at(-1)!.id]?.name;
  return (
    <div className="flex flex-col gap-3 lg:grid lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:gap-x-6">
      {prev !== undefined && (
        <button type="button" className={`${TAP} w-fit rounded-(--radius) border border-(--separator) px-3 lg:col-start-2`} onClick={back}>
          <Arrow dir="left" /> Back to {prev}
        </button>
      )}
      {summaryBlock}
      <div className="lg:col-start-1 lg:row-span-3 lg:row-start-1">
        <Constellation
          model={engine} orbit={model.orbit} trail={trail} lit={sel} still={stillProp ?? (reduced || paused)} narrow={narrow} onTap={tap} onHover={() => {}} onBlank={blank}
          pick={model.pick} look={model.look} planOn={hasPlan && planOn} onDrawn={(ids) => setDrawn({ focus, narrow, ids })}
          menuFor={(id) => {
            if (id === null || id === focus) return [];
            return [
              goes(id)
                ? { label: `Open ${nameOf(id)}'s page`, ...(hrefOf?.(id) !== undefined ? { href: hrefOf(id)! } : { run: () => put(id) }) }
                : { label: `Put ${nameOf(id)} in the middle`, run: () => put(id) },
              // A map that walks in place still lets a card's page be gone to, as the card menu everywhere does.
              ...(!goes(id) && hrefOf?.(id) !== undefined ? [{ label: "Open its card page", href: hrefOf(id)! }] : []),
              ...(onPeek && data.cards[id]?.isToken !== true ? [{ label: "Read the card", run: () => { setSel(id); setPairOpen(false); onPeek(id); } }] : []),
            ];
          }}
        />
        {/* Moving lines that run on their own need a way to stop them (WCAG 2.2.2); reduced motion has stopped them already. */}
        {stillProp === undefined && !reduced && (
          <button type="button" className={`${TAP} mt-1 rounded-(--radius) border border-(--separator) px-3`} aria-pressed={paused} onClick={() => setPaused(!paused)}>
            {paused ? "Play the motion" : "Pause the motion"}
          </button>
        )}
      </div>
      {keyBlock}
      {panelBlock}
    </div>
  );
}
