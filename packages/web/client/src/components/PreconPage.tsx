import { PRECON_GLOSSARY } from "../lib/precon-glossary.js";
import { SUGGEST_GLOSSARY, SUGGEST_HEADING, SUGGEST_NOTE, suggestionViews, type SuggestGroupView, type SuggestRowView } from "../lib/precon-suggestions.js";
import { useContext, useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router";
import { slugOf as slugOfName } from "@edh-seer/matcher/slug";
import { identityLabel } from "../lib/color-identity.js";
import { year } from "../lib/precon-html.js";
import { loadPrecon, type PreconRecord } from "../lib/precons.js";
import { commanderLine } from "../lib/precon-line.js";
import { commanderIdOf, type PreconPage as Page } from "../lib/precon-page.js";
import { ManaSymbols } from "./ManaSymbols.js";
import { Breadcrumb } from "./Breadcrumb.js";
import { CardLink, Unpaged } from "./CardLink.js";
import { CardPeek } from "./CardPeek.js";
import { PeekContext, usePeekState } from "./peek.js";
import { PreconSim } from "./PreconSim.js";
import { preconSimOn } from "../lib/precon-sim-switch.js";
import type { SimJsonV1 } from "@edh-seer/matcher/sim-json";
import { OrbitMap } from "../next/OrbitMap.js";
import { useMapPeek } from "../next/use-map-peek.js";
/** `/precons/:slug` (Precon mockup, 2026-09-27): the precon's theme and scores beside its
 *  commander's map, then the list. The page
 *  is the file `build-precons` wrote, the map's data included: nothing is analysed in the browser. */
export function PreconPage() {
  const { slug = "" } = useParams();
  const [rec, setRec] = useState<PreconRecord | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    setRec(undefined);
    void loadPrecon(slug).then((r) => { if (live) setRec(r); });
    return () => { live = false; };
  }, [slug]);
  if (rec === undefined) return <p className="py-10 text-(--muted)" role="status">Loading the precon</p>;
  if (rec === null) {
    return (
      <div className="flex flex-col gap-3 py-10">
        <h1 className="t-title">No precon page here</h1>
        <p className="text-(--muted)">No Commander precon goes by that name. <Link className="text-(--accent) underline" to="/precons">Every precon we read</Link>.</p>
      </div>
    );
  }
  return <PreconView page={rec.page} siblings={rec.siblings} {...(rec.sim ? { sim: rec.sim } : {})} />;
}

/** ONE CARD PANEL ON THIS PAGE (#1003): a card in the box and a node on the map both open the
 *  peek, as every card does on the card and commander pages. */
function PreconPeek({ children }: { children: React.ReactNode }) {
  const peek = usePeekState();
  return (
    <PeekContext.Provider value={peek}>
      {children}
      <CardPeek />
    </PeekContext.Provider>
  );
}

function PreconView(props: { page: Page; siblings: PreconRecord["siblings"]; sim?: SimJsonV1 }) {
  const unpaged = useMemo(() => new Set(props.page.unpaged ?? []), [props.page.unpaged]);
  return <Unpaged.Provider value={unpaged}><PreconPeek><PreconBody {...props} /></PreconPeek></Unpaged.Provider>;
}

function PreconBody({ page: p, siblings, sim }: { page: Page; siblings: PreconRecord["siblings"]; sim?: SimJsonV1 }) {
  const pip = p.identity.map((c) => `{${c}}`).join("");
  return (
    <div className="flex flex-col gap-12 py-6" data-testid="precon-page">
      {/* THE MAP TAKES THE ROW (designer review 2026-09-30, #770): capped at 30rem it was a 480x393
        *  picture in the top-right corner of a 2560 screen with ~1,500px of nothing between it and
        *  the header. The header keeps its measure; the map has the rest, 16:9 from 1600px, held to
        *  the screen's height so the list still starts on the first screen. */}
      {/* TOP-ALIGNED (designer review 2026-10-03, #988): centred against the map, the page opened on
        *  170-230px of nothing above the breadcrumb. */}
      <section className="grid items-start gap-8 lg:grid-cols-[minmax(0,34rem)_minmax(0,1fr)]">
        <div className="flex flex-col gap-3">
          {/* THE SET AND ITS YEAR LIVE IN THE TRAIL, not in a kicker over the title (No-Kicker rule, #1003). */}
          <Breadcrumb steps={[{ label: "Precons", to: "/precons" }, { label: `${p.setName}${p.releaseDate ? ` · ${year(p.releaseDate)}` : ""}` }]} />
          <h1 className="t-title">{p.name}</h1>
          <p className="text-(--muted)">
            {p.commanders.map((c, i) => <span key={c}>{i > 0 ? " and " : ""}<Link className="hover:text-(--foreground)" to={`/commanders/${slugOfName(c)}`}>{c}</Link></span>)}
            {pip ? <> · <span aria-hidden="true" className="inline-flex align-[-0.15em]"><ManaSymbols cost={pip} /></span> {identityLabel(p.identity)}</> : null}
          </p>
          <div className="grid grid-cols-3 gap-2 sm:flex sm:flex-wrap" data-testid="precon-facts">
            {p.theme ? <Fact label="Main theme" value={p.theme} /> : null}
          </div>
          {p.theme ? <p className="max-w-[60ch] text-sm text-(--muted)">{PRECON_GLOSSARY.theme}</p> : null}
          <p className="max-w-[60ch] text-lg">
            {/* SAID AS WHAT IT IS: an engine that reads no link is not a deck with none (Yidris, Zedruu). */}
            {commanderLine(p) !== null ? `${commanderLine(p)}.` : `We can't yet see how any of its cards work with ${p.commanders[0]}.`}
          </p>
          <div className="flex flex-wrap gap-2">
            {p.report ? <a href={p.report} className="btn-secondary">Open the full report</a> : null}
          </div>
        </div>
        <div className="min-w-0 w-full justify-self-center lg:max-w-[calc(55svh*1.2222)] min-[100rem]:max-w-[calc(55svh*1.7778)]">
          <PreconMap page={p} />
        </div>
      </section>

      <section className="flex flex-col gap-1" aria-labelledby="list-title">
        <h2 id="list-title" className="t-section">What&rsquo;s in the box</h2>
        <p className="mb-2 text-(--muted) max-w-[65ch]">{PRECON_GLOSSARY.decklist}</p>
        {/* THE TYPES SIDE BY SIDE AND THE NAMES IN COLUMNS (designer review 2026-09-30, #770): each
          *  type was one running line of names, 3,600px long at 3840. */}
        <div className="grid items-start gap-x-8 min-[100rem]:grid-cols-2 min-[200rem]:grid-cols-4">
        {p.decklist.map((g) => (
          <div key={g.group} className="flex flex-col gap-2 border-t border-(--separator) py-3">
            <h3 className="text-sm font-semibold">{g.group} · {g.cards.reduce((t, c) => t + c.count, 0)}</h3>
            <ul className="columns-2 sm:columns-[11rem] gap-x-6 text-sm">{g.cards.map((c) => <li key={c.name} className="break-inside-avoid py-0.5">{c.count > 1 ? `${c.count} ` : ""}<CardLink name={c.name} slug={slugOfName(c.name)} className="hover:text-(--accent)">{c.name}</CardLink></li>)}</ul>
          </div>
        ))}
        </div>
      </section>

      {p.suggestions && p.suggestions.length > 0 ? <Suggestions groups={suggestionViews(p.suggestions, unpagedOf(p))} /> : null}

      {sim && preconSimOn() ? <PreconSim sim={sim} /> : null}

      {siblings.length ? (
        <section className="flex flex-col gap-2">
          <h2 className="t-section">Other {p.setName} precons</h2>
          <p className="text-(--muted) max-w-[65ch]">{PRECON_GLOSSARY.siblings}</p>
          <div className="flex flex-wrap gap-2">
            {siblings.map((s) => <Link key={s.slug} to={`/precons/${s.slug}`} className="inline-flex min-h-11 items-center rounded-full border border-(--separator) px-4 text-sm hover:border-(--foreground)">{s.name}</Link>)}
          </div>
        </section>
      ) : null}
    </div>
  );
}

const unpagedOf = (p: Page): ReadonlySet<string> => new Set(p.unpaged ?? []);

/** THE SUGGESTION BLOCK (#1921), the twin of the crawler's: both are written from `suggestionViews`. Per job, the deck's cards with their counts and, beside them, the cards not in the deck
 *  that share the job. A deck row carries its counts and nothing else: no mark, colour or icon. One column on a phone, two from `sm`. */
function SuggestRow({ r }: { r: SuggestRowView }) {
  return (
    <li className="flex items-baseline justify-between gap-3 border-b border-(--separator) py-2 min-w-0">
      <CardLink name={r.name} slug={r.slug} className="text-(--accent) hover:underline min-w-0 [overflow-wrap:anywhere]">{r.name}</CardLink>
      <span className="text-sm text-(--muted) tabular-nums text-right">{r.text}{r.note ? ` · ${r.note}` : ""}</span>
    </li>
  );
}
function SuggestGroup({ g }: { g: SuggestGroupView }) {
  return (
    <section aria-labelledby={g.anchor} className="flex flex-col gap-2 min-w-0">
      <h3 id={g.anchor} className="text-sm font-semibold">{g.label}</h3>
      <div className="grid grid-cols-1 gap-x-8 gap-y-4 sm:grid-cols-2 items-start">
        <div className="flex flex-col gap-1 min-w-0">
          <p className="text-sm text-(--muted) tabular-nums">{g.deckHeading}</p>
          <ul className="list-none p-0 m-0">{g.deck.map((r) => <SuggestRow key={r.name} r={r} />)}</ul>
        </div>
        {g.othersHeading ? (
          <div className="flex flex-col gap-1 min-w-0">
            <p className="text-sm text-(--muted)">{g.othersHeading}</p>
            <ul className="list-none p-0 m-0">{g.others.map((r) => <SuggestRow key={r.name} r={r} />)}</ul>
            {g.more ? <p className="text-sm text-(--muted) tabular-nums py-1">{g.more}</p> : null}
          </div>
        ) : null}
      </div>
    </section>
  );
}
function Suggestions({ groups }: { groups: SuggestGroupView[] }) {
  return (
    <section aria-labelledby="suggest-title" className="flex flex-col gap-4 min-w-0" data-testid="precon-suggestions">
      <div className="flex flex-col gap-2 max-w-[68ch]">
        <h2 id="suggest-title" className="t-section">{SUGGEST_HEADING}</h2>
        <p className="text-(--muted)">{SUGGEST_GLOSSARY}</p>
        <p className="text-(--muted)">{SUGGEST_NOTE}</p>
      </div>
      {groups.map((g) => <SuggestGroup key={g.id} g={g} />)}
    </section>
  );
}

function Fact({ label, value, note }: { label: string; value: React.ReactNode; note?: string }) {
  return (
    <div className="flex min-w-0 sm:min-w-32 flex-col gap-0.5 rounded-(--radius) border border-(--separator) bg-(--surface) px-3 py-2">
      <span className="eyebrow text-(--muted)">{label}</span>
      <b className="text-xl">{value}</b>
      {note ? <span className="text-xs text-(--muted)">{note}</span> : null}
    </div>
  );
}

/** THE COMMANDER'S MAP, FROM THE PAGE FILE (#1937): `OrbitMap` over the data `build-precons` wrote, the commander in the middle. A card read opens the page's own peek; a card with a page links to it
 *  from its menu, a card the page names as text (`unpaged`) and a token do not. A page file with no map data says so: it runs no analysis. */
function PreconMap({ page: p }: { page: Page }) {
  const onPeek = useMapPeek();
  const unpaged = useContext(Unpaged);
  const orbit = p.orbit;
  const start = orbit ? commanderIdOf(orbit, p.commanders) : undefined;
  if (!orbit) return <p className="text-sm text-(--muted)">The map is not available for this precon.</p>;
  const hrefOf = (id: string): string | undefined => {
    const c = orbit.cards[id];
    return !c || c.isToken || unpaged.has(c.name) ? undefined : `/cards/${slugOfName(c.name)}`;
  };
  return (
    <>
      <OrbitMap data={orbit} loadData={async () => orbit} {...(start !== undefined ? { initialFocus: start } : {})} hrefOf={hrefOf} {...(onPeek ? { onPeek: (id: string | null) => { if (id === null) onPeek(null); else if (orbit.cards[id]?.isToken !== true) onPeek(slugOfName(orbit.cards[id]?.name ?? id)); } } : {})} />
      {/* THE MAP'S OWN LINE (#1868), shown with the map. */}
      <p className="mt-2 text-sm text-(--muted) max-w-[65ch]">{PRECON_GLOSSARY.map}</p>
    </>
  );
}
