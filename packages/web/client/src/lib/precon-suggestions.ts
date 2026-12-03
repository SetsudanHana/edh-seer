import { slugOf } from "@edh-seer/matcher/slug";
import type { GroupId } from "@edh-seer/matcher/commander-roles";
import type { NamedGroup, NamedRow, NamedCandidate } from "@edh-seer/matcher/suggestions";
import { commanderEdges } from "./card-edges.js";
import { jobLabel } from "./commander-role-groups.js";

/** THE PRECON PAGE'S SUGGESTION BLOCK (#1921, owner ruling 2026-12-02): "cards with an edge to your commander", an EDGE LIST and nothing else. Per job the deck holds: the deck's own cards with
 *  their counts, beside up to five cards not in the deck that share the job, and how many more there are. No verdict word, and no mark, colour or icon on a deck row; the deck part is in the
 *  order `suggestAll` gave (never lowest-first); a job the deck holds no card for is not shown.
 *
 *  ONE VIEW-MODEL FOR BOTH READERS: `PreconPage.tsx` and the crawler HTML (`precon-html.ts`) are written from `suggestionViews`, so the rows cannot differ. Imports two leaves and
 *  `card-edges.ts`: a Function's tsconfig has no node types. */

export const SUGGEST_HEADING = "Cards with an edge to your commander";
export const SUGGEST_GLOSSARY = "Edges are rules-text links with your commander. They say nothing about how strong a card is.";
/** A second line UNDER the owner's verbatim glossary, never a rewrite of it (phone review, #1921): the reader could not find what "on plan" means, and read a zero-edge deck row under
 *  "Cards with an edge" as a contradiction. */
export const SUGGEST_NOTE = "\u201cOn plan\u201d counts the edges that serve this deck\u2019s plan. Every card in the deck that does a job is listed under it, with or without an edge.";
export const SUGGEST_OTHERS = "Not in this deck, with an edge";
/** A plain label beside a Game Changer candidate. */
export const GAME_CHANGER_LABEL = "Game Changer";

/** What the page record holds per job: the build's `NamedGroup` and the job's label. */
export interface PreconSuggestionGroup { job: GroupId; label: string; deck: NamedRow[]; candidates: NamedCandidate[]; total: number }

/** THE PAGE RECORD'S BLOCK from `StaticLookup.suggestionsFor`'s groups. `deck` and `commanders` are the page's own card names: a candidate that is one of them is dropped (the matcher never
 *  yields one; this keeps the record true if it ever did). */
export function suggestionBlock(groups: readonly NamedGroup[], page: { deck: readonly string[]; commanders: readonly string[] }): PreconSuggestionGroup[] {
  const out = new Set([...page.deck, ...page.commanders]);
  return groups.map((g) => ({ job: g.job, label: jobLabel(g.job), deck: g.deck, candidates: g.candidates.filter((c) => !out.has(c.name)), total: g.total }));
}

const num = (n: number): string => n.toLocaleString("en-US");
/** "3 edges, 2 on plan": a card's count and how many of those edges are on the deck's plan. Never the second without the first. */
export const rowText = (e: number, p: number): string => `${commanderEdges(e)}, ${num(p)} on plan`;

export interface SuggestRowView { name: string; slug: string; text: string; note: string | null; linked: boolean }
export interface SuggestGroupView {
  id: GroupId; anchor: string; label: string;
  deckHeading: string; deck: SuggestRowView[];
  /** `null` where the job has no candidate. */
  othersHeading: string | null; others: SuggestRowView[];
  /** "12 more with an edge": the candidates past the five shown; `null` when none. */
  more: string | null;
}

/** THE VIEW-MODEL. `unpaged` is the page's own list of names with no card page: such a name is text, never a link to a 404. */
export function suggestionViews(groups: readonly PreconSuggestionGroup[], unpaged: ReadonlySet<string>): SuggestGroupView[] {
  const row = (name: string, e: number, p: number, note: string | null): SuggestRowView => ({ name, slug: slugOf(name), text: rowText(e, p), note, linked: !unpaged.has(name) });
  return groups.map((g) => ({
    id: g.job, anchor: `suggest-${g.job}`, label: g.label,
    deckHeading: `In this deck · ${num(g.deck.length)} ${g.deck.length === 1 ? "card" : "cards"}`,
    deck: g.deck.map((r) => row(r.name, r.e, r.p, null)),
    othersHeading: g.candidates.length > 0 ? SUGGEST_OTHERS : null,
    others: g.candidates.map((c) => row(c.name, c.e, c.p, c.gameChanger ? GAME_CHANGER_LABEL : null)),
    more: g.total > g.candidates.length ? `${num(g.total - g.candidates.length)} more with an edge` : null,
  }));
}
