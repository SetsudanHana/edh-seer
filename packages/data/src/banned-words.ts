/** THE VERDICT WORDS THE HOSTED PAGES DO NOT USE (issue #1858). Pages show distributions and facts;
 *  "dead", "starved" and "upgrades" are judgements the reader draws for themselves.
 *
 *  ONE LIST, ONE PLACE: later PRs extend it here. It lives in `@edh-seer/data` because that is the
 *  lowest package every consumer already depends on (client, Pages Functions, scripts, tests), and
 *  this file imports nothing, so a Worker build pulls no Node builtin in with it.
 *
 *  Inflections are written out, not derived: "upgrade(s)" and "swap(s)" are the list's own words, and
 *  the verdict nouns carry their -s forms ("orphans", "floods", "screws", "stalls", "strands").
 *  "upgraded" and "swapped" are NOT on it -- a whole-word match leaves them alone, and they are
 *  verbs in a sentence about a card's own text more often than a promise about a deck. */
export const BANNED_WORDS: readonly string[] = [
  // Verdicts.
  "dead", "starved", "overfed", "flood", "floods", "flooded", "screw", "screws", "screwed",
  "stall", "stalls", "stalled", "strand", "strands", "stranded",
  "missed answer", "short on", "short of", "weakest", "orphan", "orphans",
  // Promises.
  "upgrade", "upgrades", "swap", "swaps", "best cards", "synergy upgrades",
  // The suggestion block's edge list (#1921) makes no comparison between cards: nothing says a card should take another's place.
  "cut", "replace", "instead of", "weaker", "worse", "drop",
];

/** Inside a phrase, a space is any run of whitespace, hyphens and dashes (U+2010-U+2015, which
 *  holds the non-breaking hyphen): HTML text wraps, and "short-on" is the same verdict. */
const GAP = "[\\s\\u002D\\u2010-\\u2015]+";
const GAP_RE = /[\s\u002D\u2010-\u2015]+/g;

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** One regex over the whole list. Longest first, so "synergy upgrades" is one hit and not an
 *  "upgrades" hit under a phrase that is also banned. Case-insensitive; the word boundary is any
 *  non-letter and non-digit, so "deadline" and "upgraded" do not match and "dead-end" does.
 *  Spaces inside a phrase match any run of whitespace and hyphens, since HTML text wraps. */
const BANNED_RE = new RegExp(
  `(?<![\\p{L}\\p{N}])(${[...BANNED_WORDS].sort((a, b) => b.length - a.length)
    .map((w) => escapeRe(w).replace(/ /g, GAP)).join("|")})(?![\\p{L}\\p{N}])`,
  "giu",
);

/** How many times each banned word appears in `text`, keyed by the list's own spelling (lower
 *  case, single-spaced). A word that does not appear is absent from the result. */
export function countBannedWords(text: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const m of text.matchAll(BANNED_RE)) {
    const w = m[1].toLowerCase().replace(GAP_RE, " ");
    out[w] = (out[w] ?? 0) + 1;
  }
  return out;
}
