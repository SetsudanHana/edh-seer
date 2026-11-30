/** WHICH SHARD A SLUG LIVES IN, AND NOTHING ELSE.
 *
 *  ITS OWN FILE BECAUSE OF WHO IMPORTS IT. The build and the browser take it from
 *  `partners-core.ts`, which also pulls in `directedReasons` and therefore `edges.ts` -- 126 KB of
 *  matcher. The Cloudflare Pages Function that pre-renders a card page needs the shard rule and
 *  nothing else, and a Function bundle has a 1 MB limit, so it imports this module directly. One
 *  definition either way: a second copy of the hash in the Function is a URL that works until the
 *  day the two disagree, and then works for exactly half the corpus. */

import { roleFactsSentence, type RoleFacts } from "./role-facts.js";
import { parentOfRole } from "./role-parents.js";

/** SMALLER THAN THE CARD SHARDS ON PURPOSE. The deploy is 18,457 files against a 20,000 cap, so the
 *  partner artifact has room for a few thousand; 2,048 leaves headroom at ~7 records per shard. */
export const PARTNER_SHARD_COUNT = 2_048;

/** HOW MANY PARTNERS A CARD PAGE NEEDS BEFORE IT IS PROMISED TO A SEARCH ENGINE.
 *
 *  Below this the page is still served and still reachable; it is withheld from the sitemap and
 *  carries `noindex`, because a page whose whole body is one or two sentences beside a type line
 *  is thin content, and 17,000 near-identical thin pages discount the ones that are not.
 *
 *  THREE, from the artifact's own shape (measured 2026-09-08, 16,715 records): 10.6% have no
 *  partners, 3.3% one, 1.1% two, 24.2% exactly three, 56.2% six or more. Three is where a staple
 *  like Skullclamp sits, so the floor is set just under that tier: it withholds the 736 cards and
 *  157 commanders on one or two partners and nothing above. HERE, not in `partners-core.ts`,
 *  because the edge (`render.ts`) makes the same decision per request and imports only this file. */
export const MIN_INDEXABLE_PARTNERS = 3;

/** Same FNV-1a as `shardOf`, different modulus -- one rule, imported by the build, the browser and
 *  the edge, so none of the three can drift about where a page lives. */
export function partnerShardOf(slug: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < slug.length; i++) {
    h ^= slug.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return ((h >>> 0) % PARTNER_SHARD_COUNT).toString(16).padStart(3, "0");
}

/** A JOB, IN THE REPORT'S OWN WORDS. Ramp, draw, removal and wipes help every deck, so the engine
 *  COUNTS them rather than pairing them with everything (how-it-works, "What it won't pretend to
 *  know"). A staple like Sol Ring therefore has no partners at all, and its page used to say only
 *  "No standout pairings" -- a dead end on the most searched cards in the format (review
 *  2026-09-25). The job is the honest answer to "what does this card do in my deck", so the page
 *  says it, and a page that can say it is no longer thin.
 *
 *  ORDERED: a card with several roles is named by the first one here. `tally` is the row the deck
 *  report counts it under, so the sentence points at a number the reader can go and find. `burn`
 *  and `stax` are build categories with no tally row, so they name no job. */
const JOB_SPECS: readonly { role: string; noun: string }[] = [
  { role: "ramp", noun: "ramp" },
  { role: "boardWipe", noun: "a board wipe" },
  { role: "targetedRemoval", noun: "removal" },
  { role: "stackInteraction", noun: "interaction" },
  { role: "protection", noun: "protection" },
  { role: "graveyardHate", noun: "graveyard hate" },
  { role: "tutor", noun: "a tutor" },
  { role: "draw", noun: "card draw" },
  { role: "cardSelection", noun: "card selection" },
  { role: "impulseDraw", noun: "card draw" },
  { role: "handFill", noun: "card advantage" },
];
/** `tally` is the NAME of the build parent whose leaves hold the role (#1168), never a typed string. */
const JOBS: readonly { role: string; noun: string; tally: string }[] = JOB_SPECS.map((j) => ({ ...j, tally: parentOfRole(j.role)!.name }));
// NOT `lands`: every land carries that role, and "X is a land" would promise a search engine
// thousands of pages that say nothing a type line does not.

export interface CardJob { role: string; noun: string; tally: string }

/** The job a card's build roles name, or null when none of them is one the report counts. */
export function jobOf(roles: readonly string[] | undefined): CardJob | null {
  if (!roles || roles.length === 0) return null;
  const j = JOBS.find((x) => roles.includes(x.role));
  return j ? { role: j.role, noun: j.noun, tally: j.tally } : null;
}

/** EVERY JOB a card's build roles name, in `JOBS` order, one per noun (`draw` and `impulseDraw` both read "card draw"). The card page says
 *  each (#1868: Mind Stone is ramp and draw); `jobOf` stays the first, for the snippet and the indexing rule. */
export function jobsOf(roles: readonly string[] | undefined): CardJob[] {
  if (!roles || roles.length === 0) return [];
  const out: CardJob[] = [];
  for (const j of JOBS) if (roles.includes(j.role) && !out.some((o) => o.noun === j.noun)) out.push({ role: j.role, noun: j.noun, tally: j.tally });
  return out;
}

/** The sentence a card page prints for a job, shared by the edge block and the React page (#1868): the role and its
 *  shown facts, count-only. `facts` is `factsOfJob`'s answer for the record. */
export function jobSentence(name: string, job: CardJob, facts: RoleFacts | null = null): string {
  return roleFactsSentence(name, job.noun, facts);
}

/** WHAT A ROLE'S CARDS ARE CALLED IN A LINK'S TEXT (#1873), plural, for "More ramp cards, cheapest first". */
const ROLE_MORE: Record<string, string> = {
  ramp: "ramp cards", boardWipe: "board wipes", targetedRemoval: "removal cards", stackInteraction: "interaction cards", protection: "protection cards",
  graveyardHate: "graveyard hate cards", tutor: "tutors", draw: "draw cards", cardSelection: "card selection cards", impulseDraw: "draw cards", handFill: "card advantage cards",
};

/** THE LINK FROM A CARD PAGE'S JOB TO SEARCH (#1873), shared by the served page and the React page so the two cannot differ: `/cards` filtered on the job's role
 *  (`f=r:<role>`, the search page's own spelling) and ordered by cost, cheapest first. The sort is written as the page itself writes it (`sort=cost`: the
 *  natural end is not spelled), so opening the link rewrites nothing. A plain statement of what the link opens: no verdict. */
export function roleSearchLink(job: CardJob): { href: string; text: string } {
  return { href: `/cards?f=r:${job.role}&sort=cost`, text: `More ${ROLE_MORE[job.role] ?? job.noun}, cheapest first` };
}

/** A CARD THAT CAN NEVER BE IN A COMMANDER DECK (#1870; owner 2026-09-27 "no one plays stickers", and no Attraction or token is ever in a decklist):
 *  by its front-face type line. Stickers are never stored (`isStickerCard`, ingest) and tokens live in their own collection, so today only
 *  Attractions reach the name index (21 cards, measured on a full build, Scryfall calls them commander-legal); the type words are named all the same,
 *  so a future ingest cannot put one in the sitemap or the browse letters. The three kinds are the owner's whole ruling, not a sample of it. */
export function isNeverInADeck(typeLine: string | undefined): boolean {
  return /\b(?:Attraction|Stickers?|Token)\b/.test((typeLine ?? "").split(" // ")[0]!);
}

/** WHAT THE ONE INDEXING RULE READS OFF A CARD'S PAGE RECORD, and nothing it would have to import to say it.
 *  `similar` is the number of rows the page's "Similar cards" block lists (`sim.length`: the build writes only rows it can decode). */
export interface IndexableInputs {
  /** The card's type line; a card that can never be in a Commander deck is not promised (`isNeverInADeck`). */
  typeLine?: string | undefined;
  partners: number;
  roles?: readonly string[] | undefined;
  read?: { state: string } | undefined;
  similar?: number | undefined;
}

/** THE ONE INDEXING RULE FOR A CARD PAGE (#1870), read by the build (`thin`, so the sitemap, IndexNow and the browse letters) and the edge
 *  (`noindex`), so the two cannot disagree. The card must be READ (an unread card has no content to promise), AND have something to say:
 *  enough partners, a job the page can explain, or at least one similar card. A banned card and a commander page are decided by their callers. */
export function isIndexableCard({ typeLine, partners, roles, read, similar }: IndexableInputs): boolean {
  if (read?.state === "unread" || isNeverInADeck(typeLine)) return false;
  return partners >= MIN_INDEXABLE_PARTNERS || jobOf(roles) !== null || (similar ?? 0) >= 1;
}

/** A COMMANDER PAGE keeps its own floor -- it is about its partners -- and, like a card page, is never promised unread. */
export function isIndexableCommanderPage(partners: number, read?: { state: string }, typeLine?: string): boolean {
  return read?.state !== "unread" && !isNeverInADeck(typeLine) && partners >= MIN_INDEXABLE_PARTNERS;
}
