import { useEffect, useMemo, useRef, useState } from "react";
import { comboCompleteOf, comboDeckNamesOf, comboOneAwayOf, type CompleteLines, type ComboLines, type ComboSource } from "@edh-seer/matcher/combos-one-short";
import type { AnalyzeResponse } from "../types.js";
import type { RecordSource } from "../lib/analysis-lookup.js";
import { CardLink } from "../components/CardLink.js";
import { deckReadOf } from "./deck-read.js";
import { NextSection } from "./NextSection.js";
import { ReadShare } from "./ReadShare.js";

/** THE COMBOS SECTION OF THE NEW REPORT (#1943): Commander Spellbook's combos complete in the deck, then those one card away. Facts as Spellbook states them. */
export const COMBOS_GLOSSARY = "These are Commander Spellbook's combos. A combo is complete when every card it names is in the deck, and one card away when exactly one is not. Loops the engine detects itself are not listed yet. Lines one card away come from combos the site can load from this deck's cards, so some are not listed yet.";
export const FOLD_LINES = 12;
/** A target of at least 44 px. */
const TAP = "min-h-11 min-w-11 px-1 text-left text-(--accent) hover:underline";

/** A source that can give the combos and read a card's record, not only its read state (`StaticLookup` can; a fixture's plain object may not). */
export const canGiveCombos = (source: RecordSource | null): source is RecordSource & ComboSource =>
  !!source && ["allCombos", "prefetch", "findByName"].every((k) => typeof (source as unknown as Record<string, unknown>)[k] === "function");

const OPEN_LABEL = "Show lines one card away";
const noun = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

type Away = Pick<ComboLines, "oneShort" | "excluded">;

function Facts({ requires, result }: { requires: readonly string[]; result: string }): React.JSX.Element {
  return (
    <>
      {requires.length > 0 && <span className="block text-(--muted)">Also needs: {requires.map((r) => `“${r}”`).join(", ")}</span>}
      <span className="block text-(--muted)">Result: “{result}”</span>
    </>
  );
}

export function Combos({ data, source, fold = FOLD_LINES }: { data: AnalyzeResponse; source: RecordSource | null; fold?: number }): React.JSX.Element {
  const [all, setAll] = useState(false);
  const [first, setFirst] = useState<CompleteLines | null>(null);
  // The one-away list is read on request: `open` is the button's state, `away` what the read gave, `status` where the read is.
  const [open, setOpen] = useState(false);
  const [away, setAway] = useState<Away | null>(null);
  const [status, setStatus] = useState<"idle" | "loading" | "error">("idle");
  const usable = canGiveCombos(source);
  const deckNames = useMemo(() => comboDeckNamesOf(data.report), [data]);
  // Which deck and source a read belongs to: a read that finishes after they changed is dropped.
  const generation = useRef(0);
  useEffect(() => {
    generation.current++;
    setFirst(null); setAway(null); setOpen(false); setStatus("idle"); setAll(false);
    if (!canGiveCombos(source)) return;
    let live = true;
    void comboCompleteOf(source, deckNames).then((r) => { if (live) setFirst(r); }, () => { if (live) setFirst(null); });
    return () => { live = false; };
  }, [data, source, deckNames]);

  const press = (): void => {
    if (open) { setOpen(false); return; }
    setOpen(true);
    if (away || !first || !canGiveCombos(source)) return;
    setStatus("loading");
    const mine = generation.current;
    void comboOneAwayOf(source, first.candidates, deckNames, data.commanderColorIdentity ?? []).then(
      (r) => { if (mine === generation.current) { setAway(r); setStatus("idle"); } },
      () => { if (mine === generation.current) { setStatus("error"); setOpen(false); } },
    );
  };

  const shownAway = open ? away : null;
  const done = useMemo(() => {
    if (!first || !canGiveCombos(source)) return null;
    const named = new Set([...first.complete, ...(shownAway?.oneShort.flatMap((g) => g.lines) ?? [])].flatMap((c) => c.cards));
    return { read: deckReadOf(data.report, source, named) };
  }, [first, shownAway, source, data]);

  const readShare = !usable
    ? <p className="text-sm text-(--muted)">This analysis has no card records to read, so the combos and the read share are not shown.</p>
    : done
      ? <>
        <p className="text-sm text-(--muted)">The read share covers the {done.read.counts["grammar-read"] + done.read.counts["model-read"] + done.read.counts.unread + done.read.missing.reduce((n, e) => n + e.copies, 0)} deck cards named below.</p>
        <ReadShare read={done.read} idPrefix="combos-read-names" />
      </>
      : <p className="text-sm text-(--muted)">Counting the cards.</p>;

  const lines = first ? { complete: first.complete, oneShort: shownAway?.oneShort ?? [] } : null;
  const total = lines ? lines.complete.length + lines.oneShort.reduce((n, g) => n + g.lines.length, 0) : 0;
  // The first `fold` lines in display order: complete lines, then the groups' lines.
  let budget = all ? Infinity : fold;
  const take = <T,>(items: readonly T[]): T[] => { const out = items.slice(0, budget); budget -= out.length; return out; };
  const shownComplete = lines ? take(lines.complete) : [];
  const shownGroups = lines ? lines.oneShort.map((g) => ({ g, shown: take(g.lines) })).filter((x) => x.shown.length > 0) : [];
  const ex = shownAway?.excluded;

  return (
    <NextSection id="combos" title="Combos" glossary={COMBOS_GLOSSARY} readShare={readShare}>
      {lines && <>
        <h3 className="font-semibold">Complete in this deck: {lines.complete.length}</h3>
        {lines.complete.length === 0
          ? <p className="text-sm text-(--muted)">No combo here has every one of its cards in the deck.</p>
          : <ul className="flex flex-col gap-2 text-sm">
            {shownComplete.map((c, i) => (
              <li key={`${c.cards.join("|")}::${c.result}::${i}`}>
                <span>{c.cards.join(" + ")}</span>
                <Facts requires={c.requires ?? []} result={c.result} />
              </li>
            ))}
          </ul>}
        <div>
          <button type="button" className={TAP} aria-expanded={open} onClick={press}>{OPEN_LABEL}</button>
          {status === "loading" && <span className="ml-2 text-sm text-(--muted)" role="status">Reading the cards one away…</span>}
        </div>
        {status === "error" && <p className="text-sm text-(--muted)" role="alert">The cards one away could not be read. Press the button to try again.</p>}
        {shownAway && <h3 className="font-semibold">One card away: {lines.oneShort.reduce((n, g) => n + g.lines.length, 0)}</h3>}
        {shownAway && (lines.oneShort.length === 0
          ? <p className="text-sm text-(--muted)">No combo that the deck holds all but one card of is listed.</p>
          : <ul className="flex flex-col gap-3 text-sm">
            {shownGroups.map(({ g, shown }) => (
              <li key={g.missing}>
                <p>
                  {g.paged
                    ? <CardLink name={g.missing} className={`inline-flex items-center ${TAP}`}>{g.missing}</CardLink>
                    : <span>{g.missing}</span>}
                  {" "}is not in the deck; it completes {noun(g.lines.length, "line", "lines")}.
                </p>
                <ul className="flex flex-col gap-2 pl-4">
                  {shown.map((l) => (
                    <li key={`${l.cards.join("|")}::${l.result}`}>
                      <span>The deck holds {l.held.length} of these {l.cards.length} cards: {l.held.join(" + ")}.</span>
                      <Facts requires={l.requires} result={l.result} />
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>)}
        {total > fold && (
          <div>
            <button type="button" className={TAP} aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer lines" : `Show all ${total} lines`}</button>
          </div>
        )}
        {shownAway && ex && (ex.offIdentity > 0 || ex.banned > 0 || ex.notLegal > 0 || ex.notChecked > 0) && (
          <ul className="text-sm text-(--muted)">
            {ex.offIdentity > 0 && <li>{noun(ex.offIdentity, "line needs", "lines need")} a card outside the deck's colours.</li>}
            {ex.banned > 0 && <li>{noun(ex.banned, "line needs", "lines need")} a card banned in Commander.</li>}
            {ex.notLegal > 0 && <li>{noun(ex.notLegal, "line needs", "lines need")} a card that is not legal in Commander.</li>}
            {ex.notChecked > 0 && <li>{noun(ex.notChecked, "line needs", "lines need")} a card whose record could not be read, so it was not checked.</li>}
          </ul>
        )}
      </>}
    </NextSection>
  );
}
