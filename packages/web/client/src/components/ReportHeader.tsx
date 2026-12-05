import { useEffect, useRef } from "react";
import { stickyPx } from "../lib/sticky-px.js";
import { useLocation, useNavigate } from "react-router";
import type { AnalyzeResponse } from "../types.js";
import { scoreState } from "../lib/deck-gauge.js";
import { TONE_TEXT } from "./Dial.js";
import { ManaSymbols } from "./ManaSymbols.js";
import { findings } from "../lib/findings.js";
import { gapText, headerGaps, type ShortRole } from "../lib/verdict.js";
import { useAdded } from "./card-drawer.js";
import { SurfaceLink } from "./ReportShell.js";
import { identityKey } from "../lib/color-identity.js";
import type { RunDiff } from "../lib/run-diff.js";
import { RunDiffLine, signed } from "./RunDiffLine.js";
import { useDeckActions } from "../lib/deck-actions.js";
import type { ScoreKind } from "../lib/score-band.js";

import { Arrow } from "./icons.js";
/** THE REPORT'S SUMMARY, ON EVERY SURFACE — sticky above the chapters AND above the graph, the
 *  (NOT ON A PHONE: below `sm` it is `static`. Measured at 390 on 2026-09-08, the pinned stack was
 *  the site header 92px, this bar 73px and the chapter rail 53px, 26% of an 844px screen, on the
 *  page with the most to scroll. The summary is read once; the rail is the navigation, and it
 *  stays. `stickyPx` reports 0 for a static bar, so the rail re-stacks itself under the header.)
 *  cards table and the combo list.
 *
 *  It resolves a split the sub-tabs left standing: `HeadlineScores` lived inside the Engine tab and
 *  `CoveragePanel` sat above the tab strip, so the two numbers that qualify everything else were
 *  each reachable from one place only. In one scrolling report there is no "above the tabs" left to
 *  put them in, and a reader 4,000px down had nothing on screen saying what the deck scored or how
 *  much of it the engine read.
 *
 *  NOT THE DIALS THEMSELVES, and that is a deliberate deviation from the journey doc's sketch.
 *  `Dial` draws a 100x56 arc over a 4xl numeral over a tone word; two of those plus the coverage
 *  strip measured ~150px of an 844px phone viewport, permanently, on every surface — a summary that
 *  costs a fifth of the screen it summarises. The readouts below carry the same three facts per
 *  score (name, value, tone) from the same `scoreState`, in one line. The full dials, their input
 *  bullets and their explanations are chapter 2's, which is where a reader who wants them goes.
 *
 *  IT MEASURES ITSELF INTO `--report-header-h`. Everything sticky below has to clear it, and the
 *  previous attempt at that in this app is the live bug R2: `CardList` parked its table header at a
 *  hardcoded `top-[33px]` "offset by the tab strip", the strip's real height depended on type
 *  metrics and the viewport, and the top row scrolled underneath it on a phone. A measured variable
 *  cannot be off by a re-tuned constant. */
export function ReportHeader({ data, diff }: { data: AnalyzeResponse; diff?: RunDiff | null }) {
  const ref = useRef<HTMLElement>(null);
  const navigate = useNavigate();
  const { pathname } = useLocation();
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const write = (): void =>
      document.documentElement.style.setProperty("--report-header-h", stickyPx(el));
    write();
    const ro = new ResizeObserver(write);
    ro.observe(el);
    return () => {
      ro.disconnect();
      document.documentElement.style.removeProperty("--report-header-h");
    };
  }, []);

  const { report } = data;
  const coverage = report.coverage;
  // THE SAME PARTLY-READ RULE `HeadlineScores` AND `DeckGauges` APPLY, read from the same field:
  // the presence of `coverage` IS the signal, because the engine only computes it for a deck it
  // could not fully read. No second threshold is invented here.
  const partial = coverage !== undefined;
  // THE COMMANDER'S NAME OFF THE RATED ROWS, the same read `ReportView` already makes for the
  // coverage panel's "your commander is one of them" line. A two-faced commander rates one row per
  // face, so dedupe on the physical card exactly as that read does.
  const commanders = [...new Set(report.cards.filter((c) => c.isCommander).map((c) => c.cardName ?? c.name))];
  // WHAT THE READER CAME FOR, ONE PRESS AWAY FROM ANYWHERE (roadmap S15, owner call 2026-09-02).
  // Both expert judges of the scrolling report went straight to the diagnosis -- one assembled the
  // deck's whole plan out of chapter 6 rather than chapter 3 -- and chapter 6 is ~7,000px down a
  // 9.6-screen page. The narrative order survives for a first-time reader, who is who it was
  // ordered for; the returning tuner stops paying for it. `findings` is pure and cheap, and
  // `Findings` calls it too, so the count here and the list there cannot disagree.
  const findingCount = findings(report).length;
  const deckActions = useDeckActions();
  const { added } = useAdded();
  const pipCost = identityKey(data.commanderColorIdentity ?? [])
    .split("")
    .map((c) => `{${c}}`)
    .join("");
  return (
    <header
      ref={ref}
      // A LANDMARK, DELIBERATELY. A `<header>` nested inside `<main>` is NOT a banner -- it exposes
      // as generic, so a screen-reader user had no way to reach the two scores and the coverage
      // figure that qualify the whole report. `region` plus a name gives it one.
      role="region"
      aria-label="Deck summary"
      className="max-sm:static sticky top-[var(--site-header-h,0px)] z-20 -mx-1 px-1 bg-(--background) border-b border-(--separator) py-2"
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 min-w-0">
        {commanders.length > 0 ? (
          <span className="flex items-center gap-2 min-w-0">
            <span className="text-sm font-semibold truncate max-w-[18ch] sm:max-w-[32ch]">
              {commanders.join(" & ")}
            </span>
            {pipCost ? <ManaSymbols cost={pipCost} /> : null}
          </span>
        ) : null}
        {report.synergyOverall !== undefined ? (
          <HeaderScore
            name="Synergy" value={report.synergyOverall} partial={partial}
            delta={diff?.synergy ? signed(diff.synergy.from, diff.synergy.to) : undefined}
          />
        ) : null}
        {report.buildScore !== undefined ? (
          // `buildScore` counts roles off printed text, which an unread card still has, so it keeps
          // its band where synergy loses its own. The split is the gate's, not a new one.
          <HeaderScore
            name="Build" value={report.buildScore} kind="build" gaps={headerGaps(report).filter((g) => g.short > 0)}
            delta={diff?.build ? signed(diff.build.from, diff.build.to) : undefined}
          />
        ) : null}
        {/* THE CARDS THIS RUN ADDED, COUNTED (roadmap S9), in the one bar on screen in every
          *  chapter; it travels to /cards, the one place each is named with its "new" mark.
          *  `SurfaceLink` keeps the deck in the URL across that navigation. Absent at zero. */}
        {added.size > 0 ? (
          <SurfaceLink to="/analysis/cards" className="eyebrow text-(--accent) hover:underline underline-offset-2">
            {added.size} new
          </SurfaceLink>
        ) : null}
        {findingCount > 0 ? (
          <button
            type="button"
            // FROM A REFERENCE SURFACE IT HAS TO TRAVEL FIRST. `#fix` does not exist on `/cards`,
            // so the chapters are routed to and the scroll happens on the next frame, once the
            // section it names is in the document.
            onClick={() => {
              // ONE FRAME IS NOT ENOUGH, measured on the live page: the navigation returns, the
              // next frame runs before React has committed the chapters, `getElementById` is null
              // and the reader lands at the top of the report having pressed "2 findings". So it
              // waits for the section to EXIST, capped at ~30 frames so a route that never mounts
              // one cannot spin.
              const go = (tries = 0): void => {
                const el = document.getElementById("fix");
                if (el) return el.scrollIntoView({ behavior: "smooth", block: "start" });
                if (tries < 30) requestAnimationFrame(() => go(tries + 1));
              };
              if (pathname === "/") return go();
              navigate({ pathname: "/", hash: window.location.hash });
              go();
            }}
            /* 32px on the block axis, not 44. The 44px recommendation is for a PRIMARY action;
             * this is a shortcut to something the rail also reaches, and at 44 it forced its own
             * line in the pinned bar -- 85px of header plus a 58px rail is 143px of an 844px phone
             * viewport, on a bar a judge already called too expensive at 117. Comfortably over the
             * 24px WCAG 2.5.8 floor, and the horizontal padding gives it real width. */
            className="eyebrow text-(--accent) whitespace-nowrap min-h-[32px] px-2 -mx-1"
          >
            {findingCount} {findingCount === 1 ? "suggestion" : "suggestions"} <Arrow dir="down" />
          </button>
        ) : null}
        {coverage ? (
          <span className="flex items-center gap-2 min-w-0">
            <span aria-hidden="true" className="block h-1.5 w-16 rounded-full bg-(--surface-tertiary) overflow-hidden">
              <span
                className="block h-full rounded-full bg-(--fill)"
                style={{ width: `${Math.round((coverage.resolved > 0 ? coverage.derived / coverage.resolved : 0) * 100)}%` }}
              />
            </span>
            {/* The chapter-1 panel carries the caveat, the names and the hatch legend. This is the
              *  figure alone, so a reader deep in the cards table still knows which denominator
              *  every synergy number on this report was computed over. */}
            <span className="text-xs text-(--muted) stat-num whitespace-nowrap">
              {coverage.derived} of {coverage.resolved} read
            </span>
          </span>
        ) : null}
        {/* THE NEW REPORT, ONE LINK (#1962), here because this bar is the one thing on screen on every surface
          *  (chapters and the three /analysis tabs share it). `SurfaceLink` carries the deck hash, so the new
          *  report opens on the same deck; the query it also carries is only the game state (`speed`,
          *  `monarch`, ...), which /report/next ignores except to keep it, and never `plan`. */}
        <SurfaceLink to="/report/next" className="eyebrow text-(--accent) hover:underline underline-offset-2 inline-flex items-center min-h-11">
          Read this deck in the new report
        </SurfaceLink>
        {/* THE DECK'S ACTIONS END THE ROW (UI review 2026-09-25), replacing the 70px deck bar that
          *  sat above it on every surface. `ml-auto` pins them right while the row has room and
          *  lets them take their own line when it does not. */}
        {deckActions ? <div className="ml-auto">{deckActions}</div> : null}
      </div>
      {/* WHAT YOUR EDIT DID, ON EVERY SURFACE (roadmap S9). Its own line rather than a seventh item
        *  in the row above: that row already wraps at 390px, and an item of variable length would
        *  push the scores onto a second line on a phone.
        *
        *  Absent on run one and on any run whose diff is null, so a first-time reader pays nothing.
        *  `--report-header-h` is written by a ResizeObserver, so everything sticky below re-clears
        *  the header when this line appears or is dismissed -- no second constant to keep in step. */}
      <RunDiffLine diff={diff ?? null} />
    </header>
  );
}

/** One score, one line: the name, the number and the word `scoreState` gives it. The tone colour is
 *  `Dial`'s own `TONE_TEXT` map rather than a second table, so the header and the dial two screens
 *  down cannot come to disagree about what 3.4 is called. */
function HeaderScore({ name, value, partial, delta, kind, gaps }: {
  name: string;
  /** Which band words the reading uses; see `ScoreKind`. */
  kind?: ScoreKind;
  value: number;
  partial?: boolean;
  /** ALREADY FORMATTED, by `RunDiffLine`'s `signed` -- one formatter, so the header and the line
   *  under it cannot come to print the same move two ways. */
  delta?: string;
  /** THE BUILD SCORE'S GAP (#1087): the band word stays the score's, and when a role is short the
   *  gap follows it in the Roles shelf's own words. Absent when nothing is short. */
  gaps?: ShortRole[];
}) {
  const reading = scoreState(value, partial, kind);
  const first = gaps?.[0];
  // #1160 (reverses #1087's form): a short role LEADS and the number follows muted; the band word
  // is shown only when nothing is short, so the header never says "on target" beside a shortfall.
  const number = (
    <span className={`text-base font-semibold stat-num leading-none ${first ? "text-(--muted)" : ""}`}>
      {value.toFixed(1)}<span className="text-(--muted) text-xs font-normal">/5</span>
    </span>
  );
  const deltaEl = delta ? (
    // THE DIRECTION IS THE SIGN, and the tone only agrees with it (WCAG 1.4.1). Higher is better,
    // so up is success and down is danger -- never `--muted`, which would repeat the number.
    <span className={`text-xs stat-num ${delta.startsWith("+") ? "text-(--success)" : "text-(--danger)"}`}>
      {delta}
    </span>
  ) : null;
  return (
    // ON A PHONE THE SCORE TAKES ITS OWN LINE UNDER THE GAP (`max-sm:flex-col`): each row stays
    // `whitespace-nowrap`, the bar is static below `sm`, and the gap is one short line.
    <span className="flex items-baseline gap-x-1.5 max-sm:flex-col max-sm:items-start">
      <span className="flex items-baseline gap-1.5 whitespace-nowrap">
        <span className="eyebrow text-(--muted)">{name}</span>
        {first ? (
          // The Roles shelf's own tone for a shortfall, `--warning`, and its words: "3 short".
          <span data-build-gap className="text-xs text-(--warning)">
            {gapText(gaps!)}
          </span>
        ) : (
          <>
            {/* THE SCALE IS PART OF THE NUMBER: the `/5` is a chapter away otherwise. */}
            {number}
            {deltaEl}
            <span data-tone={reading.tone} className={`text-xs ${TONE_TEXT[reading.tone]}`}>{reading.label}</span>
          </>
        )}
      </span>
      {first ? (
        <span className="flex items-baseline gap-1.5 whitespace-nowrap">
          <span aria-hidden="true" className="text-xs text-(--muted) max-sm:hidden">·</span>
          {number}
          {deltaEl}
        </span>
      ) : null}
    </span>
  );
}
