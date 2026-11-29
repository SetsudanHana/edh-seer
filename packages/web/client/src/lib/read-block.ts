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

export const READ_LABEL: Record<PageRead["state"], string> = {
  "grammar-read": "Read from its printed text",
  "model-read": "Read with help from a model",
  "unread": "Not read yet",
};

/** THE ONE GLOSSARY LINE: the three labels, said once. */
export const READ_GLOSSARY =
  "Read from its printed text means our rules parsed the card's own wording. Read with help from a model means a model rewrote the text once, offline, and our rules read that. Not read yet means neither has happened.";

/** "N of M clauses read". A card with no rules text has no clauses to read, and says so rather than "0 of 0". */
export function clausesLine(r: Pick<PageRead, "clausesRead" | "clausesTotal">): string {
  if (r.clausesTotal === 0) return "No rules text to read";
  return `${r.clausesRead} of ${r.clausesTotal} ${r.clausesTotal === 1 ? "clause" : "clauses"} read`;
}

/** WHAT STOPPED THE REST: the kind of thing our rules do not read yet, and its shape when there is one. Absent when nothing blocked. The phrase is the grammar's own
 *  shape (lowercased, the card's name as `~`, numbers as `N`), printed as it is. */
export function blockerLine(r: Pick<PageRead, "blocker">): string | null {
  if (!r.blocker) return null;
  const what = r.blocker.kind === "trigger" ? "a trigger" : "an action";
  return r.blocker.phrase ? `${what}: “${r.blocker.phrase}”` : what;
}

export const BLOCKER_LABEL = "What blocked the rest";

/** THE BANNED NOTICE: a banned card's page is a page-only record (#1864) with no partner list. */
export const BANNED_LINE = "Banned in Commander. It cannot be in a Commander deck, so this page lists no partners: it shows how we read the card's text.";
