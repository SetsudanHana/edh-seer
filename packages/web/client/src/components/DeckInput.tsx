import { useEffect, useRef, useState } from "react";
import { deckExportText } from "../lib/deck-export.js";
import { useIsNarrow } from "../lib/use-narrow.js";

export function DeckInput({
  commanders,
  onCommandersChange,
  value,
  onChange,
  onAnalyze,
  loading,
  collapsed,
  onEdit,
  onStartOver,
  onClear,
  onExample,
  shareLink,
}: {
  commanders: string;
  onCommandersChange: (v: string) => void;
  value: string;
  onChange: (v: string) => void;
  onAnalyze: () => void;
  loading: boolean;
  collapsed?: boolean;
  onEdit?: () => void;
  /** Clears the remembered deck and returns to the empty analyser. See the button below. */
  onStartOver?: () => void;
  /** Empties both fields in place, and forgets the remembered deck with them. Distinct from
   *  `onStartOver`, which NAVIGATES: this one is for a reader already looking at the form. */
  onClear?: () => void;
  /** Fills the form with the example deck. Present only on a first visit, like the pitch above it. */
  onExample?: () => void;
  /** The URL that reproduces the analysis on screen, or null when the deck is too long to encode.
   *  Absent rather than disabled in that case: a button that cannot do its job is worse than none. */
  shareLink?: string | null;
}) {
  // Label doubles as the confirmation. A clipboard write has no visible result of its own, and a
  // separate toast is a second surface for a fact that fits on the control that caused it.
  const [copied, setCopied] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);
  // THE PHONE TOOLBAR (look-and-feel review 2026-09-24): five buttons wrapped to two rows and, with
  // the header, put the first card row of the Cards view ~850px down. On a narrow screen the three
  // actions a reader takes once -- copy, copy, start over -- sit behind one disclosure.
  const narrow = useIsNarrow();
  const [moreOpen, setMoreOpen] = useState(false);

  async function onCopy() {
    await navigator.clipboard.writeText(deckExportText(commanders, value));
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  async function copyLink() {
    if (!shareLink) return;
    await navigator.clipboard.writeText(shareLink);
    setLinkCopied(true);
    setTimeout(() => setLinkCopied(false), 1500);
  }

  if (collapsed) {
    const count = cardCount(commanders, value);
    const cmdName = commanders.split("\n")[0]?.replace(/^\d+\s+/, "").trim();
    // IT WRAPS, AND AT 390px IT HAS TO. Four controls plus the summary ran 409px wide inside a
    // 390px viewport -- measured `document.body.scrollWidth` 466 against a 390 client width, so 76px
    // of the row sat off-screen and took the whole page's horizontal scroll with it. The cause was
    // `shrink-0` on the button group: correct on a desktop, where it stops the buttons squashing
    // before the summary truncates, and an instruction never to fit on a phone. Wrapping to a second
    // line is what a phone has room for; `justify-between` still puts the summary and the buttons on
    // opposite ends whenever one line is enough.
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 border border-(--separator) rounded-(--radius) p-3 bg-(--surface) text-sm">
        <span className="text-(--muted) truncate">
          {count === null ? "Deck link" : <><span className="stat-num text-(--foreground)">{count}</span> {count === 1 ? "card" : "cards"}</>}
          {cmdName ? <> · {cmdName}</> : null}
        </span>
        <div className="flex flex-wrap gap-2">
          {narrow ? (
            <>
              <button type="button" onClick={onEdit} className="btn-secondary">Edit</button>
              <button
                type="button"
                className="btn-secondary"
                aria-expanded={moreOpen}
                aria-controls="deck-bar-more"
                onClick={() => setMoreOpen((v) => !v)}
              >
                {moreOpen ? "Less" : "More"}
              </button>
            </>
          ) : (
            <>
              {/* THE LINK IS THE ANALYSIS, not the decklist: it reopens this exact report rather than
                *  handing someone a list to paste themselves. The address bar already carries it — this
                *  is for the reader who does not think to look there. */}
              {shareLink ? (
                <button
                  type="button"
                  onClick={() => void copyLink()}
                  className="btn-secondary"
                >
                  {linkCopied ? "Link copied" : "Copy link"}
                </button>
              ) : null}
              <button type="button" onClick={() => void onCopy()} className="btn-secondary">{copied ? "Copied" : "Copy decklist"}</button>
              <button type="button" onClick={onEdit} className="btn-secondary">Edit</button>
              {/* A WAY BACK TO AN EMPTY PAGE (owner, 2026-09-03: "we do not have way to clear and start
                *  from the beginning"). `Edit` reopens THIS deck; nothing offered a different one, and
                *  the report has no other exit -- the deck is in the hash, so even reloading brings it
                *  back.
                *  NO CONFIRMATION, BECAUSE IT IS NOT LOST: this navigates, so Back returns to the
                *  address the report was at and the hash rebuilds it. `Copy decklist` is also two
                *  buttons to the left. A modal on an action the browser already undoes is a modal that
                *  teaches readers to dismiss modals. */}
              <button type="button" onClick={onStartOver} className="btn-secondary">Start over</button>
            </>
          )}
          {/* IN-FLIGHT IS NOT DISABLED (components.md rule 8): a button waiting on the analysis
            *  keeps its full strength and says so, because dimming it reads as "you cannot do this"
            *  rather than "this is happening". It still refuses a second submit -- `aria-busy` is
            *  what tells the styling and a screen reader which of the two states this is. */}
          <button
            type="button"
            className="btn-primary"
            disabled={loading}
            aria-busy={loading}
            onClick={onAnalyze}
          >
            {loading ? "Analyzing…" : "Re-analyze"}
          </button>
        </div>
        {narrow && moreOpen ? (
          <div id="deck-bar-more" className="basis-full flex flex-wrap gap-2">
            {shareLink ? (
              <button type="button" onClick={() => void copyLink()} className="btn-secondary">
                {linkCopied ? "Link copied" : "Copy link"}
              </button>
            ) : null}
            <button type="button" onClick={() => void onCopy()} className="btn-secondary">{copied ? "Copied" : "Copy decklist"}</button>
            <button type="button" onClick={onStartOver} className="btn-secondary">Start over</button>
          </div>
        ) : null}
      </div>
    );
  }

  return (
    // `deck-form` / `deck-form-list`: on a wide home page the list box grows to fill the screen
    // (index.css, THE PASTE BOX TAKES THE SCREEN).
    <div className="deck-form flex flex-col gap-3 border border-(--separator) rounded-(--radius) p-4 bg-(--surface)">
      <div className="flex flex-col gap-1">
        <label className="eyebrow" htmlFor="commanders-input">
          Commander
        </label>
        {/* THE HINTS ARE TEXT, NOT PLACEHOLDER (review 2026-09-25). A placeholder is dim and gone on
          *  the first keystroke; "optional" and "a deck link works" are facts a reader needs while
          *  the box is full too. */}
        <p id="commanders-hint" className="text-xs text-(--muted)">Leave empty if your list has a Commander section.</p>
        <textarea
          id="commanders-input"
          className="field"
          aria-label="Commander(s)"
          aria-describedby="commanders-hint"
          placeholder={"1 Krenko, Mob Boss"}
          rows={2}
          value={commanders}
          onChange={(e) => onCommandersChange(e.target.value)}
        />
      </div>
      <div className="deck-form-list flex flex-col gap-1">
        <label className="eyebrow" htmlFor="decklist-input">
          Decklist
        </label>
        <p id="decklist-hint" className="text-xs text-(--muted)">Paste a list, or a Moxfield or Archidekt deck link.</p>
        <textarea
          id="decklist-input"
          className="field font-mono"
          aria-label="Decklist"
          aria-describedby="decklist-hint"
          // A LINK WORKS HERE TOO, and the placeholder is where that gets discovered: it is visible
          // exactly when the box is empty, which is the moment a reader has something on their
          // clipboard. A feature nobody knows about has not shipped.
          placeholder={"1 Impact Tremors\n1 Sol Ring\n...\n\nor paste a Moxfield / Archidekt deck link"}
          rows={10}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      </div>
      {/* A WAY TO EMPTY A FORM THAT CAME BACK FULL (owner, 2026-09-04). `Analyse a deck` in the
        *  header is a link to `/`, and `/` refills both fields from `sessionStorage` -- so a reader
        *  who has analysed one deck and wants to try another lands on the last one and has to select
        *  and delete two boxes by hand. `Start over` does this from the REPORT; nothing did it from
        *  the form.
        *  IT CLEARS THE STORE TOO, or it is a lie: emptying the boxes and leaving the remembered
        *  deck behind means a reload puts it straight back.
        *  SECONDARY, NOT DESTRUCTIVE. It is neutral by the token rule -- one affirmative action per
        *  screen wears the accent, and this is not it -- and red would put the loudest mark on the
        *  landing page on the action nobody arrived to take.
        *  NO CONFIRMATION, AND THIS ONE IS NOT RECOVERABLE the way `Start over` is: that navigates,
        *  so Back rebuilds the deck from the hash, and this does not. What stands in for it is the
        *  disabled state -- there is nothing to clear until there is -- and the quiet treatment
        *  beside a full-width primary, which is not a control a thumb finds by accident. */}
      {/* THE EXAMPLE SITS WITH THE FORM'S OTHER ACTIONS (review 2026-09-24). Alone below the panel it
        *  fell under the fold on a phone and read as unrelated to the form it fills. */}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className="btn-secondary shrink-0"
          disabled={loading || (value.trim() === "" && commanders.trim() === "")}
          onClick={onClear}
        >
          Clear
        </button>
        {onExample ? (
          <button type="button" className="btn-secondary shrink-0" disabled={loading} onClick={onExample}>
            Try an example
          </button>
        ) : null}
        {/* DISABLED HERE MEANS UNAVAILABLE -- there is no decklist to analyse -- and that is the one
          *  case that earns the dimming. Loading keeps full strength; see the collapsed bar above. */}
        {/* FULL WIDTH ON A PHONE, where it is the thumb's target; CONTENT WIDTH FROM `sm` UP, where a
          *  1,743px bar read as a banner rather than a button (review 2026-09-24). */}
        <button
          type="button"
          className="btn-primary grow sm:grow-0 sm:ml-auto sm:px-8"
          disabled={loading || value.trim() === ""}
          aria-busy={loading}
          onClick={onAnalyze}
        >
          {loading ? "Analyzing…" : "Analyze deck"}
        </button>
      </div>
    </div>
  );
}

/** CARDS, NOT LINES (review 2026-09-25). The summary read "90 lines · The Rani" beside a report
 *  that says 100 cards everywhere else: a player counts cards, and "4 Island" is four of them.
 *  A line with a leading quantity counts that many, a section header ("Commander", "Deck") counts
 *  none, any other line counts one, and the commander field counts too. A pasted deck link has no
 *  count to give, so it returns null and the summary says what it is instead. */
export function cardCount(commanders: string, decklist: string): number | null {
  if (/^\s*https?:\/\//i.test(decklist.trim())) return null;
  const HEADER = /^(commanders?|deck|main(board)?|sideboard|companion|maybeboard|considering)(?:\s*:\s*\(\d+\)|\s*:\s*|\s*\(\d+\)|\s*)$/i;
  const rows = (text: string) => text.split("\n").map((l) => l.trim())
    .filter((l) => l && !l.startsWith("//") && !l.startsWith("#") && !HEADER.test(l))
    .map((l) => {
      // `[x]`, not `x`: the mandatory letter keeps the two space runs apart, but the redos lint reads a bare word between them as touching (#1842).
      const m = /^(\d+)(?:\s*[x]\s+|\s+)(\S.*)$/i.exec(l);
      // The name without a set code or collector number, to spot a commander listed twice.
      const name = (m ? m[2]! : l).replace(/\(.*$/, "").trimEnd().toLowerCase();
      return { qty: m ? Number(m[1]) : 1, name };
    });
  const deck = rows(decklist);
  const listed = new Set(deck.map((r) => r.name));
  // A commander pasted in both boxes is one card, not two.
  const extra = rows(commanders).filter((r) => !listed.has(r.name));
  return [...deck, ...extra].reduce((n, r) => n + r.qty, 0);
}

/** THE DECK'S ACTIONS AS ONE COMPACT GROUP, for the report's summary row (UI review 2026-09-25).
 *  The same five actions as the collapsed bar above, and the same handlers, minus the box and the
 *  card count: Copy link, Edit and Re-analyse stay visible, and the two taken once -- Copy decklist
 *  and Start over -- sit in a More menu. 36px tall rather than the bar's 44: this row is sticky,
 *  and it is a toolbar beside the scores rather than the page's primary action. On a phone the
 *  link joins the menu too, so the group fits beside the scores or on one line of its own. */
export function DeckActions({
  commanders, value, onAnalyze, loading, onEdit, onStartOver, shareLink,
}: {
  commanders: string;
  value: string;
  onAnalyze: () => void;
  loading: boolean;
  onEdit?: () => void;
  onStartOver?: () => void;
  shareLink?: string | null;
}) {
  const [copied, setCopied] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);
  const [open, setOpen] = useState(false);
  const narrow = useIsNarrow();
  const box = useRef<HTMLDivElement>(null);
  // A MENU CLOSES THE WAYS A READER EXPECTS: Escape, and a press anywhere outside it.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    const onDown = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown);
    return () => { document.removeEventListener("keydown", onKey); document.removeEventListener("pointerdown", onDown); };
  }, [open]);

  async function onCopy() {
    await navigator.clipboard.writeText(deckExportText(commanders, value));
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }
  async function copyLink() {
    if (!shareLink) return;
    await navigator.clipboard.writeText(shareLink);
    setLinkCopied(true);
    setTimeout(() => setLinkCopied(false), 1500);
  }
  // THE FAMILY'S 44px (control families, 2026-09-08; designer crawl #994): this was `min-h-9`, so the
  // report bar's Re-analyse was the one 36px pill on the site, under the floor for a main action.
  const small = "";
  const item = "block w-full text-left px-3 py-2 text-sm rounded-(--radius) hover:bg-(--surface-secondary) min-h-9";
  const link = shareLink ? (linkCopied ? "Link copied" : "Copy link") : null;
  return (
    <div ref={box} role="group" aria-label="Deck" className="relative flex items-center gap-2">
      {link && !narrow ? (
        <button type="button" onClick={() => void copyLink()} className={`btn-secondary ${small}`}>{link}</button>
      ) : null}
      <button type="button" onClick={onEdit} className={`btn-secondary ${small}`}>Edit</button>
      <button
        type="button"
        className={`btn-secondary ${small}`}
        aria-expanded={open}
        aria-controls="deck-actions-more"
        onClick={() => setOpen((v) => !v)}
      >
        More
      </button>
      {/* In flight is not disabled, as on the bar: it keeps its strength and says so. */}
      <button type="button" className={`btn-primary ${small}`} disabled={loading} aria-busy={loading} onClick={onAnalyze}>
        {loading ? "Analyzing…" : "Re-analyze"}
      </button>
      {open ? (
        <div
          id="deck-actions-more"
          className="absolute right-0 top-full mt-1 z-30 min-w-48 flex flex-col gap-0.5 p-1 rounded-(--radius) border border-(--separator) bg-(--surface)"
        >
          {link && narrow ? (
            <button type="button" className={item} onClick={() => void copyLink()}>{link}</button>
          ) : null}
          <button type="button" className={item} onClick={() => void onCopy()}>{copied ? "Copied" : "Copy decklist"}</button>
          <button type="button" className={item} onClick={() => { setOpen(false); onStartOver?.(); }}>Start over</button>
        </div>
      ) : null}
    </div>
  );
}
