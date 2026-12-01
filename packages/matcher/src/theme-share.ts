/** HOW COMMON A THEME IS, IN WORDS (#1896). The share of the corpus's cards that carry a tag, or `null` for a tag the statistics do not
 *  hold. No imports, so the page, the prerendered block and the build all read the one rule.
 *
 *  A SHARE FROM 1% UP IS A PERCENT, ROUNDED. UNDER 1% IT IS "1 in N", N to two significant figures: "<1%" would hide the difference between
 *  a tag on 1 card in 100 and one on 1 card in 10,000, which is the whole point of listing rarest first. An absent tag says "unranked" and
 *  borrows no number: `globalIDF` scores it as the rarest tag observed, which ranks a deck right and would print a false figure here. */
export function themeShareLabel(share: number | null): string {
  if (share === null) return "unranked";
  if (share >= 0.01) return `on ${Math.round(share * 100)}% of cards`;
  const n = 1 / share;
  const digits = Math.floor(Math.log10(n)) - 1;
  const step = 10 ** Math.max(0, digits);
  return `on 1 in ${(Math.round(n / step) * step).toLocaleString("en-US")} cards`;
}
