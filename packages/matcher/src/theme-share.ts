/** HOW MANY THEMES A PAGE SHOWS BEFORE THE DISCLOSURE. Measured over the commanders: a median of 3 themes, so 6 shows every theme of nearly all of
 *  them; the rarest six stay in view and the rest, commoner, open under "N more, commoner". */
export const THEMES_SHOWN = 6;

/** HOW COMMON A THEME IS, IN WORDS (#1896): "1 in N", ONE FORM FOR EVERY SHARE. `n` of the corpus's `N` cards carry the tag, or `null` for a tag
 *  the statistics do not hold. No imports, so the page, the prerendered block and the build all read the one rule.
 *
 *  N IS `corpus / n` FROM THE TWO EXACT INTEGERS, to two significant figures, with thousands separators. A percent beside "1 in N" made a phone
 *  reader do the arithmetic, and a rounded share rounded again put 1.4994% at "2%". An absent tag says "unranked" and borrows no number:
 *  `globalIDF` scores it as the rarest tag observed, which ranks a deck right and would print a false figure here. */
export function themeShareLabel(n: number | null, corpus: number): string {
  if (n === null || n <= 0) return "unranked";
  const ratio = corpus / n;
  const digits = Math.floor(Math.log10(ratio)) - 1;
  const step = 10 ** digits;
  // Below 10 the second figure is a decimal (1 in 2.5); `step` is then a power of ten below one, so scale to dodge 0.1 * 25 = 2.5000000000000004.
  const rounded = digits >= 0 ? Math.round(ratio / step) * step : Math.round(ratio * 10) / 10;
  return `1 in ${rounded.toLocaleString("en-US", { maximumFractionDigits: 1 })}`;
}
