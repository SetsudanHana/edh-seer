import { expect, test } from "vitest";
import { countBannedWords } from "@edh-seer/data/banned-words";
import type { NamedGroup } from "@edh-seer/matcher/suggestions";
import { preconPageHtml } from "./precon-html.js";
import type { PreconPage } from "./precon-page.js";
import { GAME_CHANGER_LABEL, SUGGEST_GLOSSARY, SUGGEST_HEADING, SUGGEST_NOTE, suggestionBlock, suggestionViews } from "./precon-suggestions.js";

const named: NamedGroup[] = [
  { job: "ramp", deck: [{ name: "Sol Ring", e: 3, p: 2 }, { name: "Arcane Signet", e: 0, p: 0 }, { name: "Plains", e: 1, p: 0 }],
    total: 8, candidates: [{ name: "Mind Stone", e: 2, p: 2, sharesKey: true, gameChanger: false }, { name: "Mana Crypt", e: 2, p: 1, sharesKey: false, gameChanger: true }] },
  { job: "bounce", deck: [{ name: "Into the Roil", e: 1, p: 0 }], total: 0, candidates: [] },
];

test("the page record: a label per job, the groups' own order and rows, the uncapped total", () => {
  const block = suggestionBlock(named, { deck: ["Sol Ring", "Arcane Signet", "Plains", "Into the Roil"], commanders: ["Cmdr"] });
  expect(block.map((g) => [g.job, g.label, g.total])).toEqual([["ramp", "Ramp", 8], ["bounce", "Interaction: bounce", 0]]);
  expect(block[0]!.deck.map((r) => r.name)).toEqual(["Sol Ring", "Arcane Signet", "Plains"]);
  expect(block[0]!.candidates).toEqual([{ name: "Mind Stone", e: 2, p: 2, sharesKey: true, gameChanger: false }, { name: "Mana Crypt", e: 2, p: 1, sharesKey: false, gameChanger: true }]);
});

test("a candidate that is in the deck or is a commander never reaches the record", () => {
  const dirty: NamedGroup[] = [{ ...named[0]!, candidates: [...named[0]!.candidates, { name: "Sol Ring", e: 1, p: 1, sharesKey: false, gameChanger: false }, { name: "Cmdr", e: 1, p: 1, sharesKey: false, gameChanger: false }] }];
  const block = suggestionBlock(dirty, { deck: ["Sol Ring"], commanders: ["Cmdr"] });
  expect(block[0]!.candidates.map((c) => c.name)).toEqual(["Mind Stone", "Mana Crypt"]);
});

test("the view: counts beside each deck row and no mark, the rest as `N more`, a plain Game Changer label", () => {
  const v = suggestionViews(suggestionBlock(named, { deck: [], commanders: [] }), new Set(["Plains"]));
  expect(v[0]!.deckHeading).toBe("In this deck · 3 cards");
  expect(v[0]!.deck.map((r) => [r.name, r.text, r.linked])).toEqual([["Sol Ring", "3 edges, 2 on plan", true], ["Arcane Signet", "0 edges, 0 on plan", true], ["Plains", "1 edge, 0 on plan", false]]);
  expect(v[0]!.others.map((r) => [r.name, r.text, r.note])).toEqual([["Mind Stone", "2 edges, 2 on plan", null], ["Mana Crypt", "2 edges, 1 on plan", GAME_CHANGER_LABEL]]);
  expect(v[0]!.more).toBe("6 more with an edge");
  // A job with no candidate has no "Not in this deck" part and no "more".
  expect(v[1]!.others).toEqual([]);
  expect(v[1]!.more).toBeNull();
  expect(GAME_CHANGER_LABEL).toBe("Game Changer");
});

const page = (suggestions: PreconPage["suggestions"]): PreconPage => ({
  slug: "s", name: "Deck", setCode: "TST", setName: "Test", releaseDate: null, commanders: ["Cmdr"], identity: ["W"], theme: null, commanderLinks: 0,
  decklist: [{ group: "Artifacts and enchantments", cards: [{ name: "Sol Ring", count: 1 }] }], ...(suggestions ? { suggestions } : {}),
});

test("the crawler block prints the heading, the glossary, the deck rows and the others with links, and no verdict word", () => {
  const html = preconPageHtml({ ...page(suggestionBlock(named, { deck: [], commanders: [] })), unpaged: ["Plains"] }, []);
  expect(html).toContain(`<h2>${SUGGEST_HEADING}</h2>`);
  expect(html).toContain(`<p>${SUGGEST_GLOSSARY}</p>`);
  expect(html).toContain("counts the edges that serve this deck");
  expect(html).toContain('<h3 id="suggest-ramp">Ramp</h3>');
  expect(html).toContain("In this deck · 3 cards");
  expect(html).toContain('<a href="/cards/mind-stone">Mind Stone</a> — 2 edges, 2 on plan');
  expect(html).toContain("Mana Crypt</a> — 2 edges, 1 on plan · Game Changer");
  expect(html).toContain("Plains — 1 edge, 0 on plan");
  expect(html).not.toContain('href="/cards/plains"');
  expect(html).toContain("Not in this deck");
  expect(html).toContain("6 more");
  expect(html).not.toContain("<script");
  expect(countBannedWords(new DOMParser().parseFromString(html, "text/html").body.textContent ?? "")).toEqual({});
});

test("a page with no suggestions prints no block", () => {
  expect(preconPageHtml(page(undefined), [])).not.toContain(SUGGEST_HEADING);
  expect(preconPageHtml(page([]), [])).not.toContain(SUGGEST_HEADING);
});

test("the glossary line is the owner's, verbatim", () => {
  expect(SUGGEST_GLOSSARY).toBe("Edges are rules-text links with your commander. They say nothing about how strong a card is.");
  expect(SUGGEST_HEADING).toBe("Cards with an edge to your commander");
});
test("the copy explains its own numbers (phone review): `on plan` is defined and a zero-edge deck row is accounted for, in a line under the owner's glossary", () => {
  expect(SUGGEST_NOTE).toMatch(/“On plan” counts/);
  expect(SUGGEST_NOTE).toMatch(/with or without an edge/);
});
