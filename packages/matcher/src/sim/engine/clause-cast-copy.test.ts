/** A SPELL THAT COPIES ITSELF WHEN CAST IS NOT RUN ONCE (E5b-F6 fix, #1993). Real rows from Mongo at DERIVE 634 (`__fixtures__/clause-cast-copy-cards.json`):
 *    Radstorm "Storm (...)\nProliferate."   Sprouting Vines "Search ... \nStorm (...)"   Weather the Storm "You gain 3 life.\nStorm (...)"
 *  CR 702.40a: storm is a triggered ability that copies the spell for each other spell cast before it this turn (conspire, CR 702.78a, and gravestorm, CR 702.69a, copy it too). The keyword segment has no unit, so nothing refused these cards and the body ran once. The copies are not modelled: the card is refused. */
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import type { DeckCard } from "../../types.js";
import { planCard } from "./clause-plan.js";
import { NOTHING_DIES } from "./half-card.js";

const fx = JSON.parse(readFileSync(new URL("./__fixtures__/clause-cast-copy-cards.json", import.meta.url), "utf8")) as Record<string, { card: Record<string, unknown>; tags: Record<string, any> }>;
const real = (n: string): DeckCard => structuredClone({ card: fx[n]!.card, tags: fx[n]!.tags }) as unknown as DeckCard;

describe("a card that copies itself when cast", () => {
  test.each([["Radstorm", "storm"], ["Sprouting Vines", "storm"], ["Weather the Storm", "storm"], ["Ghastly Discovery", "conspire"]])("%s (%s) is refused whole and nothing of it runs", (n, kw) => {
    expect(real(n).card.keywords, n).toContain(kw[0]!.toUpperCase() + kw.slice(1));
    const p = planCard(real(n), false, undefined, NOTHING_DIES);
    expect(p.refusal, n).toBe(`keyword: ${kw}`);
    expect(p.run, n).toEqual([]);
  });
  test("Gravestorm (Follow the Bodies) has no clause the engine runs today, so nothing of it runs either way; the keyword is refused with the others for when it has", () => {
    expect(planCard(real("Follow the Bodies"), false, undefined, NOTHING_DIES).run).toEqual([]);
  });
  test("a spell without such a keyword still runs (Contentious Plan)", () => {
    expect(planCard(real("Contentious Plan"), false, undefined, NOTHING_DIES).refusal).toBeUndefined();
  });
});
