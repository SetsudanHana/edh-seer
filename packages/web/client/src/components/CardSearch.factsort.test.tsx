import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, expect, test, vi } from "vitest";
import { jobsOf, roleSearchLink } from "@edh-seer/matcher/partner-shard";
import { CardSearch } from "./CardSearch.js";
import { eventsFromParams, eventsToParams } from "../lib/facets.js";
import type { EventFrequencyFile, NameIndexEntry } from "../lib/partners.js";
import type { Catalogue } from "../lib/search/catalogue.js";
import type { SearchLoader } from "../lib/search/load.js";
import type { Column } from "../lib/search/walk.js";

/** #1873: the order a role's facts give. A hand-written index: `f` is [repeats, cost, timing, rate?] per role, aligned with `r`
 *  (role codes: 0 ramp, 1 draw, 4 targetedRemoval). Ramp's rate rows are [family, floor, floorMana, ceiling, ceilingMana].
 *    Alpha   repeats 2 cost 2 timing 2 rate 2/1..3/1   (ceiling per mana 3, floor per mana 2)   also a draw card
 *    Bravo   repeats 4 cost 1 timing 0 rate 0/1..1/1   (1, 0)
 *    Charlie repeats 0 cost 3 timing 1 rate 1/3..1/3   (1/3, 1/3)
 *    Delta   repeats 2 cost 2 timing 1 rate 2/0..2/0   (Infinity: yield for no mana, Infinity)
 *    Echo    nothing read
 *    Foxtrot repeats 2 cost 0 timing 2 rate 1/1..open  (open ceiling = Infinity, floor 1)
 *    Golf    draw only        Hotel   targeted removal only (defines no rate)
 *    India   ramp, search row only (no mana row)    Juliet  a land (the role defines no facts) */
const VOCAB = { types: ["creature"], subtypes: [], keywords: [] };
const row = (slug: string, name: string, r: number[], f: unknown): NameIndexEntry =>
  ({ slug, name, identity: [], commander: false, t: [0], s: [], mv: 1, r, f } as unknown as NameIndexEntry);
const INDEX: NameIndexEntry[] = [
  row("alpha", "Alpha", [0, 1], [[2, 2, 2, [[2, 2, 1, 3, 1]]], [0, 3, 2, [[0, 1, 3, 1, 3]]]]),
  row("bravo", "Bravo", [0], [[4, 1, 0, [[2, 0, 1, 1, 1]]]]),
  row("charlie", "Charlie", [0], [[0, 3, 1, [[2, 1, 3, 1, 3]]]]),
  row("delta", "Delta", [0], [[2, 2, 1, [[2, 2, 0, 2, 0]]]]),
  row("echo", "Echo", [0], [[null, null, null, null]]),
  row("foxtrot", "Foxtrot", [0], [[2, 0, 2, [[2, 1, 1, null, 1]]]]),
  row("golf", "Golf", [1], [[0, 1, 2, [[0, 1, 1, 1, 1]]]]),
  row("hotel", "Hotel", [4], [[0, 2, 2]]),
  // India: a ramp card whose only rate row is SEARCH (Cultivate): a huge rate in another family must not rank it; it has no mana row, so its rate is not read
  row("india", "India", [0], [[null, null, null, [[8, 9, 1, 9, 1]]]]),
  // Juliet: a land. The role defines no facts (a whole-slot null)
  row("juliet", "Juliet", [12], [null]),
];
const NAMES = INDEX.map((e) => e.name);
const CATALOGUE: Catalogue = {
  formatVersion: 1, version: "v", deriveVersion: 1,
  groups: {
    types: { file: null, fields: [{ id: "t", kind: "set", values: [{ v: "creature", n: 10 }] }] },
    roles: { file: "roles.json", fields: [
      { id: "r", kind: "set", label: "Build role", alias: "role", values: [{ v: "ramp", n: 7 }, { v: "draw", n: 2 }, { v: "targetedRemoval", n: 1 }, { v: "lands", n: 1 }] },
    ] },
  },
  namedLists: {},
} as unknown as Catalogue;
const COLUMNS: Column[] = [
  { kind: "set", path: "r", group: "roles", values: new Map([["ramp", [0, 1, 2, 3, 4, 5, 8]], ["draw", [0, 6]], ["targetedRemoval", [7]], ["lands", [9]]]) },
];
const loader = (): SearchLoader => ({
  catalogue: vi.fn(async () => CATALOGUE),
  columnsFor: vi.fn(async (fields: readonly string[]) => COLUMNS.filter((c) => fields.includes(c.path))),
  abilityRows: vi.fn(async () => null),
});
const FREQ = { supply: {}, consume: {}, byIdentity: {} } as unknown as EventFrequencyFile;

afterEach(cleanup);
const atUrl = (url: string) => {
  function Spy() { const loc = useLocation(); (Spy as unknown as { search: string }).search = loc.search; return null; }
  render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route path="/cards" element={<><CardSearch mode="cards"
          load={async () => INDEX} vocabulary={async () => VOCAB} searchLoader={loader()}
          frequency={async () => FREQ} members={async () => null} /><Spy /></>} />
      </Routes>
    </MemoryRouter>,
  );
  return Spy as unknown as { search: string };
};
const names = () => {
  const links = within(screen.getByRole("list", { name: "Results" })).getAllByRole("link").map((a) => a.textContent ?? "");
  return NAMES.filter((n) => links.some((t) => t.includes(n))).sort((a, b) => links.findIndex((t) => t.includes(a)) - links.findIndex((t) => t.includes(b)));
};
const orderOptions = () => within(screen.getByLabelText("Order")).getAllByRole("option").map((o) => (o as HTMLOptionElement).value);
const issues = () => screen.queryByRole("status", { name: /Problems with the order/ });

const ORDERS: [key: string, dir: "asc" | "desc", want: string[]][] = [
  ["repeats", "desc", ["Bravo", "Alpha", "Delta", "Foxtrot", "Charlie", "Echo", "India"]],
  ["repeats", "asc", ["Charlie", "Alpha", "Delta", "Foxtrot", "Bravo", "Echo", "India"]],
  ["cost", "asc", ["Foxtrot", "Bravo", "Alpha", "Delta", "Charlie", "Echo", "India"]],
  ["cost", "desc", ["Charlie", "Alpha", "Delta", "Bravo", "Foxtrot", "Echo", "India"]],
  ["timing", "desc", ["Alpha", "Foxtrot", "Charlie", "Delta", "Bravo", "Echo", "India"]],
  ["timing", "asc", ["Bravo", "Charlie", "Delta", "Alpha", "Foxtrot", "Echo", "India"]],
  // ceiling per mana then floor per mana: Delta (free yield) and Foxtrot (open ceiling) tie on the ceiling, the floor puts Delta first
  ["rate", "desc", ["Delta", "Foxtrot", "Alpha", "Bravo", "Charlie", "Echo", "India"]],
  ["rate", "asc", ["Charlie", "Bravo", "Alpha", "Foxtrot", "Delta", "Echo", "India"]],
];
test.each(ORDERS)("role ramp, sort=%s:%s gives the exact order, and the cards with nothing read (Echo, and India on rate) are last", async (key, dir, want) => {
  atUrl(`/cards?f=r:ramp&sort=${key}:${dir}`);
  await screen.findByRole("list", { name: "Results" });
  expect(names()).toStrictEqual(want);
  expect(issues()).toBeNull();
  expect(screen.getByLabelText("Order")).toHaveValue(key);
  expect(screen.getByLabelText("Direction")).toHaveValue(dir);
});

test("a fact key ties fall to the next key, then the name: cost asc, then repeats desc", async () => {
  atUrl("/cards?f=r:ramp&sort=cost:asc,repeats:desc");
  await screen.findByRole("list", { name: "Results" });
  // cost 2 is Alpha and Delta, both repeats 2, so the name settles them
  expect(names()).toStrictEqual(["Foxtrot", "Bravo", "Alpha", "Delta", "Charlie", "Echo", "India"]);
  cleanup();
  atUrl("/cards?f=r:ramp&sort=timing:desc,cost:asc");
  await screen.findByRole("list", { name: "Results" });
  expect(names()).toStrictEqual(["Foxtrot", "Alpha", "Delta", "Charlie", "Bravo", "Echo", "India"]);
});

test("the typed form, x=role:ramp, offers and applies the same order", async () => {
  atUrl(`/cards?x=${encodeURIComponent("role:ramp")}&sort=cost`);
  await screen.findByRole("list", { name: "Results" });
  await waitFor(() => expect(names()).toStrictEqual(["Foxtrot", "Bravo", "Alpha", "Delta", "Charlie", "Echo", "India"]));
  expect(issues()).toBeNull();
});

test("with exactly one role the order select lists the fact orders; rate only for a role that defines one", async () => {
  atUrl("/cards?f=r:ramp");
  await screen.findByRole("list", { name: "Results" });
  expect(orderOptions()).toEqual(expect.arrayContaining(["repeats", "cost", "timing", "rate"]));
  cleanup();
  atUrl("/cards?f=r:targetedRemoval");
  await screen.findByRole("list", { name: "Results" });
  expect(orderOptions()).toEqual(expect.arrayContaining(["repeats", "cost", "timing"]));
  expect(orderOptions()).not.toContain("rate");
});

test("with no role, or two roles, no fact order is listed and a link asking for one gets a line and the default order", async () => {
  atUrl("/cards?type=creature");
  await screen.findByRole("list", { name: "Results" });
  for (const k of ["repeats", "cost", "timing", "rate"]) expect(orderOptions()).not.toContain(k);
  cleanup();
  atUrl("/cards?type=creature&sort=cost:asc");
  await screen.findByRole("list", { name: "Results" });
  expect(issues()).toHaveTextContent(/"cost".*exactly one build role/);
  expect(screen.getByLabelText("Order")).not.toHaveValue("cost");
  const def = names();
  cleanup();
  atUrl("/cards?type=creature");
  await screen.findByRole("list", { name: "Results" });
  expect(names()).toStrictEqual(def);
  cleanup();
  // two roles: Alpha is the only card that is both
  atUrl("/cards?f=r:ramp&f=r:draw&sort=repeats");
  await waitFor(() => expect(names()).toStrictEqual(["Alpha"]));
  expect(issues()).toHaveTextContent(/"repeats".*exactly one build role/);
  for (const k of ["repeats", "cost", "timing", "rate"]) expect(orderOptions()).not.toContain(k);
  cleanup();
  // any-of two roles is not one role either
  atUrl("/cards?fany=r:ramp&fany=r:draw&sort=cost");
  await screen.findByRole("list", { name: "Results" });
  expect(issues()).toHaveTextContent(/exactly one build role/);
});

test("a link asking for rate on a role that defines none says so and keeps the rest of the order", async () => {
  atUrl("/cards?f=r:targetedRemoval&sort=rate:desc,cost:asc");
  await screen.findByRole("list", { name: "Results" });
  expect(issues()).toHaveTextContent(/"rate".*ramp, draw, tutor and burn/);
  expect(screen.getByLabelText("Order")).toHaveValue("cost");
});

test("the order controls are native selects, usable without hover (the phone control)", async () => {
  atUrl("/cards?f=r:ramp&sort=cost");
  await screen.findByRole("list", { name: "Results" });
  for (const el of [screen.getByLabelText("Order"), screen.getByLabelText("Direction")]) {
    expect(el.tagName).toBe("SELECT");
    expect((el as HTMLSelectElement).multiple).toBe(false);
  }
  expect(screen.getByLabelText("Direction")).toHaveTextContent("Cheapest first");
});

test("the builder: choosing a fact order writes it into the link", async () => {
  const spy = atUrl("/cards?f=r:ramp");
  await screen.findByRole("list", { name: "Results" });
  await userEvent.selectOptions(screen.getByLabelText("Order"), "cost");
  await waitFor(() => expect(spy.search).toContain("sort=cost"));
  await waitFor(() => expect(names()[0]).toBe("Foxtrot"));
});

test("the card page's role link opens search on that role, sorted by cost, and the filter and the order apply", async () => {
  const [job] = jobsOf(["ramp"]);
  const link = roleSearchLink(job!);
  expect(link.text).toBe("More ramp cards, cheapest first");
  const spy = atUrl(link.href);
  await waitFor(() => expect(names()).toStrictEqual(["Foxtrot", "Bravo", "Alpha", "Delta", "Charlie", "Echo", "India"]));
  expect(names()).not.toContain("Golf");
  expect(issues()).toBeNull();
  expect(screen.getByLabelText("Order")).toHaveValue("cost");
  // the link is already the page's own spelling of that question: reading and writing it changes nothing
  const q = eventsFromParams(new URLSearchParams(link.href.slice(link.href.indexOf("?") + 1)));
  expect(q.fieldFilters).toEqual([{ field: "r", op: "must", value: "ramp" }]);
  expect(eventsToParams(q, new URLSearchParams()).toString()).toBe(new URLSearchParams(link.href.slice(link.href.indexOf("?") + 1)).toString());
  void spy;
});

test("a role that defines no facts (lands) offers no fact order, and a link asking for one says so", async () => {
  atUrl("/cards?f=r:lands&sort=cost");
  await screen.findByRole("list", { name: "Results" });
  expect(issues()).toHaveTextContent(/"cost".*exactly one build role that has facts/);
  for (const k of ["repeats", "cost", "timing", "rate"]) expect(orderOptions()).not.toContain(k);
  expect(screen.getByLabelText("Order")).not.toHaveValue("cost");
});

test("on ramp the rate order says its family in words", async () => {
  atUrl("/cards?f=r:ramp&sort=rate");
  await screen.findByRole("list", { name: "Results" });
  expect(within(screen.getByLabelText("Order")).getByRole("option", { name: "Mana made per mana" })).toBeInTheDocument();
});
