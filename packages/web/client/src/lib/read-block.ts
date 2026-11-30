/** BLOCK 1 OF A CARD PAGE, "OUR READ OF THE CARD" (#1864): how the printed text was read, how many clauses, and what stopped the rest.
 *
 *  ONE WORDING FOR BOTH READERS. The served HTML (`inject.ts`, inside a Cloudflare Function) and the React page (`ReadBlock.tsx`) print these strings and no others, so a
 *  crawler and a reader cannot be told two things. Imports nothing: a Function's tsconfig has no node types, and this is a leaf.
 *
 *  PLAIN LABELS, NO VERDICT WORDS (the ban test counts every one of them). A state is a fact about the engine's reading -- who read it -- never a grade of the card. */
export interface PageRead {
  state: "grammar-read" | "model-read" | "unread";
  clausesRead: number;
  clausesTotal: number;
  blocker?: { kind: "trigger" | "action"; phrase?: string };
}

export const READ_HEADING = "Our read of the card";

/** THE STATE IS WHO READ THE CARD; the count and the blocker below it are what OUR RULES (the grammar) read of it, which is a different measure (owner 2026-11-29: "plain and attributed").
 *  A card read with an AI summary can still show "4 of 5" and a blocker: our rules did not read every line, the summary covers the card. */
export const READ_LABEL: Record<PageRead["state"], string> = {
  "grammar-read": "Read from the card's text",
  "model-read": "Read with help from an AI summary (done once, offline)",
  "unread": "Not fully read yet",
};

/** THE GLOSSARY: one plain sentence per state, agreeing with the labels. */
export const READ_GLOSSARY =
  "Read from the card's text: our rules read every line of its rules text. "
  + "Read with help from an AI summary: what this page says comes from a summary an AI wrote once, offline, which our rules then read. "
  + "Not fully read yet: our rules could not read every line, and no summary has been written for it.";

/** "Our rules read N of its M lines of rules text". A card with no rules text has no lines to read, and says so rather than "0 of 0". */
export function clausesLine(r: Pick<PageRead, "clausesRead" | "clausesTotal">): string {
  if (r.clausesTotal === 0) return "No rules text to read";
  return `Our rules read ${r.clausesRead} of its ${r.clausesTotal} ${r.clausesTotal === 1 ? "line" : "lines"} of rules text`;
}

/** THE KIND, IN PLAIN WORDS, for a blocker with no phrase: an action is "an effect", a trigger is "a trigger condition". */
export const BLOCKER_KIND: Record<NonNullable<PageRead["blocker"]>["kind"], string> = {
  action: "an effect",
  trigger: "a trigger condition",
};

/** WHAT OUR RULES COULD NOT READ YET: the first such line's shape (lowercased, the card's name as `~`, numbers as `N`), printed as it is; with no phrase, the kind alone. Null when nothing blocked. */
export function blockerLine(r: Pick<PageRead, "blocker">): string | null {
  if (!r.blocker) return null;
  return r.blocker.phrase
    ? `The line our rules could not read yet: “${r.blocker.phrase}”`
    : `What our rules could not read yet: ${BLOCKER_KIND[r.blocker.kind]}`;
}

/** THE BANNED NOTICE: a banned card's page is a page-only record (#1864) with no partner list. */
export const BANNED_LINE = "Banned in Commander. It cannot be in a Commander deck, so this page lists no cards that work with it \u2014 only how we read its text.";
