import { afterEach, expect, test } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { comboDeckNamesOf, comboLinesOf } from "@edh-seer/matcher/combos-one-short";
import { Combos, COMBOS_GLOSSARY, FOLD_LINES, canGiveCombos } from "./Combos.js";
import { CB_DECK as DECK, CB_SOURCE as SOURCE, fetched } from "./combos-fixture.js";

afterEach(cleanup);
const region = () => screen.getByRole("region", { name: "Combos" });
const OPEN = "Show lines one card away";
/** Mount, wait for the complete list, then press the one-away button and wait for its list. */
async function mountOpen(props: Partial<Parameters<typeof Combos>[0]> = {}) {
  mount(props);
  await screen.findByText(/Complete in this deck: \d+/);
  fireEvent.click(screen.getByRole("button", { name: OPEN }));
  await screen.findByText(/One card away: \d+/);
}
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
  await mountOpen();
  expect(screen.getByText(COMBOS_GLOSSARY)).toBeTruthy();
  const link = within(region()).getByRole("link", { name: "Sol Ring" });
  expect(link.getAttribute("href")).toBe("/cards/sol-ring");
  expect(link.className).toMatch(/min-h-11/);
  expect(region().textContent).toMatch(/Sol Ring is not in the deck; it completes 2 lines\./);
  expect(region().textContent).toMatch(/The deck holds 1 of these 2 cards: Pit Altar\./);
  expect(region().textContent).toMatch(/The deck holds 2 of these 3 cards: Bone Maker \+ Pit Altar\./);
});

test("the lines left out are counted per reason, and not listed", async () => {
  await mountOpen();
  const t = region().textContent!;
  expect(t).toContain("1 line needs a card outside the deck's colours.");
  expect(t).toContain("1 line needs a card banned in Commander.");
  expect(t).toContain("1 line needs a card whose record could not be read, so it was not checked.");
  expect(t).not.toMatch(/Green Guy|Cursed Guy|Ghost Guy/);
});

test("no read of the missing cards before the button is pressed; one batched read of their normalized names after it", async () => {
  fetched.length = 0;
  mount();
  await screen.findByText(/Complete in this deck: \d+/);
  expect(fetched).toHaveLength(0);
  const btn = screen.getByRole("button", { name: OPEN });
  expect(btn.className).toMatch(/min-h-11/);
  expect(btn.getAttribute("aria-expanded")).toBe("false");
  expect(region().textContent).not.toMatch(/One card away/);
  fireEvent.click(btn);
  expect(screen.getByRole("button", { name: OPEN }).getAttribute("aria-expanded")).toBe("true");
  expect(region().textContent).toMatch(/Reading the cards one away/);
  expect(screen.getByRole("button", { name: OPEN }).hasAttribute("disabled")).toBe(false);
  await screen.findByText(/One card away: \d+/);
  expect(region().textContent).not.toMatch(/Reading the cards one away/);
  expect(fetched).toHaveLength(1);
  expect([...fetched[0]!].sort()).toEqual(["cursed guy", "ghost guy", "green guy", "playtest guy", "sol ring"]);
});

test("a long list folds after twelve lines, behind a 44 px button that says how many", async () => {
  expect(FOLD_LINES).toBe(12);
  await mountOpen({ fold: 2 });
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
  expect(await screen.findByText(/has no card records to read/)).toBeTruthy();
  expect(screen.queryByText(/Complete in this deck/)).toBeNull();
});

test("the section carries a read share naming the deck cards its lines name", async () => {
  mount();
  await waitFor(() => expect(region().textContent).toMatch(/Read: \d+ grammar-read/));
  expect(region().textContent).toMatch(/The read share covers the \d+ deck cards named below\./);
});

test("a failed read says so, keeps the complete list, and the button tries again", async () => {
  let fail = true;
  const source = { ...SOURCE, prefetch: async () => { if (fail) throw new Error("offline"); } };
  render(<MemoryRouter><Combos data={DECK} source={source as never} /></MemoryRouter>);
  await screen.findByText(/Complete in this deck: \d+/);
  fireEvent.click(screen.getByRole("button", { name: OPEN }));
  expect(await screen.findByText(/could not be read/)).toBeTruthy();
  expect(region().textContent).toMatch(/Complete in this deck/);
  fail = false;
  fireEvent.click(screen.getByRole("button", { name: OPEN }));
  await screen.findByText(/One card away: \d+/);
  expect(region().textContent).not.toMatch(/could not be read\./);
});

test("a one-away read still in flight for one deck writes nothing into the next deck's section", async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  const slow = { ...SOURCE, prefetch: async () => { await gate; } };
  const other = { ...DECK, report: { ...DECK.report, cards: DECK.report.cards.filter((c) => c.name !== "Pit Altar") } } as typeof DECK;
  const ui = (d: typeof DECK) => <MemoryRouter><Combos data={d} source={slow as never} /></MemoryRouter>;
  const { rerender } = render(ui(DECK));
  await screen.findByText(/Complete in this deck: \d+/);
  fireEvent.click(screen.getByRole("button", { name: OPEN }));
  rerender(ui(other));
  await screen.findByText(/Complete in this deck: \d+/);
  release();
  await new Promise((r) => setTimeout(r, 50));
  expect(region().textContent).not.toMatch(/One card away/);
  expect(region().querySelector("[role=status]")).toBeNull();
  // Opened on deck B, the list is B's own: the same text a fresh mount of B gives.
  fireEvent.click(screen.getByRole("button", { name: OPEN }));
  await screen.findByText(/One card away: \d+/);
  const got = region().textContent;
  cleanup();
  render(<MemoryRouter><Combos data={other} source={SOURCE as never} /></MemoryRouter>);
  await screen.findByText(/Complete in this deck: \d+/);
  fireEvent.click(screen.getByRole("button", { name: OPEN }));
  await screen.findByText(/One card away: \d+/);
  expect(got).toBe(region().textContent);
});
