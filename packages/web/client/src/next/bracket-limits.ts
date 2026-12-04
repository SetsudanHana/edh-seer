/** THE OFFICIAL COMMANDER BRACKET LIMITS THE NEW REPORT'S BRACKET FACTS SECTION QUOTES (#1946), in one place. Every user-facing limit sentence is built here from these
 *  quotes and a count from the deck; no band, and no sentence that places the deck in a bracket, is built from them.
 *
 *  SOURCES, quoted as published, checked 2026-12-04:
 *  - GAME_CHANGER_QUOTES: Wizards of the Coast, the Commander format page, https://magic.wizards.com/en/formats/commander (retrieved 2026-12-04).
 *  - COMBO_QUOTES: Wizards of the Coast, "Introducing Commander Brackets Beta", https://magic.wizards.com/en/news/announcements/introducing-commander-brackets-beta (2025-02-11).
 *  - NO LATER CHANGE to these limits: the 2025-04-22, 2025-10-21 and 2026-02-09 updates leave them as they are. The 2025-10-21 update removed the tutor limits; the
 *    2026-02-09 update changed only the Game Changers list. The corpus's Game Changer flag matches the 2026-02-09 list (53 cards, Farewell and Biorhythm on it, Lutri off it, checked 2026-12-04). */
import { CHEAP_COMBO_MV } from "@edh-seer/matcher/brackets";

export const GAME_CHANGER_QUOTES = {
  low: "Bracket 1 and 2 decks exclude Game Changers.",
  three: "Bracket 3 allows for up to three Game Changers.",
  high: "Brackets 4 and 5 allow for unlimited Game Changers.",
} as const;

export const COMBO_QUOTES = {
  bracket1: "No intentional two-card infinite combos, mass land denial, or extra-turn cards.",
  bracket2: "No intentional two-card infinite combos or mass land denial.",
  bracket3: "No intentional early-game two-card infinite combos.",
} as const;

/** The official limits this section does not check, named so that silence is not read as "none". */
export const NOT_READ_LINE = "Not checked here: mass land denial, extra-turn cards, the turn expectations of each bracket, and whether a combo is intentional.";

const plural = (n: number, one: string, many: string): string => (n === 1 ? one : many);
/** What is counted is always named: a quote that also names mass land denial or extra-turn cards must not read as "none of those" at 0. */
const hasGc = (n: number): string => `This deck has ${n} ${plural(n, "Game Changer", "Game Changers")}.`;
const hasTwoCard = (n: number): string => `This deck has ${n} ${plural(n, "two-card infinite combo", "two-card infinite combos")}.`;

/** The Game Changer sentences, each with the deck's count. */
export function gameChangerSentences(count: number): string[] {
  return [GAME_CHANGER_QUOTES.low, GAME_CHANGER_QUOTES.three, GAME_CHANGER_QUOTES.high].map((q) => `${q} ${hasGc(count)}`);
}

/** The bracket 1 and 2 two-card sentences, with the count of two-card infinite combos. */
export function twoCardSentences(count: number): string[] {
  return [`Bracket 1: "${COMBO_QUOTES.bracket1}"`, `Bracket 2: "${COMBO_QUOTES.bracket2}"`].map((q) => `${q} ${hasTwoCard(count)}`);
}

/** The bracket 3 sentence: the quote, the engine's reading of "early game" said in the same sentence, and the count of two-card infinite combos at or under that mana value. */
export function earlyGameSentence(count: number): string {
  return `Bracket 3: "${COMBO_QUOTES.bracket3}" Here early game is read as a total mana value of ${CHEAP_COMBO_MV} or less, which is this tool's reading and not the official definition; this deck has ${count} ${plural(count, "two-card infinite combo", "two-card infinite combos")} at or under that.`;
}
