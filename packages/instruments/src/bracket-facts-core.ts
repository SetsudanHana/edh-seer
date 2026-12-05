/** The pure part of `bracket-facts-check.ts` (#1946): whether the new report's bracket facts agree with `report.bracket` for one deck, and the distribution over decks. */
import { bracketFactsOf, disagreementsOf } from "@edh-seer/matcher/bracket-facts";

export type ReportFor = Parameters<typeof bracketFactsOf>[0];
export interface DeckFacts { id: string; gameChangers: number; infinite: number; twoCard: number; cheap: number }

/** Where one deck's section counts differ from `report.bracket`; the second element is the deck's counts (null when the report holds no bracket). */
export function checkDeck(id: string, report: ReportFor): { problems: string[]; counts: DeckFacts | null } {
  const f = bracketFactsOf(report);
  if (!f) return { problems: [`${id}: report.bracket is absent`], counts: null };
  const b = report.bracket!;
  const problems = disagreementsOf(f).map((p) => `${id}: ${p}`);
  if (f.gameChangers.length !== b.gameChangers.length || f.gameChangers.some((n, i) => n !== b.gameChangers[i])) problems.push(`${id}: Game Changers: section ${f.gameChangers.length}, report.bracket ${b.gameChangers.length}`);
  if (f.cheap.length !== b.cheapCombos.length) problems.push(`${id}: cheap two-card combos: section ${f.cheap.length}, report.bracket ${b.cheapCombos.length}`);
  return { problems, counts: { id, gameChangers: f.gameChangers.length, infinite: f.infinite.length, twoCard: f.twoCard.length, cheap: f.cheap.length } };
}

/** Decks holding at least one, and the median and the largest count, for one count of the section. */
export function distributionOf(counts: readonly number[]): { decks: number; median: number; max: number } {
  const s = [...counts].sort((a, b) => a - b);
  return { decks: s.filter((n) => n > 0).length, median: s[Math.floor(s.length / 2)] ?? 0, max: s[s.length - 1] ?? 0 };
}

export function summaryLine(decks: number, problems: readonly string[], all: readonly DeckFacts[]): string {
  const d = (pick: (x: DeckFacts) => number, label: string): string => { const x = distributionOf(all.map(pick)); return `${label} ${x.decks} decks hold some (median ${x.median}, max ${x.max})`; };
  return `bracket-facts-check: ${decks} decks, ${problems.length} disagreements with report.bracket; ${d((x) => x.gameChangers, "Game Changers")}; ${d((x) => x.infinite, "infinite combos")}; ${d((x) => x.twoCard, "two-card")}; ${d((x) => x.cheap, "cheap two-card")}`;
}
