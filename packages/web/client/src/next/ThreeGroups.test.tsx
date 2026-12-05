import { afterEach, expect, test } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { GROUPS_DECK as DECK, GROUPS_SOURCE as source } from "./three-groups-fixture.js";
import { ReportNext } from "./ReportNext.js";
import { GROUPS_GLOSSARY } from "./ThreeGroups.js";

afterEach(cleanup);

const mount = (at = "/report/next") => render(<MemoryRouter initialEntries={[at]}><ReportNext data={DECK} source={source} input={null} /></MemoryRouter>);
const groups = () => within(screen.getByRole("region", { name: "The three groups" }));
const open = (name: RegExp | string) => fireEvent.click(groups().getByRole("button", { name }));
const items = (id: string) => [...document.getElementById(id)!.querySelectorAll("li")].map((li) => li.textContent);

test("the three rows render with their counts", () => {
  mount();
  for (const name of ["Unread cards", "Role by design", "Read cards"]) expect(groups().getByRole("group", { name })).toBeTruthy();
  expect(within(groups().getByRole("group", { name: "Unread cards" })).getByRole("button", { name: "1 card" })).toBeTruthy();
  // Role: Ghostly Prison (tax), Wastes, Forest x3 (land) = 5 cards.
  expect(within(groups().getByRole("group", { name: "Role by design" })).getByRole("button", { name: "5 cards" })).toBeTruthy();
  expect(within(groups().getByRole("group", { name: "Read cards" })).getByText("3 cards")).toBeTruthy();
});

test("a tap on a bin lists its cards with copies, and a second tap closes it", () => {
  mount();
  open(/^1 edge/);
  expect(items("groups-bin-1-names")).toEqual(["Bloodghast"]);
  open(/^3–5 edges/);
  expect(items("groups-bin-3-5-names").sort()).toEqual(["Altar", "Ayara"]);
  expect(document.getElementById("groups-bin-1")).toBeNull();
});

test("a tap on a role chip lists the cards, a basic land with its copies", () => {
  mount();
  open(/^land 4/);
  expect(items("groups-role-land").sort()).toEqual(["Forest ×3", "Wastes"]);
  open(/^tax 1/);
  expect(items("groups-role-tax")).toEqual(["Ghostly Prison"]);
});

test("an unread card is listed under Unread, and the row opens it", () => {
  mount();
  fireEvent.click(within(groups().getByRole("group", { name: "Unread cards" })).getByRole("button", { name: "1 card" }));
  expect(items("groups-unread")).toEqual(["Sol Ring"]);
});

test("the pinned plan changes the hollow bars, an empty pin draws none and says so", () => {
  const hollow = () => groups().getAllByRole("button", { name: /edges?$|on-plan/ }).map((b) => b.textContent);
  mount();
  const inferred = hollow();
  expect(inferred.join(" ")).toMatch(/on-plan/);
  cleanup();
  mount("/report/next?plan=dies:creature");
  const pinned = hollow();
  expect(pinned).not.toEqual(inferred);
  // Pinned to dies:creature: Ayara 1 and Bloodghast 1 on-plan, Altar 0.
  expect(pinned.find((t) => t!.startsWith("1 edge"))).toMatch(/2 on-plan/);
  cleanup();
  mount("/report/next?plan=");
  expect(groups().getByText(/No plan is pinned, so on-plan bars are not drawn/)).toBeTruthy();
  expect(groups().queryByText(/on-plan$/)).toBeNull();
  expect(document.body.textContent).not.toMatch(/\d+ on-plan/);
});

test("the section carries the glossary line verbatim and a read share over all the cards it counts", () => {
  mount();
  expect(GROUPS_GLOSSARY).toBe("Every card in the deck, in three groups: cards whose job forms no edge, cards we have not read, and the rest by how many edges they have.");
  expect(groups().getByText(GROUPS_GLOSSARY)).toBeTruthy();
  expect(groups().getByText(/The read share covers all 9 cards in the three groups/)).toBeTruthy();
  expect(groups().getByRole("button", { name: /^8 grammar-read/ })).toBeTruthy();
  expect(groups().getByRole("button", { name: /^1 unread/ })).toBeTruthy();
});

test("the sections come in the order read share, plan, supply and demand, similar in this deck, deck map, groups, same-job cards", () => {
  mount();
  expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual(["How the deck was read", "The plan", "Supply and demand", "Similar in this deck", "Combos", "Bracket facts", "Colour sources by turn", "Deck map", "The three groups", "Cards with an edge to your commander, by job"]);
});

test("a source that holds no ability kinds says so, and a response with no source shows no groups", () => {
  render(<MemoryRouter><ReportNext data={DECK} source={{ readStateOf: () => "grammar-read" }} input={null} /></MemoryRouter>);
  expect(groups().getByText(/do not carry ability kinds/)).toBeTruthy();
  cleanup();
  render(<MemoryRouter><ReportNext data={{ ...DECK }} input={null} /></MemoryRouter>);
  expect(groups().queryByRole("group", { name: "Read cards" })).toBeNull();
  expect(groups().getByText(/not available/)).toBeTruthy();
});

test("a card with no edges whose ability kinds are not in the data is Unread with its own note, never a role or a Read card", () => {
  const partial = { ...source, effectKindsOf: (n: string) => (n === "ghostly prison" ? undefined : source.effectKindsOf!(n)) };
  render(<MemoryRouter><ReportNext data={DECK} source={partial} input={null} /></MemoryRouter>);
  expect(groups().getByText(/1 card whose abilities are not in this version of the data/)).toBeTruthy();
  fireEvent.click(within(groups().getByRole("group", { name: "Unread cards" })).getByRole("button", { name: "2 cards" }));
  expect(items("groups-unread").sort()).toEqual(["Ghostly Prison", "Sol Ring"]);
  expect(groups().queryByRole("button", { name: /^tax/ })).toBeNull();
});
