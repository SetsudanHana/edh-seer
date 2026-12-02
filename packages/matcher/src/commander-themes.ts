import { tagName, type TagStats } from "@edh-seer/engine";
import type { CardTags } from "@edh-seer/tagger";
import { authoredThemeTags, axisThemeTags, isFactStaticTag } from "./edges.js";
import { themeCandidates } from "./themes.js";

/** ONE OF A COMMANDER'S OWN THEMES, as its page record carries it: the words, and HOW MANY of the corpus's cards carry the tag (out of the
 *  record's `themeCards`), or `null` for a tag `theme-stats.json` does not hold. A COUNT, NOT A SHARE: a share stored at three figures and rounded
 *  again by the label put 496 of 33,079 (1.4994%) at "2%". The label divides the two exact integers. */
export interface CommanderThemeWire {
  name: string;
  n: number | null;
}

/** `tagName` names `land-play:land` "Land land drops" (the verb row's `{S} land drops` fills `{S}` with "Land"). The deck report prints that
 *  name too and is frozen, so the one-card page renames it here. */
const PAGE_NAMES: Readonly<Record<string, string>> = { "land-play:land": "Lands played" };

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
    return { tag, name: PAGE_NAMES[tag] ?? tagName(tag), n };
  });
  rows.sort((a, b) => {
    if ((a.n === undefined) !== (b.n === undefined)) return a.n === undefined ? 1 : -1;
    return (a.n ?? 0) - (b.n ?? 0) || a.tag.localeCompare(b.tag, "en");
  });
  return rows.map((r) => ({ name: r.name, n: r.n ?? null }));
}

/** The record fields: every theme, rarest first, and the corpus size the counts are out of. The page shows the rarest `THEMES_SHOWN` and
 *  folds the rest under a disclosure. */
export function commanderThemeFields(tags: CardTags, stats: TagStats): { themes: CommanderThemeWire[]; themeCards: number } {
  return { themes: commanderThemes(tags, stats), themeCards: stats.N };
}

/** A COMMANDER'S PLAN FOR THE ON-PLAN ATTRIBUTE (#1908): its theme tags as the deck report anchors its axis with them (`axisThemeTags`), sorted by UTF-16 code unit.
 *  Not `commanderThemes`' list: that one is the page's words, authored tags only. `[]` for a card with no derived tags. */
export function commanderPlanTags(tags: CardTags | null | undefined): string[] {
  return tags ? [...axisThemeTags(tags)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)) : [];
}
