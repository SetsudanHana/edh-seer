import { afterEach, expect, test } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { BracketFacts, BRACKET_GLOSSARY, FOLD_ROWS } from "./BracketFacts.js";
import { BF_DECKS, BF_HIGH, BF_LOW, BF_SOURCE, BF_THREE, BF_ZERO } from "./bracket-facts-fixture.js";
import { bracketFactsOf, disagreementsOf, namedCardsOf } from "@edh-seer/matcher/bracket-facts";
import { COMBO_QUOTES, earlyGameSentence, GAME_CHANGER_QUOTES, gameChangerSentences, NOT_READ_LINE, twoCardSentences } from "./bracket-limits.js";
import { countBannedWords } from "@edh-seer/data/banned-words";
import type { AnalyzeResponse } from "../types.js";

afterEach(cleanup);
const region = () => screen.getByRole("region", { name: "Bracket facts" });
const fact = (id: string) => region().querySelector(`[data-fact='${id}']`) as HTMLElement;
const text = (id: string) => fact(id).textContent!;
const mount = (d: AnalyzeResponse) => render(<BracketFacts data={d} source={BF_SOURCE} />);

test("the facts of the high deck: counts and names come from report.bracket and report.combos", () => {
  const f = bracketFactsOf(BF_HIGH.report)!;
  expect(f.gameChangers).toEqual(BF_HIGH.report.bracket!.gameChangers);
  expect(f.gameChangers).toHaveLength(5);
  expect(f.infinite).toHaveLength(3);
  expect(f.infinite).toHaveLength(BF_HIGH.report.bracket!.infiniteCombos);
  expect(f.twoCard.map((c) => c.cards.join("+"))).toEqual(["Sol Ring+Arcane Signet", "Smothering Tithe+Big Thing"]);
  expect(f.cheap.map((c) => c.cards.join("+"))).toEqual(["Sol Ring+Arcane Signet"]);
  expect(disagreementsOf(f)).toEqual([]);
  expect([...namedCardsOf(f)].sort()).toEqual(["Arcane Signet", "Big Thing", "Cyclonic Rift", "Demonic Tutor", "Island", "Mana Crypt", "Rhystic Study", "Smothering Tithe", "Sol Ring"].sort());
});

test("a three-piece infinite combo is infinite but not two-card; a finite one is neither", () => {
  const f = bracketFactsOf(BF_THREE.report)!;
  expect([f.infinite.length, f.twoCard.length, f.cheap.length]).toEqual([1, 0, 0]);
  const low = bracketFactsOf(BF_LOW.report)!;
  expect([low.gameChangers.length, low.infinite.length, low.twoCard.length, low.cheap.length]).toEqual([0, 0, 0, 0]);
  expect(bracketFactsOf({ ...BF_LOW.report, bracket: undefined })).toBeNull();
});

test("limit sentences are the quotes with the deck's count", () => {
  expect(gameChangerSentences(5)).toEqual([
    `${GAME_CHANGER_QUOTES.low} This deck has 5 Game Changers.`, `${GAME_CHANGER_QUOTES.three} This deck has 5 Game Changers.`, `${GAME_CHANGER_QUOTES.high} This deck has 5 Game Changers.`,
  ]);
  expect(GAME_CHANGER_QUOTES.three).toBe("Bracket 3 allows for up to three Game Changers.");
  expect(twoCardSentences(2)).toEqual([`Bracket 1: "${COMBO_QUOTES.bracket1}" This deck has 2 two-card infinite combos.`, `Bracket 2: "${COMBO_QUOTES.bracket2}" This deck has 2 two-card infinite combos.`]);
  const early = earlyGameSentence(1);
  expect(early).toContain(COMBO_QUOTES.bracket3);
  expect(early).toMatch(/total mana value of 6 or less, which is this tool's reading and not the official definition; this deck has 1 two-card infinite combo at or under that\.$/);
});

test("the section renders each fact with its sentences and counts, the not-read line, the glossary and the read share", async () => {
  mount(BF_HIGH);
  expect(screen.getByText(BRACKET_GLOSSARY)).toBeTruthy();
  expect(text("game-changers")).toContain("Game Changers: 5");
  for (const s of gameChangerSentences(5)) expect(within(fact("game-changers")).getByText(s)).toBeTruthy();
  expect(text("infinite")).toContain("Infinite combos: 3");
  expect(text("two-card")).toContain("Two-card infinite combos: 2");
  for (const s of twoCardSentences(2)) expect(within(fact("two-card")).getByText(s)).toBeTruthy();
  expect(text("early")).toContain("Two-card infinite combos with a total mana value of 6 or less: 1");
  expect(within(fact("early")).getByText(earlyGameSentence(1))).toBeTruthy();
  expect(within(region()).getByText(NOT_READ_LINE)).toBeTruthy();
  await waitFor(() => expect(document.body.textContent).toMatch(/Read: \d+ grammar-read · \d+ model-read · \d+ unread/));
  expect(document.body.textContent).toMatch(/covers the 9 cards named below/);
});

test("a count opens its names; a combo shows its pieces and a cheap one its total mana value; targets are 44 px", () => {
  mount(BF_HIGH);
  const gc = within(fact("game-changers")).getByRole("button");
  expect(gc.className).toMatch(/min-h-11/);
  fireEvent.click(gc);
  expect(within(fact("game-changers")).getAllByRole("listitem").map((l) => l.textContent)).toEqual(BF_HIGH.report.bracket!.gameChangers);
  fireEvent.click(within(fact("early")).getByRole("button"));
  expect(within(fact("early")).getAllByRole("listitem").map((l) => l.textContent)).toEqual(["Sol Ring + Arcane Signet (total mana value 3)"]);
  fireEvent.click(within(fact("infinite")).getByRole("button"));
  expect(within(fact("infinite")).getAllByRole("listitem")).toHaveLength(3);
});

test("a long list folds after twelve and a button shows the rest", () => {
  expect(FOLD_ROWS).toBe(12);
  mount(BF_HIGH);
  render(<BracketFacts data={BF_HIGH} source={BF_SOURCE} fold={1} />);
  const regions = screen.getAllByRole("region", { name: "Bracket facts" });
  const folded = regions[1]!;
  fireEvent.click(within(folded.querySelector("[data-fact='game-changers']") as HTMLElement).getByRole("button", { name: /Game Changers/ }));
  const f = folded.querySelector("[data-fact='game-changers']") as HTMLElement;
  expect(within(f).getAllByRole("listitem").filter((l) => !l.querySelector("button"))).toHaveLength(1);
  fireEvent.click(within(f).getByRole("button", { name: "Show all 5" }));
  expect(within(f).getAllByRole("listitem").filter((l) => !l.querySelector("button"))).toHaveLength(5);
});

test("a deck with nothing says none for each fact, with every sentence at count zero", () => {
  mount(BF_ZERO);
  for (const id of ["game-changers", "infinite", "two-card", "early"]) expect(text(id)).toMatch(/: none\./);
  expect(within(fact("game-changers")).getByText(`${GAME_CHANGER_QUOTES.three} This deck has 0 Game Changers.`)).toBeTruthy();
  expect(within(fact("early")).getByText(earlyGameSentence(0))).toBeTruthy();
  expect(within(region()).getByText(NOT_READ_LINE)).toBeTruthy();
});

test("no band and no sentence that places the deck in a bracket, in any band, every list opened", () => {
  for (const [band, deck] of Object.entries(BF_DECKS)) {
    expect(deck.report.bracket!.band).toBe(band);
    const { unmount } = mount(deck);
    for (const b of region().querySelectorAll("button[aria-controls]")) fireEvent.click(b);
    for (const b of region().querySelectorAll("button")) if (/Show all/.test(b.textContent ?? "")) fireEvent.click(b);
    const shown = region().textContent!;
    for (const w of ["1-2", "1–2", "4-5", "4–5", "Upgraded", "reasons"]) expect(shown, `${band}: ${w}`).not.toContain(w);
    expect(shown, band).not.toMatch(/\b(this deck|your deck|the deck) (is|fits|belongs|sits|reads as|would be)\b/i);
    expect(shown, band).not.toMatch(/\bfits? (in )?bracket|\bis (a )?bracket|\bbracket \d (deck|level)\b(?! allows)/i);
    for (const reason of deck.report.bracket!.reasons) expect(shown).not.toContain(reason);
    expect(countBannedWords(shown), band).toEqual({});
    unmount();
  }
});

test("a source that is absent says the read share is not shown; an analysis with no bracket says so", () => {
  render(<BracketFacts data={BF_HIGH} source={null} />);
  expect(screen.getByText(/records for this analysis are not available/)).toBeTruthy();
  cleanup();
  mount({ ...BF_LOW, report: { ...BF_LOW.report, bracket: undefined } } as AnalyzeResponse);
  expect(screen.getByText("This analysis carries no bracket facts.")).toBeTruthy();
});

test("the section's files import nothing from the judging layer", () => {
  for (const f of ["BracketFacts.tsx", "bracket-limits.ts", "../../../../matcher/src/bracket-facts.ts"]) {
    const src = readFileSync(join(import.meta.dirname, f), "utf8");
    expect(src, f).not.toMatch(/bracket-why|lib\/findings|lib\/verdict|score-band/);
    expect(src, f).not.toMatch(/\.band\b|\.reasons\b/);
  }
});

test("a count sentence names what it counts, so a quote that also names mass land denial never reads as none of those at zero", () => {
  expect(twoCardSentences(0)).toEqual([`Bracket 1: "${COMBO_QUOTES.bracket1}" This deck has 0 two-card infinite combos.`, `Bracket 2: "${COMBO_QUOTES.bracket2}" This deck has 0 two-card infinite combos.`]);
  expect(twoCardSentences(1)[0]).toMatch(/This deck has 1 two-card infinite combo\.$/);
  expect(earlyGameSentence(0)).toMatch(/this deck has 0 two-card infinite combos at or under that\.$/);
  expect(gameChangerSentences(1)[1]).toMatch(/This deck has 1 Game Changer\.$/);
});

test("a companion named by a combo has its read state in the read share", async () => {
  const lutri = "Lutri, the Spellchaser";
  const data = {
    ...BF_ZERO,
    report: {
      ...BF_ZERO.report,
      cards: [...BF_ZERO.report.cards, { ...BF_ZERO.report.cards[0]!, name: lutri, isCompanion: true }],
      combos: [{ cards: [lutri, "Sol Ring"], result: "Infinite mana" }],
      bracket: { ...BF_ZERO.report.bracket!, infiniteCombos: 1 },
    },
  } as unknown as AnalyzeResponse;
  render(<BracketFacts data={data} source={{ readStateOf: (n) => (n.startsWith("lutri") ? "model-read" : "grammar-read") }} />);
  await waitFor(() => expect(document.body.textContent).toMatch(/covers the 2 cards named below/));
  expect(document.body.textContent).toMatch(/Read: 1 grammar-read · 1 model-read · 0 unread/);
  fireEvent.click(screen.getByRole("button", { name: "1 model-read" }));
  expect(screen.getByText(lutri, { selector: "li" })).toBeTruthy();
});
