/** THE MECHANISM GROUPS OF A DECK'S LINKS, the pure half: the palette, the caps, the helper-tag test, a group's name and the ranking rule. Moved out of the
 *  current report's `engine-model.ts` (which imports it back unchanged) so the new report's orbit data (`orbit-data.ts`) ranks groups by the same rule without
 *  reaching the current report's judging layer. Counts and names only: no card score and no pair strength enters here. */
import { tagName } from "@edh-seer/engine";

/** The categorical order the board already validated for colour-vision separation (the retired `ROLE_HUE` palette), six deck groups at most. Helpers are drawn neutral. */
// "#d9622b", NOT THE OCHRE IT REPLACED (persona round, 2026-09-27): an ochre theme read as the gold of a walked route.
export const GROUP_HUES = ["#1c8db7", "#d9622b", "#5b40f6", "#21a28f", "#277310", "#6b89f9"];
export const HELPER_HUE = "#6b5f7d";
export const MAX_DECK_GROUPS = 6;
export const MAX_HELPER_GROUPS = 4;
/** A mechanism smaller than this is a pair or two, not something the deck does. */
export const MIN_GROUP_LINKS = 6;

// `prowess`: a self-pump on every noncreature spell is background, not a reason the spell is in the
// deck (owner ruling 2026-09-27, #517).
const HELPER_TAG = /^(static:cost-reduction|static:type-grant|recursion-target|tutor|ramp-target|prowess)/;
export const isHelperTag = (tag: string): boolean => HELPER_TAG.test(tag);

/** A group's name in a player's words: the engine's `tagName`, the same function that names the deck's headline and the card chips' fallback (#1170, owner
 *  2026-11-24: one name per key everywhere). */
export const groupName = (tag: string): string => tagName(tag);

/** The tags that make groups, in rank order within each kind: a tag with at least `MIN_GROUP_LINKS` links, ranked by the links that repeat, then all its links,
 *  then the tag; at most `MAX_DECK_GROUPS` deck groups and `MAX_HELPER_GROUPS` helper groups. A deck group's hue is its place among the deck groups. */
export function selectGroups(links: readonly { tag: string; oneshot: boolean }[]): { tag: string; helper: boolean; hue: string; links: number; repeating: number }[] {
  const byTag = new Map<string, { n: number; rep: number }>();
  for (const l of links) {
    const t = byTag.get(l.tag) ?? byTag.set(l.tag, { n: 0, rep: 0 }).get(l.tag)!;
    t.n++;
    if (!l.oneshot) t.rep++;
  }
  const ranked = [...byTag.entries()].filter(([, t]) => t.n >= MIN_GROUP_LINKS)
    .sort(([xt, x], [yt, y]) => y.rep - x.rep || y.n - x.n || (xt < yt ? -1 : xt > yt ? 1 : 0));
  const out: { tag: string; helper: boolean; hue: string; links: number; repeating: number }[] = [];
  let deckN = 0, helperN = 0;
  for (const [tag, t] of ranked) {
    const helper = isHelperTag(tag);
    if (helper ? helperN >= MAX_HELPER_GROUPS : deckN >= MAX_DECK_GROUPS) continue;
    out.push({ tag, helper, hue: helper ? HELPER_HUE : GROUP_HUES[deckN] ?? HELPER_HUE, links: t.n, repeating: t.rep });
    if (helper) helperN++; else deckN++;
  }
  return out;
}
