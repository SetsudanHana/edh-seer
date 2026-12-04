import { useEffect, useState } from "react";
import { comboDeckNamesOf, comboLinesOf, type ComboLines, type ComboSource } from "@edh-seer/matcher/combos-one-short";
import type { AnalyzeResponse } from "../types.js";
import type { RecordSource } from "../lib/analysis-lookup.js";
import { CardLink } from "../components/CardLink.js";
import { deckReadOf, type DeckRead } from "./deck-read.js";
import { NextSection } from "./NextSection.js";
import { ReadShare } from "./ReadShare.js";

/** THE COMBOS SECTION OF THE NEW REPORT (#1943): Commander Spellbook's combos complete in the deck, then those one card short. Facts as Spellbook states them. */
export const COMBOS_GLOSSARY = "These are Commander Spellbook's combos. A combo is complete when every card it names is in the deck, and one card short when exactly one is not. Loops the engine detects itself are not listed yet, and a combo is found through its alphabetically first card, so one whose first card is not in the deck is not listed.";
export const FOLD_LINES = 12;
/** A target of at least 44 px. */
const TAP = "min-h-11 min-w-11 px-1 text-left text-(--accent) hover:underline";

/** A source that can give the combos and read a card's record, not only its read state (`StaticLookup` can; a fixture's plain object may not). */
export const canGiveCombos = (source: RecordSource | null): source is RecordSource & ComboSource =>
  !!source && ["allCombos", "prefetch", "findByName"].every((k) => typeof (source as unknown as Record<string, unknown>)[k] === "function");

const noun = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

interface Computed { lines: ComboLines; read: DeckRead }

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
  const [done, setDone] = useState<Computed | null>(null);
  const usable = canGiveCombos(source);
  useEffect(() => {
    setDone(null);
    setAll(false);
    if (!canGiveCombos(source)) return;
    let live = true;
    void comboLinesOf(source, comboDeckNamesOf(data.report), data.commanderColorIdentity ?? []).then((lines) => {
      if (!live) return;
      const named = new Set([...lines.complete, ...lines.oneShort.flatMap((g) => g.lines)].flatMap((c) => c.cards));
      setDone({ lines, read: deckReadOf(data.report, source, named) });
    }, () => { if (live) setDone(null); });
    return () => { live = false; };
  }, [data, source]);

  const readShare = !usable
    ? <p className="text-sm text-(--muted)">The records for this analysis are not available, so the combos and the read share are not shown.</p>
    : done
      ? <>
        <p className="text-sm text-(--muted)">The read share covers the {done.read.counts["grammar-read"] + done.read.counts["model-read"] + done.read.counts.unread + done.read.missing.reduce((n, e) => n + e.copies, 0)} deck cards named below.</p>
        <ReadShare read={done.read} idPrefix="combos-read-names" />
      </>
      : <p className="text-sm text-(--muted)">Counting the cards.</p>;

  const lines = done?.lines;
  const total = lines ? lines.complete.length + lines.oneShort.reduce((n, g) => n + g.lines.length, 0) : 0;
  // The first `fold` lines in display order: complete lines, then the groups' lines.
  let budget = all ? Infinity : fold;
  const take = <T,>(items: readonly T[]): T[] => { const out = items.slice(0, budget); budget -= out.length; return out; };
  const shownComplete = lines ? take(lines.complete) : [];
  const shownGroups = lines ? lines.oneShort.map((g) => ({ g, shown: take(g.lines) })).filter((x) => x.shown.length > 0) : [];
  const ex = lines?.excluded;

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
        <h3 className="font-semibold">One card short: {lines.oneShort.reduce((n, g) => n + g.lines.length, 0)}</h3>
        {lines.oneShort.length === 0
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
          </ul>}
        {total > fold && (
          <div>
            <button type="button" className={TAP} aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer lines" : `Show all ${total} lines`}</button>
          </div>
        )}
        {ex && (ex.offIdentity > 0 || ex.banned > 0 || ex.notLegal > 0 || ex.notChecked > 0) && (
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
