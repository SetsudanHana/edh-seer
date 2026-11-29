/** THE VERDICT WORDS THE HOSTED PAGES DO NOT USE (issue #1858). Pages show distributions and facts;
 *  "dead", "starved" and "upgrades" are judgements the reader draws for themselves.
 *
 *  ONE LIST, ONE PLACE: later PRs extend it here. It lives in `@edh-seer/data` because that is the
 *  lowest package every consumer already depends on (client, Pages Functions, scripts, tests), and
 *  this file imports nothing, so a Worker build pulls no Node builtin in with it.
 *
 *  Plural forms are written out, not derived: "upgrade(s)" and "swap(s)" are the list's own words.
 *  "upgraded" and "swapped" are NOT on it -- a whole-word match leaves them alone, and they are
 *  verbs in a sentence about a card's own text more often than a promise about a deck. */
export const BANNED_WORDS: readonly string[] = [
  // Verdicts.
  "dead", "starved", "overfed", "flood", "flooded", "screw", "screwed", "stalled", "stranded",
  "missed answer", "short on", "short of", "weakest", "orphan",
  // Promises.
  "upgrade", "upgrades", "swap", "swaps", "best cards", "synergy upgrades",
];

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** One regex over the whole list. Longest first, so "synergy upgrades" is one hit and not an
 *  "upgrades" hit under a phrase that is also banned. Case-insensitive; the word boundary is any
 *  non-letter and non-digit, so "deadline" and "upgraded" do not match and "dead-end" does.
 *  Spaces inside a phrase match any run of whitespace, since HTML text wraps. */
const BANNED_RE = new RegExp(
  `(?<![\\p{L}\\p{N}])(${[...BANNED_WORDS].sort((a, b) => b.length - a.length)
    .map((w) => escapeRe(w).replace(/ /g, "\\s+")).join("|")})(?![\\p{L}\\p{N}])`,
  "giu",
);

/** How many times each banned word appears in `text`, keyed by the list's own spelling (lower
 *  case, single-spaced). A word that does not appear is absent from the result. */
export function countBannedWords(text: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const m of text.matchAll(BANNED_RE)) {
    const w = m[1].toLowerCase().replace(/\s+/g, " ");
    out[w] = (out[w] ?? 0) + 1;
  }
  return out;
}
