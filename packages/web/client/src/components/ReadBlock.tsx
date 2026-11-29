import { BANNED_LINE, BLOCKER_LABEL, READ_GLOSSARY, READ_HEADING, READ_LABEL, blockerLine, clausesLine, type PageRead } from "../lib/read-block.js";

/** BLOCK 1 OF A CARD PAGE, "OUR READ OF THE CARD" (#1864): who read the printed text, how many clauses, and what stopped the rest.
 *
 *  THE SAME WORDS THE SERVED HTML PRINTS (`lib/read-block.ts`; `cardPageHtml` writes the twin block, which `.prerendered` hides once React boots). The state leads
 *  and is a label, not a grade; the count and the blocker are facts under it; the glossary is one muted line. Absent `read` (an old artifact) renders nothing, and
 *  `banned` adds the one line that says why this page has no partner list. */
export function ReadBlock({ read, banned }: { read?: PageRead; banned?: boolean }): React.JSX.Element | null {
  if (!read && !banned) return null;
  const blocker = read ? blockerLine(read) : null;
  return (
    <section aria-labelledby="read-block-heading" className="flex flex-col gap-3 max-w-[68ch]">
      <h2 id="read-block-heading" className="t-section">{READ_HEADING}</h2>
      {banned && <p className="text-(--foreground)">{BANNED_LINE}</p>}
      {read && (
        <div className="flex flex-col gap-2 rounded-(--field-radius) border border-(--separator) bg-(--surface-secondary) p-4">
          <p className="text-lg font-semibold">{READ_LABEL[read.state]}</p>
          <p>{clausesLine(read)}</p>
          {blocker && <p><span className="text-(--muted)">{BLOCKER_LABEL}: </span>{blocker}</p>}
        </div>
      )}
      {read && <p className="text-sm text-(--muted)">{READ_GLOSSARY}</p>}
    </section>
  );
}
