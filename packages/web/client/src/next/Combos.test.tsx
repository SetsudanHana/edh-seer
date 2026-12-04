import { afterEach, expect, test } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { comboDeckNamesOf, comboLinesOf } from "@edh-seer/matcher/combos-one-short";
import { Combos, COMBOS_GLOSSARY, FOLD_LINES, canGiveCombos } from "./Combos.js";
import { CB_DECK as DECK, CB_SOURCE as SOURCE, fetched } from "./combos-fixture.js";

afterEach(cleanup);
const region = () => screen.getByRole("region", { name: "Combos" });
const mount = (props: Partial<Parameters<typeof Combos>[0]> = {}) => render(<MemoryRouter><Combos data={DECK} source={SOURCE as never} {...props} /></MemoryRouter>);

test("the complete list equals report.combos on the fixture, each line with its result quoted", async () => {
  expect(DECK.report.combos.length).toBeGreaterThan(0);
  const lines = await comboLinesOf(SOURCE, comboDeckNamesOf(DECK.report), ["R"]);
  expect(lines.complete.map((c) => [c.cards, c.result])).toEqual(DECK.report.combos.map((c) => [c.cards, c.result]));
  mount();
  await screen.findByText(/Complete in this deck: \d+/);
  expect(screen.getByText(`Complete in this deck: ${DECK.report.combos.length}`)).toBeTruthy();
  for (const c of DECK.report.combos) expect(region().textContent).toContain(`Result: “${c.result}”`);
  expect(region().textContent).toContain("Also needs: “Creature with undying”");
});

test("one-short lines: the glossary, the missing card linked when it has a page, how many lines it completes, and the held cards", async () => {
  mount();
  await screen.findByText(/One card short: \d+/);
  expect(screen.getByText(COMBOS_GLOSSARY)).toBeTruthy();
  const link = within(region()).getByRole("link", { name: "Sol Ring" });
  expect(link.getAttribute("href")).toBe("/cards/sol-ring");
  expect(link.className).toMatch(/min-h-11/);
  expect(region().textContent).toMatch(/Sol Ring is not in the deck; it completes 2 lines\./);
  expect(region().textContent).toMatch(/The deck holds 1 of these 2 cards: Pit Altar\./);
  expect(region().textContent).toMatch(/The deck holds 2 of these 3 cards: Bone Maker \+ Pit Altar\./);
});

test("the lines left out are counted per reason, and not listed", async () => {
  mount();
  await screen.findByText(/One card short/);
  const t = region().textContent!;
  expect(t).toContain("1 line needs a card outside the deck's colours.");
  expect(t).toContain("1 line needs a card banned in Commander.");
  expect(t).toContain("1 line needs a card whose record could not be read, so it was not checked.");
  expect(t).not.toMatch(/Green Guy|Cursed Guy|Ghost Guy/);
});

test("one batched read of the missing cards' normalized names", async () => {
  fetched.length = 0;
  mount();
  await screen.findByText(/One card short/);
  expect(fetched).toHaveLength(1);
  expect([...fetched[0]!].sort()).toEqual(["cursed guy", "ghost guy", "green guy", "playtest guy", "sol ring"]);
});

test("a long list folds after twelve lines, behind a 44 px button that says how many", async () => {
  expect(FOLD_LINES).toBe(12);
  mount({ fold: 2 });
  await screen.findByText(/One card short/);
  const btn = screen.getByRole("button", { name: /^Show all \d+ lines$/ });
  expect(btn.className).toMatch(/min-h-11/);
  expect(btn.getAttribute("aria-expanded")).toBe("false");
  const shown = () => region().querySelectorAll("li").length;
  const before = shown();
  fireEvent.click(btn);
  expect(btn.getAttribute("aria-expanded")).toBe("true");
  expect(shown()).toBeGreaterThan(before);
});

test("a source with no combos or record reads says so and shows no line", async () => {
  expect(canGiveCombos({ readStateOf: () => "grammar-read" })).toBe(false);
  render(<MemoryRouter><Combos data={DECK} source={{ readStateOf: () => "grammar-read" }} /></MemoryRouter>);
  expect(await screen.findByText(/records for this analysis are not available/)).toBeTruthy();
  expect(screen.queryByText(/Complete in this deck/)).toBeNull();
});

test("the section carries a read share naming the deck cards its lines name", async () => {
  mount();
  await waitFor(() => expect(region().textContent).toMatch(/Read: \d+ grammar-read/));
  expect(region().textContent).toMatch(/The read share covers the \d+ deck cards named below\./);
});
