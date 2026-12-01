import { tagName, type TagStats } from "@edh-seer/engine";
import type { CardTags } from "@edh-seer/tagger";
import { authoredThemeTags, isFactStaticTag } from "./edges.js";
import { themeCandidates } from "./themes.js";

/** ONE OF A COMMANDER'S OWN THEMES, as its page record carries it: the words, and the share of the corpus's cards that
 *  carry the tag (a fraction of `N`), or `null` for a tag `theme-stats.json` does not hold. */
export interface CommanderThemeWire {
  name: string;
  share: number | null;
}

/** THE COMMANDER'S OWN THEME TAGS, RAREST FIRST (#1896), by the statistic the deck report ranks themes with.
 *
 *  THE SAME TAG IDENTITY THE REPORT USES: the strings `cardThemeTags` writes and `theme-stats.json` counts, read through `themeCandidates`
 *  as the theme census does, so a tag here is a tag a deck report could headline. Only what the card's own text says (`authoredThemeTags`):
 *  the deck count also gives every legendary "Legends matter" and every Angel "Angel ETBs", which is false of one card. A static effect is a payoff, never a theme of its own, and drops out.
 *
 *  A TAG ABSENT FROM THE STATS HAS NO SHARE (`null`) AND SORTS LAST. `globalIDF` scores an absent tag as the rarest observed one, which
 *  ranks a deck right and would print a false number on a page, so this reads `counts` directly and never borrows a score.
 *
 *  Ties by tag. Two tags never share a name (`tagName`'s own test), so name order and tag order agree on the tie that matters. */
export function commanderThemes(tags: CardTags, stats: TagStats): CommanderThemeWire[] {
  const rows = themeCandidates([...authoredThemeTags(tags)].filter((t) => !isFactStaticTag(t))).map((tag) => {
    const n = stats.counts[tag];
    return { tag, name: tagName(tag), n };
  });
  rows.sort((a, b) => {
    if ((a.n === undefined) !== (b.n === undefined)) return a.n === undefined ? 1 : -1;
    return (a.n ?? 0) - (b.n ?? 0) || a.tag.localeCompare(b.tag, "en");
  });
  // Three significant figures: the page prints two at most, and a share of 3 in 33,079 must not round to 1 in 10,000.
  return rows.map((r) => ({ name: r.name, share: r.n === undefined ? null : Number((r.n / stats.N).toPrecision(3)) }));
}

/** HOW MANY THEMES A PAGE LISTS. Measured over the 3,791 commanders: a commander has 0 to 16 (a median of 3), so 6 shows every theme of 95.3% of
 *  them; the rest keep their rarest six and say how many more. The record carries only these, not the whole list. */
export const THEMES_SHOWN = 6;

/** The two record fields: the rarest `THEMES_SHOWN` themes and the count left out. */
export function commanderThemeFields(tags: CardTags, stats: TagStats): { themes: CommanderThemeWire[]; moreThemes?: number } {
  const all = commanderThemes(tags, stats);
  return { themes: all.slice(0, THEMES_SHOWN), ...(all.length > THEMES_SHOWN ? { moreThemes: all.length - THEMES_SHOWN } : {}) };
}
