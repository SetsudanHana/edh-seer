import { useEffect, useState } from "react";
import type { AnalyzeResponse } from "../types.js";
import type { RecordSource } from "../lib/analysis-lookup.js";
import { CHEAP_COMBO_MV } from "@edh-seer/matcher/brackets";
import { bracketFactsOf, namedCardsOf, type BracketFacts as Facts, type FactCombo } from "@edh-seer/matcher/bracket-facts";
import { earlyGameSentence, gameChangerSentences, NOT_READ_LINE, twoCardSentences } from "./bracket-limits.js";
import { deckReadOf, type DeckRead } from "./deck-read.js";
import { NextSection } from "./NextSection.js";
import { ReadShare } from "./ReadShare.js";

/** THE BRACKET FACTS SECTION OF THE NEW REPORT (#1946): the Game Changers and the infinite combos the engine found, each with its cards named, and next to each fact the
 *  official Commander Brackets limit it touches, with the deck's count. It prints no band and never says which bracket the deck is. Sentences come from `bracket-limits`. */
export const BRACKET_GLOSSARY = "Facts the engine found about the deck that the official Commander Brackets limit: Game Changers and infinite combos, with each limit quoted beside the deck's count.";
const TAP = "min-h-11 min-w-11 px-1 text-left text-(--accent) hover:underline";
/** How many combos show before the rest are folded away. */
export const FOLD_ROWS = 12;
const comboText = (c: FactCombo): string => `${c.cards.join(" + ")}${c.requires.length > 0 ? `, and ${c.requires.join(", ")}` : ""}${c.manaValue === undefined ? "" : ` (total mana value ${c.manaValue})`}`;

interface Done { facts: Facts; read: DeckRead }

/** One fact: its count opens the list of names, and the limit sentences sit below it. A count of none has nothing to open. */
function Fact({ id, label, items, sentences, fold }: { id: string; label: string; items: string[]; sentences: string[]; fold: number }): React.JSX.Element {
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  const listId = `bracket-${id}`;
  return (
    <div data-fact={id} className="flex flex-col gap-1">
      {items.length === 0
        ? <p className="min-h-11 flex items-center">{label}: none.</p>
        : <button type="button" className={TAP} aria-expanded={open} aria-controls={listId} onClick={() => setOpen(!open)}>{label}: {items.length}</button>}
      {open && items.length > 0 && (
        <ul id={listId} className="flex flex-col pl-4 text-sm">
          {(all ? items : items.slice(0, fold)).map((t, i) => <li key={i} className="min-h-11 flex items-center border-b border-(--separator)">{t}</li>)}
          {items.length > fold && <li><button type="button" className={TAP} aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${items.length}`}</button></li>}
        </ul>
      )}
      {sentences.map((s) => <p key={s} className="text-sm text-(--muted)">{s}</p>)}
    </div>
  );
}

export function BracketFacts({ data, source, fold = FOLD_ROWS }: { data: AnalyzeResponse; source: RecordSource | null; fold?: number }): React.JSX.Element {
  const [read, setRead] = useState<DeckRead | null>(null);
  const facts = bracketFactsOf(data.report);
  // The read share covers the cards this section names, and is worked out again for each analysis and source.
  useEffect(() => {
    setRead(null);
    const f = bracketFactsOf(data.report);
    // The companion is outside the 100 and `deckReadOf` skips it, but `report.combos` counts it; it is read here as an ordinary row so a combo naming it has its read state.
    if (f && source) setRead(deckReadOf({ ...data.report, cards: data.report.cards.map((c) => (c.isCompanion ? { ...c, isCompanion: false } : c)) }, source, namedCardsOf(f)));
  }, [data, source]);
  const done: Done | null = facts && read ? { facts, read } : null;

  const readShare = !source
    ? <p className="text-sm text-(--muted)">The records for this analysis are not available, so the read share is not shown.</p>
    : !facts
      ? null
      : done
        ? <>
          <p className="text-sm text-(--muted)">The read share covers the {done.read.counts["grammar-read"] + done.read.counts["model-read"] + done.read.counts.unread + done.read.missing.reduce((n, e) => n + e.copies, 0)} cards named below.</p>
          <ReadShare read={done.read} idPrefix="bracket-read-names" />
        </>
        : <p className="text-sm text-(--muted)">Counting the cards.</p>;

  return (
    <NextSection id="bracket-facts" title="Bracket facts" glossary={BRACKET_GLOSSARY} readShare={readShare}>
      {!facts
        ? <p className="text-sm text-(--muted)">This analysis carries no bracket facts.</p>
        : <>
          <Fact id="game-changers" label="Game Changers" items={facts.gameChangers} sentences={gameChangerSentences(facts.gameChangers.length)} fold={fold} />
          <Fact id="infinite" label="Infinite combos" items={facts.infinite.map(comboText)} sentences={[]} fold={fold} />
          <Fact id="two-card" label="Two-card infinite combos" items={facts.twoCard.map(comboText)} sentences={twoCardSentences(facts.twoCard.length)} fold={fold} />
          <Fact id="early" label={`Two-card infinite combos with a total mana value of ${CHEAP_COMBO_MV} or less`} items={facts.cheap.map(comboText)} sentences={[earlyGameSentence(facts.cheap.length)]} fold={fold} />
          <p className="text-sm text-(--muted)">{NOT_READ_LINE}</p>
        </>}
    </NextSection>
  );
}
