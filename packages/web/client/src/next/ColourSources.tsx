import { useEffect, useMemo, useRef, useState } from "react";
import type { AnalyzeResponse } from "../types.js";
import type { RecordSource } from "../lib/analysis-lookup.js";
import { colourCurves, GOLD_ASSUMPTION, type ColourCurve, type ColourCurves, type ConditionalSeries, type DemandGroup, type FixerFacts } from "@edh-seer/matcher/colour-curves";
import { ManaSymbols } from "../components/ManaSymbols.js";
import { deckReadOf, type DeckRead } from "./deck-read.js";
import { NextSection } from "./NextSection.js";
import { ReadShare } from "./ReadShare.js";
import { ColourChart, bandCell, BAND_DASH } from "./ColourChart.js";
import { COLOUR_NAME, COLOUR_VAR, COVERS_WORDS, FIXER_TURNS, colourInputOf, goldCost, goldGroupCount, noun, percent, pipCost, shownColours } from "./colour-sources.js";
import { canGiveTags } from "./supply-demand.js";

/** THE COLOUR SOURCES BY TURN SECTION OF THE NEW REPORT (#1954): per colour, the sources that can tap for it by each turn, the chance of holding one, two or three of them,
 *  the cards that ask for the colour and when, the fixers, and the gold costs on request. Distributions only: no target, no verdict, no gap, and nothing is sorted by one.
 *  The numbers are `@edh-seer/matcher/colour-curves`'; this lays them out. */
export const COLOUR_GLOSSARY = "For each colour: how many of your sources can tap for it by each turn, how likely you are to hold one, two or three of them, and which cards ask for it when.";
export const COLOUR_ASSUMPTIONS = "Due turn is the card's mana value, X is counted as 1, and a source counts from the first turn it can tap.";
/** A target of at least 44 px. */
const TAP = "min-h-11 min-w-11 px-2 text-left text-(--accent) hover:underline";
const BOX = "border border-(--separator) rounded-(--radius)";
const goldLabel = (n: number): string => `Show the gold costs (${noun(n, "group", "groups")})`;

interface Built { curves: ColourCurves; read: DeckRead; missing: string[]; deck: Awaited<ReturnType<typeof colourInputOf>> }
type Gold = Pick<ColourCurves, "gold" | "goldNotComputed" | "goldAssumption">;

/** The demand marks of one colour: one per (pips, due turn), each opening its names. */
function DemandMarks({ colour, demand }: { colour: ColourCurve["colour"]; demand: readonly DemandGroup[] }): React.JSX.Element | null {
  const [open, setOpen] = useState<string | null>(null);
  if (demand.length === 0) return <p className="text-sm text-(--muted)">No card asks for {COLOUR_NAME[colour].toLowerCase()}.</p>;
  const ordered = [...demand].sort((a, b) => a.turn - b.turn || b.pips - a.pips);
  return (
    <div className="flex flex-col gap-1" data-demand={colour}>
      <ul className="flex flex-wrap gap-1">
        {ordered.map((d) => {
          const key = `${d.pips}:${d.turn}`, id = `colour-${colour}-demand-${d.pips}-${d.turn}`;
          return (
            <li key={key}>
              <button type="button" className={`${TAP} ${BOX} inline-flex items-center gap-1`} aria-expanded={open === key} aria-controls={id} onClick={() => setOpen(open === key ? null : key)}>
                <span>T{d.turn}</span><span aria-hidden="true">·</span><ManaSymbols cost={pipCost(colour, d.pips)} /><span aria-hidden="true">·</span><span>{noun(d.cards, "card", "cards")}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {ordered.map((d) => {
        const key = `${d.pips}:${d.turn}`;
        return open === key && <ul key={key} id={`colour-${colour}-demand-${d.pips}-${d.turn}`} className="flex flex-col text-sm pl-2">{[...d.names].sort().map((n, i) => <li key={`${n}${i}`} className="min-h-11 flex items-center border-b border-(--separator)">{n}</li>)}</ul>;
      })}
    </div>
  );
}

/** The figures of the chosen turn, in a small table. */
function TurnTable({ curve, turn, fixersOut }: { curve: ColourCurve; turn: number; fixersOut: string[] }): React.JSX.Element {
  const i = turn - 1;
  const due = curve.demand.filter((d) => d.turn === turn);
  return (
    <table className="w-full text-sm" data-turn-table={turn}>
      <caption className="text-left font-semibold">{COLOUR_NAME[curve.colour]} on turn {turn}</caption>
      <tbody>
        <tr className="border-b border-(--separator)"><th scope="row" className="text-left font-normal py-1 pr-2 align-top">Sources (S)</th><td className="font-mono">{curve.online[i]}</td></tr>
        {curve.atLeast.map((a) => (
          <tr key={a.k} className="border-b border-(--separator)"><th scope="row" className="text-left font-normal py-1 pr-2 align-top">Holding at least {a.k}</th><td className="font-mono">{bandCell(a, i)}</td></tr>
        ))}
        <tr className="border-b border-(--separator)"><th scope="row" className="text-left font-normal py-1 pr-2 align-top">Cards due</th><td>{due.length === 0 ? "none" : due.map((d) => `${d.pips} ${COLOUR_NAME[curve.colour].toLowerCase()} ${d.pips === 1 ? "pip" : "pips"}: ${noun(d.cards, "card", "cards")}`).join("; ")}</td></tr>
        <tr><th scope="row" className="text-left font-normal py-1 pr-2 align-top">Fixers out</th><td>{fixersOut.length === 0 ? "none" : fixersOut.join(", ")}</td></tr>
      </tbody>
    </table>
  );
}

/** One colour: its pip and total, the chart, the turn stepper and detail, the demand marks. The chosen turn is this block's own. */
function ColourBlock({ curve, conditional, fixers }: { curve: ColourCurve; conditional: ConditionalSeries | undefined; fixers: readonly FixerFacts[] }): React.JSX.Element {
  const [turn, setTurn] = useState<number | null>(null);
  const last = curve.online.length;
  const step = (by: number) => setTurn((t) => (t === null ? (by > 0 ? 1 : null) : Math.min(last, Math.max(1, t + by))));
  const fixersOut = turn === null ? [] : fixers.filter((f) => f.colours.includes(curve.colour) && f.outTurn !== null && f.outTurn <= turn).map((f) => f.name).sort();
  const dueTurns = [...new Set(curve.demand.map((d) => d.turn))].filter((t) => t <= last);
  const shortLibrary = curve.atLeast.some((a) => !a.mulligan);
  return (
    <div className={`${BOX} p-3 flex flex-col gap-3 min-w-0`} role="group" aria-label={COLOUR_NAME[curve.colour]} data-colour={curve.colour}>
      <h3 className="t-subsection flex items-center gap-2"><ManaSymbols cost={pipCost(curve.colour, 1)} /><span className="font-mono">{noun(curve.supplied, "source", "sources")}</span></h3>
      <div
        tabIndex={0} role="group" aria-label={`${COLOUR_NAME[curve.colour]} chart. Use the left and right arrow keys to change the turn.`}
        className="min-w-0"
        onKeyDown={(e) => { if (e.key === "ArrowRight") { e.preventDefault(); step(1); } else if (e.key === "ArrowLeft") { e.preventDefault(); step(-1); } }}
      >
        <ColourChart curve={curve} conditional={conditional} selected={turn} onSelect={setTurn} dueTurns={dueTurns} />
      </div>
      <div className="flex items-center gap-2" role="group" aria-label={`${COLOUR_NAME[curve.colour]} turn`}>
        <button type="button" className={`${BOX} min-h-11 min-w-11 px-3`} aria-label="Previous turn" disabled={turn === null || turn <= 1} onClick={() => step(-1)}>Previous</button>
        <span className="font-mono min-w-16 text-center" aria-live="polite">{turn === null ? "No turn" : `Turn ${turn}`}</span>
        <button type="button" className={`${BOX} min-h-11 min-w-11 px-3`} aria-label="Next turn" disabled={turn !== null && turn >= last} onClick={() => step(1)}>Next</button>
      </div>
      {turn === null ? <p className="text-sm text-(--muted)">Choose a turn, on the chart or with the buttons, to see its figures.</p> : <TurnTable curve={curve} turn={turn} fixersOut={fixersOut} />}
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-(--muted)" aria-label="Key">
        <li className="flex items-center gap-1"><Swatch colour={curve.colour} width={2.5} />Sources that can tap by that turn (S, left scale)</li>
        {curve.atLeast.map((a) => <li key={a.k} className="flex items-center gap-1"><Swatch colour={curve.colour} width={1} dash={BAND_DASH[a.k]} />Chance of holding at least {a.k} (right scale)</li>)}
        {conditional && <li className="flex items-center gap-1"><Swatch colour={curve.colour} width={2} dash="7 4" />S {conditional.condition}</li>}
      </ul>
      <p className="text-sm text-(--muted)">Each chance runs between its two ends: no mulligan and a free mulligan.{shortLibrary ? " The library is under 7 cards, so no seven-card hand exists and each chance is a single line, with no free-mulligan end." : ""}</p>
      <DemandMarks colour={curve.colour} demand={curve.demand} />
    </div>
  );
}

function Swatch({ colour, width, dash }: { colour: ColourCurve["colour"]; width: number; dash?: string }): React.JSX.Element {
  return <svg viewBox="0 0 24 6" className="w-6 h-2 shrink-0" aria-hidden="true"><line x1={0} x2={24} y1={3} y2={3} stroke={COLOUR_VAR[colour]} strokeWidth={width} strokeDasharray={dash} /></svg>;
}

function Fixers({ curves }: { curves: ColourCurves }): React.JSX.Element | null {
  if (curves.fixers.length === 0) return null;
  return (
    <div className="flex flex-col gap-2" data-fixers>
      <h3 className="t-subsection">Fixers</h3>
      <ul className="flex flex-col gap-2">
        {curves.fixers.map((f) => (
          <li key={f.name} className={`${BOX} p-3 flex flex-col gap-1`} data-fixer={f.name}>
            <p className="font-semibold">{f.name}{f.copies > 1 ? ` ×${f.copies}` : ""}</p>
            <p className="flex flex-wrap items-center gap-x-2 text-sm">Grants <ManaSymbols cost={f.colours.map((c) => pipCost(c, 1)).join("")} /> · reaches {COVERS_WORDS[f.covers]}</p>
            <p className="text-sm">{f.outTurn === null ? "Cannot be out by turn 15." : `First out on turn ${f.outTurn}.`}</p>
            <p className="text-sm font-mono">{FIXER_TURNS.map((t) => `Seen by turn ${t}: ${percent(f.pSeen[t - 1]!)}`).join(" · ")}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The gold groups: stacked cards on a phone, a table from a wide screen. One DOM, restyled. */
function GoldTable({ gold }: { gold: Gold }): React.JSX.Element {
  const cell = "max-md:flex max-md:justify-between max-md:gap-3 md:py-2 md:pr-3 align-top max-md:before:content-[attr(data-label)] max-md:before:text-(--muted) max-md:before:shrink-0";
  // The two probability labels are long on a phone: they wrap beside the figure instead of pushing it out of the card.
  const figure = cell.replace("max-md:before:shrink-0", "max-md:before:min-w-0");
  return (
    <div className="flex flex-col gap-3" data-gold-table>
      {gold.gold.length === 0
        ? <p className="text-sm text-(--muted)">No two or three colour cost group is computed for this deck.</p>
        : (
          <table className="relative w-full text-sm text-left">
            <thead className="max-md:sr-only">
              <tr className="border-b border-(--separator)"><th scope="col" className="py-2 pr-3">Colours</th><th scope="col" className="pr-3">Due turn</th><th scope="col" className="pr-3">Cards</th><th scope="col" className="pr-3">Each colour alone (the lowest), with a free mulligan</th><th scope="col">All together, with a free mulligan</th></tr>
            </thead>
            <tbody>
              {gold.gold.map((g) => (
                <tr key={`${goldCost(g.colours, g.pips)}:${g.turn}`} className={`md:border-b md:border-(--separator) max-md:flex max-md:flex-col max-md:gap-1 max-md:mb-2 max-md:p-3 max-md:border max-md:border-(--separator) max-md:rounded-(--radius)`} data-gold-group>
                  <td className={cell} data-label="Colours"><ManaSymbols cost={goldCost(g.colours, g.pips)} /></td>
                  <td className={cell} data-label="Due turn">{g.turn}</td>
                  <td className={cell} data-label="Cards"><span>{noun(g.cards, "card", "cards")}: {g.names.join(", ")}</span></td>
                  <td className={`${figure} font-mono`} data-label="Each colour alone (the lowest), with a free mulligan">{percent(g.pEach)}</td>
                  <td className={`${figure} font-mono`} data-label="All together, with a free mulligan">{percent(g.pJoint)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      {gold.goldNotComputed.length > 0 && (
        <div className="flex flex-col gap-1" data-gold-not-computed>
          <p className="font-semibold text-sm">Not computed</p>
          <ul className="flex flex-col gap-1 text-sm">
            {gold.goldNotComputed.map((g) => (
              <li key={`${goldCost(g.colours, g.pips)}:${g.turn}`} className="flex flex-wrap items-center gap-x-2">
                <ManaSymbols cost={goldCost(g.colours, g.pips)} /><span>due turn {g.turn}, {noun(g.cards, "card", "cards")} ({g.names.join(", ")}): {g.reason}.</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="text-sm text-(--muted)">{gold.goldAssumption || GOLD_ASSUMPTION}</p>
    </div>
  );
}

export function ColourSources({ data, source, compute = colourCurves }: {
  data: AnalyzeResponse;
  source: RecordSource | null;
  /** The computation, injectable so a test can count calls or fail one. */
  compute?: typeof colourCurves;
}): React.JSX.Element {
  const [built, setBuilt] = useState<Built | null>(null);
  const [failed, setFailed] = useState(false);
  // The gold table is read on request: `open` is the button's state, `gold` what the read gave, `status` where the read is.
  const [open, setOpen] = useState(false);
  const [gold, setGold] = useState<Gold | null>(null);
  const [status, setStatus] = useState<"idle" | "loading" | "error">("idle");
  const usable = canGiveTags(source);
  // Which deck and source a read belongs to: a read that finishes after they changed is dropped.
  const generation = useRef(0);
  // ONCE PER DECK, without gold: the effect is keyed on the analysis and its source, as the other sections' are.
  useEffect(() => {
    generation.current++;
    setBuilt(null); setFailed(false); setOpen(false); setGold(null); setStatus("idle");
    if (!canGiveTags(source)) return;
    let live = true;
    void colourInputOf(data.report, source).then((input) => {
      if (!live) return;
      const curves = compute(input.deck, input.commanders, { gold: false });
      setBuilt({ curves, read: deckReadOf(data.report, source, new Set(curves.sourceNames)), missing: input.missing, deck: input });
    }).catch((err: unknown) => { console.warn("[colour-sources] failed", err); if (live) setFailed(true); });
    return () => { live = false; };
  }, [data, source, compute]);

  const press = (): void => {
    if (open) { setOpen(false); return; }
    setOpen(true);
    if (gold || !built) return;
    setStatus("loading");
    const mine = generation.current;
    // One turn of the event loop, so the loading state is painted before the joints are worked.
    void new Promise<ColourCurves>((resolve, reject) => setTimeout(() => { try { resolve(compute(built.deck.deck, built.deck.commanders)); } catch (e) { reject(e); } }, 0)).then(
      (r) => { if (mine === generation.current) { setGold({ gold: r.gold, goldNotComputed: r.goldNotComputed, goldAssumption: r.goldAssumption }); setStatus("idle"); } },
      () => { if (mine === generation.current) { setStatus("error"); setOpen(false); } },
    );
  };

  const shown = useMemo(() => (built ? shownColours(built.curves, data.commanderColorIdentity) : []), [built, data]);
  const groups = built ? goldGroupCount(built.curves) : 0;
  const conditionalOf = (c: ColourCurve["colour"]) => built?.curves.conditional.find((x) => x.colour === c);

  const readShare = !usable
    ? <p className="text-sm text-(--muted)">The records for this analysis are not available, so the colour sources and the read share are not shown.</p>
    : failed
      ? <p className="text-sm text-(--muted)">The colour sources could not be worked out for this deck.</p>
      : built
        ? <>
          <p className="text-sm text-(--muted)">The read share covers the {built.read.counts["grammar-read"] + built.read.counts["model-read"] + built.read.counts.unread + built.read.missing.reduce((n, e) => n + e.copies, 0)} cards named as colour sources in this section.</p>
          <ReadShare read={built.read} idPrefix="colour-read-names" />
          {built.curves.unreadSources.length > 0 && <p className="text-sm text-(--muted)" data-unread-sources>Sources not read: {built.curves.unreadSources.join(", ")}, counted as no colour.</p>}
        </>
        : <p className="text-sm text-(--muted)">Counting the cards.</p>;

  return (
    <NextSection id="colour-sources" title="Colour sources by turn" glossary={`${COLOUR_GLOSSARY} ${COLOUR_ASSUMPTIONS}`} readShare={readShare} wide>
      {built && built.missing.length > 0 && <p className="text-sm text-(--muted)">{noun(built.missing.length, "card was", "cards were")} not found in the records and {built.missing.length === 1 ? "is" : "are"} not counted.</p>}
      {built && shown.length === 0 && <p className="text-sm text-(--muted)">No colour of this deck has a source or a card that asks for it.</p>}
      {built && shown.length > 0 && (
        <div className="grid grid-cols-1 min-[130rem]:grid-cols-[minmax(0,7fr)_minmax(0,3fr)] gap-8 items-start" data-colour-layout>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,18rem),1fr))] gap-4" data-colour-blocks>
            {shown.map((c) => <ColourBlock key={c.colour} curve={c} conditional={conditionalOf(c.colour)} fixers={built.curves.fixers} />)}
          </div>
          <div className="flex flex-col gap-6 min-w-0" data-colour-side>
            <Fixers curves={built.curves} />
            {groups > 0 && (
              <div className="flex flex-col gap-2" data-gold>
                <h3 className="t-subsection">Gold costs</h3>
                <div className="flex flex-wrap items-center gap-2">
                  <button type="button" className={`${TAP} ${BOX}`} aria-expanded={open} aria-controls="colour-gold" onClick={press}>{goldLabel(groups)}</button>
                  {status === "loading" && <span className="text-sm text-(--muted)" role="status">Working out the gold costs…</span>}
                </div>
                {status === "error" && <p className="text-sm text-(--muted)" role="alert">The gold costs could not be worked out. Press the button to try again.</p>}
                <div id="colour-gold">{open && gold && <GoldTable gold={gold} />}</div>
              </div>
            )}
          </div>
        </div>
      )}
    </NextSection>
  );
}
